// ============================================================
// lib/mcp/manager/stdio/index.test.ts —— **真机**集成测试（起真进程）
// ============================================================
// 前面那些单测证明"状态机对"，这一条证明"**基座能跑**"：
// 官方 Client + 官方 stdio 传输 + 一个真的 server 进程，从握手到调用到关闭。
//
// 夹具 = 同目录的 `fixture-server.mjs`（手写 JSON-RPC over stdio，不依赖任何 SDK）。
// 可执行文件用 `process.execPath`（当前这个 node 的绝对路径）—— 不依赖 PATH，
// 换台机器也不会因为"找不到 node"而假红。
// ============================================================

import { execPath, platform } from "node:process";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { McpStdioConfig } from "../../config";
import { createMcpManager } from "..";
import { createStdioConnection, killProcessTree } from ".";

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixture-server.mjs",
);

/** 专门返回畸形结果的夹具（F9）—— 为什么单独一个文件见它自己的文件头 */
const BAD_FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixture-bad-server.mjs",
);

/**
 * 「起得来 + 有孙进程 + 握手报错」的夹具（C95 ④）—— 为什么必须另造一个见它自己的文件头：
 * 另外两个夹具分别走「握手成功」和「握手超时」，**都不是** ④ 要修的那条路。
 */
const HANDSHAKE_ERROR_FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixture-handshake-error.mjs",
);

/**
 * 「连着但不再响应」的夹具（C94 用过的那个）：`tools/call` 永不回。
 * C99 ① 用它验证"取消真的能打断一次在飞的真实调用"（不是只打断我们自己的 Promise）。
 */
const STALL_FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixture-stall-server.mjs",
);

function fixtureConfig(
  overrides: Partial<McpStdioConfig> = {},
): McpStdioConfig {
  return {
    name: "fixture",
    transport: "stdio",
    command: execPath,
    args: [FIXTURE],
    env: {},
    exposure: "deferred",
    enabled: true,
    ...overrides,
  };
}

describe("createStdioConnection —— 起真进程", () => {
  it("握手 → listTools → callTool → close 一路通", async () => {
    const connection = await createStdioConnection(fixtureConfig());
    try {
      const tools = await connection.listTools();
      // 顺序就是 server 报的顺序，我们这层不排序（排序是适配层的事）
      expect(tools.map((tool) => tool.name)).toEqual([
        "echo",
        "whoami",
        "fail",
      ]);
      expect(tools[0].description).toMatch(/原样返回/);
      expect(tools[0].inputSchema).toMatchObject({ type: "object" });

      const echoed = await connection.callTool("echo", { text: "hi" });
      expect(echoed.ok).toBe(true);
      if (!echoed.ok) return;
      expect(JSON.stringify(echoed.content)).toContain("echo:hi");
    } finally {
      await connection.close();
    }
  });

  it("server 声明的注解会带上来；没声明的工具不凭空造默认值", async () => {
    // 第 7 步（E5）：审批层靠这个判"要不要问人"。
    // 两条都要：带了（echo）、没带（whoami）—— 后者必须**不出现**字段，
    // 否则"server 没说"会被我们伪造一句"它说的"。
    const connection = await createStdioConnection(fixtureConfig());
    try {
      const tools = await connection.listTools();
      const echo = tools.find((tool) => tool.name === "echo");
      const whoami = tools.find((tool) => tool.name === "whoami");
      expect(echo?.annotations).toEqual({
        readOnlyHint: true,
        openWorldHint: false,
      });
      expect(whoami?.annotations).toBeUndefined();
    } finally {
      await connection.close();
    }
  });

  it("配置里的 env 真的进了子进程；isError 走 ok:false", async () => {
    // 真实状态：绝大多数 server 要靠 token 才有工具可用 ⇒ env 穿透是硬需求。
    // 传的值故意不是 ASCII 单词（`s3cret` 里的 3 也顺带证明没被当成数字处理）。
    const connection = await createStdioConnection(
      fixtureConfig({ env: { STATVE_FIXTURE_TOKEN: "s3cret" } }),
    );
    try {
      const whoami = await connection.callTool("whoami", {
        key: "STATVE_FIXTURE_TOKEN",
      });
      expect(whoami.ok).toBe(true);
      expect(JSON.stringify(whoami)).toContain("STATVE_FIXTURE_TOKEN=s3cret");

      const failed = await connection.callTool("fail", {});
      // isError 是"工具自己说失败了"：给模型看人话，不是协议异常
      expect(failed).toEqual({ ok: false, error: "我失败了" });
    } finally {
      await connection.close();
    }
  });

  it("C3：本进程的环境变量（API key 之类）**不会**漏给 server", async () => {
    // 真实状态：官方给的 `getDefaultEnvironment()` 是**白名单**，我们把它和配置里
    // 的 env 合并。上面那条只验了"配置里的 env 进得去"（反方向）—— 只验反方向的话，
    // 把整个 `process.env` 原样传下去也照样绿。这条钉住白名单真的在起作用。
    const saved = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = "should-not-leak";
    try {
      const connection = await createStdioConnection(fixtureConfig());
      try {
        const whoami = await connection.callTool("whoami", {
          key: "DEEPSEEK_API_KEY",
        });
        expect(JSON.stringify(whoami)).toContain("DEEPSEEK_API_KEY=<未设置>");
      } finally {
        await connection.close();
      }
    } finally {
      if (saved === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = saved;
    }
  });

  it.skipIf(platform !== "win32")(
    "C4：白名单没误杀 Windows 必需的环境（PATHEXT / WINDIR）",
    async () => {
      // 白名单开得太狠的后果不是"更安全"，而是 `npx` / `node` 直接起不来 ——
      // 所以它必须有下限。这条和 C3 是一对：一个防多、一个防少。
      const connection = await createStdioConnection(fixtureConfig());
      try {
        for (const key of ["PATHEXT", "WINDIR"]) {
          const whoami = await connection.callTool("whoami", { key });
          expect(JSON.stringify(whoami)).not.toContain(`${key}=<未设置>`);
        }
      } finally {
        await connection.close();
      }
    },
  );

  it("D2：翻 `auto`（协议版本协商实验档）仍然连得上、工具照旧", async () => {
    // 6.9-0b 的子开关：默认 legacy，`auto` 会先探测新代次再回退。
    // 用我们这个只懂 legacy 的 fixture 来验"回退这条路真的存在"。
    const connection = await createStdioConnection(
      fixtureConfig({ versionNegotiation: "auto" }),
    );
    try {
      const tools = await connection.listTools();
      expect(tools.map((tool) => tool.name)).toEqual([
        "echo",
        "whoami",
        "fail",
      ]);
    } finally {
      await connection.close();
    }
  });

  it("server 进程被杀 ⇒ onClosed 收到一句人话（manager 据此进 backoff）", async () => {
    const connection = await createStdioConnection(fixtureConfig());
    const closed = new Promise<string>((resolve) => {
      connection.onClosed?.(resolve);
    });

    const pid = connection.pid?.();
    expect(typeof pid).toBe("number");
    // 模拟"server 自己崩了"：真杀进程，真断线
    process.kill(pid as number, "SIGTERM");

    await expect(closed).resolves.toMatch(/退出|关闭|断开/);
  });

  it("F2：server 起了但永不回 initialize ⇒ 到点失败（不无限挂住）", async () => {
    // 2026-12-08 实测出来的真状态：`node -e "setInterval(()=>{},1000)"` 进程在、
    // 但永远不说一句话。修之前 `connect()` 无限等（探针跑过 300 秒都没失败），
    // 管理器会永远停在 connecting。这里把超时压到 300ms 来验"到点会失败"。
    const started = Date.now();
    let error: Error | undefined;
    try {
      await createStdioConnection(
        fixtureConfig({ args: ["-e", "setInterval(()=>{},1000)"] }),
        { connectTimeoutMs: 300 },
      );
    } catch (reason) {
      error = reason as Error;
    }

    expect(error?.message).toMatch(/没有完成握手/);
    // C94：还要说清"卡在握手"和试的那条命令（详案 3.3 的前两段）
    expect(error?.message).toContain("卡在：握手");
    expect(error?.message).toContain("试的命令：");
    // 到点就回，别把测试自己挂死（300ms 的超时 + 杀进程，给 5s 余量）
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("命令不存在 ⇒ 抛错并带上**具体**原因（不静默、不谎报成功）", async () => {
    // 冒烟 S4 抓到过一个问题：官方会把 spawn 失败交给 onerror，而 connect()
    // 只得到一句 "Connection closed" ⇒ 用户看不出是"命令不存在"。
    await expect(
      createStdioConnection(
        fixtureConfig({ command: "statve-no-such-command-xyz" }),
      ),
    ).rejects.toThrow(
      /连不上 MCP server「fixture」[\s\S]*(ENOENT|not found|spawn)/i,
    );
  });

  /**
   * C95 ④：**握手报错**那条路也要把进程树收干净。
   *
   * 为什么断言看**孙进程**、不看直接子进程：官方 `close()` 会对直接子进程发 SIGTERM/SIGKILL
   * （`stdio.mjs:181-205`）—— 修不修它都会死 ⇒ 那种断言在修之前也是绿的，测不出这个 bug。
   * 而 `npx` 起 server 是四层链，漏的正是**后代**。
   * 孙进程 pid 从**失败文本第三段**（server stderr）里取：走的是真实管道（11.5 ② 夹具纪律）。
   */
  it.skipIf(platform !== "win32")(
    "④ 握手报错 ⇒ 孙进程不能留成孤儿（杀进程树要走到后代）",
    async () => {
      let error: Error | undefined;
      try {
        await createStdioConnection(
          fixtureConfig({ args: [HANDSHAKE_ERROR_FIXTURE] }),
        );
      } catch (reason) {
        error = reason as Error;
      }

      expect(error?.message).toContain("卡在：握手");
      const match = error?.message.match(/grandchild=(\d+)/);
      expect(match).toBeTruthy();
      const grandchildPid = Number(match?.[1]);
      expect(grandchildPid).toBeGreaterThan(0);

      // 修好之后：杀树到得了后代 ⇒ 这个 pid 已经不在了（`process.kill(pid, 0)` 抛错）
      const alive = (() => {
        try {
          process.kill(grandchildPid, 0);
          return true;
        } catch {
          return false;
        }
      })();

      // 红的时候（还没修）它确实还活着 —— 别把孤儿留给本机
      if (alive) await killProcessTree(grandchildPid);

      expect(alive).toBe(false);
    },
    20_000,
  );

  /**
   * 「stderr 混着 GBK + UTF-8，然后握手报错」的夹具（C101）——
   * 别的夹具往 stderr 写的是 ASCII，**解错了也看不出来**，测不出这个 bug。
   */
  const GBK_STDERR_FIXTURE = join(
    dirname(fileURLToPath(import.meta.url)),
    "fixture-gbk-stderr.mjs",
  );

  /**
   * C101：stderr 尾巴必须**按真编码**解。
   *
   * 病根不在显示层：`setEncoding("utf8")` 把字节变字符串的那一刻，解不出来的
   * 字节就变成 `�` 且**原始字节没留副本** —— 所以修的地方是读取点。
   */
  describe("C101 —— stderr 尾巴的编码", () => {
    it("GBK 行与 UTF-8 行混在同一个尾巴里 ⇒ 都解成人话", async () => {
      let error: Error | undefined;
      try {
        await createStdioConnection(
          fixtureConfig({ args: [GBK_STDERR_FIXTURE] }),
        );
      } catch (reason) {
        error = reason as Error;
      }

      expect(error?.message).toContain("卡在：握手");
      // GBK 那行（真·cmd 的报错原文）—— 修之前这里是 `²»ÊÇÄÚ²¿…`
      expect(error?.message).toContain("不是内部或外部命令");
      // 同一尾巴里 UTF-8 那行也不能被误判
      expect(error?.message).toContain("连不上（这行是 UTF-8）");
    });

    it("原始字节超 8000 ⇒ 丢掉半截头行、尾部标记保留", async () => {
      let error: Error | undefined;
      try {
        await createStdioConnection(
          fixtureConfig({ args: [GBK_STDERR_FIXTURE, "--flood"] }),
        );
      } catch (reason) {
        error = reason as Error;
      }

      const tail = error?.message.split("--- server stderr ---")[1] ?? "";
      expect(tail).toContain("TAIL-MARK");
      // 首行落在 8000 字节窗口之外 ⇒ 不该出现
      expect(tail).not.toContain("FIRST-LINE-MARK");
      // 窗口起点必然落在某行中间；丢掉这半截之后，第一行必须是整 80 个 x。
      // 旧实现（按 2000 **字符**截）在这里只给出 45 个 x —— 红过，见详案 4.2④。
      const firstLine = tail.trim().split("\n")[0] ?? "";
      expect(firstLine).toBe("x".repeat(80));
    });
  });

  it("C99 ①：真进程 + 真 SDK —— 调用中途取消会立刻回来（不等 60s）", async () => {
    // 为什么这条必须用真进程：单元测试只能证明"我们不再等"，证明不了
    // **信号真的传到了 SDK**（传丢了的话，远端那次调用会一直挂着）。
    const connection = await createStdioConnection(
      fixtureConfig({ args: [STALL_FIXTURE] }),
      { connectTimeoutMs: 5_000 },
    );
    try {
      const controller = new AbortController();
      const startedAt = Date.now();
      const pending = connection.callTool(
        "echo",
        { text: "x" },
        { signal: controller.signal },
      );
      setTimeout(() => controller.abort(), 100);

      await expect(pending).rejects.toThrow(); // SDK 抛 AbortError
      expect(Date.now() - startedAt).toBeLessThan(2_000); // 不是 60s 的调用上限
    } finally {
      await connection.close();
    }
  });

  it("C94：失败文本三段 —— 卡在哪一步 + 试的那条命令 + 原始原因", async () => {
    // 为什么第 ② 段必须存在：`npx` 起不来时 `ENOENT` 表示"npx 不在 PATH"，
    // 不是"包名写错"。不给命令，用户会去改一个本来没错的包名（详案 3.3）。
    let error: Error | undefined;
    try {
      await createStdioConnection(
        fixtureConfig({
          command: "statve-no-such-command-xyz",
          args: ["-y", "x"],
        }),
      );
    } catch (reason) {
      error = reason as Error;
    }

    expect(error?.message).toContain("卡在：起进程");
    expect(error?.message).toContain(
      "试的命令：statve-no-such-command-xyz -y x",
    );
    expect(error?.message).toMatch(/ENOENT|not found|spawn/i);
  });

  it("和 manager 接起来：懒连接 → ready → 调通（装配点将来看到的就是这个组合）", async () => {
    // 这一步才是"基座能跑"：单独测连接、单独测状态机都不算 ——
    // 必须是「manager 用真实连接工厂」这一对。
    const manager = createMcpManager({
      servers: [fixtureConfig({ name: "fixture" })],
      // manager 的 `connect` 收的是两类配置的联合；这条测试只喂 stdio，
      // 所以这里收窄一下参数类型（生产那侧由 `lib/mcp/runtime` 按 transport 分流）
      connect: (config) => createStdioConnection(config as McpStdioConfig),
    });

    try {
      // 懒连接：第一次快照时还没连（这是设计，不是缺陷）
      expect(manager.snapshot()[0].state).toBe("idle");
      expect(await waitFor(() => manager.snapshot()[0].state === "ready")).toBe(
        true,
      );

      expect(manager.snapshot()[0].tools).toHaveLength(3);
      const result = await manager.callTool({
        server: "fixture",
        tool: "echo",
        args: { text: "via manager" },
      });
      expect(JSON.stringify(result)).toContain("via manager");
    } finally {
      await manager.dispose();
    }
  });
});

describe("F9 —— 远端返回畸形 result（真进程，看官方 SDK 的校验在不在）", () => {
  // 2026-12-08 实测出来的真实行为（比"期望"更有信息量）：
  //   · `content: [42]`  → 官方 SDK **当场拒绝**（`SdkError: Invalid result for tools/call`，
  //     错误码 `invalid_union`）⇒ 垃圾根本到不了我们的适配层。这条钉住它。
  //   · `result: null`    → **不快速失败**，一直挂到 SDK 的请求超时（默认 60s）；
  //     生产上 manager 的 `callTimeoutMs`（也 60s）会兜住它。60 秒的东西不进 CI，
  //     实测记录写在 `doc/plan/c1-mcp.md` 的 7.3 表里。
  it("content 里放原语（42）⇒ 官方 SDK 当场拒绝（错误不进模型上下文）", async () => {
    const connection = await createStdioConnection(
      fixtureConfig({ name: "bad", args: [BAD_FIXTURE] }),
    );
    try {
      await expect(connection.callTool("content_42", {})).rejects.toThrow(
        /Invalid result for tools\/call|invalid_union/,
      );
    } finally {
      await connection.close();
    }
  });
});

/** 等一个条件成立（懒连接是异步的，没有句柄可交给我们 await） */
async function waitFor(
  predicate: () => boolean,
  timeoutMs = 5_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
  }
  return false;
}

describe("killProcessTree —— 进程树（Windows 的 taskkill /t）", () => {
  it.skipIf(platform !== "win32")(
    "父进程和它起的孙进程一起被杀掉（只杀第一层会留孤儿）",
    async () => {
      // 真实状态：`npx` 起一个 MCP server 实测是四层（conhost → node → cmd → node）。
      // 官方 close() 只杀直接子进程 ⇒ 后三层会活下来。
      const parent = spawn(
        execPath,
        [
          "-e",
          "const {spawn}=require('node:child_process');" +
            "const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});" +
            "console.log(String(c.pid));" +
            "setInterval(()=>{},1000);",
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      try {
        const grandchildPid = await firstNumberOnStdout(parent);
        expect(isAlive(parent.pid as number)).toBe(true);
        expect(isAlive(grandchildPid)).toBe(true);

        expect(await killProcessTree(parent.pid)).toBe(true);

        expect(
          await waitFor(
            () => !isAlive(parent.pid as number) && !isAlive(grandchildPid),
          ),
        ).toBe(true);
      } finally {
        // 万一断言失败，别把实验用的进程留在机器上
        if (parent.pid && isAlive(parent.pid)) {
          await killProcessTree(parent.pid);
        }
      }
    },
  );

  it("pid 无效 / 非 Windows ⇒ 返回 false（不抛）", async () => {
    expect(await killProcessTree(undefined)).toBe(false);
    expect(await killProcessTree(0)).toBe(false);
    // 一个几乎不可能存在的 pid：不抛就行
    expect(await killProcessTree(999_999)).toBe(false);
  });
});

/** 进程还活着吗（signal 0 = 只探活，不发信号） */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 读子进程 stdout 的第一行数字（用来拿到孙进程 pid） */
function firstNumberOnStdout(child: ReturnType<typeof spawn>): Promise<number> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      const [line] = buffer.split("\n");
      if (line.trim()) resolve(Number(line.trim()));
    });
    child.once("error", reject);
  });
}
