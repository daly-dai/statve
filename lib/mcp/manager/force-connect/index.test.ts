// ============================================================
// lib/mcp/manager/force-connect/index.test.ts —— 决策逻辑（真状态机由别处测）
// ============================================================
// 这里不建 manager、不建连接：`createForceConnect` 吃的是**注入的六个依赖**，
// 所以这张表能一条一条把"每一档该怎么答"钉死，不必绕一圈状态机。
//
// ⚠️ 与 `../index.test.ts` 的分工：
//   · 这里 = "这种情况下**该怎么答**"（纯决策）
//   · 那里 = "真的经过 `ensureConnected` 时**行为对不对**"（单飞复用 / 退避取消 / 超时收尾）
// 两边都留着不是重复：那些要真状态机才测得准，这些要假 deps 才好穷举。
// ============================================================

import { describe, expect, it } from "vitest";
import type { McpConnection, RemoteTool } from "..";
import {
  createForceConnect,
  type ForceConnectDeps,
  type ForceConnectRuntime,
} from ".";

function tool(name: string): RemoteTool {
  return {
    name,
    description: `${name} 的说明`,
    inputSchema: { type: "object" },
  };
}

/** 一条能记账的假连接（只为了断言"被关掉了"） */
function fakeConnection(): McpConnection & { closedCount: number } {
  const connection = {
    closedCount: 0,
    async listTools() {
      return [];
    },
    async callTool() {
      return { ok: true as const, content: null };
    },
    close() {
      connection.closedCount += 1;
    },
  };
  return connection;
}

/**
 * 一套最小依赖：
 *   · `ensureConnected` 默认"连一下就成功"（可以换成卡住 / 失败）
 *   · `closeConnection` 只记账（真的关闭行为在 manager 的 `closeQuietly` 里）
 */
function setup(input?: {
  initial?: Partial<ForceConnectRuntime>;
  ensureConnected?: (runtime: ForceConnectRuntime) => Promise<void>;
}) {
  const runtime: ForceConnectRuntime = {
    state: "idle",
    tools: [],
    ...input?.initial,
  };
  const runtimes = new Map<string, ForceConnectRuntime>([["a", runtime]]);
  const closed: Array<McpConnection | undefined> = [];
  let disposed = false;
  let ensureCalls = 0;

  const ensureConnected: ForceConnectDeps<ForceConnectRuntime>["ensureConnected"] =
    input?.ensureConnected ??
    (async (target) => {
      target.state = "connecting";
      await Promise.resolve();
      target.state = "ready";
      target.tools = [tool("t1")];
    });

  const deps: ForceConnectDeps<ForceConnectRuntime> = {
    now: () => Date.now(),
    isDisposed: () => disposed,
    getRuntime: (name) => runtimes.get(name),
    ensureConnected: (target) => {
      ensureCalls += 1;
      return ensureConnected(target);
    },
    closeConnection: async (connection) => {
      closed.push(connection);
    },
    describeState: (state) => `状态:${state}`,
    defaultTimeoutMs: 50,
  };

  return {
    forceConnect: createForceConnect(deps),
    runtime,
    closed,
    ensureCalls: () => ensureCalls,
    markDisposed: () => {
      disposed = true;
    },
  };
}

describe("forceConnect —— 每一档该怎么答（C94）", () => {
  it("不存在：说清「没有这一台」，一次连接都不起", async () => {
    const { forceConnect, ensureCalls } = setup();

    const result = await forceConnect("nope");

    expect(result).toMatchObject({ ok: false, name: "nope", state: "stopped" });
    expect(result.error).toContain("没有叫「nope」");
    expect(ensureCalls()).toBe(0);
  });

  it("宿主已重载：说「宿主重载了」，不许说成「没有这一台」", async () => {
    // 真实原因：`/reload` 或改配置 ⇒ 宿主重建 ⇒ 手里这份 manager 已经 dispose。
    // 报"没有这一台"会把用户指向"我配置写错了？"—— 而配置里明明有（P0-2 的教训）。
    const { forceConnect, markDisposed } = setup();
    markDisposed();

    const result = await forceConnect("a");

    expect(result.ok).toBe(false);
    expect(result.error).toContain("宿主已经重载");
    expect(result.error).not.toContain("没有叫");
  });

  it("ready 不带 force：不重连，如实说「本来就是连着的」", async () => {
    // 真实原因：模型不确定该不该重连，先问一下 —— 打断一条好好的连接是浪费。
    const { forceConnect, ensureCalls } = setup({
      initial: { state: "ready", tools: [tool("t1")] },
    });

    const result = await forceConnect("a");

    expect(result).toMatchObject({ ok: true, state: "ready", reused: "ready" });
    expect(result.tools.map((item) => item.name)).toEqual(["t1"]);
    expect(ensureCalls()).toBe(0);
  });

  it("ready + force：先关旧连接、状态回 idle，再重连（假 ready 的出路）", async () => {
    // 真实原因：网络切换后 TCP 半开 / HTTP 长连没断 ⇒ 状态还是 ready，
    // 但调用要挂满 60s 才失败、且失败不改状态（manager 的 callTool）。
    const old = fakeConnection();
    const { forceConnect, runtime, closed, ensureCalls } = setup({
      initial: { state: "ready", tools: [tool("t1")], connection: old },
      ensureConnected: async (target) => {
        target.state = "ready";
        target.tools = [tool("t2")];
      },
    });

    const result = await forceConnect("a", { force: true });

    expect(result.ok).toBe(true);
    expect(result.tools.map((item) => item.name)).toEqual(["t2"]);
    // 关的是**旧的那条**，而且只关一次
    expect(closed).toEqual([old]);
    expect(old.closedCount).toBe(0); // 真关闭由注入的 closeConnection 负责，这里只记账
    expect(runtime.connection).not.toBe(old);
    expect(ensureCalls()).toBe(1);
  });

  it("超时：如实说「还在连」，**不取消**那次尝试（它自己会跑完）", async () => {
    // 真实原因：`npx -y <包>` 冷启动要下包，几十秒是常态。
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { forceConnect, runtime } = setup({
      ensureConnected: async (target) => {
        target.state = "connecting";
        await pending;
        target.state = "ready";
        target.tools = [tool("t1")];
      },
    });

    const result = await forceConnect("a", { timeoutMs: 10 });

    expect(result.ok).toBe(false);
    expect(result.state).toBe("connecting");
    expect(result.error).toContain("还在连");

    // 收尾：放行那次尝试 —— 超时只是"这次不等"，不是"取消"
    release();
    await pending;
    await Promise.resolve();
    expect(runtime.state).toBe("ready");
  });

  it("连不上：`ok:false`，连接自己的原因原样放进 `lastError`（不判案）", async () => {
    const { forceConnect } = setup({
      ensureConnected: async (target) => {
        target.state = "backoff";
        target.lastError = "spawn npx ENOENT";
      },
    });

    const result = await forceConnect("a", { timeoutMs: 1_000 });

    expect(result.ok).toBe(false);
    // `error` 是我们说的（哪一档），`lastError` 是 server 那边说的 —— 两句话别混
    expect(result.error).toContain("没连上");
    expect(result.error).toContain("状态:backoff");
    expect(result.lastError).toBe("spawn npx ENOENT");
  });
});
