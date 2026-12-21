// ============================================================
// GET /api/chat/messages —— 历史分页（C115 读取层）
// ============================================================
// 一次只给一页：默认从尾页开始；带 `cursor` 取更早一页。
// 不建 JsonlSessionStore、不组装完整上下文——那是发给模型的路径。
// 游标失效（文件被压缩 / 重写）返回 409 + code=cursor_stale；客户端据此回到尾页。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  isValidSessionId,
  readHistoryPage,
  sessionManager,
  StaleCursorError,
} from "@/lib";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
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

  const cursor = req.nextUrl.searchParams.get("cursor");
  try {
    const page = await readHistoryPage(location.logPath, {
      ...(cursor ? { cursor } : {}),
    });
    return NextResponse.json({ sessionId, ...page });
  } catch (error) {
    if (error instanceof StaleCursorError) {
      return NextResponse.json(
        { error: error.message, code: "cursor_stale" },
        { status: 409 },
      );
    }
    throw error;
  }
}
