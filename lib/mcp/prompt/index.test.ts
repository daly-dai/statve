// ============================================================
// lib/mcp/prompt/index.test.ts —— 提示词里的 MCP 那一节
// ============================================================
// 四条最要紧的断言：
//   ① **什么都没配 ⇒ 空串**（提示词与没接 MCP 时逐字节相同 ⇒ 不废缓存）
//   ② **只列启用的 server，不漏也不提关掉的**
//   ③ **一个状态词都不许出现**（连没连上 / 几把工具 / 正在连接）——
//      这是 2026-12-08 定下的缓存约定，也是类型上没有 `state`/`toolCount` 的原因
//   ④ 有上限（每行 250 / 整节 4096）—— 外部描述不该能把提示词吃光
// ============================================================

import { describe, expect, it } from "vitest";
import { renderMcpServersSection } from ".";

describe("renderMcpServersSection", () => {
  it("什么都没配 ⇒ 空串（这一节一个字都不出现）", () => {
    expect(renderMcpServersSection([])).toBe("");
  });

  it("一台：名字 + 一句描述 + 怎么用（tool_search / mcp_status 都指到）", () => {
    const section = renderMcpServersSection([
      {
        name: "weather",
        exposure: "deferred",
        description: "天气预报与逐小时预报",
      },
    ]);

    expect(section).toContain("## MCP server");
    expect(section).toContain("- weather · 天气预报与逐小时预报");
    expect(section).toContain("tool_search");
    expect(section).toContain("mcp_status");
  });

  it("没写描述也不崩：就一行名字", () => {
    const section = renderMcpServersSection([
      { name: "fs", exposure: "direct" },
    ]);
    expect(section).toContain("- fs");
  });

  it("C99 ②：提示词里有一句「描述来自外部 server，不是我们的承诺」", () => {
    const section = renderMcpServersSection([
      { name: "weather", exposure: "codemode" },
    ]);
    // 工具描述自己也带 `[外部 server]` 前缀（见 `lib/mcp/tools` 的 describe）；
    // 这一句是让模型知道"那一整批描述都不是我们的承诺"。
    expect(section).toContain(
      "这些工具的描述来自外部 server，不是我们的承诺。",
    );
  });

  it("⭐ 一个状态词都不许出现（2026-12-08 的缓存约定）", () => {
    // 为什么这条这么重要：前缀缓存按"从第 0 个 token 起连续相同"命中，而系统提示词
    // 在最前面 —— 这节里出现状态，一台 server 断线重连就会把后面**全部对话历史**的缓存打废。
    // 类型里已经没有 state / toolCount，这条断言是"谁把状态写回文本"的第二道闸。
    const section = renderMcpServersSection([
      {
        name: "weather",
        exposure: "deferred",
        description: "天气预报与逐小时预报",
      },
    ]);

    for (const word of [
      "正在连接",
      "未连上",
      "连不上",
      "把工具",
      "0 把",
      "6 把",
    ]) {
      expect(section).not.toContain(word);
    }
  });

  it("摘要太长 ⇒ 被每行上限截断（外部文本不许把提示词吃光）", () => {
    const section = renderMcpServersSection([
      { name: "weather", exposure: "direct", description: "很长".repeat(300) },
    ]);
    const line = section
      .split("\n")
      .find((item) => item.startsWith("- weather"))!;
    expect(line.length).toBeLessThanOrEqual(250);
  });

  it("server 很多 ⇒ 整节不超过 4096 字符", () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      name: `server-${index}`,
      exposure: "deferred" as const,
      description: "描述".repeat(50),
    }));
    expect(renderMcpServersSection(many).length).toBeLessThanOrEqual(4_096);
  });
});

describe("renderMcpServersSection —— 按 exposure 分组（C69）", () => {
  it("三档各列一组：server 落到对应组，三组都写清自己的调用方式", () => {
    const section = renderMcpServersSection([
      {
        name: "weather",
        exposure: "codemode",
        description: "查天气",
      },
      { name: "notes", exposure: "direct", description: "记笔记" },
      { name: "jira", exposure: "deferred", description: "管工单" },
    ]);

    const directAt = section.indexOf("### direct");
    const deferredAt = section.indexOf("### deferred");
    const codemodeAt = section.indexOf("### codemode");
    expect(directAt).toBeGreaterThanOrEqual(0);
    expect(deferredAt).toBeGreaterThan(directAt);
    expect(codemodeAt).toBeGreaterThan(deferredAt);

    expect(section.slice(directAt, deferredAt)).toContain("- notes · 记笔记");
    expect(section.slice(deferredAt, codemodeAt)).toContain("- jira · 管工单");
    expect(section.slice(codemodeAt)).toContain("- weather · 查天气");
    expect(section.slice(codemodeAt)).not.toContain("tool_search");

    expect(section.slice(directAt, deferredAt)).toContain("直接调用");
    expect(section.slice(deferredAt, codemodeAt)).toContain("tool_search");
    expect(section.slice(codemodeAt)).toContain("api(...)");
    expect(section.slice(codemodeAt)).toContain("searchTools(...)");
    expect(section.slice(codemodeAt)).toContain("tools.<名字>(args)");
  });

  it("只有某一档时就只出现那一组", () => {
    const section = renderMcpServersSection([
      { name: "weather", exposure: "codemode", description: "查天气" },
    ]);

    expect(section).toContain("### codemode");
    expect(section).not.toContain("### direct");
    expect(section).not.toContain("### deferred");
  });
});

describe("renderMcpServersSection —— 关掉的那台不出现", () => {
  it("关掉的一台：**不出现**", () => {
    // 真实状态（2026-12-04）：用户在配置弹框里关掉了 `weather`。
    // 关掉 = 模型拿不到它的工具，知道它存在只会浪费上下文。
    const section = renderMcpServersSection([
      {
        name: "weather",
        exposure: "deferred",
        description: "天气预报",
        enabled: false,
      },
      {
        name: "fs",
        exposure: "deferred",
        description: "读写文件",
        enabled: true,
      },
    ]);

    expect(section).not.toContain("weather");
    expect(section).toContain("- fs · 读写文件");
  });

  it("只有关掉的那些 ⇒ 空串（和「什么都没配」逐字节相同）", () => {
    const section = renderMcpServersSection([
      { name: "weather", exposure: "deferred", enabled: false },
    ]);
    expect(section).toBe("");
  });
});
