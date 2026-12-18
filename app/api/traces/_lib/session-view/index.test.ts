// ============================================================
// session-view —— 服务端轨迹视图（C96）的测试
// ============================================================
// 测 seam：loadTraceView(sessionDir) → { runs, fold }。
// 夹具是手写的真实格式 trace 行（首行 trace_start + TraceEntry 行；与
// lib/trace 的 readTrace/readTraceMeta 同一约定）。时间戳用固定值，
// 「为什么真的会发生」= 写 trace 的既有格式，字段都由生产者约定。
// ============================================================

import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { appendFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearTraceViewCache, loadTraceView } from "./index";

const cleanups: Array<() => void> = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "session-view-test-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  clearTraceViewCache();
  while (cleanups.length) cleanups.pop()?.();
});

// ---- 真实格式的 trace 行 ----

function startLine(runId: string): string {
  return JSON.stringify({
    type: "trace_start",
    runId,
    model: "deepseek-chat",
    sessionId: "s_test",
    ts: 1_000,
  });
}

function entryLine(
  runId: string,
  seq: number,
  event: Record<string, unknown>,
): string {
  return JSON.stringify({ seq, runId, ts: 1_000 + seq, event });
}

function assistant(text: string): Record<string, unknown> {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    stopReason: "stop",
    usage: { input: 0, output: 0, totalTokens: 9 },
    timestamp: 1,
  };
}

/** 一个 run 的最小事件串：turn_start → 用户消息 → 流式一条 → message_end */
function turnLines(runId: string, ask: string, answer: string): string[] {
  return [
    startLine(runId),
    entryLine(runId, 1, { type: "turn_start", turn: 1 }),
    entryLine(runId, 2, {
      type: "message_start",
      message: {
        role: "user",
        content: [{ type: "text", text: ask }],
        timestamp: 1,
      },
    }),
    entryLine(runId, 3, { type: "message_update", delta: answer }),
    entryLine(runId, 4, { type: "message_end", message: assistant(answer) }),
  ];
}

async function writeTrace(
  dir: string,
  runId: string,
  lines: string[],
): Promise<string> {
  const path = join(dir, `trace.${runId}.jsonl`);
  await writeFile(path, `${lines.join("\n")}\n`, "utf8");
  return path;
}

describe("loadTraceView", () => {
  it("空目录 / 不存在的目录 → 空 runs + 空 fold", async () => {
    const dir = makeDir();
    const empty = {
      records: [],
      outline: { turns: [], steps: 0, errors: [] },
    };
    expect(await loadTraceView(dir)).toEqual({ runs: [], fold: empty });
    expect(await loadTraceView(join(dir, "根本没有这个目录"))).toEqual({
      runs: [],
      fold: empty,
    });
  });

  it("两个 run 按文件名序给 runIndex；记录用会话级坐标，大纲按 run 拼接", async () => {
    const dir = makeDir();
    await writeTrace(dir, "run_001", turnLines("run_001", "问一", "答一"));
    await writeTrace(dir, "run_002", turnLines("run_002", "问二", "答二"));

    const view = await loadTraceView(dir);

    expect(view.runs.map((meta) => meta.runId)).toEqual(["run_001", "run_002"]);
    expect(view.fold.records.map((record) => record.id)).toEqual([
      "0:2",
      "0:3",
      "1:2",
      "1:3",
    ]);
    expect(view.fold.records.map((record) => record.text)).toEqual([
      "问一",
      "答一",
      "问二",
      "答二",
    ]);
    expect(view.fold.outline.turns.map((turn) => turn.runIndex)).toEqual([
      0, 1,
    ]);
    expect(view.fold.outline.turns.map((turn) => turn.prompt)).toEqual([
      "问一",
      "问二",
    ]);
    expect(view.fold.outline.steps).toBe(4);
    expect(view.fold.outline.errors).toEqual([]);
  });

  it("没变时复用缓存（记录对象同一引用）；只有追加了条目的 run 重折", async () => {
    const dir = makeDir();
    await writeTrace(dir, "run_001", turnLines("run_001", "问一", "答一"));
    // run_002 尚未收尾：只有到第一条增量（模拟 run 进行中）
    const openLines = [
      startLine("run_002"),
      entryLine("run_002", 1, { type: "turn_start", turn: 1 }),
      entryLine("run_002", 2, {
        type: "message_start",
        message: {
          role: "user",
          content: [{ type: "text", text: "问二" }],
          timestamp: 1,
        },
      }),
      entryLine("run_002", 3, { type: "message_update", delta: "你" }),
    ];
    const openPath = await writeTrace(dir, "run_002", openLines);

    const first = await loadTraceView(dir);
    expect(first.fold.records.map((record) => record.id)).toEqual([
      "0:2",
      "0:3",
      "1:2",
      "1:3",
    ]);
    expect(first.fold.records[3].text).toBe("你");

    const second = await loadTraceView(dir);
    expect(second.fold.records[0]).toBe(first.fold.records[0]);
    expect(second.fold.records[3]).toBe(first.fold.records[3]);

    // 给正在跑的 run_002 追加一段增量：只有它变了
    await appendFile(
      openPath,
      `${entryLine("run_002", 4, { type: "message_update", delta: "好" })}\n`,
      "utf8",
    );
    const third = await loadTraceView(dir);

    // run_001 的字节数没变 ⇒ 它的记录对象被原样复用（没重读 / 重折）
    expect(third.fold.records[0]).toBe(first.fold.records[0]);
    expect(third.fold.records[1]).toBe(first.fold.records[1]);
    // run_002 重折：同一条模型记录的文字累了
    expect(third.fold.records[3].text).toBe("你好");
    expect(third.fold.records.map((record) => record.id)).toEqual([
      "0:2",
      "0:3",
      "1:2",
      "1:3",
    ]);
  });
});
