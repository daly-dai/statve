// ============================================================
// _pipeline/approval/pending —— 挂起一次人工确认，并支持 run 级取消（C69）
// ============================================================
// 从 route.ts 的 askUserApproval 抽出：推确认帧 → 在 toolApprovals 挂起 →
// 等用户决定 / 审批超时 / run 被取消三者之一。
//
// 取消必须像另外两条路径一样收尾：清定时器、删挂起表、移除监听器。
// 否则会出现「脚本已经停了，审批还挂在表里 5 小时」的幽灵记录。
// ============================================================

import { config } from "@/lib/config";
import type { ApprovalOutcome } from "@/lib/permission/approval-outcome";
import { toolApprovals } from "@/lib/toolApproval";
import type { ToolCallContent } from "@/lib/types";
import type { StreamFrame } from "../../frames";
import type { EscapeDanger } from "../index";

export type PendingApprovalParams = {
  call: ToolCallContent;
  /** 这次确认所属的会话（「本次会话允许」写入它的 settings） */
  sessionId: string;
  send: (frame: StreamFrame) => void;
  /** 越界提示（普通写操作没有） */
  danger?: EscapeDanger;
  /** 人批准后发放一次性凭据（越界才需要） */
  grant?: () => void;
  /** run 级取消信号：中止时清掉本次挂起 */
  signal?: AbortSignal;
  /** 审批超时（默认取配置的 5 小时；单测可传短值） */
  timeoutMs?: number;
};

/** 挂起一次审批。取消 / 超时 / 用户决定都返回一个 ApprovalOutcome 并清理。 */
export function askUserApproval(
  params: PendingApprovalParams,
): Promise<ApprovalOutcome> {
  const { call, sessionId, send, danger, grant, signal } = params;
  const timeoutMs = params.timeoutMs ?? config.approval.timeoutMs;

  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve("denied");
      return;
    }

    let settled = false;
    const timer = setTimeout(() => finish("timeout"), timeoutMs);

    function finish(outcome: ApprovalOutcome): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      toolApprovals.delete(call.id);
      resolve(outcome);
    }

    function onAbort(): void {
      finish("denied");
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    toolApprovals.set(call.id, {
      toolName: call.name,
      sessionId,
      // danger 卡不提供「本次会话允许」；服务端据此拒绝伪造的 allowForSession
      allowForSession: danger === undefined,
      // approve 路由在"允许"时调它 —— 这是凭据跨越两个 HTTP 请求的唯一通路
      ...(grant ? { grant } : {}),
      resolve: finish,
      timer,
    });

    send({
      type: "tool_permission_request",
      toolCallId: call.id,
      toolName: call.name,
      args: call.arguments,
      ...(danger ? { danger } : {}),
    });
  });
}
