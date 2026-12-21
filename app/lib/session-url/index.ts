// ============================================================
// session-url —— 当前会话写进 `?session=` 的纯函数（C27 · Q2）
// ============================================================
// 规则：只接受「列表里真实存在的会话 id」；非法 / 不存在就当没有参数，
// 回退到列表第一条（与原行为一致）。其它 query 参数原样保留。
// ============================================================

export const SESSION_QUERY_PARAM = "session";

/** 从 location.search 里取合法的 session id；没有 / 不存在 → null */
export function sessionIdFromSearch(
  search: string,
  knownIds: readonly string[],
): string | null {
  const raw = new URLSearchParams(search).get(SESSION_QUERY_PARAM);
  if (!raw) return null;
  return knownIds.includes(raw) ? raw : null;
}

/** 生成只改 `?session=` 的 query 串（保留其它参数）；id 为空则删掉该参数 */
export function withSessionInSearch(search: string, sessionId: string): string {
  const params = new URLSearchParams(search);
  if (sessionId) params.set(SESSION_QUERY_PARAM, sessionId);
  else params.delete(SESSION_QUERY_PARAM);
  const query = params.toString();
  return query ? `?${query}` : "";
}
