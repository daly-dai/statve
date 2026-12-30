// ============================================================
// 会话读取层测试（C115）
// ============================================================
// 夹具优先走真管道：JsonlSessionStore 写 → readHistoryPage 读。
// 重点钉住：分页拼回去 === buildContext() 的显示投影（含压缩摘要）、
// 追加不使旧游标失效、重写作废游标、字节上限、前缀读取不碰后文。
// ============================================================

import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JsonlSessionStore, estimateTokens } from "../store";
import { createAssistantMessage, createUserMessage, text } from "../../message";
import type { AgentMessage } from "../../types";
import {
  readLatestApprovalState,
  readLatestSessionModel,
  readHistoryPage,
  readSessionReadouts,
  readSessionHeader,
  readSessionSummary,
  StaleCursorError,
} from "./index";
import { defaultApprovalMode } from "../../approval-mode";

function makeStore(): {
  store: JsonlSessionStore;
  logPath: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "session-read-test-"));
  const logPath = join(dir, "session.jsonl");
  const store = new JsonlSessionStore({
    filePath: logPath,
    cwd: dir,
    sessionId: "s_read_test",
  });
  return {
    store,
    logPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

async function appendDialogue(
  store: JsonlSessionStore,
  start: number,
  count: number,
): Promise<void> {
  for (let i = start; i < start + count; i += 1) {
    const message: AgentMessage =
      i % 2 === 0
        ? createUserMessage(`用户消息-${i}`)
        : createAssistantMessage([text(`助手回复-${i}`)]);
    await store.appendMessage(message);
  }
}

async function readAllPages(
  logPath: string,
  options: { limit: number; maxBytes?: number },
): Promise<AgentMessage[]> {
  const pages: AgentMessage[][] = [];
  let cursor: string | null = null;

  for (let guard = 0; guard < 100; guard += 1) {
    const page = await readHistoryPage(logPath, {
      limit: options.limit,
      ...(options.maxBytes ? { maxBytes: options.maxBytes } : {}),
      ...(cursor ? { cursor } : {}),
    });
    pages.push(page.messages);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }

  return pages.reverse().flat();
}

describe("readHistoryPage —— 显示投影与游标", () => {
  it("普通会话：按页从尾往前拼回，与 buildContext 完全一致", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await appendDialogue(store, 0, 12);
      const expected = store.buildContext();

      const page = await readHistoryPage(logPath, { limit: 3 });
      expect(page.messages.map((m) => m.role)).toEqual(
        expected.slice(-3).map((m) => m.role),
      );
      expect(page.nextCursor).not.toBeNull();

      const assembled = await readAllPages(logPath, { limit: 3 });
      expect(JSON.stringify(assembled)).toBe(JSON.stringify(expected));
    } finally {
      cleanup();
    }
  });

  it("有压缩：只显示摘要卡 + 保留区 + 压缩后消息，不重不漏", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await appendDialogue(store, 0, 8);
      const prep = store.prepareCompaction({
        maxApproxTokens: 1,
        keepRecentTokens: 3,
      });
      expect(prep).toBeDefined();
      await store.commitCompaction(prep!, "旧对话摘要");
      await appendDialogue(store, 8, 4);

      const expected = store.buildContext();
      expect(expected[0].role).toBe("compactionSummary");

      const assembled = await readAllPages(logPath, { limit: 2 });
      expect(JSON.stringify(assembled)).toBe(JSON.stringify(expected));

      // 被压掉的旧消息不应出现
      expect(JSON.stringify(assembled)).not.toContain("用户消息-0");
    } finally {
      cleanup();
    }
  });

  it("压缩边界附近页大小极小：摘要卡仍只出现一次", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await appendDialogue(store, 0, 6);
      const prep = store.prepareCompaction({
        maxApproxTokens: 1,
        keepRecentTokens: 2,
      });
      expect(prep).toBeDefined();
      await store.commitCompaction(prep!, "压缩摘要");
      await appendDialogue(store, 6, 2);
      const expected = store.buildContext();

      const assembled = await readAllPages(logPath, { limit: 1 });
      expect(JSON.stringify(assembled)).toBe(JSON.stringify(expected));
    } finally {
      cleanup();
    }
  });

  it("文件追加消息后：旧游标继续往前翻不丢不重，新消息从新尾页拿", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await appendDialogue(store, 0, 4);
      const before = store.buildContext();
      const tail = await readHistoryPage(logPath, { limit: 2 });
      expect(JSON.stringify(tail.messages)).toBe(
        JSON.stringify(before.slice(-2)),
      );

      await appendDialogue(store, 4, 2);
      const older = await readHistoryPage(logPath, {
        limit: 2,
        cursor: tail.nextCursor,
      });
      expect(JSON.stringify(older.messages)).toBe(
        JSON.stringify(before.slice(0, 2)),
      );
      // 停在条数上限时还没机会确认「前面是不是真没了」→ 再取一页得到空页
      const atStart = await readHistoryPage(logPath, {
        limit: 2,
        cursor: older.nextCursor,
      });
      expect(atStart.messages).toEqual([]);
      expect(atStart.nextCursor).toBeNull();

      const freshTail = await readHistoryPage(logPath, { limit: 2 });
      const after = store.buildContext();
      expect(JSON.stringify(freshTail.messages)).toBe(
        JSON.stringify(after.slice(-2)),
      );
    } finally {
      cleanup();
    }
  });

  it("文件被重置 / 重写后：旧游标作废（StaleCursorError）", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await appendDialogue(store, 0, 4);
      const tail = await readHistoryPage(logPath, { limit: 2 });
      expect(tail.nextCursor).not.toBeNull();

      await store.reset();

      await expect(
        readHistoryPage(logPath, { limit: 2, cursor: tail.nextCursor }),
      ).rejects.toBeInstanceOf(StaleCursorError);
    } finally {
      cleanup();
    }
  });

  it("字节上限：单条超限消息仍返回（至少 1 条），下一页继续", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.appendMessage(createUserMessage("短消息"));
      await store.appendMessage(createUserMessage(`长消息${"x".repeat(5000)}`));

      const page = await readHistoryPage(logPath, { limit: 50, maxBytes: 100 });
      expect(page.messages).toHaveLength(1);
      expect(JSON.stringify(page.messages[0])).toContain("长消息");
      expect(page.nextCursor).not.toBeNull();

      const older = await readHistoryPage(logPath, {
        limit: 50,
        maxBytes: 100,
        cursor: page.nextCursor,
      });
      expect(older.messages).toHaveLength(1);
      expect(JSON.stringify(older.messages[0])).toContain("短消息");
      const atStart = await readHistoryPage(logPath, {
        limit: 50,
        maxBytes: 100,
        cursor: older.nextCursor,
      });
      expect(atStart.messages).toEqual([]);
      expect(atStart.nextCursor).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("空会话：零消息、无游标、版本可比较", async () => {
    const { logPath, cleanup } = makeStore();
    try {
      const page = await readHistoryPage(logPath);
      expect(page.messages).toEqual([]);
      expect(page.nextCursor).toBeNull();
      expect(page.version).toMatch(/^\d+:/);
    } finally {
      cleanup();
    }
  });
});

describe("前缀读取 / 列表摘要（不碰后文）", () => {
  it("头与摘要只读到首条用户消息；后面的坏 JSON 不影响", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.appendMessage(createUserMessage("\n首条预览\n第二行"));
      // 在后文塞一段坏 JSON：如果读取器全量解析，这里就会炸 / 返回 null
      const raw = readFileSync(logPath, "utf8");
      writeFileSync(logPath, `${raw}{这不是 JSON\n`, "utf8");

      const header = await readSessionHeader(logPath);
      expect(header?.id).toBe("s_read_test");

      const summary = await readSessionSummary(logPath);
      expect(summary?.preview).toBe(" 首条预览 第二行");
      expect(summary?.id).toBe("s_read_test");
    } finally {
      cleanup();
    }
  });

  it("摘要缓存随文件版本变化（标题被重写后能看到新值）", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.appendMessage(createUserMessage("第一条"));
      const first = await readSessionSummary(logPath);
      expect(first?.preview).toBe("第一条");

      const header = await readSessionHeader(logPath);
      const rest = readFileSync(logPath, "utf8").split("\n").filter(Boolean);
      rest[0] = JSON.stringify({ ...header, title: "改过的标题" });
      writeFileSync(logPath, `${rest.join("\n")}\n`, "utf8");

      const second = await readSessionSummary(logPath);
      expect(second?.title).toBe("改过的标题");
    } finally {
      cleanup();
    }
  });
});

describe("独立轻读数（readSessionReadouts）", () => {
  it("统计 / 占用 / 任务清单与 JsonlSessionStore 同口径（含压缩）", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.appendMessage(createUserMessage("第一问"));
      const assistant = createAssistantMessage([text("第一答")]);
      assistant.usage = { input: 100, output: 20, totalTokens: 120 };
      await store.appendMessage(assistant);
      await store.appendMessage({
        role: "toolResult",
        toolCallId: "t1",
        toolName: "read",
        content: [text("工具输出")],
        isError: false,
        timestamp: Date.now(),
      });
      await appendDialogue(store, 0, 4);
      await store.appendTodo([
        { content: "写读取层", status: "in_progress" },
        { content: "补测试", status: "pending" },
      ]);
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
      });

      const prep = store.prepareCompaction({
        maxApproxTokens: 1,
        keepRecentTokens: 2,
      });
      expect(prep).toBeDefined();
      await store.commitCompaction(prep!, "压缩摘要");
      await appendDialogue(store, 10, 3);

      const readout = await readSessionReadouts(logPath);
      expect(readout.stats).toEqual(store.stats());
      expect(readout.todos).toEqual(store.getLatestTodos() ?? []);
      expect(readout.model).toEqual({
        provider: "deepseek",
        model: "deepseek-flash",
      });
      expect(readout.pressureTokens).toBe(estimateTokens(store.buildContext()));
      expect(readout.version).toMatch(/^\d+:/);
    } finally {
      cleanup();
    }
  });

  it("文件追加后版本变化 → 读数重新计算（缓存命中同一版本）", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await appendDialogue(store, 0, 2);
      const first = await readSessionReadouts(logPath);
      expect(first.stats.turns).toBe(1);

      await store.appendMessage(createAssistantMessage([text("又一条回答")]));
      const second = await readSessionReadouts(logPath);
      expect(second.stats.turns).toBe(2);
      expect(second.version).not.toBe(first.version);
    } finally {
      cleanup();
    }
  });

  it("读数盘的模型认最新 settings，也兼容只有旧 model 条目的日志", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
      });
      const first = await readSessionReadouts(logPath);
      expect(first.model).toEqual({
        provider: "deepseek",
        model: "deepseek-flash",
      });

      await store.updateSettings({
        model: { provider: "custom-bailian", model: "qwen3.7-plus" },
        reasoning: null,
      });
      const second = await readSessionReadouts(logPath);
      expect(second.model).toEqual({
        provider: "custom-bailian",
        model: "qwen3.7-plus",
      });
    } finally {
      cleanup();
    }

    const legacyDir = mkdtempSync(join(tmpdir(), "session-read-legacy-"));
    try {
      const legacyPath = join(legacyDir, "session.jsonl");
      const legacy = [
        { type: "session", id: "s_legacy", timestamp: "t0", cwd: "" },
        {
          type: "model",
          id: "entry_1",
          timestamp: "t1",
          provider: "deepseek",
          model: "deepseek-v4-pro",
        },
      ];
      writeFileSync(
        legacyPath,
        `${legacy.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
        "utf8",
      );
      const readout = await readSessionReadouts(legacyPath);
      expect(readout.model).toEqual({
        provider: "deepseek",
        model: "deepseek-v4-pro",
      });
    } finally {
      rmSync(legacyDir, { recursive: true, force: true });
    }
  });
});

// ============================================================
// C147 / C146：审批模式 + 本次会话允许名单的「从文件尾现读」
// ============================================================
describe("readLatestApprovalState —— 每次现读最新 settings", () => {
  const model = { provider: "deepseek", model: "deepseek-flash" };

  it("无 settings → undefined；有 settings 后返回 mode 与 allowedTools", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      expect(await readLatestApprovalState(logPath)).toBeUndefined();

      await store.updateSettings({
        model,
        approval: "bypass",
        allowedTools: ["bash"],
      });
      await appendDialogue(store, 0, 2); // 中间夹着非 settings 行也要能跳过

      await expect(readLatestApprovalState(logPath)).resolves.toEqual({
        mode: "bypass",
        allowedTools: ["bash"],
      });
    } finally {
      cleanup();
    }
  });

  it("更新 settings 后立刻读到最新值（不缓存），改别的字段不丢名单", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model,
        approval: "suggest",
        allowedTools: ["bash", "write_file"],
      });
      await store.updateSettings({ approval: "bypass" });
      await expect(readLatestApprovalState(logPath)).resolves.toEqual({
        mode: "bypass",
        allowedTools: ["bash", "write_file"],
      });

      await store.updateSettings({ approval: "never", allowedTools: ["bash"] });
      await expect(readLatestApprovalState(logPath)).resolves.toEqual({
        mode: "never",
        allowedTools: ["bash"],
      });
    } finally {
      cleanup();
    }
  });

  it("最新 settings 缺 approval → 回退默认档；缺 allowedTools → 空名单（不翻更早那条）", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model,
        approval: "bypass",
        allowedTools: ["bash"],
      });
      await store.updateSettings({ allowedTools: [] }); // 清空名单但 approval 仍保留
      // 直接造一条「没有 approval」的 settings（旧版本写入 / 外部修复可能出现）
      appendFileSync(
        logPath,
        `${JSON.stringify({
          type: "settings",
          id: "entry_manual",
          timestamp: new Date().toISOString(),
          model,
        })}\n`,
        "utf8",
      );
      await expect(readLatestApprovalState(logPath)).resolves.toEqual({
        mode: defaultApprovalMode(),
        allowedTools: [],
      });
    } finally {
      cleanup();
    }
  });

  it("尾部有半行坏 JSON（并发写入中）→ 跳过它，返回上一个完整 settings", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model,
        approval: "suggest",
        allowedTools: ["bash"],
      });
      appendFileSync(logPath, '{"type":"settings",', "utf8");
      await expect(readLatestApprovalState(logPath)).resolves.toEqual({
        mode: "suggest",
        allowedTools: ["bash"],
      });
    } finally {
      cleanup();
    }
  });
});

describe("readLatestSessionModel —— 删模型时看会话现在记着哪个模型", () => {
  it("没 settings / 没有模型条目 → undefined", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      expect(await readLatestSessionModel(logPath)).toBeUndefined();
      await store.appendMessage(createUserMessage("hi"));
      expect(await readLatestSessionModel(logPath)).toBeUndefined();
    } finally {
      cleanup();
    }
  });

  it("取最新的 settings，中间夹消息也跳过", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
      });
      await appendDialogue(store, 0, 2);
      await store.updateSettings({
        model: { provider: "custom-bailian", model: "qwen3.7-plus" },
      });
      await expect(readLatestSessionModel(logPath)).resolves.toEqual({
        provider: "custom-bailian",
        model: "qwen3.7-plus",
      });
    } finally {
      cleanup();
    }
  });

  it("只有旧 model 条目也能读到", async () => {
    const dir = mkdtempSync(join(tmpdir(), "session-read-legacy-model-"));
    try {
      const logPath = join(dir, "session.jsonl");
      writeFileSync(
        logPath,
        `${JSON.stringify({
          type: "session",
          id: "s_legacy_model",
          timestamp: new Date().toISOString(),
          cwd: dir,
        })}\n${JSON.stringify({
          type: "model",
          id: "entry_model_1",
          timestamp: new Date().toISOString(),
          provider: "deepseek",
          model: "deepseek-v4-pro",
        })}\n`,
        "utf8",
      );
      await expect(readLatestSessionModel(logPath)).resolves.toEqual({
        provider: "deepseek",
        model: "deepseek-v4-pro",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("settings 之后又写了旧 model 条目 → 以后面那条为准；尾部坏行跳过", async () => {
    const { store, logPath, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
      });
      appendFileSync(
        logPath,
        `${JSON.stringify({
          type: "model",
          id: "entry_old_style",
          timestamp: new Date().toISOString(),
          provider: "custom-x",
          model: "m9",
        })}\n`,
        "utf8",
      );
      await expect(readLatestSessionModel(logPath)).resolves.toEqual({
        provider: "custom-x",
        model: "m9",
      });
      appendFileSync(logPath, '{"type":"settings",', "utf8");
      await expect(readLatestSessionModel(logPath)).resolves.toEqual({
        provider: "custom-x",
        model: "m9",
      });
    } finally {
      cleanup();
    }
  });

  it("文件不存在 → undefined（不抛）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "session-read-missing-"));
    try {
      await expect(
        readLatestSessionModel(join(dir, "no-such-session.jsonl")),
      ).resolves.toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
