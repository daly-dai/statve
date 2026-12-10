// ============================================================
// fixture-stall-server.mjs —— 「连着但不再响应」的 MCP server（C94 §8.3 第 3 步）
// ============================================================
// 它和另外两个夹具的分工：
//   fixture-server.mjs      → 正常回 tools/call（hello-world / 集成测试）
//   fixture-bad-server.mjs  → 回**畸形**结果（协议层容错）
//   fixture-stall-server.mjs → **永不回** tools/call（网络切换后的"假 ready"）
//
// 为什么"假 ready"要单独一个文件：真实现场是 TCP 半开 / HTTP 长连没断 ⇒
// `onclose` 不来，`callTool` 挂满 60s。用 `fixture-server` 加行为会让它的
// "工具清单恰好是 echo/whoami/fail"这类既有断言变糊，且红的时候查不清是
// 哪条用例在喊。
//
// 用途：手工真机验收（详案 c94-mcp-connect.md §8.3 第 3 步）——
//   ① 调它的 echo → 等 60s 超时
//   ② `mcp_connect` 不带 force → 「本来连着」
//   ③ `mcp_connect` 带 force:true → 重连成功（轨迹里第二次 `connected`）
// ⚠️ 不放进自动测试：真等 60s 的用例会把 `pnpm test` 拖成分钟级。
// ============================================================

import process from "node:process";

const TOOLS = [
  {
    name: "echo",
    description: "永不返回（用来复现「连着但不再响应」）",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
];

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handle(message) {
  // 通知（没有 id）不需要回
  if (message.id === undefined) return;

  switch (message.method) {
    case "initialize":
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion: message.params?.protocolVersion ?? "2026-07-28",
          capabilities: { tools: {} },
          serverInfo: { name: "statve-stall-fixture", version: "0.0.1" },
        },
      });
      return;

    case "tools/list":
      send({ jsonrpc: "2.0", id: message.id, result: { tools: TOOLS } });
      return;

    case "ping":
      send({ jsonrpc: "2.0", id: message.id, result: {} });
      return;

    case "tools/call":
      // ⭐ 这就是全部戏肉：假装在干活，永远不回。
      // 客户端应当等到 callTimeoutMs（默认 60s）并报「调用超时」。
      return;

    default:
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: `not implemented: ${message.method}` },
      });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (line) handle(JSON.parse(line));
    newline = buffer.indexOf("\n");
  }
});

process.stdin.on("end", () => process.exit(0));
