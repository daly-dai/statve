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
import { createHttpConnection } from "../manager/http";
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
  /**
   * 宿主已经 dispose（被 `/reload` 或配置变更重建）。这时 `servers` 可能是空的，
   * 但那是"读不到"、不是"没配" —— 渲染层靠它把话说清楚（P0-2）。
   */
  stale: boolean;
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
  /** 配置（进程级读一次；`enabled: false` 的也在里面，读数要能说出"有这么一台"） */
  servers: McpServerConfig[];
  /** 每请求算一次：给哪些工具 */
  toolsForRequest(
    messages: readonly ActivationMessage[],
    input?: McpRequestToolsInput,
  ): McpRequestTools;
  dispose(): Promise<void>;
};

/** 默认配置文件的位置：`<数据根>/mcp.json`（数据根规则住在 `lib/config`） */
export function defaultMcpConfigPath(): string {
  return join(config.paths.home, "mcp.json");
}

/**
 * 按配置选管子：本地进程走 stdio，远程服务走 streamable HTTP（C78）。
 *
 * 为什么判断在这里、不在 manager：manager 只管"状态机 + 什么时候连"，
 * 它不该知道有哪些传输方式 —— 加第三种传输时，只有这一行要动。
 */
function connectionFor(server: McpServerConfig): Promise<McpConnection> {
  return server.transport === "http"
    ? createHttpConnection(server)
    : createStdioConnection(server);
}

/**
 * 建一个宿主（测试直接调它；生产走 `getMcpHost` 的单例）。
 * 传进来的路径是为了让测试能用临时文件，不碰用户真配置。
 */
export function createMcpHost(options?: {
  configPath?: string;
  onEvent?: (event: McpEvent) => void;
  /** 起连接（测试注入假连接；生产默认官方 stdio） */
  connect?: (server: McpServerConfig) => Promise<McpConnection>;
}): McpHost {
  const configPath = options?.configPath ?? defaultMcpConfigPath();

  const loaded = loadMcpConfig(configPath);
  const servers = loaded.servers;

  // ⭐ 2026-12-04：`enabled: false` 的**在这里就被拦掉** —— 不交给 manager、
  // 不连、不进工具、不进提示词。它仍然留在 `servers` 里，因为读数（`/mcp` 与
  // `mcp_status`）必须能说出"有这么一台，只是被关掉了"：只说 0 台是**假话**。
  const activeServers = servers.filter((server) => server.enabled);

  const manager = createMcpManager({
    servers: activeServers,
    connect: options?.connect ?? connectionFor,
    onEvent: options?.onEvent,
  });

  /**
   * 读数 = 连着的那些（manager 快照）+ 关掉的那些（配置里的 `enabled: false`）。
   *
   * 为什么关掉的也要列：`renderMcpStatus` 是 `/mcp` 与 `mcp_status` **共用**的
   * 那一段文字。少列一台会让它答「0 台（还没有配置任何 server）」，而配置文件里
   * 明明有一台 —— 用户会以为配置丢了。读数面板宁可说"关着"，不能说"没有"。
   */
  function readouts(): McpServerReadout[] {
    const live = manager.snapshot().map(toReadout);
    const disabled = servers
      .filter((server) => !server.enabled)
      .map(toDisabledReadout);
    return [...live, ...disabled].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }

  function toolsForRequest(
    messages: readonly ActivationMessage[],
    input?: McpRequestToolsInput,
  ): McpRequestTools {
    const snapshot = manager.snapshot();
    // 宿主已 dispose（被重建）⇒ 这份读数只是个旧快照，渲染时要说明白（P0-2）
    const stale = manager.isDisposed();
    const problems: Array<McpConfigProblem | McpToolProblem> = [
      ...loaded.problems,
    ];

    const serversReadout = readouts();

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
      activeServers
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
            servers: readouts(),
            problems,
            configPath,
            // 执行时再判一次：这一轮工具是请求开始算的，跑到这里时宿主可能已经被重建
            ...(manager.isDisposed() ? { stale: true } : {}),
          }),
      }),
    );

    return { tools, servers: serversReadout, problems, stale };
  }

  return {
    manager,
    servers,
    toolsForRequest,
    dispose: () => manager.dispose(),
  };
}

/** 连接对象 → 读数（对外只出去掉连接细节的那一份） */
function toReadout(runtime: McpServerRuntime): McpServerReadout {
  return {
    name: runtime.name,
    state: runtime.state,
    toolCount: runtime.tools.length,
    enabled: true,
    // 一句"这台是干什么的"（配置 description → server instructions，见 manager）
    ...(runtime.summary ? { description: runtime.summary } : {}),
    lastError: runtime.lastError,
  };
}

/**
 * 关掉的那台 → 读数。
 *
 * `state` 写成 `stopped` 是**如实**的（它停了）。渲染层**先判 `enabled`**
 * （见 `lib/mcp/status` 的 `describeServer`）—— 关掉的那台不该被说成"还没开始连"。
 */
function toDisabledReadout(server: McpServerConfig): McpServerReadout {
  return {
    name: server.name,
    state: "stopped",
    toolCount: 0,
    enabled: false,
    ...(server.description ? { description: server.description } : {}),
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
// 现在每次拿宿主都算 `mcp.json` 的**内容指纹**：变了就丢掉旧的、按新配置重建。
// 连接会因此断一次 —— 但配置都变了，本来就该重连。
//
// ⚠️ 2026-12-04：指纹从两个文件减到一个（`mcp-approvals.json` 随批准门一起退役）。
// **`enabled` 开关也是走这条路生效的**：开关写进 `mcp.json` ⇒ 指纹变 ⇒ 宿主重建，
// 于是这里**不需要** `setEnabled()` 这种 API（manager 根本收不到通知）。

const GLOBAL_KEY = "__statveMcpHost";

/** 一个宿主的槽位：宿主 + 它**创建时**看到的配置内容指纹 */
type HostSlot = {
  host: McpHost;
  configSignature: string;
};

type HostGlobal = typeof globalThis & { [GLOBAL_KEY]?: HostSlot | McpHost };

/**
 * 文件内容的指纹（sha256 前 16 位）；文件不存在给 `"missing"` ——
 * 它也是一个可比较的状态（"从没有" → "有了"必须触发重建）。
 *
 * 为什么**不用 mtime**：同一毫秒内写两次、或保留时间戳的写法改内容，
 * `mtime` 一样变不出来 ⇒ 配置"改了不生效"里最难查的那一半。
 * 这份文件只有几 KB，读全文比看时间戳可靠，代价是每请求一次小文件读。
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
 * 拿当前进程的宿主。**配置一变就换一个新的**（旧的连接会被关掉）。
 * 第一次调用时按配置建连接管理器。
 */
export function getMcpHost(options?: { configPath?: string }): McpHost {
  const holder = globalThis as HostGlobal;
  const configPath = options?.configPath ?? defaultMcpConfigPath();
  const configSignature = fileSignature(configPath);

  const existing = holder[GLOBAL_KEY];
  const current: HostSlot | undefined =
    existing && typeof existing === "object" && "host" in existing
      ? (existing as HostSlot)
      : undefined;

  if (current && current.configSignature === configSignature) {
    return current.host;
  }

  // 旧宿主（含上一版代码留下的"裸宿主"）先关掉，别让它留着子进程
  if (existing) {
    void (current ? current.host : (existing as McpHost)).dispose();
  }

  const host = createMcpHost({
    configPath,
    // 日志一行一条：读数面板还没做（第 6 步），先让它能在 dev 终端里被看见
    onEvent: (event) =>
      console.log(`[mcp] ${event.kind} ${event.server} ${event.detail ?? ""}`),
  });
  holder[GLOBAL_KEY] = { host, configSignature };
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
