// ============================================================
// lib/mcp/manager —— 连接持有 / 每台 server 一份状态 / 退避重连（6.9-5 的落地）
// ============================================================
// 为什么需要"持有者"：`connect` 起的是**子进程**，它比一次请求活得久。
// 工具对象每次请求重新组装（既有前提，不动），但它们只是薄壳 ——
// 真正的东西（client / 管道 / 进程）住在这里。
//
// 状态机（每台 server 一份，互不影响）：
//
//   idle ──第一次组装──→ connecting ──成功──→ ready
//    ↑                     │                  │
//    │                     └─失败─→ backoff ←──┴─断线
//    └──────窗口到点（1,2,4,8,16,30,30…秒）──────┘
//   （任意状态 ──退出/停用──→ stopped）
//
// ⚠️ 2026-12-04 删掉了 `pending`（"配了但没批准"）这一档：批准这道门整个去掉了
// （`doc/plan/c83-mcp-trust.md` ⑦）。现在的语义是**配置即授权** —— 写在
// `mcp.json` 里且 `enabled` 不是 false，就该连；要它停就关开关（写 `enabled: false`，
// 文件一变宿主整体重建，这里根本收不到通知，也就**不需要** `setEnabled` 这种 API）。
//
// 四条关键设计（都不是实现细节，改了就是另一个东西）：
//
// ① **懒连接 + 「首轮等一等」**（⭐ 2026-12-08 改判，原判决是"不等"）：
//    `snapshot()` 仍是**同步**的，它读到缓存、顺手踢一脚连接就立刻返回。
//    但装配前调用方会 `await waitForConnected(上限)`：等正在连的那几台
//    落定（ready / backoff）再算工具清单。⚠️ 它**每轮都被调用**（不是"首次装配"），
//    真正决定"要不要等"的是函数里那个「一台 ready 都没有」的判断。
//
//    为什么改：原判决写的是「等它连上就是把一轮对话押在一个可能起不来的外部进程上，不接受」。
//    2026-12-08 用户用真机推翻它：「**没连接的时候就不能连接一下吗**？实际条件下我们很多任务
//    并没有平替，只能靠指定的 MCP」——真机证据：冷启动后第一条消息里 weather 还在 `connecting`，
//    工具清单是空的，`tool_search` 甚至不会注册，模型只能退回联网（用它自己的话说
//    「你要的 weather MCP 工具现在还用不了」）。**而这些 server 没有平替**，退回联网是错的出路。
//
//    所以现在的取舍是：**有上限地等**（`MCP_READY_TIMEOUT_MS`）；
//    只等 `connecting`（连接在飞），**不等 `backoff`**（失败退避的窗口是 1→30s，
//    等它等于把请求押在"它重试会不会成功"上）。超时就按现状返回（诚实的"正在连"）。
//
// ①-b **当天二次改判（D16 · 2026-12-08）**：上面那个"等 20 秒"被用户当场否掉 ——
//    「**让客户干等着 20 秒是一件很蠢的事情**」。真正的病根不是数字，是**开始连接的时机**：
//    以前要等用户发出第一条消息才开始连，于是整段连接时间都落在人身上。
//    两条改法：① 页面一加载就预热（`app/services/mcp`）；② 这里**只要有一台 ready 就立刻返回**。
//    默认上限也跟着从 20s 降到 3s，只兜"开了页面就秒发"这一下。
//
// ② **断线不删工具**：`backoff` 期间 `tools` 照旧给出去。两个理由 ——
//    工具清单突变 = 提示词变了 = 整段前缀缓存作废；而且"工具突然消失"会让
//    模型以为自己调错了。它会尝试调用、拿到一条人话错误，这才是正确的信号。
//
// ③ **单飞 + 并发上限**：同一个 server 的连接尝试只有一个在飞（否则 3 个并发
//    请求起 3 个进程）；跨 server 也有上限（默认 3）—— 200 台配置不该在第一个
//    请求里同时 spawn 200 个进程。
//
// ④ **只重试"建立连接"，不重放调用**：`tools/call` 失败就把错误交回模型。
//    重放可能重复写一次，而模型看得懂"这次没成、要不要再来一次"。
//
// ⑤ **手动强制连接**（C94，2026-12-09）：`forceConnect` 给模型（`mcp_connect`）和
//    配置页「测试连接」**同一只手**。它只对**异常态**有用 —— 还没连 / 退避窗口里 /
//    "假 ready"（网络切换后连接死了但状态还写着 ready）。正常 `ready` 时**默认不重连**，
//    要那条出路得显式 `force: true`。语义与取舍见 `doc/plan/c94-mcp-connect.md` §六。
//
// ⚠️ 第一版**不订阅 `listChanged`** ⇒ 长连期间 server 换了工具我们看不到，
// 要等下一次重连（掉线/重启）才发现。这是"不做 listChanged 订阅"的直接后果。
// ============================================================

import type { ToolAnnotations } from "../../tools/types";
import type { McpServerConfig } from "../config";
import { sanitizeMcpError } from "../error-sanitize";
import { createForceConnect } from "./force-connect";
import type { ForceConnectOptions, ForceConnectResult } from "./force-connect";

// 对外仍然从 manager 拿这两个类型（tool / runtime / 路由都不该知道它住在子目录里）
export type { ForceConnectOptions, ForceConnectResult } from "./force-connect";

/** 一台 server 在状态机里的位置 */
export type McpServerState =
  | "idle" // 配好了，还没连（懒）
  | "connecting" // 正在起进程 + 握手
  | "ready" // 连上了
  | "backoff" // 连不上 / 掉线，等窗口
  | "stopped"; // 退出 / 用户停用

/** 远端工具的原样描述 —— 公开名（`mcp__…`）是适配层算的，不在这 */
export type RemoteTool = {
  /** 远端自报的原始名 */
  name: string;
  description?: string;
  /** 输入的 JSON Schema（原样；怎么塞进工具定义是适配层的事） */
  inputSchema: unknown;
  /**
   * server 声明的注解（`readOnlyHint` 等，含义同 MCP 规范）。
   * **缺省 = 什么都别说** ⇒ 审批层按「没说自己危险 ⇒ 不问」处理（C83 4.3，2026-12-07）。
   */
  annotations?: ToolAnnotations;
};

/** 一次远端调用：成功给原样的内容块，失败给**能给模型看**的人话 */
export type McpCallResult =
  { ok: true; content: unknown } | { ok: false; error: string };

/**
 * 一条连接。**注入进来的**（生产 = 官方 `Client` + `StdioClientTransport`，
 * 测试 = 假连接）—— 这条缝让状态机能在沙箱里测，一个进程都不用起。
 */
export type McpConnection = {
  /**
   * server 在 `initialize` 里自己声明的"我是干什么的"（官方 client 的
   * `getInstructions()`）。可选：多数 server 不给。
   *
   * 用途：配置里没写 `description` 时，提示词的 MCP 那一节拿它兜底（pi 同款）。
   */
  instructions?: string;
  listTools(): Promise<RemoteTool[]>;
  /**
   * 调一次远端工具。`options.signal` 是**这一次调用**的取消信号（C99 ①）：
   * 传下去之后官方 SDK 会取消在飞请求 —— 但"取消成功"不等于"远端没执行"。
   */
  callTool(
    rawName: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<McpCallResult>;
  close(): Promise<void> | void;
  /** 断线通知（进程退出 / 管道断）。不实现就只能等下一次调用报错才发现 */
  onClosed?(handler: (reason: string) => void): void;
  /** 子进程 pid（诊断 / 清孤儿进程用；内存传输没有这个概念，所以可选） */
  pid?(): number | null;
};

/** 留痕用的事件（读数 / 日志 / 轨迹都从这里接） */
export type McpEvent = {
  kind: "connected" | "failed" | "disconnected" | "tools-changed";
  server: string;
  detail?: string;
};

/** 给外面看的快照（不含连接对象本身 —— 那是内部的事） */
export type McpServerRuntime = {
  name: string;
  state: McpServerState;
  /** 这一代工具清单（断线时**保留**上一代，见文件头 ②） */
  tools: RemoteTool[];
  /**
   * 一句"这台是干什么的"：配置的 `description` 优先，连上后用 server 自己的
   * `instructions` 兜底（只取第一行）。给提示词那一节用。
   */
  summary?: string;
  /** 最近一次失败的人话原因（连上后清空） */
  lastError?: string;
  /** `backoff` 时下一次重试的时刻（毫秒时间戳） */
  retryAt?: number;
};

/** 定时器，注入为了测退避（默认 `setTimeout`，返回取消函数） */
export type ScheduleFn = (fn: () => void, delayMs: number) => () => void;

export type CreateMcpManagerOptions = {
  servers: McpServerConfig[];
  /** 起一条连接 */
  connect: (server: McpServerConfig) => Promise<McpConnection>;
  schedule?: ScheduleFn;
  /** 同时在连的 server 上限（默认 3 —— 见文件头 ③） */
  maxParallelConnects?: number;
  /** 一次 `tools/call` 等多久（默认 60s —— 只防挂死，不替代 server 自己的超时） */
  callTimeoutMs?: number;
  now?: () => number;
  onEvent?: (event: McpEvent) => void;
};

/**
 * 调一次远端工具的入参（C99 ① 之后带 `signal`）。
 * 为什么用对象而不是追加第 4 个位置参数：`AGENTS.md` 第 2 条 —— 超过 3 个位置参数一律对象。
 */
export type CallMcpToolInput = {
  server: string;
  tool: string;
  args: Record<string, unknown>;
  /** run 级取消信号（引擎透传）；取消后**远端可能已经执行** */
  signal?: AbortSignal;
};

export type McpManager = {
  /** 同步读快照；顺手踢一脚懒连接（**不等**，见文件头 ①） */
  snapshot(): McpServerRuntime[];
  /**
   * 等"正在连"的那几台落定（ready / backoff），最多等 `timeoutMs`。
   *
   * 用途：装配工具清单前，让**手上一个 MCP 工具都没有**的那一轮先等一等
   * （2026-12-08 两次改判：这些 server 没有平替，不能退回联网；但也不能让人干等）。
   * ⚠️ 只等 `connecting`：`idle` 会顺手踢一脚再等；`backoff` 是失败退避，不等。
   * ⚠️ **只要已经有一台 `ready` 就立刻返回**（D16）—— 手上有工具就够了，
   *    剩下的让模型自己 `mcp_connect`（C94）。这条是"每条消息垫 20 秒"的解法。
   */
  waitForConnected(timeoutMs: number): Promise<void>;
  /**
   * 对**某一台**发起一次强制连接，并如实报告结果（C94 的"两个入口、一个能力"）。
   *
   * 各前置状态的行为（详案 6.1 / 6.2）：
   *   · 不存在 → `ok: false`，`error` 说"没有这一台"
   *   · `idle` → 直接连
   *   · `backoff` → **取消退避定时器**、立刻再连（网络刚切过来时，窗口可能还差 30s）
   *   · `connecting` → 复用**在飞的那一次**（单飞；不另起进程）
   *   · `ready` → 不重连，除非 `force: true`（先 `close` 再连，对付"假 ready"）
   *   · `stopped` / 宿主已 dispose → `ok: false`，说清原因
   *
   * ⚠️ 超时只影响**这一次等待**，不取消在飞的那次连接（单飞会继续跑完 —— 这是对的，
   * 只是这次不等它了）。`enabled: false` 的那批**不在 manager 里**（宿主就过滤掉了），
   * 它们的"测试"走 `lib/mcp/runtime` 的探针，见详案 6.2。
   */
  forceConnect(
    serverName: string,
    options?: ForceConnectOptions,
  ): Promise<ForceConnectResult>;
  /** 调一次远端工具（找不到 server / 已停用 / 连不上 / 已被用户取消 都给 `ok: false`） */
  callTool(input: CallMcpToolInput): Promise<McpCallResult>;
  /**
   * 宿主是否已经 dispose（被 `/reload` 或配置变更重建过）。
   *
   * 为什么要暴露：dispose 会清空 `runtimes`，`snapshot()` 就返回 `[]` —— 而**空数组有两种
   * 完全不同的含义**：「确实一台都没配」和「这份快照读不到配置」。混成一句就会
   * 对着自己的文件说假话（P0-2）。读数层靠它说「宿主已重载」。
   */
  isDisposed(): boolean;
  /**
   * 关掉所有连接和定时器。
   *
   * ⚠️ 2026-12-04：这里原来还有一个 `reconnect(serverName)`（单台重连）。
   * 用户：「reconnect 也没啥用的 咱们不是有 reload 吗」—— `/reload` 会整个
   * `resetMcpHost()`（丢宿主 → 这个 dispose → 按磁盘内容重建），覆盖"连接卡死"
   * 和"配置改了"两种场面。所以单台那个入口连同这个方法一起删了。
   */
  dispose(): Promise<void>;
};

/** 退避：1s 起，每次翻倍，封顶 30s，无限重试 */
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 30_000;

/** 第 n 次重试前等多久（n 从 0 数：1s, 2s, 4s, 8s, 16s, 30s, 30s…） */
export function backoffDelay(attempt: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** attempt, BACKOFF_CAP_MS);
}

/** 内部运行态：比对外快照多连接、退避计数、在飞的那次尝试 */
type Runtime = {
  config: McpServerConfig;
  state: McpServerState;
  tools: RemoteTool[];
  /** 一句"这台是干什么的"（配置 description 优先，连上后 instructions 兜底） */
  summary?: string;
  lastError?: string;
  retryAt?: number;
  /** 已经失败了几次（退避用；连上就归零） */
  attempt: number;
  connection?: McpConnection;
  /** 在飞的那次连接（单飞，见文件头 ③） */
  connecting?: Promise<void>;
  /** 取消退避定时器 */
  cancelRetry?: () => void;
};

/**
 * 用户取消时的统一说法（C99 ① 拍「甲 · 诚实最小」）。
 *
 * 为什么必须说"可能已经执行"：取消只是我们**不再等**（SDK 尽力取消在飞请求），
 * tools/call 不是幂等的 —— 假装没发生会让模型基于错误前提继续干活。
 */
function cancelledResult(server: string, tool: string): McpCallResult {
  return {
    ok: false,
    error:
      `「${server}」的 ${tool} 已取消（你点了停止）；` +
      `远端**可能已经执行**，别假设它没发生。`,
  };
}

/**
 * 等一个 promise，但 signal 一 abort 就**立刻**返回。
 *
 * ⚠️ 只是"不再等"：那个 promise 自己还在飞（连接尝试由它自己的失败/成功路径收尾）。
 * 用在这里是让"点了停止"不必等满 60s 握手。
 */
function raceWithAbort(
  promise: Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = (): void => {
      signal.removeEventListener("abort", done);
      resolve();
    };
    signal.addEventListener("abort", done, { once: true });
    void promise.finally(done);
  });
}

export function createMcpManager(options: CreateMcpManagerOptions): McpManager {
  const {
    connect,
    schedule = defaultSchedule,
    maxParallelConnects = 3,
    callTimeoutMs = 60_000,
    now = Date.now,
    onEvent,
  } = options;

  const runtimes = new Map<string, Runtime>();
  for (const server of options.servers) {
    runtimes.set(server.name, {
      config: server,
      state: "idle",
      tools: [],
      ...(server.description ? { summary: server.description } : {}),
      attempt: 0,
    });
  }

  let disposed = false;
  let activeConnects = 0;
  const slotWaiters: Array<() => void> = [];

  function emit(event: McpEvent): void {
    onEvent?.(event);
  }

  // --- 并发闸门：同时在连的 server 不超过 maxParallelConnects ---
  function acquireSlot(): Promise<void> {
    if (activeConnects < maxParallelConnects) {
      activeConnects += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      slotWaiters.push(() => {
        activeConnects += 1;
        resolve();
      });
    });
  }

  function releaseSlot(): void {
    activeConnects -= 1;
    slotWaiters.shift()?.();
  }

  /**
   * 连上（或失败）这一台。**单飞**：已有一次在飞就复用同一个 promise，
   * 否则 3 个并发请求会起 3 个进程。
   */
  function ensureConnected(runtime: Runtime): Promise<void> {
    // ⚠️ C99 ⑤：dispose 之后**不许再起进程**。排队者（slotWaiters）被唤醒时也会回到这里，
    // 没有这道判断就会在"宿主已经关了"之后又 spawn 一次（用例 `⑤` 先跑红证实过）。
    if (disposed) return Promise.resolve();
    if (runtime.connecting) return runtime.connecting;
    if (runtime.state !== "idle" && runtime.state !== "backoff") {
      return Promise.resolve();
    }

    const attempt = (async () => {
      await acquireSlot();
      try {
        await connectOnce(runtime);
      } finally {
        releaseSlot();
      }
    })();

    runtime.connecting = attempt.finally(() => {
      runtime.connecting = undefined;
    });
    return runtime.connecting;
  }

  async function connectOnce(runtime: Runtime): Promise<void> {
    clearRetry(runtime);
    runtime.state = "connecting";

    let connection: McpConnection | undefined;
    try {
      connection = await connect(runtime.config);
      const tools = await connection.listTools();
      if (disposed) {
        await closeQuietly(connection);
        return;
      }

      runtime.connection = connection;
      runtime.lastError = undefined;
      runtime.attempt = 0;
      runtime.state = "ready";
      // 摘要兜底：配置没写 description 时，用 server 自己 initialize 里说的第一行
      if (!runtime.summary) {
        runtime.summary = firstLine(connection.instructions);
      }
      const change = swapGeneration(runtime, tools);
      watchClosed(runtime, connection);
      emit({
        kind: "connected",
        server: runtime.config.name,
        detail: `${tools.length} 把工具`,
      });
      if (change.changed) {
        // 留痕（6.9-5 的"server 升级跟着变 + 变化留痕"）
        emit({
          kind: "tools-changed",
          server: runtime.config.name,
          detail: change.detail,
        });
      }
    } catch (error) {
      // 起了半个进程的情况也要收拾干净，不然会留孤儿
      if (connection) await closeQuietly(connection);
      // ⚠️ 洗在**产生点**（C95 ⑦）：这个字段会出现在三个模型可见出口 + 事件流水里，
      // 一处收口比"每个出口记得洗"可靠 —— 那套会随出口数增加而失控。
      runtime.lastError = sanitizeMcpError(messageOf(error));
      // ⚠️ C95 ⑨：宿主被 dispose（`/reload` 改配置重建）之后，**在飞的这次失败不许再发事件** ——
      // 否则旧宿主的回调会把"旧配置的失败"写进新宿主的流水（内容还是已删掉的 server 名，会把人带偏）。
      // 同文件另两条都判了：`connected` 在成功分支判 `disposed`、`handleClosed` 在开头判 —— 唯独这里漏。
      if (disposed) return;
      emit({
        kind: "failed",
        server: runtime.config.name,
        detail: runtime.lastError,
      });
      scheduleRetry(runtime);
    }
  }

  /** 断线：**保留 tools**（文件头 ②），进入退避 */
  function handleClosed(runtime: Runtime, reason: string): void {
    if (runtime.state === "stopped" || disposed) return;
    runtime.connection = undefined;
    // 与上面那条同源：断线原因（可能是 server 报的原文）也走同一个洗法
    runtime.lastError = sanitizeMcpError(reason);
    emit({ kind: "disconnected", server: runtime.config.name, detail: reason });
    scheduleRetry(runtime);
  }

  function watchClosed(runtime: Runtime, connection: McpConnection): void {
    connection.onClosed?.((reason) => {
      // 已经被换掉的那条连接迟到的通知，不认
      if (runtime.connection !== connection) return;
      handleClosed(runtime, reason || "连接断开");
    });
  }

  function scheduleRetry(runtime: Runtime): void {
    if (disposed) return;
    runtime.state = "backoff";
    const delay = backoffDelay(runtime.attempt);
    runtime.attempt += 1;
    runtime.retryAt = now() + delay;
    runtime.cancelRetry = schedule(() => {
      runtime.cancelRetry = undefined;
      void ensureConnected(runtime);
    }, delay);
  }

  function clearRetry(runtime: Runtime): void {
    runtime.cancelRetry?.();
    runtime.cancelRetry = undefined;
    runtime.retryAt = undefined;
  }

  // --- 对外 ---

  function snapshot(): McpServerRuntime[] {
    if (!disposed) {
      // 懒连接：踢一脚就走，不等（文件头 ①）
      for (const runtime of runtimes.values()) {
        if (runtime.state === "idle") void ensureConnected(runtime);
      }
    }
    return [...runtimes.values()].map(toPublic);
  }

  /**
   * 等"正在连"的落定（见接口注释）。
   *
   * 轮询 50ms 就够了：状态机没有事件总线，而这一步只在**首次装配**发生一次，
   * 50ms 的粒度对一个 20s 量级的上限没有意义。只等 `connecting` —— `backoff`
   * 是失败退避（窗口 1→30s），等它等于把请求押在"重试会不会成功"上。
   */
  async function waitForConnected(timeoutMs: number): Promise<void> {
    if (disposed) return;
    // ⚠️ D16：已经有一台 ready 就**一秒都不等**。手上有 MCP 工具就够了，
    // 剩下的那几台让模型自己 `mcp_connect`（C94）—— 每条消息都为"最慢的那台"垫时间，
    // 正是 2026-12-08 用户说的「让客户干等着 20 秒是一件很蠢的事情」。
    const anyReady = [...runtimes.values()].some(
      (runtime) => runtime.state === "ready",
    );
    if (anyReady) return;

    for (const runtime of runtimes.values()) {
      if (runtime.state === "idle") void ensureConnected(runtime);
    }

    const deadline = Date.now() + Math.max(0, timeoutMs);
    while (Date.now() < deadline) {
      if (disposed) return;
      // ⚠️ `idle` 也算"在飞"：ensureConnected 的第一步是 `await acquireSlot()`，
      //    在那之前状态还是 idle —— 只看 connecting 会**立刻就返回**（这条被测试抓过）。
      const stillPending = [...runtimes.values()].some(
        (runtime) => runtime.state === "connecting" || runtime.state === "idle",
      );
      if (!stillPending) return;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50);
      });
    }
  }

  /**
   * 强制连接一台（C94）：**实现住在 `./force-connect`**，这里只负责接线。
   *
   * 为什么拆出去：本文件已经 600+ 行（状态机 + 连接 + 调用），再加 200 行就成了
   * "什么都往这儿放"。而它真正需要的只有六样东西 —— 全部以参数注入，见
   * `createForceConnect` 的 `ForceConnectDeps`。单飞 / 退避取消 / 并发槽仍然留在
   * 本文件的 `ensureConnected` 里（那是唯一知道它们的地方）。
   */
  const forceConnect = createForceConnect<Runtime>({
    now,
    isDisposed: () => disposed,
    getRuntime: (serverName) => runtimes.get(serverName),
    ensureConnected,
    closeConnection: closeQuietly,
    describeState,
  });

  async function callTool(input: CallMcpToolInput): Promise<McpCallResult> {
    const { server: serverName, tool: rawName, args, signal } = input;
    // ⚠️ 这条必须在"查 runtimes"**之前**：dispose 会清空 runtimes，
    // 于是老写法会报「配置里没有这一台」—— 而配置里明明有，是热重载把它关了。
    // 那句话会把用户指向"我配置写错了？"，实测踩过。
    if (disposed) {
      return {
        ok: false,
        error:
          "MCP 宿主已经重载（配置或批准变了），这一轮的工具已失效 —— 下一轮会重新给出工具清单。",
      };
    }

    const runtime = runtimes.get(serverName);
    if (!runtime) {
      return {
        ok: false,
        error: `没有叫「${serverName}」的 MCP server（配置里没有这一台）。`,
      };
    }
    if (runtime.state === "stopped") {
      return { ok: false, error: `「${serverName}」已停用。` };
    }

    // C99 ①：**已经取消了就一次都不发起** —— 别让"点了停止"变成一次真实的远端调用
    if (signal?.aborted) return cancelledResult(serverName, rawName);

    // 模型**已经**在调用了，所以这里等连接是合理的（和 snapshot 的"不等"相对）。
    // C99 ①：但"等连接"也要能被取消 —— 否则点了停止还要等满 60s 握手。
    if (runtime.state !== "ready") {
      await raceWithAbort(ensureConnected(runtime), signal);
    }
    if (signal?.aborted) return cancelledResult(serverName, rawName);

    const connection = runtime.connection;
    if (runtime.state !== "ready" || !connection) {
      return {
        ok: false,
        error: `「${serverName}」现在没连上（${describeState(runtime.state)}）${
          runtime.lastError ? `：${runtime.lastError}` : ""
        }`,
      };
    }

    try {
      return await callWithTimeout({
        runtime,
        rawName,
        args,
        connection,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      // 连接层的异常也要变成人话 —— 别让引擎看到一条裸异常
      return { ok: false, error: messageOf(error) };
    }
  }

  /**
   * 调一次，加**超时**和**取消**两条独立的路（C99 ①）。
   *
   * 为什么放在这一层：与传输无关（stdio / HTTP 都适用）。
   *   · 到 `callTimeoutMs` ⇒「超过 60s 没回来」（server 卡住，不是用户的意图）
   *   · signal abort ⇒「已取消…远端可能已经执行」（用户的意图，不是 server 有问题）
   * ⚠️ 两种都**不再等**；区别在文案与"要不要把 signal 传给 SDK"。
   * **「尽力取消」不等于「保证没执行」** —— 文案必须如实，别让模型以为副作用没发生。
   */
  async function callWithTimeout(input: {
    runtime: Runtime;
    rawName: string;
    args: Record<string, unknown>;
    connection: McpConnection;
    signal?: AbortSignal;
  }): Promise<McpCallResult> {
    const { runtime, rawName, args, connection, signal } = input;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;

    const racers: Array<Promise<McpCallResult>> = [
      connection.callTool(rawName, args, signal ? { signal } : undefined),
      new Promise<McpCallResult>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            ok: false,
            error: `「${runtime.config.name}」的 ${rawName} 超过 ${callTimeoutMs}ms 没回来（server 可能卡住了）。`,
          });
        }, callTimeoutMs);
      }),
    ];

    if (signal) {
      racers.push(
        new Promise<McpCallResult>((resolve) => {
          onAbort = () =>
            resolve(cancelledResult(runtime.config.name, rawName));
          signal.addEventListener("abort", onAbort, { once: true });
        }),
      );
    }

    try {
      return await Promise.race(racers);
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  async function dispose(): Promise<void> {
    disposed = true;
    for (const runtime of runtimes.values()) {
      clearRetry(runtime);
      runtime.state = "stopped";
      const connection = runtime.connection;
      runtime.connection = undefined;
      await closeQuietly(connection);
    }
    runtimes.clear();
    // ⚠️ C99 ⑤：排队的等待者必须一起清掉 —— 否则下一次 `releaseSlot` 会把它们唤醒，
    // 而唤醒后的 ensureConnected 曾经会再 spawn 一次（见 ensureConnected 开头的守卫）。
    slotWaiters.length = 0;
  }

  return {
    snapshot,
    callTool,
    forceConnect,
    waitForConnected,
    dispose,
    isDisposed: () => disposed,
  };
}

/** 默认定时器（返回取消函数 —— 统一成 ScheduleFn 的形状） */
function defaultSchedule(fn: () => void, delayMs: number): () => void {
  const timer = setTimeout(fn, delayMs);
  return () => clearTimeout(timer);
}

/**
 * 换这一代工具。返回这一代算不算"变了" —— **规范化比较**（按名字排序后比
 * 名字 + 描述 + schema），顺序变了但内容一样不算变，否则 server 每次换个
 * 返回顺序我们就重发一遍提示词。
 */
function swapGeneration(
  runtime: Runtime,
  next: RemoteTool[],
): { changed: boolean; detail?: string } {
  const previous = runtime.tools;
  runtime.tools = next;
  if (previous.length === 0) return { changed: false };

  const detail = `${previous.length} → ${next.length} 把工具`;
  return { changed: !sameGeneration(previous, next), detail };
}

function sameGeneration(a: RemoteTool[], b: RemoteTool[]): boolean {
  if (a.length !== b.length) return false;
  return normalizeGeneration(a) === normalizeGeneration(b);
}

function normalizeGeneration(tools: RemoteTool[]): string {
  return JSON.stringify(
    tools
      .map((tool) => [
        tool.name,
        tool.description ?? "",
        JSON.stringify(tool.inputSchema ?? null),
      ])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
  );
}

function toPublic(runtime: Runtime): McpServerRuntime {
  return {
    name: runtime.config.name,
    state: runtime.state,
    tools: runtime.tools,
    ...(runtime.summary ? { summary: runtime.summary } : {}),
    lastError: runtime.lastError,
    retryAt: runtime.retryAt,
  };
}

/** 取第一行：MCP 的 `instructions` 可能是一整段，提示词里只放一句 */
function firstLine(text: string | undefined): string | undefined {
  const line = text?.split("\n", 1)[0]?.trim();
  return line && line.length > 0 ? line : undefined;
}

/** 状态的中文说法（错误信息里给用户看）。用 Record 而不是 switch：漏一档编译期就报 */
const STATE_TEXT: Record<McpServerState, string> = {
  idle: "还没开始连",
  connecting: "正在连",
  backoff: "连不上，正在重试",
  ready: "已连上",
  stopped: "已停用",
};

/**
 * 状态的人话（命令输出 / 读数面板共用一份）。
 * 为什么导出：`/mcp` 命令要显示它，**不能**再抄一份映射 ——
 * 两份映射迟早会说出不同的话，而用户只信他看到的那一份。
 */
export function describeState(state: McpServerState): string {
  return STATE_TEXT[state];
}

async function closeQuietly(
  connection: McpConnection | undefined,
): Promise<void> {
  if (!connection) return;
  try {
    await connection.close();
  } catch {
    // 关的时候报错没人能处理，也不能让它把关闭流程卡住
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
