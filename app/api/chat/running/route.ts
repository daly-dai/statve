// ============================================================
// GET /api/chat/running —— 活跃会话摘要 + 很短命的「最近结局」
// ============================================================
// 只读 RunHub 的内存表：不扫会话文件、不读历史、不碰消息内容。
// 客户端只在页面可见时每 2–3 秒问一次（N5 的单飞 + 超时由客户端管）。
// ============================================================

import { NextResponse } from "next/server";
import { runHub } from "../_lib/run-hub";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(runHub.runningSnapshot());
}
