import type {
  AgentEvent,
  AgentMessage,
  ToolCallContent,
  ToolDefinition,
  ToolResultMessage,
} from "../types";
import type { TeachingModel } from "../model";
import type { ToolRegistry } from "../tools";
import { createAssistantMessage, text } from "../message";
import {
  createNestedToolCallRunner,
  runToolCall,
  type BeforeToolCall,
  type ToolCallOutcome,
} from "./tool-call";

// 审批类型从公共执行模块再导出：调用方继续从 `@/lib/agent` 拿，
// 执行本身则归 `./tool-call`（模型直调与脚本嵌套共用）。
export type { ToolDecision, BeforeToolCall } from "./tool-call";

// 运行 Agent 循环的选项。model / toolRegistry 都是「接口依赖」，
// 引擎不关心它们的具体实现，这叫依赖倒置：换模型、换工具都不用改引擎。
type RunAgentLoopOptions = {
  systemPrompt: string;
  messages: AgentMessage[];
  tools: ToolDefinition[];
  model: TeachingModel;
  toolRegistry: ToolRegistry;
  beforeToolCall?: BeforeToolCall;
  // 事件回调：每产生一个事件就立刻调用一次（推送式通道）
  onEvent?: (event: AgentEvent) => void;
  // run 级取消：中止模型请求 + 传给工具（bash 用它杀命令）
  signal?: AbortSignal;
  // 工具执行中逐块输出（bash 的 stdout/stderr 流）。引擎不理解它，
  // 只原样透传给工具的 execute options.onChunk——这是"旁路"，不进事件流。
  onToolOutput?: (toolCallId: string, text: string) => void;
  // 注意：引擎不再有 onTodoWrite / onAskUser（业务字段）。
  // 业务 hooks 走「工厂参数 + 闭包烙」——route.ts 组装工具时直接烙进
  // todo/ask-user 的 execute 身体，引擎从头到尾不接触业务（贴 pi）。
};

function emitMessageLifecycle(
  message: AgentMessage,
  emit: (event: AgentEvent) => void,
): void {
  emit({ type: "message_start", message });

  // 只有 assistant 消息才拆成 text 块逐个发 update（模拟 token 流式）
  if (message.role === "assistant") {
    for (const block of message.content) {
      if (block.type === "text") {
        emit({ type: "message_update", message, delta: block.text });
      }
    }
  }

  emit({ type: "message_end", message });
}

function toolResultMessage(outcome: ToolCallOutcome): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId: outcome.toolCall.id,
    toolName: outcome.toolCall.name,
    content: outcome.result.content,
    details: outcome.result.details,
    isError: outcome.isError,
    timestamp: Date.now(),
  };
}

// ============================================================
// runAgentLoop —— 引擎主体
// 入参：options；出参：{ newMessages, events }
// ============================================================
export async function runAgentLoop(options: RunAgentLoopOptions): Promise<{
  newMessages: AgentMessage[];
  events: AgentEvent[];
}> {
  // --- 1. 初始化 ---

  // events 数组：事件的内置存储（拉取式通道）
  const events: AgentEvent[] = [];

  // emit 辅助函数：每个事件同时做两件事——
  //   ① push 进 events 数组（供最终 return）
  //   ② 立刻调用 onEvent（供流式消费者）
  const emit = (event: AgentEvent): void => {
    events.push(event);
    options.onEvent?.(event);
  };

  // 复制一份消息列表，避免 push 时改到调用方传入的原数组（副作用隔离）
  const context = [...options.messages];
  // 本轮新增的消息（最终 return 给调用方）
  const newMessages: AgentMessage[] = [];

  emit({ type: "agent_start" });

  // --- 2. 主循环：没有轮次上限（对齐 pi 的 `while (true)`）---
  // 出口只有两个：模型报错/被中止、模型不再要求工具（给出最终答案）。
  // 用户点「停止」会让 signal 中止 → 模型返回 aborted → 走第一个出口。
  let turn = 1;
  while (true) {
    emit({ type: "turn_start", turn });

    // 2a. 让模型"想"一次：给定系统提示词 + 当前上下文 + 工具列表
    //
    // 流式三连（真正逐 token）：
    //   message_start  先发一个空占位消息（前端据此建气泡）
    //   message_update 模型每吐一段文本就发一条 delta（前端累加）
    //   message_end    用完整最终消息收尾（含工具调用块）
    // 非流式模型（MockModel）不调 onDelta，最终消息仍由 message_end 送达，
    // 所以这条路径对两者都成立。
    const streamingMessage = createAssistantMessage([text("")]);

    emit({ type: "message_start", message: streamingMessage });

    const assistant = await options.model.complete({
      systemPrompt: options.systemPrompt,
      messages: context,
      tools: options.tools,
      signal: options.signal, // run 级取消：中止正在进行的模型请求
      onDelta: (delta) => {
        emit({ type: "message_update", message: streamingMessage, delta });
      },
      // 思考走独立通道（C58 P3）：与正文同一个"流式中"语义，但落在另一种事件上。
      // 为什么不并进 message_update：见 lib/types.ts 里 `reasoning_update` 的注释
      // （现有消费者全都在消费 message_update.delta，加字段等于让每一处都去判）。
      onReasoningDelta: (delta, contentIndex) => {
        emit({
          type: "reasoning_update",
          message: streamingMessage,
          contentIndex,
          delta,
        });
      },
    });

    // 2b. 模型的回复同时进入「上下文」和「本轮新增记录」
    context.push(assistant);
    newMessages.push(assistant);

    emit({ type: "message_end", message: assistant });

    // 2c. 模型层异常 / 被中止 → 受控收尾
    //    这里 return 不是"报错"，而是"安全停下并交出到目前为止的完整档案"：
    //    调用方需要 newMessages（已产生的半截对话）和 events（过程）来渲染，
    //    而不是 throw 一个异常导致前端只能白屏。
    if (
      assistant.stopReason === "error" ||
      assistant.stopReason === "aborted"
    ) {
      emit({ type: "turn_end", turn, message: assistant, toolResults: [] });
      emit({ type: "agent_end", messages: newMessages });
      return { newMessages, events };
    }

    // 2d. 提取工具调用块。
    //    `(block): block is ToolCallContent` 是「类型守卫 / 类型谓词」：
    //    告诉 TS "只要返回 true，这个 block 就一定是 ToolCallContent"，
    //    于是 filter 之后数组被窄化成 ToolCallContent[]，后面才能安全访问 .name/.id。
    const toolCalls = assistant.content.filter(
      (block): block is ToolCallContent => block.type === "toolCall",
    );

    // 没有工具调用 → 说明模型已经给出最终答案，正常结束
    if (toolCalls.length === 0) {
      emit({ type: "turn_end", turn, message: assistant, toolResults: [] });
      emit({ type: "agent_end", messages: newMessages });
      return { newMessages, events };
    }

    // 2e. 逐个执行工具
    const toolResults: ToolResultMessage[] = [];

    for (const toolCall of toolCalls) {
      // 每把顶层工具各有一个嵌套调用处理器：父 id 与 #序号 是这次调用的局部状态。
      // 只有 codemode 会用 options.nestedToolCall；其他工具收到也忽略。
      const nestedToolCall = createNestedToolCallRunner({
        parentToolCallId: toolCall.id,
        toolRegistry: options.toolRegistry,
        getTools: () => options.toolRegistry.allTools(),
        beforeToolCall: options.beforeToolCall,
        signal: options.signal,
        emit,
      });
      let started = false;

      const outcome = await runToolCall({
        toolCall,
        // 模型只能调这次真正给它的工具清单里的工具（隐藏工具硬闸门）。
        // 注意传活数组引用：tool_search 在本轮激活的工具下一轮就生效。
        tools: options.tools,
        toolRegistry: options.toolRegistry,
        beforeToolCall: options.beforeToolCall,
        signal: options.signal,
        nestedToolCall,
        onChunk: (chunk) => options.onToolOutput?.(toolCall.id, chunk),
        onPermission: (decision, original) => {
          emit({
            type: "tool_permission",
            toolCallId: original.id,
            toolName: original.name,
            action: decision.action,
            reason: decision.reason,
            originalArgs: original.arguments,
            args:
              decision.action === "rewrite"
                ? decision.args
                : original.arguments,
          });
        },
        onStart: (executableToolCall) => {
          started = true;
          emit({
            type: "tool_execution_start",
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            args: executableToolCall.arguments,
          });
        },
        unavailableToolMessage: (name) =>
          unavailableTopLevelToolMessage(options.toolRegistry, name),
      });
      const toolResult = toolResultMessage(outcome);

      // 关键：工具结果必须 push 进 context，模型下一轮才能"看到"它，
      // 这就是 ReAct 的短期记忆机制。
      toolResults.push(toolResult);
      context.push(toolResult);
      newMessages.push(toolResult);

      // 先发"工具执行结束"，再发这条 toolResult 的消息生命周期事件。
      // block / 隐藏工具 / 取消都没有 started：保持既有语义，不发 start/end。
      if (started) {
        emit({
          type: "tool_execution_end",
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          result: {
            content: toolResult.content,
            details: toolResult.details,
          },
          isError: toolResult.isError,
        });
      }

      emitMessageLifecycle(toolResult, emit);
    }

    // 2f. 本轮结束，进入下一轮（模型会基于 context 里的新 toolResult 继续）
    emit({ type: "turn_end", turn, message: assistant, toolResults });
    turn++;
  }
}

function unavailableTopLevelToolMessage(
  toolRegistry: ToolRegistry,
  name: string,
): string {
  const registered = toolRegistry
    .allTools()
    .some((candidate) => candidate.name === name);
  if (!registered) return `Tool not found: ${name}`;
  return `Tool call blocked: 工具「${name}」当前不可直接调用。deferred 档工具请先用 tool_search 搜索并激活；codemode 档工具只能在 codemode 脚本里通过 tools.<名字>(args) 调用。`;
}
