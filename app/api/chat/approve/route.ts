// ============================================================
// POST /api/chat/approve —— 回传工具确认的用户决定（Phase 3 人工确认）
// ============================================================
//
// 流程：引擎想执行写/改/删工具 → route.ts 推 tool_permission_request 帧
// 给前端 → 前端弹框 → 用户点「允许 / 允许本次会话 / 拒绝」→ 本接口把决定交给挂起的确认。
//
// body: { toolCallId: string, allow: boolean, allowForSession?: boolean }
//
// 2026-12-25（C146）：用户改拍「本次会话允许」。body.allowForSession 只有在服务端
// 挂起时记了 allowForSession（danger 卡为 false）才成立；成立时先由共享 helper
// 把 pending.toolName 写进会话 settings 的 allowedTools，成功后才 resolve
// approved-for-session。写盘失败降级为只放行这一次（approved），不假记。
// 工具名只认 pending.toolName —— 不接受客户端传名字。
// 找不到挂起的确认（已超时/已处理）→ 404。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { toolApprovals } from "@/lib/toolApproval";
import { approvalOutcomeOf } from "../_pipeline/approval";
import { setAllowedToolForSession } from "../_lib/session-allowed-tools";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const toolCallId =
    typeof body?.toolCallId === "string" ? body.toolCallId : "";
  const allow = body?.allow === true;
  const allowForSession = body?.allowForSession === true;

  if (!toolCallId) {
    return NextResponse.json({ error: "缺少 toolCallId" }, { status: 400 });
  }

  const pending = toolApprovals.get(toolCallId);
  if (!pending) {
    return NextResponse.json(
      { error: "没有挂起的确认请求（可能已超时或已处理）" },
      { status: 404 },
    );
  }

  const outcome = approvalOutcomeOf({
    allow,
    allowForSession,
    canAllowForSession: pending.allowForSession,
  });
  if (outcome === "denied") {
    pending.resolve(outcome);
    return NextResponse.json({ ok: true, allow: false });
  }

  let finalOutcome = outcome;
  let persisted = false;
  let allowedTools: string[] | undefined;
  let persistError: string | undefined;
  if (outcome === "approved-for-session") {
    const changed = await setAllowedToolForSession({
      sessionId: pending.sessionId,
      tool: pending.toolName,
      allow: true,
    });
    if (changed.ok) {
      persisted = true;
      allowedTools = changed.allowedTools;
    } else {
      finalOutcome = "approved";
      persistError = changed.error;
    }
  }

  // 越界调用：先发一次性凭据，再放行。顺序不能反 —— 反了的话工具会先跑到
  // 围栏那里、发现没有凭据而抛"路径越界"，用户看到的是"批准了还是失败"。
  // approved-for-session 只可能来自普通（非 danger）卡，不需要 grant。
  if (finalOutcome === "approved") pending.grant?.();
  pending.resolve(finalOutcome);

  return NextResponse.json({
    ok: true,
    allow: true,
    allowedForSession: persisted,
    ...(allowedTools ? { allowedTools } : {}),
    ...(persistError ? { error: persistError } : {}),
  });
}
