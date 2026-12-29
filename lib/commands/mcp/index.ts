// ============================================================
// lib/commands/mcp —— `/mcp`：只看状态（没有子命令）
// ============================================================
// ⚠️ 2026-12-04 两次删减，都是用户拍的：
//   ① `/mcp approve` —— 批准这道门整个去掉（配置即授权，见 `doc/plan/c83-mcp-trust.md` ⑦）
//   ② `/mcp reconnect` —— 用户原话「**reconnect 也没啥用的 咱们不是有 reload 吗**」
//
// 为什么删 reconnect 是对的：连接卡死和"配置改了"在用户眼里是同一件事 ——
// **要它重新来一次**。`/reload` 会 `resetMcpHost()`（丢掉宿主、关连接、按磁盘
// 内容重建），两条路它都覆盖，而且更彻底（重建还会重读配置）。留一个"单台重连"
// 只是多一个要解释的入口。
//
// ⚠️ **代价（诚实记）**：`/reload` 会重建**全部** server（每台都重起一次子进程）。
// 只有一台时无所谓；将来配了十几台、只想救卡住的那一台时，会想把它加回来。
// 那时候先问一句：是不是该让 `/reload` 支持只重连一台？
//
// 所以这个命令现在只做一件事：**列状态**（文字与模型的 `mcp_status` 同源）。
// ============================================================

import type { SlashCommand } from "../types";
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
  toolsForRequest(messages: readonly []): {
    servers: McpServerReadout[];
    problems: Array<McpConfigProblem | McpToolProblem>;
    /** 宿主已重载时是真 —— 渲染层要说明「这是旧快照」（P0-2） */
    stale?: boolean;
  };
};

export function createMcpCommand(options?: {
  /** 生产走 `getMcpHost()`；测试注入假宿主（那时这条真链路根本不会被调用） */
  host?: () => McpCommandHost;
}): SlashCommand {
  const hostOf = options?.host ?? (() => getMcpHost());

  return {
    name: "mcp",
    description: "看 MCP server 状态",
    source: "builtin",
    // C81：谁都不用 —— 宿主自己拿 MCP host，没 key / 没会话也能看状态
    requires: { session: false },
    // 不带参数：写参数就是用法错（下面 handler 直接判）
    supportsInlineArgs: false,
    handler(invocation) {
      const words = invocation.rawInput.trim().split(/\s+/).filter(Boolean);
      if (words.length > 0) return usageError(`/mcp ${words.join(" ")}`);
      return list(hostOf());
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
  // ⚠️ 产物是一条 **notice**（C85，2026-12-08）：它会作为一条消息落进会话，
  // 因为它内容长、要能回看、还要能换行显示 —— 底部那条 12.5px 的横幅装不下。
  // 内容仍然是 `renderMcpStatus` 的那一份（与模型的 `mcp_status` 同源）。
  return {
    kind: "notice",
    noticeKind: "mcp-status",
    text: renderMcpStatus({
      servers: request.servers,
      problems: request.problems,
      configPath: defaultMcpConfigPath(),
      ...(request.stale ? { stale: true } : {}),
    }),
  };
}

function usageError(got: string): CommandResult {
  return { kind: "error", text: `不认识的参数：\`${got}\`\n${MCP_USAGE}` };
}
