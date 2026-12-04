// ============================================================
// lib/mcp/runtime/index.test.ts —— 宿主：配置 + 批准 + 每请求的工具集合
// ============================================================
// 连接注入假的（真连接那条路在 `manager/stdio` 的集成测试里验过了）。
// 这里要盯的是**装配逻辑**：批准过没有、激活了没有、tool_search 什么时候出现。
// ============================================================

import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { McpServerConfig } from "../config";
import type { McpConnection, RemoteTool } from "../manager";
import { serverFingerprint } from "../approvals";
import {
  createMcpHost,
  defaultApprovalsPath,
  getMcpHost,
  resetMcpHost,
} from ".";

let base = "";
let seq = 0;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "statve-mcp-runtime-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** 写一份 `mcp.json`，返回路径 */
function writeConfig(servers: Record<string, unknown>): string {
  const filePath = join(base, `mcp-${seq++}.json`);
  writeFileSync(
    filePath,
    JSON.stringify({ mcpServers: servers }, null, 2),
    "utf8",
  );
  return filePath;
}

/** 配套的记档路径（同一层） */
function approvalsFor(configPath: string): string {
  return configPath.replace(/mcp-\d+\.json$/, `approvals-${seq++}.json`);
}

/** 一条假连接：给固定工具、能调、能关（`instructions` 模拟 server 自己声明的那段） */
function fakeConnect(tools: RemoteTool[], instructions?: string) {
  return async (): Promise<McpConnection> => ({
    ...(instructions ? { instructions } : {}),
    listTools: async () => tools,
    callTool: async (rawName) => ({
      ok: true,
      content: [{ type: "text", text: rawName }],
    }),
    close: () => undefined,
  });
}

const FS_TOOLS: RemoteTool[] = [
  { name: "read_file", description: "读文件", inputSchema: { type: "object" } },
  {
    name: "write_file",
    description: "写文件",
    inputSchema: { type: "object" },
  },
];

function serverBody(): Record<string, unknown> {
  return {
    command: "npx",
    args: ["-y", "fake"],
    env: {},
    exposure: "deferred",
  };
}

/** 等条件成立（懒连接是异步的） */
async function waitFor(predicate: () => boolean, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  return false;
}

/** 用当前配置算出的指纹写一份"已批准"记档 */
function approveOnDisk(
  approvalsPath: string,
  configPath: string,
  host: { servers: McpServerConfig[] },
) {
  const server = host.servers[0];
  writeFileSync(
    approvalsPath,
    JSON.stringify({
      [server.name]: {
        fingerprint: serverFingerprint(server),
        approvedAt: "2026-12-01T00:00:00.000Z",
      },
    }),
    "utf8",
  );
  // 配置路径本身没被用到，但留着让调用处读起来完整
  void configPath;
}

describe("createMcpHost —— 配置与批准", () => {
  it("配置文件不存在 ⇒ 没有 server，也没有 tool_search（不注册一把永远搜不到东西的工具）", async () => {
    const host = createMcpHost({
      configPath: join(base, "absent.json"),
      approvalsPath: join(base, "absent-approvals.json"),
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      expect(host.servers).toEqual([]);
      const request = host.toolsForRequest([]);
      // 0 台也有一把 `mcp_status`（C82）：模型被问「MCP 状态」时唯一的依据
      expect(request.tools.map((tool) => tool.name)).toEqual(["mcp_status"]);
      expect(request.problems).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  it("⭐ 0 台也注册 mcp_status，且执行后能说出配置路径（C82 真机事故的防线）", async () => {
    // 事故现场：用户问「帮我看一下 mcp 的状态」，模型去翻 Claude Code / VS Code
    // 的配置文件 —— 因为它手上没有任何能回答这个问题的东西。
    const configPath = join(base, "absent-status.json");
    const host = createMcpHost({
      configPath,
      approvalsPath: join(base, "absent-status-approvals.json"),
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      const [status] = host.toolsForRequest([]).tools;
      expect(status.name).toBe("mcp_status");
      expect(status.annotations?.readOnlyHint).toBe(true); // 只读 ⇒ 不弹审批框

      const result = await status.execute({});
      const [content] = result.content;
      expect(content.type === "text" ? content.text : "").toContain(configPath);
      expect(content.type === "text" ? content.text : "").toContain(
        "MCP：0 台",
      );
    } finally {
      await host.dispose();
    }
  });

  it("批准过 + 连上了 ⇒ 给 tool_search，但不给任何远端工具（还没搜过）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const approvalsPath = approvalsFor(configPath);
    const pre = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    approveOnDisk(approvalsPath, configPath, pre);
    await pre.dispose();

    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      expect(host.toolsForRequest([]).tools.map((tool) => tool.name)).toEqual([
        "mcp_status",
      ]); // 第一次：踢一脚
      expect(
        await waitFor(() => host.manager.snapshot()[0].state === "ready"),
      ).toBe(true);

      const request = host.toolsForRequest([]);
      expect(request.tools.map((tool) => tool.name)).toEqual([
        "tool_search",
        "mcp_status",
      ]);
      expect(request.servers[0]).toMatchObject({
        name: "fs",
        state: "ready",
        toolCount: 2,
        approved: true,
      });
    } finally {
      await host.dispose();
    }
  });

  it("激活过 ⇒ 那把工具进 tools（顺序按适配层排好的池子）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const approvalsPath = approvalsFor(configPath);
    const pre = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    approveOnDisk(approvalsPath, configPath, pre);
    await pre.dispose();

    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      host.toolsForRequest([]);
      await waitFor(() => host.manager.snapshot()[0].state === "ready");

      const messages = [
        {
          role: "toolResult",
          content: [{ type: "text", text: "[activated: mcp__fs__read_file]" }],
        },
      ];
      const request = host.toolsForRequest(messages);
      expect(request.tools.map((tool) => tool.name)).toEqual([
        "mcp__fs__read_file",
        "tool_search",
        "mcp_status",
      ]);
    } finally {
      await host.dispose();
    }
  });

  it("没批准 ⇒ pending，且不会去连（未批准的 server 不该起进程）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const host = createMcpHost({
      configPath,
      approvalsPath: approvalsFor(configPath),
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      const request = host.toolsForRequest([]);
      // 待批准 ⇒ 一把远端工具都不给、也不给 tool_search（搜也搜不到东西）；
      // 只剩那把"查状态的手"，这样模型还能把"它没启用"说出来
      expect(request.tools.map((tool) => tool.name)).toEqual(["mcp_status"]);
      expect(request.servers[0]).toMatchObject({
        name: "fs",
        state: "pending",
        approved: false,
      });
    } finally {
      await host.dispose();
    }
  });

  it("⭐ 配置改了一个参数 ⇒ 旧记档失效，回到待批准（安全性核心）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const approvalsPath = approvalsFor(configPath);
    // 先按**旧**配置写一份批准
    const oldServer: McpServerConfig = {
      name: "fs",
      command: "npx",
      args: ["-y", "fake"],
      env: {},
      exposure: "deferred",
    };
    writeFileSync(
      approvalsPath,
      JSON.stringify({
        fs: { fingerprint: serverFingerprint(oldServer), approvedAt: "x" },
      }),
      "utf8",
    );

    // 配置被改成另一个命令（模拟"批准过之后把 command 换掉"）
    const changedPath = writeConfig({
      fs: { ...serverBody(), command: "node" },
    });

    const host = createMcpHost({
      configPath: changedPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      expect(host.toolsForRequest([]).servers[0]).toMatchObject({
        state: "pending",
        approved: false,
      });
    } finally {
      await host.dispose();
    }
    void configPath;
  });

  it("approve() ⇒ 落盘 + 可以连（第 6 步的同意框就调它）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const approvalsPath = approvalsFor(configPath);
    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      host.approve("fs");
      expect(host.toolsForRequest([]).servers[0].approved).toBe(true);
      expect(
        await waitFor(() => host.manager.snapshot()[0].state === "ready"),
      ).toBe(true);
      // 记档真的落盘了（重启后仍然算）
      const raw = JSON.parse(readFileSync(approvalsPath, "utf8")) as Record<
        string,
        { fingerprint: string }
      >;
      expect(raw.fs.fingerprint).toBe(serverFingerprint(host.servers[0]));
    } finally {
      await host.dispose();
    }
  });

  it("⭐ exposure=direct ⇒ 工具直接进 tools，不需要 tool_search（别静默当 deferred）", async () => {
    // 场景来源：GroundAPI 那类 server 只有 9 把工具，`deferred` 反而多一轮检索。
    // 配置里写 direct 就该直给 —— 静默当 deferred 会让配置变成一句空话。
    const configPath = writeConfig({
      fs: { ...serverBody(), exposure: "direct" },
    });
    const approvalsPath = approvalsFor(configPath);
    const pre = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    approveOnDisk(approvalsPath, configPath, pre);
    await pre.dispose();

    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      host.toolsForRequest([]);
      await waitFor(() => host.manager.snapshot()[0].state === "ready");
      const names = host.toolsForRequest([]).tools.map((tool) => tool.name);
      expect(names).toEqual([
        "mcp__fs__read_file",
        "mcp__fs__write_file",
        "mcp_status",
      ]);
      expect(names).not.toContain("tool_search");
    } finally {
      await host.dispose();
    }
  });

  it("默认 deferred ⇒ 只给 tool_search（两档行为必须不同）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const approvalsPath = approvalsFor(configPath);
    const pre = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    approveOnDisk(approvalsPath, configPath, pre);
    await pre.dispose();

    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      host.toolsForRequest([]);
      await waitFor(() => host.manager.snapshot()[0].state === "ready");
      expect(host.toolsForRequest([]).tools.map((tool) => tool.name)).toEqual([
        "tool_search",
        "mcp_status",
      ]);
    } finally {
      await host.dispose();
    }
  });

  it("⭐ tool_search 命中 ⇒ onActivate 拿到**真工具**（同一轮就能注册，C86）", async () => {
    // 真机事故（2026-12-03）：`tool_search` 说"下一轮可以直接调用"，模型下一轮逐把
    // 调用全是 `Tool not found` —— 因为激活只写进 `messages`、要等**下一次请求**才重放。
    // 修法：命中时把真工具交出去，由装配层当场注册进这一代的注册表。
    const configPath = writeConfig({ fs: serverBody() });
    const approvalsPath = approvalsFor(configPath);
    const pre = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    approveOnDisk(approvalsPath, configPath, pre);
    await pre.dispose();

    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      host.toolsForRequest([]);
      await waitFor(() => host.manager.snapshot()[0].state === "ready");

      const activated: string[] = [];
      const request = host.toolsForRequest([], {
        onActivate: (tool) => activated.push(tool.name),
      });
      const search = request.tools.find((tool) => tool.name === "tool_search");
      expect(search).toBeDefined();

      await search!.execute({ server: "fs" });

      // 顺序跟 deferredTools 一致（适配层已按公开名排好）
      expect(activated).toEqual(["mcp__fs__read_file", "mcp__fs__write_file"]);
    } finally {
      await host.dispose();
    }
  });

  it("⭐ 读数的 description：配置没写 ⇒ 用 server 的 instructions 第一行（2026-12-04）", async () => {
    // 现场：提示词里只有「fs：2 把工具」⇒ 模型不知道这台是干什么的。
    // pi 的优先序是 `config.description` → `connection.instructions`。
    const configPath = writeConfig({ fs: serverBody() });
    const approvalsPath = approvalsFor(configPath);
    const pre = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(
        FS_TOOLS,
        "File system tools for reading files\n第二行不该进提示词",
      ),
    });
    approveOnDisk(approvalsPath, configPath, pre);
    await pre.dispose();

    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(
        FS_TOOLS,
        "File system tools for reading files\n第二行不该进提示词",
      ),
    });
    try {
      host.toolsForRequest([]);
      await waitFor(() => host.manager.snapshot()[0].state === "ready");

      expect(host.toolsForRequest([]).servers[0]?.description).toBe(
        "File system tools for reading files",
      );
    } finally {
      await host.dispose();
    }
  });

  it("配置写了 description ⇒ 优先用它（不用 instructions）", async () => {
    const configPath = writeConfig({
      fs: { ...serverBody(), description: "配置里写的说明" },
    });
    const approvalsPath = approvalsFor(configPath);
    const pre = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS, "服务器自己说的"),
    });
    approveOnDisk(approvalsPath, configPath, pre);
    await pre.dispose();

    const host = createMcpHost({
      configPath,
      approvalsPath,
      connect: fakeConnect(FS_TOOLS, "服务器自己说的"),
    });
    try {
      host.toolsForRequest([]);
      await waitFor(() => host.manager.snapshot()[0].state === "ready");
      expect(host.toolsForRequest([]).servers[0]?.description).toBe(
        "配置里写的说明",
      );
    } finally {
      await host.dispose();
    }
  });

  it("配置里有坏 server ⇒ problems 带出来（不影响别的）", async () => {
    const configPath = writeConfig({
      broken: { args: ["-y", "x"] },
      fs: serverBody(),
    });
    const host = createMcpHost({
      configPath,
      approvalsPath: approvalsFor(configPath),
      connect: fakeConnect(FS_TOOLS),
    });
    try {
      const request = host.toolsForRequest([]);
      expect(request.servers.map((server) => server.name)).toEqual(["fs"]);
      expect(request.problems).toHaveLength(1);
      expect(request.problems[0]).toMatchObject({
        scope: "server",
        server: "broken",
      });
    } finally {
      await host.dispose();
    }
  });

  it("defaultApprovalsPath：与 mcp.json 同层", () => {
    expect(defaultApprovalsPath()).toMatch(/mcp-approvals\.json$/);
  });
});

// ============================================================
// 单例：配置改了要生效，但**别在不该动的时候动**
// ============================================================
// 这一组全部是 2026-12-02 真机撞出来的：改完配置没反应（要重启）、
// 批准一下把自己抖掉（刚连上的子进程被关掉重建）、mtime 当真相（同毫秒写两次就漏）。

describe("getMcpHost —— 单例与「配置改了要生效」", () => {
  afterEach(async () => {
    await resetMcpHost();
  });

  /** 一份临时配置 + 配套记档路径（互不污染，也不碰用户真配置） */
  function tempPaths(): { configPath: string; approvalsPath: string } {
    const configPath = writeConfig({
      x: { command: "noop-command", exposure: "direct" },
    });
    return { configPath, approvalsPath: approvalsFor(configPath) };
  }

  it("什么都没变 ⇒ 还是同一个宿主", () => {
    const { configPath, approvalsPath } = tempPaths();
    const first = getMcpHost({ configPath, approvalsPath });
    expect(getMcpHost({ configPath, approvalsPath })).toBe(first);
  });

  it("批准之后还是同一个宿主（否则会把刚连上的连接连同子进程关掉重建）", () => {
    const { configPath, approvalsPath } = tempPaths();
    const first = getMcpHost({ configPath, approvalsPath });

    first.approve("x");

    // 「批准」自己会写记档。指纹不跟着刷新的话，下一个请求就会以为
    // "配置变了"，把刚连上的宿主 dispose 掉 —— 白起一次子进程。
    expect(first.approvals).toHaveProperty("x");
    expect(getMcpHost({ configPath, approvalsPath })).toBe(first);
  });

  it("**外部**改了记档 ⇒ 换新宿主（撤销批准要生效，这条不能丢）", () => {
    const { configPath, approvalsPath } = tempPaths();
    const first = getMcpHost({ configPath, approvalsPath });

    // 真实状态：用户手改/删了 `mcp-approvals.json`（撤销一台的批准）。
    writeFileSync(approvalsPath, "{}", "utf8");

    expect(getMcpHost({ configPath, approvalsPath })).not.toBe(first);
  });

  it("只动 mtime、内容没变 ⇒ **不**重建（mtime 不是真相）", () => {
    const { configPath, approvalsPath } = tempPaths();
    const first = getMcpHost({ configPath, approvalsPath });

    const stat = statSync(configPath);
    utimesSync(configPath, stat.atime, new Date(stat.mtimeMs + 60_000));

    expect(getMcpHost({ configPath, approvalsPath })).toBe(first);
  });

  it("内容变了但 mtime 改回去 ⇒ **仍**重建（同毫秒写两次就漏在这）", () => {
    const { configPath, approvalsPath } = tempPaths();
    const first = getMcpHost({ configPath, approvalsPath });

    const stat = statSync(configPath);
    const before = readFileSync(configPath, "utf8");
    // 同长度替换一个字符：专治"靠长度/时间差就能蒙对"的假绿
    writeFileSync(
      configPath,
      before.replace("noop-command", "nooP-command"),
      "utf8",
    );
    utimesSync(configPath, stat.atime, stat.mtime);

    expect(getMcpHost({ configPath, approvalsPath })).not.toBe(first);
  });
});
