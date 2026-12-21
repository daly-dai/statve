"use client";

// ============================================================
// useRunningSessions —— 把「轮询其它会话状态」接到页面生命周期（C27 · N5）
// ============================================================
// 只做接线：可见时 start、隐藏时 stop、online 时立刻重问一次；调度/单飞/超时
// 在 app/lib/running-poll 的 createRunningPoller 里（已有单测）。
// 快照写进 run-store 的 runningActive / runningRecent，侧栏行自己读。
// ============================================================

import { useEffect } from "react";
import { fetchRunning } from "@/app/services/chat";
import { createRunningPoller } from "./running-poll";
import { useRunStore } from "./run-store";

export function useRunningSessions(): void {
  useEffect(() => {
    const poller = createRunningPoller({
      fetchRunning: (signal) => fetchRunning({ signal }),
      onSnapshot: (snapshot) => {
        useRunStore.getState().applyRunningSnapshot(snapshot);
      },
    });

    const startIfVisible = (): void => {
      if (document.visibilityState === "visible") poller.start();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") poller.start();
      else poller.stop();
    };
    const onOnline = (): void => {
      if (document.visibilityState !== "visible") return;
      // 立刻重问一次：poller.start() 在已运行时是 no-op，所以先 stop 再 start
      poller.stop();
      poller.start();
    };

    startIfVisible();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      poller.stop();
    };
  }, []);
}
