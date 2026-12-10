// ============================================================
// lib/mcp/manager/index.test.ts —— 状态机（注入假连接，一个进程都不起）
// ============================================================
// 夹具的原则：**注入的是"连接"这一层**（生产里是官方 Client + stdio），
// 所以假连接不是"为了测试而编的假货"，它就是这条缝的另一侧。
// 定时器同样注入（`schedule`）—— 否则测退避要真等 30 秒。
// ============================================================

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { McpServerConfig } from "../config";
import { appendMcpEvent, readMcpEvents } from "../event-log";
import {
  backoffDelay,
  createMcpManager,
  type McpCallResult,
  type McpConnection,
  type McpEvent,
  type RemoteTool,
} from ".";

/** 一台最小配置（字段校验在 config 那边测过了，这里只管状态机） */
function server(name: string): McpServerConfig {
  return {
    name,
    transport: "stdio",
    command: "fake",
    args: [],
    env: {},
    exposure: "deferred",
    enabled: true,
  };
}

function tool(name: string): RemoteTool {
  return {
    name,
    description: `${name} 的说明`,
    inputSchema: { type: "object" },
  };
}

/** 一条可以手控的假连接：能读工具、能"断线"、能记账 */
type FakeConnection = McpConnection & {
  tools: RemoteTool[];
  closedCount: number;
  callCalls: Array<{ name: string; args: Record<string, unknown> }>;
  emitClosed(reason?: string): void;
};

function fakeConnection(tools: RemoteTool[] = []): FakeConnection {
  let closedHandler: ((reason: string) => void) | undefined;
  const connection: FakeConnection = {
    tools,
    closedCount: 0,
    callCalls: [],
    async listTools() {
      return connection.tools;
    },
    async callTool(rawName, args) {
      connection.callCalls.push({ name: rawName, args });
      return { ok: true, content: `ok:${rawName}` };
    },
    close() {
      connection.closedCount += 1;
    },
    onClosed(handler) {
      closedHandler = handler;
    },
    emitClosed(reason = "进程退出") {
      closedHandler?.(reason);
    },
  };
  return connection;
}

/**
 * 连接工厂：按顺序消费 `planned` 里的"这一代工具"（或一个 Error = 这次连不上）。
 * `gate` 用来卡住 connect，测并发与"在飞时 dispose"。
 */
/** 取 `ok:false` 的文案（`McpCallResult` 是可辨识联合，直接读 `.error` 会被类型挡住） */
function errorOf(result: McpCallResult): string {
  return result.ok ? "" : (result.error ?? "");
}

function createConnector() {
  const connectCalls: string[] = [];
  const connections: FakeConnection[] = [];
  const planned: Array<RemoteTool[] | Error> = [];
  let gate: Promise<void> | undefined;

  async function connect(): Promise<McpConnection> {
    // 在 gate 之前就记一次 —— 这样才能看出"并发起了几个"
    connectCalls.push("connect");
    if (gate) await gate;
    const plan = planned.shift() ?? [];
    if (plan instanceof Error) throw plan;
    const connection = fakeConnection(plan);
    connections.push(connection);
    return connection;
  }

  return {
    connect,
    connectCalls,
    connections,
    planned,
    /** 排下一次 connect 的结果 */
    next(plan: RemoteTool[] | Error) {
      planned.push(plan);
    },
    setGate(promise: Promise<void>) {
      gate = promise;
    },
    openGate() {
      gate = undefined;
    },
  };
}

/** 让所有在飞的 promise 跑完（懒连接是 fire-and-forget，没有句柄可等） */
async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** 假定时器：记下每次排的延时，手动"到点" */
function fakeScheduler() {
  const pending: Array<{ id: number; fn: () => void; delay: number }> = [];
  const delays: number[] = [];
  let nextId = 1;

  return {
    schedule: (fn: () => void, delay: number) => {
      const id = nextId++;
      delays.push(delay);
      pending.push({ id, fn, delay });
      return () => {
        const index = pending.findIndex((item) => item.id === id);
        if (index >= 0) pending.splice(index, 1);
      };
    },
    delays,
    pendingCount: () => pending.length,
    /** 触发最早排的那个（模拟退避窗口到点） */
    fireNext() {
      const item = pending.shift();
      if (!item) throw new Error("没有排队的定时器");
      item.fn();
    },
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("backoffDelay —— 1s 起、翻倍、30s 封顶（无限）", () => {
  it("序列就是 1,2,4,8,16,30,30,30…", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(backoffDelay)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000,
    ]);
  });
});

describe("状态机 —— 初始与批准", () => {
  it("⭐ 配置即授权：建出来就是 idle，snapshot 直接去连（没有「待批准」这个中间态了）", async () => {
    // 真实状态（2026-12-04 起）：批准门删掉了 —— 写进 `mcp.json` 就该连。
    // 这条守两件事：① 初始状态不是 pending ② 没有人"批准"也能连上。
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    expect(manager.snapshot()[0].state).not.toBe("pending");

    await flush();
    expect(manager.snapshot()[0]).toMatchObject({ state: "ready" });
    expect(manager.snapshot()[0].tools).toHaveLength(1);
  });
});

describe("懒连接 —— 不阻塞第一次组装", () => {
  it("snapshot 同步返回时**还没连上**（这就是「不押在一轮对话上」）", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    const first = manager.snapshot();
    // 同步看：状态还是 idle、工具 0 把 —— 但它已经踢了一脚
    expect(first[0]).toMatchObject({ state: "idle", tools: [] });

    await flush();
    const second = manager.snapshot();
    expect(second[0].state).toBe("ready");
    expect(second[0].tools.map((item) => item.name)).toEqual(["t1"]);
  });

  it("单飞：连着两次 snapshot 只起一个连接", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    manager.snapshot();
    manager.snapshot();
    manager.snapshot();
    await flush();
    expect(connector.connectCalls).toHaveLength(1);
  });

  it("并发上限：4 台同时要连，最多 3 个进程在起（可配）", async () => {
    // 真实状态：配了 200 台 server 的人，第一个请求不该 spawn 200 个进程。
    const gate = deferred();
    const connector = createConnector();
    connector.setGate(gate.promise);
    const manager = createMcpManager({
      servers: ["a", "b", "c", "d"].map(server),
      connect: connector.connect,
      maxParallelConnects: 3,
    });

    manager.snapshot();
    await flush();
    expect(connector.connectCalls).toHaveLength(3);

    gate.resolve();
    await flush();
    expect(connector.connectCalls.length).toBeGreaterThanOrEqual(4);
  });
});

describe("失败与退避", () => {
  it("连不上 ⇒ backoff + 人话原因；到点自动重试；延时按 1,2,4… 翻倍", async () => {
    const connector = createConnector();
    for (let i = 0; i < 10; i += 1) connector.next(new Error("spawn ENOENT"));
    const scheduler = fakeScheduler();
    const events: McpEvent[] = [];
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
      onEvent: (event) => events.push(event),
    });

    manager.snapshot();
    await flush();
    expect(manager.snapshot()[0]).toMatchObject({
      state: "backoff",
      tools: [],
    });
    expect(manager.snapshot()[0].lastError).toMatch(/spawn ENOENT/);
    expect(events.some((event) => event.kind === "failed")).toBe(true);
    expect(scheduler.delays).toEqual([1_000]);

    // 窗口到点 → 再试 → 再失败 → 下一次等 2s；连着来 6 次看到封顶
    for (const expected of [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      scheduler.fireNext();
      await flush();
      expect(scheduler.delays.at(-1)).toBe(expected);
    }
  });

  it("`retryAt` 用注入的时钟算（不是写死的 Date.now）", async () => {
    const connector = createConnector();
    connector.next(new Error("boom"));
    connector.next(new Error("boom 又一次"));
    const scheduler = fakeScheduler();
    let clock = 1_000;
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
      now: () => clock,
    });

    manager.snapshot();
    await flush();
    expect(manager.snapshot()[0].retryAt).toBe(2_000); // now + 1000

    clock = 5_000;
    scheduler.fireNext();
    await flush();
    expect(manager.snapshot()[0].retryAt).toBe(7_000); // now + 2000
  });

  it("连上之后 attempt 归零：再断线，退避从 1s 重新开始", async () => {
    const connector = createConnector();
    connector.next(new Error("第一次失败"));
    connector.next([tool("t1")]);
    const scheduler = fakeScheduler();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
    });

    manager.snapshot();
    await flush();
    expect(scheduler.delays).toEqual([1_000]);

    scheduler.fireNext();
    await flush();
    expect(manager.snapshot()[0].state).toBe("ready");

    connector.connections[0].emitClosed("进程被杀了");
    await flush();
    // 断线后重新从 1s 起步（不是接着 2s 往上走）
    expect(scheduler.delays).toEqual([1_000, 1_000]);
  });
});

describe("断线（6.9-5：断线不删工具）", () => {
  it("ready 时断线 ⇒ backoff，但**工具清单还在**（模型不会看到工具凭空消失）", async () => {
    const connector = createConnector();
    connector.next([tool("t1"), tool("t2")]);
    const events: McpEvent[] = [];
    const scheduler = fakeScheduler();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
      onEvent: (event) => events.push(event),
    });

    manager.snapshot();
    await flush();
    expect(manager.snapshot()[0].tools).toHaveLength(2);

    connector.connections[0].emitClosed("stdout 关了");
    await flush();

    const runtime = manager.snapshot()[0];
    expect(runtime.state).toBe("backoff");
    expect(runtime.tools).toHaveLength(2);
    expect(runtime.lastError).toMatch(/stdout 关了/);
    expect(events).toContainEqual({
      kind: "disconnected",
      server: "a",
      detail: "stdout 关了",
    });
  });

  it("已经换掉的那条连接迟到报断线，不认（不会把新的连接状态搞坏）", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    connector.next([tool("t2")]);
    const scheduler = fakeScheduler();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
    });

    manager.snapshot();
    await flush();
    const staleConnection = connector.connections[0];

    staleConnection.emitClosed("旧的断了");
    await flush();
    expect(manager.snapshot()[0].state).toBe("backoff");

    scheduler.fireNext();
    await flush();
    expect(manager.snapshot()[0].state).toBe("ready");

    // 旧连接再报一次断线：不该把已经 ready 的新连接踢回 backoff
    staleConnection.emitClosed("旧的又断了");
    await flush();
    expect(manager.snapshot()[0].state).toBe("ready");
  });
});

describe("工具代际 —— 规范化比较 + 变化留痕", () => {
  it("重连后内容一样 ⇒ **不**发 tools-changed", async () => {
    const connector = createConnector();
    connector.next([tool("t1"), tool("t2")]);
    connector.next([tool("t1"), tool("t2")]);
    const scheduler = fakeScheduler();
    const events: McpEvent[] = [];
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
      onEvent: (event) => events.push(event),
    });

    manager.snapshot();
    await flush();
    connector.connections[0].emitClosed();
    await flush();
    scheduler.fireNext();
    await flush();

    expect(events.filter((event) => event.kind === "tools-changed")).toEqual(
      [],
    );
  });

  it("只有**顺序**变了不算变（否则 server 换个返回顺序我们就重发提示词）", async () => {
    const connector = createConnector();
    connector.next([tool("t1"), tool("t2")]);
    connector.next([tool("t2"), tool("t1")]);
    const scheduler = fakeScheduler();
    const events: McpEvent[] = [];
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
      onEvent: (event) => events.push(event),
    });

    manager.snapshot();
    await flush();
    connector.connections[0].emitClosed();
    await flush();
    scheduler.fireNext();
    await flush();

    expect(events.filter((event) => event.kind === "tools-changed")).toEqual(
      [],
    );
  });

  it("内容变了 ⇒ 发 tools-changed 并带上「2 → 3 把工具」", async () => {
    const connector = createConnector();
    connector.next([tool("t1"), tool("t2")]);
    connector.next([tool("t1"), tool("t2"), tool("t3")]);
    const scheduler = fakeScheduler();
    const events: McpEvent[] = [];
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
      onEvent: (event) => events.push(event),
    });

    manager.snapshot();
    await flush();
    connector.connections[0].emitClosed();
    await flush();
    scheduler.fireNext();
    await flush();

    expect(events).toContainEqual({
      kind: "tools-changed",
      server: "a",
      detail: "2 → 3 把工具",
    });
    expect(manager.snapshot()[0].tools).toHaveLength(3);
  });
});

describe("调用", () => {
  it("还没连上时调用 ⇒ 先连再调（模型已经在调了，等是合理的）", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    const result = await manager.callTool({
      server: "a",
      tool: "t1",
      args: { x: 1 },
    });
    expect(result).toEqual({ ok: true, content: "ok:t1" });
    expect(connector.connections[0].callCalls).toEqual([
      { name: "t1", args: { x: 1 } },
    ]);
  });

  it("连不上时调用 ⇒ ok:false + 人话（含 server 名与原因）", async () => {
    const connector = createConnector();
    connector.next(new Error("command not found"));
    const scheduler = fakeScheduler();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
    });

    const result = await manager.callTool({
      server: "a",
      tool: "t1",
      args: {},
    });
    expect(result).toMatchObject({ ok: false });
    if (result.ok) return;
    expect(result.error).toMatch(/「a」/);
    expect(result.error).toMatch(/command not found/);
  });

  it("连接里抛异常 ⇒ 变成 ok:false，不让引擎看到裸异常", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    await manager.callTool({ server: "a", tool: "t1", args: {} });
    connector.connections[0].callTool = async () => {
      throw new Error("管道断了");
    };
    const result = await manager.callTool({
      server: "a",
      tool: "t1",
      args: {},
    });
    expect(result).toEqual({ ok: false, error: "管道断了" });
  });

  it("远端卡住 ⇒ 到点返回 ok:false（不让一轮对话被挂死）", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      callTimeoutMs: 5,
    });

    await manager.callTool({ server: "a", tool: "t1", args: {} });
    // 远端"永远不回来"：真实状态是 server 卡在某个长操作里
    connector.connections[0].callTool = () =>
      new Promise<McpCallResult>(() => {});

    const result = await manager.callTool({
      server: "a",
      tool: "t1",
      args: {},
    });
    expect(result).toMatchObject({ ok: false });
    if (result.ok) return;
    expect(result.error).toMatch(/没回来/);
  });

  it("配置里没有这台 ⇒ ok:false（不是抛）", async () => {
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });
    const result = await manager.callTool({
      server: "nope",
      tool: "t1",
      args: {},
    });
    expect(result).toMatchObject({ ok: false });
    if (result.ok) return;
    expect(result.error).toMatch(/没有叫「nope」/);
  });
});

describe("dispose", () => {
  it("关掉连接、取消退避定时器、快照清空", async () => {
    const connector = createConnector();
    connector.next(new Error("起不来"));
    const scheduler = fakeScheduler();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
    });

    manager.snapshot();
    await flush();
    expect(scheduler.pendingCount()).toBe(1);

    await manager.dispose();
    expect(scheduler.pendingCount()).toBe(0);
    expect(manager.snapshot()).toEqual([]);
  });

  it("dispose 时正在连的那次：连上后立刻关掉，不改状态", async () => {
    const gate = deferred();
    const connector = createConnector();
    connector.setGate(gate.promise);
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    manager.snapshot();
    await flush();
    await manager.dispose();

    gate.resolve();
    await flush();
    expect(connector.connections).toHaveLength(1);
    expect(connector.connections[0].closedCount).toBe(1);
    expect(manager.snapshot()).toEqual([]);
  });

  it("dispose 之后调工具 ⇒ 说「宿主已经重载」，不说「配置里没有这一台」", async () => {
    // 真实状态：多轮对话跑到一半，配置被改了 ⇒ 宿主重建 ⇒ 这一轮手里的工具失效。
    // 旧实现会在这时报"没有叫「a」的 MCP server（配置里没有这一台）"——
    // 配置里明明有，是热重载把它关了。那句话会把用户指向错的方向。
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    manager.snapshot();
    await flush();
    expect(manager.snapshot()[0].state).toBe("ready");

    await manager.dispose();

    const result = await manager.callTool({
      server: "a",
      tool: "t1",
      args: {},
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/宿主已经重载/);
    expect(result.error).not.toMatch(/没有叫/);
  });
});

// ⚠️ 2026-12-04：这里原来有一组 `reconnect` 的用例（手动重连一台）。
// 用户：「reconnect 也没啥用的 咱们不是有 reload 吗」⇒ 单台重连的入口删掉了，
// 恢复走 `/reload`（`resetMcpHost` → dispose → 按磁盘内容重建）。
// 「关连接」由上面 dispose 那两条守着；「重建后再连」由 `lib/mcp/runtime` 的单例组守着。

// ============================================================
// waitForConnected —— 「首轮等一等」（2026-12-08 改判）
// ============================================================
// 为什么要等：冷启动后第一条消息里 server 还在 `connecting`，工具清单为空，
// `tool_search` 甚至不会注册 —— 模型只能退回联网，而那些 MCP 往往没有平替。
// 三条用例各自钉一个边界：**等到就返回** / **到点就回（不挂死）** / **不等退避**。
describe("waitForConnected —— 首次装配等连接落定", () => {
  it("等到 ready 就返回：工具进清单（首条消息能用 MCP 的前提）", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    // 连接故意慢 120ms（真实冷启动是起进程 + 握手，几秒到几十秒）
    const gate = deferred();
    connector.setGate(gate.promise);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });
    try {
      manager.snapshot(); // 踢一脚懒连接（不等）
      setTimeout(() => gate.resolve(), 120);
      await manager.waitForConnected(2_000);

      expect(manager.snapshot()[0].state).toBe("ready");
      expect(manager.snapshot()[0].tools.map((item) => item.name)).toEqual([
        "t1",
      ]);
    } finally {
      await manager.dispose();
    }
  });

  it("连不上（一直 connecting）⇒ **到点就回**，不把请求押死在外部进程上", async () => {
    const connector = createConnector();
    const gate = deferred();
    connector.setGate(gate.promise);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });
    try {
      manager.snapshot();
      const started = Date.now();
      await manager.waitForConnected(150);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(manager.snapshot()[0].state).toBe("connecting");
    } finally {
      gate.resolve(); // 放行在飞的连接，别让 dispose 等它
      await manager.dispose();
    }
  });

  it("失败落进 backoff ⇒ **立刻**返回（不等重试窗口）", async () => {
    const connector = createConnector();
    connector.next(new Error("起不来"));
    const timers = fakeScheduler();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: timers.schedule,
    });
    try {
      manager.snapshot();
      await manager.waitForConnected(5_000);
      // 没有一直等到 5s（否则说明它在等 backoff 的重试窗口）
      expect(manager.snapshot()[0].state).toBe("backoff");
      expect(timers.pendingCount()).toBe(1); // 退避定时器已排上，但我们没等它
    } finally {
      await manager.dispose();
    }
  });

  it("⭐ 已经有一台 ready ⇒ **一秒都不等**（D16：不再为最慢的那台垫时间）", async () => {
    // 真机场景（2026-12-08）：deepwiki / parallel 早就 ready，只有 weather 的
    // `npx` 冷启动要几十秒 —— 于是**每条消息**都被它一个人拖住 20 秒。
    const connector = createConnector();
    connector.next([tool("t1")]);
    const gate = deferred();
    const manager = createMcpManager({
      servers: [server("fast"), server("slow")],
      connect: async (config) => {
        if (config.name === "slow") await gate.promise;
        return connector.connect();
      },
    });
    try {
      manager.snapshot(); // 踢一脚（不等）
      const deadline = Date.now() + 1_000;
      while (manager.snapshot()[0].state !== "ready" && Date.now() < deadline) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 10);
        });
      }
      expect(manager.snapshot()[0].state).toBe("ready");
      expect(manager.snapshot()[1].state).toBe("connecting");

      const started = Date.now();
      await manager.waitForConnected(5_000); // 上限给足 5s
      // 关键：立刻返回，而不是陪着 slow 等满 5s
      expect(Date.now() - started).toBeLessThan(500);
    } finally {
      gate.resolve(); // 放行在飞的连接，别让 dispose 等它
      await manager.dispose();
    }
  });
});

// ============================================================
// P0 三条（2026-12-08「整体过一遍」审出来的）
// ============================================================
// ⚠️ 先记一个结论：**P0-1 是误报**。审计怀疑「超时后输掉的那条 promise 没人接、
// 会变成未处理拒绝、能把进程带崩」，而这条用例在**一行代码都没改**的情况下就是绿的 ——
// 因为 `Promise.race` 会给**每个**输入都挂上 handler，迟到的 reject 被它接住（静默丢弃）。
// 留着它是**回归护栏**：哪天有人把 `Promise.race` 换成手写的"先到先得"（或不再收那条
// promise），它会当场变红。**教训：审计报告也只算线索，动手前先用测试验一遍。**
describe("P0-1（误报，留作护栏）：超时后输掉的那条 promise 不会变成未处理拒绝", () => {
  it("调用超时后，迟到的 reject 被 Promise.race 接住（捕获数 = 0）", async () => {
    // 想复现的那个场面：server 卡住 60 秒以上 ⇒ `callTimeoutMs` 到点把 ok:false 还给模型，
    // 而远端那次调用后来还是失败了。实测：`Promise.race` 已经替我们接住了。
    let rejectCall: ((error: Error) => void) | undefined;
    const connection: McpConnection = {
      async listTools() {
        return [tool("slow")];
      },
      callTool() {
        return new Promise<McpCallResult>((_resolve, reject) => {
          rejectCall = reject;
        });
      },
      close() {},
    };
    const manager = createMcpManager({
      servers: [server("a")],
      connect: async () => connection,
      callTimeoutMs: 10, // 10ms 就到点
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const result = await manager.callTool({
        server: "a",
        tool: "slow",
        args: {},
      });
      expect(result.ok).toBe(false); // 超时先回来 —— 这一步是对的
      rejectCall?.(new Error("Request timed out")); // 迟到的失败
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50); // 给 unhandledRejection 一个触发的机会
      });
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await manager.dispose();
    }
  });

  it("C99 ①：调用中途取消 ⇒ 立刻返回「已取消 · 远端可能已执行」（不等到 callTimeout）", async () => {
    // 真实场景：server 卡住，用户在界面上点了停止 —— 引擎的 run 级 signal 传下来。
    const connection: McpConnection = {
      async listTools() {
        return [tool("slow")];
      },
      callTool() {
        return new Promise<McpCallResult>(() => {
          /* 永不返回：模拟远端卡住 */
        });
      },
      close() {},
    };
    const manager = createMcpManager({
      servers: [server("a")],
      connect: async () => connection,
      callTimeoutMs: 60_000, // 故意留大：能证明"回来是因为取消，不是因为超时"
    });
    await manager.waitForConnected(1_000);

    const controller = new AbortController();
    const pending = manager.callTool({
      server: "a",
      tool: "slow",
      args: {},
      signal: controller.signal,
    });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0); // 让这次调用真的进到 callWithTimeout
    });

    const startedAt = Date.now();
    controller.abort();
    const result = await pending;

    expect(result).toMatchObject({ ok: false });
    expect(errorOf(result)).toContain("已取消");
    expect(errorOf(result)).toContain("可能已经执行");
    expect(Date.now() - startedAt).toBeLessThan(50); // 远小于 60s 的 callTimeout
    await manager.dispose();
  });

  it("C99 ①：进入时已经取消 ⇒ 一次都不调远端（别把「点停止」变成真实调用）", async () => {
    const calls: number[] = [];
    const connection: McpConnection = {
      async listTools() {
        return [tool("t1")];
      },
      async callTool() {
        calls.push(1);
        return { ok: true, content: [] };
      },
      close() {},
    };
    const manager = createMcpManager({
      servers: [server("a")],
      connect: async () => connection,
    });
    await manager.waitForConnected(1_000);

    const controller = new AbortController();
    controller.abort();
    const result = await manager.callTool({
      server: "a",
      tool: "t1",
      args: {},
      signal: controller.signal,
    });

    expect(calls).toHaveLength(0);
    expect(result).toMatchObject({ ok: false });
    expect(errorOf(result)).toContain("已取消");
    await manager.dispose();
  });
});

describe("P0-2：dispose 之后不许假装「一台都没配」", () => {
  it("dispose 之后 isDisposed() 为 true（读数据此说「宿主已重载」而不是「0 台」）", async () => {
    // 真实状态：`/reload` 或改 `mcp.json` 会重建宿主；那一刻手里还攥着旧宿主的那一轮
    // （正在跑）去读状态，`snapshot()` 返回 `[]` ⇒ 读数说「还没有配置任何 server」，
    // 而文件里明明有 4 台 —— 对着自己的文件说假话。
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });
    try {
      expect(manager.isDisposed()).toBe(false);
      manager.snapshot();
      await manager.waitForConnected(1_000);
      await manager.dispose();
      expect(manager.isDisposed()).toBe(true);
    } finally {
      await manager.dispose();
    }
  });
});

// ------------------------------------------------------------
// forceConnect —— 异常态的那条出路（C94）
// ------------------------------------------------------------
// 这条 API 只对**异常态**有用（详案 6.0）：还没连 / 退避窗口里 / 假 ready。
// 所以这里一个"正常态"的用例都没有 —— 正常连上就该什么都不发生。
//
// ⚠️ 超时一律**注入小值**（10ms）：真等 20 秒的用例会让回归多花几十秒。
describe("forceConnect —— 四种前置状态 + 假 ready + 超时（C94）", () => {
  /** 建一台 manager + 一口气连接器（多数用例只需要这一句） */
  function setup() {
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });
    return { connector, manager };
  }

  it("不存在：说清「没有这一台」，一次连接都不起", async () => {
    // 真实原因：配置里拼错名字 / 刚被删掉 / 传了别名之外的东西。
    const { connector, manager } = setup();

    const result = await manager.forceConnect("nope");

    expect(result).toMatchObject({ ok: false, name: "nope" });
    expect(result.error).toContain("没有叫「nope」");
    expect(connector.connectCalls).toHaveLength(0);
  });

  it("idle：直接连，落定后 ok 并带工具", async () => {
    // 真实原因：冷启动第一条消息（`waitForConnected` 3s 没等到）。
    const { connector, manager } = setup();
    connector.next([tool("t1")]);

    const result = await manager.forceConnect("a");

    expect(result.ok).toBe(true);
    expect(result.state).toBe("ready");
    expect(result.tools.map((item) => item.name)).toEqual(["t1"]);
    expect(connector.connectCalls).toHaveLength(1);
  });

  it("ready 不带 force：不重连，如实说「本来就是连着的」", async () => {
    // 真实原因：模型不确定该不该重连，先问一下 —— 打断一条好好的连接是浪费。
    const { connector, manager } = setup();
    connector.next([tool("t1")]);
    manager.snapshot();
    await flush();

    const result = await manager.forceConnect("a");

    expect(result).toMatchObject({ ok: true, state: "ready", reused: "ready" });
    expect(connector.connectCalls).toHaveLength(1);
    expect(connector.connections[0].closedCount).toBe(0);
  });

  it("ready + force：先关旧连接再重连（假 ready 的出路）", async () => {
    // 真实原因：网络切换后 TCP 半开 / HTTP 长连没断 ⇒ 状态还是 ready，
    // 但调用要挂满 60s 才失败（`callTool` 不改状态、不排重连）。
    // ⇒ 不 force 就只有"/reload"这一条用户的路。
    const { connector, manager } = setup();
    connector.next([tool("t1")]);
    manager.snapshot();
    await flush();
    connector.next([tool("t2")]);

    const result = await manager.forceConnect("a", { force: true });

    expect(result.ok).toBe(true);
    expect(result.tools.map((item) => item.name)).toEqual(["t2"]);
    expect(connector.connectCalls).toHaveLength(2);
    expect(connector.connections[0].closedCount).toBe(1);
  });

  it("connecting：两次并发复用同一次尝试（单飞，不另起进程）", async () => {
    // 真实原因：配置页连点两下「测试」，或模型与用户同时触发。
    const { connector, manager } = setup();
    const gate = deferred();
    connector.setGate(gate.promise);
    connector.next([tool("t1")]);

    const first = manager.forceConnect("a");
    const second = manager.forceConnect("a");
    gate.resolve();
    connector.openGate();
    const [a, b] = await Promise.all([first, second]);

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(b.reused).toBe("connecting");
    expect(connector.connectCalls).toHaveLength(1);
  });

  it("backoff：取消退避定时器、立刻连（不等窗口到点）", async () => {
    // 真实原因：失败过一次、退避已经排到 8/16/30s 之后 —— 而网络刚好切回来了，
    // 模型/用户此刻就要用。
    const connector = createConnector();
    const scheduler = fakeScheduler();
    connector.next(new Error("第一次失败"));
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      schedule: scheduler.schedule,
    });
    manager.snapshot();
    await flush();
    expect(manager.snapshot()[0].state).toBe("backoff");
    expect(scheduler.pendingCount()).toBe(1);

    const result = await manager.forceConnect("a");

    expect(result.ok).toBe(true);
    expect(result.tools.map((item) => item.name)).toEqual(["t1"]);
    expect(connector.connectCalls).toHaveLength(2);
    // 退避定时器在 connectOnce 开头就被清掉：不会再多一次窗口
    expect(scheduler.pendingCount()).toBe(0);
  });

  it("超时：如实说「还在连」，且不重复起进程（在飞那次继续跑）", async () => {
    // 真实原因：`npx -y <包>` 冷启动要下包，几十秒是常态。
    const { connector, manager } = setup();
    const gate = deferred();
    connector.setGate(gate.promise);
    connector.next([tool("t1")]);

    const result = await manager.forceConnect("a", { timeoutMs: 10 });

    expect(result.ok).toBe(false);
    expect(result.state).toBe("connecting");
    expect(result.error).toContain("还在连");
    expect(connector.connectCalls).toHaveLength(1);

    // 收尾：放开卡住的那次连接，确认它自己跑完了（超时只是"这次不等"）
    gate.resolve();
    connector.openGate();
    await flush();
    expect(manager.snapshot()[0].state).toBe("ready");
  });

  it("连不上：ok=false，lastError 原样带上来（我们只报观察，不判案）", async () => {
    const { connector, manager } = setup();
    connector.next(new Error("spawn npx ENOENT"));

    const result = await manager.forceConnect("a", { timeoutMs: 1_000 });

    expect(result.ok).toBe(false);
    expect(result.state).toBe("backoff");
    expect(result.error).toContain("没连上");
    expect(result.lastError).toContain("ENOENT");
  });

  it("C95 ⑦：`lastError` 洗在产生点 —— 三个模型出口都拿不到凭据", async () => {
    // 真实原因：HTTP MCP server 的 401 响应体常带一条"去哪查配置"的 URL，
    // 而这段文字原先会被原样拼进 `mcp_status` / `mcp_connect` / `callTool` 三处给模型看。
    const { connector, manager } = setup();
    const dirty = new Error(
      "连不上 https://user:s3cret@mcp.example.com/x?token=abc123 返回 401",
    );
    // 两次：forceConnect 一次；随后 callTool 会再踢一次连接，别让它拿到"没编程的"连接
    connector.next(dirty);
    connector.next(dirty);

    const failed = await manager.forceConnect("a", { timeoutMs: 1_000 });
    expect(failed.ok).toBe(false);

    // 出口② `mcp_connect` 的「server 那边报的」
    expect(failed.lastError).not.toContain("s3cret");
    expect(failed.lastError).toContain("https://***@mcp.example.com");

    // 出口① `mcp_status` 与 `/mcp` 共用的那份读数（同一个字段，不是另洗一份）
    const snapshot = manager.snapshot();
    expect(snapshot[0].lastError).not.toContain("s3cret");
    expect(snapshot[0].lastError).not.toContain("abc123");

    // 出口③ 调用一把没连上的工具 —— 日常最常触发的那条
    const call = await manager.callTool({ server: "a", tool: "x", args: {} });
    expect(call.ok).toBe(false);
    if (!call.ok) {
      expect(call.error).not.toContain("s3cret");
      expect(call.error).not.toContain("abc123");
      expect(call.error).toContain("***");
    }
  });

  it("C99 ⑤：dispose 时**排队**的那一台，之后还会不会偷偷 spawn？（证实/证伪审计那条「关掉后还能再 spawn」）", async () => {
    // 机制：并发闸门是 maxParallelConnects + slotWaiters 队列。dispose 只清 runtimes，
    // **不清 slotWaiters**；而被唤醒的排队者会走完 ensureConnected → connectOnce → 真的 spawn。
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a"), server("b")],
      connect: connector.connect,
      maxParallelConnects: 1, // 只留一个槽 ⇒ 第二台排进 slotWaiters
    });

    const gate = deferred();
    connector.setGate(gate.promise);
    connector.next([tool("t1")]);
    connector.next([tool("t2")]);

    void manager.forceConnect("a", { timeoutMs: 50 }).catch(() => undefined);
    void manager.forceConnect("b", { timeoutMs: 50 }).catch(() => undefined);
    await flush();

    const spawnsBeforeDispose = connector.connectCalls.length; // 只有拿到槽的那台真的起了
    expect(spawnsBeforeDispose).toBe(1);

    await manager.dispose();

    gate.resolve();
    connector.openGate();
    await flush();

    // 红 = 排队那台在 dispose 之后被唤醒、又起了进程（审计成立）
    expect(connector.connectCalls.length).toBe(spawnsBeforeDispose);
  });

  it("C95 ⑨：宿主 dispose 之后，在飞的那次失败**不许写进事件流水**（真文件）", async () => {
    // 真实时序：`/reload`（或改 mcp.json）⇒ `resetMcpHost()` ⇒ 旧宿主 dispose；
    // 与此同时它还有一次连接在飞。那次连接失败后如果照旧 emit，就会写进**新宿主的**事件流水。
    // ⚠️ 判据写在**文件**上（不是"内存里没收到回调"）：流水是唯一会被下一个人看见的东西。
    const filePath = join(
      mkdtempSync(join(tmpdir(), "statve-c95-guard-")),
      "mcp-events.jsonl",
    );
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      // 这里就是生产里 `runtime` 的装配方式：收到事件 → 落盘
      onEvent: (event) => appendMcpEvent({ filePath, event }),
    });

    const gate = deferred();
    connector.setGate(gate.promise);
    connector.next(new Error("宿主已经关了，这次连接必然失败"));
    void manager.forceConnect("a", { timeoutMs: 50 }).catch(() => undefined);
    await manager.dispose();

    gate.resolve();
    connector.openGate();
    await flush();

    const lines = readMcpEvents({ filePath });
    expect(lines.filter((event) => event.kind === "failed")).toHaveLength(0);
  });

  it("宿主已重载：说清「宿主重载了」，不许报成「没有这一台」（P0-2 同款）", async () => {
    // 真实原因：`/reload` 或改 `mcp.json` ⇒ 宿主重建 ⇒ 手里这份 manager 已 dispose。
    // 报"没有这一台"会把用户指向"我配置写错了？"——而配置里明明有。
    const { manager } = setup();
    await manager.dispose();

    const result = await manager.forceConnect("a");

    expect(result.ok).toBe(false);
    expect(result.error).toContain("宿主已经重载");
    expect(result.error).not.toContain("没有叫");
  });
});
