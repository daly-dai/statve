import { NextResponse } from "next/server";
import { saveCustomProvider } from "@/lib/models/admin";

export const runtime = "nodejs";

export async function PUT(req: Request) {
  let body: {
    id?: unknown;
    name?: unknown;
    baseUrl?: unknown;
    apiKey?: unknown;
    models?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (
    typeof body.name !== "string" ||
    typeof body.baseUrl !== "string" ||
    !Array.isArray(body.models)
  ) {
    return NextResponse.json(
      { error: "自定义厂商需要 name、baseUrl 和 models" },
      { status: 400 },
    );
  }
  if (body.id !== undefined && typeof body.id !== "string") {
    return NextResponse.json({ error: "id 必须是字符串" }, { status: 400 });
  }
  if (body.apiKey !== undefined && typeof body.apiKey !== "string") {
    return NextResponse.json({ error: "apiKey 必须是字符串" }, { status: 400 });
  }
  try {
    const saved = await saveCustomProvider({
      ...(body.id ? { id: body.id } : {}),
      name: body.name,
      baseUrl: body.baseUrl,
      models: body.models,
      ...(body.apiKey?.trim() ? { apiKey: body.apiKey } : {}),
    });
    return NextResponse.json({ ok: true, id: saved.id });
  } catch (error) {
    return NextResponse.json({ error: messageOf(error) }, { status: 400 });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
