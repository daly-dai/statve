// ============================================================
// lib/mcp/activation —— 激活状态：从消息历史重放，不新增持久化（6.11）
// ============================================================
// `tool_search` 的结果末尾固定带一行 `[activated: a, b, c]`；每请求组装工具时
// 扫一遍 `messages` 把这些行收起来 ⇒ 得到"当前这一代该给模型哪些 MCP 工具"。
//
// 为什么不在内存里记一个 Set：
//   - 对齐「model-visible state 能从会话日志重建」—— 会话日志里有的，重启/换进程
//     也推得出来；内存里的 Set 一重启就没了。
//   - pi 在这踩过**两次**（resume 之后激活丢了，`CHANGELOG:150`、`:811`）——
//     存到日志之外就会漏，而且是"看起来正常、工具却调不通"那种漏。
//
// ⚠️ 只认 `role === "toolResult"` 的消息：那才是**我们自己的工具**写下的。
// 用户消息里打一行 `[activated: …]` 不该能让工具凭空变出来（注入面最小化）。
//
// ⚠️ 已知失败形态（写进能力声明）：历史被上下文压缩吃掉之后，激活集会缩水 ⇒
// 模型得重新搜一次。**自愈，但要让人知道它会这样。**
// ============================================================

/** 标记的形状：`[activated: a, b, c]`（与 `tool-search` 里那个常量必须一致） */
const MARKER_PATTERN = /\[activated:\s*([^\]]*)\]/gi;

/**
 * 只要求"结构上像消息"（不 import 整个消息联合类型）：
 * 这一层的职责只是"从历史里读出名字"，与消息系统怎么演进无关。
 */
export type ActivationMessage = {
  role?: string;
  content?: unknown;
};

/**
 * 从消息历史里收集**曾经激活过**的公开名。返回去重后的数组，顺序为首次出现顺序。
 */
export function collectActivatedNames(
  messages: readonly ActivationMessage[],
): string[] {
  const names = new Set<string>();

  for (const message of messages) {
    // 只认工具结果：用户消息里写标记 = 注入，不该生效
    if (!isToolResult(message)) continue;
    for (const block of message.content) {
      if (isTextBlock(block)) addNamesFromText(block.text, names);
    }
  }

  return [...names];
}

/** 把一段文本里所有标记的名字收进集合（拆出来是为了压住嵌套层数） */
function addNamesFromText(text: string, names: Set<string>): void {
  for (const match of text.matchAll(MARKER_PATTERN)) {
    for (const piece of match[1].split(",")) {
      const name = piece.trim();
      if (name) names.add(name);
    }
  }
}

function isToolResult(
  message: ActivationMessage,
): message is ActivationMessage & { content: unknown[] } {
  return message.role === "toolResult" && Array.isArray(message.content);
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

function isTextBlock(block: unknown): block is { type: "text"; text: string } {
  if (typeof block !== "object" || block === null) return false;
  const candidate = block as { type?: unknown; text?: unknown };
  return candidate.type === "text" && typeof candidate.text === "string";
}
