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
import { createMcpConnectTool } from "../../tools/mcp-connect";
import { createCodemodeTool } from "../../tools/codemode";
import { buildCodemodeCatalog, type CodemodeCatalog } from "../../codemode";
import { config } from "../../config";
import { collectActivatedNames, pickActivated } from "../activation";
import { appendMcpEvent } from "../event-log";
import {
  loadMcpConfig,
  type McpConfigProblem,
  type McpServerConfig,
} from "../config";
import {
  createMcpManager,
  type ForceConnectOptions,
  type ForceConnectResult,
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
  /**
   * 当前不进模型清单、但脚本可以调用的工具：`deferred` 档（还没被 tool_search
   * 激活）与 `codemode` 档。调用方必须用 `{ visible:false }` 注册，否则它们会
   * 从模型工具清单里泄漏（C69 决策 ⑩ 的隐藏注册）。
   */
  hiddenTools: RegisteredTool[];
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
  /**
   * 隐藏注册回调：`mcp_connect` 在本轮里连上一台 codemode 档 server 时，把新工具
   * 立刻交给调用方注册（`{visible:false}`）——脚本随后就能调它们。
   */
  onHidden?: (tool: RegisteredTool) => void;
  /**
   * 脚本目录：执行时才读（运行期 `mcp_connect` 新连上的工具也能被看到）。
   * 装配层（`prepareModelRequest`）传的是注册表 `allTools()` 的目录。
   */
  getCodemodeCatalog?: () => CodemodeCatalog;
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
  /**
   * 给**模型入口**的强制连接（`mcp_connect`）。
   *
   * 与 `testServer` 的差别只有一处：**关着的那台直接拒绝**（6.2）—— "关"是用户的决定，
   * 模型连上给工具等于绕过开关；而配置页的"测试"是用户自己点的，可以测。
   */
  forceConnect(
    serverName: string,
    options?: ForceConnectOptions,
  ): Promise<ForceConnectResult>;
  /**
   * 给**配置页「测试连接」**的入口：`enabled: false` 的那台也允许测，
   * 走**探针**（临时连一下 → 列工具 → 立刻关），**不写回 manager**
   * —— 否则"关着"的那台会在后台常驻一个进程，开关的语义就破了（6.2）。
   */
  testServer(
    serverName: string,
    options?: { timeoutMs?: number },
  ): Promise<ForceConnectResult>;
  dispose(): Promise<void>;
};

/** 默认配置文件的位置：`<数据根>/mcp.json`（数据根规则住在 `lib/config`） */
export function defaultMcpConfigPath(): string {
  return join(config.paths.home, "mcp.json");
}

/**
 * 宿主级事件流水的落点：`<数据根>/mcp-events.jsonl`（C95 ⑨）。
 *
 * 为什么跟 `mcp.json` 同一侧：MCP 配置本来就是全局的，事件又经常**不属于任何一次 run**
 * （预热 / 退避重试 / `/reload`），所以流水也住全局，**不进会话目录**。
 */
export function defaultMcpEventsPath(): string {
  return join(config.paths.home, "mcp-events.jsonl");
}

/** 配置页「测试连接」的上限：20s（详案 6.8 —— 握手本身的上限是 60s，人不会等那么久） */
const TEST_TIMEOUT_MS = 20_000;

/** 「配置里没有这一台」的统一说法（两个入口共用一份，免得一边改了另一边没改） */
function notFoundResult(serverName: string): ForceConnectResult {
  return {
    name: serverName,
    state: "stopped",
    ok: false,
    tools: [],
    durationMs: 0,
    error: `没有叫「${serverName}」的 MCP server（配置里没有这一台）。`,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

  // 起一条连接的**唯一入口**：manager 用它建立常驻连接，探针用它建一次性连接。
  // ⚠️ 必须是同一个函数：测试里注入的假连接才能同时覆盖这两条路。
  const connectServer = options?.connect ?? connectionFor;

  const manager = createMcpManager({
    servers: activeServers,
    connect: connectServer,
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
    const exposureByName = new Map(
      servers.map((server) => [server.name, server.exposure]),
    );
    const live = manager
      .snapshot()
      .map((runtime) =>
        toReadout(runtime, exposureByName.get(runtime.name) ?? "codemode"),
      );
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

    // MCP 工具**按每台的 exposure 分三路**（C69）：
    //   · `direct`   —— 直接平铺进 tools
    //   · `deferred` —— 只给 tool_search，激活后才进 tools
    //   · `codemode` —— 不进模型工具清单、也不进 tool_search；注册为隐藏工具，
    //     由 codemode 脚本经公共调用流水线调（C69 切片 2/3）。
    const directServers = serverNamesWithExposure(activeServers, "direct");
    const deferredServers = serverNamesWithExposure(activeServers, "deferred");
    const codemodeServers = serverNamesWithExposure(activeServers, "codemode");
    const directTools = toolset.tools.filter((tool) =>
      directServers.has(serverOfPublicName(tool.name)),
    );
    const deferredTools = toolset.tools.filter((tool) =>
      deferredServers.has(serverOfPublicName(tool.name)),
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

    // C69 决策 ③：配置里只要有已启用的 codemode 档 server（连接中 / 失败也算），
    // 就注册 codemode 工具。它的 description 固定；脚本目录在**执行时**再读，
    // 因此中途 mcp_connect 连上的工具也能看到。
    if (codemodeServers.size > 0) {
      tools.push(
        createCodemodeTool({
          getCatalog:
            input?.getCodemodeCatalog ?? (() => buildCodemodeCatalog([])),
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

    // ⭐ C94：`mcp_connect` **无条件**进列表（对齐 `mcp_status` 的判例，详案 6.6）——
    // 0 台时它也能立刻答"还没配置任何 server"；而且条件注册会让提示词随 server 数量抖动。
    tools.push(
      createMcpConnectTool({
        connect: (serverName, options) =>
          forceConnectForModel(serverName, options),
        activateToolsOf: (serverName) => {
          // ⚠️ **现读快照**：连上之后这一台才第一次有工具（请求开始时它还是空的，
          // 所以闭包里那份 `deferredTools` 里根本没有它 —— 详案 6.4）。
          const snapshot = manager
            .snapshot()
            .find((server) => server.name === serverName);
          if (!snapshot || snapshot.tools.length === 0) return [];
          const configured = servers.find(
            (server) => server.name === serverName,
          );
          if (configured?.exposure === "codemode") {
            // codemode 档不能走可见注册（否则工具从模型清单泄漏）⇒ 隐藏注册，
            // 并且不写 `[activated: …]`（它本来就不该进模型清单）。
            const generated = createMcpTools({
              servers: [snapshot],
              callTool: manager.callTool,
            });
            problems.push(...generated.problems);
            for (const tool of generated.tools) input?.onHidden?.(tool);
            return [];
          }
          const generated = createMcpTools({
            servers: [snapshot],
            callTool: manager.callTool,
          });
          problems.push(...generated.problems);
          // 本轮可见 = 立刻注册；下一轮可见 = 结果文本里的 `[activated: …]`（两条腿）
          for (const tool of generated.tools) input?.onActivate?.(tool);
          return generated.tools.map((tool) => tool.name);
        },
      }),
    );

    // deferred 的工具在**激活前**也要以隐藏身份注册：C69 决策 ② 说脚本可调
    // 「注册表里除 codemode 自身外的全部工具」，所以脚本目录不能只由可见工具组成。
    // 激活时 `onActivate` 会把同一把工具重新 register 成可见（ToolRegistry 支持切换）。
    const hiddenTools = toolset.tools.filter(
      (tool) =>
        deferredServers.has(serverOfPublicName(tool.name)) ||
        codemodeServers.has(serverOfPublicName(tool.name)),
    );

    return {
      tools,
      hiddenTools,
      servers: serversReadout,
      problems,
      stale,
    };
  }

  /**
   * **模型入口**：关着的那台直接拒绝（详案 6.2）。
   * 理由：`enabled: false` 的用户决定，模型没有能改变它的动作；
   * 连上给工具 = 绕过开关。它该做的是把这件事说出来。
   */
  async function forceConnectForModel(
    serverName: string,
    options: ForceConnectOptions = {},
  ): Promise<ForceConnectResult> {
    const server = servers.find((item) => item.name === serverName);
    if (!server) return notFoundResult(serverName);
    if (!server.enabled) {
      return {
        name: serverName,
        state: "stopped",
        ok: false,
        tools: [],
        durationMs: 0,
        error: `「${serverName}」在配置里是关着的（enabled: false）—— 开关只能由用户在配置界面打开。`,
      };
    }
    return manager.forceConnect(serverName, options);
  }

  /**
   * **配置页入口**：`enabled: false` 的那台也允许测。
   *
   * 走**探针**：临时连一下 → 列工具 → 立刻关，**不写回 manager**。
   * 否则"关着"的那台会在后台常驻一个进程 —— 开关的语义就破了（详案 6.2）。
   */
  async function testServer(
    serverName: string,
    options: { timeoutMs?: number } = {},
  ): Promise<ForceConnectResult> {
    const server = servers.find((item) => item.name === serverName);
    if (!server) return notFoundResult(serverName);
    // 开着的：就是一次"真的连上"（顺带让它真的可用 —— 这本来就是用户点测试想要的结果）
    if (server.enabled) {
      return manager.forceConnect(serverName, {
        ...(options.timeoutMs === undefined
          ? {}
          : { timeoutMs: options.timeoutMs }),
      });
    }
    return probeServer(server, options.timeoutMs ?? TEST_TIMEOUT_MS);
  }

  /**
   * 一次性探针：连 → 列工具 → 立刻关。
   *
   * 两个细节都是"不这么做就出事"：
   *   ① **迟到的连接也要关**：超时那一刻拿不到句柄，只能在 `opened.then` 里补一刀，
   *      否则宿主上会留一个没人管的孤儿进程（stdio 层踩过同样的坑）；
   *   ② 失败也要关：`connect` 起了一半就抛，句柄可能已经存在。
   */
  async function probeServer(
    server: McpServerConfig,
    timeoutMs: number,
  ): Promise<ForceConnectResult> {
    const startedAt = Date.now();
    const elapsed = (): number => Date.now() - startedAt;
    let timedOut = false;
    let closed = false;

    const closeOnce = async (
      connection: McpConnection | undefined,
    ): Promise<void> => {
      if (!connection || closed) return;
      closed = true;
      try {
        await connection.close();
      } catch {
        // 关的时候报错没人能处理，也不能让它把关闭流程卡住（同 manager 的 closeQuietly）
      }
    };

    const opened = connectServer(server).then(async (connection) => {
      if (timedOut) await closeOnce(connection);
      return connection;
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const connection = await Promise.race([
        opened,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error(`${Math.round(timeoutMs / 1_000)}s 内没连上`));
          }, timeoutMs);
        }),
      ]);
      const tools = await connection.listTools();
      return {
        name: server.name,
        state: "ready",
        ok: true,
        tools,
        durationMs: elapsed(),
        probed: true,
      };
    } catch (error) {
      if (timedOut) {
        return {
          name: server.name,
          state: "connecting",
          ok: false,
          tools: [],
          durationMs: elapsed(),
          error: `「${server.name}」还在连（超过 ${Math.round(timeoutMs / 1_000)}s 没连上）。这是**测试**，它不会自己重试 —— 稍后再点一次。`,
          probed: true,
        };
      }
      return {
        name: server.name,
        state: "backoff",
        ok: false,
        tools: [],
        durationMs: elapsed(),
        error: `测试没能连上「${server.name}」。`,
        lastError: messageOf(error),
        probed: true,
      };
    } finally {
      if (timer) clearTimeout(timer);
      void opened
        .then((connection) => closeOnce(connection))
        .catch(() => undefined);
    }
  }

  return {
    manager,
    servers,
    toolsForRequest,
    forceConnect: forceConnectForModel,
    testServer,
    dispose: () => manager.dispose(),
  };
}

/** 连接对象 → 读数（对外只出去掉连接细节的那一份） */
function toReadout(
  runtime: McpServerRuntime,
  exposure: McpServerConfig["exposure"],
): McpServerReadout {
  return {
    name: runtime.name,
    exposure,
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
    exposure: server.exposure,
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

function serverNamesWithExposure(
  servers: readonly McpServerConfig[],
  exposure: McpServerConfig["exposure"],
): Set<string> {
  return new Set(
    servers
      .filter((server) => server.exposure === exposure)
      .map((server) => server.name),
  );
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

/**
 * 宿主的**形状版本**。加方法 / 改返回值时 +1。
 *
 * 为什么需要（2026-12-09 真机 500）：单例挂 `globalThis`，dev server 不重启的话，
 * HMR 换掉的是**模块代码**，而那份宿主还是**旧代码建的** —— 于是新路由调
 * `host.testServer()` 直接 TypeError ⇒ 500，而 `/mcp`（老方法）一切正常。
 * 症状是"新功能全炸、老功能正常"，很容易被误读成"新代码写错了"。
 *
 * 规则：**给 `McpHost` 加/删成员就 +1**。代价是一次重建（连接断一次，自己会重连）。
 */
const HOST_SHAPE_VERSION = 3;

/** 一个宿主的槽位：宿主 + 它**创建时**看到的配置内容指纹 + 建它的代码形状 */
type HostSlot = {
  host: McpHost;
  configSignature: string;
  shapeVersion: number;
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

  if (
    current &&
    current.configSignature === configSignature &&
    current.shapeVersion === HOST_SHAPE_VERSION
  ) {
    return current.host;
  }

  // 旧宿主（含上一版代码留下的"裸宿主"）先关掉，别让它留着子进程
  if (existing) {
    void (current ? current.host : (existing as McpHost)).dispose();
  }

  const host = createMcpHost({
    configPath,
    onEvent: (event) => {
      // dev 终端一行：人肉排障仍在用（D14）
      console.log(`[mcp] ${event.kind} ${event.server} ${event.detail ?? ""}`);
      // ⚠️ 落盘**不许影响连接**：磁盘满 / 权限 / 盘符拔了 —— 那都不该让一次握手失败
      try {
        appendMcpEvent({ filePath: defaultMcpEventsPath(), event });
      } catch (error) {
        console.error("[mcp] 事件流水落盘失败（连接不受影响）", error);
      }
    },
  });
  holder[GLOBAL_KEY] = {
    host,
    configSignature,
    shapeVersion: HOST_SHAPE_VERSION,
  };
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
