// ============================================================
// /api/config/extensions —— 配置弹框「扩展」页（C137）
// ============================================================
// GET    只列文件 + enabled（不加载任何扩展；切到 tab 才调用）
// PATCH  改 `extensions.json` 的 disabled 名单
// DELETE 卸载入口文件（同目录辅助文件不动）
// 写成功之后才释放全部会话的扩展宿主；正在跑的那一轮拿旧宿主跑完。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  disposeAllExtensionHosts,
  ExtensionAdminError,
  listExtensionsConfig,
  removeExtension,
  setExtensionEnabled,
} from "@/lib/extensions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await listExtensionsConfig());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体要是 JSON" }, { status: 400 });
  }

  const { file, enabled } = (body ?? {}) as {
    file?: unknown;
    enabled?: unknown;
  };
  if (typeof file !== "string" || file === "") {
    return NextResponse.json(
      { error: "缺 file（扩展文件名）" },
      { status: 400 },
    );
  }
  if (typeof enabled !== "boolean") {
    return NextResponse.json(
      { error: "enabled 要是 true / false" },
      { status: 400 },
    );
  }

  try {
    const result = await setExtensionEnabled({ file, enabled });
    if (result.changed) disposeAllExtensionHosts();
    return NextResponse.json({ ok: true, changed: result.changed });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: NextRequest) {
  const file = req.nextUrl.searchParams.get("file") ?? "";
  if (file === "") {
    return NextResponse.json(
      { error: "缺 file（扩展文件名）" },
      { status: 400 },
    );
  }

  try {
    await removeExtension({ file });
    disposeAllExtensionHosts();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

function errorResponse(error: unknown): NextResponse {
  const status = error instanceof ExtensionAdminError ? error.status : 500;
  return NextResponse.json(
    { error: error instanceof Error ? error.message : String(error) },
    { status },
  );
}
