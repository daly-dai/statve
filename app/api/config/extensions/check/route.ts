// ============================================================
// POST /api/config/extensions/check —— 详情里的手动「检查」
// ============================================================
// 只加载选中的那一个扩展：执行它的工厂，但不调用任何 handler、
// 不写盘、不释放宿主、不进入 runtime 的会话宿主单飞表。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { checkExtension, ExtensionAdminError } from "@/lib/extensions";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体要是 JSON" }, { status: 400 });
  }

  const { file } = (body ?? {}) as { file?: unknown };
  if (typeof file !== "string" || file === "") {
    return NextResponse.json(
      { error: "缺 file（扩展文件名）" },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(await checkExtension({ file }));
  } catch (error) {
    const status = error instanceof ExtensionAdminError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status },
    );
  }
}
