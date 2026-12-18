// ============================================================
// API 路由 —— GET /api/traces?sessionId=X：轨迹 tab 的整份视图（A3；C96 改）
// ============================================================
// 返回 { sessionId, runs, fold }：run 元信息 + 折叠好的记录/大纲。
// C96：把折叠从浏览器搬到服务端（session-view）；浏览器不再收原始事件、
// 也不再自己 foldTrace。服务端按 run 缓存折叠结果，live 只重折字节数变了的 run。
//
// ⚠️ 2026-11-11：轨迹住进会话目录。所以先 `sessionManager.locate(sessionId)`
// 拿到目录 —— 会话不存在时返回空列表 + 空 fold（不是 404：还没跑过 agent 的
// 会话本来就没有轨迹）。
//
// 安全：sessionId 会参与定位，必须过 isValidSessionId 白名单（同 chat/export）。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib";
import { mergeFolds } from "@/app/lib/trace-steps";
import { loadTraceView } from "./_lib/session-view";

export const runtime = "nodejs";

const EMPTY_FOLD = mergeFolds([]);

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") || "default";
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }

  const location = await sessionManager.locate(sessionId);
  if (!location) {
    return NextResponse.json({ sessionId, runs: [], fold: EMPTY_FOLD });
  }

  const { runs, fold } = await loadTraceView(location.dir);
  return NextResponse.json({ sessionId, runs, fold });
}
