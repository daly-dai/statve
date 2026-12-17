// ============================================================
// lib/commands/mcp/index.test.ts —— `/mcp`：只列状态（没有子命令）
// ============================================================
// 假宿主收窄到命令真正用到的两样：配置清单（`servers`）+ 读数。
//
// ⚠️ 2026-12-04 两道删减，都在这里留了回归防线：
//   ① `/mcp approve` —— 随批准门一起删（配置即授权，`doc/plan/c83-mcp-trust.md` ⑦）
//   ② `/mcp reconnect` —— 用户：「reconnect 也没啥用的 咱们不是有 reload 吗」
// 两者现在都必须报"不认识的参数"，**不能静默当成别名**（静默比报错难查得多）。
//
// ⚠️ 2026-12-08（C85）：正常路径的产物从 `success` 改成 **`notice`** ——
// 它要作为一条消息落进会话（多行、可回看），不再走底部横幅。断言随之改成 `notice`。
// ============================================================

import { describe, expect, it } from "vitest";
import type { McpConfigProblem, McpServerConfig } from "../../mcp/config";
import type { McpToolProblem } from "../../mcp/tools";
import {
  MCP_USAGE,
  renderMcpStatus,
  type McpServerReadout,
} from "../../mcp/status";
import { defaultMcpConfigPath } from "../../mcp/runtime";
import { createMcpCommand, type McpCommandHost } from ".";

const FX: McpServerConfig = {
  name: "fx",
  transport: "stdio",
  command: "node",
  args: ["fixture.mjs"],
  env: {},
  exposure: "direct",
  enabled: true,
};

const SLOW: McpServerConfig = {
  name: "slow",
  transport: "stdio",
  command: "npx",
  args: ["-y", "some-mcp"],
  env: {},
  exposure: "deferred",
  enabled: true,
};

/** 关掉的那台（`enabled: false`）—— 读数里 state 恒为 `stopped` */
const OFF: McpServerConfig = {
  name: "off",
  transport: "stdio",
  command: "npx",
  args: ["-y", "off-mcp"],
  env: {},
  exposure: "deferred",
  enabled: false,
};

type FakeInit = {
  servers?: McpServerConfig[];
  problems?: Array<McpConfigProblem | McpToolProblem>;
  /** 覆盖某台的状态（默认开着的 = ready，关掉的 = stopped） */
  states?: Record<string, McpServerReadout["state"]>;
};

/** 一台假宿主：读数的 state 由 `enabled` 推导（可用 `states` 覆盖） */
function fakeHost(init: FakeInit = {}) {
  const servers = init.servers ?? [FX, SLOW];
  const problems = init.problems ?? [];

  const readouts = (): McpServerReadout[] =>
    servers.map((server) => ({
      name: server.name,
      exposure: server.exposure,
      state:
        init.states?.[server.name] ?? (server.enabled ? "ready" : "stopped"),
      toolCount: server.enabled ? 3 : 0,
      enabled: server.enabled,
    }));

  const host: McpCommandHost = {
    servers,
    toolsForRequest() {
      return { servers: readouts(), problems };
    },
  };

  return { host, readouts };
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
  it("列出每台的状态与工具数（没有「待批准」这一档了）", async () => {
    const { host } = fakeHost();
    const result = await run(host, "");
    expect(result.kind).toBe("notice");
    if (result.kind !== "notice") return;

    expect(result.text).toContain("MCP：2 台（已连接 2）");
    expect(result.text).toContain("fx · 3 把工具");
    expect(result.text).not.toContain("批准");
    expect(result.text).toContain("用法");
  });

  it("关掉的那台：列出来并说「在配置里关掉了」，不当成没配", async () => {
    // 真实状态（2026-12-04）：用户在配置弹框里关了 `weather`，然后敲 `/mcp`。
    // 这时说"0 台"就是对着自己的配置文件说假话。
    const { host } = fakeHost({ servers: [OFF] });
    const result = await run(host, "");
    expect(result.kind).toBe("notice");
    if (result.kind !== "notice") return;

    expect(result.text).toContain("MCP：1 台（已连接 0 · 已关闭 1）");
    expect(result.text).toContain("在配置里关掉了");
  });

  it("刚打开开关、连接还没开始 ⇒ 说「准备连接中」，不说「还没开始连」", async () => {
    // 真实状态：用户刚在弹框里打开了这台，紧接着敲 `/mcp`，读到的是 idle
    // （本命令自己踢了懒连接一脚，连接在下一个微任务才真正起步）。
    const { host } = fakeHost({ states: { fx: "idle" } });
    const result = await run(host, "");
    expect(result.kind).toBe("notice");
    if (result.kind !== "notice") return;
    expect(result.text).toContain("fx · 准备连接中");
    expect(result.text).not.toContain("还没开始连");
  });

  it("一台都没配 ⇒ 说清配置写在哪、改完敲 /reload", async () => {
    const { host } = fakeHost({ servers: [] });
    const result = await run(host, "");
    expect(result.kind).toBe("notice");
    if (result.kind !== "notice") return;
    expect(result.text).toContain("MCP：0 台");
    expect(result.text).toContain("mcp.json");
    expect(result.text).toContain("/reload");
  });

  it("⚠️ 文字与 mcp_status 工具**同源**（共用 renderMcpStatus，不许各写一份）", async () => {
    // 分叉的代价：用户看到的和模型看到的不是一回事，排障时两边互相打脸。
    const { host, readouts } = fakeHost();
    const result = await run(host, "");
    expect(result.kind).toBe("notice");
    if (result.kind !== "notice") return;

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
      problems: [
        {
          scope: "server",
          server: "groundapi",
          message: "第一版只支持 stdio",
        },
        { scope: "file", message: "JSON 第 3 行少个逗号" },
      ],
    });
    const result = await run(host, "");
    expect(result.kind).toBe("notice");
    if (result.kind !== "notice") return;
    expect(result.text).toContain("配置问题 2 条");
    expect(result.text).toContain("groundapi：第一版只支持 stdio");
    expect(result.text).toContain("配置文件：JSON 第 3 行少个逗号");
  });
});

describe("/mcp —— 它已经没有子命令了", () => {
  it.each(["foo", "approve", "approve fx", "reconnect", "reconnect fx", "a b"])(
    "任何参数都是用法错：%s",
    async (raw) => {
      const { host } = fakeHost();
      const result = await run(host, raw);
      expect(result.kind).toBe("error");
      if (result.kind !== "error") return;
      expect(result.text).toContain("不认识的参数");
      expect(result.text).toContain("用法");
    },
  );

  it("⭐ 用法行把恢复动作指向 `/reload`（approve / reconnect 都不许回潮）", async () => {
    expect(MCP_USAGE).toContain("/reload");
    expect(MCP_USAGE).not.toContain("approve");
    expect(MCP_USAGE).not.toContain("reconnect");
  });
});
