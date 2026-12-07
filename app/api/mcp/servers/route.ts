// ============================================================
// GET /api/mcp/servers —— MCP 现状：每台的状态 / 工具数 / 问题清单
// ============================================================
// 用途有两个：
//   · 现在：配好 `mcp.json` 之后，用一行命令就能看出"连上没、几把工具、为什么不行"
//   · 第 6 步：读数面板 / `/mcp` 列表直接读它
//
// ⚠️ 它会**顺手踢一脚懒连接**（`toolsForRequest` 里就是这样设计的）——
// 打开面板立刻看到"正在连"，而不是等下一轮对话才发现根本没连。
// ============================================================

import { NextResponse } from "next/server";
import { getMcpHost } from "@/lib/mcp/runtime";

export const runtime = "nodejs";

export async function GET() {
  const host = getMcpHost();
  const request = host.toolsForRequest([]);
  return NextResponse.json({
    /** 每台：{ name, state, toolCount, enabled, description?, lastError? } */
    servers: request.servers,
    /** 配置层面的问题（坏 server / 不支持的形态）—— 这里能看到"为什么它没出现" */
    problems: request.problems,
    /** 这一代真正交给模型的 MCP 工具名（含 `tool_search`） */
    visibleTools: request.tools.map((tool) => tool.name),
  });
}
