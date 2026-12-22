import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib";
import { createSessionStore } from "../_pipeline/context";
import { getPickerData } from "@/lib/models/admin";
import { contextCapacityFailure } from "@/lib/models/runtime";
import type { ModelsPickerDto } from "@/lib/models/types";
import type { JsonlSessionStore } from "@/lib/session";
import { runHub } from "../_lib/run-hub";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: {
    sessionId?: unknown;
    provider?: unknown;
    model?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.sessionId !== "string" || !isValidSessionId(body.sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }
  const sessionId = body.sessionId;
  if (typeof body.provider !== "string" || typeof body.model !== "string") {
    return NextResponse.json(
      { error: "需要 provider 和 model" },
      { status: 400 },
    );
  }
  if (runHub.hasActive(sessionId)) {
    return NextResponse.json(
      { error: "该会话正在运行，运行中不能切换模型", code: "session_busy" },
      { status: 409 },
    );
  }
  if (!(await sessionManager.locate(sessionId))) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  try {
    const store = await createSessionStore(sessionId);
    const target = await getPickerData({
      sessionRef: { provider: body.provider, model: body.model },
    });
    if (!target.current || !target.current.available) {
      return NextResponse.json(
        {
          error: target.current?.error ?? "目标模型当前不可用",
          code: "model_unavailable",
        },
        { status: 400 },
      );
    }
    const tooLarge = contextCapacityFailure({
      store,
      contextWindow: target.current.contextWindow,
    });
    if (tooLarge) {
      return NextResponse.json(
        {
          error: tooLarge.message,
          code: tooLarge.code,
          currentTokens: tooLarge.currentTokens,
          contextWindow: tooLarge.contextWindow,
        },
        { status: 400 },
      );
    }
    const switched = await commitModelSwitch({
      store,
      provider: body.provider,
      model: body.model,
      target,
    });
    return NextResponse.json(switched);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

async function commitModelSwitch(params: {
  store: JsonlSessionStore;
  provider: string;
  model: string;
  target: ModelsPickerDto;
}): Promise<{
  ok: true;
  current: ModelsPickerDto["current"];
  reasoning: ModelsPickerDto["reasoning"];
}> {
  const { store, provider, model, target } = params;
  // 一条 settings 是完整快照：换模型时写目标模型和它的默认档位，不继承旧档位。
  // 不传 reasoning 表示新模型没有可选档位；省略即清掉旧值。
  await store.appendSettings({
    model: { provider, model },
    ...(target.reasoning.current
      ? { reasoning: target.reasoning.current }
      : {}),
  });
  return { ok: true, current: target.current, reasoning: target.reasoning };
}
