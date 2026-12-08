// ============================================================
// fixture-bad-server.mjs —— 专门返回**畸形结果**的 MCP server（F9 的夹具）
// ============================================================
// 为什么单独一个文件、不塞进 `fixture-server.mjs`：
//   ① 正常的夹具被 5 条用例断言"工具清单恰好是 echo/whoami/fail"，加工具会让那些断言全变；
//   ② F9 要的**是"坏"这件事本身** —— 混在一起会让"这条用例为什么红"变难查。
//
// 它造三个**真实会发生的坏形状**（依据：DSH 的 `tool-definition.spec.ts:45` 的 `it.each` 三例，
// 那三例是真实 SDK 校验失败时抓到的形状，不是拍脑袋编的）：
//   · `null_result`   → `result: null`
//   · `content_42`    → `result: { content: [42] }`        （content 里放了非对象）
//   · `image_only`    → `result: { content: [image 块] }`  （**合法**形状，但我们第一版不显示图）
//
// 手写 JSON-RPC over stdio，零依赖（同 `fixture-server.mjs` 的理由）。
// ============================================================

import process from "node:process";

const TOOLS = [
  {
    name: "null_result",
    description: "返回 result: null（畸形：规范要求 result 是对象）",
    inputSchema: { type: "object" },
  },
  {
    name: "content_42",
    description: "返回 content: [42]（畸形：content 里应放内容块对象）",
    inputSchema: { type: "object" },
  },
  {
    name: "image_only",
    description: "只返回一个 image 块（**合法**形状，用于验降级说明）",
    inputSchema: { type: "object" },
  },
];

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id, value) {
  send({ jsonrpc: "2.0", id, result: value });
}

function handle(message) {
  if (message.id === undefined) return;

  switch (message.method) {
    case "initialize":
      result(message.id, {
        protocolVersion: message.params?.protocolVersion ?? "2026-07-28",
        capabilities: { tools: {} },
        serverInfo: { name: "statve-fixture-bad", version: "0.0.1" },
      });
      return;

    case "tools/list":
      result(message.id, { tools: TOOLS });
      return;

    case "tools/call":
      callTool(message.id, message.params?.name);
      return;

    default:
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: `not implemented: ${message.method}` },
      });
  }
}

function callTool(id, name) {
  if (name === "null_result") {
    result(id, null);
    return;
  }
  if (name === "content_42") {
    result(id, { content: [42] });
    return;
  }
  if (name === "image_only") {
    result(id, {
      content: [{ type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }],
    });
    return;
  }
  send({
    jsonrpc: "2.0",
    id,
    error: { code: -32602, message: `unknown tool: ${name}` },
  });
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
