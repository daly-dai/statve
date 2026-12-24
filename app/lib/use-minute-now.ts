// ============================================================
// useMinuteNow —— 全页共用的「一分钟心跳」时钟（C144）
// ============================================================
// 为什么不用 useState + effect：
//   · 服务端渲染时不知道浏览器的「现在」⇒ 必须在客户端取时间，避免 hydration 不一致；
//   · useSyncExternalStore 的 server snapshot 固定为 0（首屏渲染为空），
//     hydration 之后才用真实时间，React 自己负责切过去。
// 为什么 60s：侧栏相对时间的粒度是「小时 / 天」，每分钟刷一次足够；
// 订阅者清零时把定时器停掉 —— 没有侧栏时整页零定时器。
// ============================================================

import { useSyncExternalStore } from "react";

const TICK_MS = 60_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let snapshot = 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  snapshot = Date.now();
  for (const notify of listeners) notify();
  if (timer === undefined) {
    timer = setInterval(() => {
      snapshot = Date.now();
      for (const notify of listeners) notify();
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
      snapshot = 0;
    }
  };
}

function getSnapshot(): number {
  if (snapshot === 0) snapshot = Date.now();
  return snapshot;
}

function getServerSnapshot(): number {
  return 0;
}

/** 当前时间（毫秒）；服务端渲染时返回 0 → 调用方据此先不显示相对时间 */
export function useMinuteNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
