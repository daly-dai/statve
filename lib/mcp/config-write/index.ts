// ============================================================
// lib/mcp/config-write —— 往 `mcp.json` 里**写**（配置弹框的开关用它）
// ============================================================
// 为什么写在这一层、而不是路由里现写：这是"程序第一次去改人手动编辑的文件"，
// 每条规矩都要能被单测钉住。文件坏了、键不认识、写到一半失败 —— 三种都不是
// 罕见情况，而是日常（人在别的编辑器里也开着这个文件）。
//
// 规矩（2026-12-04 抄 pi-web 的写纪律，一手位置 `lib/mcp-config-file.ts:19-35`）：
//   1. **只改目标条目**，不认识的键一律保留（将来 pi 加的 `headers` /
//      `toolExposure` 不许被我们吃掉 —— 那是用户手写的东西）
//   2. `enabled: true` ⇒ **把键删掉**（默认值不落盘）。落一个 `true` 进去等于
//      每次开关都把文件改脏一行，`git diff` 里全是噪音
//   3. 按原文的缩进整份序列化 + 末尾一个换行（JSON 重排是这条的已知代价：
//      结构保住、字节级格式不保证 —— pi-web 的 SDK 写手也是这么做的）
//   4. **原子写**：同目录临时文件 → rename 覆盖。半截文件比没写还糟：
//      下一次读会报"不是合法 JSON"，而用户什么都没做
//   5. 解析不了 / 形状不对 ⇒ **拒绝写，原文一个字节不动**。界面要把 reason
//      原样显示出来 —— 静默失败是这项目最恨的 bug 形态
//
// ⚠️ 写完**不用**通知任何热加载：`lib/mcp/runtime` 每请求算一次配置内容指纹，
// 变了就重建宿主（`index.ts:293-330`）。所以开关的下一次请求自动生效。
// ============================================================

import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** 写失败的原因。每一种都能在界面上说出下一步该干什么 */
export type McpConfigWriteFailure =
  /** 文件不存在 —— 开关只对"已经写在文件里的 server"有意义 */
  | "missing-file"
  /** 不是合法 JSON（人正在别的编辑器里改一半） */
  | "unparsable"
  /** 顶层不是对象 / 没有 `mcpServers` 对象 */
  | "invalid-shape"
  /** 文件里没有这个别名（可能刚被手删） */
  | "server-missing"
  /** 这一项不是对象（`"weather": true` 这种），没有 `enabled` 可写 */
  | "server-not-object"
  /** 写盘本身失败（文件被别的程序锁住 / 没权限） */
  | "write-failed";

export type McpConfigWriteResult =
  { ok: true } | { ok: false; reason: McpConfigWriteFailure; message: string };

/** `setServerEnabled` 的入参（超过 3 个一律对象 —— `AGENTS.md` 第 2 条） */
export type SetServerEnabledInput = {
  configPath: string;
  /** 别名（`mcpServers` 的键） */
  name: string;
  /** `true` = 打开（会把 `enabled` 键删掉）；`false` = 关掉（写 `enabled: false`） */
  enabled: boolean;
};

/**
 * 打开 / 关掉一台 server。
 *
 * 状态本来就是这个值 ⇒ **不写盘**（保住 mtime：界面反复点同一个开关不该让
 * 文件"变新"，否则热重载那一层会白重建一次宿主）。
 */
export function setServerEnabled(
  input: SetServerEnabledInput,
): McpConfigWriteResult {
  const { configPath, name, enabled } = input;

  const read = readDocument(configPath);
  if (!read.ok) return read;

  const { document, text } = read;
  const servers = document.mcpServers as Record<string, unknown>;
  const entry = servers[name];
  if (entry === undefined) {
    return {
      ok: false,
      reason: "server-missing",
      message: `${configPath} 里没有叫 "${name}" 的 server（可能刚被手动删掉了）`,
    };
  }
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return {
      ok: false,
      reason: "server-not-object",
      message: `"${name}" 这一项不是对象，没有地方写 enabled —— 先把它改成一个对象`,
    };
  }

  if (!applyEnabled(entry as Record<string, unknown>, enabled)) {
    return { ok: true };
  }

  return writeDocument(configPath, document, text);
}

/** 读文件 + 解析 + 验形状。三种失败各自带 reason 与一句人话 */
function readDocument(configPath: string):
  | { ok: false; reason: McpConfigWriteFailure; message: string }
  | {
      ok: true;
      document: Record<string, unknown>;
      text: string;
    } {
  let text: string;
  try {
    text = readFileSync(configPath, "utf8");
  } catch (error) {
    return {
      ok: false,
      reason: "missing-file",
      message: `读不了 ${configPath}：${messageOf(error)}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      reason: "unparsable",
      message: `${configPath} 不是合法的 JSON（${messageOf(error)}）—— 没有改动它，先修文件`,
    };
  }

  const document = parsed as Record<string, unknown>;
  const servers = isPlainObject(document) ? document.mcpServers : undefined;
  if (!isPlainObject(document) || !isPlainObject(servers)) {
    return {
      ok: false,
      reason: "invalid-shape",
      message: `${configPath} 的顶层要是对象且带 \`mcpServers\` 对象 —— 没有改动它`,
    };
  }

  return { ok: true, document, text };
}

/**
 * 在解析好的条目上改 `enabled`，返回"真的变了没有"。
 *
 * `true` 时删键（规矩 2）；已经是目标状态就返回 false —— 调用方据此**跳过写盘**。
 */
function applyEnabled(
  entry: Record<string, unknown>,
  enabled: boolean,
): boolean {
  if (enabled) {
    // JSON 里不可能出现 `undefined` 值 ⇒ 用 undefined 判"有没有这个键"是安全的
    if (entry.enabled === undefined) return false;
    delete entry.enabled;
    return true;
  }
  if (entry.enabled === false) return false;
  entry.enabled = false;
  return true;
}

/** 序列化 + 原子替换（临时文件 → rename），并回报写盘错误 */
function writeDocument(
  configPath: string,
  document: Record<string, unknown>,
  original: string,
): McpConfigWriteResult {
  const text = `${JSON.stringify(document, null, indentOf(original))}\n`;
  const temp = join(dirname(configPath), `.mcp.json.tmp-${process.pid}`);
  try {
    writeFileSync(temp, text, "utf8");
    renameSync(temp, configPath);
    return { ok: true };
  } catch (error) {
    // 临时文件可能已经建出来了：别把它留在用户的配置目录里
    try {
      unlinkSync(temp);
    } catch {
      /* 本来就没建出来 */
    }
    return {
      ok: false,
      reason: "write-failed",
      message: `写 ${configPath} 失败：${messageOf(error)}`,
    };
  }
}

/**
 * 从原文猜缩进（第一行缩进的键那一行的空白）。
 * 猜不出来就 2 空格 —— 这也是我们所有夹具和 `JSON.stringify` 的默认。
 */
function indentOf(original: string): string {
  const match = /^([ \t]+)"/m.exec(original);
  return match ? match[1] : "  ";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
