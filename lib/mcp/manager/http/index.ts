// ============================================================
// lib/mcp/manager/http —— 真实连接：官方 Client + streamable HTTP 传输（C78）
// ============================================================
// 和 `../stdio` 是**兄弟**：同一份 `McpConnection` 契约，不同的管子。
// 分两个文件不为好看 —— 两边唯一的共同点是"拿工具 / 调工具 / 关"，
// 而两边的**失败方式完全不同**：
//   · stdio 起不来是"命令不存在 / 进程被杀"（要抓 stderr 才说得出原因）
//   · http 连不上是"网络 / 401 / 404 / 不是 MCP 端点"（要看 HTTP 状态与响应体）
// 混在一个文件里，这两套诊断会互相污染。
//
// ⚠️ 认证只能走**请求头**（`headers`）：这条路不起进程，没有 `env` 可放凭据。
// 头名不校验 —— `X-API-Key` / `Authorization` 各家不一样，认死一个反而挡人。
//
// ⚠️ 没有 `pid`：它不是进程，`pid()` 返回 null（manager 的进程树清理会跳过）。
// ============================================================

import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { McpHttpConfig } from "../../config";
import type { ToolAnnotations } from "../../../tools/types";
import type { McpConnection, McpCallResult, RemoteTool } from "..";

/** 我们自报的身份（与 stdio 那条保持一致） */
const CLIENT_INFO = { name: "statve", version: "0.4.0" } as const;

/**
 * 建一条远程连接。
 *
 * @throws 连不上时抛**人话**（地址 + HTTP 层原因）—— 这段文字会进 manager 的
 *   `lastError`，最后显示在 `/mcp` 与配置弹框里，所以必须能定位。
 */
export async function createHttpConnection(
  server: McpHttpConfig,
): Promise<McpConnection> {
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    // 每次请求都带上（含 initialize）—— 很多 SaaS MCP 在握手阶段就要 key
    requestInit: { headers: server.headers },
  });

  const client = new Client(
    { ...CLIENT_INFO },
    {
      capabilities: {},
      ...(server.versionNegotiation
        ? { versionNegotiation: { mode: server.versionNegotiation } }
        : {}),
    },
  );

  /** 传输层自己的报错（网络 / 401 / 不是 MCP 端点）—— 比 connect() 的笼统错误具体得多 */
  let transportError: string | undefined;
  transport.onerror = (error) => {
    transportError ??= messageOf(error);
  };

  // 关闭信号：官方 `client.onclose` 不给原因 ⇒ 自己记是**谁**关的
  let closedByUs = false;
  let closedReason: string | undefined;
  const closeListeners: Array<(reason: string) => void> = [];

  function markClosed(reason: string): void {
    if (closedReason) return;
    closedReason = reason;
    for (const listener of closeListeners) listener(reason);
  }

  try {
    await client.connect(transport);
  } catch (error) {
    await client.close().catch(() => undefined);
    const reason = transportError ?? messageOf(error);
    // 三段诊断（详案 3.3）：**阶段** + **哪个地址** + 原始报错。
    // ⚠️ 与 stdio 的差别："试的那条命令"在这里没有意义 —— 远程服务要的是地址。
    throw new Error(
      [
        `连不上 MCP server「${server.name}」，卡在：握手`,
        `地址：${server.url}`,
        `原因：${reason}`,
      ].join("\n"),
    );
  }

  client.onclose = () => {
    markClosed(closedByUs ? "连接被我们主动关掉了" : "连接被服务端断开了");
  };

  const instructions = client.getInstructions();

  return {
    ...(instructions ? { instructions } : {}),

    async listTools(): Promise<RemoteTool[]> {
      try {
        const result = await client.listTools();
        return result.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          ...(tool.annotations
            ? { annotations: readAnnotations(tool.annotations) }
            : {}),
        }));
      } catch (error) {
        // 与 stdio 同一条纪律：只说"卡在列工具" + 原始报错，不替用户下结论
        throw new Error(
          [
            `连不上 MCP server「${server.name}」，卡在：列工具`,
            `地址：${server.url}`,
            `原因：${messageOf(error)}`,
          ].join("\n"),
        );
      }
    },

    async callTool(
      rawName: string,
      args: Record<string, unknown>,
      options?: { signal?: AbortSignal },
    ): Promise<McpCallResult> {
      // C99 ①：同上 —— SDK 的 `RequestOptions.signal`；HTTP 传输还会顺带取消那次 POST。
      const result = await client.callTool(
        { name: rawName, arguments: args },
        options?.signal ? { signal: options.signal } : undefined,
      );
      if (result.isError) {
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
      await client.close();
    },

    onClosed(handler: (reason: string) => void): void {
      if (closedReason) {
        handler(closedReason);
        return;
      }
      closeListeners.push(handler);
    },
    // 不是进程 ⇒ 没有 pid（manager 的杀进程树逻辑会自动跳过 null）
    pid: () => null,
  };
}

/** 只挑我们认识的四个布尔（同 stdio 那条：**不补默认值**，没说就是没说） */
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

/** 从内容块里抽文字（只用于**错误**那条路） */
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
