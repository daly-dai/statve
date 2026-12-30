"use client";

// ============================================================
// ui/select/use-dropdown-position.ts —— 浮层的视口坐标（C160）
// ============================================================
// 浮层挂在 body 上（position: fixed），所以位置要按触发框的 getBoundingClientRect 算。
// 空间不够时翻到触发框上方（阈值 160px：短列表不因「放不下 256」而被无谓地翻上去）。
// 打开期间监听 resize 与所有滚动容器（capture=true），让浮层跟着触发框走。
// ============================================================

import { useEffect, useState, type RefObject } from "react";

export type DropdownPosition = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placement: "top" | "bottom";
};

/** 浮层与触发框之间留 4px；离视口边缘至少留 8px */
const GAP = 4;
const VIEWPORT_MARGIN = 8;
const FLIP_THRESHOLD = 160;
const MAX_LIST_HEIGHT = 256;
const MIN_LIST_HEIGHT = 96;

export function useDropdownPosition(input: {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
}): DropdownPosition | null {
  const { open, anchorRef } = input;
  const [position, setPosition] = useState<DropdownPosition | null>(null);

  useEffect(() => {
    if (!open) {
      // 关掉时清掉旧坐标，下次打开不会先闪到旧位置
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 清理浮层位置是关闭动作的一部分
      setPosition(null);
      return undefined;
    }
    const update = (): void => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      const below = Math.max(
        0,
        viewportHeight - rect.bottom - GAP - VIEWPORT_MARGIN,
      );
      const above = Math.max(0, rect.top - GAP - VIEWPORT_MARGIN);
      const flip = below < FLIP_THRESHOLD && above > below;
      const available = flip ? above : below;
      setPosition({
        left: rect.left,
        width: rect.width,
        placement: flip ? "top" : "bottom",
        top: flip ? undefined : rect.bottom + GAP,
        bottom: flip ? viewportHeight - rect.top + GAP : undefined,
        maxHeight: Math.max(
          MIN_LIST_HEIGHT,
          Math.min(MAX_LIST_HEIGHT, available),
        ),
      });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, anchorRef]);

  return position;
}
