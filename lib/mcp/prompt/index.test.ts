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

  it("server 很多 ⇒ 整节不超过 4096 字符", () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      name: `server-${index}`,
      state: "ready",
      toolCount: 3,
    }));
    expect(renderMcpServersSection(many).length).toBeLessThanOrEqual(4_096);
  });
});
