// ============================================================
// running-poll 测试（C27 · N5 轮询调度：单飞 / 超时 / 隐藏停）
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRunningPoller, type RunningSummary } from ".";

const EMPTY: RunningSummary = { active: [], recent: [] };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("running-poll —— 节奏与单飞", () => {
  it("start 立刻发第一拍，之后每 2.5 秒一拍；onSnapshot 收到结果", async () => {
    const fetchRunning = vi.fn(async () => EMPTY);
    const onSnapshot = vi.fn();
    const poller = createRunningPoller({ fetchRunning, onSnapshot });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchRunning).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledWith(EMPTY);

    await vi.advanceTimersByTimeAsync(2_500);
    expect(fetchRunning).toHaveBeenCalledTimes(2);
    expect(onSnapshot).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it("上一发还在飞时，到下一拍直接跳过（不重叠、不排队）", async () => {
    let resolveFirst: ((value: RunningSummary) => void) | undefined;
    const first = new Promise<RunningSummary>((resolve) => {
      resolveFirst = resolve;
    });
    const fetchRunning = vi
      .fn<() => Promise<RunningSummary>>()
      .mockImplementationOnce(() => first)
      .mockResolvedValue(EMPTY);
    const poller = createRunningPoller({
      fetchRunning,
      onSnapshot: vi.fn(),
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchRunning).toHaveBeenCalledTimes(1);

    // 到了下一拍（2.5s / 5s）：上一发未回 → 跳过，绝不再发第二发
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchRunning).toHaveBeenCalledTimes(1);

    resolveFirst?.(EMPTY);
    await vi.advanceTimersByTimeAsync(0);
    // 下一拍（7.5s）才发第二发
    await vi.advanceTimersByTimeAsync(2_500);
    expect(fetchRunning).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it("一发跨过多个拍点：期间一直只保持 1 个在飞请求", async () => {
    let resolveFirst: ((value: RunningSummary) => void) | undefined;
    const first = new Promise<RunningSummary>((resolve) => {
      resolveFirst = resolve;
    });
    const fetchRunning = vi
      .fn<() => Promise<RunningSummary>>()
      .mockImplementationOnce(() => first)
      .mockResolvedValue(EMPTY);
    const poller = createRunningPoller({ fetchRunning, onSnapshot: vi.fn() });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2_500 * 3);
    expect(fetchRunning).toHaveBeenCalledTimes(1);

    resolveFirst?.(EMPTY);
    await vi.advanceTimersByTimeAsync(0);
    poller.stop();
  });
});

describe("running-poll —— 超时中止、失败与停止", () => {
  it("一发超过 5 秒被中止；释放后下一拍再试", async () => {
    let abortedCount = 0;
    const fetchRunning = vi.fn((signal: AbortSignal) => {
      return new Promise<RunningSummary>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          abortedCount += 1;
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    });
    const onError = vi.fn();
    const poller = createRunningPoller({
      fetchRunning,
      onSnapshot: vi.fn(),
      onError,
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchRunning).toHaveBeenCalledTimes(1);

    // 5 秒超时：中止第一发（不算错误）；7.5 秒下一拍再发第二发
    await vi.advanceTimersByTimeAsync(5_000);
    expect(abortedCount).toBe(1);
    expect(onError).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_500);
    expect(fetchRunning).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it("网络失败通知 onError，下一拍继续（不清空上次结果由调用方决定）", async () => {
    const fetchRunning = vi
      .fn<() => Promise<RunningSummary>>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValue(EMPTY);
    const onError = vi.fn();
    const onSnapshot = vi.fn();
    const poller = createRunningPoller({
      fetchRunning,
      onSnapshot,
      onError,
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSnapshot).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_500);
    expect(onSnapshot).toHaveBeenCalledWith(EMPTY);
    poller.stop();
  });

  it("stop：中止在飞请求并清掉后续所有拍点（回前台重新 start 会立刻问一次）", async () => {
    let abortedCount = 0;
    const fetchRunning = vi.fn((signal: AbortSignal) => {
      return new Promise<RunningSummary>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          abortedCount += 1;
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    });
    const poller = createRunningPoller({
      fetchRunning,
      onSnapshot: vi.fn(),
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    poller.stop();
    expect(abortedCount).toBe(1);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchRunning).toHaveBeenCalledTimes(1);

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchRunning).toHaveBeenCalledTimes(2);
    poller.stop();
  });
});
