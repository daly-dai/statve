// ============================================================
// fixture-gbk-stderr.mjs —— 往 stderr 写 **GBK 行 + UTF-8 行**，然后握手报错
// ============================================================
// 为什么必须另造一个夹具（C101）：
//   · `fixture-handshake-error.mjs` 往 stderr 写的是 **ASCII**（`grandchild=<pid>`）
//     ⇒ 无论按 UTF-8 还是 GBK 解，看起来都对，测不出"编码猜错"；
//   · `fixture-bad-server.mjs` 走的是"握手成功、tools/call 返回畸形"那条路。
//
// 而这个缺陷的真实形态是：**同一条 stderr 尾巴里混着两种编码** ——
//   · `cmd.exe` / 原生 exe 说本地代码页（中文 Windows = GBK）；
//   · 它拉起的 node server 说 UTF-8。
// 所以这里**故意混写**：先一行 GBK（真·cmd 的报错原文），再一行 UTF-8。
//
// GBK 那行是硬编码字节，不依赖本机代码页：
//   0xb2 0xbb 0xca 0xc7 0xc4 0xda 0xb2 0xbf 0xbb 0xf2 0xcd 0xe2 0xb2 0xbf 0xc3 0xfc 0xc1 0xee
//   = 「不是内部或外部命令」（用 .NET 的 Encoding 936 生成，再用 TextDecoder("gbk") 反验过）
//
// `--flood`：额外灌一串超长行（> 8000 字节），用来验"原始字节截断后要丢掉半截头行"。
//   · 首行 `FIRST-LINE-MARK` 会落在窗口外 ⇒ 断言它**不在**结果里；
//   · 每行 `x` × 80 + `\n`（81 字节）⇒ 窗口起点必然落在某行中间，
//     丢头行之后第一行必须是**整 80 个 x**（不丢的话会是 80 - 8000 % 81 = 62 个）。
// ============================================================

import process from "node:process";

const CMD_NOT_FOUND_GBK = Buffer.from([
  0xb2, 0xbb, 0xca, 0xc7, 0xc4, 0xda, 0xb2, 0xbf, 0xbb, 0xf2, 0xcd, 0xe2, 0xb2,
  0xbf, 0xc3, 0xfc, 0xc1, 0xee,
]);

process.stderr.write(
  Buffer.concat([
    Buffer.from("'statve-no-such-cmd' ", "ascii"),
    CMD_NOT_FOUND_GBK,
  ]),
);
process.stderr.write("\n");
process.stderr.write("node server 说：连不上（这行是 UTF-8）\n");

if (process.argv.includes("--flood")) {
  process.stderr.write("FIRST-LINE-MARK\n");
  for (let index = 0; index < 100; index += 1) {
    process.stderr.write(`${"x".repeat(80)}\n`);
  }
  process.stderr.write("TAIL-MARK\n");
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handle(message) {
  if (message.method === "initialize") {
    // 晚 50ms 再回：保证上面的 stderr 已经被父进程读走（它是诊断段的唯一来源）
    setTimeout(() => {
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32603, message: "fixture: 握手阶段就报错（C101）" },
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

process.stdin.on("end", () => process.exit(0));
