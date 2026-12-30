import { NextResponse } from "next/server";
import { deleteModel } from "@/lib/models/admin";
import { BUILTIN_BY_ID } from "@/lib/models/catalog";
import { emptyModelsConfig, readModelsConfig } from "@/lib/models/config";
import {
  removalErrorResponse,
  removalGuardResponse,
} from "../_lib/removal-response";

export const runtime = "nodejs";

/** 删除单个模型：DELETE /api/config/models/model {provider, modelId, confirmed?} */
export async function DELETE(req: Request) {
  let body: { provider?: unknown; modelId?: unknown; confirmed?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.provider !== "string" || !body.provider.trim()) {
    return NextResponse.json({ error: "缺少 provider" }, { status: 400 });
  }
  if (typeof body.modelId !== "string" || !body.modelId.trim()) {
    return NextResponse.json({ error: "缺少 modelId" }, { status: 400 });
  }
  return removeSingleModel({
    provider: body.provider,
    modelId: body.modelId,
    confirmed: body.confirmed === true,
  });
}

async function removeSingleModel(input: {
  provider: string;
  modelId: string;
  confirmed: boolean;
}): Promise<NextResponse> {
  const { provider, modelId } = input;
  const data = readModelsConfig() ?? emptyModelsConfig();
  const snapshots =
    data.configured[provider] ?? data.customProviders[provider]?.models ?? [];
  if (snapshots.length === 0) {
    return NextResponse.json(
      { error: `没有这个已配置的厂商：${provider}` },
      { status: 404 },
    );
  }
  if (!snapshots.some((model) => model.id === modelId)) {
    return NextResponse.json(
      { error: `这个供应商没有模型：${modelId}` },
      { status: 404 },
    );
  }
  if (snapshots.length <= 1) {
    const name =
      data.customProviders[provider]?.name ??
      BUILTIN_BY_ID.get(provider)?.providerName ??
      provider;
    return NextResponse.json(
      {
        error: `「${name}」的最后一个模型不能单独删除；要清掉请删除整个供应商。`,
        code: "last_model",
      },
      { status: 409 },
    );
  }
  const blocked = await removalGuardResponse({
    provider,
    modelIds: [modelId],
    confirmed: input.confirmed,
  });
  if (blocked) return blocked;
  try {
    await deleteModel({ provider, modelId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return removalErrorResponse(error);
  }
}
