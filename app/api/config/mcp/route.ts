// ============================================================
// PATCH /api/config/mcp —— 打开 / 关掉一台 server（写 `mcp.json` 的 `enabled`）
// ============================================================
// 落点是**配置文件本身**，不是另开一份状态（2026-12-04 用户拍板，一手依据见
// `doc/plan/c77-c80-config-dialog.md` 的 ②）：pi-web 就是 `mcp.json` 每条带
// 一个 `enabled`（`lib/mcp-config-read.ts:425`），别家客户端也认这个键。
//
// ⚠️ 写完**不用**在这里刷任何缓存：`getMcpHost()` 每请求算一次配置内容指纹，
// 文件变了就按新配置重建宿主（`lib/mcp/runtime/index.ts:293-330`）—— 关掉的
// 那台下一次请求就不再连、不再进工具、不再进提示词。所以这个路由只做两件事：
// 校验入参 → 交给写手 → 把写手的结果**原样**转成人话。
//
// ⚠️ 写手拒绝时（文件坏 / 别名没了 / 写盘失败）**照样返回 4xx + 原因**，
// 绝不静默成功：界面上那个开关会弹回去，配一句话说明为什么。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { setServerEnabled } from "@/lib/mcp/config-write";
import { defaultMcpConfigPath } from "@/lib/mcp/runtime";

export const runtime = "nodejs";

export async function PATCH(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体要是 JSON" }, { status: 400 });
  }

  const { name, enabled } = (body ?? {}) as {
    name?: unknown;
    enabled?: unknown;
  };
  if (typeof name !== "string" || name === "") {
    return NextResponse.json(
      { error: "缺 name（server 别名）" },
      { status: 400 },
    );
  }
  if (typeof enabled !== "boolean") {
    return NextResponse.json(
      { error: "enabled 要是 true / false" },
      { status: 400 },
    );
  }

  const configPath = defaultMcpConfigPath();
  const result = setServerEnabled({ configPath, name, enabled });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, reason: result.reason, configPath },
      // 写盘失败是 500；文件本身读不懂是 409（"现在不能改"，不是我们坏了）
      { status: result.reason === "write-failed" ? 500 : 409 },
    );
  }

  return NextResponse.json({ ok: true, name, enabled, configPath });
}
