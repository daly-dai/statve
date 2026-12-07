// ============================================================
// lib/skill/frontmatter —— 改 `SKILL.md` 里 `disable-model-invocation` 那一行
// ============================================================
// 这是配置弹框里"关掉一个技能"唯一会写盘的地方（2026-12-07 C80 第 3 次改判）。
//
// 为什么是**改作者的键**、而不是我们自己另存一本账（详见 `c77-c80-config-dialog.md` ⑨）：
//   1. `disable-model-invocation` 的语义**正是**用户要的那件事 ——「AI 别自己读它」，
//      不是"删除技能"、也不是"对用户隐瞒"；
//   2. 这个键别家（DSH / pi / Claude Code）都认 ⇒ 用户的开关跨 harness 有效；
//   3. 零新状态文件。
// 依据是 pi-web 的真实实现：`app/api/skills/route.ts:56` → `lib/skill-frontmatter.ts:54`
// 的 `setDisableModelInvocation`，同一个名字、同一件事。
//
// 写手的全部规矩（R1–R10）都围着**不弄坏文件**转：
//   R1 块边界与 `parseFrontmatter` 逐字相同 —— 写完必须能被加载器读出来
//   R2 只认顶格、无引号的键名 —— 与解析器的键正则同一把尺
//   R3 有键就整行替换（值带引号会被规范化成不带引号）
//   R4 没键就插在闭合 `---` 之前（位置固定，diff 可读）
//   R5 打开 = **删掉整行**（删键 = 回到默认，与 pi-web 一致）
//   R6 打开且本来没键 = 原样返回内容 ⇒ 调用方不写盘、mtime 不动
//   R7 BOM / CRLF 原样保留；**混合换行拒绝改**（猜哪种都对一半，等于改坏）
//   R8 没有合法 frontmatter 就拒绝（不凭空造一个）
//   R9 **带引号的同名键拒绝改** —— 我们读不到它、别家读得到，插一行会造出重复键
//   R10 失败一律抛错（调用方只有 API 一处；抛错天然保证"文件一个字没动"）
// ============================================================

const KEY = "disable-model-invocation";
const FENCE = "---";

/** 顶格、无引号的键行 —— 与 `lib/skill` 里解析器的 `^([A-Za-z0-9_-]+):` 对齐 */
const KEY_LINE = new RegExp(`^${KEY}[ \\t]*:`);

/**
 * 带引号的同名键（YAML 合法写法，**我们读不到**）。
 *
 * ⚠️ 为什么专门要查它：见 R9 的注释 —— 这不是洁癖，是"会弄坏别家"的唯一一种情况。
 */
const QUOTED_KEY_LINE = new RegExp(`^["']${KEY}["'][ \\t]*:`);

/**
 * 把 `disable-model-invocation` 拨到指定状态，返回**新的文件内容**（不碰磁盘）。
 *
 * 纯函数：同样的输入永远同样的输出，写盘由调用方负责（`app/api/config/skills`）。
 *
 * @param content SKILL.md 的完整内容
 * @param disable true = 关掉（AI 不许自己读）；false = 打开（AI 可以自己选）
 */
export function setDisableModelInvocation(
  content: string,
  disable: boolean,
): string {
  const newline = detectNewline(content);
  const lines = content.split(newline);

  const close = findClosingFence(lines);
  const keyIndex = findKeyLine(lines, close);

  if (disable) {
    // R3：有键就地替换（值可能是 `false` 或带引号的 `"true"`，都归一成 `true`）
    if (keyIndex !== -1) {
      lines[keyIndex] = `${KEY}: true`;
      return lines.join(newline);
    }
    // R4：没键插在闭合 `---` 之前
    lines.splice(close, 0, `${KEY}: true`);
    return lines.join(newline);
  }

  // R6：本来就没开 ⇒ 原样返回（调用方据此不写盘）
  if (keyIndex === -1) return content;
  // R5：删掉整行（不是写 false —— 删掉才是"回到默认"）
  lines.splice(keyIndex, 1);
  return lines.join(newline);
}

/**
 * 判换行风格；**混排直接抛错**。
 *
 * 为什么不允许混排：改一个键却要重排全文的换行符，等于把 git diff 搅成整份文件 ——
 * 而混排本身说明这份文件被两个不同工具写过了，猜哪种都有一半概率错。
 */
function detectNewline(content: string): string {
  const crlf = content.split("\r\n").length - 1;
  const bareLf = content.split("\n").length - 1 - crlf;
  if (crlf > 0 && bareLf > 0) {
    throw new Error(
      "这个 SKILL.md 的换行不统一（既有 CRLF 又有 LF），不敢改 —— 先统一成一种再拨",
    );
  }
  return crlf > 0 ? "\r\n" : "\n";
}

/** 找 frontmatter 的闭合 `---` 行号（找不到 = 文件没有 frontmatter 或没闭合） */
function findClosingFence(lines: readonly string[]): number {
  // R1：与 `parseFrontmatter` 第一行的判定逐字相同（BOM 会被 trim 掉）
  if (lines[0]?.trim() !== FENCE) {
    throw new Error(
      "这个 SKILL.md 开头不是 frontmatter（第一行应是 ---），不敢改",
    );
  }
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === FENCE) return index;
  }
  throw new Error(
    "这个 SKILL.md 的 frontmatter 没有闭合（找不到第二个 ---），不敢改",
  );
}

/** 找键行；同时执行 R9（带引号的同名键一律拒绝） */
function findKeyLine(lines: readonly string[], close: number): number {
  let found = -1;
  for (let index = 1; index < close; index += 1) {
    const line = lines[index];
    if (QUOTED_KEY_LINE.test(line)) {
      throw new Error(
        `这个 SKILL.md 的键名带引号（${line.trim()}），我们的解析器读不到它 —— ` +
          "改它会造出重复键、让别家加载失败。先把这个键名改成不带引号的再拨",
      );
    }
    // 只认第一次出现（重复键本身是坏文件，交给解析器的诊断去报，我们不替它修）
    if (found === -1 && KEY_LINE.test(line)) found = index;
  }
  return found;
}
