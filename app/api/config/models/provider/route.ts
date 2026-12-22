import { NextResponse } from "next/server";
import { deleteModelProvider } from "@/lib/models/admin";

export const runtime = "nodejs";

export async function DELETE(req: Request) {
  let body: { provider?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.provider !== "string" || !body.provider.trim()) {
    return NextResponse.json({ error: "缺少 provider" }, { status: 400 });
  }
  try {
    await deleteModelProvider({ provider: body.provider });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: messageOf(error) }, { status: 400 });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
