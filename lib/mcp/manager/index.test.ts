// ============================================================
// lib/mcp/manager/index.test.ts —— 状态机（注入假连接，一个进程都不起）
// ============================================================
// 夹具的原则：**注入的是"连接"这一层**（生产里是官方 Client + stdio），
// 所以假连接不是"为了测试而编的假货"，它就是这条缝的另一侧。
// 定时器同样注入（`schedule`）—— 否则测退避要真等 30 秒。
// ============================================================

import { describe, expect, it } from "vitest";
import type { McpServerConfig } from "../config";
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
  return { name, command: "fake", args: [], env: {}, exposure: "deferred" };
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
  it("没批准 ⇒ pending，且**不会**去连（未批准的 server 不该起进程）", async () => {
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    const snapshot = manager.snapshot();
    expect(snapshot[0]).toMatchObject({
      name: "a",
      state: "pending",
      tools: [],
    });

    await flush();
    expect(connector.connectCalls).toHaveLength(0);
  });

  it("未批准的 server 调用 ⇒ 人话说「还没被批准启用」", async () => {
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    const result = await manager.callTool("a", "do_it", {});
    expect(result).toMatchObject({ ok: false });
    if (result.ok) return;
    expect(result.error).toMatch(/还没被批准/);
  });

  it("approve：pending → idle 并留痕；之后 snapshot 就会去连", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    const events: McpEvent[] = [];
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
      onEvent: (event) => events.push(event),
    });

    manager.approve("a");
    expect(manager.snapshot()[0].state).toBe("idle");
    expect(events).toContainEqual({ kind: "approved", server: "a" });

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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a", "b", "c", "d"],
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
      connect: connector.connect,
    });

    const result = await manager.callTool("a", "t1", { x: 1 });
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
      approved: ["a"],
      connect: connector.connect,
      schedule: scheduler.schedule,
    });

    const result = await manager.callTool("a", "t1", {});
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
      approved: ["a"],
      connect: connector.connect,
    });

    await manager.callTool("a", "t1", {});
    connector.connections[0].callTool = async () => {
      throw new Error("管道断了");
    };
    const result = await manager.callTool("a", "t1", {});
    expect(result).toEqual({ ok: false, error: "管道断了" });
  });

  it("远端卡住 ⇒ 到点返回 ok:false（不让一轮对话被挂死）", async () => {
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      approved: ["a"],
      connect: connector.connect,
      callTimeoutMs: 5,
    });

    await manager.callTool("a", "t1", {});
    // 远端"永远不回来"：真实状态是 server 卡在某个长操作里
    connector.connections[0].callTool = () =>
      new Promise<McpCallResult>(() => {});

    const result = await manager.callTool("a", "t1", {});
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
    const result = await manager.callTool("nope", "t1", {});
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
      approved: ["a"],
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
      approved: ["a"],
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
      approved: ["a"],
      connect: connector.connect,
    });

    manager.snapshot();
    await flush();
    expect(manager.snapshot()[0].state).toBe("ready");

    await manager.dispose();

    const result = await manager.callTool("a", "t1", {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/宿主已经重载/);
    expect(result.error).not.toMatch(/没有叫/);
  });
});

describe("reconnect —— 手动重连一台", () => {
  it("关掉旧连接、重开一条（工具换成新一代）", async () => {
    // 真实状态：server 换了 token / 卡住了，用户按"重连"而不是等它自己断。
    const connector = createConnector();
    connector.next([tool("t1")]);
    const manager = createMcpManager({
      servers: [server("a")],
      approved: ["a"],
      connect: connector.connect,
    });

    manager.snapshot();
    await flush();
    expect(manager.snapshot()[0]).toMatchObject({
      state: "ready",
      tools: [{ name: "t1" }],
    });

    connector.next([tool("t2")]);
    expect(manager.reconnect("a")).toBe(true);
    await flush();

    expect(connector.connections[0].closedCount).toBe(1);
    expect(connector.connectCalls).toHaveLength(2);
    expect(manager.snapshot()[0]).toMatchObject({
      state: "ready",
      tools: [{ name: "t2" }],
    });
  });

  it("没批准的那台 ⇒ 返回 false，状态仍是 pending（重连不许绕过批准）", () => {
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a")],
      connect: connector.connect,
    });

    expect(manager.reconnect("a")).toBe(false);
    expect(manager.snapshot()[0].state).toBe("pending");
    // 一次都没连过 —— 批准关口没被"重连"这条捷径绕开
    expect(connector.connectCalls).toHaveLength(0);
  });

  it("不存在的别名 ⇒ false（不抛）", () => {
    const connector = createConnector();
    const manager = createMcpManager({
      servers: [server("a")],
      approved: ["a"],
      connect: connector.connect,
    });
    expect(manager.reconnect("nope")).toBe(false);
  });
});
