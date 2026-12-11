// ============================================================
// lib/mcp/manager/stdio —— 真实连接：官方 Client + 官方 stdio 传输（6.9-0 的 B 路线）
// ============================================================
// 这一层只做四件事：起进程、握手、把结果接出来、把"断了"翻译成一句人话。
// 分帧 / JSON-RPC 编解码 / 版本协商 / 超时 / 进程退出监听**都不在这**——
// 它们归官方包（这正是选 B 路线省下的那块，见 9.1）。
//
// ⚠️ 两个容易踩的点，都写在对应的代码旁边：
//   ① `env` 必须**合并** `getDefaultEnvironment()`，只传配置里的 env 会丢 PATH；
//   ② `stderr` 设成 `"pipe"` 是为了**诊断**（启动失败时把最后几行贴进错误里），
//      它**不进模型上下文** —— 规范明确 stderr 不是错误信号。
// ============================================================

import type { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from "@modelcontextprotocol/client/stdio";
import type { McpStdioConfig } from "../../config";
import type { ToolAnnotations } from "../../../tools/types";
import { decodeUntrustedOutput } from "../../../process-output";
import type { McpConnection, McpCallResult, RemoteTool } from "..";

/**
 * 我们自报的身份（出现在 server 端的日志/读数里，不影响行为）。
 * 版本号与 `package.json` 不同步也无害 —— 它只是告诉对方"谁在连我"。
 */
const CLIENT_INFO = { name: "statve", version: "0.4.0" } as const;

/** stderr 只留最后这么多字符（够看"为什么起不来"，又不至于把内存撑爆） */
const STDERR_TAIL_LIMIT = 2_000;

/**
 * 原始**字节**留这么多（C101）。
 *
 * 为什么必须留字节而不是直接 `setEncoding("utf8")` 收字符串：解错的那一刻
 * 原始字节就没副本了，事后想改按 GBK 解也做不到 —— 而 stderr 的来源**不定**：
 * `cmd.exe` / 原生 exe 说本地代码页（中文 Windows = GBK），node / python server 说 UTF-8。
 *
 * 8000 够的依据：2000 字符在三种编码下最坏约 8000 字节（UTF-8 汉字 3B、GBK 2B、ASCII 1B），
 * 所以"先按 8000 字节截、再按 2000 字符截"不会比现在少给。
 */
const STDERR_RAW_LIMIT = 8_000;

/**
 * 握手（`initialize`）等多久算超时 —— **必须有**，因为"进程起来了但永远不说话"
 * 是一种真实状态（server 卡在自己的初始化里），而 `client.connect()` 对它是**无限等待**。
 *
 * 2026-12-08 实测：造一台 `node -e "setInterval(()=>{},1000)"`（进程在、永不回
 * `initialize`），`createStdioConnection` **跑过 300 秒都没失败** —— 管理器会永远停在
 * `connecting`，工具永远不出现，用户只看到"连接中"。
 *
 * 60 秒的理由：`npx -y <包>` 冷启动要下载包，几十秒是常态；给太短会把"正常但慢"
 * 判成失败。这个值只兜"永远不说话"，不替代 server 自己的启动时间。
 */
const CLIENT_INFO_HANDSHAKE_TIMEOUT_MS = 60_000;

const execFileAsync = promisify(execFile);

/**
 * 记住子进程 pid 的传输层 —— **只为了在握手失败后还能杀到进程树**。
 *
 * 为什么必须自己记（C95 ④，2026-12-10 实测）：握手**报错**时，官方 `Client` 会先在
 * `_legacyHandshake` 的 catch 里 `this.close()`、再把错误抛出来（`public-*.mjs:2998-3000`）。
 * 那次 `close()` 第一步就把传输层的 `_process` 置空 ⇒ 等我们接住错误，
 * `transport.pid` 已经是 `null`，`killProcessTree(null)` 直接 `return false`
 * —— **"在 catch 里补一行 killProcessTree" 这个修法等于没修**（用例当场抓住，见 `index.test.ts` 的 ④）。
 * 而那次 `close()` 只杀**直接子进程**，后代（`npx` 链）留成孤儿 —— 这正是 ④ 要修的东西。
 * ⇒ 在 `start()` 落定（子进程已 spawn）时把 pid 抄一份，之后任何时刻都能杀树。
 */
class PidRememberingTransport extends StdioClientTransport {
  lastPid: number | null = null;

  override async start(): Promise<void> {
    await super.start();
    this.lastPid = this.pid;
  }
}

/** 握手带超时（超时后由调用方负责把进程收干净） */
async function connectWithTimeout(
  attempt: Promise<void>,
  timeoutMs: number,
  onTimeout: () => Promise<void>,
): Promise<void> {
  if (timeoutMs <= 0) {
    await attempt;
    return;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(
        new Error(
          `${Math.round(timeoutMs / 1000)}s 内没有完成握手（server 进程起来了，但一直没有回 initialize）`,
        ),
      );
    }, timeoutMs);
  });

  try {
    await Promise.race([attempt, timeout]);
  } catch (error) {
    if (!timedOut) throw error;

    // ⚠️ 两件事的顺序有意义：
    //   ① 先给 `attempt` 挂一个空的 catch —— 它已经被 race 抛弃，之后无论是
    //      "Connection closed" 还是别的，都没人接了，会变成未处理的拒绝（能把测试进程带崩）。
    //   ② 再做清理（杀进程树 + 关连接）—— 清理会让 `attempt` 以 "Connection closed" 结束，
    //      **不能让它的错误赢过超时错误**，否则用户看到的是"连接被关了"而不是"超时了"。
    void attempt.catch(() => undefined);
    await onTimeout();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 起一条真连接。
 *
 * @throws 连不上时抛**带诊断**的错误（原因 + server 的最后几行 stderr）——
 *   这段文字会进 manager 的 `lastError`，最后显示在读数里，所以必须是人话。
 */
export async function createStdioConnection(
  server: McpStdioConfig,
  options: { connectTimeoutMs?: number } = {},
): Promise<McpConnection> {
  const transport = new PidRememberingTransport({
    command: server.command,
    args: server.args,
    // ⚠️ 合并而不是覆盖：官方默认只继承一份**安全白名单**（含 PATH / PATHEXT），
    // 只传配置里的 env 会让 `npx`、`node` 这类命令直接找不到。
    env: { ...getDefaultEnvironment(), ...server.env },
    ...(server.cwd ? { cwd: server.cwd } : {}),
    // 收 stderr 用来做诊断；注意它**不是**错误信号（规范 SHOULD NOT 这么假设）
    stderr: "pipe",
  });

  const stderrTail = createStderrTail(transport);
  const client = new Client(
    { ...CLIENT_INFO },
    {
      capabilities: {},
      // 不写 = 官方默认 legacy（6.9-0b：先 legacy，`auto` 是可选实验档）
      ...(server.versionNegotiation
        ? { versionNegotiation: { mode: server.versionNegotiation } }
        : {}),
    },
  );

  /**
   * ⚠️ spawn 失败（命令不存在 / 不是可执行文件）**不会**从 `connect()` 里给出
   * 原因 —— 官方传输把它交给 `onerror`，而 `connect()` 只会得到一句
   * "Connection closed"。用户看到的就成了"连不上，但不知道为什么"。
   * 所以这里自己接住它，拼进下面那条错误里（冒烟 S4 抓到的问题）。
   */
  let transportError: string | undefined;
  transport.onerror = (error) => {
    transportError ??= messageOf(error);
  };

  // 关闭信号：官方的 `client.onclose` 只是"关掉了"，不给原因 ⇒ 自己记是**谁**关的
  let closedByUs = false;
  let closedReason: string | undefined;
  const closeListeners: Array<(reason: string) => void> = [];

  function markClosed(reason: string): void {
    if (closedReason) return;
    closedReason = reason;
    for (const listener of closeListeners) listener(reason);
  }

  try {
    // connect() 里做的是 initialize 握手（legacy 模式先 initialize 再发 initialized 通知）。
    // ⚠️ 它**不会自己超时**：server 起了但不说话时会无限等（F2 的实测，见常量注释）。
    await connectWithTimeout(
      client.connect(transport),
      options.connectTimeoutMs ?? CLIENT_INFO_HANDSHAKE_TIMEOUT_MS,
      async () => {
        // 超时的这一刻 connect 仍悬着，拿不到 connection 句柄 ⇒ 只能靠 pid 收进程树，
        // 否则宿主上会留一个"起来了但没人管"的孤儿进程。
        await killProcessTree(transport.lastPid);
        await client.close().catch(() => undefined);
      },
    );
  } catch (error) {
    // 握手失败也要把进程树收干净，否则会留孤儿。
    // ⚠️ 用 `lastPid`、不是 `transport.pid`：走到这里时官方 Client 已经 `close()` 过一次
    // （它把 `_process` 置空），`transport.pid` 已是 `null` —— 原因见 `PidRememberingTransport`。
    await killProcessTree(transport.lastPid);
    await client.close().catch(() => undefined);
    // 优先用传输层报的**具体**原因（ENOENT 之类），退回到 connect 的错误。
    // 阶段判断：传输层报错 = 进程都没起来（ENOENT / EACCES）；否则就是握手没成。
    const reason = transportError ?? messageOf(error);
    throw new Error(
      connectFailureText({
        server,
        stage: transportError ? "起进程" : "握手",
        reason,
        stderrTail: stderrTail.forError(),
      }),
    );
  }

  client.onclose = () => {
    markClosed(
      closedByUs ? "连接被我们主动关掉了" : "server 进程退出了（或管道断了）",
    );
  };

  // server 在 initialize 握手里可以带一段 `instructions`（"我是干什么的、怎么用我"）。
  // 抓下来给提示词兜底用：配置没写 `description` 时，就显示 server 自己说的那句
  // （pi 同款优先序：`config.description` → `connection.instructions`）。
  const instructions = client.getInstructions();

  return {
    ...(instructions ? { instructions } : {}),
    async listTools(): Promise<RemoteTool[]> {
      try {
        const result = await client.listTools();
        // 官方 2.2.0 起 listTools 会自己跟 nextCursor，不用我们翻页
        return result.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          // 注解要**带上去**：审批层靠它判"要不要问人"（第 7 步）。
          // 只挑我们认识的四个布尔，别把 server 的整包元数据塞进来。
          ...(tool.annotations
            ? { annotations: readAnnotations(tool.annotations) }
            : {}),
        }));
      } catch (error) {
        // 第三段失败的阶段：进程起来了、握手也过了，但工具清单拿不到。
        // ⚠️ 不判案：只说"卡在列工具" + 原始报错（详案 3.3）
        throw new Error(
          connectFailureText({
            server,
            stage: "列工具",
            reason: messageOf(error),
          }),
        );
      }
    },

    async callTool(
      rawName: string,
      args: Record<string, unknown>,
      options?: { signal?: AbortSignal },
    ): Promise<McpCallResult> {
      // C99 ①：把取消信号交给官方 SDK（`RequestOptions.signal`）—— 它会取消在飞请求，
      // 但**不保证** server 没开始执行（文案在 manager 层统一说清）。
      const result = await client.callTool(
        {
          name: rawName,
          arguments: args,
        },
        options?.signal ? { signal: options.signal } : undefined,
      );
      if (result.isError) {
        // isError 是"工具自己说失败了"，不是协议层异常 ⇒ 交回人话，不抛
        return {
          ok: false,
          error:
            textOf(result.content) ||
            `server 回报 isError，但没有给文字说明（${server.name}/${rawName}）`,
        };
      }
      return { ok: true, content: result.content };
    },

    async close(): Promise<void> {
      closedByUs = true;
      // ⚠️ 顺序：**先杀树，再关连接**。
      // 为什么要自己杀：官方 close() 只对**直接子进程**发信号（`stdio.mjs:181-205`），
      // 管不到后代；而 `npx` 会再起两三层（实测链路 conhost → node → cmd → node）。
      // 为什么"先"：那一刻 pid 还没被回收 ⇒ 不存在误杀别的进程的可能。
      await killProcessTree(transport.pid);
      await client.close();
    },

    onClosed(handler: (reason: string) => void): void {
      // 注册得晚（连接已经断了）也要立刻告诉它 —— 迟到的通知同样是通知
      if (closedReason) {
        handler(closedReason);
        return;
      }
      closeListeners.push(handler);
    },

    pid(): number | null {
      return transport.pid;
    },
  };
}

/**
 * 失败文本：**顺序就是确定性递减**（详案 3.3）。
 *
 *   ① 卡在哪一步 —— 我们自己的仪表，确知
 *   ② 试的那条命令 —— 用户能直接粘进终端复现
 *   ③ 原始报错（+ stderr 尾）
 *
 * ⚠️ 第 ② 段不能省：`npx -y <包>` 失败时 `spawn npx` 是**成功**的，真正的话在 stderr 里；
 * 反过来 `ENOENT` 意味着"npx 不在 PATH"，**不是**"那个包不存在"。不给命令，
 * 用户会把 ENOENT 读成包名写错 —— 然后去改一个本来没错的包名。
 */
function connectFailureText(input: {
  server: McpStdioConfig;
  stage: "起进程" | "握手" | "列工具";
  reason: string;
  stderrTail?: string;
}): string {
  const command = [input.server.command, ...input.server.args].join(" ");
  return [
    `连不上 MCP server「${input.server.name}」，卡在：${input.stage}`,
    `试的命令：${command}`,
    `原因：${input.reason}${input.stderrTail ?? ""}`,
  ].join("\n");
}

/**
 * 收 stderr 的尾巴（只留**字节**，解码推迟到 `forError()`）。挂在 `start()` 之前
 * 就能拿到流（官方文档明说：`get stderr` 立刻返回一个 PassThrough，正是为了不丢
 * 启动早期的报错）。
 *
 * 为什么不在 `data` 里就解码（C101）：编码要等"这条尾巴是谁产生的"才知道，而
 * 同一个尾巴里可能**混着两种**（`npx` 包装器说 GBK、它拉起的 node server 说 UTF-8）。
 * ⇒ 收字节、逐行判编码，见 `decodeUntrustedOutput`。
 */
function createStderrTail(transport: StdioClientTransport): {
  forError: () => string;
} {
  let raw = Buffer.alloc(0);
  // 官方类型给的是 `Stream`，实际是 PassThrough（可读可写）⇒ 当可读流用
  const stream = transport.stderr as Readable | null;
  stream?.on("data", (chunk: unknown) => {
    const bytes = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(String(chunk), "utf8");
    const merged = Buffer.concat([raw, bytes]);
    raw = merged.subarray(-STDERR_RAW_LIMIT);
  });
  return {
    forError: () => {
      const text = tailOfText(decodeUntrustedOutput(raw));
      return text ? `\n--- server stderr ---\n${text}` : "";
    },
  };
}

/**
 * 留最后 `STDERR_TAIL_LIMIT` 个字符，且**从一条完整行的开头**开始。
 *
 * 为什么要丢半截头行：按字符截断时窗口起点大概率落在某行中间，那半行解出来是
 * "假乱码"（比如半个汉字），比没有更误导 —— 读者会以为 server 真的说了那句鬼话。
 */
function tailOfText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= STDERR_TAIL_LIMIT) return trimmed;
  const cut = trimmed.slice(-STDERR_TAIL_LIMIT);
  const newline = cut.indexOf("\n");
  return newline >= 0 ? cut.slice(newline + 1) : cut;
}

/**
 * 把一棵进程树**硬杀**掉（Windows：`taskkill /pid <pid> /t /f`）。
 *
 * 为什么要自己来：官方传输的 `close()` 只对直接子进程发信号（`stdio.mjs:181-205`），
 * 后代不管；而 `npx` 起一个 server 实测是四层（conhost → node → cmd → node）。
 *
 * 返回 `true` = 真的执行了；非 Windows / pid 无效 → `false`（调用方不用关心，
 * 官方那条 `stdin.end()` + kill 仍然是兜底）。
 */
export async function killProcessTree(
  pid: number | null | undefined,
): Promise<boolean> {
  if (process.platform !== "win32" || !pid) return false;
  try {
    await execFileAsync("taskkill", ["/pid", String(pid), "/t", "/f"]);
    return true;
  } catch {
    // 进程已经没了 / taskkill 不可用 —— 都不是错误
    return false;
  }
}

/** 从内容块里抽文字（只用于**错误**那条路；正文投影是适配层的事） */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (typeof block !== "object" || block === null) return "";
      const candidate = block as { type?: unknown; text?: unknown };
      return candidate.type === "text" && typeof candidate.text === "string"
        ? candidate.text
        : "";
    })
    .filter((text) => text.length > 0)
    .join("\n");
}

/**
 * 只挑我们认识的四个布尔（`title` 之类与审批无关，不带）。
 *
 * ⚠️ **不要在这里补默认值**：server 没声明 = "它没说" ⇒ 交给审批层按
 * 「没说自己危险 ⇒ 不问」处理（C83 4.3）。在这里填 `readOnlyHint: false` 会把"不知道"说成
 * "它自己承认会改环境" —— 两句话不一样，而用户看到的是后者。
 */
function readAnnotations(raw: {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}): ToolAnnotations {
  const annotations: ToolAnnotations = {};
  if (typeof raw.readOnlyHint === "boolean") {
    annotations.readOnlyHint = raw.readOnlyHint;
  }
  if (typeof raw.destructiveHint === "boolean") {
    annotations.destructiveHint = raw.destructiveHint;
  }
  if (typeof raw.idempotentHint === "boolean") {
    annotations.idempotentHint = raw.idempotentHint;
  }
  if (typeof raw.openWorldHint === "boolean") {
    annotations.openWorldHint = raw.openWorldHint;
  }
  return annotations;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
