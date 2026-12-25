// ============================================================
// toolApproval —— 工具调用的人工确认注册表（Phase 3）
// ============================================================
//
// 引擎想执行写/改/删工具时，beforeToolCall 会推一个确认请求给前端
// 并 await；前端弹框后调 POST /api/chat/approve 回传决定，这里负责
// 把「toolCallId → 用户决定」联系起来。
//
// 2026-12-25（C146）：用户改拍恢复**会话级**「本次会话允许」。挂起项带上
// sessionId（落盘到哪条会话）与 allowForSession（普通确认才有；danger 没有）；
// 工具名仍取服务端挂起时的 toolName，不接受客户端指定。落盘由 approve 路由做。
//
// 为什么挂 globalThis 而不是模块级变量：Next dev server 可能开多个
// worker，每个 worker 有独立的模块实例——SSE 请求（挂起确认）和
// approve 请求（回传决定）若落在不同 worker，模块级 Map 就找不到了。
// globalThis 在同一进程内全局可见（多进程仍不共享，本地开发单进程可接受）。
// ============================================================

import type { ApprovalOutcome } from "./permission/approval-outcome";

export type PendingApproval = {
  /** 被确认的工具名（轨迹审计 / 调试时对得上号） */
  toolName: string;
  /** 确认属于哪条会话（「本次会话允许」要写进那一条的 settings） */
  sessionId: string;
  /** 这张卡是否提供「本次会话允许」（danger 卡没有） */
  allowForSession: boolean;
  /**
   * 越界调用的**一次性凭据发放口**（C55）：人点头时调它，围栏消费一次就作废。
   * 为什么要挂在这里：凭据活在 chat 请求的闭包里，而"批准"来自**另一个** HTTP
   * 请求（approve）—— 挂起表是两者唯一的交集。
   */
  grant?: () => void;
  /** 用户做出决定时调用；返回给 await 中的 beforeToolCall */
  resolve: (outcome: ApprovalOutcome) => void;
  /** 超时定时器（自动拒绝） */
  timer: ReturnType<typeof setTimeout>;
};

const g = globalThis as { __toolApprovals?: Map<string, PendingApproval> };

export const toolApprovals: Map<string, PendingApproval> =
  (g.__toolApprovals ??= new Map());
