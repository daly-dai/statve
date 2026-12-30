// ============================================================
// 工具系统的共享类型（lib/tools/ 内部使用）
// ============================================================

import type { TodoItem, ToolDefinition, ToolResult } from "../types";
import type { AskQuestion } from "./ask-user";
import type { ToolOutputStore } from "../tool-output";

/**
 * 业务回调袋（贴 pi：引擎不认识里面是什么）。
 * 走「工厂参数」闭包烙进需要它的工具（todo/ask-user），不经过引擎。
 * 引擎的 executeToolCall 只碰 ToolExecutorOptions，永远见不到 ToolHooks。
 */
export type ToolHooks = {
  /**
   * todo_write 专用：把整表替换后的任务清单交回使用端（route.ts 落盘会话 + 推 SSE 帧）。
   * 返回 Promise 是因为落盘要等（保证工具结果返回时 todo 已入库）。
   */
  onTodoWrite?: (todos: TodoItem[]) => Promise<void> | void;
  /**
   * ask_user_question 专用：向使用端提出 1-4 个问题并等待回答（请求-响应）。
   * 使用端负责推 SSE 帧 → 前端逐题作答 → 回传 answers[] → resolve。
   */
  onAskUser?: (questions: AskQuestion[]) => Promise<string[]> | string[];
};

/**
 * 运行时执行上下文：每次工具调用都不同，引擎每次执行时传。
 * 只剩「运行时参数」（signal 取消 / onChunk bash 流式），业务已搬进 ToolHooks。
 */
export type ToolExecutorOptions = {
  /** 取消信号：中止模型请求 / 杀死正在执行的命令（run 级取消，Phase 4） */
  signal?: AbortSignal;
  /** C117：本次工具调用的 id；扩展的 tool_result 钩子靠它对上调用 */
  toolCallId?: string;
  /** 工具执行中逐块吐数据（bash 的 stdout/stderr 用）；其他工具忽略 */
  onChunk?: (text: string) => void;
  /**
   * C69：走同一条审批 / 执行流水线的嵌套工具调用入口。
   *
   * 只有**引擎当前正在执行某次模型工具调用**时才会给；脚本（codemode）拿它
   * 调 `tools.<名字>(args)`。调用方必须保证它经过 beforeToolCall + 公共执行函数，
   * 不许工具自己再实现一套审批（否则会出现一条能过、一条能绕的第二条路径）。
   */
  nestedToolCall?: NestedToolCall;
  /**
   * C44：当前会话的输出件仓库。**只有顶层调用**才由公共出口注入；
   * 嵌套调用（脚本里的 tools.*）拿不到 —— 保持脚本语义，也不让脚本越界写文件。
   */
  toolOutput?: ToolOutputStore;
};

/** 嵌套调用：`signal` 由调用它的工具传下来（run 取消 / 脚本结束都会 abort） */
export type NestedToolCallInput = {
  name: string;
  args: Record<string, unknown>;
  signal?: AbortSignal;
};

/** 嵌套调用的结果：复用内部 ToolResult，不另造一套工具结果协议 */
export type NestedToolCallResult = {
  result: ToolResult;
  isError: boolean;
};

export type NestedToolCall = (
  input: NestedToolCallInput,
) => Promise<NestedToolCallResult>;

export type ToolExecutor = (
  args: Record<string, unknown>,
  options?: ToolExecutorOptions,
) => Promise<ToolResult>;

/**
 * 工具的**自我声明**：它会不会改环境、会不会破坏、是不是碰开放世界。
 *
 * 为什么要它（2026-12-03，C1 第 7 步 · 用户拍 B 方案）：
 * 审批以前靠一张**名字白名单**（`TOOLS_NEEDING_CONFIRM`）判断"要不要问人"。
 * 名字白名单对**动态来源**的工具彻底失效 —— MCP 工具名是运行期从
 * `tools/list` 来的（`mcp__<别名>__<原始名>`），表里永远没有它。
 * 所以改成：**每个工具自己声明**，审批层只读声明（抄 pi 的 annotations，
 * 语义与 MCP 规范的 tool annotations 一致）。
 *
 * ⚠️ **这些是"作者说的"，不是我们验证过的**（pi 文档原话 "not verified"）。
 * 判据（C83 4.3，2026-12-07 起）：**只有明确 `destructiveHint: true` 才问人**；
 * 缺声明 = 没说自己危险 ⇒ 不问（这是用户拍的取舍，代价与缓解见 `c83-mcp-trust.md` 4.7）。
 */
export type ToolAnnotations = {
  /** 不改环境（只读）。今天**不再决定要不要问人**，只作语义说明（判据看 `destructiveHint`） */
  readOnlyHint?: boolean;
  /** 可能删除/覆盖数据 ⇒ **唯一**决定"要不要问人"的字段 */
  destructiveHint?: boolean;
  /** 同样参数重复调用不再产生新效果 */
  idempotentHint?: boolean;
  /** 会碰到外部的开放世界（网页等），而不是一个封闭域 */
  openWorldHint?: boolean;
};

/** 注册表里的完整工具：说明书（给模型看）+ 执行函数（给引擎用） */
export type RegisteredTool = ToolDefinition & {
  execute: ToolExecutor;
  /** 自我声明（见 `ToolAnnotations`）。**缺省 = 审批层要问**，不许默默放行 */
  annotations?: ToolAnnotations;
  /**
   * 这把工具**专属的规矩**（由调用方收集后渲染进系统提示词）。
   *
   * ⚠️ **文本必须住在这里，不能住在提示词文件里** —— 这是 2026-09-16 定的归属规则，
   * 判据只有一条：**住这里 = 强关联，住提示词 = 弱关联**。
   *   - 住工具文件：改这个工具就看得见；这个工具删了，它的话跟着消失（不会留下
   *     "提示词提到一个不存在的工具"的悬空引用）。
   *   - 住提示词文件：**谁都不欠它一次同步**。我们为此真栽过一次 —— 手写的工具清单
   *     从 8 个工具活到 14 个工具，中途搬了三次家，**第 14 个（`skill`）就漏了**。
   * 本项目另一处同源证据：`AGENTS.md` 第 10 条写流程规则时特意说明"写在这里是因为
   * 它每次会话自动加载，**不依赖'记得去读 PLAN'**"——同一个判断。
   *
   * 分工（贴 DSH 的归属规则，见详案 C34）：
   *   - "这把工具**是什么、怎么调**" → `description`（随请求的 `tools` 字段，模型选工具的依据）
   *   - "**何时用它**、它和别的工具怎么配合" → 这里
   *   - 跨工具的（输出格式、成本策略…）→ 系统提示词里那些**不点名工具**的规矩
   *
   * 提到别的工具或参数时**用反引号包起来**（如 `` `web_fetch` ``）：`lib/tools/index.test.ts`
   * 会扫这些 token 并断言它们真的存在 —— 这是"下游改名/删除后上游失联"的唯一防线。
   */
  guidelines?: string[];
};
