// ============================================================
// _pipeline/tool-output —— C164 公共出口（模型可见结果的唯一封顶处）
// ============================================================
// 接在「扩展的 tool_result 钩子」之后、引擎之前：
//
//   原始注册表 → withToolResultExtensions → withModelToolOutputGuard → runAgentLoop
//
// 只覆写 execute，不改引擎签名。核心判据：
//   · 顶层调用（引擎传了 options.nestedToolCall）才封顶 / 注入输出仓库；
//   · 嵌套调用（codemode 脚本里的 tools.*，引擎**不**传 nestedToolCall）直接透传；
//   · read_file / read_tool_output 的成功结果有原生上限，跳过；失败仍封顶。
//
// 注意「顶层」的判据是 **nestedToolCall 存在**（引擎给顶层每次调用都造了
// 一个嵌套入口）；详情见 lib/agent/tool-call 的 runToolCall / 嵌套 runner。
// ============================================================

import type { ToolRegistry } from "@/lib/tools";
import type { ToolExecutorOptions } from "@/lib/tools/types";
import type { ToolResult } from "@/lib/types";
import { text } from "@/lib/message";
import {
  MAX_MODEL_TOOL_OUTPUT_CHARS,
  OUTPUT_NOTICE_RESERVE,
  buildHeadTailPreview,
  buildOutputNotice,
  trustOfTool,
  type ToolOutputHandle,
  type ToolOutputStore,
} from "@/lib/tool-output";

/** 自己的原生窗口/分页已经保证有界：成功结果不再套公共封顶（失败仍封顶） */
const NATIVE_READ_TOOLS = new Set(["read_file", "read_tool_output"]);

/**
 * 返回一个 ToolRegistry 同形代理，只覆写 execute。
 * 传给引擎（以及 codemode 的嵌套入口，因为引擎会用这个注册表）的必须是它。
 */
export function withModelToolOutputGuard(
  toolRegistry: ToolRegistry,
  outputStore: ToolOutputStore,
): ToolRegistry {
  return new Proxy(toolRegistry, {
    get(target, property) {
      if (property === "execute") {
        return (
          name: string,
          args: Record<string, unknown>,
          options?: ToolExecutorOptions,
        ) => executeGuarded({ target, outputStore, name, args, options });
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as ToolRegistry;
}

async function executeGuarded(params: {
  target: ToolRegistry;
  outputStore: ToolOutputStore;
  name: string;
  args: Record<string, unknown>;
  options?: ToolExecutorOptions;
}): Promise<ToolResult> {
  const { target, outputStore, name, args, options } = params;
  // 嵌套调用不带 nestedToolCall（见 lib/agent/tool-call 的嵌套 runner）；顶层一定带。
  if (options?.nestedToolCall === undefined) {
    return target.execute(name, args, options);
  }
  const nextOptions: ToolExecutorOptions = {
    ...options,
    toolOutput: outputStore,
  };

  let result: ToolResult;
  try {
    result = await target.execute(name, args, nextOptions);
  } catch (error) {
    const message = messageOf(error);
    if (message.length <= MAX_MODEL_TOOL_OUTPUT_CHARS) throw error;
    const capped = await capText({
      text: message,
      toolName: name,
      sourceTruncated: false,
      outputStore,
      ...(options.toolCallId !== undefined
        ? { toolCallId: options.toolCallId }
        : {}),
    });
    throw new Error(capped.preview);
  }

  if (NATIVE_READ_TOOLS.has(name)) return result;
  return capResult({
    result,
    toolName: name,
    outputStore,
    ...(options.toolCallId !== undefined
      ? { toolCallId: options.toolCallId }
      : {}),
  });
}

async function capResult(params: {
  result: ToolResult;
  toolName: string;
  outputStore: ToolOutputStore;
  toolCallId?: string;
}): Promise<ToolResult> {
  const { result, toolName, outputStore } = params;
  const joined = result.content.map((block) => block.text).join("\n\n");
  if (joined.length <= MAX_MODEL_TOOL_OUTPUT_CHARS) return result;

  const sourceTruncated = reportsSourceTruncation(result.details);
  const capped = await capText({
    text: joined,
    toolName,
    sourceTruncated,
    outputStore,
    ...(params.toolCallId !== undefined
      ? { toolCallId: params.toolCallId }
      : {}),
  });
  const details = withToolOutputDetails(result.details, capped.handle);
  return {
    ...result,
    content: [text(capped.preview)],
    ...(details !== undefined ? { details } : {}),
  };
}

async function capText(params: {
  text: string;
  toolName: string;
  sourceTruncated: boolean;
  outputStore: ToolOutputStore;
  toolCallId?: string;
}): Promise<{
  preview: string;
  handle?: ToolOutputHandle;
  saveFailed: boolean;
}> {
  const { text: fullText, toolName, sourceTruncated, outputStore } = params;
  let handle: ToolOutputHandle | undefined;
  let saveFailed = false;
  try {
    handle = await outputStore.save({
      text: fullText,
      sourceTool: toolName,
      trust: trustOfTool(toolName),
      sourceTruncated,
      ...(params.toolCallId !== undefined
        ? { toolCallId: params.toolCallId }
        : {}),
    });
  } catch {
    // 保存失败也不 fail-open：正文仍硬封顶，只是明说「无法继续读取」
    saveFailed = true;
  }

  const preview = buildHeadTailPreview(
    fullText,
    MAX_MODEL_TOOL_OUTPUT_CHARS - OUTPUT_NOTICE_RESERVE,
  );
  const notice = buildOutputNotice({
    ...(handle ? { id: handle.id } : {}),
    totalChars: fullText.length,
    shownChars: preview.shownChars,
    shownLabel: "开头与结尾",
    sourceTruncated,
    saveFailed: saveFailed || handle === undefined,
  });
  const previewPlusNotice = `${preview.text}${notice}`;
  // 提示已预留 1,000 字符预算；这里再兜一次底，保证绝不超上限
  const safe =
    previewPlusNotice.length <= MAX_MODEL_TOOL_OUTPUT_CHARS
      ? previewPlusNotice
      : previewPlusNotice.slice(0, MAX_MODEL_TOOL_OUTPUT_CHARS);
  return {
    preview: safe,
    ...(handle ? { handle } : {}),
    saveFailed: saveFailed || handle === undefined,
  };
}

function reportsSourceTruncation(details: unknown): boolean {
  return (
    typeof details === "object" &&
    details !== null &&
    !Array.isArray(details) &&
    (details as Record<string, unknown>).truncated === true
  );
}

function withToolOutputDetails(
  details: unknown,
  handle: ToolOutputHandle | undefined,
): unknown {
  if (!handle) return details;
  const summary = {
    id: handle.id,
    totalChars: handle.totalChars,
    sourceTruncated: handle.sourceTruncated,
  };
  if (
    typeof details === "object" &&
    details !== null &&
    !Array.isArray(details)
  ) {
    return { ...(details as Record<string, unknown>), toolOutput: summary };
  }
  if (details === undefined) return { toolOutput: summary };
  return details;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
