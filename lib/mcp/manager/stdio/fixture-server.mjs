// ============================================================
// fixture-server.mjs —— 一个最小 MCP server（只做 stdio 上的四件事）
// ============================================================
// 用途只有两个：
//   ① 集成测试的夹具（`index.test.ts` 起真进程连它，证明"基座能跑"）
//   ② 手写 `~/.statve/mcp.json` 时的 hello-world（先确认链路通，再接真的）
//
// 它**故意不依赖任何 SDK** —— 就按规范手写 JSON-RPC over stdio：
// 每条消息一行 JSON，以换行分隔（规范：消息 MUST NOT 内嵌换行）。
//
// 支持：initialize / tools/list / tools/call / ping。
// 别的 method 一律回 -32601（method not found），方便一眼看出"调错了"。
// ============================================================

import process from "node:process";

const TOOLS = [
  {
    name: "echo",
    description: "把 text 原样返回（证明参数确实传到了 server 里）",
    // 注解是**协议里的真实字段**：这条用来验"声明能从 server 一路带到审批层"。
    // 只给 echo 加、whoami/fail 不加 —— 也顺带验"没声明 = 字段就不出现"。
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "whoami",
    description: "返回 server 进程看到的一个环境变量（证明 env 穿透了）",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" } },
      required: ["key"],
    },
  },
  {
    name: "fail",
    description: "永远返回 isError（证明「工具自己说失败」这条路是通的）",
    inputSchema: { type: "object" },
  },
];

/** 一行一条消息：写回 stdout */
function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id, value) {
  send({ jsonrpc: "2.0", id, result: value });
}

function failure(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function text(value) {
  return { content: [{ type: "text", text: value }] };
}

function handle(message) {
  // 通知（没有 id）不需要回 —— 比如 initialize 之后的 notifications/initialized
  if (message.id === undefined) return;

  switch (message.method) {
    case "initialize":
      // 回显客户端要的版本：这是最常见的"我全支持"写法
      result(message.id, {
        protocolVersion: message.params?.protocolVersion ?? "2026-07-28",
        capabilities: { tools: {} },
        serverInfo: { name: "statve-fixture", version: "0.0.1" },
      });
      return;

    case "tools/list":
      result(message.id, { tools: TOOLS });
      return;

    case "tools/call":
      callTool(
        message.id,
        message.params?.name,
        message.params?.arguments ?? {},
      );
      return;

    case "ping":
      result(message.id, {});
      return;

    default:
      failure(message.id, -32601, `not implemented: ${message.method}`);
  }
}

function callTool(id, name, args) {
  if (name === "echo") {
    result(id, text(`echo:${String(args.text ?? "")}`));
    return;
  }
  if (name === "whoami") {
    const key = String(args.key ?? "");
    result(id, text(`${key}=${process.env[key] ?? "<未设置>"}`));
    return;
  }
  if (name === "fail") {
    // isError 是"工具自己说失败了"（模型能看到），与协议层错误不同
    result(id, { ...text("我失败了"), isError: true });
    return;
  }
  failure(id, -32602, `unknown tool: ${name}`);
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

// 客户端关掉 stdin（= 我们要被关掉了）就退出，不留孤儿进程
process.stdin.on("end", () => process.exit(0));
