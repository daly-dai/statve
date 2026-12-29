// ============================================================
// lib/models/pi-ai-model —— TeachingModel 的 pi-ai 适配器（C25）
// ============================================================
// 引擎只认识 TeachingModel；pi-ai 的类型、事件、usage 语义都关在这里。
// 跨厂商交接（丢旧思考、保留正文/工具）交给 pi-ai 的 transformMessages：
// 我们只负责把 replay 元数据原样存回去，绝不自己提前删。
// ============================================================

import type {
  Api,
  AssistantMessage as PiAssistantMessage,
  AssistantMessageEvent as PiAssistantMessageEvent,
  Context as PiContext,
  Message as PiMessage,
  Model,
  Models,
  StopReason as PiStopReason,
  TextContent as PiTextContent,
  ThinkingContent as PiThinkingContent,
  Tool as PiTool,
  ToolCall as PiToolCall,
  ThinkingLevel,
  Usage as PiUsage,
} from "@earendil-works/pi-ai";
import type { CompleteInput, TeachingModel } from "@/lib/model";
import type {
  AgentMessage,
  AssistantMessage,
  ReasoningContent,
  ToolCallContent,
  ToolDefinition,
  Usage,
} from "@/lib/types";
import type { ModelInfo } from "../types";
import {
  MODEL_MAX_RETRIES,
  MODEL_RETRY_MAX_DELAY_MS,
  MODEL_TIMEOUT_MS,
} from "@/lib/model-retry";

const LEGACY_PROVIDER = "legacy";
const LEGACY_API = "openai-completions";
/** 这些厂商的文档/实测确认会报缓存；零命中可当「真的 0」展示。 */
const CACHE_ZERO_REPORTING_PROVIDERS = new Set(["deepseek"]);

export class PiAiModel implements TeachingModel {
  constructor(
    private readonly params: {
      models: Models;
      model: Model<Api>;
      info: ModelInfo;
      sessionId?: string;
      /** 当前会话选中的思考档位；off/未传时由 streamSimple 按关闭处理 */
      reasoning?: ThinkingLevel;
    },
  ) {}

  async complete(input: CompleteInput): Promise<AssistantMessage> {
    const { models, model, info } = this.params;
    const context = toPiContext(input);
    try {
      const stream = models.streamSimple(model, context, {
        ...(input.signal ? { signal: input.signal } : {}),
        ...(this.params.sessionId ? { sessionId: this.params.sessionId } : {}),
        ...(this.params.reasoning ? { reasoning: this.params.reasoning } : {}),
        // B9：pi-ai SDK 自带重试（retryProviderRequest），但默认 maxRetries=0
        // —— 不传就等于一条都不重试。判据 / 退避 / Retry-After 全交给 SDK，
        // 我们只给上限（同一份策略不写两遍）。
        maxRetries: MODEL_MAX_RETRIES,
        maxRetryDelayMs: MODEL_RETRY_MAX_DELAY_MS,
        timeoutMs: MODEL_TIMEOUT_MS,
      });
      const result = await consumePiStream(stream, input);
      if (result.kind === "deferred") {
        return errorMessage(
          "厂商返回了延迟结果（deferred），本版不支持继续拉取。",
          "error",
          info,
        );
      }
      if (result.kind === "missing") {
        return errorMessage("模型没有返回结果。", "error", info);
      }
      return withBaseUrl(
        fromPiAssistantMessage(result.message, info),
        model.baseUrl,
      );
    } catch (error) {
      if (isAbortLike(error, input.signal)) {
        return errorMessage("已停止。", "aborted", info);
      }
      return errorMessage(
        redact(String((error as Error)?.message ?? error)),
        "error",
        info,
      );
    }
  }
}

async function consumePiStream(
  stream: AsyncIterable<PiAssistantMessageEvent>,
  input: Pick<CompleteInput, "onDelta" | "onReasoningDelta">,
): Promise<
  | { kind: "done"; message: PiAssistantMessage }
  | { kind: "deferred" }
  | { kind: "missing" }
> {
  let done: PiAssistantMessage | undefined;
  for await (const event of stream) {
    if (event.type === "text_delta") {
      input.onDelta?.(event.delta);
      continue;
    }
    if (event.type === "thinking_delta") {
      input.onReasoningDelta?.(event.delta, event.contentIndex);
      continue;
    }
    if (event.type === "done") {
      if (event.reason === "deferred") return { kind: "deferred" };
      done = event.message;
      continue;
    }
    if (event.type === "error") done = event.error;
  }
  return done ? { kind: "done", message: done } : { kind: "missing" };
}

/** 我们的上下文 → pi-ai Context。notice 跳过；摘要按旧适配器同义转 user。 */
export function toPiContext(
  input: Pick<CompleteInput, "systemPrompt" | "messages" | "tools">,
): PiContext {
  const messages: PiMessage[] = [];
  for (const message of input.messages) {
    const converted = toPiMessage(message);
    if (converted) messages.push(converted);
  }
  return {
    systemPrompt: input.systemPrompt,
    messages,
    tools: input.tools.map(toPiTool),
  };
}

function toPiTool(tool: ToolDefinition): PiTool {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  };
}

export function toPiMessage(message: AgentMessage): PiMessage | undefined {
  if (message.role === "notice") return undefined;
  if (message.role === "user") {
    return {
      role: "user",
      content: message.content.map((block) => ({
        type: "text",
        text: block.text,
      })),
      timestamp: message.timestamp,
    };
  }
  if (message.role === "compactionSummary") {
    return {
      role: "user",
      content: `以下是旧上下文摘要。后续回答必须参考它，但最近消息优先级更高。\n\n${message.summary}`,
      timestamp: message.timestamp,
    };
  }
  if (message.role === "toolResult") {
    return {
      role: "toolResult",
      toolCallId: message.toolCallId,
      toolName: message.toolName,
      content: message.content.map((block) => ({
        type: "text",
        text: block.text,
      })),
      isError: message.isError,
      timestamp: message.timestamp,
    };
  }
  return fromOursAssistant(message);
}

function fromOursAssistant(message: AssistantMessage): PiAssistantMessage {
  const replay = readReplay(message.replay);
  const blockExtras = replay.blocks;
  const content: PiAssistantMessage["content"] = message.content.map(
    (block, index) => {
      const extras = blockExtras[index] ?? {};
      if (block.type === "text") {
        return { ...extras, type: "text", text: block.text } as PiTextContent;
      }
      if (block.type === "reasoning") {
        return {
          ...extras,
          type: "thinking",
          thinking: block.text,
        } as PiThinkingContent;
      }
      return {
        ...extras,
        type: "toolCall",
        id: block.id,
        name: block.name,
        arguments: block.arguments as PiToolCall["arguments"],
      } as PiToolCall;
    },
  );
  const provider = message.origin?.provider ?? LEGACY_PROVIDER;
  // origin.api 是 pi-ai 给的字面量（可能含厂家自定义值）；不在这里按白名单裁剪，否则回放会被误判成换源
  const api = (message.origin?.api ?? LEGACY_API) as Api;
  return {
    ...replay.message,
    role: "assistant",
    content,
    api,
    provider,
    model: message.origin?.model ?? LEGACY_PROVIDER,
    usage: toPiUsage(message.usage),
    stopReason: toPiStopReason(message.stopReason),
    ...(message.errorMessage ? { errorMessage: message.errorMessage } : {}),
    timestamp: message.timestamp,
  } as PiAssistantMessage;
}

/** pi-ai 的最终消息 → 我们的 AssistantMessage（含回放字段与缓存语义）。 */
export function fromPiAssistantMessage(
  message: PiAssistantMessage,
  info: ModelInfo,
): AssistantMessage {
  const blocks: Array<Record<string, unknown>> = [];
  let badArguments: string | undefined;
  const content: AssistantMessage["content"] = [];
  message.content.forEach((block, index) => {
    if (block.type === "text") {
      content.push({ type: "text", text: block.text });
      blocks[index] = extrasOf(block, ["type", "text"]);
    } else if (block.type === "thinking") {
      const reasoning: ReasoningContent = {
        type: "reasoning",
        text: block.thinking,
      };
      content.push(reasoning);
      blocks[index] = extrasOf(block, ["type", "thinking"]);
    } else {
      const tool: ToolCallContent = {
        type: "toolCall",
        id: block.id,
        name: block.name,
        arguments: block.arguments as Record<string, unknown>,
      };
      content.push(tool);
      blocks[index] = extrasOf(block, ["type", "id", "name", "arguments"]);
      if (block.argumentsError) badArguments ??= block.argumentsError;
    }
  });
  const messageExtras = extrasOf(message, [
    "role",
    "content",
    "api",
    "provider",
    "model",
    "usage",
    "stopReason",
    "errorMessage",
    "timestamp",
  ]);
  const replay: Record<string, unknown> = {};
  if (Object.keys(messageExtras).length > 0) replay.message = messageExtras;
  const blockMap = Object.fromEntries(
    blocks
      .map((value, index) => [index, value])
      .filter(([, value]) => Object.keys(value as object).length > 0),
  );
  if (Object.keys(blockMap).length > 0) replay.blocks = blockMap;
  const stopReason = toOurStopReason(message.stopReason);
  const finalStopReason = badArguments ? "error" : stopReason;
  let errorOut: string | undefined;
  if (badArguments) errorOut = `模型返回了不合法的工具参数：${badArguments}`;
  else if (message.errorMessage) errorOut = redact(message.errorMessage);
  return {
    role: "assistant",
    content,
    stopReason: finalStopReason,
    usage: fromPiUsage(message.usage, info.provider, message.stopReason),
    timestamp: message.timestamp,
    ...(errorOut ? { errorMessage: errorOut } : {}),
    origin: {
      baseUrl: "",
      model: message.model,
      provider: message.provider,
      api: message.api,
    },
    ...(Object.keys(replay).length > 0 ? { replay } : {}),
  };
}

/** 用 pi 模型对象 + info 补 origin 的 baseUrl（fromPiAssistantMessage 先留空，再由调用方填）。 */
export function withBaseUrl(
  message: AssistantMessage,
  baseUrl: string,
): AssistantMessage {
  return message.origin
    ? { ...message, origin: { ...message.origin, baseUrl } }
    : message;
}

export function fromPiUsage(
  usage: PiUsage,
  providerId: string,
  stopReason: PiStopReason,
): Usage {
  const cacheRead = nonNegative(usage.cacheRead);
  const cacheWrite = nonNegative(usage.cacheWrite);
  const uncachedInput = nonNegative(usage.input);
  const output = nonNegative(usage.output);
  const total =
    nonNegative(usage.totalTokens) ||
    uncachedInput + cacheRead + cacheWrite + output;
  const reported =
    total > 0 ||
    uncachedInput > 0 ||
    output > 0 ||
    cacheRead > 0 ||
    cacheWrite > 0;
  // 我们的历史口径：input 是「含缓存的总输入」——cache-stats 的命中率用 cached/input。
  const input = uncachedInput + cacheRead + cacheWrite;
  const cacheKnown =
    reported &&
    (cacheRead > 0 ||
      cacheWrite > 0 ||
      CACHE_ZERO_REPORTING_PROVIDERS.has(providerId));
  const result: Usage = { input, output, totalTokens: total };
  if (cacheKnown) result.cachedInput = cacheRead;
  // error/aborted 的占位全 0：不改写语义，cache 不写；tokens 视为 0 不是「没报」。
  if (stopReason === "error" || stopReason === "aborted") return result;
  return result;
}

function toPiUsage(usage: Usage): PiUsage {
  const cached = nonNegative(usage.cachedInput ?? 0);
  const uncachedInput = Math.max(0, nonNegative(usage.input) - cached);
  return {
    input: uncachedInput,
    output: nonNegative(usage.output),
    cacheRead: cached,
    cacheWrite: 0,
    totalTokens: nonNegative(usage.totalTokens) || usage.input + usage.output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

export function toPiStopReason(
  reason: AssistantMessage["stopReason"],
): PiStopReason {
  return reason;
}

export function toOurStopReason(
  reason: PiStopReason,
): AssistantMessage["stopReason"] {
  if (
    reason === "stop" ||
    reason === "toolUse" ||
    reason === "length" ||
    reason === "error" ||
    reason === "aborted"
  ) {
    return reason;
  }
  return "error";
}

function errorMessage(
  message: string,
  stopReason: "error" | "aborted",
  info: ModelInfo,
): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    stopReason,
    usage: { input: 0, output: 0, totalTokens: 0 },
    timestamp: Date.now(),
    errorMessage: redact(message),
    origin: {
      baseUrl: "",
      model: info.model,
      provider: info.provider,
      api: LEGACY_API,
    },
  };
}

function readReplay(value: Record<string, unknown> | undefined): {
  message: Record<string, unknown>;
  blocks: Record<number, Record<string, unknown>>;
} {
  if (!value) return { message: {}, blocks: {} };
  const message = isRecord(value.message) ? value.message : {};
  const blocks: Record<number, Record<string, unknown>> = {};
  if (isRecord(value.blocks)) {
    for (const [index, extra] of Object.entries(value.blocks)) {
      const parsed = Number(index);
      if (Number.isInteger(parsed) && parsed >= 0 && isRecord(extra))
        blocks[parsed] = extra;
    }
  }
  return { message, blocks };
}

function extrasOf(object: object, known: string[]): Record<string, unknown> {
  const skip = new Set(known);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(object)) {
    if (skip.has(key) || value === undefined) continue;
    if (isJsonValue(value)) result[key] = value;
  }
  return result;
}

function isJsonValue(
  value: unknown,
): value is
  null | boolean | number | string | unknown[] | Record<string, unknown> {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (isRecord(value)) return Object.values(value).every(isJsonValue);
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function isAbortLike(error: unknown, signal?: AbortSignal): boolean {
  return (
    Boolean(signal?.aborted) ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/** 错误文本里不把 key 放进去；厂商报错自身一般不含 key，这里再兜一层常见形态。 */
export function redact(text: string): string {
  return text.replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***");
}
