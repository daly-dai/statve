// ============================================================
// fixture-handshake-error.mjs —— **起得来 + 有子进程 + 握手报错**的 MCP server
// ============================================================
// 为什么不能用现成那两个夹具：
//   · `fixture-bad-server.mjs` 的 `initialize` **正常回**（它只在 `tools/call` 返回畸形结果）
//     ⇒ 根本走不到"握手失败"那条收尾；
//   · `fixture-stall-server.mjs` 是"永不回 initialize" ⇒ 走的是**超时**收尾，
//     而超时那条**本来就有** `killProcessTree`（C95 ④ 要证的是**报错**那条没有）。
//
// 而 ④ 真正的伤害是"**后代**留孤儿"：`npx` 起一个 server 实测是四层链
// （conhost → node → cmd → node），官方 `close()` 只对**直接子进程**发信号。
// 所以这个夹具**先起一个孙进程**，再对 initialize 回一条 JSON-RPC error ——
// 只断言"直接子进程没了"的用例在修之前也会绿，测的就不是这个 bug。
//
// 孙进程的 pid 打在 stderr：它会被 `createStderrTail` 收进失败文本的第三段，
// 用例从**真实管道**里取（而不是测试里另造一份 pid）。
// ============================================================

import process from "node:process";
import { spawn } from "node:child_process";

// 孙进程：模拟 `npx` 链里的后代。stdio 全 `ignore` —— 不抢管道、也不因为管道关闭被带走。
const grandchild = spawn(
  process.execPath,
  ["-e", "setInterval(() => {}, 1000)"],
  { stdio: "ignore" },
);
process.stderr.write(`grandchild=${grandchild.pid}\n`);

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handle(message) {
  if (message.method === "initialize") {
    // 晚 50ms 再回：保证上面那行 stderr 已经被父进程读走（它是诊断段的唯一来源）
    setTimeout(() => {
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32603, message: "fixture: 握手阶段就报错" },
      });
    }, 50);
    return;
  }
  if (message.id === undefined) return;
  send({
    jsonrpc: "2.0",
    id: message.id,
    error: { code: -32601, message: `not implemented: ${message.method}` },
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

// 父进程被硬杀时这里不做事 —— 孙进程就是要"留不留孤儿"，交给被测代码决定
process.stdin.on("end", () => process.exit(0));
