// ============================================================
// lib/mcp/status —— 「MCP 现在什么状态」的**唯一**渲染处（`/mcp` 与 `mcp_status` 共用）
// ============================================================
// 为什么要有这个模块（C82，2026-12-03 真机事故）：
// 用户在真会话里问「帮我看一下 mcp 的状态」，模型**没有任何东西可查** —— 于是跑去翻
// Claude Code / VS Code / Copilot 的配置文件，最后答「这台机器上几乎没有 MCP 在运行」。
// 根因不是它不听话，是它**没有能回答这个问题的手**：配置在数据根、工作空间之外，
// 文件工具读不到；状态只有用户敲 `/mcp` 才看得见。
//
// 所以修法是**给工具**，不是给劝告：
//   · `mcp_status` 随每一次请求进工具列表（0 台时也进）⇒ 被问状态时直接调它，拿到真状态
//   · 能力靠 `description` 承载（抄 DSH 的 `mcp_connector_status`：它也不靠散文）
//   · 系统提示词**一个字都不加** —— 那里只留"不点名工具"的通用规矩（C34 判据）
//
// 为什么两处共用一份文字：各写一份必然分叉，分叉之后**用户看到的和模型看到的不是一回事**
// —— 排障时两边互相打脸，而且没人会发现自己看到的是旧的那份。
// ============================================================

import { text } from "../../message";
import type { RegisteredTool, ToolAnnotations } from "../../tools/types";
import type { ToolResult } from "../../types";
import type { McpConfigProblem } from "../config";
import { describeState, type McpServerState } from "../manager";
import type { McpToolProblem } from "../tools";

/** 一台 server 给界面/提示词/工具看的读数（不含连接对象本身） */
export type McpServerReadout = {
  name: string;
  state: McpServerState;
  toolCount: number;
  /** 没批准就是 false（界面该显示"待启用"） */
  approved: boolean;
  /**
   * 一句"这台是干什么的"：配置的 `description` 优先，server 自己 `initialize`
   * 里的 `instructions` 兜底（见 `lib/mcp/manager` 的 `summary`）。
   */
  description?: string;
  lastError?: string;
};

export type McpStatusInput = {
  servers: readonly McpServerReadout[];
  problems: ReadonlyArray<McpConfigProblem | McpToolProblem>;
  /** 配置文件位置由调用方给（测试要用临时路径，不碰用户真配置） */
  configPath: string;
};

/** 命令的用法行（`/mcp` 的正文和它的错误提示都要用，只写一份） */
export const MCP_USAGE =
  "用法：`/mcp`（列表）· `/mcp approve <别名>`（启用）· `/mcp reconnect <别名>`（重连）";

/** `/mcp` 与 `mcp_status` 共用的正文（两个调用方**都必须**走它） */
export function renderMcpStatus(input: McpStatusInput): string {
  const { servers, problems, configPath } = input;

  // 0 台：说清"没配"、"配在哪"、"改完怎么生效" —— 这三句正好是用户下一步要的
  if (servers.length === 0) {
    return [
      "MCP：0 台（还没有配置任何 server）",
      "",
      `配置写在 ${configPath}；改完敲 \`/reload\` 生效（不用重启）。`,
    ].join("\n");
  }

  const approved = servers.filter((server) => server.approved);
  const lines = [
    `MCP：${servers.length} 台（已启用 ${approved.length} / 待批准 ${
      servers.length - approved.length
    }）`,
    "",
    ...servers.map(describeServer),
  ];

  if (problems.length > 0) {
    lines.push("", `配置问题 ${problems.length} 条：`);
    for (const problem of problems) {
      lines.push(`  · ${whereOf(problem)}：${problem.message}`);
    }
  }

  lines.push("", MCP_USAGE);
  return lines.join("\n");
}

/** 一台一行：名字 · 状态 · 工具数；待批准的把下一步直接写出来 */
function describeServer(server: McpServerReadout): string {
  if (!server.approved) {
    return `  ⏸ ${server.name}：还没批准 · 未启用 ← 敲 \`/mcp approve ${server.name}\``;
  }
  // ⚠️ `idle` 在这里的含义是"刚被踢了一脚、连接还没开始翻页"（`/mcp` 自己就
  // 踢了它一脚，见 manager.snapshot）。直接照抄状态词会说成"还没开始连"，
  // 用户刚敲完 approve 看到这句会以为没生效 —— 说"准备连接中"才是实情。
  const state =
    server.state === "idle"
      ? "准备连接中（再敲一次看进展）"
      : describeState(server.state);
  const tools = `${server.toolCount} 把工具`;
  const error = server.lastError ? ` · ${server.lastError}` : "";
  return `  ${server.state === "ready" ? "✅" : "…"} ${server.name}：${state} · ${tools}${error}`;
}

/** 问题出在哪：配置文件级 / 某一台（两种 problem 形状不同，收窄在这里） */
function whereOf(problem: McpConfigProblem | McpToolProblem): string {
  if (!("scope" in problem)) return problem.server;
  return problem.scope === "file" ? "配置文件" : (problem.server ?? "某一台");
}

/**
 * `mcp_status` —— 模型自己查状态的那只手。
 *
 * 为什么 `description` 写这么细：模型**只会照着这里的话行动**（系统提示词里
 * 关于 MCP 一个字都没有）。所以四件事必须在这里说全：查什么、配置在哪、
 * 只读、以及"没启用时改不了、要让用户敲 `/mcp approve`"。
 */
export function createMcpStatusTool(options: {
  /** 现取文本（执行时再取：请求开始时是 `connecting`，执行时可能已 `ready`） */
  read: () => string;
  configPath: string;
}): RegisteredTool {
  const annotations: ToolAnnotations = {
    // 只读 ⇒ 审批层不问人（E5 的判据：只有明确 true 才放行）
    readOnlyHint: true,
  };

  return {
    name: "mcp_status",
    description: [
      "查看 MCP（Model Context Protocol，模型上下文协议）server 的连接状态：",
      "每台是否已启用、连没连上、有几把工具，以及配置有没有问题。",
      `配置文件在 \`${options.configPath}\`（工作空间之外）；本工具只读，不连接也不修改任何东西。`,
      "某台没启用时要让用户先敲 `/mcp approve <别名>` —— 你不能替他批准。",
    ].join("\n"),
    parameters: { type: "object", properties: {}, additionalProperties: false },
    annotations,

    async execute(): Promise<ToolResult> {
      return { content: [text(options.read())] };
    },
  };
}
