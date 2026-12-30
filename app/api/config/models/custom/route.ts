import { NextResponse } from "next/server";
import {
  ONE_MODEL_AT_A_TIME_MESSAGE,
  saveCustomProvider,
} from "@/lib/models/admin";
import { emptyModelsConfig, readModelsConfig } from "@/lib/models/config";
import {
  removalErrorResponse,
  removalGuardResponse,
} from "../_lib/removal-response";

export const runtime = "nodejs";

export async function PUT(req: Request) {
  let body: {
    id?: unknown;
    name?: unknown;
    baseUrl?: unknown;
    apiKey?: unknown;
    models?: unknown;
    confirmed?: unknown;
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
  const submittedIds = new Set(
    body.models
      .map((model) =>
        model && typeof model === "object" && "id" in model
          ? (model as { id?: unknown }).id
          : undefined,
      )
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );
  if (submittedIds.size === 0) {
    return NextResponse.json(
      { error: "自定义厂商至少要保留一个模型。" },
      { status: 400 },
    );
  }
  return saveCustomRequest({
    ...(typeof body.id === "string" ? { id: body.id } : {}),
    name: body.name,
    baseUrl: body.baseUrl,
    ...(body.apiKey?.trim() ? { apiKey: body.apiKey } : {}),
    models: body.models,
    submittedIds,
    confirmed: body.confirmed === true,
  });
}

async function saveCustomRequest(input: {
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  models: unknown;
  submittedIds: ReadonlySet<string>;
  confirmed: boolean;
}): Promise<NextResponse> {
  const blocked = await customRemovalProblem(input);
  if (blocked) return blocked;
  try {
    const saved = await saveCustomProvider({
      ...(input.id ? { id: input.id } : {}),
      name: input.name,
      baseUrl: input.baseUrl,
      models: input.models,
      ...(input.apiKey ? { apiKey: input.apiKey } : {}),
    });
    return NextResponse.json({ ok: true, id: saved.id });
  } catch (error) {
    return removalErrorResponse(error);
  }
}

/** 自定义编辑：去掉两个以上拒绝；恰好去掉一个则先过会话守卫 */
async function customRemovalProblem(input: {
  id?: string;
  submittedIds: ReadonlySet<string>;
  confirmed: boolean;
}): Promise<NextResponse | null> {
  if (!input.id) return null;
  const data = readModelsConfig() ?? emptyModelsConfig();
  const stored = data.customProviders[input.id];
  if (!stored) return null;
  const removedIds = stored.models
    .filter((model) => !input.submittedIds.has(model.id))
    .map((model) => model.id);
  if (removedIds.length > 1) {
    return NextResponse.json(
      { error: ONE_MODEL_AT_A_TIME_MESSAGE },
      { status: 400 },
    );
  }
  if (removedIds.length === 0) return null;
  return removalGuardResponse({
    provider: input.id,
    modelIds: removedIds,
    confirmed: input.confirmed,
  });
}
