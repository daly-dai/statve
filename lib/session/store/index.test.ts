// ============================================================
// sessionStore.test.ts —— JsonlSessionStore 的压缩切点（回归测试）
// ============================================================
// 背景（2026-08-25 修）：按条数从尾部切片时，若切点恰好落在 toolResult 上，
// 它配对的 assistant toolCall 会被压进摘要——重建上下文时出现"孤儿 tool"
// （role:"tool" 前面没有带 tool_calls 的 assistant），真实模型 API 会 400。
// 修法（C162，2026-12-30 改为按 token 预算）：候选切点只取非 toolResult 消息，
// 保留区第一条永远不会是 toolResult。本测试钉死这个行为。
// ============================================================

import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonlSessionStore, estimateTokens, summarizeEntries } from ".";
import { createAssistantMessage, createUserMessage, text } from "../../message";
import type { AgentMessage, SessionEntry } from "../../types";

/** B18：find 类型守卫用（保留区第一条必须是 message 条目） */
type MessageEntry = Extract<SessionEntry, { type: "message" }>;

/** 触发准备 + 落盘（B2 ③：prepareCompaction + commitCompaction 两步） */
async function compact(
  store: JsonlSessionStore,
  maxTokens: number,
  keepRecentTokens: number,
) {
  const prep = store.prepareCompaction({
    maxApproxTokens: maxTokens,
    keepRecentTokens,
  });
  if (!prep) return undefined;
  return store.commitCompaction(
    prep,
    summarizeEntries(prep.messagesToSummarize),
  );
}

function makeStore(): {
  store: JsonlSessionStore;
  filePath: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "session-store-test-"));
  const filePath = join(dir, "test.jsonl");
  const store = new JsonlSessionStore({
    filePath,
    cwd: dir,
    sessionId: "test-session",
  });
  return {
    store,
    filePath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** 造一条带 toolCall 的 assistant 消息 */
function assistantWithToolCall(id: string): AgentMessage {
  return createAssistantMessage(
    [
      {
        type: "toolCall",
        id,
        name: "list_files",
        arguments: { path: "." },
      },
    ],
    "toolUse",
  );
}

/** 造一条 toolResult 消息（配对上面 id） */
function toolResultMessage(id: string, output: string): AgentMessage {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName: "list_files",
    content: [text(output)],
    details: {},
    isError: false,
    timestamp: Date.now(),
  };
}

describe("prepareCompaction —— 压缩切点（B18：describe 改名，方法已从 compactIfNeeded 演进为两步）", () => {
  it("切点落在 toolResult 上时，firstKeptEntryId 往前挪到配对的 assistant", async () => {
    const { store, cleanup } = makeStore();

    // 构造「保留预算很小、累加正好跨在末尾 toolResult 上」的序列：
    //   [user, assistant(toolCall t1), toolResult(t1), user, assistant(toolCall t2), toolResult(t2)]
    // 保留预算 2 token：从尾累加 toolResult(t2) 就跨线。
    // 候选切点不能是 toolResult，且它之后没有候选 → 回退到最后一个候选 =
    // assistant(t2)：配对的两条一起保留，不会出现孤儿 tool。
    await store.appendMessage(createUserMessage("第一条"));
    await store.appendMessage(assistantWithToolCall("t1"));
    await store.appendMessage(toolResultMessage("t1", "结果一"));

    await store.appendMessage(createUserMessage("第二条"));
    await store.appendMessage(assistantWithToolCall("t2"));
    await store.appendMessage(toolResultMessage("t2", "结果二"));

    // 触发压缩：maxApproxTokens 设极小；keepRecentTokens=2 让累加正好跨在末尾的
    // toolResult 上 → 候选切点取不到它，只能回退到前面的 assistant（配对保留）
    const entry = await compact(store, 1, 2);
    expect(entry).toBeDefined();
    // B18：expect 失败即测试失败，这里用非空断言收窄类型——原 `if (!entry) return`
    // 会让后续类型检查意外时静默通过，fail-loud 更诚实
    const prep = entry!;

    // 修复后：firstKeptEntryId 不应指向 toolResult（t2 的结果），
    // 而应指向它配对的 assistant（t2 的调用）或更早。
    // B18：find 直接过滤 type === "message"，让类型不匹配时断言失败而不是静默通过
    const keptEntry = store
      .getEntries()
      .find(
        (e): e is MessageEntry =>
          e.id === prep.firstKeptEntryId && e.type === "message",
      );
    expect(keptEntry).toBeDefined();
    const kept = keptEntry!;

    expect(kept.message.role).not.toBe("toolResult");

    // 重建上下文：保留区第一条不可能是"孤儿 toolResult"——它前面必须有 assistant
    const context = store.buildContext();
    const firstKeptIndex = context.findIndex(
      (m) =>
        m.role === "toolResult" &&
        (m as { toolCallId?: string }).toolCallId === "t2",
    );
    // 若 t2 的 toolResult 在上下文里，它前一条必须是 assistant
    if (firstKeptIndex > 0) {
      expect(context[firstKeptIndex - 1].role).toBe("assistant");
    }

    cleanup();
  });

  it("正常切点（尾部第一条就是 user）不变", async () => {
    const { store, cleanup } = makeStore();

    await store.appendMessage(createUserMessage("一"));
    await store.appendMessage(assistantWithToolCall("t1"));
    await store.appendMessage(toolResultMessage("t1", "结果一"));
    await store.appendMessage(createUserMessage("二"));
    await store.appendMessage(createUserMessage("三"));

    const entry = await compact(store, 1, 2);
    expect(entry).toBeDefined();
    const prep = entry!;

    // 保留预算 2 token 时，从尾累加 user"三"(1) + user"二"(1) 正好到线；
    // 切点取到线的消息（user"二"，第 4 条），第一条是 user（安全）
    const keptEntry = store
      .getEntries()
      .find(
        (e): e is MessageEntry =>
          e.id === prep.firstKeptEntryId && e.type === "message",
      );
    expect(keptEntry).toBeDefined();
    expect(keptEntry!.message.role).toBe("user");

    cleanup();
  });

  it("累加跨线落在 toolResult 上时，切点取它之后的 user，不从 toolResult 开始", async () => {
    const { store, cleanup } = makeStore();

    await store.appendMessage(createUserMessage("一"));
    await store.appendMessage(assistantWithToolCall("t1"));
    await store.appendMessage(toolResultMessage("t1", "结果一"));
    await store.appendMessage(createUserMessage("二"));

    const entry = await compact(store, 1, 2);
    expect(entry).toBeDefined();
    const prep = entry!;

    // 保留预算 2 token：user"二"(1) + toolResult(t1)(2) 累加跨线于 toolResult，
    // 候选切点取「下标 >= 它」的第一个 → user"二"；toolResult 与配对的 assistant 一起进摘要
    const keptEntry = store
      .getEntries()
      .find(
        (e): e is MessageEntry =>
          e.id === prep.firstKeptEntryId && e.type === "message",
      );
    expect(keptEntry).toBeDefined();
    expect(keptEntry!.message.role).toBe("user");

    cleanup();
  });
});

describe("buildContext —— 压缩摘要消息类型（B2，2026-08-25）", () => {
  it("压缩后产出 compactionSummary 而不是伪装 user（前端能认出是压缩卡片）", async () => {
    const { store, cleanup } = makeStore();

    await store.appendMessage(createUserMessage("一"));
    await store.appendMessage(assistantWithToolCall("t1"));
    await store.appendMessage(toolResultMessage("t1", "结果一"));
    await store.appendMessage(createUserMessage("二"));
    await store.appendMessage(createUserMessage("三"));

    await compact(store, 1, 2); // 触发压缩
    const context = store.buildContext();

    // 摘要消息必须是 compactionSummary 类型，不是 user
    const first = context[0];
    expect(first.role).toBe("compactionSummary");
    // B18：expect 已断言 role，这里用类型守卫收窄（原 if return 在断言失败时
    // 会静默通过——role 检查本应让测试红，改为显式抛错 fail-loud）
    if (first.role !== "compactionSummary") {
      throw new Error("上下文第一条应为 compactionSummary");
    }

    // 摘要内容正确（含被压缩的旧消息）
    expect(first.summary).toContain("user");
    expect(first.summary).toContain("assistant");

    cleanup();
  });
});

describe("prepareCompaction —— B2 ③ LLM 摘要准备（2026-08-25）", () => {
  it("第二次压缩时 previousSummary 携带上一次的摘要（信息链不断，pi 增量更新）", async () => {
    const { store, cleanup } = makeStore();

    // 第一轮：塞满消息并压缩
    await store.appendMessage(createUserMessage("一"));
    await store.appendMessage(assistantWithToolCall("t1"));
    await store.appendMessage(toolResultMessage("t1", "结果一"));
    await store.appendMessage(createUserMessage("二"));
    await store.appendMessage(createUserMessage("三"));

    const firstPrep = store.prepareCompaction({
      maxApproxTokens: 1,
      keepRecentTokens: 2,
    });
    expect(firstPrep).toBeDefined();
    const first = firstPrep!;
    // 第一次压缩：没有旧摘要
    expect(first.previousSummary).toBeUndefined();
    await store.commitCompaction(first, "## Goal\n第一轮目标");

    // 第二轮：新消息进来，再次触发压缩
    await store.appendMessage(createUserMessage("四"));
    await store.appendMessage(createUserMessage("五"));
    await store.appendMessage(createUserMessage("六"));

    const secondPrep = store.prepareCompaction({
      maxApproxTokens: 1,
      keepRecentTokens: 2,
    });
    expect(secondPrep).toBeDefined();
    const second = secondPrep!;

    // 关键：第二次压缩必须带上第一次的摘要（否则旧信息永久丢失）
    expect(second.previousSummary).toBe("## Goal\n第一轮目标");
    // 待压区不应包含第一次压缩点之前被压过的原文（它们由 previousSummary 代表）
    const texts = second.messagesToSummarize.map((m) =>
      m.role === "user" ? m.content.map((c) => c.text).join("") : "",
    );
    expect(texts.some((t) => t.includes("一"))).toBe(false);

    cleanup();
  });

  it("tokensToSummarize 字段提供经济性检查的输入（Reasonix D6）", async () => {
    const { store, cleanup } = makeStore();

    await store.appendMessage(createUserMessage("一"));
    await store.appendMessage(assistantWithToolCall("t1"));
    await store.appendMessage(toolResultMessage("t1", "结果一"));
    await store.appendMessage(createUserMessage("二"));
    await store.appendMessage(createUserMessage("三"));

    const prep = store.prepareCompaction({
      maxApproxTokens: 1,
      keepRecentTokens: 2,
    });
    expect(prep).toBeDefined();
    const p = prep!;

    // 待压区域有内容 → token 数 > 0（route.ts 拿它跟 config.agent.minCompactTokens 比）
    expect(p.tokensToSummarize).toBeGreaterThan(0);
    expect(p.tokensToSummarize).toBeLessThanOrEqual(p.tokensBefore);

    cleanup();
  });

  it("没超限时 prepareCompaction 返回 undefined（不触发压缩）", async () => {
    const { store, cleanup } = makeStore();

    await store.appendMessage(createUserMessage("一"));
    await store.appendMessage(createUserMessage("二"));

    // 总量（2 token）都在保留预算 5 内 → 没有可压的
    expect(
      store.prepareCompaction({ maxApproxTokens: 1, keepRecentTokens: 5 }),
    ).toBeUndefined();
    // token 没超阈值不压
    expect(
      store.prepareCompaction({ maxApproxTokens: 10_000, keepRecentTokens: 1 }),
    ).toBeUndefined();

    cleanup();
  });

  it("消息很少（5 条）但有一条超大 toolResult：仍按 token 压掉它（2026-12-30 事故回归）", async () => {
    const { store, cleanup } = makeStore();

    await store.appendMessage(createUserMessage("简单介绍一下这个项目"));
    // 真实事故里第一轮一次调了两把工具：list_files(t1) + read_file(t2)
    await store.appendMessage(
      createAssistantMessage(
        [
          {
            type: "toolCall",
            id: "t1",
            name: "list_files",
            arguments: { path: "." },
          },
          {
            type: "toolCall",
            id: "t2",
            name: "read_file",
            arguments: { path: "package.json" },
          },
        ],
        "toolUse",
      ),
    );
    // 旧实现：5 条消息 <= keepRecentMessages(8) → 直接返回 undefined。
    // 现在：tokensBefore > 阈值就按 token 预算找切点，超大 toolResult 进待压区。
    await store.appendMessage(toolResultMessage("t1", "x".repeat(200_000)));
    await store.appendMessage(toolResultMessage("t2", "{}"));
    await store.appendMessage(createAssistantMessage([], "error"));

    const prep = store.prepareCompaction({
      maxApproxTokens: 1,
      keepRecentTokens: 20_000,
    });
    expect(prep).toBeDefined();
    const p = prep!;
    expect(
      p.messagesToSummarize.some(
        (message) =>
          message.role === "toolResult" && message.toolCallId === "t1",
      ),
    ).toBe(true);
    expect(p.tokensToSummarize).toBeGreaterThan(20_000);

    const kept = store
      .getEntries()
      .find(
        (entry): entry is MessageEntry =>
          entry.id === p.firstKeptEntryId && entry.type === "message",
      );
    expect(kept).toBeDefined();
    expect(kept!.message.role).not.toBe("toolResult");

    cleanup();
  });
});

// ============================================================
// 会话日志语义（原名"会话树语义"，B18 ② 补齐；C18 砍树后改名）
// 这是 Phase 5 task 面板 + 统计读数盘的地基行为。
// ⚠️ 原 3 个 switchLeaf 用例已随树一起删掉——它们测的是一个
//    **生产代码零调用**的能力，删掉是决策的一部分（C18 详案 §7.5）。
// ============================================================
describe("会话日志语义 —— todo / 统计", () => {
  it("appendTodo + getLatestTodos：取最后一条 todo", async () => {
    const { store, cleanup } = makeStore();

    // 还没有 todo → undefined
    expect(store.getLatestTodos()).toBeUndefined();

    await store.appendMessage(createUserMessage("一"));
    await store.appendTodo([{ content: "任务A", status: "pending" }]);
    expect(store.getLatestTodos()).toEqual([
      { content: "任务A", status: "pending" },
    ]);

    // todo 之后再追加消息：getLatestTodos 仍能取到最后一条 todo（todo 是会话事件）
    await store.appendMessage(createUserMessage("二"));
    expect(store.getLatestTodos()).toEqual([
      { content: "任务A", status: "pending" },
    ]);

    cleanup();
  });

  it("todo 整表替换语义：新 todo 条目覆盖旧条目（Phase 5 只读展示最新）", async () => {
    const { store, cleanup } = makeStore();

    await store.appendTodo([{ content: "旧清单", status: "pending" }]);
    await store.appendTodo([
      { content: "新任务1", status: "in_progress" },
      { content: "新任务2", status: "pending" },
    ]);

    expect(store.getLatestTodos()).toEqual([
      { content: "新任务1", status: "in_progress" },
      { content: "新任务2", status: "pending" },
    ]);

    cleanup();
  });

  it("stats：turns/tools/tokens 正确，todo/compaction 条目不计入", async () => {
    const { store, cleanup } = makeStore();

    await store.appendMessage(createUserMessage("一"));
    await store.appendMessage({
      role: "assistant",
      content: [text("第一轮回答")],
      stopReason: "stop",
      usage: { input: 10, output: 20, totalTokens: 30 },
      timestamp: Date.now(),
    });
    await store.appendMessage({
      role: "toolResult",
      toolCallId: "t1",
      toolName: "echo",
      content: [text("结果")],
      details: {},
      isError: false,
      timestamp: Date.now(),
    });
    await store.appendTodo([{ content: "任务", status: "pending" }]);

    const stats = store.stats();
    expect(stats.turns).toBe(1); // assistant 消息数
    expect(stats.tools).toBe(1); // toolResult 消息数
    expect(stats.tokens).toBe(30); // assistant usage.totalTokens 之和
    // todo 条目不干扰统计（本来就不计，但钉死：即使最后一条是 todo 也一样）

    cleanup();
  });
});

// ============================================================
// 线性日志（C18 砍树，2026-09-14）
// ============================================================
// ⚠️ **这块只有一条用例，而且不该多**：砍树对真实数据是**可证明的 no-op**
//    （实测 39/39 个会话文件都是干净的线性链，树遍历与顺序读逐条相同），
//    硬造"树读法会读错"的夹具就是在造不存在的状态（AGENTS 11.5 ②）。
//    **删掉的能力由 `tsc` 兜底**——`switchLeaf` / `getLeafId` / `parentId`
//    再也调不出来，编译期就拦住了，这比任何运行时用例都硬。
//    也**不写"读老格式文件"的兼容用例**：2026-09-14 数据已清空、探索期不做兼容；
//    而"忽略不认识的字段"本来就是 JSON 解析的默认行为（真去读 parentId 反而编译不过）。
describe("线性日志 —— 新写的条目不再带 parentId", () => {
  it("⭐ 新写的条目不再带 parentId（格式契约：砍干净，不留半拉子字段）", async () => {
    const { store, cleanup } = makeStore();
    try {
      await store.appendMessage(createUserMessage("新话"));

      const messageEntry = store
        .getEntries()
        .find((e) => e.type === "message")!;

      // 留着一个没人读的 parentId，就是又一次犯「写了没人读的字段」那个病
      // （同族：header.version / TraceSnapshot / message_update.message / 出网的 leafId）
      expect("parentId" in messageEntry).toBe(false);
    } finally {
      cleanup();
    }
  });
});

// ---------- C58：思考在两种文本口径里的去处 ----------

describe("思考 —— 估算算进去、摘要排除掉（C58 P1）", () => {
  /** 一条"思考 + 正文"的助手消息 */
  function messageWithReasoning(): AgentMessage {
    return {
      role: "assistant",
      content: [{ type: "reasoning", text: "想了很多很多" }, text("答案")],
      stopReason: "stop",
      usage: { input: 0, output: 0, totalTokens: 0 },
      timestamp: 1,
    };
  }

  it("estimateTokens 把思考算进去（思考会回传，真的占输入 token）", () => {
    const withReasoning = estimateTokens([messageWithReasoning()]);
    const textOnly = estimateTokens([
      {
        role: "assistant",
        content: [text("答案")],
        stopReason: "stop",
        usage: { input: 0, output: 0, totalTokens: 0 },
        timestamp: 1,
      },
    ]);

    expect(withReasoning).toBeGreaterThan(textOnly);
  });

  it("summarizeEntries 不掺思考（摘要只看正文）", () => {
    const summary = summarizeEntries([messageWithReasoning()]);

    expect(summary).toContain("答案");
    expect(summary).not.toContain("想了很多很多");
  });
});

// ---------- C115 1b：异步打开（不阻塞事件循环） ----------

describe("JsonlSessionStore.open —— 异步加载", () => {
  it("打开已有会话：条目与 id 计数都恢复，接着 append 不撞 id", async () => {
    const { store, filePath, cleanup } = makeStore();
    try {
      await store.appendMessage(createUserMessage("一"));
      await store.appendMessage(createUserMessage("二"));
      const opened = await JsonlSessionStore.open({
        filePath,
        cwd: "",
        sessionId: "test-session",
      });
      expect(opened.getEntries()).toEqual(store.getEntries());

      const nextId = await opened.appendMessage(createUserMessage("三"));
      expect(nextId).toBe("entry_3");
    } finally {
      cleanup();
    }
  });

  it("大文件加载期间事件循环仍在转（定时器能插进来）", async () => {
    const { filePath, cleanup } = makeStore();
    try {
      const header = readFileSync(filePath, "utf8").trim();
      const lines = [header];
      for (let i = 1; i <= 3000; i += 1) {
        lines.push(
          JSON.stringify({
            type: "message",
            id: `entry_${i}`,
            timestamp: new Date().toISOString(),
            message: createUserMessage(`消息 ${i}`),
          }),
        );
      }
      writeFileSync(filePath, `${lines.join("\n")}\n`, "utf8");

      let ticks = 0;
      const timer = setInterval(() => {
        ticks += 1;
      }, 0);
      try {
        const opened = await JsonlSessionStore.open({
          filePath,
          cwd: "",
          sessionId: "test-session",
        });
        expect(opened.getEntries().length).toBe(3001);
        expect(ticks).toBeGreaterThan(0);
      } finally {
        clearInterval(timer);
      }
    } finally {
      cleanup();
    }
  });
});

describe("C25：会话 settings 快照与缺失 usage", () => {
  it("updateSettings 追加完整快照，getLatestSettings 取最新；不进上下文", async () => {
    const { store, filePath, cleanup } = makeStore();
    try {
      expect(store.getLatestSettings()).toBeUndefined();
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
      });
      await store.updateSettings({
        model: { provider: "custom-bailian", model: "qwen3.7-plus" },
        reasoning: "low",
      });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "custom-bailian", model: "qwen3.7-plus" },
        reasoning: "low",
      });
      expect(store.buildContext()).toEqual([]);

      const written = readFileSync(filePath, "utf8")
        .trim()
        .split("\n")
        .slice(1)
        .map((line) => JSON.parse(line) as SessionEntry);
      expect(written).toMatchObject([
        {
          type: "settings",
          model: { provider: "deepseek", model: "deepseek-flash" },
          reasoning: "high",
        },
        {
          type: "settings",
          model: { provider: "custom-bailian", model: "qwen3.7-plus" },
          reasoning: "low",
        },
      ]);
      expect(written.every((entry) => entry.type === "settings")).toBe(true);
    } finally {
      cleanup();
    }
  });

  it("settings 省略 reasoning = 当前模型没有档位，不能继承上一条", async () => {
    const { store, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
      });
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        reasoning: "max",
      });
      await store.updateSettings({
        model: { provider: "deepseek", model: "no-reasoning-model" },
        reasoning: null,
      });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "no-reasoning-model" },
      });
    } finally {
      cleanup();
    }
  });

  it("旧 model/reasoning 只读兼容：按旧分界语义折叠，不改文件；新 settings 覆盖旧状态", async () => {
    const { filePath, cleanup } = makeStore();
    try {
      const legacy = [
        { type: "session", id: "test-session", timestamp: "t0", cwd: "" },
        {
          type: "model",
          id: "entry_1",
          timestamp: "t1",
          provider: "deepseek",
          model: "deepseek-flash",
          reasoning: "high",
        },
        {
          type: "reasoning",
          id: "entry_2",
          timestamp: "t2",
          level: "low",
        },
      ];
      writeFileSync(
        filePath,
        `${legacy.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
        "utf8",
      );
      const rawBefore = readFileSync(filePath, "utf8");
      const opened = await JsonlSessionStore.open({
        filePath,
        cwd: "",
        sessionId: "test-session",
      });
      expect(opened.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "low",
      });
      expect(readFileSync(filePath, "utf8")).toBe(rawBefore);

      await opened.updateSettings({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        reasoning: "high",
      });
      expect(opened.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        reasoning: "high",
      });
      const after = readFileSync(filePath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as SessionEntry);
      expect(after.map((entry) => entry.type)).toEqual([
        "session",
        "model",
        "reasoning",
        "settings",
      ]);
    } finally {
      cleanup();
    }
  });

  it("旧日志的 model 仍是档位分界：新 model 没带档位就清空旧档位", async () => {
    const { filePath, cleanup } = makeStore();
    try {
      const legacy = [
        { type: "session", id: "test-session", timestamp: "t0", cwd: "" },
        {
          type: "model",
          id: "entry_1",
          timestamp: "t1",
          provider: "deepseek",
          model: "deepseek-flash",
          reasoning: "high",
        },
        {
          type: "reasoning",
          id: "entry_2",
          timestamp: "t2",
          level: "low",
        },
        {
          type: "model",
          id: "entry_3",
          timestamp: "t3",
          provider: "deepseek",
          model: "no-reasoning-model",
        },
      ];
      writeFileSync(
        filePath,
        `${legacy.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
        "utf8",
      );
      const opened = await JsonlSessionStore.open({
        filePath,
        cwd: "",
        sessionId: "test-session",
      });
      expect(opened.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "no-reasoning-model" },
      });
    } finally {
      cleanup();
    }
  });

  it("旧日志只有 reasoning、还没有 model：兼容读取但不伪造模型", async () => {
    const { filePath, cleanup } = makeStore();
    try {
      const legacy = [
        { type: "session", id: "test-session", timestamp: "t0", cwd: "" },
        {
          type: "reasoning",
          id: "entry_1",
          timestamp: "t1",
          level: "low",
        },
      ];
      writeFileSync(
        filePath,
        `${legacy.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
        "utf8",
      );
      const opened = await JsonlSessionStore.open({
        filePath,
        cwd: "",
        sessionId: "test-session",
      });
      expect(opened.getLatestSettings()).toEqual({ reasoning: "low" });
    } finally {
      cleanup();
    }
  });

  it("C116：updateSettings 保字段——审批不被模型 / 思考更新冲掉，反之亦然", async () => {
    const { store, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
        approval: "bypass",
      });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
        approval: "bypass",
      });

      // 换模型：model 换、reasoning 跟目标档位、approval 保留
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        reasoning: "max",
      });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        reasoning: "max",
        approval: "bypass",
      });

      // 改思考：只改 reasoning；model / approval 保留
      await store.updateSettings({ reasoning: "low" });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        reasoning: "low",
        approval: "bypass",
      });

      // 改审批：只改 approval；model / reasoning 保留
      await store.updateSettings({ approval: "full" });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        reasoning: "low",
        approval: "full",
      });

      // reasoning: null 才是清空（省略 = 保持）
      await store.updateSettings({ reasoning: null });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-v4-pro" },
        approval: "full",
      });
    } finally {
      cleanup();
    }
  });

  it("C116：完全没有模型时 updateSettings 抛错、不写 settings", async () => {
    const { store, cleanup } = makeStore();
    try {
      await expect(
        store.updateSettings({ approval: "bypass" }),
      ).rejects.toThrow(/还没有模型/);
      expect(store.getLatestSettings()).toBeUndefined();
    } finally {
      cleanup();
    }
  });

  it("C146：allowedTools 随 settings 快照保存，改其它设置不冲掉；[] 可清空", async () => {
    const { store, filePath, cleanup } = makeStore();
    try {
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
        approval: "suggest",
        allowedTools: ["bash", "bash", "  ", "write_file"],
      });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-flash" },
        approval: "suggest",
        allowedTools: ["bash", "write_file"],
      });

      // 改审批 / 改思考都不冲掉名单
      await store.updateSettings({ approval: "bypass" });
      await store.updateSettings({ reasoning: "high" });
      expect(store.getLatestSettings()?.allowedTools).toEqual([
        "bash",
        "write_file",
      ]);

      // 重开 store（读盘）也还在
      const opened = await JsonlSessionStore.open({
        filePath,
        cwd: ".",
        sessionId: "test-session",
      });
      expect(opened.getLatestSettings()?.allowedTools).toEqual([
        "bash",
        "write_file",
      ]);

      // 传 [] 才是清空；不传是保持
      await store.updateSettings({ allowedTools: [] });
      expect(store.getLatestSettings()).toEqual({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
        approval: "bypass",
      });
    } finally {
      cleanup();
    }
  });

  it("成功回复但 usage 全 0 → tokensKnown=false；settings 条目不干扰统计", async () => {
    const { store, cleanup } = makeStore();
    try {
      await store.appendMessage(createUserMessage("hi"));
      await store.appendMessage({
        role: "assistant",
        content: [text("没报 usage")],
        stopReason: "stop",
        usage: { input: 0, output: 0, totalTokens: 0 },
        timestamp: 1,
      });
      await store.updateSettings({
        model: { provider: "deepseek", model: "deepseek-flash" },
      });
      const stats = store.stats();
      expect(stats).toMatchObject({
        turns: 1,
        tools: 0,
        tokens: 0,
        tokensKnown: false,
      });
    } finally {
      cleanup();
    }
  });
});
