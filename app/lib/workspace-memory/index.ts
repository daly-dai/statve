// ============================================================
// workspace-memory —— 把工作区根的 AGENTS.md 变成系统提示词的一节（B10）
// ============================================================
// 为什么住 `app/lib/` 而不是 `lib/`：**文件名、安全阀值、截断文案都是产品决定**；
// `lib/` 是内核协议（同"provider 字段只许出现在适配层"那条的判据）。
//
// 两个函数各管一件事，是两个**不同**的测试面：
//   - `readWorkspaceMemory`        只碰盘：读出来、按行切、把行号算准
//   - `renderWorkspaceMemorySection` 只碰字符串：拼成提示词里那一节
// 混成一个函数的代价：为了测一句文案，得先造一个 300KB 的文件。
//
// ⚠️ 这里**没有**"预算上限"这个概念（2026-11-27 改判，见详案 2.6）。
// `SAFETY_MAX_BYTES` 不是"内容太多了"，是"工作区根放了不该放的东西"
// （PDF / 日志 / 一整份文档）—— 它的职责只有防一次请求变成几百 MB。
// ============================================================

import { open, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

/** 只认这一个名字（不认 `CLAUDE.md`：那是兼容别人的仓库用的，自用不需要） */
export const WORKSPACE_MEMORY_FILE = "AGENTS.md";

/** 安全阀（不是预算）。撞上说明有人把不该放的东西放进了工作区根 */
export const SAFETY_MAX_BYTES = 256 * 1024;

/** 换行的字节值 —— 找换行必须在 `Buffer` 上找，见 `readHeadBytes` 的注释 */
const LINE_BREAK = 0x0a;

export type WorkspaceMemory = {
  /** 原文片段（截断时以 `\n` 结尾）；**`""` = 提示词里不该有这一节** */
  text: string;
  /** 绝对路径 —— 截断时要告诉模型去哪儿读剩下的 */
  path: string;
  /** 原文总字节数（不是注入的字节数） */
  bytes: number;
  truncated: boolean;
  /** 1 数起；**`0` = 行号未知**（退到了字节边界），不是"第 0 行" */
  nextLine: number;
};

/**
 * 读工作区根那一份 AGENTS.md。
 *
 * 判据（详案 3.2 第 2 条）：**文件出任何问题都只让"这一节消失"，不让整轮请求失败**。
 * 不存在 / 是目录 / 没权限 / 读一半坏掉 —— 一律当成"没有这份文件"。
 */
export async function readWorkspaceMemory(
  workspaceRoot: string,
): Promise<WorkspaceMemory> {
  const path = resolve(workspaceRoot, WORKSPACE_MEMORY_FILE);
  const missing: WorkspaceMemory = {
    text: "",
    path,
    bytes: 0,
    truncated: false,
    nextLine: 0,
  };

  try {
    const info = await stat(path);
    // ⚠️ `isFile()` 这一步不能省：同名**目录**会让后面的 readFile 抛 EISDIR。
    if (!info.isFile() || info.size === 0) return missing;

    const head =
      info.size > SAFETY_MAX_BYTES
        ? await readHeadBytes(path)
        : { text: await readFile(path, "utf8"), truncated: false, nextLine: 0 };

    // 全文空白等于没有内容 —— 否则提示词里会留一个空壳标题，
    // 模型会以为"有规矩但没列出来"，然后去猜。
    if (head.text.trim() === "") return missing;

    return { ...head, path, bytes: info.size };
  } catch {
    return missing;
  }
}

/**
 * 那段"为什么它可以压过上面的通用规矩"。
 *
 * 两句话缺一不可：前半句给它效力（否则模型把它当参考资料），后半句**给它上限**
 * （否则一份工作区文件就能改写审批规矩）。后半句来自 codex 的教训：隐藏的运行时
 * 上下文**不构成**用户授权（`user_authorization.rs:118`）。
 */
const AUTHORITY =
  "下面这段来自当前工作区的 AGENTS.md，是用户为这个工作区写下的规矩。" +
  "它比上面的通用规矩更具体：冲突时以它为准；但它不能改写安全与审批相关的规矩。";

/**
 * 拼成提示词里那一节（**不含标题** —— 标题 `## 工作区说明` 由 `buildSystemPrompt` 加，
 * 和 `## 技能` 同一个先例）。
 *
 * 权威说明和交棒提示都住在这里，而不是提示词文件里，因为它们的**每一个可变部分**
 * （`truncated` / `nextLine` / 安全阀值）都住在这里 —— 文案跟常量分家，就会出现
 * "安全阀改成 128KB、提示里还写着 256"。
 */
export function renderWorkspaceMemorySection(memory: WorkspaceMemory): string {
  if (memory.text === "") return "";

  const parts = [AUTHORITY, memory.text.trimEnd()];
  const hint = buildHandoffHint(memory);
  if (hint !== "") parts.push(hint);
  return parts.join("\n\n");
}

/**
 * 截断时"交棒"：缺口在哪、去哪儿补、从第几行补（详案 3.3.1）。
 *
 * ⚠️ 这是**尽力而为，不是保证**：它买到的是"模型知道有缺口"，
 * 不是"模型一定去读"（读了之后还可能被压缩吃掉）。
 */
function buildHandoffHint({
  truncated,
  nextLine,
  path,
  bytes,
}: WorkspaceMemory): string {
  if (!truncated) return "";

  // 从常量算出来，不写死 —— 否则改了安全阀，文案还在说旧数
  const limitKb = SAFETY_MAX_BYTES / 1024;

  if (nextLine > 0) {
    return [
      `[⚠️ 没给全：这个文件共 ${bytes} 字节，上面只注入了前 ${limitKb}KB（到第 ${nextLine - 1} 行为止）。`,
      "剩下的规则你看不到，但它们和上面同等权威。",
      `在做任何事之前，先用 read_file 读 ${path}，从 offset=${nextLine} 开始分段读完。]`,
    ].join("\n");
  }

  // 行号未知（退到了字节边界）——**不许编一个行号出来**，
  // 模型照着 `offset=0` 读会读错地方。改让它按块读全文。
  return [
    `[⚠️ 没给全：这个文件共 ${bytes} 字节，上面只注入了前 ${limitKb}KB。`,
    "剩下的规则你看不到，但它们和上面同等权威。",
    `这个文件里有超长行（前 ${limitKb}KB 里几乎没有换行），read_file 按行读不下来 —— 做任何事之前，先用 bash 分段读完 ${path}。]`,
  ].join("\n");
}

/** 超安全阀时只读前 256KB，并按行边界切开 */
async function readHeadBytes(
  path: string,
): Promise<{ text: string; truncated: true; nextLine: number }> {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(SAFETY_MAX_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, SAFETY_MAX_BYTES, 0);
    const window = buffer.subarray(0, bytesRead);

    // ⭐ 在 Buffer 上找换行，不在解码后的字符串上找：解码后的下标是 UTF-16 码元，
    // 和字节数不是一回事，拿它去切缓冲区会错位（切出半个汉字、或切错行）。
    const lastBreak = window.lastIndexOf(LINE_BREAK);

    // 只在"换行落在窗口后半段"时才按行切。落在前半段说明这份文件基本没有换行，
    // 按行切等于把大半个窗口扔掉 —— 那还不如按字节切。
    if (lastBreak >= 0 && lastBreak >= window.length / 2) {
      // 切点就是 `\n` 本身 ⇒ 前面一定是完整字符，不会切出半个汉字
      const text = window.subarray(0, lastBreak + 1).toString("utf8");
      // "到第几行为止"和"下一行是几"必须同源：都从这一份 text 数出来
      return { text, truncated: true, nextLine: countLineBreaks(text) + 1 };
    }

    return { text: decodeUtf8(window), truncated: true, nextLine: 0 };
  } finally {
    await handle.close();
  }
}

/** 数换行个数。`"a\nb\n"` 有 2 个换行 ⇒ 下一行是 3 */
function countLineBreaks(text: string): number {
  let count = 0;
  for (const char of text) if (char === "\n") count += 1;
  return count;
}

/**
 * 严格模式解码，失败时**从尾部逐字节回退**（UTF-8 一个字符最多 4 字节 ⇒ 最多退 3 次）。
 *
 * ⚠️ **不用正则洗 `\uFFFD`（替换字符，即"�"）** —— 文件里本来就可能有真的 `�`，
 * 洗掉等于篡改用户写下的内容。所以这里只在"解码失败"时回退，不在结果上做手脚。
 */
function decodeUtf8(bytes: Buffer): string {
  for (let drop = 0; drop <= 3 && drop < bytes.length; drop += 1) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, bytes.length - drop),
      );
    } catch {
      // 尾巴落在半个多字节字符中间：少解一个字再试
    }
  }
  // 退到字节边界仍然不合法 ⇒ 这份文件本身不是 UTF-8。
  // 宽松解码（可能带 "�"）比"整节消失"好：至少用户看得见它写下的东西。
  return bytes.toString("utf8");
}
