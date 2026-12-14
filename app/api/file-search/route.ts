// ============================================================
// /api/file-search —— 按会话工作目录搜索文件（C14 · P2）
// ============================================================
// 只有服务端知道「这个会话的工作目录是哪个」：浏览器传 sessionId，
// 这里用 sessionManager.locate 反查 cwd（DSH 的信任模型，见详案 5.6）。
//
// 返回的是**工作区相对路径**，不带绝对路径 / 数据根 —— 面板只需要能显示与下钻。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib/session";
import { buildEntriesFromFiles, filterEntries } from "@/app/lib/file-search";
import { listWorkspaceFiles } from "./_lib/listing";

export const runtime = "nodejs";

const QUERY_MAX_CHARS = 200;

export async function GET(req: NextRequest) {
  try {
    const sessionId = req.nextUrl.searchParams.get("sessionId")?.trim() ?? "";
    if (!sessionId || !isValidSessionId(sessionId)) {
      return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
    }

    const query = (req.nextUrl.searchParams.get("q") ?? "").slice(
      0,
      QUERY_MAX_CHARS,
    );

    const location = await sessionManager.locate(sessionId);
    if (!location) {
      return NextResponse.json(
        { error: `会话不存在：${sessionId}` },
        { status: 404 },
      );
    }

    const listing = await listWorkspaceFiles(location.cwd);
    const matches = filterEntries(
      buildEntriesFromFiles(listing.files),
      query,
    ).map((entry) => ({ path: entry.path, isDir: entry.isDir }));

    return NextResponse.json({
      matches,
      truncated: listing.truncated,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
