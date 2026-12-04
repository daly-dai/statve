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
import {
  MCP_USAGE,
  renderMcpStatus,
  type McpServerReadout,
} from "../../mcp/status";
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

/**
 * `/mcp` —— 列出来。
 *
 * ⚠️ **文字不在这个文件里**：它和模型的 `mcp_status` 工具共用
 * `renderMcpStatus`（`lib/mcp/status`）。各写一份必然分叉，分叉之后用户看到的
 * 和模型看到的不是一回事 —— 排障时两边互相打脸。
 */
function list(host: McpCommandHost): CommandResult {
  const request = host.toolsForRequest([]);
  return {
    kind: "success",
    text: renderMcpStatus({
      servers: request.servers,
      problems: request.problems,
      configPath: defaultMcpConfigPath(),
    }),
  };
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
  return { kind: "error", text: `不认识的参数：\`${got}\`\n${MCP_USAGE}` };
}
