import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib";
import { createSessionStore } from "../chat/_pipeline/context";
import { getPickerData } from "@/lib/models/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }
  if (!(await sessionManager.locate(sessionId))) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  try {
    const store = await createSessionStore(sessionId);
    const settings = store.getLatestSettings();
    const sessionRef = settings?.model;
    const sessionReasoning = settings?.reasoning;
    const data = await getPickerData({
      ...(sessionRef ? { sessionRef } : {}),
      ...(sessionReasoning ? { sessionReasoning } : {}),
    });
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
