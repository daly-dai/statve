// ============================================================
// app/lib/mcp-events —— 把事件流水翻成"能直接渲染"的视图数据（纯函数）
// ============================================================
// 为什么是纯函数而不是组件里的 inline 逻辑（`AGENTS.md` 11.9）：不含 React 状态 / 副作用，
// 放这里能在 node 环境直接测（不用 jsdom），组件只负责画。
//
// 事件形状由 `lib/mcp/manager` 的四处 emit 决定，**四个 kind 是封闭集合**：
//   connected / failed / disconnected / tools-changed
// 但落盘文件可能被手改 / 被未来版本写进新 kind ⇒ 未知 kind **不丢行**，原样显示。
// ============================================================

/** 落盘事件（与 `lib/mcp/event-log` 的 `StoredMcpEvent` 同形，这里不 import 免得 app↔lib 绕圈） */
export type McpEventRecord = {
  ts: number;
  kind: string;
  server: string;
  detail?: string;
};

/** 渲染用的色调：对应四支笔里的 signal / error / faint */
export type McpEventTone =
  "connected" | "changed" | "disconnected" | "failed" | "unknown";

export type McpEventView = {
  key: string;
  /** `HH:MM:SS`（本地时间；界面上只用到"秒级就够定位"） */
  time: string;
  label: string;
  tone: McpEventTone;
  server: string;
  detail?: string;
};

const KINDS: Record<string, { label: string; tone: McpEventTone }> = {
  connected: { label: "已连上", tone: "connected" },
  "tools-changed": { label: "工具变了", tone: "changed" },
  disconnected: { label: "掉线", tone: "disconnected" },
  failed: { label: "失败", tone: "failed" },
};

/** 时间：`HH:MM:SS`。为什么不带日期：这份流水是"最近的"，日期在标题那句里由条数兜住 */
export function formatEventTime(ts: number): string {
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * 记录 → 视图。**保持原顺序**（文件里就是时间序，倒序由调用方决定要不要做）。
 * 未知 kind 原样显示，不要因为"没见过"就把这条吃掉 —— 那正是排障时最该看见的那条。
 */
export function toEventViews(
  records: readonly McpEventRecord[],
): McpEventView[] {
  return records.map((record, index) => {
    const known = KINDS[record.kind];
    return {
      key: `${record.ts}-${index}`,
      time: formatEventTime(record.ts),
      label: known?.label ?? record.kind,
      tone: known?.tone ?? "unknown",
      server: record.server,
      ...(record.detail ? { detail: record.detail } : {}),
    };
  });
}

/** 最新的在前（界面用这个序：账页是"最近发生了什么"） */
export function newestFirst(views: readonly McpEventView[]): McpEventView[] {
  return [...views].reverse();
}
