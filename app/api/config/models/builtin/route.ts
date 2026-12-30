import { NextResponse } from "next/server";
import {
  saveBuiltinProviderEdit,
  saveBuiltinSelection,
} from "@/lib/models/admin";
import { BUILTIN_BY_ID } from "@/lib/models/catalog";
import { emptyModelsConfig, readModelsConfig } from "@/lib/models/config";
import {
  removalErrorResponse,
  removalGuardResponse,
} from "../_lib/removal-response";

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
    return removalErrorResponse(error);
  }
}

/**
 * 编辑内置厂商保存：PUT /api/config/models/builtin
 * { provider, apiKey?, removeModelId?, confirmed? } —— key 留空 = 保留原 key。
 */
export async function PUT(req: Request) {
  let body: {
    provider?: unknown;
    apiKey?: unknown;
    removeModelId?: unknown;
    confirmed?: unknown;
  };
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
  if (
    body.removeModelId !== undefined &&
    typeof body.removeModelId !== "string"
  ) {
    return NextResponse.json(
      { error: "removeModelId 必须是字符串" },
      { status: 400 },
    );
  }
  const key = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  const removeModelId =
    typeof body.removeModelId === "string" ? body.removeModelId.trim() : "";
  return saveBuiltinEditRequest({
    provider: body.provider,
    ...(key ? { apiKey: key } : {}),
    ...(removeModelId ? { removeModelId } : {}),
    confirmed: body.confirmed === true,
  });
}

async function saveBuiltinEditRequest(input: {
  provider: string;
  apiKey?: string;
  removeModelId?: string;
  confirmed: boolean;
}): Promise<NextResponse> {
  if (input.removeModelId) {
    const data = readModelsConfig() ?? emptyModelsConfig();
    const existing = data.configured[input.provider] ?? [];
    const remaining = existing.filter(
      (model) => model.id !== input.removeModelId,
    );
    if (existing.length > 0 && remaining.length === 0) {
      const name =
        BUILTIN_BY_ID.get(input.provider)?.providerName ?? input.provider;
      return NextResponse.json(
        {
          error: `「${name}」的最后一个模型不能单独删除；要清掉请删除整个供应商。`,
          code: "last_model",
        },
        { status: 409 },
      );
    }
    if (existing.length > 0) {
      const blocked = await removalGuardResponse({
        provider: input.provider,
        modelIds: [input.removeModelId],
        confirmed: input.confirmed,
      });
      if (blocked) return blocked;
    }
  }
  try {
    await saveBuiltinProviderEdit({
      provider: input.provider,
      ...(input.removeModelId ? { removeModelId: input.removeModelId } : {}),
      ...(input.apiKey ? { apiKey: input.apiKey } : {}),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return removalErrorResponse(error);
  }
}
