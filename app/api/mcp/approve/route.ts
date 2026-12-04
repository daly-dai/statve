// ============================================================
// POST /api/mcp/approve —— 批准一台 MCP server（写记档 + 允许连接）
// ============================================================
// 为什么现在就要它：第 6 步的 `/mcp` 命令与安装同意框将来调的就是**这个接口**，
// 但在那之前用户连"启用一台 server"的动作都没有（只能由代码代批准）。
//
// ⚠️ 安全边界：**没有鉴权**（本项目整体就是这个姿态）。两个缓解：只监听本机 +
// POST 要求 JSON body（别的站点跨域发 JSON 会先撞 CORS 预检，我们没开 CORS）。
// 真上多用户 / 公网之前，这一层必须加鉴权。
//
// ⚠️ 它**不是**规范要求的那次"同意"（6.9-3：要显示完整命令、标注危险、可取消）。
// 在同意框做出来之前，它只是把"必须先有人批准"这条约束**落在地上**：没有它、
// 配置写了也连不上。UI 一到，这个接口就变成同意框背后的执行者。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getMcpHost } from "@/lib/mcp/runtime";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as {
    server?: unknown;
  } | null;
  const server = typeof body?.server === "string" ? body.server.trim() : "";
  if (!server) {
    return NextResponse.json(
      { error: "要给 server（配置里那一台的别名）" },
      { status: 400 },
    );
  }

  const host = getMcpHost();
  const known = host.servers.some((item) => item.name === server);
  if (!known) {
    return NextResponse.json(
      {
        error: `配置里没有叫「${server}」的 server`,
        configured: host.servers.map((item) => item.name),
      },
      { status: 404 },
    );
  }

  host.approve(server);
  const request = host.toolsForRequest([]);
  return NextResponse.json({ ok: true, server, servers: request.servers });
}
