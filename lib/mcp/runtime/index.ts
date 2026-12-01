// ============================================================
// lib/mcp/runtime —— MCP 的"宿主"：配置 + 批准 + 常驻连接 + 每请求的工具集合
// ============================================================
// 为什么需要这一层：`manager` 持有的是**长命**的子进程，注册表却**每请求重建**
// （既有前提，不动）。所以要有一处把这两件事对上：
//   · 进程级：配置只读一次、连接只建一次（懒）、退出时收干净
//   · 请求级：从 `messages` 重放激活记录 ⇒ 算这一代到底给模型哪些工具
//
// ⚠️ **单例挂 `globalThis`**：Next dev 热重载会重新执行模块 —— 挂在模块变量里
// 会让旧 manager（和它的子进程）失去引用、收不干净。挂 globalThis 才能做到
// "热重载之后还是同一个 manager"。（生产环境只有一个实例，无所谓。）
//
// ⚠️ 暴露出去的只有两样东西：**这一代要注册的工具** 和 **读数**。连接、状态机、
// 抓取过程都留在里面 —— 装配层不该知道 `connecting` 这种词。
// ============================================================

import type { RegisteredTool } from "../../tools/types";
import { createToolSearchTool } from "../../tools/tool-search";
import { collectActivatedNames, pickActivated } from "../activation";
import {
  isApproved,
  loadApprovals,
  saveApproval,
  type Approvals,
} from "../approvals";
import {
  defaultMcpConfigPath,
  loadMcpConfig,
  type McpConfigProblem,
  type McpServerConfig,
} from "../config";
import {
  createMcpManager,
  type McpConnection,
  type McpEvent,
  type McpManager,
} from "../manager";
import { createStdioConnection } from "../manager/stdio";
import { createMcpTools, type McpToolProblem } from "../tools";
import type { ActivationMessage } from "../activation";

/** 一台 server 给界面/提示词看的读数（不含连接对象） */
export type McpServerReadout = {
  name: string;
  state: string;
  toolCount: number;
  /** 没批准就是 false（界面该显示"待启用"） */
  approved: boolean;
  lastError?: string;
};

export type McpRequestTools = {
  /** 这一代要注册进去的工具（`tool_search` + 激活过的远端工具） */
  tools: RegisteredTool[];
  servers: McpServerReadout[];
  problems: Array<McpConfigProblem | McpToolProblem>;
};

export type McpHost = {
  manager: McpManager;
  /** 配置 + 批准状态（进程级，只读一次） */
  servers: McpServerConfig[];
  approvals: Approvals;
  /** 每请求算一次：给哪些工具 */
  toolsForRequest(messages: readonly ActivationMessage[]): McpRequestTools;
  /** 批准一台（写记档 + 告诉 manager）—— 第 6 步的同意框调用它 */
  approve(serverName: string): void;
  dispose(): Promise<void>;
};

/** 记档文件的位置：与 `mcp.json` 同一层（`<数据根>/mcp-approvals.json`） */
export function defaultApprovalsPath(): string {
  const configPath = defaultMcpConfigPath();
  return configPath.replace(/mcp\.json$/, "mcp-approvals.json");
}

/**
 * 建一个宿主（测试直接调它；生产走 `getMcpHost` 的单例）。
 * 传进来的路径是为了让测试能用临时文件，不碰用户真配置。
 */
export function createMcpHost(options?: {
  configPath?: string;
  approvalsPath?: string;
  onEvent?: (event: McpEvent) => void;
  /** 起连接（测试注入假连接；生产默认官方 stdio） */
  connect?: (server: McpServerConfig) => Promise<McpConnection>;
}): McpHost {
  const configPath = options?.configPath ?? defaultMcpConfigPath();
  const approvalsPath = options?.approvalsPath ?? defaultApprovalsPath();

  const loaded = loadMcpConfig(configPath);
  const approvals = loadApprovals(approvalsPath);
  const servers = loaded.servers;

  // 只有"指纹对得上"的才算批准 —— 配置改一个参数就自动回到待批准
  const approvedNames = servers
    .filter((server) => isApproved(approvals, server))
    .map((server) => server.name);

  const manager = createMcpManager({
    servers,
    approved: approvedNames,
    connect: options?.connect ?? createStdioConnection,
    onEvent: options?.onEvent,
  });

  function toolsForRequest(
    messages: readonly ActivationMessage[],
  ): McpRequestTools {
    const snapshot = manager.snapshot();
    const problems: Array<McpConfigProblem | McpToolProblem> = [
      ...loaded.problems,
    ];

    const serversReadout = snapshot.map((runtime) => ({
      name: runtime.name,
      state: runtime.state,
      toolCount: runtime.tools.length,
      approved: runtime.state !== "pending" && runtime.state !== "stopped",
      lastError: runtime.lastError,
    }));

    const toolset = createMcpTools({
      servers: snapshot,
      callTool: manager.callTool,
    });
    problems.push(...toolset.problems);

    // MCP 工具一律 deferred（6.9-11）。`direct` 档留给"用户显式指定某台"，
    // 第一版没有这条路径 —— 所以这里没有 direct 分支。
    const activatedNames = collectActivatedNames(messages);
    const activated = pickActivated(toolset.tools, activatedNames);

    const tools: RegisteredTool[] = [...activated];
    if (toolset.tools.length > 0) {
      // 只有真有"要检索的工具"时才注册它 —— 否则提示词里多一把永远搜不到东西的工具
      tools.push(
        createToolSearchTool({
          tools: toolset.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            server: serverOfPublicName(tool.name),
          })),
        }),
      );
    }

    return { tools, servers: serversReadout, problems };
  }

  function approve(serverName: string): void {
    const target = servers.find((server) => server.name === serverName);
    if (!target) return;

    // 落盘 = "批准过"这件事的**唯一记录**（重启后仍然算）。剪枝也在里面。
    const kept = saveApproval({
      filePath: approvalsPath,
      approvals,
      server: target,
      configured: servers,
    });
    for (const key of Object.keys(approvals)) delete approvals[key];
    Object.assign(approvals, kept);

    manager.approve(serverName);
  }

  return {
    manager,
    servers,
    approvals,
    toolsForRequest,
    approve,
    dispose: () => manager.dispose(),
  };
}

/** 从公开名里取回别名 —— **只用于检索索引的分组**，不用于执行（执行走闭包） */
function serverOfPublicName(publicName: string): string {
  const withoutPrefix = publicName.startsWith("mcp__")
    ? publicName.slice("mcp__".length)
    : publicName;
  const separator = withoutPrefix.indexOf("__");
  return separator >= 0 ? withoutPrefix.slice(0, separator) : withoutPrefix;
}

// --- 单例（挂 globalThis，见文件头） ---
const GLOBAL_KEY = "__statveMcpHost";

type HostGlobal = typeof globalThis & { [GLOBAL_KEY]?: McpHost };

/** 拿当前进程的宿主（第一次调用时按配置建连接管理器） */
export function getMcpHost(): McpHost {
  const holder = globalThis as HostGlobal;
  holder[GLOBAL_KEY] ??= createMcpHost({
    // 日志一行一条：读数面板还没做（第 6 步），先让它能在 dev 终端里被看见
    onEvent: (event) =>
      console.log(`[mcp] ${event.kind} ${event.server} ${event.detail ?? ""}`),
  });
  return holder[GLOBAL_KEY];
}

/** 丢掉宿主并关掉所有连接（测试 / dev 重载用） */
export async function resetMcpHost(): Promise<void> {
  const holder = globalThis as HostGlobal;
  const host = holder[GLOBAL_KEY];
  if (!host) return;
  holder[GLOBAL_KEY] = undefined;
  await host.dispose();
}
