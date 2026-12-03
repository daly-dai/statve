// ============================================================
// lib/commands/mcp —— `/mcp`：看有哪几台 server、启用一台、重连一台（第 6 步）
// ============================================================
// 为什么先做**纯文本命令**而不是等界面：没有 UI 时，用户"启用一台 server"
// 完全没有入口（只能写代码调 approve）。命令是一个今天就能用的通路，
// 而且界面做出来之后它仍然是"不打开页面也能排障"的那条路。
//
// 分工（与 `/reload` 划清）：
//   · 改了 `mcp.json`（加/删/改配置）→ `/reload`（重读文件）
//   · 没批准想启用 → `/mcp approve <别名>`
//   · 连接卡死想重开 → `/mcp reconnect <别名>`
//
// ⚠️ `/mcp approve` **就是那次"同意"的执行者**：规范要求的那次同意
// （显示完整命令 / 标危险 / 可取消）在界面上还没做；在那之前，这里的输出
// 至少把"启用的是哪一台、跑的是什么命令"一起打出来，别让人盲批。
// ============================================================

import type { SlashCommand } from "../types";
import { describeState } from "../../mcp/manager";
import { defaultMcpConfigPath, getMcpHost } from "../../mcp/runtime";
import type { McpServerReadout } from "../../mcp/runtime";
import type { McpConfigProblem, McpServerConfig } from "../../mcp/config";
import type { McpToolProblem } from "../../mcp/tools";

/** 命令真正用到的宿主能力（收窄到这几项，测试才好注入假宿主） */
export type McpCommandHost = {
  servers: readonly McpServerConfig[];
  approve(serverName: string): void;
  manager: { reconnect(serverName: string): boolean };
  toolsForRequest(messages: readonly []): {
    servers: McpServerReadout[];
    problems: Array<McpConfigProblem | McpToolProblem>;
  };
};

const USAGE =
  "用法：`/mcp`（列表）· `/mcp approve <别名>`（启用）· `/mcp reconnect <别名>`（重连）";

export function createMcpCommand(options?: {
  host?: () => McpCommandHost;
}): SlashCommand {
  const hostOf = options?.host ?? (() => getMcpHost());

  return {
    name: "mcp",
    description: "看 MCP server 状态 / 启用一台 / 重连一台",
    source: "builtin",
    supportsInlineArgs: true,
    inputHint: "approve <别名> | reconnect <别名>",
    handler(invocation) {
      const words = invocation.rawInput.trim().split(/\s+/).filter(Boolean);
      const host = hostOf();

      if (words.length === 0) return list(host);

      const [action, name] = words;
      if (words.length !== 2) return usageError(`/mcp ${words.join(" ")}`);
      if (action === "approve") return approve(host, name);
      if (action === "reconnect") return reconnect(host, name);
      return usageError(`/mcp ${words.join(" ")}`);
    },
  };
}

type CommandResult = ReturnType<SlashCommand["handler"]>;

/** `/mcp` —— 列出来 */
function list(host: McpCommandHost): CommandResult {
  const request = host.toolsForRequest([]);
  const approved = request.servers.filter((server) => server.approved);

  if (request.servers.length === 0) {
    return {
      kind: "success",
      text: [
        "MCP：0 台（还没有配置任何 server）",
        "",
        `配置写在 ${defaultMcpConfigPath()}；改完敲 \`/reload\` 生效（不用重启）。`,
      ].join("\n"),
    };
  }

  const lines = [
    `MCP：${request.servers.length} 台（已启用 ${approved.length} / 待批准 ${
      request.servers.length - approved.length
    }）`,
    "",
    ...request.servers.map(describeServer),
  ];

  if (request.problems.length > 0) {
    lines.push("", `配置问题 ${request.problems.length} 条：`);
    for (const problem of request.problems) {
      lines.push(`  · ${whereOf(problem)}：${problem.message}`);
    }
  }

  lines.push("", USAGE);
  return { kind: "success", text: lines.join("\n") };
}

/** 问题出在哪：配置文件级 / 某一台（两种 problem 形状不同，收窄在这里） */
function whereOf(problem: McpConfigProblem | McpToolProblem): string {
  if (!("scope" in problem)) return problem.server;
  return problem.scope === "file" ? "配置文件" : (problem.server ?? "某一台");
}

/** 一台一行：名字 · 状态 · 工具数；待批准的把下一步直接写出来 */
function describeServer(server: McpServerReadout): string {
  if (!server.approved) {
    return `  ⏸ ${server.name}：还没批准 · 未启用 ← 敲 \`/mcp approve ${server.name}\``;
  }
  // ⚠️ `idle` 在这里的含义是"刚被踢了一脚、连接还没开始翻页"（本命令自己就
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

/** `/mcp approve <别名>` —— 启用一台（= 那次"同意"的落地点） */
function approve(host: McpCommandHost, name: string): CommandResult {
  const server = host.servers.find((item) => item.name === name);
  if (!server) return unknownServer(host, name);

  const readout = host
    .toolsForRequest([])
    .servers.find((item) => item.name === name);
  if (readout?.approved) {
    return {
      kind: "success",
      text: `「${name}」已经是启用状态（${describeState(readout.state)}）。`,
    };
  }

  // 让人看见自己批准了什么：完整命令 + 参数。规范要的"标危险"在界面上还没做，
  // 至少这里不许盲批。
  const command = [server.command, ...server.args].join(" ");
  host.approve(name);
  return {
    kind: "success",
    text: [
      `已批准「${name}」，正在连接…（用 \`/mcp\` 看状态）`,
      `它跑的是：${command}`,
    ].join("\n"),
  };
}

/** `/mcp reconnect <别名>` —— 关掉重开（连接卡死时用） */
function reconnect(host: McpCommandHost, name: string): CommandResult {
  const server = host.servers.find((item) => item.name === name);
  if (!server) return unknownServer(host, name);

  const readout = host
    .toolsForRequest([])
    .servers.find((item) => item.name === name);
  if (readout && !readout.approved) {
    return {
      kind: "error",
      text: `「${name}」还没批准，重连不会替它放行 —— 先敲 \`/mcp approve ${name}\`。`,
    };
  }

  if (!host.manager.reconnect(name)) {
    return { kind: "error", text: `「${name}」重连失败（宿主可能正在重载）。` };
  }
  return {
    kind: "success",
    text: `已重连「${name}」，正在连接…（用 \`/mcp\` 看状态）`,
  };
}

function unknownServer(host: McpCommandHost, name: string): CommandResult {
  const configured = host.servers.map((server) => server.name);
  return {
    kind: "error",
    text:
      configured.length === 0
        ? `配置里没有叫「${name}」的 server —— 现在一台都没配（${defaultMcpConfigPath()}）。`
        : `配置里没有叫「${name}」的 server。现有：${configured.join(" / ")}`,
  };
}

function usageError(got: string): CommandResult {
  return { kind: "error", text: `不认识的参数：\`${got}\`\n${USAGE}` };
}
