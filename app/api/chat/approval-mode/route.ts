// ============================================================
// GET|POST /api/chat/approval-mode —— 审批模式运行时切换（B1-②）
// ============================================================
// 参考项目都有运行时切换入口（pi /settings、DSH /permission、
// CodeWhale Shift+Tab）——模式不能靠改 env 重启。
//
// 审批模式属于会话：切会话不能把 YOLO 的状态带过去。
// GET  ?sessionId=            → 该会话当前模式（没设过 → config 默认）
// POST { sessionId, mode }    → 只改该会话（内存态；服务重启恢复默认）
//   mode: "suggest" | "bypass" | "never"
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId } from "@/lib";
import {
  getApprovalMode,
  setApprovalMode,
  type ApprovalMode,
} from "@/lib/approval-mode";

export const runtime = "nodejs";

function parseSessionId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const sessionId = value.trim();
  return sessionId && isValidSessionId(sessionId) ? sessionId : undefined;
}

export async function GET(req: NextRequest) {
  const sessionId = parseSessionId(req.nextUrl.searchParams.get("sessionId"));
  if (!sessionId) {
    return NextResponse.json(
      { error: "缺少或非法 sessionId" },
      { status: 400 },
    );
  }
  return NextResponse.json({ mode: getApprovalMode(sessionId) });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const sessionId = parseSessionId(body?.sessionId);
  if (!sessionId) {
    return NextResponse.json(
      { error: "缺少或非法 sessionId" },
      { status: 400 },
    );
  }
  const mode = body?.mode as ApprovalMode;
  if (mode !== "suggest" && mode !== "bypass" && mode !== "never") {
    return NextResponse.json(
      { error: 'mode 必须是 "suggest" | "bypass" | "never"' },
      { status: 400 },
    );
  }
  setApprovalMode(sessionId, mode);
  return NextResponse.json({ ok: true, mode });
}
