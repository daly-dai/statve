import { NextResponse } from "next/server";
import { setDefaultModel } from "@/lib/models/admin";

export const runtime = "nodejs";

export async function PUT(req: Request) {
  let body: { ref?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  try {
    if (body.ref === null || body.ref === undefined) {
      await setDefaultModel({ ref: null });
      return NextResponse.json({ ok: true });
    }
    if (
      typeof body.ref !== "object" ||
      body.ref === null ||
      typeof (body.ref as { provider?: unknown }).provider !== "string" ||
      typeof (body.ref as { model?: unknown }).model !== "string"
    ) {
      return NextResponse.json({ error: "ref 形状不对" }, { status: 400 });
    }
    const ref = body.ref as { provider: string; model: string };
    await setDefaultModel({ ref });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: messageOf(error) }, { status: 400 });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
