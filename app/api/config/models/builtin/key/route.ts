import { NextResponse } from "next/server";
import { updateBuiltinKey } from "@/lib/models/admin";

export const runtime = "nodejs";

export async function PUT(req: Request) {
  let body: { provider?: unknown; apiKey?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.provider !== "string" || !body.provider.trim()) {
    return NextResponse.json({ error: "缺少 provider" }, { status: 400 });
  }
  if (typeof body.apiKey !== "string" || !body.apiKey.trim()) {
    return NextResponse.json({ error: "缺少新的 API key" }, { status: 400 });
  }
  try {
    await updateBuiltinKey({ provider: body.provider, apiKey: body.apiKey });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: messageOf(error) }, { status: 400 });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
