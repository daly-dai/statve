// ============================================================
// lib/mcp/naming —— 远端工具名 → 模型能看见的公开工具名（纯函数，零 IO）
// ============================================================
// ⚠️ 为什么要改名（不是洁癖，是硬约束）：模型侧的 function name 只认
// `^[a-zA-Z0-9_-]+$` —— 依据是一次真实的 400（OpenManus issue #1143，
// 见 doc/plan/c1-mcp.md 的 6.2）：那个 server 把**启动路径**拼进了工具名
// （`mcp_/root/miniconda3/envs/openmanus/bin/python_bash`），API 直接拒收。
// 而远端工具的原始名不受这条约束（`.` `/` 空格都见过）。
//
// 形态：`mcp__<别名>__<原始名>`。别名 = **我们自己配置里**给那一行 server
// 起的名字，**不用 serverInfo 自报的名字**（可重名、可伪造 —— 规范把
// "别信自报"写在了 server 那一节）。
//
// 三条不变量（单测钉着）：
//   1. 输出永远匹配 `^[A-Za-z0-9_-]{1,64}$`
//   2. 同一个 (别名, 原始名) 永远得到同一个公开名 —— 确定性。每请求都要重新
//      组装工具清单，抖一次就等于提示词里的工具定义变了、缓存全废。
//   3. 不同的 (别名, 原始名) 一定得到不同的公开名 —— 只在**改写或截断**时
//      追加 12 位 hash。不无条件加：绝大多数名字本来就合法，无条件加 hash
//      会让模型看不懂名字、也让人在轨迹/日志里对不上号。
//
// ⚠️ 公开名只能**生成**，绝不**反解**：执行时要的是 (别名, 原始名) 这一对，
// 那份映射由 `lib/mcp/tools` 单独存着。从公开名反解会在含 hash / 下划线的
// 名字上撞墙（`mcp__a__b__c` 到底切哪一段？）。
// ============================================================

import { createHash } from "node:crypto";

/** 所有 MCP 工具的公开名前缀 —— 审批层靠它认出"这把工具来自外部" */
export const MCP_TOOL_PREFIX = "mcp__";

/** 公开名长度上限（模型侧 function name 的上限；取 DSH 的 64，比 codex 的 128 保守） */
export const MAX_PUBLIC_NAME_LENGTH = 64;

/** 别名长度上限（抄 DSH 的 SERVER_NAME_PATTERN） */
export const MAX_SERVER_NAME_LENGTH = 32;

/** 合法别名的形状：我们自己配置里写的那一段 */
const SERVER_NAME_PATTERN = new RegExp(
  `^[A-Za-z0-9_-]{1,${MAX_SERVER_NAME_LENGTH}}$`,
);

/** 模型侧不接受的字符（只替这些，别把合法字符也洗了） */
const INVALID_CHARS = /[^A-Za-z0-9_-]/g;

/** hash 后缀的长度：`_` + 12 位十六进制（抄 DSH 的 12 位） */
const HASH_SUFFIX_LENGTH = 13;

/**
 * 别名合不合法。配置层（`lib/mcp/config`）在加载时就该问这一句 ——
 * 一个写错的别名要在**加载时**报成"这个 server 配置有误"，
 * 而不是等第一次调用时变成一条看不懂的模型侧报错。
 */
export function isValidServerName(serverName: string): boolean {
  return SERVER_NAME_PATTERN.test(serverName);
}

/** 这个公开名是不是 MCP 工具（审批层用；只认前缀，不猜内容） */
export function isMcpToolName(name: string): boolean {
  return name.startsWith(MCP_TOOL_PREFIX);
}

/**
 * 远端工具 → 公开名。
 *
 * @param serverName 配置里的别名（**调用方保证已过 isValidServerName**；
 *   这里仍会抛 —— 宁可在这里炸出一条清楚的错误，也别产出一个非法工具名）
 * @param rawName 远端 server 自报的原始工具名
 */
export function publicToolName(serverName: string, rawName: string): string {
  if (!isValidServerName(serverName)) {
    throw new Error(
      `非法的 MCP server 别名「${serverName}」：只允许 1-${MAX_SERVER_NAME_LENGTH} 位字母/数字/下划线/连字符。`,
    );
  }

  const sanitized = rawName.replace(INVALID_CHARS, "_");
  const base = `${MCP_TOOL_PREFIX}${serverName}__${sanitized}`;
  if (sanitized === rawName && base.length <= MAX_PUBLIC_NAME_LENGTH) {
    return base;
  }

  // 改写或截断 ⇒ 名字可能和别人撞（`search.web` 与 `search_web` 都洗成
  // `search_web`）。hash 的来源带上别名和**原始名**，所以撞不了。
  const suffix = `_${shortHash(serverName, rawName)}`;
  const head = base.slice(0, MAX_PUBLIC_NAME_LENGTH - HASH_SUFFIX_LENGTH);
  return `${head}${suffix}`;
}

/**
 * 12 位 sha256（十六进制）。为什么要 hash 而不是序号：序号取决于
 * `tools/list` 的返回顺序，远端一改顺序名字就全变 —— 提示词里的工具定义
 * 跟着变，前缀缓存全废（工具定义在消息之前，一改就是整段历史不可命中）。
 * hash 只取决于 (别名, 原始名)，与顺序无关。
 */
function shortHash(serverName: string, rawName: string): string {
  // `\0` 做分隔：别名和原始名各自的字符集里都没有它 ⇒ 不会出现
  // ("a", "b\0c") 与 ("a\0b", "c") 拼出同一串的歧义。
  return createHash("sha256")
    .update(`${serverName}\u0000${rawName}`)
    .digest("hex")
    .slice(0, HASH_SUFFIX_LENGTH - 1);
}
