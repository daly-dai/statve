// ============================================================
// lib/mcp/prompt/index.test.ts —— 提示词里的 MCP 那一节
// ============================================================
// 两条最要紧的断言：
//   ① **没有可用的 server ⇒ 返回空串**（提示词与没接 MCP 时逐字节相同 ⇒ 不废缓存）
//   ② 有上限（每行 250 / 整节 4096）—— 外部描述不该能把提示词吃光
// ============================================================

import { describe, expect, it } from "vitest";
import { renderMcpServersSection } from ".";

describe("renderMcpServersSection", () => {
  it("没有 server ⇒ 空串（这一节一个字都不出现）", () => {
    expect(renderMcpServersSection([])).toBe("");
  });

  it("server 都还没连上（0 把）⇒ 也当没有（不给模型一个搜不到东西的名单）", () => {
    expect(
      renderMcpServersSection([
        { name: "fs", state: "connecting", toolCount: 0 },
      ]),
    ).toBe("");
  });

  it("正常一台：名字 + 工具数 + 怎么用（同时教 query 与 server 两种用法）", () => {
    const section = renderMcpServersSection([
      { name: "fs", state: "ready", toolCount: 14 },
    ]);
    expect(section).toContain("## 可用的 MCP server");
    expect(section).toContain("- fs：14 把工具");
    expect(section).toContain("tool_search");
    expect(section).toContain("query");
    expect(section).toContain("server");
  });

  it("没连上但手里还有上一代工具 ⇒ 标出来（模型该知道调用可能失败）", () => {
    const section = renderMcpServersSection([
      { name: "fs", state: "backoff", toolCount: 14 },
    ]);
    expect(section).toContain("未连上");
  });

  it("⭐ 带上「这台是干什么的」—— 没有它模型只知道“有 6 把”（2026-12-04）", () => {
    // 真机现场：提示词只有「weather：6 把工具」⇒ 查天气时模型直接去 web_search。
    // pi 的 mcp_servers 段正是每台带一句摘要（config.description → instructions）。
    const section = renderMcpServersSection([
      {
        name: "weather",
        state: "ready",
        toolCount: 6,
        description: "天气预报与逐小时预报（Open-Meteo 数据源）",
      },
    ]);

    expect(section).toContain(
      "- weather：6 把工具 · 天气预报与逐小时预报（Open-Meteo 数据源）",
    );
  });

  it("摘要太长 ⇒ 被每行上限截断（外部文本不许把提示词吃光）", () => {
    const section = renderMcpServersSection([
      {
        name: "weather",
        state: "ready",
        toolCount: 6,
        description: "很长".repeat(300),
      },
    ]);
    const line = section
      .split("\n")
      .find((item) => item.startsWith("- weather"))!;
    expect(line.length).toBeLessThanOrEqual(250);
  });

  it("server 很多 ⇒ 整节不超过 4096 字符", () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      name: `server-${index}`,
      state: "ready",
      toolCount: 3,
    }));
    expect(renderMcpServersSection(many).length).toBeLessThanOrEqual(4_096);
  });
});

// ------------------------------------------------------------------
// 2026-12-04：批准门删掉之后，「已配置但未启用」那一节整个消失
// ------------------------------------------------------------------
// 原来这一节的存在理由：批准是**用户**的动作，在用户批准之前模型对这台 server
// 一无所知 —— 用户问"我配的那个怎么用不了"，模型只能干瞪眼。
// 现在没有"待批准"这个中间态了：一台 server 要么开着（进「可用」那节）、
// 要么被用户关掉（连提都不提 —— 模型改不了开关，知道也只会浪费上下文）。
describe("renderMcpServersSection —— 关闭的那台不出现", () => {
  it("0 把工具（还没连上）⇒ 空串，不给模型一个搜不到东西的名单", () => {
    const section = renderMcpServersSection([
      { name: "groundapi", state: "connecting", toolCount: 0 },
    ]);
    expect(section).toBe("");
  });

  it("什么都没配 ⇒ 仍是空串（逐字节不变，不废缓存）", () => {
    expect(renderMcpServersSection([])).toBe("");
  });

  it("关掉的一台：**不出现**（哪怕它手里还有上一代工具）", () => {
    // 真实状态（2026-12-04）：用户在配置弹框里关掉了 `weather`，而它关之前
    // 已经连上过、工具清单还留着（`backoff` 期间也是保留的）——
    // 所以"0 把工具"不能当判据，必须显式看 `enabled`。
    const section = renderMcpServersSection([
      {
        name: "weather",
        state: "stopped",
        toolCount: 6,
        enabled: false,
      },
      {
        name: "fs",
        state: "ready",
        toolCount: 3,
        enabled: true,
      },
    ]);

    expect(section).not.toContain("weather");
    expect(section).toContain("- fs：3 把工具");
  });

  it("只有关掉的那些 ⇒ 空串（和「什么都没配」逐字节相同）", () => {
    const section = renderMcpServersSection([
      {
        name: "weather",
        state: "stopped",
        toolCount: 0,
        enabled: false,
      },
    ]);
    expect(section).toBe("");
  });

  it("server 很多 ⇒ 整段也不超过 4096", () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      name: `server-${index}`,
      state: "ready",
      toolCount: 3,
    }));
    expect(renderMcpServersSection(many).length).toBeLessThanOrEqual(4_096);
  });
});
