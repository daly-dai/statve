// ============================================================
// /api/chat 系列接口定义（对话：发消息 / 历史 / 清空 / 审批 / 停止）
// ============================================================
// 与 app/services/sessions 对应服务端 /api/sessions；这里对应 /api/chat
// 及其子路由 /api/chat/approve、/api/chat/stop。
//
// 唯一特殊：sendMessage 是 SSE 流式接口，要原始 res.body 交给
// readStream，不走 api<T>（JSON 封装）——但定义依然收口在这里。
//
// 依赖 plugins/http（通用 fetch 封装）；本层是业务接口清单。
// 注意：本目录是客户端调用层，勿与 app/api/（Next.js 约定的
// 服务端路由位置）混淆——命名差异是刻意的。
// ============================================================

import { api } from "@/plugins/http";
import type { RequestView } from "@/app/lib/request-view";
import type { RunningSummary } from "@/app/lib/running-poll";
import type {
  ChatHistoryResult,
  HistoryPageResult,
  ReadoutsResult,
  ApproveParams,
  ApproveResult,
  ApprovalMode,
  ApprovalModeInfo,
  ApprovalModeResult,
  AllowedToolsResult,
  StopRunParams,
  StopRunResult,
  ClearHistoryResult,
  SendMessageParams,
  CommandsResult,
  ExecuteCommandParams,
  ExecuteCommandResult,
  TraceViewResult,
} from "./types";

/** GET /api/chat?sessionId= —— 会话历史 + 会话级统计（挂载/切换时恢复） */
export function fetchHistory(
  sessionId: string,
  opts?: { signal?: AbortSignal },
): Promise<ChatHistoryResult> {
  return api(`/api/chat?sessionId=${encodeURIComponent(sessionId)}`, {
    signal: opts?.signal,
  });
}

/**
 * GET /api/chat/messages?sessionId=&cursor= —— 历史分页（一次一页）。
 * 不传 cursor = 尾页；传上一页的 nextCursor = 更早一页。
 * 文件被重写后服务端返回 409（ApiError.status === 409）→ 调用方回尾页。
 */
export function fetchHistoryPage(
  sessionId: string,
  opts?: { cursor?: string | null; signal?: AbortSignal },
): Promise<HistoryPageResult> {
  const query = new URLSearchParams({ sessionId });
  if (opts?.cursor) query.set("cursor", opts.cursor);
  return api(`/api/chat/messages?${query.toString()}`, {
    signal: opts?.signal,
  });
}

/**
 * GET /api/chat/readouts?sessionId= —— 统计 / 上下文占用 / 任务清单。
 * 和历史首屏分开取：冷时服务端流式扫全量，客户端先显示占位。
 */
export function fetchReadouts(
  sessionId: string,
  opts?: { signal?: AbortSignal },
): Promise<ReadoutsResult> {
  return api(`/api/chat/readouts?sessionId=${encodeURIComponent(sessionId)}`, {
    signal: opts?.signal,
  });
}

/** GET /api/chat/running —— 活跃会话摘要 + 最近结局（只读 RunHub 内存） */
export function fetchRunning(opts?: {
  signal?: AbortSignal;
}): Promise<RunningSummary> {
  return api("/api/chat/running", {
    signal: opts?.signal,
    cache: "no-store",
  });
}

/** GET /api/chat/run/stream?sessionId= —— 打开可重连的 run 流（首帧 snapshot / idle） */
export function openRunStream(
  sessionId: string,
  opts?: { signal?: AbortSignal },
): Promise<Response> {
  return fetch(
    `/api/chat/run/stream?sessionId=${encodeURIComponent(sessionId)}`,
    {
      signal: opts?.signal,
      cache: "no-store",
    },
  );
}

/** DELETE /api/chat?sessionId= —— 清空当前会话消息。
 *  2026-08-26：UI 入口（清空记录）已删——多会话下被「新建/删除」覆盖。
 *  接口保留（与服务端路由一一对应），未来斜杠命令（/clear 等）可复用。 */
export function clearHistory(sessionId: string): Promise<ClearHistoryResult> {
  return api(`/api/chat?sessionId=${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

/** POST /api/chat/approve —— 回传工具确认的用户决定 */
export function approveTool(params: ApproveParams): Promise<ApproveResult> {
  return api("/api/chat/approve", { method: "POST", body: params });
}

/** DELETE /api/chat/allowed-tools —— 撤销「本次会话允许」的一个工具（C146 chip 的 ×） */
export function revokeAllowedTool(
  sessionId: string,
  tool: string,
): Promise<AllowedToolsResult> {
  const query = new URLSearchParams({ sessionId, tool });
  return api(`/api/chat/allowed-tools?${query.toString()}`, {
    method: "DELETE",
  });
}

/** GET /api/chat/approval-mode?sessionId= —— 该会话的审批模式 */
export function getApprovalMode(sessionId: string): Promise<ApprovalModeInfo> {
  return api(
    `/api/chat/approval-mode?sessionId=${encodeURIComponent(sessionId)}`,
  );
}

/** POST /api/chat/approval-mode —— 只切换该会话的审批模式（B1-②） */
export function setApprovalMode(
  sessionId: string,
  mode: ApprovalMode,
): Promise<ApprovalModeResult> {
  return api("/api/chat/approval-mode", {
    method: "POST",
    body: { sessionId, mode },
  });
}

/** POST /api/chat/ask-user —— 回传模型提问的用户逐题回答（A4，多问题版） */
export function answerUserQuestion(params: {
  toolCallId: string;
  answers: string[];
}): Promise<{ ok: boolean }> {
  return api("/api/chat/ask-user", { method: "POST", body: params });
}

/** POST /api/chat/stop —— 停止一次 run（中止模型请求 + 杀命令进程树） */
export function stopRun(params: StopRunParams): Promise<StopRunResult> {
  return api("/api/chat/stop", { method: "POST", body: params });
}

/** POST /api/chat —— 发消息（SSE 流式）。不走 api<T>：需要 res.body 交给 readStream。
 *  opts.signal：删会话/停止时主动中止请求（B22 消费循环持有自己的 controller） */
export function sendMessage(
  params: SendMessageParams,
  opts?: { signal?: AbortSignal },
): Promise<Response> {
  return fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: opts?.signal,
  });
}

// ---- C13 斜杠命令 ----

/** GET /api/chat/commands?sessionId= —— 命令列表（前端命令面板数据源，slashCatalog 快照）。
 *  必须带 sessionId：技能清单取决于「这个会话的工作空间」（项目级 / 用户级是不同的层）。 */
export function fetchCommands(sessionId: string): Promise<CommandsResult> {
  return api(`/api/chat/commands?sessionId=${encodeURIComponent(sessionId)}`);
}

/** POST /api/chat/command —— 执行一条斜杠命令（不走模型；未知命令 400） */
export function executeCommand(
  params: ExecuteCommandParams,
): Promise<ExecuteCommandResult> {
  return api("/api/chat/command", { method: "POST", body: params });
}

/** GET /api/traces?sessionId= —— 某个会话的整份轨迹视图（run 元信息 + 折好的记录/大纲，C96） */
export function fetchTraceView(
  sessionId: string,
  opts?: { signal?: AbortSignal },
): Promise<TraceViewResult> {
  return api(`/api/traces?sessionId=${encodeURIComponent(sessionId)}`, {
    signal: opts?.signal,
  });
}

/** GET /api/chat/export —— 下载会话 JSONL（/export 门面模式的下载侧：
 *  命令 handler 只校验，真正的文件走这个独立 GET，浏览器触发下载） */
export function downloadSessionFile(sessionId: string): void {
  const url = `/api/chat/export?sessionId=${encodeURIComponent(sessionId)}`;
  // 用临时 <a> 触发下载（不离开页面）；服务端 Content-Disposition 已强制附件
  const a = document.createElement("a");
  a.href = url;
  a.download = `${sessionId}.jsonl`; // 兜底文件名（响应头优先）
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * GET /api/request?sessionId= —— 「请求」观察页的数据（C87）。
 *
 * ⚠️ `cache: "no-store"` 是硬要求：这个接口每次现装配，被 HTTP 缓存住就会
 * 显示旧提示词。服务端已经 `no-store`，客户端这一层也不能漏（详案 §4.5）。
 */
export function fetchRequestView(
  sessionId: string,
  opts?: { signal?: AbortSignal },
): Promise<RequestView> {
  return api(`/api/request?sessionId=${encodeURIComponent(sessionId)}`, {
    signal: opts?.signal,
    cache: "no-store",
  });
}
