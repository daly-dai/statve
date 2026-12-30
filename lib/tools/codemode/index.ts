// ============================================================
// lib/tools/codemode —— 模型看到的 codemode 工具（C69）
// ============================================================
// 职责很薄：校验参数 → 拿当前目录 → 交给 lib/codemode 的执行器 → 包装成 ToolResult。
// 工具执行运行时，`options.nestedToolCall` 是引擎给的"公共调用流水线"入口；
// 脚本里的 `tools.<名字>(args)` 全部经它走审批 + 执行（具体见 lib/agent 的改动）。
//
// 结果映射（C69 决策 ⑯）：内部 ToolResult → 脚本固定对象
// `{ text: string; details?: unknown; isError: boolean }`。只在这一处适配，
// 内置工具自己的 execute 返回结构一个都不改。
// ============================================================

import type { ToolResult } from "../../types";
import { text } from "../../message";
import type {
  NestedToolCall,
  NestedToolCallResult,
  RegisteredTool,
  ToolExecutorOptions,
} from "../types";
import {
  CODEMODE_DEFAULT_TIMEOUT_MS,
  CODEMODE_MAX_TIMEOUT_MS,
  runCodemodeScript,
  type CodemodeCatalog,
  type CodemodeCallTool,
  type CodemodeRunInput,
  type CodemodeRunResult,
} from "../../codemode";
import type { ToolOutputDraft, ToolOutputStore } from "../../tool-output";

/** 模型看到的工具名 / 描述（固定，不随 server 或工具清单变化） */
export const CODEMODE_TOOL_NAME = "codemode";

/**
 * 描述故意**不含任何工具名 / server 列表**：它们会随 MCP 连接变化，写进
 * description 就会抖掉前缀缓存；工具发现交给脚本里的 api() / searchTools()。
 */
export const CODEMODE_DESCRIPTION = [
  "在隔离的 JavaScript 沙箱里执行一段代码（输入是 async 函数的函数体，不是 JSON，不要代码围栏；可用 await 和 return）。",
  '发现工具：`await api("server名")` 看该 namespace 的工具与参数简表，`await api("工具全名")` 看完整描述和 JSON Schema 参数，`await api({ query: "关键词", server?, limit? })` 或 `await searchTools("关键词", { limit?, server? })` 搜索；searchTools 给 server 时会列出那台的全部工具。',
  '调用工具：`await tools.<名字>(args)`（名字不是合法标识符时用 `await tools["原始名"](args)`）。每次调用固定返回 `{ text: string; details?: unknown; isError: boolean }`；工具失败不抛进脚本，请检查 `isError`。',
  "输出：`text(...)` 追加文字；脚本最后 `return` 的值也会作为结果。尽量 return 精简、结构化的结果，别把大段原始输出直接丢回来。",
  "脚本超时只计算沙箱内执行的时间，等待审批或工具返回的时间不计入。",
].join("\n");

/** 构造 codemode 工具；`getCatalog` 在执行时再读，运行期新注册的工具也能看见 */
export function createCodemodeTool(options: {
  getCatalog: () => CodemodeCatalog;
}): RegisteredTool {
  return {
    name: CODEMODE_TOOL_NAME,
    description: CODEMODE_DESCRIPTION,
    annotations: { openWorldHint: true },
    parameters: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description:
            "要执行的 JavaScript：直接写 async 函数的函数体（不是 JSON，不要包代码围栏）。",
        },
        timeoutMs: {
          type: "number",
          description: `可选的脚本计算预算（毫秒）：默认 ${CODEMODE_DEFAULT_TIMEOUT_MS}，最多 ${CODEMODE_MAX_TIMEOUT_MS}；等待工具 / 审批的时间不计入。`,
        },
      },
      required: ["code"],
    },

    async execute(
      args: Record<string, unknown>,
      executorOptions?: ToolExecutorOptions,
    ): Promise<ToolResult> {
      if (typeof args.code !== "string") {
        throw new Error("codemode: code 必须是字符串（async 函数的函数体）");
      }

      const callTool = buildScriptCallTool(executorOptions?.nestedToolCall);
      const activeDraft = await openCodemodeDraft(
        executorOptions?.toolOutput,
        executorOptions,
      );

      let result: CodemodeRunResult;
      try {
        result = await runCodemodeScript(
          buildCodemodeRunInput({
            code: args.code,
            catalog: options.getCatalog(),
            timeoutMs: args.timeoutMs,
            ...(executorOptions ? { options: executorOptions } : {}),
            ...(callTool ? { callTool } : {}),
            ...(activeDraft ? { draft: activeDraft } : {}),
          }),
        );
      } catch (error) {
        await activeDraft?.discard();
        throw error;
      }

      if (!result.ok) {
        await activeDraft?.discard();
        // 引擎对抛出来的 Error 统一包成 isError 的 toolResult（见 lib/agent）
        throw new Error(result.text);
      }

      return {
        content: [text(result.text)],
        details: buildCodemodeToolDetails(result),
      };
    },
  };
}

function buildScriptCallTool(
  nested: NestedToolCall | undefined,
): CodemodeCallTool | undefined {
  if (!nested) return undefined;
  return async ({ name, args, signal }) => {
    const outcome = await nested({ name, args, signal });
    return toScriptToolResult(outcome);
  };
}

async function openCodemodeDraft(
  store: ToolOutputStore | undefined,
  options: ToolExecutorOptions | undefined,
): Promise<ToolOutputDraft | undefined> {
  if (!store?.openDraft) return undefined;
  try {
    return await store.openDraft({
      sourceTool: "codemode",
      trust: "local",
      sourceTruncated: false,
      ...(options?.toolCallId !== undefined
        ? { toolCallId: options.toolCallId }
        : {}),
    });
  } catch {
    return undefined;
  }
}

function buildCodemodeRunInput(input: {
  code: string;
  catalog: CodemodeCatalog;
  timeoutMs: unknown;
  options?: ToolExecutorOptions;
  callTool?: CodemodeCallTool;
  draft?: ToolOutputDraft;
}): CodemodeRunInput {
  return {
    code: input.code,
    catalog: input.catalog,
    timeoutMs: input.timeoutMs as number | undefined,
    ...(input.options?.signal ? { signal: input.options.signal } : {}),
    ...(input.callTool ? { callTool: input.callTool } : {}),
    ...(input.draft ? { outputDraft: input.draft } : {}),
  };
}

function buildCodemodeToolDetails(
  result: CodemodeRunResult,
): Record<string, unknown> {
  return {
    codemode: {
      durationMs: Math.round(result.durationMs),
      toolCalls: result.toolCalls,
    },
    ...(result.toolOutput ? { toolOutput: result.toolOutput } : {}),
  };
}

/**
 * 内部 ToolResult → 脚本固定对象（C69 决策 ⑯ / 一次性适配层）。
 * `details` 的内容形状随工具不同，原样保留；没给就不造 `undefined` 键。
 */
export function toScriptToolResult(outcome: NestedToolCallResult): {
  text: string;
  details?: unknown;
  isError: boolean;
} {
  const text = outcome.result.content.map((block) => block.text).join("\n");
  return {
    text,
    ...(outcome.result.details !== undefined
      ? { details: outcome.result.details }
      : {}),
    isError: outcome.isError,
  };
}
