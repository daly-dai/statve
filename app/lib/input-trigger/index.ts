// ============================================================
// input-trigger —— 输入框的「触发词」探测（2026-12-14 · C14 乙方案）
// ============================================================
// 为什么是纯函数模块（AGENTS 11.9）：触发探测 = 「字符串 + 光标 → token」，
// 不含 React 状态与副作用 ⇒ 住 app/lib/，node 环境可单测，不用 jsdom。
//
// 抄谁（2026-12-14 实读快照）：
//   · 一条管线同时服务 `/` 与 `@` ← DSH `client/ui-input-trigger/src/types.ts:34`
//     （`TriggerChar = '/' | '@'`）与 `InputTriggerSource` 注册表（`:160-180`）。
//   · `@` 的词边界与引号形态 ← DSH `context/file-reference/src/grammar.ts:16-25`
//     与 pi-web `lib/file-fuzzy.ts:26-44`（两家同源：`(?:^|\s)@` + `@"…"`）。
//   · 命令形态沿用我们自己的 `isSlashCommandLine`（`lib/commands/parse`），
//     与 `app/lib/use-command-menu/index.ts` 开面板的判据**逐字一致** —— 这是 `/` 不回归的基准。
//
// 明确不做：
//   · 不做 chip / 原子节点（归 C31）；这里只产出「替换哪一段、插什么文本」。
//   · 不认「中文紧贴 @」（如「请@foo」）—— 与 DSH / pi-web 一致，要求先打空格。
// ============================================================

import { isSlashCommandLine } from "@/lib/commands/parse";

const MENTION_SIGIL = "@";
const QUOTE = '"';
/** 路径里出现这些字符就没法用纯文本安全表达（DSH grammar.ts:40 同款） */
const UNSAFE_PATH = /[\u0000-\u001f\u007f-\u009f"]/u;

/** 面板当前该服务哪一个触发词。`start`/`end` 是 UTF-16 下标（textarea 的坐标系） */
export type TriggerToken =
  | {
      kind: "command";
      start: 0;
      end: number;
      /** 斜杠后面的整段（与今天 `use-command-menu` 的 commandPrefix 同义） */
      query: string;
    }
  | {
      kind: "mention";
      start: number;
      end: number;
      /** `@` 之后、光标之前的文本；引号形态下允许空白 */
      query: string;
      quoted: boolean;
    };

/**
 * 探测光标处有没有活动触发词。
 *
 * 优先级：命令先、`@` 后 —— 这是今天行为的直接翻译（输入框以 `/` 开头且首 token
 * 里没有空白时，命令面板优先）；`@` 自身还要求「行首或空白后」，所以两者不会
 * 同时命中同一个位置（`/a@` 里的 `@` 前是 `a`，本来就不满足 `@` 的边界）。
 */
export function detectTrigger(
  input: string,
  cursor: number,
): TriggerToken | null {
  const safeCursor = clampCursor(input, cursor);
  return detectCommand(input, safeCursor) ?? detectMention(input, safeCursor);
}

/** 给 Esc 粘性用的身份：同一 token 的文本不变，就不该自动重开 */
export function tokenKey(token: TriggerToken): string {
  return `${token.kind}:${token.start}:${token.query}`;
}

/**
 * 把 token 替换成 `insert`，返回新文本与光标位置。
 *
 * 一个细节（pi-web `runtime.ts:315-324` 同款）：如果插入值以空格收尾、而 token
 * 后面本来就跟着空白，就去掉这个尾空格 —— 否则 `@foo` 接在一句话中间会变成
 * 两个空格。token 后面紧跟非空白时才补那个分隔空格。
 */
export function replaceToken(
  input: string,
  token: TriggerToken,
  insert: string,
): { text: string; cursor: number } {
  const nextChar = input[token.end] ?? "";
  const replacement =
    insert.endsWith(" ") && nextChar !== "" && /\s/u.test(nextChar)
      ? insert.slice(0, -1)
      : insert;
  return {
    text: input.slice(0, token.start) + replacement + input.slice(token.end),
    cursor: token.start + replacement.length,
  };
}

/** 面板吃下这个键之后要做的动作；null = 不归面板（落回输入框） */
export type PanelAction = "next" | "prev" | "dismiss" | "drill" | "pick" | null;

export type PanelKeyInput = {
  key: string;
  isComposing: boolean;
  open: boolean;
  /** 当前高亮项的类型；没有候选 = undefined */
  itemKind?: "command" | "skill" | "file" | "dir";
};

/**
 * 按键裁决（纯函数）：
 * - ↑↓ 的夹取在 hook 里做，这里只说"要动高亮"；
 * - Tab：目录下钻 / 文件选中 / 命令行不抢（保持今天「Tab 移焦点」的 parity）；
 * - →：只给目录下钻；
 * - Enter：有候选才 pick，否则落回发送（未知命令那条路不变）。
 */
export function decidePanelAction(input: PanelKeyInput): PanelAction {
  if (!input.open || input.isComposing) return null;
  if (input.key === "ArrowDown") return "next";
  if (input.key === "ArrowUp") return "prev";
  if (input.key === "Escape") return "dismiss";
  if (input.key === "ArrowRight") {
    return input.itemKind === "dir" ? "drill" : null;
  }
  if (input.key === "Tab") {
    if (input.itemKind === "dir") return "drill";
    if (input.itemKind === "file") return "pick";
    return null;
  }
  if (input.key === "Enter") {
    return input.itemKind === undefined ? null : "pick";
  }
  return null;
}

export type FileMentionOptions = {
  /** 目录：路径补一个尾 `/` */
  isDir?: boolean;
  /** 用户正在写引号形态（`@"…`）：保留这个意图，即使路径里没有空白 */
  quoted?: boolean;
  /** 目录下钻：不闭合引号、不加尾空格，面板保持打开 */
  keepOpen?: boolean;
};

/**
 * 把工作区相对路径格式化成输入框里的提及文本。
 *
 * - 文件：`@src/app.ts `（尾空格闭合 token）
 * - 含空白：`@"project files/design brief.md" `
 * - 目录（下钻）：`@src/`；引号形态 `@"my dir/`（**故意不闭合**，DSH grammar.ts:43）
 * - 目录（选中）：`@src/ ` / `@"my dir/" `
 * - 路径含 `"` 或控制字符 ⇒ `null`（这种候选不出现在面板里）
 */
export function formatFileMention(
  relPath: string,
  options: FileMentionOptions = {},
): string | null {
  const normalized = normalizePath(relPath);
  if (normalized === "" || UNSAFE_PATH.test(normalized)) return null;

  const isDir = options.isDir === true;
  const path = isDir ? `${normalized.replace(/\/+$/u, "")}/` : normalized;
  const quoted = options.quoted === true || /\s/u.test(path);

  if (isDir && options.keepOpen === true) {
    return quoted
      ? `${MENTION_SIGIL}${QUOTE}${path}`
      : `${MENTION_SIGIL}${path}`;
  }
  const body = quoted
    ? `${MENTION_SIGIL}${QUOTE}${path}${QUOTE}`
    : `${MENTION_SIGIL}${path}`;
  return `${body} `;
}

function detectCommand(input: string, cursor: number): TriggerToken | null {
  if (!isSlashCommandLine(input)) return null;
  const query = input.startsWith("/") ? input.slice(1) : "";
  // 出现空白 = 名字打完了，面板收起（C8 T6 的既有约定，逐字保留）
  if (/\s/u.test(query)) return null;
  return { kind: "command", start: 0, end: cursor, query };
}

function detectMention(input: string, cursor: number): TriggerToken | null {
  const beforeCursor = input.slice(0, cursor);
  const start = beforeCursor.lastIndexOf(MENTION_SIGIL);
  if (start === -1) return null;

  const before = start === 0 ? "" : beforeCursor[start - 1];
  if (before !== "" && !/\s/u.test(before)) return null;

  const after = beforeCursor.slice(start + 1);
  if (after.startsWith(QUOTE)) {
    // 已经打了闭引号 ⇒ token 结束，没有活动触发词
    if (after.slice(1).includes(QUOTE)) return null;
    return {
      kind: "mention",
      start,
      end: cursor,
      query: after.slice(1),
      quoted: true,
    };
  }
  if (/\s/u.test(after)) return null;
  return { kind: "mention", start, end: cursor, query: after, quoted: false };
}

function clampCursor(input: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return input.length;
  return Math.max(0, Math.min(Math.trunc(cursor), input.length));
}

function normalizePath(relPath: string): string {
  return relPath
    .replace(/\\/gu, "/")
    .replace(/^\.\//u, "")
    .replace(/^\/+/u, "");
}
