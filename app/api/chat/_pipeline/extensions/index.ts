// ============================================================
// 扩展装配胶水（C117）
// ============================================================
// 宿主本身不知道 ToolRegistry / 审批 / 提示词块这些产品层形状；
// 这里把扩展能力接到现有唯一路径上：同一个工具注册表、同一个
// beforeToolCall、同一个 toolRegistry.execute、同一个 onEvent。
// ============================================================

import type {
  AgentEvent,
  AgentMessage,
  ToolCallContent,
  ToolResult,
} from "@/lib/types";
import type { ToolDecision } from "@/lib/agent";
import type { ToolRegistry } from "@/lib/tools";
import type { ToolExecutorOptions } from "@/lib/tools/types";
import { text } from "@/lib/message";
import type { ExtensionHost, ExtensionToolEntry } from "@/lib/extensions";
import type { PromptBlock } from "../prompt";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTextBlock(value: unknown): boolean {
  return (
    isRecord(value) && value.type === "text" && typeof value.text === "string"
  );
}

function isToolResult(value: unknown): value is ToolResult {
  return (
    isRecord(value) &&
    Array.isArray(value.content) &&
    value.content.every(isTextBlock)
  );
}

function normalizeToolResult(value: unknown, toolName: string): ToolResult {
  if (typeof value === "string") return { content: [text(value)] };
  if (isToolResult(value)) return value;
  throw new Error(`扩展工具「${toolName}」返回了不支持的结果`);
}

function toRegisteredTool(entry: ExtensionToolEntry, host: ExtensionHost) {
  const { tool, extensionId } = entry;
  const execute = async (
    args: Record<string, unknown>,
    options?: ToolExecutorOptions,
  ): Promise<ToolResult> => {
    try {
      const result = await tool.execute(args, {
        sessionId: host.sessionId,
        cwd: host.cwd,
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      return normalizeToolResult(result, tool.name);
    } catch (error) {
      host.reportError(
        extensionId,
        `工具「${tool.name}」执行失败：${errorMessage(error)}`,
      );
      throw error;
    }
  };
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    execute,
    ...(tool.annotations !== undefined
      ? { annotations: tool.annotations }
      : {}),
    ...(tool.guidelines !== undefined ? { guidelines: tool.guidelines } : {}),
  };
}

/**
 * 把宿主里已初始化的扩展工具登记进现有 ToolRegistry。
 * 与内置 / MCP / 先前扩展重名的工具跳过，其余能力不受影响。
 */
export type RegisteredExtensionTool = {
  name: string;
  extensionId: string;
};

export function registerExtensionTools(
  toolRegistry: ToolRegistry,
  host: ExtensionHost,
): RegisteredExtensionTool[] {
  const names = new Set(toolRegistry.allTools().map((tool) => tool.name));
  const registered: RegisteredExtensionTool[] = [];
  for (const entry of host.extensionTools()) {
    if (names.has(entry.tool.name)) {
      host.reportDiagnostic(
        entry.extensionId,
        `工具「${entry.tool.name}」与已注册的其它工具重名，已跳过这把扩展工具`,
      );
      continue;
    }
    toolRegistry.register(toRegisteredTool(entry, host));
    names.add(entry.tool.name);
    registered.push({ name: entry.tool.name, extensionId: entry.extensionId });
  }
  return registered;
}

/**
 * 扩展的 tool_call 链先跑；需要审批时用（可能被改写的）参数调用现有审批。
 * 完全权限也只是现有审批的一种模式，这一层始终先跑。
 */
export async function beforeToolCallWithExtensions(params: {
  host: ExtensionHost;
  call: ToolCallContent;
  signal?: AbortSignal;
  approve: (
    call: ToolCallContent,
    signal?: AbortSignal,
  ) => Promise<ToolDecision>;
}): Promise<ToolDecision> {
  const { host, call, signal, approve } = params;
  const outcome = await host.runToolCall({
    toolCallId: call.id,
    toolName: call.name,
    args: call.arguments,
    ...(signal ? { signal } : {}),
  });
  // 取消后不能再弹审批；runToolCall 的取消分支会把这次调用变成 aborted。
  if (signal?.aborted) return { action: "allow" };
  if (outcome.action === "block") {
    return { action: "block", reason: outcome.reason };
  }
  if (!outcome.rewritten) return approve(call, signal);

  const rewritten: ToolCallContent = {
    ...call,
    arguments: outcome.args,
  };
  const decision = await approve(rewritten, signal);
  if (decision.action === "allow") {
    return {
      action: "rewrite",
      args: outcome.args,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
    };
  }
  // 审批的 block / rewrite 是规则或人的最终决定，扩展不能覆盖。
  return decision;
}

async function executeWithToolResultExtensions(params: {
  toolRegistry: ToolRegistry;
  host: ExtensionHost;
  name: string;
  args: Record<string, unknown>;
  options?: ToolExecutorOptions;
}): Promise<ToolResult> {
  const { toolRegistry, host, name, args, options } = params;
  const result = await toolRegistry.execute(name, args, options);
  return host.runToolResult({
    toolCallId: options?.toolCallId ?? "",
    toolName: name,
    args,
    result,
    ...(options?.signal ? { signal: options.signal } : {}),
  });
}

/**
 * 返回一个 ToolRegistry 同形代理，只覆写 execute：工具正常返回后才改结果。
 * 传给引擎 / codemode 嵌套调用的都必须是这个代理，才不会漏掉 post 钩子。
 */
export function withToolResultExtensions(
  toolRegistry: ToolRegistry,
  host: ExtensionHost,
): ToolRegistry {
  return new Proxy(toolRegistry, {
    get(target, property) {
      if (property === "execute") {
        return (
          name: string,
          args: Record<string, unknown>,
          options?: ToolExecutorOptions,
        ) =>
          executeWithToolResultExtensions({
            toolRegistry: target,
            host,
            name,
            args,
            ...(options ? { options } : {}),
          });
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as ToolRegistry;
}

/** 只读观察：在轨迹 / SSE 之后派发；同步异常与异步 reject 都只记录 */
export function emitExtensionObservation(
  host: ExtensionHost,
  event: AgentEvent,
): void {
  try {
    host.notifyObservation(event);
  } catch (error) {
    host.reportError("host", `只读事件派发出现意外：${errorMessage(error)}`);
  }
}

/**
 * before_agent_start 只能追加：每个扩展追加的内容成为它自己的一块提示词。
 * 最终 systemPrompt 仍由 blocks 逐块 join 得到（保持观察页的不变量）。
 */
export async function applyBeforeAgentStart(params: {
  host: ExtensionHost;
  blocks: PromptBlock[];
  systemPrompt: string;
  messages: AgentMessage[];
  userText: string;
}): Promise<{ blocks: PromptBlock[]; systemPrompt: string }> {
  const { host, blocks, systemPrompt, messages, userText } = params;
  let outcome;
  try {
    outcome = await host.runBeforeAgentStart({
      systemPrompt,
      messages,
      userText,
    });
  } catch (error) {
    host.reportError(
      "host",
      `before_agent_start 派发出现意外：${errorMessage(error)}`,
    );
    return { blocks, systemPrompt };
  }
  if (outcome.contributions.length === 0) {
    return { blocks, systemPrompt };
  }
  const added: PromptBlock[] = outcome.contributions.map((contribution) => ({
    id: `extension:${contribution.extensionId}`,
    title: `扩展：${contribution.extensionId}`,
    origin: "injected",
    source: contribution.file,
    text: contribution.text,
  }));
  const nextBlocks = [...blocks, ...added];
  return {
    blocks: nextBlocks,
    systemPrompt: nextBlocks.map((block) => block.text).join("\n"),
  };
}
