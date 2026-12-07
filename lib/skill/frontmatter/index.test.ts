// ============================================================
// lib/skill/frontmatter —— 改 SKILL.md 里 `disable-model-invocation` 那一行
// ============================================================
// 测的是 R1–R10（详案 `c77-c80-config-dialog.md` ⑨ 9.4）。
//
// 夹具为什么长这样（AGENTS 11.5：夹具必须能说出"这个状态真的会发生"）：
//   · 每份 SKILL.md 都**照抄本机 ~/.agents/skills 的真实样本**的形状 ——
//     `handoff` 是"作者写了那个键"的（9 个里的一个），`ai-article` 是"没写"的。
//     我们这两个方向都要能拨，所以两种都得有真样本。
//   · CRLF / BOM：Windows 上手写的技能一定是 CRLF；BOM 来自某些编辑器另存。
//     这不是假想 —— 真实技能里两者都有。
//   · 坏文件（无 frontmatter / 带引号键名 / 混合换行）今天**都不存在**，但它们是
//     "用户手改过"或"别家工具写过"的必然产物 ⇒ 必须造，并且必须**拒绝**而不是猜。
//
// ⚠️ 最重要的一条是最后一个 describe：**写完的内容必须能被 `parseFrontmatter`
// 读回来**。编辑器和加载器如果各写一套判定，就会分叉成"面板显示开着、文件里明明
// 写着 true"这种没法查的 bug —— 那条用例就是防它的。
// ============================================================

import { describe, expect, it } from "vitest";
import { parseFrontmatter } from "..";
import { setDisableModelInvocation } from ".";

const KEY = "disable-model-invocation";

/** 真实形状 = `handoff`（作者写了 true，9 个里的一个） */
const HANDOFF = [
  "---",
  "name: handoff",
  "description: Compact the current conversation into a handoff document for another agent to pick up.",
  'argument-hint: "What will the next session be used for?"',
  "disable-model-invocation: true",
  "---",
  "",
  "Write a handoff document summarising the current conversation.",
  "",
].join("\n");

/** 真实形状 = `ai-article`（没写那个键，用户可拨的那一类） */
const AI_ARTICLE = [
  "---",
  "name: ai-article",
  "description: AI 类文章撰写。三种风格：安装教程、产品评测、面试八股。",
  "---",
  "",
  "# AI 技术文章写作",
  "",
].join("\n");

describe("setDisableModelInvocation —— 关（disable=true）", () => {
  it("没有那个键 ⇒ 在闭合 --- 之前插一行", () => {
    const result = setDisableModelInvocation(AI_ARTICLE, true);
    expect(result).toBe(
      [
        "---",
        "name: ai-article",
        "description: AI 类文章撰写。三种风格：安装教程、产品评测、面试八股。",
        "disable-model-invocation: true",
        "---",
        "",
        "# AI 技术文章写作",
        "",
      ].join("\n"),
    );
  });

  it("已经有 true ⇒ 原样（幂等：拨两次不会长第二行）", () => {
    expect(setDisableModelInvocation(HANDOFF, true)).toBe(HANDOFF);
  });

  it("已经有 false ⇒ 就地改成 true，不插重复键", () => {
    // ⚠️ 这是 pi-web 注释里点名的坑：按"值真假"判断会插出**第二个同名键**，
    // 真 YAML 解析器直接报重复键、整个技能消失。
    const withFalse = AI_ARTICLE.replace(
      "description: AI 类文章撰写。三种风格：安装教程、产品评测、面试八股。",
      "description: AI 类文章撰写。三种风格：安装教程、产品评测、面试八股。\ndisable-model-invocation: false",
    );
    const result = setDisableModelInvocation(withFalse, true);
    expect(result.match(new RegExp(`^${KEY}:`, "gm"))).toHaveLength(1);
    expect(result).toContain(`${KEY}: true`);
    expect(result).not.toContain(`${KEY}: false`);
  });
});

describe("setDisableModelInvocation —— 开（disable=false）", () => {
  it("有那个键 ⇒ 删掉整行，别的字段与正文一字不差", () => {
    const result = setDisableModelInvocation(HANDOFF, false);
    expect(result).toBe(
      [
        "---",
        "name: handoff",
        "description: Compact the current conversation into a handoff document for another agent to pick up.",
        'argument-hint: "What will the next session be used for?"',
        "---",
        "",
        "Write a handoff document summarising the current conversation.",
        "",
      ].join("\n"),
    );
  });

  it("没有那个键 ⇒ 原样返回（调用方据此不写盘、mtime 不动）", () => {
    expect(setDisableModelInvocation(AI_ARTICLE, false)).toBe(AI_ARTICLE);
  });

  it('值带引号（`"true"`）也认得 ⇒ 删行', () => {
    const quoted = HANDOFF.replace(`${KEY}: true`, `${KEY}: "true"`);
    expect(setDisableModelInvocation(quoted, false)).not.toContain(KEY);
  });
});

describe("setDisableModelInvocation —— 原样保留文件格式", () => {
  it("CRLF 文件改完还是 CRLF", () => {
    const crlf = AI_ARTICLE.replace(/\n/g, "\r\n");
    const result = setDisableModelInvocation(crlf, true);
    expect(result).toContain("\r\n");
    // 不能混进裸 LF：把 CRLF 全去掉后不该还剩换行
    expect(result.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("BOM 文件改完 BOM 还在", () => {
    const withBom = `\ufeff${AI_ARTICLE}`;
    const result = setDisableModelInvocation(withBom, true);
    expect(result.startsWith("\ufeff")).toBe(true);
    expect(result).toContain(`${KEY}: true`);
  });
});

describe("setDisableModelInvocation —— 拒绝改（抛错，文件一个字不动）", () => {
  it("混合换行 ⇒ 抛错（宁可不改，也不猜）", () => {
    const mixed = AI_ARTICLE.replace(
      "# AI 技术文章写作\n",
      "# AI 技术文章写作\r\n",
    );
    expect(() => setDisableModelInvocation(mixed, true)).toThrow(/换行不统一/);
  });

  it("没有 frontmatter ⇒ 抛错（不凭空造一个）", () => {
    expect(() => setDisableModelInvocation("# 只有正文\n", true)).toThrow(
      /frontmatter/,
    );
  });

  it("键名带引号 ⇒ 抛错（我们的解析器读不到它，插一行会造出重复键）", () => {
    // YAML 里键名可以加引号；`"disable-model-invocation": true` 是合法写法。
    // 我们的宽松解析器只认顶格无引号 ⇒ 读不到；而 DSH / pi / Claude Code 是真
    // YAML ⇒ 读得到。我们若"没看见"就再插一行，文件里就有两个同名键 ——
    // **那个技能在别家直接加载失败**。所以这里必须拒绝。
    const quoted = HANDOFF.replace(`${KEY}: true`, `"${KEY}": true`);
    expect(() => setDisableModelInvocation(quoted, true)).toThrow(/引号/);
    expect(() => setDisableModelInvocation(quoted, false)).toThrow(/引号/);
  });
});

describe("⭐ 不变量：写完的内容必须能被加载器读出来", () => {
  it("关掉之后 parseFrontmatter 读到 true；正文与其它字段不变", () => {
    const result = setDisableModelInvocation(AI_ARTICLE, true);
    const parsed = parseFrontmatter(result);
    expect(parsed).not.toBeNull();
    expect(parsed?.fields.get(KEY)).toBe("true");
    // 正文逐字相同（编辑器只动 frontmatter 里那一行）
    expect(parsed?.body).toBe(parseFrontmatter(AI_ARTICLE)?.body);
    expect(parsed?.fields.get("name")).toBe("ai-article");
  });

  it("打开之后 parseFrontmatter **读不到**这个键（删干净了）", () => {
    const result = setDisableModelInvocation(HANDOFF, false);
    const parsed = parseFrontmatter(result);
    expect(parsed).not.toBeNull();
    expect(parsed?.fields.has(KEY)).toBe(false);
    expect(parsed?.fields.get("argument-hint")).toBe(
      "What will the next session be used for?",
    );
  });
});
