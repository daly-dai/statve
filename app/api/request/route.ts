// ============================================================
// GET /api/request?sessionId= —— 「请求」观察页的数据源（C87）
// ============================================================
// 一次返回"下一次请求会发出去的东西"：系统提示词（带出处的分块）、工具清单
// （含完整 schema）、上下文摘要、模型与审批模式、MCP / 技能 / 工作区记忆读数。
//
// ⚠️ **每次现取**：`force-dynamic` + `no-store`，客户端也不许缓存。
//    2026-12-04 真机教训：服务重启、页面不强刷 ⇒ 看到的是旧提示词。
//
// ⚠️ **不等 MCP 连接**（pipeline 才等，最多 20s）：本接口要秒开。所以某台
//    server 在 `connecting` 时，工具清单可能比"真发出去时"少 —— 响应里的
//    `mcp.servers` 会把状态如实带出去（详案 §4.7）。
//
// ⚠️ 不落盘：本接口不写任何文件；"多版本/事后回放"是 C71。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib/session";
import { resolveApprovalMode } from "@/lib";
import { resolveSessionModel } from "@/lib/models/runtime";
import type { RequestModelInfo } from "@/app/lib/request-view";
import {
  createSessionStore,
  toolContextForWorkspace,
} from "../chat/_pipeline/context";
import { describeRequest } from "../chat/_pipeline/request-view";

export const runtime = "nodejs";
/** 每次调用都重新装配（不做静态化 / 不缓存） */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") || "default";
  // sessionId 会拼进文件路径 ⇒ 必须先过白名单（同 chat / tools 路由）
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }

  const location = await sessionManager.locate(sessionId);
  if (!location) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }

  // 缺 key 时模型不可用，但提示词 / 工具照常能看 —— 所以只是 model 字段带 error
  const store = await createSessionStore(sessionId);
  const selected = await resolveSessionModel({ store });
  const model: RequestModelInfo = selected.ok
    ? {
        label: selected.info.label,
        model: selected.info.model,
        contextWindow: selected.info.contextWindow,
      }
    : { error: selected.error };

  try {
    const view = await describeRequest({
      sessionId,
      store,
      toolContext: toolContextForWorkspace(location.cwd),
      model,
      approval: resolveApprovalMode(store.getLatestSettings()),
    });

    return NextResponse.json(view, {
      // 三层都别缓存：浏览器 / 中间件 / 代理（详案 §4.5）
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: `装配请求视图失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      },
      { status: 500 },
    );
  }
}
