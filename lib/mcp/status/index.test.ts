// ============================================================
// lib/mcp/status/index.test.ts —— 「MCP 什么状态」这一份文字 + 那只查状态的手
// ============================================================
// 盯两件事：
//   ① 文字本身（0 台 / 已关闭 / 已连上 / 配置有问题）—— 这是用户和模型**共同**的
//      唯一信息源，错一个字两边一起错
//   ② 工具的门面：`readOnlyHint`（决定会不会弹审批框）与 `description`
//      —— 系统提示词里关于 MCP 一个字都没有，**全部前提只能靠这段描述**
// ============================================================

import { describe, expect, it } from "vitest";
import {
  createMcpStatusTool,
  renderMcpStatus,
  type McpServerReadout,
} from "./index";

const CONFIG_PATH = "C:\\data\\mcp.json";

/** 一台读数的基准值（只覆盖关心的字段） */
function server(over: Partial<McpServerReadout> = {}): McpServerReadout {
  return {
    name: "fx",
    state: "ready",
    toolCount: 3,
    enabled: true,
    ...over,
  };
}

describe("renderMcpStatus —— 一份文字，两个读者（用户 / 模型）", () => {
  it("0 台：说清没配、配在哪、改完怎么生效", () => {
    const rendered = renderMcpStatus({
      servers: [],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("MCP：0 台");
    expect(rendered).toContain(CONFIG_PATH);
    expect(rendered).toContain("/reload");
  });

  it("⭐ 宿主已重载（旧快照）⇒ 不许说「还没有配置任何 server」（P0-2）", () => {
    // 真实状态：`/reload` 或改 `mcp.json` 会重建宿主，`dispose()` 把 runtimes 清空。
    // 手里还攥着旧宿主的那一轮去读状态就得到 `servers: []` —— 而配置文件里明明有 4 台。
    // 空数组在这里有两种完全不同的含义，必须区分开，否则就是"对着自己的文件说假话"。
    const rendered = renderMcpStatus({
      servers: [],
      problems: [],
      configPath: CONFIG_PATH,
      stale: true,
    });

    expect(rendered).not.toContain("还没有配置任何 server");
    expect(rendered).toContain("宿主已重载");
  });

  it("已连上：状态 + 工具数", () => {
    const rendered = renderMcpStatus({
      servers: [server()],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("启用 1");
    expect(rendered).toContain("fx：已连上 · 3 把工具");
  });

  it("配置问题：说清是文件级还是某一台", () => {
    const rendered = renderMcpStatus({
      servers: [server()],
      problems: [
        { scope: "file", message: "JSON 第 3 行少个逗号" },
        { scope: "server", server: "groundapi", message: "第一版只支持 stdio" },
      ],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("配置问题 2 条");
    expect(rendered).toContain("配置文件：JSON 第 3 行少个逗号");
    expect(rendered).toContain("groundapi：第一版只支持 stdio");
  });

  it("关掉的一台：列出来并说「在配置里关掉了」，**不是**说「0 台」", () => {
    // 真实状态（2026-12-04 起）：用户在配置弹框里关掉了唯一的那台 server。
    // 这时如果说「0 台（还没有配置任何 server）」，就是对着自己的配置文件说假话 ——
    // 用户会以为配置丢了。
    const rendered = renderMcpStatus({
      servers: [
        server({
          name: "weather",
          state: "stopped",
          toolCount: 0,
          enabled: false,
        }),
      ],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("MCP：1 台");
    expect(rendered).toContain("已关闭 1");
    expect(rendered).toContain("weather：在配置里关掉了");
    expect(rendered).toContain("配置弹框");
    // 关掉的**不该**被说成"还没批准"（它可能早就批准过）
    expect(rendered).not.toContain("还没批准");
    expect(rendered).not.toContain("还没有配置任何 server");
  });
});

describe("mcp_status —— 模型自己查状态的那只手", () => {
  it("声明只读 ⇒ 审批层不问人（E5：只有明确 true 才放行）", () => {
    const tool = createMcpStatusTool({
      read: () => "",
      configPath: CONFIG_PATH,
    });

    expect(tool.name).toBe("mcp_status");
    expect(tool.annotations?.readOnlyHint).toBe(true);
  });

  it("description 自带全部前提（系统提示词里没有别的 MCP 说明可依靠）", () => {
    const tool = createMcpStatusTool({
      read: () => "",
      configPath: CONFIG_PATH,
    });

    expect(tool.description).toContain("MCP");
    expect(tool.description).toContain(CONFIG_PATH);
    // 2026-12-04：批准门删了，这句话也不该再教模型去敲 `/mcp approve`
    expect(tool.description).not.toContain("/mcp approve");
    expect(tool.description).toContain("配置界面");
  });

  it("执行时现取文本：请求开始时还在连、执行时可能已连上", async () => {
    let current = "第一版";
    const tool = createMcpStatusTool({
      read: () => current,
      configPath: CONFIG_PATH,
    });

    const first = await tool.execute({});
    current = "第二版";
    const second = await tool.execute({});

    expect(first.content[0]).toMatchObject({ type: "text", text: "第一版" });
    expect(second.content[0]).toMatchObject({ type: "text", text: "第二版" });
  });
});
