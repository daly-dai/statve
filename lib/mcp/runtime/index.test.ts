// ============================================================
// lib/mcp/runtime/index.test.ts —— 宿主：配置 + 每请求的工具集合
// ============================================================
// 连接注入假的（真连接那条路在 `manager/stdio` 的集成测试里验过了）。
// 这里要盯的是**装配逻辑**：给不给工具、激活了没有、tool_search 什么时候出现。
// ⚠️ 2026-12-04 起没有"批准过没有"这一层了（配置即授权）。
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
import type { McpConnection, RemoteTool } from "../manager";
import { createMcpHost, getMcpHost, resetMcpHost } from ".";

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

describe("createMcpHost —— 配置与工具装配", () => {
  it("配置文件不存在 ⇒ 没有 server，也没有 tool_search（不注册一把永远搜不到东西的工具）", async () => {
    const host = createMcpHost({
      configPath: join(base, "absent.json"),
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

  it("⭐ 关掉的一台（enabled: false）：不连、不给工具，但读数里还在", async () => {
    // 真实状态（2026-12-04）：用户在配置弹框里关掉了唯一的那台 server。
    // 三件事必须同时成立 —— 少一件都是 bug：
    //   ① 不 spawn（关掉就是为了不跑它）
    //   ② 模型拿不到它的工具（哪怕它以前连上过）
    //   ③ 读数里必须还有它，否则 `/mcp` 会说"0 台 / 还没配置"
    let connects = 0;
    const configPath = writeConfig({
      fs: { ...serverBody(), enabled: false },
    });
    const host = createMcpHost({
      configPath,
      connect: async () => {
        connects++;
        return fakeConnect(FS_TOOLS)();
      },
    });
    try {
      const request = host.toolsForRequest([]);

      // ② 唯一一台被关了 ⇒ 连 `tool_search` 都不该出现（它没有东西可搜）
      expect(request.tools.map((tool) => tool.name)).toEqual(["mcp_status"]);

      // ③ 读数里在，且标成关掉
      expect(request.servers).toEqual([
        expect.objectContaining({ name: "fs", enabled: false, toolCount: 0 }),
      ]);

      // 读数文字走的是同一份 `renderMcpStatus`
      const [status] = request.tools;
      const result = await status.execute({});
      const text =
        result.content[0]?.type === "text" ? result.content[0].text : "";
      expect(text).toContain("MCP：1 台");
      expect(text).toContain("在配置里关掉了");

      // ① 没起过进程
      expect(connects).toBe(0);
    } finally {
      await host.dispose();
    }
  });

  it("配了 + 连上了 ⇒ 给 tool_search，但不给任何远端工具（还没搜过）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const host = createMcpHost({
      configPath,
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
        enabled: true,
      });
    } finally {
      await host.dispose();
    }
  });

  it("激活过 ⇒ 那把工具进 tools（顺序按适配层排好的池子）", async () => {
    const configPath = writeConfig({ fs: serverBody() });
    const host = createMcpHost({
      configPath,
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

  it("⭐ exposure=direct ⇒ 工具直接进 tools，不需要 tool_search（别静默当 deferred）", async () => {
    // 场景来源：GroundAPI 那类 server 只有 9 把工具，`deferred` 反而多一轮检索。
    // 配置里写 direct 就该直给 —— 静默当 deferred 会让配置变成一句空话。
    const configPath = writeConfig({
      fs: { ...serverBody(), exposure: "direct" },
    });
    const host = createMcpHost({
      configPath,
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
    const host = createMcpHost({
      configPath,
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
    const host = createMcpHost({
      configPath,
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
    const host = createMcpHost({
      configPath,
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
    const host = createMcpHost({
      configPath,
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
});

// ============================================================
// 单例：配置改了要生效，但**别在不该动的时候动**
// ============================================================
// 这一组全部是真机撞出来的：改完配置没反应（要重启）、mtime 当真相（同毫秒写两次就漏）。
// ⚠️ 2026-12-04：原来还有两条关于"记档指纹"的（批准一下把自己抖掉 / 外部改记档要生效）——
// 批准门删掉之后它们和那段代码一起没了。**`enabled` 开关现在也走这条路生效**：
// 改 `mcp.json` 的内容 ⇒ 下一请求换宿主 ⇒ 关掉的那台不再连。

describe("getMcpHost —— 单例与「配置改了要生效」", () => {
  afterEach(async () => {
    await resetMcpHost();
  });

  /** 一份临时配置（互不污染，也不碰用户真配置） */
  function tempConfig(): string {
    return writeConfig({
      x: { command: "noop-command", exposure: "direct" },
    });
  }

  it("什么都没变 ⇒ 还是同一个宿主", () => {
    const configPath = tempConfig();
    const first = getMcpHost({ configPath });
    expect(getMcpHost({ configPath })).toBe(first);
  });

  it("⭐ 开关写进文件（`enabled: false`）⇒ 换新宿主（开关靠这条生效，不能丢）", () => {
    const configPath = tempConfig();
    const first = getMcpHost({ configPath });

    // 真实状态：用户在配置弹框里关掉了这台 —— 写手往 `mcp.json` 里加了 `enabled: false`。
    const before = readFileSync(configPath, "utf8");
    writeFileSync(
      configPath,
      before.replace(
        '"exposure": "direct"',
        '"exposure": "direct",\n      "enabled": false',
      ),
      "utf8",
    );

    expect(getMcpHost({ configPath })).not.toBe(first);
  });

  it("只动 mtime、内容没变 ⇒ **不**重建（mtime 不是真相）", () => {
    const configPath = tempConfig();
    const first = getMcpHost({ configPath });

    const stat = statSync(configPath);
    utimesSync(configPath, stat.atime, new Date(stat.mtimeMs + 60_000));

    expect(getMcpHost({ configPath })).toBe(first);
  });

  it("内容变了但 mtime 改回去 ⇒ **仍**重建（同毫秒写两次就漏在这）", () => {
    const configPath = tempConfig();
    const first = getMcpHost({ configPath });

    const stat = statSync(configPath);
    const before = readFileSync(configPath, "utf8");
    // 同长度替换一个字符：专治"靠长度/时间差就能蒙对"的假绿
    writeFileSync(
      configPath,
      before.replace("noop-command", "nooP-command"),
      "utf8",
    );
    utimesSync(configPath, stat.atime, stat.mtime);

    expect(getMcpHost({ configPath })).not.toBe(first);
  });
});
