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
import type { McpConnection, McpCallResult, RemoteTool } from "..";

/**
 * 我们自报的身份（出现在 server 端的日志/读数里，不影响行为）。
 * 版本号与 `package.json` 不同步也无害 —— 它只是告诉对方"谁在连我"。
 */
const CLIENT_INFO = { name: "statve", version: "0.4.0" } as const;

/** stderr 只留最后这么多字符（够看"为什么起不来"，又不至于把内存撑爆） */
const STDERR_TAIL_LIMIT = 2_000;

const execFileAsync = promisify(execFile);

/**
 * 起一条真连接。
 *
 * @throws 连不上时抛**带诊断**的错误（原因 + server 的最后几行 stderr）——
 *   这段文字会进 manager 的 `lastError`，最后显示在读数里，所以必须是人话。
 */
export async function createStdioConnection(
  server: McpStdioConfig,
): Promise<McpConnection> {
  const transport = new StdioClientTransport({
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
    // connect() 里做的是 initialize 握手（legacy 模式先 initialize 再发 initialized 通知）
    await client.connect(transport);
  } catch (error) {
    // 握手失败也要把进程收干净，否则会留孤儿
    await client.close().catch(() => undefined);
    // 优先用传输层报的**具体**原因（ENOENT 之类），退回到 connect 的错误
    const reason = transportError ?? messageOf(error);
    throw new Error(
      `连不上 MCP server「${server.name}」：${reason}${stderrTail.forError()}`,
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
    },

    async callTool(
      rawName: string,
      args: Record<string, unknown>,
    ): Promise<McpCallResult> {
      const result = await client.callTool({
        name: rawName,
        arguments: args,
      });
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
 * 收 stderr 的尾巴。挂在 `start()` 之前就能拿到流（官方文档明说：`get stderr`
 * 立刻返回一个 PassThrough，正是为了不丢启动早期的报错）。
 */
function createStderrTail(transport: StdioClientTransport): {
  forError: () => string;
} {
  let text = "";
  // 官方类型给的是 `Stream`，实际是 PassThrough（可读可写）⇒ 当可读流用
  const stream = transport.stderr as Readable | null;
  stream?.setEncoding("utf8");
  stream?.on("data", (chunk: unknown) => {
    text = `${text}${String(chunk)}`.slice(-STDERR_TAIL_LIMIT);
  });
  return {
    forError: () =>
      text.trim() ? `\n--- server stderr ---\n${text.trim()}` : "",
  };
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
