import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib";
import { createSessionStore } from "../_pipeline/context";
import { resolveSessionModel } from "@/lib/models/runtime";
import { runHub } from "../_lib/run-hub";

export const runtime = "nodejs";

/** 修改当前会话的思考档位；只接受当前模型真实支持的档位。 */
export async function POST(req: Request) {
  let body: { sessionId?: unknown; level?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (typeof body.sessionId !== "string" || !isValidSessionId(body.sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }
  if (typeof body.level !== "string" || body.level.trim() === "") {
    return NextResponse.json({ error: "需要 level" }, { status: 400 });
  }
  const sessionId = body.sessionId;
  if (runHub.hasActive(sessionId)) {
    return NextResponse.json(
      { error: "该会话正在运行，运行中不能切换思考档位", code: "session_busy" },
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
    const resolved = await resolveSessionModel({ store });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    const { options } = resolved.reasoning;
    if (options.length < 2) {
      return NextResponse.json(
        {
          error: "当前模型没有可调的思考档位。",
          code: "reasoning_unavailable",
        },
        { status: 400 },
      );
    }
    if (!(options as string[]).includes(body.level)) {
      return NextResponse.json(
        {
          error: `这个模型不支持思考档位「${body.level}」。`,
          code: "invalid_reasoning_level",
          options,
        },
        { status: 400 },
      );
    }
    const level = body.level as (typeof options)[number];
    // 完整快照必须同时带上当前模型：首次先改档位也会把当前模型钉住，
    // 不再产生“只有档位、没有模型”的新配置记录；其它字段（approval）由
    // updateSettings 保留。
    await store.updateSettings({
      model: resolved.ref,
      reasoning: level,
    });
    return NextResponse.json({
      ok: true,
      reasoning: { current: level, options },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
