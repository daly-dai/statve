// ============================================================
// lib/commands/mcp/index.test.ts —— `/mcp` 命令（列表 / 启用 / 重连）
// ============================================================
// 宿主全部注入：真宿主会去读用户配置、起真进程，命令这一层不该碰那些。
// 这里盯的是**命令的行为与文案**：状态怎么呈现、待批准怎么引导、
// 重连会不会偷偷绕过批准。
// ============================================================

import { describe, expect, it } from "vitest";
import type { McpConfigProblem, McpServerConfig } from "../../mcp/config";
import { defaultMcpConfigPath } from "../../mcp/runtime";
import { renderMcpStatus, type McpServerReadout } from "../../mcp/status";
import type { McpToolProblem } from "../../mcp/tools";
import { createMcpCommand, type McpCommandHost } from ".";

const FX: McpServerConfig = {
  name: "fx",
  command: "node",
  args: ["fixture.mjs"],
  env: {},
  exposure: "direct",
};

const SLOW: McpServerConfig = {
  name: "slow",
  command: "npx",
  args: ["-y", "some-mcp"],
  env: {},
  exposure: "deferred",
};

type FakeInit = {
  servers?: McpServerConfig[];
  approved?: string[];
  problems?: Array<McpConfigProblem | McpToolProblem>;
  reconnectReturns?: boolean;
  /** 覆盖某台的状态（默认：批准了 = ready，没批准 = pending） */
  states?: Record<string, McpServerReadout["state"]>;
};

/** 一台假宿主：状态由 approved 推导（可用 `states` 覆盖），调用都记账 */
function fakeHost(init: FakeInit = {}) {
  const servers = init.servers ?? [FX, SLOW];
  const approved = new Set(init.approved ?? []);
  const problems = init.problems ?? [];
  const approveCalls: string[] = [];
  const reconnectCalls: string[] = [];

  const readouts = (): McpServerReadout[] =>
    servers.map((server) => {
      const isApproved = approved.has(server.name);
      return {
        name: server.name,
        state: init.states?.[server.name] ?? (isApproved ? "ready" : "pending"),
        toolCount: isApproved ? 3 : 0,
        approved: isApproved,
      };
    });

  const host: McpCommandHost = {
    servers,
    approve(name) {
      approveCalls.push(name);
      approved.add(name);
    },
    manager: {
      reconnect(name) {
        reconnectCalls.push(name);
        return init.reconnectReturns ?? true;
      },
    },
    toolsForRequest() {
      return { servers: readouts(), problems };
    },
  };

  return { host, approveCalls, reconnectCalls, readouts };
}

/** 一次命令调用（api 这层用不到） */
function invocation(rawInput: string) {
  return {
    rawInput,
    signal: new AbortController().signal,
    api: {} as never,
  };
}

async function run(host: McpCommandHost, rawInput: string) {
  return createMcpCommand({ host: () => host }).handler(invocation(rawInput));
}

describe("/mcp —— 列表", () => {
  it("列出每台的状态、工具数，并把待批准的那台怎么启用直接写出来", async () => {
    const { host } = fakeHost({ approved: ["fx"] });
    const result = await run(host, "");
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;

    expect(result.text).toContain("MCP：2 台（已启用 1 / 待批准 1）");
    expect(result.text).toContain("fx：已连上 · 3 把工具");
    expect(result.text).toContain("slow：还没批准 · 未启用");
    expect(result.text).toContain("/mcp approve slow");
    expect(result.text).toContain("用法");
  });

  it("刚批准、连接还没开始 ⇒ 说「准备连接中」，不说「还没开始连」", async () => {
    // 真实状态：`/mcp approve` 之后紧接着再敲 `/mcp`，读到的是 idle
    // （本命令自己踢了懒连接一脚，连接在下一个微任务才真正起步）。
    // 照抄状态词会显示"还没开始连"，用户会以为批准没生效。
    const { host } = fakeHost({ approved: ["fx"], states: { fx: "idle" } });
    const result = await run(host, "");
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.text).toContain("fx：准备连接中");
    expect(result.text).not.toContain("还没开始连");
  });

  it("一台都没配 ⇒ 说清配置写在哪、改完敲 /reload", async () => {
    const { host } = fakeHost({ servers: [] });
    const result = await run(host, "");
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.text).toContain("MCP：0 台");
    expect(result.text).toContain("mcp.json");
    expect(result.text).toContain("/reload");
  });

  it("⚠️ 文字与 mcp_status 工具**同源**（共用 renderMcpStatus，不许各写一份）", async () => {
    // 分叉的代价：用户看到的和模型看到的不是一回事，排障时两边互相打脸。
    const { host, readouts } = fakeHost({ approved: ["fx"] });
    const result = await run(host, "");
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;

    expect(result.text).toBe(
      renderMcpStatus({
        servers: readouts(),
        problems: [],
        configPath: defaultMcpConfigPath(),
      }),
    );
  });

  it("有配置问题时带出来（文件级 / 某一台两种都要能说清在哪）", async () => {
    const { host } = fakeHost({
      servers: [FX],
      approved: ["fx"],
      problems: [
        { scope: "server", server: "groundapi", message: "第一版只支持 stdio" },
        { scope: "file", message: "JSON 第 3 行少个逗号" },
      ],
    });
    const result = await run(host, "");
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.text).toContain("配置问题 2 条");
    expect(result.text).toContain("groundapi：第一版只支持 stdio");
    expect(result.text).toContain("配置文件：JSON 第 3 行少个逗号");
  });
});

describe("/mcp approve", () => {
  it("启用一台：真的调了 approve，并把「它跑的是什么命令」打出来", async () => {
    const { host, approveCalls } = fakeHost({ approved: [] });
    const result = await run(host, "approve fx");
    expect(approveCalls).toEqual(["fx"]);
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.text).toContain("已批准");
    // 不许盲批：完整命令要看得见
    expect(result.text).toContain("node fixture.mjs");
  });

  it("已经启用过 ⇒ 不重复写记档", async () => {
    const { host, approveCalls } = fakeHost({ approved: ["fx"] });
    const result = await run(host, "approve fx");
    expect(approveCalls).toEqual([]);
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.text).toContain("已经是启用状态");
  });

  it("别名不存在 ⇒ 报错并列出已有的（别让人猜）", async () => {
    const { host, approveCalls } = fakeHost();
    const result = await run(host, "approve ghost");
    expect(approveCalls).toEqual([]);
    expect(result.kind).toBe("error");
    if (result.kind !== "error") return;
    expect(result.text).toContain("没有叫「ghost」");
    expect(result.text).toContain("fx / slow");
  });
});

describe("/mcp reconnect", () => {
  it("已启用的那台 ⇒ 调 reconnect", async () => {
    const { host, reconnectCalls } = fakeHost({ approved: ["fx"] });
    const result = await run(host, "reconnect fx");
    expect(reconnectCalls).toEqual(["fx"]);
    expect(result.kind).toBe("success");
  });

  it("⭐ 没批准的那台 ⇒ **不**调 reconnect，并指向 approve（不许绕过批准）", async () => {
    const { host, reconnectCalls } = fakeHost({ approved: [] });
    const result = await run(host, "reconnect fx");
    expect(reconnectCalls).toEqual([]);
    expect(result.kind).toBe("error");
    if (result.kind !== "error") return;
    expect(result.text).toContain("还没批准");
    expect(result.text).toContain("/mcp approve fx");
  });

  it("底层拒绝重连 ⇒ 报错，不谎报成功", async () => {
    const { host } = fakeHost({ approved: ["fx"], reconnectReturns: false });
    const result = await run(host, "reconnect fx");
    expect(result.kind).toBe("error");
  });
});

describe("/mcp —— 参数形状", () => {
  it.each(["foo", "approve", "reconnect", "approve a b"])(
    "不认识 / 缺参数的写法：%s",
    async (raw) => {
      const { host } = fakeHost();
      const result = await run(host, raw);
      expect(result.kind).toBe("error");
      if (result.kind !== "error") return;
      expect(result.text).toContain("用法");
    },
  );
});
