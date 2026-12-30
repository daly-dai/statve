// ============================================================
// GET|POST /api/chat/approval-mode —— 权限模式（C116：存在会话 settings 里）
// ============================================================
// 参考项目都有运行时切换入口（pi /settings、DSH /permission、
// CodeWhale Shift+Tab）——模式不能靠改 env 重启。
//
// 模式属于会话，且**落盘**在会话主日志的 settings 快照里（和模型、思考档位一起）：
//   GET  ?sessionId=            → 该会话当前模式 + 本次会话允许的工具名单
//   POST { sessionId, mode }    → 只改该会话；运行中也允许（C147）
//   mode: "suggest" | "bypass" | "never" | "full"
// 旧实现存在 globalThis.__approvalModes 里（刷新 / 重启会丢），C116 已删除。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  isValidSessionId,
  readLatestApprovalState,
  sessionManager,
} from "@/lib";
import {
  parseAllowedTools,
  parseStoredApprovalMode,
  resolveApprovalMode,
} from "@/lib/approval-mode";
import { resolveSessionModel } from "@/lib/models/runtime";
import { createSessionStore } from "../_pipeline/context";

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
  const location = await sessionManager.locate(sessionId);
  if (!location) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  // 只从文件尾现读最新 settings，不建整份 JsonlSessionStore。
  // 切会话时前端每次都会问一次这里；旧写法把整份会话日志（可能含一条
  // 7.5MB 的 toolResult）全量载入，单这一发就 1.2s（C115 的轻读原则）。
  const settings = await readLatestApprovalState(location.logPath);
  return NextResponse.json({
    mode: settings?.mode ?? resolveApprovalMode(undefined),
    allowedTools: settings?.allowedTools ?? [],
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
  // C147：权限模式可以在 run 进行中切换（下一次工具调用前会现读 settings）；
  // 模型 / 思考档位仍然保留运行中的 busy 锁。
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
    return NextResponse.json({
      ok: true,
      mode,
      // C146：切模式时把没被冲掉的「本次会话允许」名单一并回给客户端
      allowedTools: parseAllowedTools(store.getLatestSettings()?.allowedTools),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
