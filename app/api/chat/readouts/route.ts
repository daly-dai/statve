// ============================================================
// GET /api/chat/readouts —— 独立轻读数（C115 · N4）
// ============================================================
// 统计 / 上下文占用 / 任务清单要扫全量，不能挡历史首屏。
// 这里流式扫描并让出事件循环；同文件版本命中缓存就直接返回。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  config,
  isValidSessionId,
  readSessionReadouts,
  sessionManager,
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

  const readout = await readSessionReadouts(location.logPath);
  return NextResponse.json({
    sessionId,
    stats: readout.stats,
    todos: readout.todos,
    contextPressure: {
      pressureTokens: readout.pressureTokens,
      contextWindow: config.provider.contextWindow,
    },
    version: readout.version,
  });
}
