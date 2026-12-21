"use client";

// ============================================================
// useAgentRun —— 当前会话 run 状态的「投影层」（B22 变薄版）
// ============================================================
//
// B22 前：本文件是 run 状态的唯一持有者（366 行 useState 集合 +
// send/applyFrame/历史恢复全在这）。B22 后：状态归会话（run-store.ts
// 的桶），本文件只剩两件事——
//   1. 投影：从 store 订阅「当前会话」的桶（sessionId 变 = 换桶）
//   2. 转发：send/stop/approve/… 薄转发到 store 的对应动作
//
// 为什么保留这个薄层（不直接让 page.tsx 用 store）：
//   对外签名完全不变 → page.tsx 解构区/组件接线零改动，先验证
//   单会话行为与 B22 前一致（投影迁移的回归最小化）。
//   store 动作要 sessionId 参数，页面已经手握 currentId，但把
//   「currentId 喂给哪个会话的动作」收口在这里，页面不用关心
//   sessionId 到底传给了谁。
//
// 历史恢复（原 useEffect 拉 GET /api/chat）也移到 store 的
// hydrate/hydrateIfMissing：切到冷会话（无桶）才拉；切回在跑的
// 会话不重拉，直接投影实时流接上（B22 验收场景 5/6）。
// ============================================================

import { useCallback, useEffect, useMemo } from "react";
import { useRunStore, useSessionRun } from "./run-store";
import { cacheStatsOf } from "./cache-stats";
import { composeHistoryWithDraft } from "./run-compose";
import type { RunState } from "./run-fold";

// 类型 re-export：approval-dialog / ask-user-card 从这里 import，
// 定义已随状态迁移到 run-fold.ts（桶字段类型），这里只保持引用路径不变
export type { ToolApprovalRequest, PendingAsk } from "./run-fold";

export function useAgentRun(sessionId: string) {
  // 投影当前会话的桶。冷会话（没桶）→ EMPTY_RUN 兜底（页面显示空态），
  // hydrate 完成后自动换成真桶（store 更新 → 本 selector 重新求值）
  const run: RunState = useSessionRun(sessionId);
  const displayMessages = useMemo(
    () =>
      composeHistoryWithDraft({
        history: run.historyMessages,
        draft: run.messages,
        baseMessageCount: run.baseMessageCount,
      }),
    [run.historyMessages, run.messages, run.baseMessageCount],
  );

  // store 动作（薄转发，闭包捕获 sessionId——永远作用于当前会话的桶）
  const send = useCallback(
    (text: string) => useRunStore.getState().startRun(sessionId, text),
    [sessionId],
  );
  const stop = useCallback(
    (runId: string) => useRunStore.getState().stopRun(sessionId, runId),
    [sessionId],
  );
  const runCommand = useCallback(
    (line: string) => useRunStore.getState().runCommand(sessionId, line),
    [sessionId],
  );
  const approve = useCallback(
    (decision: { allow: boolean; session?: boolean; persist?: boolean }) =>
      useRunStore.getState().approve(sessionId, decision),
    [sessionId],
  );
  const answerAsk = useCallback(
    (answers: string[]) => useRunStore.getState().answerAsk(sessionId, answers),
    [sessionId],
  );
  const setError = useCallback(
    (message: string) => useRunStore.getState().setError(sessionId, message),
    [sessionId],
  );
  const loadOlder = useCallback(
    () => useRunStore.getState().loadOlder(sessionId),
    [sessionId],
  );
  const retryHistory = useCallback(
    () => useRunStore.getState().hydrate(sessionId),
    [sessionId],
  );
  const retryConnection = useCallback(
    () => useRunStore.getState().retryRunConnection(sessionId),
    [sessionId],
  );

  // 切到冷会话（无桶）→ hydrate 拉历史落桶；有桶（在跑/跑完/已 hydrate）
  // → 跳过。sessionId 变化本身不改本地状态——换桶即换投影（原 resetLocal
  // 的清空由「桶 = EMPTY_RUN」兜底覆盖，不再需要手动清）
  useEffect(() => {
    void useRunStore.getState().hydrateIfMissing(sessionId);
    void useRunStore.getState().attachRunStream(sessionId);
    const retryIfInterrupted = (): void => {
      if (document.visibilityState !== "visible") return;
      const current = useRunStore.getState().runs[sessionId];
      if (!current) return;
      if (current.disconnected || current.reconnectAttempt > 0) {
        void useRunStore.getState().retryRunConnection(sessionId);
      }
    };
    document.addEventListener("visibilitychange", retryIfInterrupted);
    window.addEventListener("online", retryIfInterrupted);
    return () => {
      document.removeEventListener("visibilitychange", retryIfInterrupted);
      window.removeEventListener("online", retryIfInterrupted);
      // C27 / N8：切走就退订并丢草稿（服务端 run 继续，切回来 snapshot 恢复）
      useRunStore.getState().detachRunStream(sessionId);
    };
  }, [sessionId]);

  return {
    messages: displayMessages,
    observed: run.observed,
    loading: run.loading,
    error: run.error,
    setError,
    runId: run.runId,
    model: run.model,
    send,
    runCommand,
    commandFeedback: run.commandFeedback,
    commandRunning: run.commandRunning,
    contextPressure: run.contextPressure,
    // C68：这一轮的缓存命中读数（圆环面板里那三行）。**纯派生，不进 store** ——
    // 它完全由 messages 决定，存一份就会有"两份事实源"的缝隙。
    cacheStats: cacheStatsOf(displayMessages),
    stats: run.stats,
    pendingApproval: run.pendingApproval,
    approve,
    pendingAsk: run.pendingAsk,
    answerAsk,
    toolOutputs: run.toolOutputs,
    todos: run.todos,
    stop,
    composerDisabled:
      run.loading || run.historyLoading || run.historyError !== "",
    chat: {
      /** 历史分页 + 压缩提示：页面直接 {...chat.history} 传给 TranscriptPane */
      history: {
        compacting: run.compacting,
        olderCursor: run.olderCursor,
        loadingOlder: run.loadingOlder,
        olderError: run.olderError,
        historyLoading: run.historyLoading,
        historyError: run.historyError,
        olderLoadedSeq: run.olderLoadedSeq,
        onLoadOlder: loadOlder,
        onRetryHistory: retryHistory,
      },
      readouts: {
        pending: run.readoutsPending,
        error: run.readoutsError,
      },
      connection: {
        reconnecting: run.reconnectAttempt > 0,
        attempt: run.reconnectAttempt,
        disconnected: run.disconnected,
        maxAttempts: 4,
        onRetry: retryConnection,
      },
    },
  };
}
