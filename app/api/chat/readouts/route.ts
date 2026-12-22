// ============================================================
// GET /api/chat/readouts —— 独立轻读数（C115 · N4）
// ============================================================
// 统计 / 上下文占用 / 任务清单要扫全量，不能挡历史首屏。
// 这里流式扫描并让出事件循环；同文件版本命中缓存就直接返回。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  config,
  isValidSessionId,
  readSessionReadouts,
  sessionManager,
} from "@/lib";
import { readModelsConfig } from "@/lib/models/config";
import { infoForRef } from "@/lib/models/runtime";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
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

  const readout = await readSessionReadouts(location.logPath);
  const contextWindow = contextWindowForReadout(readout);
  return NextResponse.json({
    sessionId,
    stats: readout.stats,
    todos: readout.todos,
    contextPressure: {
      pressureTokens: readout.pressureTokens,
      contextWindow,
    },
    version: readout.version,
  });
}

/** 轻读数也要按会话当前模型算窗口；配置坏了不挡读数，回落到旧默认并让页面别处报错。 */
function contextWindowForReadout(readout: {
  model?: { provider: string; model: string };
}): number {
  if (config.modelSecrets.mockMode) return config.provider.contextWindow;
  try {
    const data = readModelsConfig();
    if (!data) return config.provider.contextWindow;
    const ref = readout.model ?? data.defaultModel;
    const info = ref ? infoForRef(data, ref) : undefined;
    return info?.contextWindow ?? config.provider.contextWindow;
  } catch {
    return config.provider.contextWindow;
  }
}
