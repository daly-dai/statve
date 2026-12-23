// ============================================================
// GET|POST /api/chat/approval-mode —— 权限模式（C116：存在会话 settings 里）
// ============================================================
// 参考项目都有运行时切换入口（pi /settings、DSH /permission、
// CodeWhale Shift+Tab）——模式不能靠改 env 重启。
//
// 模式属于会话，且**落盘**在会话主日志的 settings 快照里（和模型、思考档位一起）：
//   GET  ?sessionId=            → 该会话当前模式（没设过 → config 默认）
//   POST { sessionId, mode }    → 只改该会话；运行中不能切换（409 session_busy）
//   mode: "suggest" | "bypass" | "never" | "full"
// 旧实现存在 globalThis.__approvalModes 里（刷新 / 重启会丢），C116 已删除。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib";
import {
  parseStoredApprovalMode,
  resolveApprovalMode,
} from "@/lib/approval-mode";
import { resolveSessionModel } from "@/lib/models/runtime";
import { createSessionStore } from "../_pipeline/context";
import { runHub } from "../_lib/run-hub";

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
  if (!(await sessionManager.locate(sessionId))) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  const store = await createSessionStore(sessionId);
  return NextResponse.json({
    mode: resolveApprovalMode(store.getLatestSettings()),
  });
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
  const mode = parseStoredApprovalMode(body?.mode);
  if (!mode) {
    return NextResponse.json(
      { error: 'mode 必须是 "suggest" | "bypass" | "never" | "full"' },
      { status: 400 },
    );
  }
  // 与模型 / 思考路由同款顺序：运行中先拒（409），再查会话存在（404）。
  if (runHub.hasActive(sessionId)) {
    return NextResponse.json(
      {
        error: "该会话正在运行，运行中不能切换权限模式",
        code: "session_busy",
      },
      { status: 409 },
    );
  }
  if (!(await sessionManager.locate(sessionId))) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  try {
    const store = await createSessionStore(sessionId);
    // 模型是必须的：与思考档位一样，用当前解析出的模型把完整快照一起写进去。
    const resolved = await resolveSessionModel({ store });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    await store.updateSettings({ model: resolved.ref, approval: mode });
    return NextResponse.json({ ok: true, mode });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
