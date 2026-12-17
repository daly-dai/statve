// ============================================================
// lib/mcp/activation —— 激活状态：从消息历史重放，不新增持久化（6.11）
// ============================================================
// `tool_search` 的结果在结构化 `details.activated` 里带本次激活的名字；每请求
// 组装工具时扫一遍 `messages`，只认 **`toolName === "tool_search"`** 的工具结果。
//
// 为什么不在内存里记一个 Set：
//   - 对齐「model-visible state 能从会话日志重建」—— 会话日志里有的，重启/换进程
//     也推得出来；内存里的 Set 一重启就没了。
//   - pi 在这踩过**两次**（resume 之后激活丢了，`CHANGELOG:150`、`:811`）——
//     存到日志之外就会漏，而且是"看起来正常、工具却调不通"那种漏。
//
// ⭐ C69：**不再解析正文里的 `[activated: …]` 文本**。文本是模型可伪造的（任何
// 工具的输出、任何脚本的 `text()` 都能打印那几个字）；只有 `tool_search` 自己
// 返回的结构化 details 才算数。这是"两条激活路径"的安全边界，不只是重构。
//
// ⚠️ 只认 `role === "toolResult"` 的消息：那才是工具结果。
//
// ⚠️ 已知失败形态（写进能力声明）：历史被上下文压缩吃掉之后，激活集会缩水 ⇒
// 模型得重新搜一次。**自愈，但要让人知道它会这样。**
// ============================================================

/**
 * 只要求"结构上像消息"（不 import 整个消息联合类型）：
 * 这一层的职责只是"从历史里读出名字"，与消息系统怎么演进无关。
 */
export type ActivationMessage = {
  role?: string;
  content?: unknown;
  toolName?: string;
  details?: unknown;
};

/**
 * 从消息历史里收集**曾经激活过**的公开名。返回去重后的数组，顺序为首次出现顺序。
 */
export function collectActivatedNames(
  messages: readonly ActivationMessage[],
): string[] {
  const names = new Set<string>();

  for (const message of messages) {
    if (message.role !== "toolResult" || message.toolName !== "tool_search") {
      continue;
    }
    const activated = activatedNamesOf(message.details);
    for (const name of activated) names.add(name);
  }

  return [...names];
}

/** 只读 `details.activated` 里的非空字符串；结构不对就当作没激活任何东西 */
function activatedNamesOf(details: unknown): string[] {
  if (typeof details !== "object" || details === null) return [];
  const activated = (details as { activated?: unknown }).activated;
  if (!Array.isArray(activated)) return [];
  return activated
    .filter((name): name is string => typeof name === "string")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

/**
 * 按名字挑出要进 `tools` 的那些。
 *
 * 为什么按**顺序**扫候选池而不是按名字表：工具定义的顺序会进提示词，
 * 顺序抖 = 前缀缓存废。候选池本身已经是排好序的（适配层按公开名排），
 * 所以这里顺着池子过一遍就得到稳定顺序。
 */
export function pickActivated<T extends { name: string }>(
  candidates: readonly T[],
  activated: Iterable<string>,
): T[] {
  const wanted = new Set(activated);
  return candidates.filter((candidate) => wanted.has(candidate.name));
}
