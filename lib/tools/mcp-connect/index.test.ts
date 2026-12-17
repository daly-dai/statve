// ============================================================
// lib/tools/mcp-connect/index.test.ts —— 工具壳（真的能力在 manager 那边测）
// ============================================================
// 这里只钉三件事：**文案说得对**、**参数透传对**、**两条腿都写了**。
// 能力本身（七态 / 退避 / 超时）在 `lib/mcp/manager/force-connect` 测 ——
// 两层分开测，失败时一眼知道是"话说错了"还是"事做错了"。
// ============================================================

import { describe, expect, it } from "vitest";
import type { ForceConnectResult, RemoteTool } from "../../mcp/manager";
import { createMcpConnectTool, type McpConnectDeps } from ".";

function tool(name: string): RemoteTool {
  return {
    name,
    description: `${name} 的说明`,
    inputSchema: { type: "object" },
  };
}

function outcome(
  patch: Partial<ForceConnectResult> & Pick<ForceConnectResult, "ok">,
): ForceConnectResult {
  return {
    name: "weather",
    state: patch.ok ? "ready" : "backoff",
    tools: [],
    durationMs: 1_200,
    ...patch,
  };
}

/** 收集：connect 被谁用什么参数调过；activateToolsOf 返回什么公开名 */
function setup(input: {
  connect: McpConnectDeps["connect"];
  activated?: string[];
}) {
  const connectCalls: Array<{ server: string; force?: boolean }> = [];
  const activateCalls: string[] = [];
  const toolObject = createMcpConnectTool({
    connect: (server, options) => {
      connectCalls.push({ server, ...options });
      return input.connect(server, options);
    },
    activateToolsOf: (server) => {
      activateCalls.push(server);
      return input.activated ?? [];
    },
  });
  return { toolObject, connectCalls, activateCalls };
}

/** 正文 = 所有 text 块拼起来（与 `tool_search` 的测试同一种取法） */
function textOf(result: { content: unknown[] }): string {
  return result.content
    .map((block) =>
      typeof block === "object" && block !== null && "text" in block
        ? String((block as { text: unknown }).text)
        : "",
    )
    .join("");
}

describe("mcp_connect —— 给模型的那把「强制连一次」", () => {
  it("成功：报工具名 + 当场激活 + 写 `[activated: 公开名]` 标记（两条腿）", async () => {
    // 真实形态：模型刚调过 tool_search 没结果 / 冷启动 3s 没等到，于是强制连一次。
    const { toolObject, connectCalls, activateCalls } = setup({
      connect: async () =>
        outcome({ ok: true, tools: [tool("get_forecast"), tool("get_now")] }),
      activated: ["mcp__weather__get_forecast", "mcp__weather__get_now"],
    });

    const result = await toolObject.execute({ server: "weather" });
    const body = textOf(result);

    expect(connectCalls).toEqual([{ server: "weather", force: false }]);
    expect(activateCalls).toEqual(["weather"]);
    expect(body).toContain("get_forecast");
    expect(body).toContain("现在就能调用");
    // ⚠️ 标记必须是**公开名**：重放层按公开名去候选池里挑
    expect(body).toContain(
      "[activated: mcp__weather__get_forecast, mcp__weather__get_now]",
    );
    expect(result.details).toMatchObject({
      activated: ["mcp__weather__get_forecast", "mcp__weather__get_now"],
    });
  });

  it("本来就连着：说清「没有重连」，并给 `force: true` 这条升级路", async () => {
    // 真实原因：模型不确定该不该重连 —— 打断一条好好的连接是浪费；
    // 但网络切换后的"假 ready"需要一条出路，所以必须把 force 说出来。
    const { toolObject, connectCalls } = setup({
      connect: async () =>
        outcome({ ok: true, reused: "ready", tools: [tool("a")] }),
      activated: ["mcp__weather__a"],
    });

    const body = textOf(await toolObject.execute({ server: "weather" }));

    expect(body).toContain("本来就是连着的");
    expect(body).toContain("force: true");
    expect(connectCalls).toEqual([{ server: "weather", force: false }]);
  });

  it("codemode 档：没有可见激活；提示去脚本目录用 api()/searchTools() 查看", async () => {
    const { toolObject } = setup({
      connect: async () => outcome({ ok: true, tools: [tool("get_forecast")] }),
      activated: [],
    });

    const result = await toolObject.execute({ server: "weather" });
    const body = textOf(result);

    expect(body).toContain("codemode 档");
    expect(body).toContain('api("weather")');
    expect(body).toContain("searchTools");
    expect(body).not.toContain("现在就能调用");
    expect(body).not.toContain("[activated:");
    expect(result.details).toMatchObject({ activated: [] });
  });

  it("失败：把 server 自己说的原因原样贴出来，并明确「不下结论」", async () => {
    // 真实原因：`npx -y` 失败时进程起得来、真正的话在 stderr 里 —— 不贴原文模型只能瞎猜。
    const { toolObject } = setup({
      connect: async () =>
        outcome({
          ok: false,
          state: "backoff",
          error: "「weather」现在没连上（连不上，正在重试）。",
          lastError:
            "连不上 MCP server「weather」：spawn npx ENOENT\n--- server stderr ---\nnpm error 404",
        }),
    });

    const body = textOf(await toolObject.execute({ server: "weather" }));

    expect(body).toContain("没能让「weather」连上");
    expect(body).toContain("ENOENT");
    expect(body).toContain("npm error 404");
    expect(body).toContain("不要自己下");
  });

  it("关闭态：能力层已经拒绝时，原样把「开关只能由用户打开」交给模型", async () => {
    const { toolObject } = setup({
      connect: async () =>
        outcome({
          ok: false,
          error:
            "「weather」在配置里是关着的（enabled: false）—— 开关只能由用户在配置界面打开。",
        }),
    });

    const body = textOf(await toolObject.execute({ server: "weather" }));

    expect(body).toContain("关着");
    expect(body).toContain("用户");
  });

  it("不给 server：一次连接都不起，直接指路 `mcp_status`", async () => {
    const { toolObject, connectCalls } = setup({
      connect: async () => outcome({ ok: true, tools: [] }),
    });

    const body = textOf(await toolObject.execute({}));

    expect(connectCalls).toHaveLength(0);
    expect(body).toContain("需要 `server`");
    expect(body).toContain("mcp_status");
  });

  it("连上但没有工具：如实说「没有提供任何工具」，且不写空标记", async () => {
    const { toolObject } = setup({
      connect: async () => outcome({ ok: true, tools: [] }),
      activated: [],
    });

    const result = await toolObject.execute({ server: "weather" });
    const body = textOf(result);

    expect(body).toContain("没有提供任何工具");
    expect(body).not.toContain("[activated:");
    expect(result.details).toMatchObject({ activated: [] });
  });

  it("force 原样透传（模型显式要「重连一次」时）", async () => {
    const { toolObject, connectCalls } = setup({
      connect: async () => outcome({ ok: true, tools: [tool("a")] }),
      activated: ["mcp__weather__a"],
    });

    await toolObject.execute({ server: "weather", force: true });

    expect(connectCalls).toEqual([{ server: "weather", force: true }]);
  });
});
