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

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RegisteredTool } from "../../tools/types";
import { createToolSearchTool } from "../../tools/tool-search";
import { config } from "../../config";
import { collectActivatedNames, pickActivated } from "../activation";
import {
  isApproved,
  loadApprovals,
  saveApproval,
  type Approvals,
} from "../approvals";
import {
  loadMcpConfig,
  type McpConfigProblem,
  type McpServerConfig,
} from "../config";
import {
  createMcpManager,
  type McpConnection,
  type McpEvent,
  type McpManager,
  type McpServerRuntime,
} from "../manager";
import { createStdioConnection } from "../manager/stdio";
import {
  createMcpStatusTool,
  renderMcpStatus,
  type McpServerReadout,
} from "../status";
import { createMcpTools, type McpToolProblem } from "../tools";
import type { ActivationMessage } from "../activation";

export type McpRequestTools = {
  /** 这一代要注册进去的工具（`tool_search` + 激活过的远端工具） */
  tools: RegisteredTool[];
  servers: McpServerReadout[];
  problems: Array<McpConfigProblem | McpToolProblem>;
};

export type McpRequestToolsInput = {
  /**
   * 激活回调：`tool_search` 命中时**立刻**把真工具交给调用方去注册（C86）。
   *
   * 不给（测试 / 只读探测）⇒ 退回老行为：只写 `[activated: …]`，
   * 激活**等下一次请求**从 `messages` 重放才生效。
   */
  onActivate?: (tool: RegisteredTool) => void;
};

export type McpHost = {
  manager: McpManager;
  /** 配置 + 批准状态（进程级，只读一次） */
  servers: McpServerConfig[];
  approvals: Approvals;
  /** 每请求算一次：给哪些工具 */
  toolsForRequest(
    messages: readonly ActivationMessage[],
    input?: McpRequestToolsInput,
  ): McpRequestTools;
  /** 批准一台（写记档 + 告诉 manager）—— 第 6 步的同意框调用它 */
  approve(serverName: string): void;
  dispose(): Promise<void>;
};

/** 默认配置文件的位置：`<数据根>/mcp.json`（数据根规则住在 `lib/config`） */
export function defaultMcpConfigPath(): string {
  return join(config.paths.home, "mcp.json");
}

/** 记档文件的位置：与 `mcp.json` 同一层（`<数据根>/mcp-approvals.json`） */
export function defaultApprovalsPath(): string {
  return join(config.paths.home, "mcp-approvals.json");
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
  /**
   * 记档被**我们自己**写完之后的回调。
   * 单例用它把槽里的指纹刷新成新值 —— 否则"批准"会看起来像"配置变了"，
   * 下一个请求就会把刚连上的宿主关掉重建（实测过的自我抖动）。
   */
  onApprovalsWritten?: () => void;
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
    input?: McpRequestToolsInput,
  ): McpRequestTools {
    const snapshot = manager.snapshot();
    const problems: Array<McpConfigProblem | McpToolProblem> = [
      ...loaded.problems,
    ];

    const serversReadout = snapshot.map(toReadout);

    const toolset = createMcpTools({
      servers: snapshot,
      callTool: manager.callTool,
    });
    problems.push(...toolset.problems);

    // MCP 工具**按每台的 exposure 分流**（6.9-11）：
    //   · `direct`   —— 直接平铺进 tools（工具少的 server，省掉一次 tool_search）
    //   · `deferred` —— 只给 tool_search，激活后才进 tools（工具多的 server）
    // ⚠️ 别把 `direct` 静默当 `deferred`：那会让"我配了 direct 怎么还要搜"变成
    //    查不到的谜 —— 和"不许静默降级成 direct"是同一条纪律的两面。
    const directServers = new Set(
      servers
        .filter((server) => server.exposure === "direct")
        .map((server) => server.name),
    );
    const directTools = toolset.tools.filter((tool) =>
      directServers.has(serverOfPublicName(tool.name)),
    );
    const deferredTools = toolset.tools.filter(
      (tool) => !directServers.has(serverOfPublicName(tool.name)),
    );

    const activatedNames = collectActivatedNames(messages);
    const activated = pickActivated(deferredTools, activatedNames);

    const tools: RegisteredTool[] = [...directTools, ...activated];
    if (deferredTools.length > 0) {
      // 只有真有"要检索的工具"时才注册它 —— 否则提示词里多一把永远搜不到东西的工具
      //
      // ⭐ C86：命中时**当场注册**（`onActivate`），不再只写标记等下一次请求 ——
      // 真机上 `tool_search` 说"下一轮能调"，模型下一轮逐把调用全是 `Tool not found`。
      // 顺带把参数 schema 一起给出去（远端工具的参数是 server 定的，模型猜不出来）。
      const parametersByName = new Map(
        deferredTools.map((tool) => [tool.name, tool.parameters]),
      );
      tools.push(
        createToolSearchTool({
          tools: deferredTools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            server: serverOfPublicName(tool.name),
          })),
          parametersOf: (name) => parametersByName.get(name),
          activate: (names) => {
            const wanted = new Set(names);
            for (const tool of deferredTools) {
              if (wanted.has(tool.name)) input?.onActivate?.(tool);
            }
          },
        }),
      );
    }

    // ⭐ C82：`mcp_status` **无条件**进列表（0 台时也进）。
    // 它正是"模型手上那把能查状态的手" —— 没配 server 时最需要它，否则被问
    // 「MCP 状态」就只能去翻别家客户端的配置（真机事故，见 `../status` 文件头）。
    // 读数在**执行时**现取：连接是活的，请求开始时还是 `connecting`、执行时可能已 `ready`。
    tools.push(
      createMcpStatusTool({
        configPath,
        read: () =>
          renderMcpStatus({
            servers: manager.snapshot().map(toReadout),
            problems,
            configPath,
          }),
      }),
    );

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

    // 文件是我们自己写的 ⇒ 告诉单例"新指纹就是这个"，别把它当成外部改动
    options?.onApprovalsWritten?.();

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

/** 连接对象 → 读数（对外只出去掉连接细节的那一份） */
function toReadout(runtime: McpServerRuntime): McpServerReadout {
  return {
    name: runtime.name,
    state: runtime.state,
    toolCount: runtime.tools.length,
    // `pending` / `stopped` 都是"没被批准"：前者还没同意，后者是被配置改动打回去了
    approved: runtime.state !== "pending" && runtime.state !== "stopped",
    // 一句"这台是干什么的"（配置 description → server instructions，见 manager）
    ...(runtime.summary ? { description: runtime.summary } : {}),
    lastError: runtime.lastError,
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
//
// ⚠️ 2026-12-02 补：**配置改了要能生效**。第一版只在第一次调用时读配置 ——
// 结果"改完 `mcp.json` 一点反应都没有，非得重启 dev server"，这是真机上
// 亲手撞到的坑（改配置 → 接口还是空 → 以为代码坏了）。
// 现在每次拿宿主都算两个文件的**内容指纹**：变了就丢掉旧的、按新配置重建。
// 连接会因此断一次 —— 但配置都变了，本来就该重连。

const GLOBAL_KEY = "__statveMcpHost";

/** 一个宿主的槽位：宿主 + 它**创建时**看到的两个文件的内容指纹 */
type HostSlot = {
  host: McpHost;
  configSignature: string;
  approvalsSignature: string;
};

type HostGlobal = typeof globalThis & { [GLOBAL_KEY]?: HostSlot | McpHost };

/**
 * 文件内容的指纹（sha256 前 16 位）；文件不存在给 `"missing"` ——
 * 它也是一个可比较的状态（"从没有" → "有了"必须触发重建）。
 *
 * 为什么**不用 mtime**：同一毫秒内写两次、或保留时间戳的写法改内容，
 * `mtime` 一样变不出来 ⇒ 配置"改了不生效"里最难查的那一半。
 * 这两份文件只有几 KB，读全文比看时间戳可靠，代价是每请求两次小文件读。
 */
function fileSignature(path: string): string {
  try {
    return createHash("sha256")
      .update(readFileSync(path))
      .digest("hex")
      .slice(0, 16);
  } catch {
    return "missing";
  }
}

/**
 * 拿当前进程的宿主。**配置或记档一变就换一个新的**（旧的连接会被关掉）。
 * 第一次调用时按配置建连接管理器。
 */
export function getMcpHost(options?: {
  configPath?: string;
  approvalsPath?: string;
}): McpHost {
  const holder = globalThis as HostGlobal;
  const configPath = options?.configPath ?? defaultMcpConfigPath();
  const approvalsPath = options?.approvalsPath ?? defaultApprovalsPath();
  const configSignature = fileSignature(configPath);
  const approvalsSignature = fileSignature(approvalsPath);

  const existing = holder[GLOBAL_KEY];
  const current: HostSlot | undefined =
    existing && typeof existing === "object" && "host" in existing
      ? (existing as HostSlot)
      : undefined;

  if (
    current &&
    current.configSignature === configSignature &&
    current.approvalsSignature === approvalsSignature
  ) {
    return current.host;
  }

  // 旧宿主（含上一版代码留下的"裸宿主"）先关掉，别让它留着子进程
  if (existing) {
    void (current ? current.host : (existing as McpHost)).dispose();
  }

  const host = createMcpHost({
    configPath,
    approvalsPath,
    // 日志一行一条：读数面板还没做（第 6 步），先让它能在 dev 终端里被看见
    onEvent: (event) =>
      console.log(`[mcp] ${event.kind} ${event.server} ${event.detail ?? ""}`),
    // ⚠️ 批准会**自己写记档** ⇒ 若不把指纹刷新成新值，下一个请求会以为"配置变了"、
    // 把刚连上的宿主（含子进程）关掉重建 —— 实测到的"自我抖动"。
    // 从槽里取而不是闭包捕获：`approve()` 只能通过 `getMcpHost()` 返回的那个宿主
    // 触发，所以此刻槽里一定是它。
    onApprovalsWritten: () => {
      const live = holder[GLOBAL_KEY];
      if (live && "host" in live) {
        live.approvalsSignature = fileSignature(approvalsPath);
      }
    },
  });
  holder[GLOBAL_KEY] = { host, configSignature, approvalsSignature };
  return host;
}

/** 丢掉宿主并关掉所有连接（测试 / dev 重载用） */
export async function resetMcpHost(): Promise<void> {
  const holder = globalThis as HostGlobal;
  const existing = holder[GLOBAL_KEY];
  if (!existing) return;
  holder[GLOBAL_KEY] = undefined;
  const host =
    typeof existing === "object" && "host" in existing
      ? (existing as HostSlot).host
      : (existing as McpHost);
  await host.dispose();
}
