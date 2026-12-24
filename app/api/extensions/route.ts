// ============================================================
// GET /api/extensions?sessionId= —— 扩展诊断（C117）
// ============================================================
// 给人看「装了谁、哪个失败了、为什么、运行中出错几次」。
// 取 / 建该会话宿主（同 /api/tools 的口径）；不另建第二份加载路径。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib/session";
import { getOrCreateExtensionHost } from "@/lib/extensions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") || "default";
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }

  const location = await sessionManager.locate(sessionId);
  if (!location) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }

  const host = await getOrCreateExtensionHost({
    sessionId,
    cwd: location.cwd,
  });
  return NextResponse.json(
    { sessionId, ...host.snapshot() },
    { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } },
  );
}
