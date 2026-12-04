// ============================================================
// GET /api/tools?sessionId= —— 这一代到底给模型哪些工具（含完整 schema）
// ============================================================
// 为什么要有它（2026-12-04 用户拍板「乙方案」）：
// 在这之前，"模型手上到底有哪些工具、参数长什么样"**没有任何地方能看见** ——
// 系统提示词里故意不写工具清单（C34：清单由 `tools` 字段承载），
// 界面上的「0 工具」是 `stats.tools`（本轮**调用次数**），不是工具数。
// 唯一的出口是 F12 抓 `POST /api/chat` 的 SSE `done` 帧 —— 排障时太绕。
//
// 它和 pipeline 用的是**同一套装配**（`createPipelineTools` + MCP 那一代），
// 所以看到的就是模型真会拿到的。⚠️ 各写一份必然分叉，别在这条路由里另起炉灶。
//
// ⚠️ 它会**顺手踢一脚懒连接**（`toolsForRequest` 的设计）—— 和 `/api/mcp/servers`
// 同一个行为：打开它会看到"正在连"，而不是"没连上"。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, sessionManager } from "@/lib/session";
import { getMcpHost } from "@/lib/mcp/runtime";
import {
  createSessionStore,
  toolContextForWorkspace,
} from "../chat/_pipeline/context";
import { createPipelineTools } from "../chat/_pipeline/tools";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") || "default";
  // sessionId 会拼进文件路径 ⇒ 必须先过白名单（同 chat / command 路由）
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

  const store = await createSessionStore(sessionId);
  const toolContext = toolContextForWorkspace(location.cwd);

  const registry = createPipelineTools({
    toolContext,
    store,
    // 只读探测只需要 `runId`（`ask_user_question` 那条路才用到它，这里不会触发）。
    // 不建真 recorder 是**故意的**：否则每探一次就多一个空轨迹文件。
    recorder: { runId: `tools-probe_${Date.now()}` },
    send: () => {
      // 这条路由不推流：工具装配只用到 send 做副作用推送，探测时没有副作用
    },
  });

  // MCP：和 pipeline 同一步、同一份入参（`buildContext()` 决定激活重放）
  const mcp = getMcpHost().toolsForRequest(store.buildContext());
  for (const tool of mcp.tools) registry.register(tool);

  return NextResponse.json({
    sessionId,
    workspaceRoot: toolContext.workspaceRoot,
    /** 这一代给模型的全部工具定义（name / description / parameters） */
    tools: registry.definitions(),
    /** 每台 MCP server：状态 / 工具数 / 是否启用 */
    mcpServers: mcp.servers,
    /** 配置层面的问题（坏 server / 不支持的形态） */
    mcpProblems: mcp.problems,
  });
}
