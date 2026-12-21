// ============================================================
// RunHub —— 活跃 run 的进程内登记处（C27 · 阶段 2）
// ============================================================
// 解决的根本问题：run 的生命周期原来挂在 POST 的那条 SSE 连接上——刷新 /
// 断网会把 run 当成用户取消。现在 run 属于这里（在服务端跑），浏览器连接只是
// 可随时来去的订阅者：
//   - start 同步占位（同一会话至多一条活跃 run；不同会话互不影响）
//   - publish 折叠「草稿」并广播给订阅者
//   - subscribe 第一帧发 snapshot（整份草稿），之后自动接增量
//   - finish 收尾：关闭订阅者、摘掉活跃表、记一个很短命的「最近结局」
// 只存内存；不跨服务重启（N1 已定：本轮不做跨重启恢复）。
// ============================================================

import { freshRun, foldRunFrame, type RunState } from "@/app/lib/run-fold";
import {
  toRunDraft,
  type RunDraft,
  type RunSnapshot,
} from "@/app/lib/run-snapshot";
import { runControllers } from "@/lib/runControl";
import { toolApprovals } from "@/lib/toolApproval";
import { clearRun, userAnswers } from "@/lib/userAnswers";
import type { StreamFrame } from "../../_pipeline/frames";

/** 侧栏状态点只关心这三种「正在发生」 */
export type ActiveRunPhase = "running" | "waiting-approval" | "waiting-ask";

export type ActiveRunSummary = {
  sessionId: string;
  runId: string;
  model: string;
  phase: ActiveRunPhase;
  startedAt: number;
};

export type RecentOutcome = {
  sessionId: string;
  runId: string;
  outcome: "done" | "error";
  endedAt: number;
};

export type RunningSnapshot = {
  active: ActiveRunSummary[];
  recent: RecentOutcome[];
};

export type RunSubscriber = {
  send: (frame: StreamFrame) => void;
  close?: () => void;
};

export type RunStartResult =
  | { ok: true; controller: AbortController }
  | { ok: false; reason: "busy"; activeRunId: string };

type ActiveRun = {
  sessionId: string;
  runId: string;
  model: string;
  startedAt: number;
  baseMessageCount: number;
  /** false = 还在准备（水位线未定）：订阅者先登记，等 setBaseMessageCount 才发快照 */
  ready: boolean;
  draft: RunState;
  subscribers: Set<RunSubscriber>;
  controller: AbortController;
};

/** 「最近结局」只活这么久：够刷新后补一个未读点，不够就交给磁盘历史 */
export const RECENT_OUTCOME_TTL_MS = 10 * 60_000;

const MAX_RECENT_PER_SESSION = 1;

export class RunHub {
  private readonly activeBySession = new Map<string, ActiveRun>();
  private readonly activeByRun = new Map<string, ActiveRun>();
  private readonly recentBySession = new Map<string, RecentOutcome[]>();
  private readonly now: () => number;
  private readonly recentTtlMs: number;

  constructor(options?: { now?: () => number; recentTtlMs?: number }) {
    this.now = options?.now ?? (() => Date.now());
    this.recentTtlMs = options?.recentTtlMs ?? RECENT_OUTCOME_TTL_MS;
  }

  /**
   * 同步占位。调用方必须在任何 await 之前调用它，否则两个并发 POST 都可能
   * 通过「这个会话空闲吗」的检查。返回的 controller 交给 runPipeline 当取消信号。
   */
  start(input: {
    sessionId: string;
    runId: string;
    model: string;
    baseMessageCount?: number;
    startedAt?: number;
  }): RunStartResult {
    const existing = this.activeBySession.get(input.sessionId);
    if (existing) {
      return { ok: false, reason: "busy", activeRunId: existing.runId };
    }
    if (this.activeByRun.has(input.runId)) {
      throw new Error(`runId 重复：${input.runId}`);
    }

    const controller = new AbortController();
    const startedAt = input.startedAt ?? this.now();
    const draft: RunState = {
      ...freshRun(),
      runId: input.runId,
      model: input.model,
      loading: true,
    };
    const run: ActiveRun = {
      sessionId: input.sessionId,
      runId: input.runId,
      model: input.model,
      startedAt,
      baseMessageCount: input.baseMessageCount ?? 0,
      ready: input.baseMessageCount !== undefined,
      draft,
      subscribers: new Set(),
      controller,
    };
    this.activeBySession.set(input.sessionId, run);
    this.activeByRun.set(input.runId, run);
    runControllers.set(input.runId, controller);
    return { ok: true, controller };
  }

  /** 占位时还没读到历史条数：在真正开跑前把水位线补上（只允许在占位阶段） */
  setBaseMessageCount(runId: string, baseMessageCount: number): void {
    const run = this.activeByRun.get(runId);
    if (!run) return;
    run.baseMessageCount = baseMessageCount;
    this.markReady(runId);
  }

  /** 准备阶段出错（还没读到水位线）也能把快照/错误帧发给已登记的订阅者 */
  markReady(runId: string): void {
    const run = this.activeByRun.get(runId);
    if (!run || run.ready) return;
    run.ready = true;
    for (const subscriber of [...run.subscribers]) {
      this.safeSend(run, subscriber, this.snapshotFrame(run));
    }
  }

  /**
   * 推进草稿 + 广播增量。订阅者出错只摘掉那一个，不能影响 pipeline。
   * 终态帧（done/error）也会被广播；活跃表由调用方在收尾顺序走完后 finish 里摘。
   */
  publish(runId: string, frame: StreamFrame): void {
    const run = this.activeByRun.get(runId);
    if (!run) return;
    if (frame.type === "snapshot" || frame.type === "idle") return;

    // 审批 / 提问可能由另一标签页、超时或取消结束，它们不会经过这个
    // RunHub 的 publish。已连着的订阅者不知道挂起表变了，会一直显示
    // 旧弹框直到 done。下一帧到来前先清掉草稿里的旧挂起项，并广播一份
    // 去卡快照；只在这个状态真的变化时发一次，不会每帧重复。
    const reconciled = withoutResolvedPending(run.draft);
    if (reconciled !== run.draft) {
      run.draft = reconciled;
      if (run.ready) {
        for (const subscriber of [...run.subscribers]) {
          this.safeSend(run, subscriber, this.snapshotFrame(run));
        }
      }
    }

    let draft = foldRunFrame(run.draft, frame, this.now());
    if (frame.type === "done" || frame.type === "error") {
      draft = { ...draft, loading: false };
    }
    run.draft = draft;
    if (!run.ready) return; // 水位线未定：先攒草稿，ready 后由快照一次带出
    for (const subscriber of [...run.subscribers]) {
      this.safeSend(run, subscriber, frame);
    }
  }

  /**
   * 订阅一个会话的活跃 run：同步登记 + 立刻发 snapshot（中间没有 await ⇒
   * 不会漏掉在这之间 publish 的帧）。没有活跃 run 返回 null（调用方发 idle）。
   */
  subscribe(sessionId: string, subscriber: RunSubscriber): (() => void) | null {
    const run = this.activeBySession.get(sessionId);
    if (!run) return null;
    run.subscribers.add(subscriber);
    if (run.ready && !this.safeSend(run, subscriber, this.snapshotFrame(run))) {
      run.subscribers.delete(subscriber);
      return null;
    }
    return () => {
      run.subscribers.delete(subscriber);
    };
  }

  /** 当前活跃 run 的草稿快照（没有活跃 run → null） */
  getSnapshot(sessionId: string): RunSnapshot | null {
    const run = this.activeBySession.get(sessionId);
    return run ? snapshotOf(run) : null;
  }

  finish(runId: string, outcome: "done" | "error"): boolean {
    const run = this.activeByRun.get(runId);
    if (!run) return false;

    this.activeByRun.delete(runId);
    if (this.activeBySession.get(run.sessionId)?.runId === runId) {
      this.activeBySession.delete(run.sessionId);
    }
    if (runControllers.get(runId) === run.controller) {
      runControllers.delete(runId);
    }
    for (const subscriber of [...run.subscribers]) {
      try {
        subscriber.close?.();
      } catch {
        // 订阅者关流失败不该影响收尾
      }
    }
    run.subscribers.clear();
    clearRun(runId);
    this.recordOutcome(run, outcome);
    return true;
  }

  listActive(): ActiveRunSummary[] {
    return [...this.activeBySession.values()].map((run) => ({
      sessionId: run.sessionId,
      runId: run.runId,
      model: run.model,
      phase: activePhaseOf(liveDraftOf(run.draft)),
      startedAt: run.startedAt,
    }));
  }

  /** `/api/chat/running` 的完整返回值：活跃会话 + 很短命的最近结局 */
  runningSnapshot(): RunningSnapshot {
    this.pruneRecent();
    return {
      active: this.listActive(),
      recent: [...this.recentBySession.values()].flat(),
    };
  }

  hasActive(sessionId: string): boolean {
    return this.activeBySession.has(sessionId);
  }

  private recordOutcome(run: ActiveRun, outcome: "done" | "error"): void {
    const list = this.recentBySession.get(run.sessionId) ?? [];
    list.push({
      sessionId: run.sessionId,
      runId: run.runId,
      outcome,
      endedAt: this.now(),
    });
    this.recentBySession.set(
      run.sessionId,
      list.slice(-MAX_RECENT_PER_SESSION),
    );
  }

  private pruneRecent(): void {
    const cutoff = this.now() - this.recentTtlMs;
    for (const [sessionId, list] of this.recentBySession) {
      const alive = list.filter((item) => item.endedAt >= cutoff);
      if (alive.length === 0) this.recentBySession.delete(sessionId);
      else this.recentBySession.set(sessionId, alive);
    }
  }

  private snapshotFrame(run: ActiveRun): StreamFrame {
    return { type: "snapshot", run: snapshotOf(run) };
  }

  private safeSend(
    run: ActiveRun,
    subscriber: RunSubscriber,
    frame: StreamFrame,
  ): boolean {
    try {
      subscriber.send(frame);
      return true;
    } catch {
      run.subscribers.delete(subscriber);
      return false;
    }
  }
}

/**
 * 草稿是“上一帧说了什么”的历史记录；挂起表才是“现在还在不在等”的权威。
 * 用户批准 / 回答后帧里没有反向事件，草稿里的 pending 会一直留到 done ——
 * 重连快照和侧栏阶段都必须按挂起表过滤，否则旧审批卡会再冒出来。
 */
function liveDraftOf(draft: RunState): RunDraft {
  const live = toRunDraft(draft);
  return {
    ...live,
    pendingApproval:
      live.pendingApproval && toolApprovals.has(live.pendingApproval.toolCallId)
        ? live.pendingApproval
        : null,
    pendingAsk:
      live.pendingAsk && userAnswers.has(live.pendingAsk.toolCallId)
        ? live.pendingAsk
        : null,
  };
}

/** 草稿里只剩「仍然真实挂起」的交互；把已经结束的字段从草稿里清掉 */
function withoutResolvedPending(draft: RunState): RunState {
  const dropApproval =
    draft.pendingApproval !== null &&
    !toolApprovals.has(draft.pendingApproval.toolCallId);
  const dropAsk =
    draft.pendingAsk !== null && !userAnswers.has(draft.pendingAsk.toolCallId);
  if (!dropApproval && !dropAsk) return draft;
  return {
    ...draft,
    pendingApproval: dropApproval ? null : draft.pendingApproval,
    pendingAsk: dropAsk ? null : draft.pendingAsk,
  };
}

function activePhaseOf(draft: RunDraft): ActiveRunPhase {
  if (draft.pendingApproval) return "waiting-approval";
  if (draft.pendingAsk) return "waiting-ask";
  return "running";
}

function snapshotOf(run: ActiveRun): RunSnapshot {
  return {
    runId: run.runId,
    sessionId: run.sessionId,
    model: run.model,
    startedAt: run.startedAt,
    baseMessageCount: run.baseMessageCount,
    draft: liveDraftOf(run.draft),
  };
}

// 一个进程一份（dev 下多个路由 worker 共享；测试用 new RunHub() 拿干净实例）。
// ⚠️ Next dev 热更新只重新求值模块，旧实例和它的旧方法还会留在 globalThis 上。
// 所以带行为的实例用新 key：否则改完 RunHub 后开发服继续用旧快照逻辑，必须
// 手动重启才能生效。无活跃 run 时换实例是安全的；已有 run 正在跑则仍需等它结束。
const g = globalThis as { __statveRunHubV2?: RunHub };
export const runHub: RunHub = (g.__statveRunHubV2 ??= new RunHub());
