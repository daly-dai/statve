// ============================================================
// lib/mcp/error-sanitize/index.test.ts —— 洗失败原因的三件事
// ============================================================
// 夹具纪律（`AGENTS.md` 11.5 ②）：**输入必须是真实错误串的形状**，不许手拼"我以为的报错"。
// 本文件每个样本都注明来源；来源核不到的那条不许进实现。
// ============================================================

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import type { McpStdioConfig } from "../config";
import { createStdioConnection } from "../manager/stdio";
import { sanitizeMcpError } from ".";

/**
 * 来源①：真跑 `execFile("statve-no-such-cmd")` 拿到的 message（2026-12-10 实测）：
 * `spawn statve-no-such-cmd ENOENT`。下面"多行 / 长度"两条用它重复撑量 ——
 * **重复的是一行真报错**，不是编一个假形状。
 */
const REAL_ENOENT = "spawn statve-no-such-cmd ENOENT";

/**
 * 来源②：本机起一个**真 HTTP server** 回 401（MCP 的 HTTP 传输对坏 key 就是这样），
 * 响应体里带一条"去哪个地址查配置"的提示 —— 真实服务端常见写法，且**凭据确实会出现在 URL 里**。
 */
async function realUnauthorizedBody(): Promise<string> {
  const server = createServer((_request, response) => {
    response.writeHead(401, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        error: "invalid api key",
        hint: "查看 https://user:s3cret@mcp.example.com/x?token=abc123 的配置",
      }),
    );
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`);
    return await response.text();
  } finally {
    server.close();
  }
}

/** 来源③：真跑一次"命令不存在"的连接，拿我们**自己产出的**失败文本（三段结构） */
async function realConnectFailureText(): Promise<string> {
  const config: McpStdioConfig = {
    name: "fixture",
    transport: "stdio",
    command: "statve-no-such-cmd",
    args: [],
    env: {},
    exposure: "deferred",
    enabled: true,
  };
  try {
    await createStdioConnection(config);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("本该失败的命令居然连上了 —— 夹具前提不成立");
}

describe("sanitizeMcpError", () => {
  it("① 凭据段被替换，主机与参数名保留（定位信息不能一起洗掉）", async () => {
    const body = await realUnauthorizedBody();
    expect(body).toContain("s3cret"); // 前提：真响应里确实带着凭据

    const cleaned = sanitizeMcpError(body);
    expect(cleaned).not.toContain("s3cret");
    expect(cleaned).not.toContain("abc123");
    expect(cleaned).toContain("https://***@mcp.example.com");
    expect(cleaned).toContain("token=***");
    // 幂等：出口再洗一遍也不该变形
    expect(sanitizeMcpError(cleaned)).toBe(cleaned);
  });

  it("② 多行压行：保留**头部**，尾部折成一句", () => {
    const manyLines = Array.from({ length: 10 }, () => REAL_ENOENT).join("\n");
    const cleaned = sanitizeMcpError(manyLines);
    const lines = cleaned.split("\n");

    expect(lines).toHaveLength(7); // 6 行正文 + 1 行折叠说明
    expect(cleaned).toContain(`…（还有 4 行）`);
    // 第一行必须还是真报错（"卡在哪一步"在头部，压行不能把它挤掉）
    expect(lines[0]).toBe(REAL_ENOENT);
  });

  it("③ 长度上限：保头弃尾，且给出原文长度", () => {
    const huge = REAL_ENOENT.repeat(300);
    const cleaned = sanitizeMcpError(huge);

    expect(cleaned.length).toBeLessThan(1_000);
    expect(cleaned.startsWith("spawn statve-no-such-cmd ENOENT")).toBe(true);
    expect(cleaned).toContain(`原文 ${huge.length} 字符`);
  });

  it("④ 我们自己的三段失败文本：第一行（卡在哪一步）不会被洗掉", async () => {
    const failure = await realConnectFailureText();
    const lines = failure.split("\n");
    expect(lines[0]).toContain("连不上 MCP server");

    const cleaned = sanitizeMcpError(failure);
    expect(cleaned.split("\n")[0]).toBe(lines[0]);
    expect(cleaned).toContain("试的命令：");
  });

  it("⑤ 空串 / 纯空白 ⇒ 空串（不产出半句）", () => {
    expect(sanitizeMcpError("")).toBe("");
    expect(sanitizeMcpError("  \n\t ")).toBe("");
  });
});
