// ============================================================
// approval-mode/index.ts —— 权限模式的纯解析（C116：不再有全局内存态）
// ============================================================
// 模式本身是会话设置：和模型、思考档位一起住在会话主日志的 settings 快照里
// （`lib/session/store` 的 updateSettings / getLatestSettings）。
// 这里只留纯函数：解析存档值 + 默认值 + 从 settings 求当前模式。
//
// 历史：2026-08-26 ~ 2026-12-23 之间它存在 globalThis.__approvalModes 的
// Map<sessionId, mode> 里（按会话隔离、但不落盘）。C116 把它搬进 settings，
// 并明确删除这个 Map —— 唯一来源就是会话文件。
// ============================================================

import { config } from "../config";
import type { SessionSettings } from "../types";

export type ApprovalMode = "suggest" | "bypass" | "never" | "full";

const MODES: readonly ApprovalMode[] = ["suggest", "bypass", "never", "full"];

/** 存档 / API 里出现的值只认这四个；不合法 → undefined（调用方回退默认）。 */
export function parseStoredApprovalMode(
  value: unknown,
): ApprovalMode | undefined {
  return typeof value === "string" &&
    (MODES as readonly string[]).includes(value)
    ? (value as ApprovalMode)
    : undefined;
}

/**
 * 新会话的默认审批模式：来自 config.approval.mode（APPROVAL_MODE 可覆盖）。
 * 只接受旧三档 —— 完全权限（full）只能由用户在界面上显式确认后按会话设置，
 * 不允许用环境变量把所有新会话默认设成「完全权限」。
 */
export function defaultApprovalMode(): ApprovalMode {
  const value = config.approval.mode;
  return value === "bypass" || value === "never" ? value : "suggest";
}

/** 某个会话的 settings 快照 → 当前审批模式；没有存档值就回退默认。 */
export function resolveApprovalMode(
  settings: SessionSettings | undefined,
): ApprovalMode {
  return parseStoredApprovalMode(settings?.approval) ?? defaultApprovalMode();
}

/** 一个工具名只在名单里出现一次；空白 / 非字符串丢掉（存档 / API 都可能是脏的） */
function cleanToolName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return name.length > 0 ? name : undefined;
}

/** 会话 settings 里存的「本次会话已允许」工具名单：只留非空字符串、去重、保持顺序。 */
export function parseAllowedTools(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const name = cleanToolName(item);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
  }
  return result;
}

/** 加一个工具名（幂等）；已有或非法时不改名单。 */
export function addAllowedTool(
  current: readonly string[],
  tool: string,
): string[] {
  const list = parseAllowedTools(current);
  const name = cleanToolName(tool);
  if (!name || list.includes(name)) return list;
  return [...list, name];
}

/** 删一个工具名；不改原数组。 */
export function removeAllowedTool(
  current: readonly string[],
  tool: string,
): string[] {
  const name = cleanToolName(tool);
  const list = parseAllowedTools(current);
  return name ? list.filter((item) => item !== name) : list;
}
