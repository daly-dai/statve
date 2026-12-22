import { NextResponse } from "next/server";
import { saveBuiltinSelection } from "@/lib/models/admin";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: { provider?: unknown; apiKey?: unknown; modelIds?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.provider !== "string" || body.provider.trim() === "") {
    return NextResponse.json({ error: "缺少 provider" }, { status: 400 });
  }
  if (
    !Array.isArray(body.modelIds) ||
    body.modelIds.some((id) => typeof id !== "string")
  ) {
    return NextResponse.json(
      { error: "modelIds 必须是字符串数组" },
      { status: 400 },
    );
  }
  if (body.apiKey !== undefined && typeof body.apiKey !== "string") {
    return NextResponse.json({ error: "apiKey 必须是字符串" }, { status: 400 });
  }
  try {
    await saveBuiltinSelection({
      provider: body.provider,
      modelIds: body.modelIds,
      ...(body.apiKey?.trim() ? { apiKey: body.apiKey } : {}),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: messageOf(error) }, { status: 400 });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
