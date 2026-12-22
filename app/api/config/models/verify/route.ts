import { NextResponse } from "next/server";
import { listProviderModels } from "@/lib/models/list-models";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: { provider?: unknown; apiKey?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.provider !== "string" || body.provider.trim() === "") {
    return NextResponse.json({ error: "缺少 provider" }, { status: 400 });
  }
  if (body.apiKey !== undefined && typeof body.apiKey !== "string") {
    return NextResponse.json({ error: "apiKey 必须是字符串" }, { status: 400 });
  }
  try {
    const models = await listProviderModels({
      providerId: body.provider,
      ...(body.apiKey?.trim() ? { apiKey: body.apiKey } : {}),
    });
    return NextResponse.json({ models });
  } catch (error) {
    return NextResponse.json({ error: messageOf(error) }, { status: 400 });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
