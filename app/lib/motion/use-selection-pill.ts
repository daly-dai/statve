// ============================================================
// useSelectionPill —— 侧栏「当前会话」白色滑块的弹簧跟随（C106 二次改版）
// ============================================================
// 职责一句话：让 .sessionList 里那块白色高亮跟着当前会话行走（x / y / 宽 / 高 四个弹簧）。
// 为什么放 app/lib/motion：AGENTS 11.11 规定 rAF 动效只能在这个目录里。
// 每帧只写 DOM transform / width / height，不 setState。
// 观察方式：ResizeObserver 盯住容器里的每个分组（折叠 / 展开 / 展开其余 N 个都会让它高度变），
//          窗口 resize 也重测 —— 滑块因此会跟着布局走，而不是只在切换会话时动。
// ============================================================

import { useEffect, useRef, type RefObject } from "react";
import {
  isSpringSettled,
  motionAllowed,
  readMotionEnv,
  stepSpring,
  type SpringState,
} from "./index";

type ElementRef = RefObject<HTMLDivElement | null>;

type PillBox = { x: number; y: number; w: number; h: number };
type PillSprings = Record<keyof PillBox, SpringState>;

/** 临界阻尼：滑过去、不过冲（原型同款 0.3s） */
const PILL_SPRING = { response: 0.3, damping: 1 };
const MAX_DT_SECONDS = 0.032;
const BOX_KEYS = ["x", "y", "w", "h"] as const;

type UseSelectionPillOptions = {
  /** 滚动容器（.sessionList） */
  containerRef: ElementRef;
  /** 当前会话那一行（只有当前行挂这个 ref） */
  rowRef: ElementRef;
  /** 那块高亮本身（绝对定位，inside 容器） */
  pillRef: ElementRef;
};

export function useSelectionPill({
  containerRef,
  rowRef,
  pillRef,
}: UseSelectionPillOptions): void {
  const springsRef = useRef<PillSprings>({
    x: { value: 0, velocity: 0 },
    y: { value: 0, velocity: 0 },
    w: { value: 0, velocity: 0 },
    h: { value: 0, velocity: 0 },
  });
  const targetRef = useRef<PillBox>({ x: 0, y: 0, w: 0, h: 0 });
  const rafRef = useRef<number | null>(null);
  const lastRef = useRef(0);
  const readyRef = useRef(false);

  function stop() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }

  function paint() {
    const pill = pillRef.current;
    if (!pill) return;
    const springs = springsRef.current;
    pill.style.transform = `translate3d(${springs.x.value}px, ${springs.y.value}px, 0)`;
    pill.style.width = `${Math.max(0, springs.w.value)}px`;
    pill.style.height = `${Math.max(0, springs.h.value)}px`;
  }

  function snap(box: PillBox) {
    stop();
    BOX_KEYS.forEach((key) => {
      springsRef.current[key] = { value: box[key], velocity: 0 };
    });
    paint();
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
    let settled = true;
    BOX_KEYS.forEach((key) => {
      const next = stepSpring({
        state: springsRef.current[key],
        target: target[key],
        config: PILL_SPRING,
        dt,
      });
      springsRef.current[key] = next;
      if (!isSpringSettled(next, target[key])) settled = false;
    });
    paint();
    if (settled) {
      snap(target);
      return;
    }
    rafRef.current = requestAnimationFrame(frame);
  }

  function start() {
    if (rafRef.current !== null) return;
    lastRef.current = performance.now();
    rafRef.current = requestAnimationFrame(frame);
  }

  function measure(instant: boolean) {
    const container = containerRef.current;
    const row = rowRef.current;
    const pill = pillRef.current;
    if (!container || !row || !pill) return;
    const containerRect = container.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const next: PillBox = {
      x: rowRect.left - containerRect.left,
      y: rowRect.top - containerRect.top + container.scrollTop,
      w: rowRect.width,
      h: rowRect.height,
    };
    const prev = targetRef.current;
    const same =
      prev.x === next.x &&
      prev.y === next.y &&
      prev.w === next.w &&
      prev.h === next.h;
    targetRef.current = next;
    if (instant || !readyRef.current || !motionAllowed(readMotionEnv())) {
      readyRef.current = true;
      snap(next);
      return;
    }
    if (!same) start();
  }

  // 每次渲染后重测 / 重挂观察者：分组增删、选中变化、折叠状态都靠这个跟上。
  useEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill) return undefined;
    measure(false);
    const observer = new ResizeObserver(() => measure(false));
    Array.from(container.children).forEach((child) => {
      if (child !== pill) observer.observe(child);
    });
    const handleResize = () => measure(false);
    window.addEventListener("resize", handleResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  });

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);
}
