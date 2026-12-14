// ============================================================
// useSpring —— 单个数值的弹簧控制器（C106 二次改版，2026-12-14）
// ============================================================
// 为什么在 app/lib/motion 里：AGENTS 11.11 规定 rAF 动效只能在这个目录里；
// 这里每帧把值写进 DOM（onFrame），不 setState —— 60fps 改 React 状态只会更卡。
// 可随时改目标：从当前位置 + 当前速度继续（不是从目标值重来）。
// ============================================================

import { useEffect, useRef } from "react";
import {
  isSpringSettled,
  motionAllowed,
  readMotionEnv,
  stepSpring,
  type SpringConfig,
  type SpringState,
} from "./index";

type UseSpringOptions = {
  initial: number;
  config: SpringConfig;
  /** 每帧把当前值应用到 DOM；不要在里面 setState */
  onFrame: (value: number) => void;
};

export type SpringController = {
  /** 从当前位置 + 当前速度继续（可打断） */
  to: (target: number) => void;
  /** 直接跳到某个值，不播动画 */
  snap: (value: number) => void;
};

/** 掉帧时 dt 最多按一帧（32ms）算，避免弹簧被大 dt 顶飞 */
const MAX_DT_SECONDS = 0.032;

export function useSpring({
  initial,
  config,
  onFrame,
}: UseSpringOptions): SpringController {
  const stateRef = useRef<SpringState>({ value: initial, velocity: 0 });
  const targetRef = useRef(initial);
  const configRef = useRef(config);
  const onFrameRef = useRef(onFrame);
  const rafRef = useRef<number | null>(null);
  const lastRef = useRef(0);

  // 每次渲染后更新最新回调，避免闭包拿到旧值
  useEffect(() => {
    configRef.current = config;
    onFrameRef.current = onFrame;
  });

  function stop() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }

  function snap(value: number) {
    stop();
    stateRef.current = { value, velocity: 0 };
    targetRef.current = value;
    onFrameRef.current(value);
  }

  function frame(now: number) {
    rafRef.current = null;
    const target = targetRef.current;
    if (!motionAllowed(readMotionEnv())) {
      snap(target);
      return;
    }
    const dt = Math.min((now - lastRef.current) / 1000, MAX_DT_SECONDS);
    lastRef.current = now;
    const next = stepSpring({
      state: stateRef.current,
      target,
      config: configRef.current,
      dt,
    });
    stateRef.current = next;
    if (isSpringSettled(next, target)) {
      snap(target);
      return;
    }
    onFrameRef.current(next.value);
    rafRef.current = requestAnimationFrame(frame);
  }

  function start() {
    if (rafRef.current !== null) return;
    lastRef.current = performance.now();
    rafRef.current = requestAnimationFrame(frame);
  }

  function to(target: number) {
    targetRef.current = target;
    if (!motionAllowed(readMotionEnv())) {
      snap(target);
      return;
    }
    start();
  }

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return { to, snap };
}
