// ============================================================
// 扩展的作者契约（C117）
// ============================================================
// 扩展文件由 jiti 直接执行，不经过项目 tsc；这些类型是文档契约，
// 运行时校验在 host 里（别把类型当成已经校验过）。
// ============================================================

import type { AgentEvent, AgentMessage, ToolResult } from "../types";
import type { ToolAnnotations } from "../tools/types";

export type ExtensionContext = {
  sessionId: string;
  cwd: string;
  signal?: AbortSignal;
};

export type ExtensionTool = {
  name: string;
  description: string;
  /** JSON Schema：只给模型看，运行时不做校验（与内置工具一致） */
  parameters: Record<string, unknown>;
  annotations?: ToolAnnotations;
  guidelines?: string[];
  execute(
    args: Record<string, unknown>,
    ctx: ExtensionContext,
  ): string | ToolResult | Promise<string | ToolResult>;
};

export type ToolCallEvent = {
  toolCallId: string;
  toolName: string;
  /** 只读快照：直接改它不生效，要改用返回值里的 rewrite */
  args: Record<string, unknown>;
} & ExtensionContext;

export type ToolCallResult =
  | void
  | { action: "block"; reason: string }
  | { action: "rewrite"; args: Record<string, unknown>; reason?: string };

export type ToolCallHandler = (
  event: ToolCallEvent,
) => ToolCallResult | Promise<ToolCallResult>;

export type ToolResultEvent = {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  result: ToolResult;
} & ExtensionContext;

export type ToolResultPatch = {
  content?: ToolResult["content"];
  details?: unknown;
};

export type ToolResultHandler = (
  event: ToolResultEvent,
) => ToolResultPatch | void | Promise<ToolResultPatch | void>;

export type ExtensionCommandResult =
  { kind: "success"; text?: string } | { kind: "error"; text: string };

export type ExtensionCommand = {
  name: string;
  description: string;
  aliases?: string[];
  supportsInlineArgs?: boolean;
  inputHint?: string;
  handler(
    ctx: { rawInput: string } & ExtensionContext,
  ): ExtensionCommandResult | Promise<ExtensionCommandResult>;
};

export type BeforeAgentStartEvent = {
  systemPrompt: string;
  messages: AgentMessage[];
  userText: string;
  sessionId: string;
  cwd: string;
};

export type BeforeAgentStartResult = void | { systemPromptAppend?: string };

export type BeforeAgentStartHandler = (
  event: BeforeAgentStartEvent,
) => BeforeAgentStartResult | Promise<BeforeAgentStartResult>;

export type ObservationEventName =
  | "agent_start"
  | "agent_end"
  | "turn_start"
  | "turn_end"
  | "message_start"
  | "message_end"
  | "tool_execution_start"
  | "tool_execution_end"
  | "tool_permission"
  | "compaction";

/** 现有 AgentEvent 里同名的那条对象，再加会话身份 */
export type ObservationEvent = Extract<
  AgentEvent,
  { type: ObservationEventName }
> & { sessionId: string; cwd: string };

/** 按事件名收窄后的观察 payload：on("tool_execution_end", e => e.toolName) 才不用断言 */
export type ObservationEventOf<E extends ObservationEventName> = Extract<
  AgentEvent,
  { type: E }
> & { sessionId: string; cwd: string };

export type ExtensionApi = {
  readonly name: string;
  registerTool(tool: ExtensionTool): void;
  registerCommand(command: ExtensionCommand): void;
  on(event: "tool_call", handler: ToolCallHandler): void;
  on(event: "tool_result", handler: ToolResultHandler): void;
  on(event: "before_agent_start", handler: BeforeAgentStartHandler): void;
  on<E extends ObservationEventName>(
    event: E,
    handler: (event: ObservationEventOf<E>) => void | Promise<void>,
  ): void;
};

export type ExtensionFactory = (api: ExtensionApi) => void | Promise<void>;

// ------------------------------------------------------------
// 宿主内部与诊断接口的数据形状
// ------------------------------------------------------------

export type ExtensionDiagnostic = {
  extension: string;
  message: string;
};

/** 配置页列表里的一项：只有文件与开关，没有加载状态 / 工具 / 命令 */
export type ExtensionConfigItem = {
  id: string;
  file: string;
  enabled: boolean;
};

export type ExtensionsConfigData = {
  root: string;
  items: ExtensionConfigItem[];
};

/** 详情里手动「检查」一次的结果（只测选中的那一个文件） */
export type ExtensionCheckResult = {
  file: string;
  status: "active" | "failed";
  error?: string;
  tools: string[];
  commands: string[];
  toolCallHandlers: number;
  diagnostics: ExtensionDiagnostic[];
};

export type ExtensionStatus = {
  id: string;
  file: string;
  status: "active" | "failed";
  error: string | null;
  tools: string[];
  commands: string[];
  toolCallHandlers: number;
  errors: number;
  lastError: string | null;
};

export type ExtensionSnapshot = {
  root: string;
  extensions: ExtensionStatus[];
  diagnostics: ExtensionDiagnostic[];
};

export type ExtensionReport = ExtensionSnapshot & { sessionId: string };

/** 宿主链式处理完 tool_call 之后交给装配层的结果（原因已带扩展名前缀） */
export type ToolCallHookOutcome =
  | {
      action: "continue";
      args: Record<string, unknown>;
      rewritten: boolean;
      reason?: string;
    }
  | { action: "block"; reason: string };

export type BeforeAgentStartContribution = {
  extensionId: string;
  file: string;
  text: string;
};

export type BeforeAgentStartOutcome = {
  systemPrompt: string;
  contributions: BeforeAgentStartContribution[];
};
