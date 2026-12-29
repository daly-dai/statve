// ============================================================
// lib/agent/tool-call —— 一次工具调用的公共执行入口（C69）
// ============================================================
// 模型直调与脚本里的嵌套调用都走 runToolCall：
//   - 先按调用方给的 tools 名单找工具（顶层 = 模型可见清单；嵌套 = 可调用集合）
//   - 再走 beforeToolCall（审批 / 拦截 / 改写参数）
//   - 最后执行工具，并把异常包成 isError
//
// 这里**不写消息、不往轨迹里发事件**——这两件事仍由调用方（顶层循环 /
// 嵌套调用处理器）负责。形状参考 pi 的 runToolCall（agent-loop.ts:814）。
// ============================================================

import { text } from "../../message";
import type { AgentEvent, ToolCallContent, ToolResult } from "../../types";
import type { ToolRegistry } from "../../tools";
import type { NestedToolCall } from "../../tools/types";
import { parseErrorOf } from "../../tool-call-arguments";

// ------------------------------------------------------------
// 审批决策：模型想调用工具时，由使用端决定「放行 / 拦截 / 改写参数」。
// 这是一个三选一的联合类型，靠 action 字段区分：
//   allow   放行（执行原参数）
//   block   拦截（不执行，生成一条 isError 的工具结果回给模型）
//   rewrite 改写（用新参数执行）
// ------------------------------------------------------------
export type ToolDecision =
  | { action: "allow"; reason?: string }
  | { action: "block"; reason: string }
  | { action: "rewrite"; args: Record<string, unknown>; reason?: string };

// beforeToolCall 是一个「钩子函数」：引擎在真正执行工具前先问一下使用端。
// 可以同步返回，也可以异步返回（所以是 Promise | 值）。
// 第二个参数是 run 级取消信号（与 pi 的 beforeToolCall 同形）：审批等待
// 需要靠它清理挂起的请求，不能只靠用户点按钮 / 5 小时超时。
export type BeforeToolCall = (
  call: ToolCallContent,
  signal?: AbortSignal,
) => Promise<ToolDecision> | ToolDecision;

/** 工具名单只需要名字：执行仍由注册表按名字找到真正要跑的那一把。 */
export type ToolCandidate = { name: string };

export type RunToolCallOptions = {
  toolCall: ToolCallContent;
  /** 这次调用允许找哪些工具。顶层传模型可见清单，嵌套传可调用工具清单。 */
  tools: readonly ToolCandidate[];
  toolRegistry: ToolRegistry;
  beforeToolCall?: BeforeToolCall;
  signal?: AbortSignal;
  /** 工具执行中逐块输出（bash 用）；嵌套调用不传。 */
  onChunk?: (text: string) => void;
  /** 只有顶层 codemode 需要；嵌套调用不再继续下传，避免无界递归。 */
  nestedToolCall?: NestedToolCall;
  /** 非 allow，或 allow 带 reason（越界人工批准留痕）时通知调用方发 tool_permission。 */
  onPermission?: (decision: ToolDecision, original: ToolCallContent) => void;
  /** 真正准备执行前通知调用方发 tool_execution_start（rewrite 后的参数在这里）。 */
  onStart?: (executable: ToolCallContent) => void;
  /** 不在 tools 名单里时给模型的原因；不给就用默认的 Tool not found。 */
  unavailableToolMessage?: (name: string) => string;
};

export type ToolCallOutcome = {
  toolCall: ToolCallContent;
  result: ToolResult;
  isError: boolean;
};

const ABORTED_MESSAGE = "Tool call aborted: the run was cancelled.";

// 回给模型时只带原文的开头：半截 JSON 可能很长，整段塞回去更费上下文。
const UNPARSED_ARGS_PREVIEW_CHARS = 200;

/**
 * 参数没解析出来时给模型看的话：说清「不是合法 JSON / 这次没执行 / 请重试」，
 * 再附上截短的原文，方便它看出自己是在哪里写断的。
 */
function unparsedArgsMessage(raw: string): string {
  const preview =
    raw.length > UNPARSED_ARGS_PREVIEW_CHARS
      ? `${raw.slice(0, UNPARSED_ARGS_PREVIEW_CHARS)}…`
      : raw;
  return (
    "Tool call not executed: the arguments are not valid JSON " +
    "(the reply may have been cut off at the length limit). " +
    "Please retry the call, and shorten the arguments if they are long. " +
    `Received: ${preview}`
  );
}

/**
 * 跑一次工具调用。工具失败、被拦截、取消、找不到工具都**不抛异常**，
 * 全部返回 isError=true 的结果——调用方据此继续生成工具结果消息或回给脚本。
 */
export async function runToolCall(
  options: RunToolCallOptions,
): Promise<ToolCallOutcome> {
  const { toolCall, signal } = options;

  // C39：参数没解析出来的调用（模型输出被截断时常见的半截 JSON），
  // 在审批和执行之前直接拦下 —— 不弹审批框、不发 onStart。
  const unparsedArgs = parseErrorOf(toolCall.arguments);
  if (unparsedArgs !== null) {
    return errorOutcome(toolCall, unparsedArgsMessage(unparsedArgs));
  }

  const rejected = rejectBeforeApproval(options);
  if (rejected) return rejected;

  const decision = await askBeforeToolCall(options);
  if ("outcome" in decision) return decision.outcome;

  // 审批等待期间按了停止：此时既不能再执行，也不该把原因误报成
  // 「用户拒绝」或「参数改写」——取消信号优先。
  if (signal?.aborted) {
    return errorOutcome(toolCall, ABORTED_MESSAGE);
  }

  if (
    decision.value.action !== "allow" ||
    decision.value.reason !== undefined
  ) {
    options.onPermission?.(decision.value, toolCall);
  }

  if (decision.value.action === "block") {
    return blockedOutcome(toolCall, decision.value.reason);
  }

  const executableToolCall =
    decision.value.action === "rewrite"
      ? { ...toolCall, arguments: decision.value.args }
      : toolCall;

  options.onStart?.(executableToolCall);
  return executeApprovedTool(options, executableToolCall);
}

function rejectBeforeApproval(
  options: RunToolCallOptions,
): ToolCallOutcome | undefined {
  const { toolCall, tools, signal } = options;
  if (signal?.aborted) return errorOutcome(toolCall, ABORTED_MESSAGE);
  if (tools.some((candidate) => candidate.name === toolCall.name)) {
    return undefined;
  }
  const message =
    options.unavailableToolMessage?.(toolCall.name) ??
    `Tool not found: ${toolCall.name}`;
  return errorOutcome(toolCall, message);
}

async function askBeforeToolCall(
  options: RunToolCallOptions,
): Promise<{ value: ToolDecision } | { outcome: ToolCallOutcome }> {
  const { toolCall, beforeToolCall, signal } = options;
  if (!beforeToolCall) return { value: { action: "allow" } };
  try {
    return { value: await beforeToolCall(toolCall, signal) };
  } catch (error) {
    return { outcome: errorOutcome(toolCall, messageOf(error)) };
  }
}

function blockedOutcome(
  toolCall: ToolCallContent,
  reason: string,
): ToolCallOutcome {
  return {
    toolCall,
    result: {
      content: [text(`Tool call blocked: ${reason}`)],
      details: { blocked: true, reason },
    },
    isError: true,
  };
}

async function executeApprovedTool(
  options: RunToolCallOptions,
  executableToolCall: ToolCallContent,
): Promise<ToolCallOutcome> {
  try {
    const result = await options.toolRegistry.execute(
      executableToolCall.name,
      executableToolCall.arguments,
      {
        signal: options.signal,
        // C117：只透传 id，给扩展的 tool_result 钩子留一个对得上的键
        toolCallId: executableToolCall.id,
        ...(options.onChunk ? { onChunk: options.onChunk } : {}),
        ...(options.nestedToolCall
          ? { nestedToolCall: options.nestedToolCall }
          : {}),
      },
    );
    return { toolCall: executableToolCall, result, isError: false };
  } catch (error) {
    return errorOutcome(executableToolCall, messageOf(error));
  }
}

/**
 * 为一次「顶层工具调用」创建脚本用的嵌套调用入口。
 *
 * 每次脚本里的 `tools.<名字>(args)`：
 *   1. 生成子 id `${父 id}#序号`；
 *   2. 先发带 parentToolCallId 的 tool_execution_start；
 *   3. 走同一个 runToolCall（同样审批、同样错误包装），但工具名单换成
 *      **注册表里所有已注册工具**（隐藏的也能调）；
 *   4. 不论成败都发 tool_execution_end，结果回脚本、不进消息历史。
 *
 * 顶层 block 仍然只发 tool_permission、不发 start/end（保持既有行为）；
 * 嵌套调用才是一进这条处理器就有 start / 结束有 end。
 */
export function createNestedToolCallRunner(options: {
  parentToolCallId: string;
  toolRegistry: ToolRegistry;
  getTools: () => readonly ToolCandidate[];
  beforeToolCall?: BeforeToolCall;
  signal?: AbortSignal;
  emit: (event: AgentEvent) => void;
}): NestedToolCall {
  let nextIndex = 1;

  return async (input) => {
    const toolCall: ToolCallContent = {
      type: "toolCall",
      id: `${options.parentToolCallId}#${nextIndex++}`,
      name: input.name,
      arguments: input.args,
    };

    options.emit({
      type: "tool_execution_start",
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      args: toolCall.arguments,
      parentToolCallId: options.parentToolCallId,
    });

    const outcome = await runToolCall({
      toolCall,
      tools: options.getTools(),
      toolRegistry: options.toolRegistry,
      beforeToolCall: options.beforeToolCall,
      signal: input.signal ?? options.signal,
      onPermission: (decision, original) => {
        options.emit({
          type: "tool_permission",
          toolCallId: original.id,
          toolName: original.name,
          parentToolCallId: options.parentToolCallId,
          action: decision.action,
          ...(decision.reason !== undefined ? { reason: decision.reason } : {}),
          originalArgs: original.arguments,
          args:
            decision.action === "rewrite" ? decision.args : original.arguments,
        });
      },
    });

    options.emit({
      type: "tool_execution_end",
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      result: outcome.result,
      isError: outcome.isError,
      parentToolCallId: options.parentToolCallId,
    });

    return { result: outcome.result, isError: outcome.isError };
  };
}

function errorOutcome(
  toolCall: ToolCallContent,
  message: string,
): ToolCallOutcome {
  return {
    toolCall,
    result: { content: [text(message)] },
    isError: true,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
