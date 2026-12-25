// ============================================================
// 会话级「本次会话允许」工具名单的落盘（C146）
// ============================================================
// 名单存在会话 settings 的 allowedTools 字段里。两个调用方：
//   - approve 路由：用户点 A（本次会话允许）时追加；成功才 resolve approved-for-session
//   - DELETE /api/chat/allowed-tools：点输入台 chip 的 × 时删除
//
// 每次都用**新建的** store 读磁盘最新 settings：正在跑的 run 持有的 store 是它开始
// 时的快照；拿它 updateSettings 会写出一份旧快照，把 C147 刚改的 approval 冲回去。
// ============================================================

import {
  addAllowedTool,
  parseAllowedTools,
  removeAllowedTool,
} from "@/lib/approval-mode";
import { resolveSessionModel } from "@/lib/models/runtime";
import { createSessionStore } from "../../_pipeline/context";

export type ChangeAllowedToolResult =
  | { ok: true; allowedTools: string[] }
  | { ok: false; notFound: boolean; error: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 给会话名单加 / 删一个工具名。加：只应来自已挂起的普通确认卡（approve 路由）；
 * 删：来自输入台 chip。写盘失败时返回 ok:false，调用方决定怎么降级。
 */
export async function setAllowedToolForSession(params: {
  sessionId: string;
  tool: string;
  allow: boolean;
}): Promise<ChangeAllowedToolResult> {
  let store;
  try {
    store = await createSessionStore(params.sessionId);
  } catch (error) {
    return {
      ok: false,
      notFound: true,
      error: messageOf(error),
    };
  }

  try {
    const current = parseAllowedTools(store.getLatestSettings()?.allowedTools);
    const next = params.allow
      ? addAllowedTool(current, params.tool)
      : removeAllowedTool(current, params.tool);
    // 名单没变（重复点 / 撤销一个不在名单里的）就不必追加一条 settings 快照。
    if (next.length === current.length) {
      return { ok: true, allowedTools: current };
    }

    // settings 快照必须带 model（store 的约束）；拿当前会话解析出的模型钉住它。
    const resolved = await resolveSessionModel({ store });
    if (!resolved.ok) {
      return { ok: false, notFound: false, error: resolved.error };
    }
    await store.updateSettings({
      model: resolved.ref,
      allowedTools: next,
    });
    return { ok: true, allowedTools: next };
  } catch (error) {
    return { ok: false, notFound: false, error: messageOf(error) };
  }
}
