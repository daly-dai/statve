import { NextResponse } from "next/server";
import { defaultModelAfterRemoval } from "@/lib/models/admin";
import { emptyModelsConfig, readModelsConfig } from "@/lib/models/config";
import type { ModelSnapshot } from "@/lib/models/types";
import { findModelUsages } from "../_lib/model-removal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 删除前的使用情况预检：GET /api/config/models/usage?provider=X&model=a&model=b
 * model 省略 = 整家供应商（删整个供应商时用）。只读，不改任何东西。
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const provider = (url.searchParams.get("provider") ?? "").trim();
  if (!provider) {
    return NextResponse.json({ error: "缺少 provider" }, { status: 400 });
  }
  const models = [
    ...new Set(
      url.searchParams
        .getAll("model")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  const target = {
    provider,
    ...(models.length > 0 ? { modelIds: models } : {}),
  };
  try {
    const usage = await findModelUsages(target);
    const data = readModelsConfig() ?? emptyModelsConfig();
    const removedIds =
      models.length > 0
        ? models
        : (
            data.configured[provider] ??
            data.customProviders[provider]?.models ??
            []
          ).map((model: ModelSnapshot) => model.id);
    const defaultModelChange =
      defaultModelAfterRemoval(data, { provider, removedIds }) ?? null;
    return NextResponse.json({ ...usage, defaultModelChange });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
