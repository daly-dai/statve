import { NextResponse } from "next/server";
import { deleteModelProvider } from "@/lib/models/admin";
import { emptyModelsConfig, readModelsConfig } from "@/lib/models/config";
import {
  assertModelRemovalAllowed,
  ModelRemovalBlockedError,
} from "../_lib/model-removal";

export const runtime = "nodejs";

export async function DELETE(req: Request) {
  let body: { provider?: unknown; confirmed?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.provider !== "string" || !body.provider.trim()) {
    return NextResponse.json({ error: "缺少 provider" }, { status: 400 });
  }
  const provider = body.provider;
  const data = readModelsConfig() ?? emptyModelsConfig();
  if (!data.configured[provider] && !data.customProviders[provider]) {
    return NextResponse.json(
      { error: `没有这个已配置的厂商：${provider}` },
      { status: 404 },
    );
  }
  try {
    await assertModelRemovalAllowed({
      provider,
      confirmed: body.confirmed === true,
    });
    await deleteModelProvider({ provider });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ModelRemovalBlockedError) {
      return NextResponse.json(
        { error: error.message, code: error.code, sessions: error.sessions },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: messageOf(error) }, { status: 400 });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
