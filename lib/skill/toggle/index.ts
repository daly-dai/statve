// ============================================================
// lib/skill/toggle —— 打开 / 关掉一个技能（配置弹框的开关用它）
// ============================================================
// 关掉一个技能 = 往它的 `SKILL.md` frontmatter 里写
// `disable-model-invocation: true`。**不新增状态文件**（2026-12-04 用户拍板，
// 一手依据见 `doc/plan/c77-c80-config-dialog.md` 的 ②）：
//   · pi-web 做的是同一件事（`lib/skill-frontmatter.ts:54`）
//   · 这个键**别家客户端也认**，写在 SKILL.md 里才是"大家都看得懂的位置"
//   · 我们本来就在读它（`lib/skill/index.ts:201` 的 `modelInvocable`）
//
// ⚠️ **语义是反的**：界面上叫"启用"，文件里叫"禁止模型调用"（`disable-…`）。
// 转换只发生在这一个文件里，调用方只碰正向的 `invocable` —— 两个方向混着用，
// 迟早有一个开关是反的（而且没人会发现：开关会"看起来生效了"）。
//
// ⚠️ 写的是**用户手写的文件**，所以只做**行级编辑**：原文件的缩进、空行、
// CRLF、BOM、正文一个字都不碰。整份重排 YAML 的代价是真实的 ——
// `article-writer` 的 `description` 用块标量（`|`）写，重排会把它变成一行，
// 而那个坑我们在 `lib/skill/index.ts` 刚踩过一次。
//
// 读不懂就不写：键带缩进（嵌套形态）、键被引号包着、键下面还有缩进子块 ——
// 三种都拒绝，并把原因交回去显示。**猜着写**会把用户的文件改坏。
// ============================================================

import { readFileSync, writeFileSync } from "node:fs";

/** frontmatter 里的那个键（`lib/skill/index.ts:201` 读的就是它） */
const KEY = "disable-model-invocation";

/** 匹配"这个键的那一行"（顶格、未加引号） */
const KEY_LINE = /^disable-model-invocation[ \t]*:[ \t]*(.*)$/;

/** 认得出来但**不改**的形态：缩进的（嵌套）/ 加了引号的键 */
const EXOTIC_KEY_LINE =
  /^(?:[ \t]+disable-model-invocation[ \t]*:|["']disable-model-invocation["'])/;

export type SkillToggleFailure =
  /** 文件读不了（被删 / 没权限） */
  | "missing-file"
  /** 这个键的写法我们不敢动（缩进 / 引号 / 带子块）—— 交给人自己改 */
  | "unsupported-frontmatter"
  /** 写盘失败 */
  | "write-failed";

export type SkillToggleResult =
  | { ok: true; changed: boolean }
  | { ok: false; reason: SkillToggleFailure; message: string };

/** 入参（超过 3 个一律对象 —— `AGENTS.md` 第 2 条） */
export type SetModelInvocableInput = {
  /** 那个技能的 `SKILL.md` 绝对路径 */
  skillFile: string;
  /** 界面的正向语义：`true` = 打开（模型可以自己调）· `false` = 关掉 */
  invocable: boolean;
};

/**
 * 打开 / 关掉一个技能。
 *
 * `changed: false` 表示文件本来就是目标状态（**没有写盘**）—— 界面不用刷新，
 * 文件 mtime 也不会白跳一下。
 */
export function setModelInvocable(
  input: SetModelInvocableInput,
): SkillToggleResult {
  const { skillFile, invocable } = input;

  let raw: string;
  try {
    raw = readFileSync(skillFile, "utf8");
  } catch (error) {
    return {
      ok: false,
      reason: "missing-file",
      message: `读不了 ${skillFile}：${messageOf(error)}`,
    };
  }

  const edited = editContent(raw, invocable);
  if (!edited.ok) return edited;
  if (!edited.changed) return { ok: true, changed: false };

  try {
    writeFileSync(skillFile, edited.content, "utf8");
    return { ok: true, changed: true };
  } catch (error) {
    return {
      ok: false,
      reason: "write-failed",
      message: `写 ${skillFile} 失败：${messageOf(error)}`,
    };
  }
}

type EditedContent =
  | { ok: true; content: string; changed: boolean }
  | { ok: false; reason: SkillToggleFailure; message: string };

/**
 * 纯函数：把一份 `SKILL.md` 的文本改成目标状态。
 *
 * 拆出来是为了能直接对着字符串测（不用造文件），也让 `setModelInvocable`
 * 只剩读 / 写两件事。
 */
function editContent(raw: string, invocable: boolean): EditedContent {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = bom ? raw.slice(1) : raw;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);

  const closing = findClosingFence(lines);
  if (closing === -1) {
    // 没有 frontmatter 的 `SKILL.md` **根本不是能加载的技能**（`lib/skill` 要求
    // frontmatter 里必须有 description，`index.ts:167`）—— 界面上根本列不出它。
    // 所以"关"的时候**拒绝**而不是新建一段：光写一个键进去，它仍然缺 description、
    // 仍然加载不了，界面却会说"已关闭"。那是拿一条写成功的假象换一个谎言。
    if (invocable) return { ok: true, content: raw, changed: false };
    return {
      ok: false,
      reason: "unsupported-frontmatter",
      message:
        "这份 SKILL.md 没有 frontmatter（缺 description 的技能本来就加载不了）—— 先把它补成一份正常的技能，再来关它",
    };
  }

  const keyIndex = findExoticKey(lines, closing);
  if (keyIndex.exotic) {
    return {
      ok: false,
      reason: "unsupported-frontmatter",
      message: `\`${KEY}\` 在这一份里是缩进 / 加引号 / 带子块的写法 —— 这个开关不猜，请手动改那一行`,
    };
  }

  if (keyIndex.index === -1) {
    if (invocable) return { ok: true, content: raw, changed: false };
    return insertKey({ lines, closing, bom, newline });
  }

  const next = [...lines];
  if (invocable) {
    next.splice(keyIndex.index, 1);
  } else {
    if (lines[keyIndex.index] === `${KEY}: true`) {
      return { ok: true, content: raw, changed: false };
    }
    next[keyIndex.index] = `${KEY}: true`;
  }
  return { ok: true, content: bom + next.join(newline), changed: true };
}

/** 收尾 `---` 的行号；没有 frontmatter 返回 -1 */
function findClosingFence(lines: string[]): number {
  if (lines[0]?.trim() !== "---") return -1;
  return lines.findIndex((line, index) => index > 0 && line.trim() === "---");
}

/**
 * 在 frontmatter 块里找那个键。
 *
 * 三种结果：`index`（顶格写法，可以改）/ `-1`（没有这个键）/ `exotic`
 * （认得出是它，但写法不是我们能安全改的那种）。
 */
function findExoticKey(
  lines: string[],
  closing: number,
): { index: number; exotic: boolean } {
  for (let index = 1; index < closing; index++) {
    const line = lines[index];
    if (KEY_LINE.test(line)) {
      // 键下面还跟着缩进子块（`disable-model-invocation:` + 缩进内容）——
      // 只删键那一行会留下孤儿缩进行，整个 frontmatter 就废了
      const follower = lines[index + 1];
      if (
        follower !== undefined &&
        index + 1 < closing &&
        /^[ \t]+\S/.test(follower)
      ) {
        return { index, exotic: true };
      }
      return { index, exotic: false };
    }
    if (EXOTIC_KEY_LINE.test(line)) return { index, exotic: true };
  }
  return { index: -1, exotic: false };
}

/** 把键插在收尾 `---` 之前（保持原文的换行风格与 BOM） */
function insertKey(input: {
  lines: string[];
  closing: number;
  bom: string;
  newline: string;
}): EditedContent {
  const { lines, closing, bom, newline } = input;
  const next = [...lines];
  next.splice(closing, 0, `${KEY}: true`);
  return { ok: true, content: bom + next.join(newline), changed: true };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
