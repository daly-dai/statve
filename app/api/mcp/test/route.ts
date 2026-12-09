// ============================================================
// POST /api/mcp/test —— 配置页「测试连接」的入口（C94）
// ============================================================
// 薄路由：判断全在 `lib/mcp/runtime`（`testServer`）里 ——
//   · 开着的：就是一次真的连上（连上之后它就可用，这本来就是用户点测试想要的结果）
//   · 关着的（`enabled: false`）：走**探针**（连 → 列工具 → 立刻关，不写回 manager）
//
// ⚠️ 为什么两个入口在这里分叉、而不是各写一份连接逻辑：详案 6.2 ——
// "关"是用户的决定，模型不能绕过；但**用户自己点的测试**不该被开关挡住。
// ============================================================

import { NextResponse } from "next/server";
import { getMcpHost } from "@/lib/mcp/runtime";

export const runtime = "nodejs";

/** 请求体：`{ name: string }`（哪一台） */
type TestRequest = { name?: unknown };

export async function POST(request: Request): Promise<NextResponse> {
  let body: TestRequest;
  try {
    body = (await request.json()) as TestRequest;
  } catch {
    return NextResponse.json(
      { ok: false, error: '请求体要是 JSON：{ name: "哪一台" }' },
      { status: 400 },
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return NextResponse.json(
      { ok: false, error: "需要 name：要测哪一台（配置里的别名）。" },
      { status: 400 },
    );
  }

  // ⚠️ 兜一层：这条路由触发的是"起进程 / 握手 / 列工具"这类**外部动作**，
  // 任何意外都要变成一句能显示的话，而不是让前端只看到 HTTP 500。
  try {
    const result = await getMcpHost().testServer(name);
    return NextResponse.json({
      ok: result.ok,
      state: result.state,
      toolCount: result.tools.length,
      durationMs: result.durationMs,
      // 关着的那台走的是探针：界面据此标一句"这台当前是关闭的"
      probed: result.probed === true,
      ...(result.error ? { error: result.error } : {}),
      ...(result.lastError ? { lastError: result.lastError } : {}),
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        name,
        error: `测试「${name}」时内部出错：${messageOf(error)}`,
      },
      { status: 500 },
    );
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
