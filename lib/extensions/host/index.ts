// ============================================================
// 扩展宿主（C117）：一个会话一份，承接注册、钩子链与诊断
// ============================================================
// 初始化按扩展原子提交：先写草稿，工厂正常返回且无重名才并入宿主；
// 任一失败只留下这个扩展的失败记录，其它扩展继续。
// 运行时错误按后果分别处理：tool_call fail-closed，tool_result /
// before_agent_start fail-open，只读事件只记录（见各方法）。
// ============================================================

import type { AgentEvent, ToolResult } from "../../types";
import { loadExtensions, type ExtensionLoadResult } from "../loader";
import type {
  BeforeAgentStartContribution,
  BeforeAgentStartHandler,
  BeforeAgentStartOutcome,
  BeforeAgentStartResult,
  ExtensionApi,
  ExtensionCommand,
  ExtensionDiagnostic,
  ExtensionFactory,
  ExtensionSnapshot,
  ExtensionStatus,
  ExtensionTool,
  ObservationEvent,
  ObservationEventName,
  ToolCallHandler,
  ToolCallHookOutcome,
  ToolCallResult,
  ToolResultHandler,
  ToolResultPatch,
} from "../types";

type ObservationHandler = (event: ObservationEvent) => void | Promise<void>;

type HandlerBuckets = {
  toolCall: ToolCallHandler[];
  toolResult: ToolResultHandler[];
  beforeAgentStart: BeforeAgentStartHandler[];
  observations: Map<ObservationEventName, ObservationHandler[]>;
};

type ExtensionRecord = {
  id: string;
  file: string;
  status: "active" | "failed";
  error: string | null;
  tools: Map<string, ExtensionTool>;
  commands: Map<string, ExtensionCommand>;
  commandKeys: Set<string>;
  handlers: HandlerBuckets;
  errors: number;
  lastError: string | null;
};

type ExtensionDraft = Omit<
  ExtensionRecord,
  "status" | "error" | "errors" | "lastError"
> & { sealed: boolean };

export type ExtensionToolEntry = {
  extensionId: string;
  file: string;
  tool: ExtensionTool;
};

export type ExtensionCommandEntry = {
  extensionId: string;
  file: string;
  command: ExtensionCommand;
};

const OBSERVATION_EVENT_NAMES: readonly ObservationEventName[] = [
  "agent_start",
  "agent_end",
  "turn_start",
  "turn_end",
  "message_start",
  "message_end",
  "tool_execution_start",
  "tool_execution_end",
  "tool_permission",
  "compaction",
];

const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emptyHandlers(): HandlerBuckets {
  return {
    toolCall: [],
    toolResult: [],
    beforeAgentStart: [],
    observations: new Map(),
  };
}

function isObservationEventName(name: string): name is ObservationEventName {
  return (OBSERVATION_EVENT_NAMES as readonly string[]).includes(name);
}

/** 事件 / 参数快照都深拷一份：扩展改手里的对象，不能改到真实执行参数。 */
function snapshotRecord(
  value: Record<string, unknown>,
): Record<string, unknown> {
  const copy = structuredClone(value);
  if (!isRecord(copy)) throw new TypeError("参数必须是对象");
  return copy;
}

function prefixReason(extensionId: string, reason: string): string {
  return `扩展「${extensionId}」：${reason}`;
}

// ------------------------------------------------------------
// 登记校验（草稿阶段）
// ------------------------------------------------------------

function normalizeTool(value: unknown): ExtensionTool {
  if (!isRecord(value)) {
    throw new TypeError("registerTool 需要一个工具对象");
  }
  if (typeof value.name !== "string" || value.name.trim().length === 0) {
    throw new TypeError("扩展工具 name 必须是非空字符串");
  }
  if (
    typeof value.description !== "string" ||
    value.description.trim().length === 0
  ) {
    throw new TypeError(
      `扩展工具「${value.name}」description 必须是非空字符串`,
    );
  }
  if (!isRecord(value.parameters)) {
    throw new TypeError(`扩展工具「${value.name}」parameters 必须是对象`);
  }
  if (typeof value.execute !== "function") {
    throw new TypeError(`扩展工具「${value.name}」execute 必须是函数`);
  }
  if (value.annotations !== undefined && !isRecord(value.annotations)) {
    throw new TypeError(`扩展工具「${value.name}」annotations 必须是对象`);
  }
  if (
    value.guidelines !== undefined &&
    (!Array.isArray(value.guidelines) ||
      value.guidelines.some((line) => typeof line !== "string"))
  ) {
    throw new TypeError(`扩展工具「${value.name}」guidelines 必须是字符串数组`);
  }
  return {
    name: value.name,
    description: value.description,
    parameters: { ...value.parameters },
    execute: value.execute as ExtensionTool["execute"],
    ...(value.annotations !== undefined
      ? { annotations: value.annotations as ExtensionTool["annotations"] }
      : {}),
    ...(value.guidelines !== undefined
      ? { guidelines: [...(value.guidelines as string[])] }
      : {}),
  };
}

function assertCommandName(value: unknown): asserts value is string {
  if (typeof value !== "string" || !COMMAND_NAME.test(value)) {
    throw new TypeError(
      `扩展命令 name "${String(value)}" 必须匹配 /^[a-z][a-z0-9_-]*$/`,
    );
  }
}

function normalizeCommandAliases(
  name: string,
  value: unknown,
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new TypeError(`扩展命令「${name}」aliases 必须是合法命令名的数组`);
  }
  const aliases: string[] = [];
  for (const alias of value) {
    if (typeof alias !== "string" || !COMMAND_NAME.test(alias)) {
      throw new TypeError(`扩展命令「${name}」aliases 必须是合法命令名的数组`);
    }
    aliases.push(alias);
  }
  return aliases;
}

function assertCommandOptions(
  name: string,
  value: Record<string, unknown>,
): void {
  if (
    value.supportsInlineArgs !== undefined &&
    typeof value.supportsInlineArgs !== "boolean"
  ) {
    throw new TypeError(`扩展命令「${name}」supportsInlineArgs 必须是布尔值`);
  }
  if (value.inputHint !== undefined && typeof value.inputHint !== "string") {
    throw new TypeError(`扩展命令「${name}」inputHint 必须是字符串`);
  }
}

function normalizeCommand(value: unknown): ExtensionCommand {
  if (!isRecord(value)) {
    throw new TypeError("registerCommand 需要一个命令对象");
  }
  const { name, description, handler } = value;
  assertCommandName(name);
  if (typeof description !== "string" || description.trim().length === 0) {
    throw new TypeError(`扩展命令「${name}」description 必须是非空字符串`);
  }
  if (typeof handler !== "function") {
    throw new TypeError(`扩展命令「${name}」handler 必须是函数`);
  }
  const aliases = normalizeCommandAliases(name, value.aliases);
  assertCommandOptions(name, value);
  const command: ExtensionCommand = {
    name,
    description,
    handler: handler as ExtensionCommand["handler"],
  };
  if (aliases !== undefined) command.aliases = aliases;
  if (value.supportsInlineArgs !== undefined) {
    command.supportsInlineArgs = value.supportsInlineArgs as boolean;
  }
  if (value.inputHint !== undefined) {
    command.inputHint = value.inputHint as string;
  }
  return command;
}

/** 把 `on(event, handler)` 放进草稿；不认识的 on 名直接抛错导致回滚。 */
function addHandler(
  draft: ExtensionDraft,
  event: unknown,
  handler: unknown,
): void {
  if (typeof handler !== "function") {
    throw new TypeError(`事件「${String(event)}」的 handler 必须是函数`);
  }
  if (event === "tool_call") {
    draft.handlers.toolCall.push(handler as ToolCallHandler);
    return;
  }
  if (event === "tool_result") {
    draft.handlers.toolResult.push(handler as ToolResultHandler);
    return;
  }
  if (event === "before_agent_start") {
    draft.handlers.beforeAgentStart.push(handler as BeforeAgentStartHandler);
    return;
  }
  if (typeof event !== "string" || !isObservationEventName(event)) {
    throw new TypeError(
      `不支持的事件名「${String(event)}」（可用事件见 doc/extensions.md）`,
    );
  }
  const list = draft.handlers.observations.get(event) ?? [];
  list.push(handler as ObservationHandler);
  draft.handlers.observations.set(event, list);
}

function assertDraftOpen(draft: ExtensionDraft): void {
  if (draft.sealed) {
    throw new Error(
      "扩展初始化已经结束，不能再调用 registerTool / on / registerCommand",
    );
  }
}

function registerToolInDraft(draft: ExtensionDraft, value: unknown): void {
  assertDraftOpen(draft);
  const tool = normalizeTool(value);
  if (draft.tools.has(tool.name)) {
    throw new Error(`扩展内工具名「${tool.name}」重复`);
  }
  draft.tools.set(tool.name, tool);
}

function registerCommandInDraft(draft: ExtensionDraft, value: unknown): void {
  assertDraftOpen(draft);
  const command = normalizeCommand(value);
  const keys = [command.name, ...(command.aliases ?? [])];
  for (const key of keys) {
    if (draft.commandKeys.has(key)) {
      throw new Error(`扩展内命令名或别名「${key}」重复`);
    }
  }
  for (const key of keys) draft.commandKeys.add(key);
  draft.commands.set(command.name, command);
}

function createApi(
  record: ExtensionRecord,
  draft: ExtensionDraft,
): ExtensionApi {
  const api = {
    name: record.id,
    registerTool(tool: ExtensionTool) {
      registerToolInDraft(draft, tool);
    },
    registerCommand(command: ExtensionCommand) {
      registerCommandInDraft(draft, command);
    },
    on(event: string, handler: unknown) {
      assertDraftOpen(draft);
      addHandler(draft, event, handler);
    },
  };
  return Object.freeze(api) as ExtensionApi;
}

// ------------------------------------------------------------
// 宿主
// ------------------------------------------------------------

export type CreateExtensionHostOptions = {
  root: string;
  sessionId: string;
  cwd: string;
  /** 测试注入；生产从 root 读磁盘 */
  loadResult?: ExtensionLoadResult;
  /** 这些文件名不加载（来自 `<数据根>/extensions.json` 的 disabled 名单） */
  disabled?: readonly string[];
};

export class ExtensionHost {
  readonly root: string;
  readonly sessionId: string;
  readonly cwd: string;
  private readonly records: ExtensionRecord[] = [];
  private readonly pending: Array<{
    record: ExtensionRecord;
    factory: ExtensionFactory;
  }> = [];
  private readonly diagnostics: ExtensionDiagnostic[] = [];
  private readonly diagnosticKeys = new Set<string>();
  private readonly warnedKeys = new Set<string>();

  constructor(options: CreateExtensionHostOptions) {
    this.root = options.root;
    this.sessionId = options.sessionId;
    this.cwd = options.cwd;
    if (!options.loadResult) return;
    for (const diagnostic of options.loadResult.diagnostics) {
      this.addDiagnostic(diagnostic.extension, diagnostic.message);
    }
    for (const candidate of options.loadResult.candidates) {
      const record = createRecord(
        candidate.id,
        candidate.file,
        candidate.error,
      );
      this.records.push(record);
      if (candidate.factory) {
        this.pending.push({ record, factory: candidate.factory });
      }
    }
  }

  /** 逐个运行工厂；失败只影响该扩展。调用方应只调用一次（createExtensionHost 负责）。 */
  async initialize(): Promise<void> {
    for (const { record, factory } of this.pending) {
      await this.initializeOne(record, factory);
    }
    this.pending.length = 0;
  }

  private async initializeOne(
    record: ExtensionRecord,
    factory: ExtensionFactory,
  ): Promise<void> {
    const draft = createDraft(record);
    try {
      await factory(createApi(record, draft));
    } catch (error) {
      draft.sealed = true;
      this.failRecord(record, errorMessage(error));
      return;
    }
    draft.sealed = true;
    try {
      this.assertNoCrossConflicts(record, draft);
    } catch (error) {
      this.failRecord(record, errorMessage(error));
      return;
    }
    record.tools = draft.tools;
    record.commands = draft.commands;
    record.commandKeys = draft.commandKeys;
    record.handlers = draft.handlers;
    record.status = "active";
    record.error = null;
  }

  private failRecord(record: ExtensionRecord, message: string): void {
    record.status = "failed";
    record.error = message;
    this.addDiagnostic(record.id, `扩展初始化失败：${message}`);
  }

  private assertNoCrossConflicts(
    record: ExtensionRecord,
    draft: ExtensionDraft,
  ): void {
    for (const other of this.records) {
      if (other === record || other.status !== "active") continue;
      for (const name of draft.tools.keys()) {
        if (other.tools.has(name)) {
          throw new Error(`工具名「${name}」已被扩展「${other.id}」注册`);
        }
      }
      for (const key of draft.commandKeys) {
        if (other.commandKeys.has(key)) {
          throw new Error(`命令名或别名「${key}」已被扩展「${other.id}」注册`);
        }
      }
    }
  }

  private addDiagnostic(extension: string, message: string): void {
    const key = `${extension}\0${message}`;
    if (this.diagnosticKeys.has(key)) return;
    this.diagnosticKeys.add(key);
    this.diagnostics.push({ extension, message });
    if (!this.warnedKeys.has(key)) {
      this.warnedKeys.add(key);
      console.warn(`[extension] ${extension}：${message}`);
    }
  }

  /** 非异常诊断（例如工具撞内置被跳过）；不进错误计数 */
  reportDiagnostic(extensionId: string, message: string): void {
    this.addDiagnostic(extensionId, message);
  }

  /** 运行时错误：累计次数、更新 lastError，并留下诊断 */
  reportError(extensionId: string, message: string): void {
    const record = this.records.find((item) => item.id === extensionId);
    if (record) {
      record.errors += 1;
      record.lastError = message;
    }
    this.addDiagnostic(extensionId, message);
  }

  snapshot(): ExtensionSnapshot {
    return {
      root: this.root,
      extensions: this.records.map(toStatus),
      diagnostics: this.diagnostics.map((diagnostic) => ({ ...diagnostic })),
    };
  }

  extensionTools(): ExtensionToolEntry[] {
    return activeRecords(this.records).flatMap((record) =>
      [...record.tools.values()].map((tool) => ({
        extensionId: record.id,
        file: record.file,
        tool,
      })),
    );
  }

  extensionCommands(): ExtensionCommandEntry[] {
    return activeRecords(this.records).flatMap((record) =>
      [...record.commands.values()].map((command) => ({
        extensionId: record.id,
        file: record.file,
        command,
      })),
    );
  }

  async runToolCall(input: {
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<ToolCallHookOutcome> {
    let current = safeSnapshot(input.args);
    let rewritten = false;
    let reason: string | undefined;

    for (const record of activeRecords(this.records)) {
      for (const handler of record.handlers.toolCall) {
        let result: ToolCallResult;
        try {
          result = await handler({
            toolCallId: input.toolCallId,
            toolName: input.toolName,
            args: safeSnapshot(current),
            sessionId: this.sessionId,
            cwd: this.cwd,
            ...(input.signal ? { signal: input.signal } : {}),
          });
        } catch (error) {
          return failToolCall(
            this,
            record,
            `tool_call 处理失败：${errorMessage(error)}`,
          );
        }
        if (result === undefined) continue;
        const next = readToolCallResult(result);
        if (!next) {
          return failToolCall(
            this,
            record,
            "tool_call 返回了不支持的结果（需要 void / block / rewrite）",
          );
        }
        if (next.action === "block") {
          return {
            action: "block",
            reason: prefixReason(record.id, next.reason),
          };
        }
        if (next.action === "rewrite") {
          current = next.args;
          rewritten = true;
          reason = next.reason
            ? prefixReason(record.id, next.reason)
            : `扩展「${record.id}」改写了工具参数`;
        }
      }
    }
    return rewritten
      ? {
          action: "continue",
          args: current,
          rewritten: true,
          ...(reason ? { reason } : {}),
        }
      : { action: "continue", args: input.args, rewritten: false };
  }

  async runToolResult(input: {
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    result: ToolResult;
    signal?: AbortSignal;
  }): Promise<ToolResult> {
    let current = cloneToolResult(input.result);
    for (const record of activeRecords(this.records)) {
      for (const handler of record.handlers.toolResult) {
        let patch: ToolResultPatch | void;
        try {
          patch = await handler({
            toolCallId: input.toolCallId,
            toolName: input.toolName,
            args: safeSnapshot(input.args),
            result: cloneToolResult(current),
            sessionId: this.sessionId,
            cwd: this.cwd,
            ...(input.signal ? { signal: input.signal } : {}),
          });
        } catch (error) {
          this.reportError(
            record.id,
            `tool_result 处理失败：${errorMessage(error)}`,
          );
          continue;
        }
        if (patch === undefined) continue;
        if (!isToolResultPatch(patch)) {
          this.reportError(
            record.id,
            "tool_result 返回了不支持的形状（只能返回 content / details）",
          );
          continue;
        }
        current = applyToolResultPatch(current, patch);
      }
    }
    return current;
  }

  async runBeforeAgentStart(input: {
    systemPrompt: string;
    messages: Parameters<BeforeAgentStartHandler>[0]["messages"];
    userText: string;
  }): Promise<BeforeAgentStartOutcome> {
    let running = input.systemPrompt;
    const contributions = new Map<string, BeforeAgentStartContribution>();
    for (const record of activeRecords(this.records)) {
      for (const handler of record.handlers.beforeAgentStart) {
        let result: BeforeAgentStartResult;
        try {
          result = await handler({
            systemPrompt: running,
            messages: [...input.messages],
            userText: input.userText,
            sessionId: this.sessionId,
            cwd: this.cwd,
          });
        } catch (error) {
          this.reportError(
            record.id,
            `before_agent_start 处理失败：${errorMessage(error)}`,
          );
          continue;
        }
        if (result === undefined) continue;
        if (!isRecord(result)) {
          this.reportError(
            record.id,
            "before_agent_start 返回了不支持的形状（只能返回 systemPromptAppend）",
          );
          continue;
        }
        if (
          result.systemPromptAppend !== undefined &&
          typeof result.systemPromptAppend !== "string"
        ) {
          this.reportError(
            record.id,
            "before_agent_start 的 systemPromptAppend 必须是字符串",
          );
          continue;
        }
        const append = result.systemPromptAppend;
        if (typeof append !== "string" || append.length === 0) continue;
        running = `${running}\n${append}`;
        const existing = contributions.get(record.id);
        if (existing) {
          existing.text = `${existing.text}\n${append}`;
        } else {
          contributions.set(record.id, {
            extensionId: record.id,
            file: record.file,
            text: append,
          });
        }
      }
    }
    return {
      systemPrompt: running,
      contributions: [...contributions.values()],
    };
  }

  /** 只读观察事件：同步调用、不 await；抛错 / reject 都只记诊断 */
  notifyObservation(event: AgentEvent): void {
    if (!isObservationEventName(event.type)) return;
    for (const record of activeRecords(this.records)) {
      const handlers = record.handlers.observations.get(event.type);
      if (!handlers) continue;
      for (const handler of handlers) {
        this.invokeObservationHandler({
          record,
          event,
          eventName: event.type,
          handler,
        });
      }
    }
  }

  private invokeObservationHandler(input: {
    record: ExtensionRecord;
    event: AgentEvent;
    eventName: ObservationEventName;
    handler: ObservationHandler;
  }): void {
    const { record, event, eventName, handler } = input;
    const payload = {
      ...event,
      sessionId: this.sessionId,
      cwd: this.cwd,
    } as ObservationEvent;
    const failure = (error: unknown) =>
      this.reportError(
        record.id,
        `事件 ${eventName} 处理失败：${errorMessage(error)}`,
      );
    try {
      const returned = handler(payload);
      if (returned && typeof returned.then === "function") {
        void returned.then(undefined, failure);
      }
    } catch (error) {
      failure(error);
    }
  }
}

function createRecord(
  id: string,
  file: string,
  loadError?: string,
): ExtensionRecord {
  return {
    id,
    file,
    status: "failed",
    error: loadError ?? null,
    tools: new Map(),
    commands: new Map(),
    commandKeys: new Set(),
    handlers: emptyHandlers(),
    errors: 0,
    lastError: null,
  };
}

function createDraft(record: ExtensionRecord): ExtensionDraft {
  return {
    id: record.id,
    file: record.file,
    tools: new Map(),
    commands: new Map(),
    commandKeys: new Set(),
    handlers: emptyHandlers(),
    sealed: false,
  };
}

function activeRecords(records: ExtensionRecord[]): ExtensionRecord[] {
  return records.filter((record) => record.status === "active");
}

function toStatus(record: ExtensionRecord): ExtensionStatus {
  return {
    id: record.id,
    file: record.file,
    status: record.status,
    error: record.error,
    tools: [...record.tools.keys()],
    commands: [...record.commands.keys()],
    toolCallHandlers: record.handlers.toolCall.length,
    errors: record.errors,
    lastError: record.lastError,
  };
}

function failToolCall(
  host: ExtensionHost,
  record: ExtensionRecord,
  message: string,
): ToolCallHookOutcome {
  host.reportError(record.id, message);
  return {
    action: "block",
    reason: prefixReason(record.id, message),
  };
}

function readToolCallResult(value: unknown):
  | { action: "block"; reason: string }
  | {
      action: "rewrite";
      args: Record<string, unknown>;
      reason?: string;
    }
  | null {
  if (!isRecord(value)) return null;
  if (value.action === "block") {
    if (typeof value.reason !== "string" || value.reason.trim().length === 0) {
      return null;
    }
    return { action: "block", reason: value.reason };
  }
  if (value.action !== "rewrite") return null;
  if (!isRecord(value.args)) return null;
  if (value.reason !== undefined && typeof value.reason !== "string")
    return null;
  let args: Record<string, unknown>;
  try {
    args = snapshotRecord(value.args);
  } catch {
    return null;
  }
  return {
    action: "rewrite",
    args,
    ...(value.reason !== undefined ? { reason: value.reason } : {}),
  };
}

function safeSnapshot(value: Record<string, unknown>): Record<string, unknown> {
  try {
    return snapshotRecord(value);
  } catch {
    return { ...value };
  }
}

function cloneTextBlocks(result: ToolResult): ToolResult {
  return {
    ...result,
    content: result.content.map((block) => ({ ...block })),
  };
}

function cloneToolResult(result: ToolResult): ToolResult {
  return cloneTextBlocks(result);
}

function isToolResultPatch(value: unknown): value is ToolResultPatch {
  if (!isRecord(value)) return false;
  for (const key of Object.keys(value)) {
    if (key !== "content" && key !== "details") return false;
  }
  if (value.content !== undefined) {
    if (!Array.isArray(value.content)) return false;
    for (const block of value.content) {
      if (
        !isRecord(block) ||
        block.type !== "text" ||
        typeof block.text !== "string"
      ) {
        return false;
      }
    }
  }
  return true;
}

function applyToolResultPatch(
  result: ToolResult,
  patch: ToolResultPatch,
): ToolResult {
  let next: ToolResult = result;
  if (patch.content !== undefined) {
    next = {
      ...next,
      content: patch.content.map((block) => ({ ...block })),
    };
  }
  if (Object.prototype.hasOwnProperty.call(patch, "details")) {
    next = { ...next, details: patch.details };
  }
  return next;
}

/** 创建并初始化宿主。加载 / 工厂的异常都应只变成诊断，不因扩展抛给调用方。 */
export async function createExtensionHost(
  options: CreateExtensionHostOptions,
): Promise<ExtensionHost> {
  let loadResult = options.loadResult;
  if (!loadResult) {
    try {
      loadResult = await loadExtensions(options.root, {
        disabled: options.disabled,
      });
    } catch (error) {
      return fallbackHost(
        options,
        `加载扩展目录时出现意外：${errorMessage(error)}`,
      );
    }
  }
  const host = new ExtensionHost({ ...options, loadResult });
  await host.initialize();
  return host;
}

/** 宿主创建出现意料之外的异常时，用空宿主继续，并留下诊断 */
export function fallbackHost(
  options: Omit<CreateExtensionHostOptions, "loadResult">,
  message: string,
): ExtensionHost {
  const host = new ExtensionHost(options);
  host.reportDiagnostic("host", message);
  return host;
}
