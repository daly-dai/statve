// ============================================================
// /api/chat 系列接口的参数与返回类型
// 服务端 route 见 app/api/chat/route.ts（POST 发消息 / GET 历史 /
// DELETE 清空）、app/api/chat/approve/route.ts、app/api/chat/stop/route.ts
// ============================================================

import type { AgentMessage, SessionStats, TodoItem } from "@/lib/types";
// type-only：context-occupancy 类型面无依赖，前端 bundle 安全
import type { ContextPressure } from "@/app/lib/context-occupancy";

/** GET /api/chat?sessionId= → 会话历史（全部消息，按对话顺序）+ 会话级统计 + 任务清单 */
export type ChatHistoryResult = {
  sessionId: string;
  messages: AgentMessage[];
  stats: SessionStats;
  /** 任务清单（Phase 5）：取最新一条 todo 条目；没有则为空数组 */
  todos: TodoItem[];
  /** 当前上下文占用（C13 ContextMeter 数据源） */
  contextPressure: ContextPressure;
};

/**
 * GET /api/chat/messages → 一页历史（buildContext 的显示投影尾部）。
 * nextCursor 原样带回就是更早一页；null = 到开头。
 */
export type HistoryPageResult = {
  sessionId: string;
  messages: AgentMessage[];
  nextCursor: string | null;
  /** 文件版本（大小 + 修改时间）：历史缓存校验用 */
  version: string;
};

/** GET /api/chat/readouts → 独立轻读数（统计 / 占用 / 任务清单） */
export type ReadoutsResult = {
  sessionId: string;
  stats: SessionStats;
  todos: TodoItem[];
  contextPressure: ContextPressure;
  version: string;
};

/**
 * POST /api/chat/approve 参数：回传用户对挂起确认的决定。
 * C146：`allowForSession` 只在 A（本次会话允许）时为 true；服务端再核这张卡
 * 是否允许会话级（danger 卡为 false）并写会话 settings。不再有 session/persist。
 */
export type ApproveParams = {
  toolCallId: string;
  allow: boolean;
  allowForSession?: boolean;
};

/** POST /api/chat/approve → 成功返回 */
export type ApproveResult = {
  ok: true;
  allow: boolean;
  allowedForSession?: boolean;
  allowedTools?: string[];
  error?: string;
};

/**
 * 审批模式（B1-②；界面叫「权限模式」）：suggest 建议 / bypass YOLO /
 * never 禁止 / full 完全权限（C120：连越界和 secret 都不拦）。
 */
export type ApprovalMode = "suggest" | "bypass" | "never" | "full";

/** GET /api/chat/approval-mode?sessionId= → 该会话的审批模式 + 本次会话允许名单 */
export type ApprovalModeInfo = { mode: ApprovalMode; allowedTools: string[] };

/** DELETE /api/chat/allowed-tools?sessionId=&tool= → 撤销后的名单 */
export type AllowedToolsResult = { allowedTools: string[] };

/** POST /api/chat/approval-mode → 切换成功 */
export type ApprovalModeResult = {
  ok: true;
  mode: ApprovalMode;
  allowedTools: string[];
};

/** POST /api/chat/stop 参数 */
export type StopRunParams = { runId: string };

/** POST /api/chat/stop → 成功返回 */
export type StopRunResult = { ok: true; runId: string };

/** DELETE /api/chat?sessionId= → 成功返回 */
export type ClearHistoryResult = { ok: true; sessionId: string };

/** POST /api/chat 参数（SSE 流式接口，返回形状特殊，见 index.ts） */
export type SendMessageParams = { text: string; sessionId: string };

// ---- C13 斜杠命令（POST /api/chat/command + GET /api/chat/commands）----
// type-only import：lib/commands 的类型面无 node 依赖，前端 bundle 安全。
import type { CommandDescriptor, CommandResult } from "@/lib/commands";
import type { SkillDiagnostic } from "@/lib/skill";

/**
 * GET /api/chat/commands → 命令清单（slashCatalog 快照数据源）。
 *
 * C8 T5：清单里混着**技能**（`source:"skill"`）；`diagnostics` 是技能侧的诊断
 * （SKILL.md 写坏了 / 与内置命令重名被顶掉）—— 面板要把它显示出来，
 * 否则"坏技能不阻塞"就变成了"坏技能没人知道"。
 */
export type CommandsResult = {
  commands: CommandDescriptor[];
  diagnostics: SkillDiagnostic[];
};

/** POST /api/chat/command 参数：完整命令行 */
export type ExecuteCommandParams = { line: string; sessionId: string };

/** POST /api/chat/command → 命令执行结果（不走模型） */
export type ExecuteCommandResult = { result: CommandResult };

export type { CommandDescriptor, CommandResult };

// ---- A3 轨迹（GET /api/traces）----
// type-only import：`import type` 编译期整体擦除，所以哪怕 lib/trace 依赖 node:fs
// 也不会被拖进客户端 bundle。**别改成值导入**——那会把 node:fs 带进浏览器。
import type { TraceMeta } from "@/lib/trace";
import type { TraceFold } from "@/app/lib/trace-steps";

/**
 * GET /api/traces?sessionId= → 该会话的整份轨迹视图（C96）。
 * runs 按时间升序、下标即 runIndex；fold 是服务端折好的记录 + 大纲。
 */
export type TraceViewResult = {
  sessionId: string;
  runs: TraceMeta[];
  fold: TraceFold;
};
