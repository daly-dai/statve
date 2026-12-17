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
    exposure: "deferred",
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

  it("已连上：分组 + 名字 · 描述 · 工具数", () => {
    const rendered = renderMcpStatus({
      servers: [server({ description: "读写本地文件" })],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("已连接 1");
    expect(rendered).toContain("已连接");
    // 两行一台：名字行只放「名字 · 工具数」，描述缩进到下一行（否则每台都占满整行）
    expect(rendered).toContain("fx · 3 把工具\n    读写本地文件");
  });

  it("⭐ 分组：能用的一眼看得出来，连不上/已关闭各自成组（C85）", () => {
    // 真实状态（2026-12-08）：4 台里 2 台连上、1 台在退避、1 台被用户关掉。
    // 等长列表要一行行读才知道谁能用 —— 分组之后"已连接"那组就是答案。
    const rendered = renderMcpStatus({
      servers: [
        server({ name: "deepwiki", state: "ready", toolCount: 3 }),
        server({ name: "parallel", state: "ready", toolCount: 7 }),
        server({
          name: "weather",
          state: "backoff",
          toolCount: 0,
          lastError: "spawn npx ENOENT",
        }),
        server({
          name: "libgen",
          state: "stopped",
          toolCount: 0,
          enabled: false,
        }),
      ],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("MCP：4 台（已连接 2 · 连不上 1 · 已关闭 1）");
    // 三个分组标题都在，且顺序是"能用 → 有问题 → 被关掉"
    const order = ["已连接", "连不上", "已关闭"].map((title) =>
      rendered.indexOf(`\n${title}\n`),
    );
    expect(order[0]).toBeGreaterThan(-1);
    expect(order[1]).toBeGreaterThan(order[0]);
    expect(order[2]).toBeGreaterThan(order[1]);
    // 失败原因单独一行，不挤在行尾
    expect(rendered).toContain("上次失败：spawn npx ENOENT");
  });

  it("⭐ 「正在连接」不是「连不上」（用户 2026-12-08 当场指出）", () => {
    // 真实状态：每次重启 dev，几台都会先经过 connecting。把它算进"连不上"
    // 等于每次开机都告诉用户"出故障了" —— 它只是正常路径上的一瞬间。
    const rendered = renderMcpStatus({
      servers: [
        server({ name: "deepwiki", state: "ready", toolCount: 3 }),
        server({ name: "parallel", state: "connecting", toolCount: 0 }),
        server({ name: "weather", state: "backoff", toolCount: 0 }),
      ],
      problems: [],
      configPath: CONFIG_PATH,
    });

    expect(rendered).toContain("已连接 1 · 正在连接 1 · 连不上 1");
    // 分组顺序：已连接 → 正在连接 → 连不上
    expect(rendered.indexOf("\n正在连接\n")).toBeLessThan(
      rendered.indexOf("\n连不上\n"),
    );
  });

  it("概览不为 0 的档**不出现**（「连不上 0」是噪音）", () => {
    const rendered = renderMcpStatus({
      servers: [server()],
      problems: [],
      configPath: CONFIG_PATH,
    });
    expect(rendered).toContain("已连接 1");
    expect(rendered).not.toContain("连不上 0");
    expect(rendered).not.toContain("已关闭 0");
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
    expect(rendered).toContain("weather");
    expect(rendered).toContain("在配置里关掉了");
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
