// ============================================================
// run-snapshot —— 可重连流的快照形状（服务端 RunHub / 客户端共用）
// ============================================================
// snapshot 只带「这一轮草稿」（用户消息 + 目前已流出的内容 + 挂起交互），
// 不带历史消息、不带 observed（旧轨迹条已下线）。
// ============================================================

import type { RunState } from "./run-fold";

/** 草稿：只含本轮 run 的实时状态；不含客户端历史分页 / 读数占位 / 观测时间线 */
export type RunDraft = Omit<
  RunState,
  | "observed"
  | "historyMessages"
  | "historyVersion"
  | "olderCursor"
  | "loadingOlder"
  | "olderError"
  | "historyLoading"
  | "historyError"
  | "reconnectAttempt"
  | "disconnected"
  | "readoutsPending"
  | "readoutsError"
  | "olderLoadedSeq"
  | "baseMessageCount"
  | "commandFeedback"
  | "commandRunning"
>;

/** 从服务端草稿（完整 RunState）里只挑 RunDraft 的字段，别把 UI 字段带上线路 */
export function toRunDraft(state: RunState): RunDraft {
  return {
    messages: state.messages,
    loading: state.loading,
    error: state.error,
    runId: state.runId,
    model: state.model,
    stats: state.stats,
    pendingApproval: state.pendingApproval,
    pendingAsk: state.pendingAsk,
    toolOutputs: state.toolOutputs,
    todos: state.todos,
    compacting: state.compacting,
    contextPressure: state.contextPressure,
    lastOutcome: state.lastOutcome,
  };
}

/**
 * 客户端收到 snapshot：用整份草稿替换当前草稿，但保留本地的历史页 /
 * 分页 / 读数占位状态（snapshot 不带这些）。统计/占用/任务清单继续由
 * 独立读数或后续帧更新——服务端草稿里的 stats 在 run 中是旧的零值，不能拿它覆盖。
 */
export function applyRunSnapshot(
  state: RunState,
  snapshot: RunSnapshot,
): RunState {
  const draft = snapshot.draft;
  return {
    ...state,
    messages: draft.messages,
    loading: draft.loading,
    error: draft.error,
    runId: draft.runId || snapshot.runId,
    model: draft.model || snapshot.model,
    pendingApproval: draft.pendingApproval,
    pendingAsk: draft.pendingAsk,
    toolOutputs: draft.toolOutputs,
    compacting: draft.compacting,
    lastOutcome: draft.lastOutcome,
    baseMessageCount: snapshot.baseMessageCount,
    reconnectAttempt: 0,
    disconnected: false,
  };
}

export type RunSnapshot = {
  runId: string;
  sessionId: string;
  model: string;
  startedAt: number;
  /** run 开始前已有多少条显示历史：客户端只用这之前的历史 + 整份草稿拼画面 */
  baseMessageCount: number;
  draft: RunDraft;
};
