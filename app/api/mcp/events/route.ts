// ============================================================
// GET /api/mcp/events —— 宿主级 MCP 事件流水（只读，C95 ⑨ 的看侧）
// ============================================================
// 数据源是 `<数据根>/mcp-events.jsonl`（与 `mcp.json` 同侧，全局）：
// 连上 / 掉线 / 工具变了 / 失败 —— 包括那些**不属于任何一次 run** 的事
// （页面加载预热、退避重试、`/reload` 重建宿主）。
//
// ⚠️ 每次请求**现读**（`force-dynamic`）：这份文件一直在被追加，
// 缓存一次就会让"刚掉的线看不见" —— 而看见它正是这一节的目的。
// ============================================================

import { NextResponse } from "next/server";
import { readMcpEvents } from "@/lib/mcp/event-log";
import { defaultMcpEventsPath } from "@/lib/mcp/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const filePath = defaultMcpEventsPath();
  const events = readMcpEvents({ filePath });
  return NextResponse.json({
    /** 最近 200 条，**旧→新**（渲染侧自己决定倒序） */
    events,
    /** 文件在哪（排障用：截图时能说清"看的是哪份"） */
    filePath,
  });
}
