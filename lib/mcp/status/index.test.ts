// ============================================================
// lib/mcp/status/index.test.ts —— 「MCP 什么状态」这一份文字 + 那只查状态的手
// ============================================================
// 盯两件事：
//   ① 文字本身（0 台 / 待批准 / 已连上 / 配置有问题）—— 这是用户和模型**共同**的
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
  return { name: "fx", state: "ready", toolCount: 3, approved: true, ...over };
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

  it("待批准：把下一步（让用户敲 approve）直接写出来", () => {
    const rendered = renderMcpStatus({
      servers: [
        server({
          name: "slow",
          state: "pending",
          toolCount: 0,
          approved: false,
        }),
      ],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("slow：还没批准 · 未启用");
    expect(rendered).toContain("/mcp approve slow");
  });

  it("已连上：状态 + 工具数", () => {
    const rendered = renderMcpStatus({
      servers: [server()],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("已启用 1 / 待批准 0");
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
    expect(tool.description).toContain("/mcp approve");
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
