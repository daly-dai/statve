"use client";

// ============================================================
// StageBody —— 右栏 1fr 槽位的「三选一」（C87，2026-12-09 从 page.tsx 拆出）
// ============================================================
// 职责一句话：**按 tab 选一个渲染**，别的一概不做。
//
// 为什么拆：`app/page.tsx` 当时正好 500 行（ESLint `max-lines` 的上限），
// 加第三个 tab 必超（AGENTS 11.9 的"页面超过 500 行 → 拆组件"）。
//
// ⚠️ 三个 ReactNode 都是**页面造好的元素**：React 只在 `tab` 选中的那个上
// 调用组件函数，另外两个只是没被渲染的对象 —— 不会多挂载、不会多发请求。
// ============================================================

import type { ReactNode } from "react";
import type { StageTab } from "../stage-tabs";

type StageBodyProps = {
  /** 当前选中的 tab（受控） */
  tab: StageTab;
  /** 对话面（TranscriptPane） */
  chat: ReactNode;
  /** 轨迹面（TraceViewer） */
  trace: ReactNode;
  /** 请求面（RequestPane，C87） */
  request: ReactNode;
};

export function StageBody({ tab, chat, trace, request }: StageBodyProps) {
  if (tab === "chat") return <>{chat}</>;
  if (tab === "trace") return <>{trace}</>;
  return <>{request}</>;
}
