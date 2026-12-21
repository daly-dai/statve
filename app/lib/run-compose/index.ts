// ============================================================
// run-compose —— 把「历史页」与「本轮草稿」拼成屏幕上的一份消息
// ============================================================
// N1：永不重复、永不缺口。两条规则一起用：
//   ① 历史里覆盖到 0 号位（baseMessageCount <= 已加载历史条数）时，按水位线切：
//      只取水位线之前的历史 + 整份草稿（ingest 之后的历史消息是草稿的落盘副本）。
//   ② 只加载了尾页、拿不到全局位置时：找「历史的后缀 === 草稿的前缀」的最长重叠，
//      把重叠部分只保留草稿里的那一份（本轮用户消息 / 技能注入会先落盘）。
// 纯函数，无 React / 无 IO；用于 useAgentRun 的投影层与单测。
// ============================================================

import type { AgentMessage } from "@/lib/types";

export function composeHistoryWithDraft(input: {
  history: readonly AgentMessage[];
  draft: readonly AgentMessage[];
  /** run 开始前已有多少条显示历史（snapshot 带来的水位线）；不知道就传 null */
  baseMessageCount?: number | null;
}): AgentMessage[] {
  const history = [...input.history];
  const draft = [...input.draft];
  if (draft.length === 0) return history;

  const base = input.baseMessageCount;
  // ① 历史从 0 开始完整覆盖到水位线（短会话 / 翻到了开头）
  if (typeof base === "number" && base >= 0 && base <= history.length) {
    return [...history.slice(0, base), ...draft];
  }

  // ② 尾页：只去掉与草稿前缀重复的那段（本轮先落盘的消息）
  const overlap = suffixPrefixOverlap(history, draft);
  return [...history.slice(0, history.length - overlap), ...draft];
}

/** 最长的 k ≤ min(len) 使 history 的后 k 条与 draft 的前 k 条 JSON 相同 */
export function suffixPrefixOverlap(
  history: readonly AgentMessage[],
  draft: readonly AgentMessage[],
): number {
  const max = Math.min(history.length, draft.length);
  for (let k = max; k >= 1; k -= 1) {
    if (sameMessages(history.slice(history.length - k), draft.slice(0, k))) {
      return k;
    }
  }
  return 0;
}

function sameMessages(
  left: readonly AgentMessage[],
  right: readonly AgentMessage[],
): boolean {
  for (let i = 0; i < left.length; i += 1) {
    if (JSON.stringify(left[i]) !== JSON.stringify(right[i])) return false;
  }
  return true;
}
