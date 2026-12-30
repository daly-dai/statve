// ============================================================
// removal-response —— 删除 / 编辑保存路由共用的「守卫结果 → HTTP 响应」（C158）
// ============================================================
// 把 try/catch 与 409 的组装从三个路由里收上来，路由只做参数解析与业务调用。
// ============================================================

import { NextResponse } from "next/server";
import {
  assertModelRemovalAllowed,
  ModelRemovalBlockedError,
} from "../model-removal";

/** 通过 → null；被拦 → 409 响应（运行中永远拦，历史会话要 confirmed） */
export async function removalGuardResponse(input: {
  provider: string;
  modelIds?: readonly string[];
  confirmed?: boolean;
}): Promise<NextResponse | null> {
  try {
    await assertModelRemovalAllowed(input);
    return null;
  } catch (error) {
    return removalErrorResponse(error);
  }
}

/** 守卫 / 保存抛出的错：运行中与历史会话回 409 带 code，其余回 400 */
export function removalErrorResponse(error: unknown): NextResponse {
  if (error instanceof ModelRemovalBlockedError) {
    return NextResponse.json(
      { error: error.message, code: error.code, sessions: error.sessions },
      { status: 409 },
    );
  }
  return NextResponse.json(
    { error: error instanceof Error ? error.message : String(error) },
    { status: 400 },
  );
}
