// ============================================================
// /api/config 接口（配置弹框的唯一数据来源）
// ============================================================
// method / URL / body 在这里消化，组件只调语义化函数。
// 依赖 plugins/http（全项目唯一的 fetch 样板）；业务错误会抛 `ApiError`，
// 带服务端那句人话 —— 组件把它原样显示在行内，不自己编文案。
// ============================================================

import { api } from "@/plugins/http";
import type { ConfigData } from "./types";

/** GET /api/config —— 一次拿齐两页（MCP + 技能）。**每次打开都重取，绝不缓存** */
export function getConfig(opts?: {
  signal?: AbortSignal;
}): Promise<ConfigData> {
  return api("/api/config", { signal: opts?.signal });
}

/** PATCH /api/config/mcp —— 打开 / 关掉一台 server（写 `mcp.json` 的 `enabled`） */
export function setMcpServerEnabled(params: {
  name: string;
  enabled: boolean;
}): Promise<{ ok: true }> {
  return api("/api/config/mcp", { method: "PATCH", body: params });
}

/**
 * PATCH /api/config/skills —— 开 / 关一个技能。
 *
 * 写的是**那个技能自己的 `SKILL.md`** 里一行 `disable-model-invocation`
 * （2026-12-07 第 3 次改判，不再有 `skill-state.json`）。
 * `enabled=false` ⇒ AI 不会自己读它；`/` 菜单里仍在、手打 `/名称` 仍能用。
 */
export function setSkillEnabled(params: {
  name: string;
  enabled: boolean;
}): Promise<{ ok: true; name: string; enabled: boolean; changed: boolean }> {
  return api("/api/config/skills", { method: "PATCH", body: params });
}
