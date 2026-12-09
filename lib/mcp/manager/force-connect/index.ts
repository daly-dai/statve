// ============================================================
// lib/mcp/manager/force-connect —— 「对某一台强制连一次」的能力（C94）
// ============================================================
// 为什么单独一个文件：`../index.ts` 已经 600+ 行（状态机 + 连接 + 调用），
// 再往里塞 210 行会变成"什么都往这儿放"。**依赖用注入的**，不 import 状态机：
// `createForceConnect({ getRuntime, ensureConnected, … })` —— 它只需要看得见
// 一台的五个字段，不需要知道 manager 的内部长什么样。
//
// ⚠️ 它只对**异常态**有用（详案 6.0）：
//   · 还没连（idle）            → 直接连
//   · 退避窗口里（backoff）      → 取消定时器、立刻连
//   · 在飞（connecting）         → 复用那一次（单飞）
//   · 假 ready（网络切换）       → **只有显式 `force`** 才先关再连
// 正常 `ready` 默认什么都不做 —— 打断一条好好的连接是浪费。
// ============================================================

import type { McpConnection, McpServerState, RemoteTool } from "..";

/** 它真正用到的字段（**结构化最小类型**：不把 manager 的 `Runtime` 整个导出去） */
export type ForceConnectRuntime = {
  state: McpServerState;
  tools: RemoteTool[];
  connection?: McpConnection;
  /** 在飞的那次连接尝试（单飞；没有 = 没在连） */
  connecting?: Promise<void>;
  lastError?: string;
};

/** `forceConnect` 的两个旋钮 */
export type ForceConnectOptions = {
  /**
   * `ready` 时也**先关掉再重连**。
   *
   * 为什么要它（2026-12-09 讨论）：网络切换后旧连接常常**不报错**（TCP 半开 /
   * HTTP 长连没断，`onclose` 不来），于是状态还是 `ready`、但每次调用都挂满超时。
   * 默认 `false` —— 模型可能只是自己参数写错了，不该每次"连一下"都把好好的连接打断。
   */
  force?: boolean;
  /**
   * 最多等多久算"还在连"（毫秒；`<= 0` = 一直等）。
   *
   * ⚠️ **必须可注入**：配置页的测试按钮要 20s 上限，而**测试里传 10ms** ——
   * 否则回归里会多出一条真等 20 秒的用例。
   */
  timeoutMs?: number;
};

/** `forceConnect` 的结果 —— 足够让两个入口各自说人话，不用再查一遍快照 */
export type ForceConnectResult = {
  name: string;
  /** 这次调用结束时这台在哪一档 */
  state: McpServerState;
  ok: boolean;
  tools: RemoteTool[];
  durationMs: number;
  /**
   * **我们自己的判断**（不存在 / 超时 / 宿主已重建）。
   * ⚠️ 连接自身失败的原因在 `lastError` —— 两个别混：一个是我们能确定的事，
   * 一个是"server 那边说了什么"（不判案，见详案 3.3）。
   */
  error?: string;
  lastError?: string;
  /**
   * 这次**没有发起新连接**：本来就 `ready`，或复用了在飞的那一次。
   * 调用方据此换措辞（"本来就是连着的" / "刚才那次还在连"）。
   */
  reused?: "ready" | "connecting";
  /**
   * 这是一次**探针**（配置页测一台 `enabled: false` 的 server）：连上 → 列工具 → 立刻关，
   * **不写回** manager。界面据此标一句"这台当前是关闭的"（详案 6.2）。
   */
  probed?: boolean;
};

/** 一个入口的函数形状（manager 把它挂到自己的 API 上） */
export type ForceConnect = (
  serverName: string,
  options?: ForceConnectOptions,
) => Promise<ForceConnectResult>;

export type ForceConnectDeps<T extends ForceConnectRuntime> = {
  now: () => number;
  /** 宿主是否已经被 `/reload` 或配置变更重建过 */
  isDisposed: () => boolean;
  getRuntime: (serverName: string) => T | undefined;
  /**
   * 起一次连接（或者复用在飞的那次）。
   *
   * ⚠️ 单飞 / 退避取消 / 并发槽**都在这后面** —— 这里不重写一套连接逻辑，
   * 否则两条路迟早对同一件事说两种话。
   */
  ensureConnected: (runtime: T) => Promise<void>;
  /** 关掉一条连接（manager 的 `closeQuietly`：关失败也不抛） */
  closeConnection: (connection: McpConnection | undefined) => Promise<void>;
  /** 状态的人话（`已连上` / `连不上，正在重试`…）—— 与读数共用一份 */
  describeState: (state: McpServerState) => string;
  /** 默认等待上限（不传则用这里的） */
  defaultTimeoutMs?: number;
};

/** 默认最多等多久：20s（与配置页「测试连接」的上限同量级，详案 6.8） */
export const DEFAULT_FORCE_TIMEOUT_MS = 20_000;

export function createForceConnect<T extends ForceConnectRuntime>(
  deps: ForceConnectDeps<T>,
): ForceConnect {
  const timeoutFallback = deps.defaultTimeoutMs ?? DEFAULT_FORCE_TIMEOUT_MS;

  /**
   * 三条实现纪律：
   *   ① 状态可能**在 await 期间变化**，所以每次都现读（`stateNow`）；
   *   ② 超时只结束"这次等待"，**不取消**在飞的那次（它自己会跑完并写状态）；
   *   ③ 不判案：只说我们确定的（哪一档 / 超时 / 没有这台），
   *      连接自身的原因原样放进 `lastError`（详案 3.3）。
   */
  return async function forceConnect(serverName, options = {}) {
    const startedAt = deps.now();
    const elapsed = (): number => deps.now() - startedAt;
    const timeoutMs = options.timeoutMs ?? timeoutFallback;

    // ⚠️ 和 `callTool` 同一条纪律：dispose 会清空 runtimes —— 先说清"宿主重载了"，
    // 否则会报"没有这一台"，而配置里明明有（真机上踩过那种误导）。
    if (deps.isDisposed()) {
      return {
        name: serverName,
        state: "stopped",
        ok: false,
        tools: [],
        durationMs: elapsed(),
        error:
          "MCP 宿主已经重载（配置变了或被 /reload 重建）—— 这一轮的工具已失效，下一轮会重新给出。",
      };
    }

    const runtime = deps.getRuntime(serverName);
    if (!runtime) {
      return {
        name: serverName,
        state: "stopped",
        ok: false,
        tools: [],
        durationMs: elapsed(),
        error: `没有叫「${serverName}」的 MCP server（配置里没有这一台）。`,
      };
    }

    // ⚠️ 用函数读状态：TS 会把 `=== "ready"` 分支之后的窄化留下来，而这里的状态
    // 是**异步过程中**变的（`ensureConnected` 会改它）⇒ 直接比会被判成"永假"。
    const stateNow = (): McpServerState => runtime.state;

    // `ready` 默认**不重连**（模型可能只是自己参数写错了）；`force` 才是"假 ready"的出路
    if (stateNow() === "ready") {
      if (!options.force) {
        return {
          name: serverName,
          state: "ready",
          ok: true,
          tools: runtime.tools,
          durationMs: elapsed(),
          reused: "ready",
        };
      }
      // 先摘掉引用再关：旧连接迟到的 onClosed 会因为 `runtime.connection !== connection`
      // 被忽略（manager 的 `watchClosed` 靠这个判断），不会把刚起的新连接判成"断了"
      const previous = runtime.connection;
      runtime.connection = undefined;
      runtime.state = "idle";
      await deps.closeConnection(previous);
    }

    const joinedInFlight = runtime.connecting !== undefined;
    const attempt = runtime.connecting ?? deps.ensureConnected(runtime);
    const settled = await settleWithin(attempt, timeoutMs);
    const base = {
      name: serverName,
      state: stateNow(),
      tools: runtime.tools,
      durationMs: elapsed(),
    };

    if (!settled) {
      return {
        ...base,
        ok: false,
        error: `「${serverName}」还在连（超过 ${Math.round(timeoutMs / 1_000)}s 没落定；连接会继续重试，稍后再看）。`,
      };
    }
    if (stateNow() === "ready") {
      return {
        ...base,
        ok: true,
        ...(joinedInFlight ? { reused: "connecting" as const } : {}),
      };
    }
    return {
      ...base,
      ok: false,
      error: `「${serverName}」现在没连上（${deps.describeState(stateNow())}）。`,
      ...(runtime.lastError ? { lastError: runtime.lastError } : {}),
    };
  };
}

/**
 * 等一次尝试落定，但最多等 `timeoutMs`（`<= 0` = 一直等）。
 * 返回 `false` = 没等到 —— **不取消**那次尝试（它自己会跑完并写状态）。
 *
 * 为什么失败也算"落定"：连接失败会在 `connectOnce` 里被接住（转成 `backoff` +
 * `lastError`），所以 `attempt` 正常情况下**不会 reject**；这里仍兜一层，
 * 免得万一 reject 变成"未处理的拒绝"把测试进程带崩（stdio 那边有过同样的坑）。
 */
async function settleWithin(
  attempt: Promise<void>,
  timeoutMs: number,
): Promise<boolean> {
  const settled = attempt.then(
    () => true,
    () => true,
  );
  if (timeoutMs <= 0) return settled;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    return await Promise.race([settled, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
