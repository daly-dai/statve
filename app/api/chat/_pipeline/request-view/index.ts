// ============================================================
// request-view —— 装配"这一代给模型的东西"，并折成「请求」观察页的数据
// ============================================================
// 两个导出：
//   · `prepareModelRequest`：**唯一装配点**（C87 详案 §4.2）。pipeline、`/api/tools`、
//     `/api/request` 都调它 —— 观察页的价值是"看到的就是真的"，三处各写一份必然漂。
//   · `describeRequest`：在它之上补元数据 + 上下文摘要（不另外装配）。
//
// ⚠️ 这里**不落盘**（C87 第一版只显示最新版；多版本是 C71 的事）。
// ⚠️ 这里**不等 MCP 连接**：pipeline 会 `waitForConnected` 最多 20s 再算工具；
//    观察页不等 —— 正在连的 server 状态如实显示，工具清单可能比"真发出去时"少。
//
// 顺序必须与 pipeline 一致：buildContext → 建注册表 → 算 MCP 工具 → 读记忆 → 装提示词。
// 有任何一步调换，观察页就可能与真实请求不同。
// ============================================================

import { createHash } from "node:crypto";
import type { AgentMessage } from "@/lib/types";
import type { JsonlSessionStore } from "@/lib/session";
import type { Skill, SkillDiagnostic } from "@/lib/skill";
import type { ToolContext, ToolRegistry } from "@/lib/tools";
import type { TraceRecorder } from "@/lib/trace";
import type { ApprovalMode } from "@/lib/approval-mode";
import { buildSkillCatalog, loadSkills, messageText } from "@/lib";
import { buildCodemodeCatalog } from "@/lib/codemode";
import {
  getMcpHost,
  type McpHost,
  type McpRequestTools,
} from "@/lib/mcp/runtime";
import { renderMcpServersSection } from "@/lib/mcp/prompt";
import {
  readWorkspaceMemory,
  renderWorkspaceMemorySection,
  type WorkspaceMemory,
} from "@/app/lib/workspace-memory";
import type {
  RequestContextItem,
  RequestModelInfo,
  RequestToolView,
  RequestView,
} from "@/app/lib/request-view";
import {
  buildSystemPrompt,
  buildSystemPromptBlocks,
  type BuildSystemPromptInput,
  type PromptBlock,
} from "../prompt";
import { createPipelineTools } from "../tools";
import type { StreamFrame } from "../frames";
import { computeContextPressure } from "../context";
import {
  applyBeforeAgentStart,
  registerExtensionTools,
  type RegisteredExtensionTool,
} from "../extensions";
import {
  getOrCreateExtensionHost,
  type ExtensionDiagnostic,
  type ExtensionHost,
} from "@/lib/extensions";

/** 装配出来的"这一代"：pipeline 直接拿去跑，观察页拿去展示 */
export type PreparedModelRequest = {
  context: AgentMessage[];
  toolRegistry: ToolRegistry;
  mcp: McpRequestTools;
  workspaceMemory: WorkspaceMemory;
  promptInput: BuildSystemPromptInput;
  blocks: PromptBlock[];
  systemPrompt: string;
  extensionHost: ExtensionHost;
  extensionDiagnostics: ExtensionDiagnostic[];
  /** 真正注册进工具表的扩展工具（撞名的扩展工具被跳过，不算） */
  registeredExtensionTools: RegisteredExtensionTool[];
};

/**
 * 装配"这一代给模型的东西"（C87 详案 §4.2 的唯一装配点）。
 *
 * ⚠️ 调用方负责"前戏"：落盘用户消息、技能手势注入（有副作用，观察页绝不能做）。
 * ⚠️ 是否等 MCP 连接由调用方决定（pipeline 等、观察页不等）—— 这里只算。
 */
export async function prepareModelRequest(input: {
  toolContext: ToolContext;
  store: JsonlSessionStore;
  skills: Skill[];
  diagnostics: SkillDiagnostic[];
  /** 只用到 `runId`（`ask_user_question` 的挂起问答按它找回）——同 `/api/tools` 的探测理由 */
  recorder: Pick<TraceRecorder, "runId">;
  send: (frame: StreamFrame) => void;
  /** 测试注入；缺省走进程级单例 */
  host?: Pick<McpHost, "toolsForRequest">;
  /** 测试注入；缺省按 sessionId 取 / 建会话宿主 */
  extensionHost?: ExtensionHost;
  /** 触发这次 run 的用户输入；观察接口缺省取上下文最后一条 user 消息 */
  userText?: string;
}): Promise<PreparedModelRequest> {
  const context = input.store.buildContext();
  const extensionHost =
    input.extensionHost ??
    (await getOrCreateExtensionHost({
      sessionId: input.store.getSessionId(),
      cwd: input.toolContext.workspaceRoot,
    }));

  const toolRegistry = createPipelineTools({
    toolContext: input.toolContext,
    store: input.store,
    recorder: input.recorder,
    send: input.send,
  });

  const host = input.host ?? getMcpHost();
  // 和 pipeline 同一步、同一份入参（`buildContext()` 决定激活重放）。
  // C69：codemode 目录在**执行时**从同一个注册表现读（`allTools()` 含隐藏工具），
  // 所以运行期 `mcp_connect` 连上的工具也能被脚本看到；装配点仍然只有这一个。
  const mcp = host.toolsForRequest(context, {
    onActivate: (tool) => toolRegistry.register(tool),
    onHidden: (tool) => toolRegistry.register(tool, { visible: false }),
    getCodemodeCatalog: () => buildCodemodeCatalog(toolRegistry.allTools()),
  });
  for (const tool of mcp.hiddenTools) {
    toolRegistry.register(tool, { visible: false });
  }
  for (const tool of mcp.tools) toolRegistry.register(tool);
  const registeredExtensionTools = registerExtensionTools(
    toolRegistry,
    extensionHost,
  );

  const workspaceMemory = await readWorkspaceMemory(
    input.toolContext.workspaceRoot,
  );

  const promptInput: BuildSystemPromptInput = {
    workspaceRoot: input.toolContext.workspaceRoot,
    skillCatalog: buildSkillCatalog(input.skills, input.diagnostics),
    toolGuidelines: toolRegistry.guidelines(),
    workspaceMemory: renderWorkspaceMemorySection(workspaceMemory),
    mcpServers: renderMcpServersSection(mcp.servers),
  };

  const baseBlocks = buildSystemPromptBlocks(promptInput);
  const basePrompt = buildSystemPrompt(promptInput);
  const prompt = await applyBeforeAgentStart({
    host: extensionHost,
    blocks: baseBlocks,
    systemPrompt: basePrompt,
    messages: context,
    userText: input.userText ?? latestUserText(context),
  });

  return {
    context,
    toolRegistry,
    mcp,
    workspaceMemory,
    promptInput,
    blocks: prompt.blocks,
    // 单独再算一次是**故意的**：它才是引擎真正拿到的那个字符串，
    // blocks 只是它的标注。两者不等时，这个调用点会最先暴露。
    systemPrompt: prompt.systemPrompt,
    extensionHost,
    extensionDiagnostics: extensionHost.snapshot().diagnostics,
    registeredExtensionTools,
  };
}

/**
 * 折成 `GET /api/request` 的响应（**现算**，不缓存、不落盘）。
 *
 * 调用方（route）负责定位会话、建 store / toolContext、选模型、读审批模式 ——
 * 那些事在 pipeline 的 route 壳里也各有各的位置，这里不重复。
 */
export async function describeRequest(params: {
  sessionId: string;
  store: JsonlSessionStore;
  toolContext: ToolContext;
  model: RequestModelInfo;
  approval: ApprovalMode;
  host?: Pick<McpHost, "toolsForRequest">;
  extensionHost?: ExtensionHost;
}): Promise<RequestView> {
  const { skills, diagnostics } = loadSkills(params.toolContext.skillsRoots);

  const prepared = await prepareModelRequest({
    toolContext: params.toolContext,
    store: params.store,
    skills,
    diagnostics,
    // 只读探测：不建真 recorder（否则每看一次就多一个空轨迹文件）——同 `/api/tools`
    recorder: { runId: `request-view_${Date.now()}` },
    send: () => {
      // 观察页不推流：装配阶段没有要推的副作用
    },
    ...(params.host ? { host: params.host } : {}),
    ...(params.extensionHost ? { extensionHost: params.extensionHost } : {}),
  });

  const items = prepared.context.map(toContextItem);
  const mcpNames = new Set(prepared.mcp.tools.map((tool) => tool.name));
  const extensionIds = new Map(
    prepared.registeredExtensionTools.map((tool) => [
      tool.name,
      tool.extensionId,
    ]),
  );
  const guidelines = guidelinesOf(prepared.toolRegistry);
  const definitions = prepared.toolRegistry.definitions();

  return {
    sessionId: params.sessionId,
    fetchedAt: Date.now(),
    workspaceRoot: params.toolContext.workspaceRoot,
    model: params.model,
    approval: { mode: params.approval },
    prompt: {
      text: prepared.systemPrompt,
      chars: prepared.systemPrompt.length,
      hash: hashOf(prepared.systemPrompt),
      blocks: prepared.blocks,
    },
    tools: {
      count: definitions.length,
      items: definitions.map((definition) =>
        toToolView({ definition, mcpNames, extensionIds, guidelines }),
      ),
    },
    context: {
      count: items.length,
      chars: items.reduce((sum, item) => sum + item.chars, 0),
      // 与 done 帧 / GET /api/chat 同一个算法（`computeContextPressure`）——
      // 不在这里另写一份估算，否则两个读数会漂
      pressure: computeContextPressure(params.store),
      history: params.store.stats(),
      compacted: items.some((item) => item.role === "compactionSummary"),
      items,
    },
    skills: {
      count: skills.length,
      items: skills.map((skill) => ({
        name: skill.name,
        description: skill.description,
        root: skill.root,
        modelInvocable: skill.modelInvocable,
      })),
      diagnostics,
    },
    memory: {
      path: prepared.workspaceMemory.path,
      present: prepared.workspaceMemory.text !== "",
      bytes: prepared.workspaceMemory.bytes,
      truncated: prepared.workspaceMemory.truncated,
      injectedChars: (prepared.promptInput.workspaceMemory ?? "").length,
    },
    mcp: {
      servers: prepared.mcp.servers,
      problems: prepared.mcp.problems.map((problem) =>
        "scope" in problem
          ? problem
          : {
              scope: "server" as const,
              server: problem.server,
              message: problem.message,
            },
      ),
      stale: prepared.mcp.stale,
    },
  };
}

/** 观察接口用：上下文里最后一条用户消息就是最近一次输入 */
function latestUserText(messages: AgentMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "user") return messageText(message);
  }
  return "";
}

// ------------------------------------------------------------
// 纯辅助
// ------------------------------------------------------------

/** 一条消息 → 摘要行（**绝不回全文**，见详案 §4.13） */
function toContextItem(
  message: AgentMessage,
  index: number,
): RequestContextItem {
  if (message.role === "compactionSummary") {
    // 摘要就是"模型看到的旧内容替代品"，给 80 字预览没有意义 ⇒ 给全文
    return {
      index,
      role: "compactionSummary",
      chars: message.summary.length,
      preview: previewOf(message.summary),
      sentToModel: true,
      summary: message.summary,
      tokensBefore: message.tokensBefore,
    };
  }

  if (message.role === "notice") {
    // 进历史、进界面，但适配器**跳过**（C85）⇒ 必须标出来，不许算进"发给了模型"
    return {
      index,
      role: "notice",
      source: `notice:${message.kind}`,
      chars: message.text.length,
      preview: previewOf(message.text),
      sentToModel: false,
    };
  }

  const body = messageText(message);
  const source = message.role === "user" ? message.source?.kind : undefined;
  return {
    index,
    role: message.role,
    ...(source ? { source } : {}),
    chars: body.length,
    preview: previewOf(body),
    sentToModel: true,
  };
}

/** 预览：80 字 + 省略号（只有它允许截断；`chars` 给真实长度） */
function previewOf(text: string): string {
  return text.length <= 80 ? text : `${text.slice(0, 80)}…`;
}

function toToolView(params: {
  definition: { name: string; description: string; parameters: unknown };
  mcpNames: Set<string>;
  extensionIds: Map<string, string>;
  guidelines: Map<string, string[]>;
}): RequestToolView {
  const { definition, mcpNames, extensionIds, guidelines } = params;
  const fromMcp = mcpNames.has(definition.name);
  const extensionId = fromMcp ? undefined : extensionIds.get(definition.name);
  const server = fromMcp ? serverOf(definition.name) : undefined;
  return {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    origin: toolOrigin({ fromMcp, extensionId }),
    ...(server ? { server } : {}),
    ...(extensionId ? { extensionId } : {}),
    guidelines: guidelines.get(definition.name) ?? [],
  };
}

function toolOrigin(input: {
  fromMcp: boolean;
  extensionId: string | undefined;
}): RequestToolView["origin"] {
  if (input.fromMcp) return "mcp";
  return input.extensionId ? "extension" : "builtin";
}

/** 工具名 → 它自己声明的规矩（一次收集，别在每把工具里重复扫） */
function guidelinesOf(registry: ToolRegistry): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const { name, text } of registry.guidelines()) {
    const list = grouped.get(name) ?? [];
    list.push(text);
    grouped.set(name, list);
  }
  return grouped;
}

/** `mcp__<别名>__<名>` → `<别名>`；宿主内置的 `mcp_*`（不是双下划线形态）没有别名 */
function serverOf(publicName: string): string | undefined {
  if (!publicName.startsWith("mcp__")) return undefined;
  const withoutPrefix = publicName.slice("mcp__".length);
  const separator = withoutPrefix.indexOf("__");
  return separator >= 0 ? withoutPrefix.slice(0, separator) : undefined;
}

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}
