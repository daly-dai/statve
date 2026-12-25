// ============================================================
// DELETE /api/chat/allowed-tools —— 撤销「本次会话允许」的工具（C146）
// ============================================================
//
// 只有撤销：新增的唯一入口是 approve 路由（用户点真实挂起卡上的 A）。
// 查询参数：sessionId、tool。成功返回 { allowedTools: string[] }，
// 下一次工具调用会从 settings 现读到这个新名单。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId } from "@/lib";
import { setAllowedToolForSession } from "../_lib/session-allowed-tools";

export const runtime = "nodejs";

export async function DELETE(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId")?.trim() ?? "";
  const tool = req.nextUrl.searchParams.get("tool")?.trim() ?? "";
  if (!sessionId || !isValidSessionId(sessionId)) {
    return NextResponse.json(
      { error: "缺少或非法 sessionId" },
      { status: 400 },
    );
  }
  if (!tool) {
    return NextResponse.json({ error: "缺少 tool" }, { status: 400 });
  }

  const changed = await setAllowedToolForSession({
    sessionId,
    tool,
    allow: false,
  });
  if (!changed.ok) {
    return NextResponse.json(
      { error: changed.error },
      { status: changed.notFound ? 404 : 500 },
    );
  }
  return NextResponse.json({ allowedTools: changed.allowedTools });
}
