// ============================================================
// running-poll —— 侧栏活跃会话轮询的「调度器」（C27 · N5）
// ============================================================
// 不碰 React：只管定时、单飞（同一时刻至多一发在飞）、超时中止、隐藏时停。
// 页面可见性 / online 的接线在 use-running-sessions 里。
//
// 规则（用户 2026-12-21 复确）：
//   - 可见时每 2–3 秒一拍；页面隐藏 → stop（连在飞的那发也中止）
//   - 到下一拍时上一发还没回来 → 跳过这一拍，不发第二发
//   - 每发有超时（默认 5 秒）：超时中止它，下一拍再试
//   - 失败不清空上次结果（由调用方决定保留），本模块只通知 onError
// ============================================================

export type RunningActive = {
  sessionId: string;
  runId: string;
  model: string;
  phase: "running" | "waiting-approval" | "waiting-ask";
  startedAt: number;
};

export type RunningRecent = {
  sessionId: string;
  runId: string;
  outcome: "done" | "error";
  endedAt: number;
};

export type RunningSummary = {
  active: RunningActive[];
  recent: RunningRecent[];
};

export const RUNNING_POLL_INTERVAL_MS = 2_500;
export const RUNNING_POLL_TIMEOUT_MS = 5_000;

export type RunningPollerOptions = {
  fetchRunning: (signal: AbortSignal) => Promise<RunningSummary>;
  onSnapshot: (snapshot: RunningSummary) => void;
  onError?: (error: Error) => void;
  intervalMs?: number;
  timeoutMs?: number;
};

export type RunningPoller = {
  /** 开始轮询（立刻发第一拍，之后每 intervalMs 一拍；已在跑时重复调用无效） */
  start: () => void;
  /** 停止：清定时器 + 中止在飞请求 */
  stop: () => void;
};

export function createRunningPoller(
  options: RunningPollerOptions,
): RunningPoller {
  const intervalMs = options.intervalMs ?? RUNNING_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? RUNNING_POLL_TIMEOUT_MS;
  let active = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight: AbortController | null = null;

  async function tick(): Promise<void> {
    // 上一发还在飞 → 跳过这一拍（绝不重叠；也不排队积压）
    if (!active || inFlight) return;
    const controller = new AbortController();
    inFlight = controller;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const snapshot = await options.fetchRunning(controller.signal);
      if (active && !controller.signal.aborted) options.onSnapshot(snapshot);
    } catch (error) {
      // 主动 stop/超时导致的 abort 不算失败：下一拍（或用户回前台）再试
      if ((error as Error).name !== "AbortError") {
        options.onError?.(error as Error);
      }
    } finally {
      clearTimeout(timeout);
      if (inFlight === controller) inFlight = null;
    }
  }

  return {
    start() {
      if (active) return;
      active = true;
      void tick();
      timer = setInterval(() => void tick(), intervalMs);
    },
    stop() {
      active = false;
      if (timer) clearInterval(timer);
      timer = null;
      inFlight?.abort();
      inFlight = null;
    },
  };
}
