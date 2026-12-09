// ============================================================
// request-view 单测（C87）
// ============================================================
// 测的是接缝：装配出来的东西与"页面看到的东西"是不是同一份。
// 不读用户真配置、不连真 server、不写用户数据根 —— 会话放临时目录，MCP 用假宿主。
//
// ⚠️ 夹具纪律（AGENTS 11.5 ②）：临时会话里只放"真实会产生"的消息形状
// （user / assistant / notice / compactionSummary）——它们都由 `lib/message` 的
// 工厂造，和真管道同源，不是我手拼的对象。

import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonlSessionStore } from "@/lib/session";
import {
  createAssistantMessage,
  createCompactionSummaryMessage,
  createNoticeMessage,
  createUserMessage,
  text,
} from "@/lib/message";
import type { ToolContext } from "@/lib/tools";
import type { McpRequestTools } from "@/lib/mcp/runtime";
import { describeRequest, prepareModelRequest } from ".";

const cleanup: string[] = [];

afterEach(async () => {
  for (const dir of cleanup.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 临时会话（真 store，真落盘 —— 与生产同一套 buildContext） */
async function makeStore(): Promise<{
  dir: string;
  store: JsonlSessionStore;
}> {
  const dir = await mkdtemp(join(tmpdir(), "c87-request-view-"));
  cleanup.push(dir);
  const store = new JsonlSessionStore({
    filePath: join(dir, "session.jsonl"),
    cwd: dir,
    sessionId: "s_test",
  });
  return { dir, store };
}

function makeContext(workspaceRoot: string): ToolContext {
  return { workspaceRoot, skillsRoots: [] };
}

const EMPTY_MCP: McpRequestTools = {
  tools: [],
  servers: [],
  problems: [],
  stale: false,
};

const MODEL = {
  label: "deepseek",
  model: "deepseek-v4-flash",
  contextWindow: 1_000_000,
} as const;

describe("describeRequest —— 请求观察页的数据", () => {
  it("⭐ 提示词 = blocks 拼回去，且工具/上下文来自同一套装配", async () => {
    const { dir, store } = await makeStore();
    await store.appendMessage(createUserMessage("把这件事做了"));
    await store.appendMessage(createAssistantMessage([text("好")]));

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });

    // 页面显示的全文 == 分块拼回去（逐字节）
    expect(view.prompt.text).toBe(
      view.prompt.blocks.map((block) => block.text).join("\n"),
    );
    expect(view.prompt.chars).toBe(view.prompt.text.length);
    expect(view.prompt.hash).toMatch(/^[0-9a-f]{12}$/);

    // 内置工具在；没配 MCP 时不会凭空多出远端工具
    const names = view.tools.items.map((tool) => tool.name);
    expect(names).toContain("read_file");
    expect(names.every((name) => !name.startsWith("mcp__"))).toBe(true);
    expect(view.tools.count).toBe(view.tools.items.length);

    // 上下文：两条消息、role 与预览都在；history 统计的是会话文件
    expect(view.context.count).toBe(2);
    expect(view.context.items.map((item) => item.role)).toEqual([
      "user",
      "assistant",
    ]);
    expect(view.context.items[0]?.preview).toBe("把这件事做了");
    expect(view.context.history.turns).toBe(1);
    expect(view.context.compacted).toBe(false);

    // 工作区没有 AGENTS.md ⇒ memory.present=false（不假装有）
    expect(view.memory.present).toBe(false);
    expect(view.memory.path.endsWith("AGENTS.md")).toBe(true);
  });

  it("⭐ 压缩摘要给全文、notice 标「不发给模型」", async () => {
    const { dir, store } = await makeStore();
    await store.appendMessage(
      createCompactionSummaryMessage("旧对话摘要正文", 12_000, Date.now()),
    );
    await store.appendMessage(
      createNoticeMessage("mcp-status", "MCP：4 台（已连接 3）", Date.now()),
    );
    await store.appendMessage(createUserMessage("继续"));

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });

    const [summary, notice] = view.context.items;
    expect(summary?.role).toBe("compactionSummary");
    expect(summary?.summary).toBe("旧对话摘要正文");
    expect(summary?.tokensBefore).toBe(12_000);
    expect(summary?.sentToModel).toBe(true);

    expect(notice?.role).toBe("notice");
    expect(notice?.sentToModel).toBe(false);
    expect(notice?.source).toBe("notice:mcp-status");
    expect(view.context.compacted).toBe(true);
  });

  it("MCP 工具带 origin=mcp 与 server；宿主内置的 mcp_* 没有 server", async () => {
    const { dir, store } = await makeStore();
    const mcpTools: McpRequestTools["tools"] = [
      {
        name: "mcp__weather__get_forecast",
        description: "取天气预报",
        parameters: { type: "object", properties: {} },
        execute: async () => ({ content: [] }),
        guidelines: ["先确认城市。"],
      },
      {
        name: "mcp_status",
        description: "看 MCP 状态",
        parameters: { type: "object", properties: {} },
        execute: async () => ({ content: [] }),
      },
    ];

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: {
        toolsForRequest: () => ({
          tools: mcpTools,
          servers: [
            { name: "weather", state: "ready", toolCount: 1, enabled: true },
          ],
          problems: [],
          stale: false,
        }),
      },
    });

    const forecast = view.tools.items.find(
      (tool) => tool.name === "mcp__weather__get_forecast",
    );
    expect(forecast?.origin).toBe("mcp");
    expect(forecast?.server).toBe("weather");
    expect(forecast?.guidelines).toEqual(["先确认城市。"]);
    // parameters 原样（不截断、不改写）
    expect(forecast?.parameters).toEqual({
      type: "object",
      properties: {},
    });

    const status = view.tools.items.find((tool) => tool.name === "mcp_status");
    expect(status?.origin).toBe("mcp");
    expect(status?.server).toBeUndefined();
    expect(view.mcp.servers[0]?.name).toBe("weather");
  });

  it("prepareModelRequest：systemPrompt 与 blocks 同源（观察页的根不变量）", async () => {
    const { dir, store } = await makeStore();
    const prepared = await prepareModelRequest({
      toolContext: makeContext(dir),
      store,
      skills: [],
      diagnostics: [],
      recorder: { runId: "test_run" },
      send: () => undefined,
      host: { toolsForRequest: () => EMPTY_MCP },
    });

    expect(prepared.systemPrompt).toBe(
      prepared.blocks.map((block) => block.text).join("\n"),
    );
    expect(prepared.blocks.map((block) => block.id)).toContain(
      "tool-principles",
    );
  });

  it("⭐ 每次调用都重读 AGENTS.md（观察页不缓存，改完立刻能看见）", async () => {
    const { dir, store } = await makeStore();
    await writeFile(join(dir, "AGENTS.md"), "旧规矩", "utf8");

    const first = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });
    expect(first.prompt.text).toContain("旧规矩");
    expect(first.memory.present).toBe(true);

    // 改文件但不碰 store / 不重启 —— 下一次调用必须读到新内容
    await writeFile(join(dir, "AGENTS.md"), "新规矩", "utf8");
    const second = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });
    expect(second.prompt.text).toContain("新规矩");
    expect(second.prompt.text).not.toContain("旧规矩");
    expect(second.prompt.hash).not.toBe(first.prompt.hash);
  });
});
