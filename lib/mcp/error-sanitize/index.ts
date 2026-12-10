// ============================================================
// lib/mcp/error-sanitize —— 把失败原因洗成"能进模型上下文"的形状（C95 ⑦）
// ============================================================
// 为什么需要它：`runtime.lastError` 原来原样存 `messageOf(error)`，而它有两个来源都很脏 ——
//   · 我们自己的失败文本（`connectFailureText`：原因 + **server 的 stderr 尾 2KB**）
//   · server 自己报的原因（HTTP 响应体 / 握手错误）
// 而这些文字会出现在 **三个模型可见出口**：`mcp_status`（与 `/mcp` 共用一份文字）、
// `mcp_connect` 的"server 那边报的"、以及 `callTool` 未连上时拼进工具结果的那句。
// 还可能落进 mcp-events.jsonl（⑨）与浏览器 —— 所以**洗在产生点**（manager 的两处赋值），
// 一处收口管住全部出口。这是详案 3.1 ⑦ 里"甲"的选择，理由写在那里。
//
// 三件事（顺序有意义）：① 先把凭据段替换掉 —— 再截断，就不会把一段凭据切成两半
// ② 多行压行（保留**头部**：失败文本三段的顺序是"确定 → 越来越不确定"）
// ③ 长度上限（保头弃尾）
// ============================================================

/**
 * 长度上限：够放下失败文本的三段（卡在哪 / 试的命令 / 原因），不至于让一条报错淹掉上下文。
 * ⚠️ 为什么不放在 `lib/config`：那边是**会话/数据根**这一层的配置；这个数是 MCP 错误文本
 * 的形态参数，和 `callTimeoutMs`（manager）、握手超时（stdio）是同一族 —— 都住在用它的模块里。
 */
const MAX_CHARS = 800;

/** 最多留几行：三段结构里 stderr 尾最多留 3 行，再多对模型没信息量 */
const MAX_LINES = 6;

/** `scheme://user:pass@host` —— 只洗"凭据段"，scheme 与 host 保留（定位要用） */
const URL_CREDENTIALS = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;

/** query 里的凭据类参数（`?key=` / `&token=` / `api_key` / `access_token` …） */
const QUERY_SECRETS =
  /([?&](?:key|api[_-]?key|token|access[_-]?token|refresh[_-]?token|secret|password|passwd|sig|signature)=)[^&\s"'`]+/gi;

/** 头部注释 / 常见 auth 头里的值（`Authorization: Bearer xxx`） */
const AUTHORIZATION = /(\bauthorization\s*:\s*)(?:bearer|basic)\s+\S+/gi;

function scrubSecrets(text: string): string {
  return text
    .replace(URL_CREDENTIALS, "$1***@")
    .replace(QUERY_SECRETS, "$1***")
    .replace(AUTHORIZATION, "$1***");
}

/**
 * 洗一条失败原因。**幂等**（同一串洗两次结果不变）—— 因为出口可能再洗一遍，而这件事不该有副作用。
 */
export function sanitizeMcpError(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";

  const lines = scrubSecrets(trimmed).split(/\r?\n/);
  const head = lines.slice(0, MAX_LINES);
  const dropped = lines.length - head.length;
  let result = head.join("\n");
  if (dropped > 0) result += `\n…（还有 ${dropped} 行）`;

  if (result.length > MAX_CHARS) {
    result = `${result.slice(0, MAX_CHARS)}…（已截断，原文 ${text.length} 字符）`;
  }
  return result;
}
