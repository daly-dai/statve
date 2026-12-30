// ============================================================
// linesBackward 测试：倒读的正确性 + 超长单行不再是平方级
// ============================================================
// 背景：一条 7.5MB 的 toolResult 会横跨上百个 64KB 块。旧实现每读一块
// 都把整行重新 concat / 重新扫描一次，耗时随行长度平方增长（实测
// 切到那条会话要 2.5s）。这里用真实文件钉住「长行跨块」的正确性与耗时。
// ============================================================

import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { linesBackward } from "./index";

function makeFile(lines: string[]): {
  path: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "backward-test-"));
  const path = join(dir, "session.jsonl");
  writeFileSync(path, `${lines.join("\n")}\n`, "utf8");
  return {
    path,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

async function collect(
  path: string,
  from?: number,
): Promise<
  {
    text: string;
    offset: number;
    bytes: number;
  }[]
> {
  const out = [];
  const start = from ?? statSync(path).size;
  for await (const raw of linesBackward(path, start)) out.push(raw);
  return out;
}

describe("linesBackward", () => {
  it("跨多个块的超长行：倒序、文本、偏移、字节数都与正向切分一致", async () => {
    const lines = [
      JSON.stringify({ type: "session", id: "s" }),
      JSON.stringify({ type: "settings", approval: "ask" }),
      JSON.stringify({
        type: "message",
        id: "entry_big",
        message: { role: "toolResult", text: "x".repeat(200_000) },
      }),
      JSON.stringify({ type: "message", id: "entry_after" }),
    ];
    const { path, cleanup } = makeFile(lines);
    try {
      const got = await collect(path);
      expect(got.map((line) => line.text)).toEqual([...lines].reverse());

      let offset = 0;
      const expected = new Map<string, { offset: number; bytes: number }>();
      for (const line of lines) {
        expected.set(line, {
          offset,
          bytes: Buffer.byteLength(line),
        });
        offset += Buffer.byteLength(line) + 1; // + 换行符
      }
      for (const raw of got) {
        expect(raw.offset).toBe(expected.get(raw.text)?.offset);
        expect(raw.bytes).toBe(expected.get(raw.text)?.bytes);
      }
    } finally {
      cleanup();
    }
  });

  it("从游标偏移倒读：不含游标那一行，只给更早的行", async () => {
    const lines = [
      JSON.stringify({ type: "message", id: "a" }),
      JSON.stringify({ type: "message", id: "b" }),
      JSON.stringify({ type: "message", id: "c" }),
    ];
    const { path, cleanup } = makeFile(lines);
    try {
      // 第三行（c）的行首偏移 = 前两行字节数 + 两个换行符
      const cursorOffset =
        Buffer.byteLength(lines[0]) + 1 + Buffer.byteLength(lines[1]) + 1;
      const got = await collect(path, cursorOffset);
      expect(got.map((line) => line.text)).toEqual([lines[1], lines[0]]);
      expect(got[0].offset).toBe(Buffer.byteLength(lines[0]) + 1);
    } finally {
      cleanup();
    }
  });

  it("一条 8MB 的单行不会因跨块重复拼接而平方级变慢", async () => {
    const before = JSON.stringify({ type: "message", id: "before" });
    const big = JSON.stringify({
      type: "message",
      id: "big",
      message: { role: "toolResult", text: "x".repeat(8_000_000) },
    });
    const after = JSON.stringify({ type: "message", id: "after" });
    const { path, cleanup } = makeFile([before, big, after]);
    try {
      const started = performance.now();
      const got = await collect(path);
      const elapsed = performance.now() - started;

      expect(got.map((line) => line.text)).toEqual([after, big, before]);
      // 旧实现（每块 concat 整行）在这台机器上约 2.5s；新实现应远低于 1s。
      expect(elapsed).toBeLessThan(1_000);
    } finally {
      cleanup();
    }
  });
});
