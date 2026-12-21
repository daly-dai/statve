// ============================================================
// GET /api/chat/run/stream?sessionId= —— 可重连的 run 流（C27）
// ============================================================
// 第一帧：有活跃 run → snapshot（整份草稿）；没有 → idle 后关流。
// 之后是增量帧。断开 / 取消只退订，不停止服务端 run。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId } from "@/lib";
import { SSE_HEADERS, runEventStream } from "../../_lib/stream-response";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }
  return new Response(runEventStream(sessionId), { headers: SSE_HEADERS });
}
