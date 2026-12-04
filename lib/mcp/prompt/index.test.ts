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
// 第 6 步「未授权提醒」：配了但没批准的那些，模型也得知道
// ------------------------------------------------------------------
// 为什么要有：批准是**用户**的动作，在用户批准之前模型对这台 server
// 一无所知 —— 用户问"我配的那个怎么用不了"，模型只能干瞪眼。
describe("renderMcpServersSection —— 未授权提醒", () => {
  it("只有未启用的 ⇒ 出现「未启用」那一节，并指向 /mcp approve", () => {
    const section = renderMcpServersSection([
      { name: "groundapi", state: "pending", toolCount: 0, approved: false },
    ]);
    expect(section).toContain("## 已配置但未启用的 MCP server");
    expect(section).toContain("groundapi");
    expect(section).toContain("/mcp approve groundapi");
    // 关键：不许把它混进"可用的"那一节（模型会以为能调）
    expect(section).not.toContain("## 可用的 MCP server");
    expect(section).not.toContain("把工具");
  });

  it("配了一台在连、没批准 —— 仍然要提醒（否则用户以为白配了）", () => {
    const section = renderMcpServersSection([
      { name: "fs", state: "connecting", toolCount: 0, approved: true },
      { name: "groundapi", state: "pending", toolCount: 0, approved: false },
    ]);
    expect(section).toContain("已配置但未启用");
    expect(section).not.toContain("## 可用的 MCP server");
  });

  it("能用 + 未启用并存 ⇒ 两节都在，且各说各的", () => {
    const section = renderMcpServersSection([
      { name: "fs", state: "ready", toolCount: 14, approved: true },
      { name: "groundapi", state: "pending", toolCount: 0, approved: false },
    ]);
    expect(section).toContain("## 可用的 MCP server");
    expect(section).toContain("- fs：14 把工具");
    expect(section).toContain("## 已配置但未启用的 MCP server");
    expect(section).toContain("/mcp approve groundapi");
  });

  it("什么都没配 ⇒ 仍是空串（逐字节不变，不废缓存）", () => {
    expect(renderMcpServersSection([])).toBe("");
  });

  it("未启用的很多 ⇒ 整段也不超过 4096", () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      name: `server-${index}`,
      state: "pending",
      toolCount: 0,
      approved: false,
    }));
    expect(renderMcpServersSection(many).length).toBeLessThanOrEqual(4_096);
  });
});
