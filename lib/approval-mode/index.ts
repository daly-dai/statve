// ============================================================
// approval-mode/index.ts —— 审批模式（每个会话一份，运行时可变）
// ============================================================
// 参考项目的"信任档位"普遍有运行时切换入口（pi /settings、
// DSH /permission、CodeWhale Shift+Tab）——模式不能靠改 env 重启，
// 必须能在运行中切换。
//
// 设计：
//   - 初始值来自 config.approval.mode（env APPROVAL_MODE 可配默认）
//   - 每个 sessionId 各存一份（C27 验收：切会话不能把上一会话的
//     YOLO 带给下一条；不同会话的 run 各按自己的模式审批）
//   - 运行时通过 /api/chat/approval-mode?sessionId= 切换（globalThis 可变，
//     跨 worker 可见；会话没设过则取 config 默认；服务重启恢复默认）
//   - 前端切换控件见 app/components/approval-mode-menu/
// ============================================================

import { config } from "../config";

export type ApprovalMode = "suggest" | "bypass" | "never";

const g = globalThis as { __approvalModes?: Map<string, ApprovalMode> };

function parseMode(value: string): ApprovalMode {
  return value === "bypass" || value === "never" ? value : "suggest";
}

/** 某个会话当前的审批模式（没单独设过 → 取 config 默认） */
export function getApprovalMode(sessionId: string): ApprovalMode {
  return g.__approvalModes?.get(sessionId) ?? parseMode(config.approval.mode);
}

/** 切换某个会话的审批模式（内存态；不影响其他会话，服务重启恢复默认） */
export function setApprovalMode(sessionId: string, mode: ApprovalMode): void {
  const modes = (g.__approvalModes ??= new Map());
  modes.set(sessionId, mode);
}
