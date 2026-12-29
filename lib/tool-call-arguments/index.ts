// ============================================================
// lib/tool-call-arguments —— 「工具参数没解析出来」记号（C39）
// ============================================================
// 模型回复因长度上限被截断（finish_reason=length）时，流式攒出来的
// 工具参数是半截 JSON。适配层解析失败不抛错，而是造一个
// { _parseError: <原文> } 的记号 —— 以前全仓没人读它，这条调用会
// 照常进工具循环、照常执行（参数是垃圾）。
//
// 把记号的形状收成这一处：谁解析工具参数、解析失败就造同一个记号；
// runToolCall 用 parseErrorOf 认出来，拦在审批之前、执行之前。
// ============================================================

export const PARSE_ERROR_KEY = "_parseError";

/**
 * 参数是不是「没解析出来」的记号：对象里**唯一**的键就是 _parseError
 * 且值是字符串。只认这个形状，不误伤真参数里恰好叫这个名字的工具。
 */
export function parseErrorOf(args: Record<string, unknown>): string | null {
  const keys = Object.keys(args);
  if (keys.length !== 1 || keys[0] !== PARSE_ERROR_KEY) return null;
  const raw = args[PARSE_ERROR_KEY];
  return typeof raw === "string" ? raw : null;
}

/**
 * 解析模型吐出来的工具参数（C39 / 2026-12-29 收成共享函数）。
 *
 * 成功：JSON 对象原样返回；解析出来是标量（字符串 / 数字 / null）就包成
 * `{ value }`，保持与旧 safeJsonParse 一致的形状。
 * 失败：返回 `{ [PARSE_ERROR_KEY]: 原文 }` 记号，runToolCall 凭它拦下这条调用。
 *
 * ⚠️ 故意不做「修复 JSON」（jsonrepair 之类）：把半截 JSON 修成像样的对象，
 * 就不会产生记号，C39 的拦截随之失效 —— 半截参数会被当成合法参数执行。
 */
export function parseToolArguments(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    // 保留原始串，方便在轨迹快照里看到"模型吐了什么坏 JSON"
    return { [PARSE_ERROR_KEY]: raw };
  }
}
