// ============================================================
// lib/model-retry —— 模型请求重试的判据与退避（B9）
// ============================================================
// 一条模型请求被限流（429）/ 服务端出错（5xx）/ 超时打回来时，
// 以前是直接变成 stopReason: "error" —— 引擎看到 error 就结束整轮对话，
// 用户说的话白打了。这里放两样东西：
//   · 常数：两条模型路径（pi-ai 主路径 / legacy DeepSeekModel）共用的重试上限与超时
//   · 纯函数：判据（什么错能重试）与退避（等多久再试）
//
// 主路径 PiAiModel 不用这些纯函数 —— pi-ai SDK 自带 retryProviderRequest，
// 我们把常数传给它就行（不在一个仓库里写两套策略）。
// legacy DeepSeekModel 裸 fetch，没有 SDK 代管，所以用这里的纯函数自己循环。
//
// 判据对齐 pi-ai 的 provider-retry（跟谁学：OpenAI/Anthropic SDK 的默认策略）：
//   408 / 409 / 429 / 5xx 与「没有状态码的网络错误」可重试；
//   400 / 401 / 403 等永久错误不重试（fail-fast：重试也是白等）。
// ============================================================

/** 最多再试几次：1 次首发 + 2 次重试 = 共 3 次请求 */
export const MODEL_MAX_RETRIES = 2;

/** 服务端让我们等得比这还久，就不重试、直接失败（别让用户干等） */
export const MODEL_RETRY_MAX_DELAY_MS = 30_000;

/** 请求（等响应头）的超时兜底；SDK 默认是 10 分钟级别，我们收短一点 */
export const MODEL_TIMEOUT_MS = 300_000;

/** 退避基数：第 0 次重试前等 500ms，之后每步翻倍（对齐 pi-ai 的 0.5 × 2^n 秒） */
const BASE_DELAY_MS = 500;
/** 退避封顶（对齐 pi-ai 的 8 秒） */
const MAX_BACKOFF_MS = 8_000;

/**
 * 这个 HTTP 状态码值不值得重试。
 * 408（请求超时）/ 409（冲突）/ 429（限流）/ 5xx（对方服务器出错）可重试；
 * 其余（400 / 401 / 403 / 404…）都是「同样的请求再发一遍也一样」，不重试。
 */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

/**
 * 解析 `retry-after` 头 → 毫秒。
 * 两种合法格式：秒数（"2" → 2000）或 HTTP-date（按与现在的差值算，可正可负）。
 * 解析不了 → null（就是「没给」）。
 */
export function retryAfterMs(
  headerValue: string | null | undefined,
): number | null {
  if (!headerValue) return null;
  const seconds = Number.parseFloat(headerValue);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const at = Date.parse(headerValue);
  return Number.isNaN(at) ? null : at - Date.now();
}

/**
 * 从响应头里取服务端要求的等待时间：
 * `retry-after-ms`（毫秒，优先）→ `retry-after`（秒或 HTTP-date）→ null。
 */
export function retryAfterFromHeaders(headers: {
  get(name: string): string | null;
}): number | null {
  const ms = headers.get("retry-after-ms");
  if (ms) {
    const value = Number.parseFloat(ms);
    if (Number.isFinite(value)) return value;
  }
  return retryAfterMs(headers.get("retry-after"));
}

/**
 * 这次失败要不要再试一次。
 * `status` 不传 = 网络错误（连不上 / 超时），不算永久错，可以重试。
 * 服务端要求的等待超过上界（MODEL_RETRY_MAX_DELAY_MS）也判不重试 ——
 * 与 pi-ai 的 maxRetryDelayMs 同义：宁可直接失败，也不让用户干等。
 */
export function shouldRetry(input: {
  status?: number;
  attempt: number;
  maxRetries?: number;
  retryAfterMs?: number | null;
}): boolean {
  const {
    status,
    attempt,
    maxRetries = MODEL_MAX_RETRIES,
    retryAfterMs: retryAfter,
  } = input;
  if (attempt >= maxRetries) return false;
  if (status !== undefined && !isRetryableStatus(status)) return false;
  if (
    retryAfter !== null &&
    retryAfter !== undefined &&
    retryAfter > MODEL_RETRY_MAX_DELAY_MS
  ) {
    return false;
  }
  return true;
}

/**
 * 第 `attempt` 次重试前等多久（attempt 从 0 起）。
 * 服务端给了 retryAfter 就听它的；否则指数退避 500 → 1000 → … 封顶 8000。
 */
export function retryDelayMs(input: {
  attempt: number;
  retryAfter?: number | null;
}): number {
  const { attempt, retryAfter } = input;
  if (retryAfter !== null && retryAfter !== undefined) {
    return Math.max(0, retryAfter);
  }
  return Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_BACKOFF_MS);
}
