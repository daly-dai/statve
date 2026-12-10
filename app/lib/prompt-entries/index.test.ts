// ============================================================
// prompt-entries 单测（C98）
// ============================================================
// 每条用例的最后一行都是同一个判据：`rebuild(parse(text)) === text`。
// 这不是"顺手加的断言"——它是这屏能继续叫"看到的就是发出去的"的唯一依据。

import { describe, expect, it } from "vitest";
import { parsePromptText, rebuildPromptText, type PromptEntry } from ".";

/** 真实形态：技能清单块（节选，含折行的长描述 —— 现场 30 条长这样） */
const SKILLS = `## 技能
以下技能可用。开始一项明确匹配某个技能的任务之前，先用 \`skill\` 工具加载它。

- \`ai-article\`: AI 类文章撰写。三种风格：安装教程、产品评测、面试八股。
- \`archify\`: Create validated architecture, workflow, sequence, data-flow,
lifecycle/state, ERD, class, tree, timeline, and waterfall diagrams.
- \`teach\`: Teach the user a new skill or concept, within this workspace.`;

describe("parsePromptText / rebuildPromptText", () => {
  it("⭐ 真实技能清单：条数与名字对，且拼回去逐字节相等", () => {
    const entries = parsePromptText(SKILLS);
    const items = entries.filter((entry) => entry.kind === "item");

    expect(items.map((entry) => entry.name)).toEqual([
      "ai-article",
      "archify",
      "teach",
    ]);
    expect(items[0]?.description).toBe(
      "AI 类文章撰写。三种风格：安装教程、产品评测、面试八股。",
    );
    expect(rebuildPromptText(entries)).toBe(SKILLS);
  });

  it("续行并入上一条（描述里带换行），拼回去仍相等", () => {
    const entries = parsePromptText(SKILLS);
    const archify = entries.find(
      (entry): entry is Extract<PromptEntry, { kind: "item" }> =>
        entry.kind === "item" && entry.name === "archify",
    );

    expect(archify).toBeDefined();
    expect(archify?.description.split("\n")).toHaveLength(2);
    expect(archify?.description).toContain("lifecycle/state, ERD");
    expect(archify?.raw.startsWith("- `archify`: ")).toBe(true);
    expect(rebuildPromptText(entries)).toBe(SKILLS);
  });

  it("纯文本块（身份 / 输出要求这种）：全是普通行，没有条目", () => {
    const text = `你是 statve，一个可以独立完成任务的通用 AI agent。

## 输出要求
- 始终用中文回答。`;
    const entries = parsePromptText(text);

    // 最后一行看起来像列表，但不是「- `名字`: 描述」⇒ 也当条目（名字空）
    expect(entries.some((entry) => entry.kind === "plain")).toBe(true);
    expect(rebuildPromptText(entries)).toBe(text);
  });

  it("不标准的 `- ` 行：不丢字，名字留空", () => {
    const text = "- 这不是名字形态的列表项";
    const [entry] = parsePromptText(text);

    expect(entry?.kind).toBe("item");
    expect(entry?.kind === "item" ? entry.name : "?").toBe("");
    expect(entry?.kind === "item" ? entry.description : "").toBe(
      "这不是名字形态的列表项",
    );
    expect(rebuildPromptText(parsePromptText(text))).toBe(text);
  });

  it("连续空行 / 开头空行都保留（日期块就是以换行开头的）", () => {
    const text = `\n## 当前日期\n今天是：2026年12月10日。\n\n\n下一段`;

    expect(
      parsePromptText(text).filter((entry) => entry.kind === "gap"),
    ).toHaveLength(3);
    expect(rebuildPromptText(parsePromptText(text))).toBe(text);
  });

  it("空串与纯换行不崩，也不多造内容", () => {
    expect(rebuildPromptText(parsePromptText(""))).toBe("");
    expect(rebuildPromptText(parsePromptText("\n"))).toBe("\n");
    expect(rebuildPromptText(parsePromptText("a\n\nb"))).toBe("a\n\nb");
  });
});
