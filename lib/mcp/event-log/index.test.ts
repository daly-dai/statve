// ============================================================
// lib/mcp/event-log/index.test.ts —— 事件流水的四条判据
// ============================================================
// 夹具来源：写进文件的事件形状**就是** `manager` 里四处 `emit` 的形状
// （`kind` 四个值 / `server` / `detail`），不是手编一个"我觉得会这样"的对象。
// 目录用系统临时目录 —— 这条绝不能碰用户真实的 `~/.statve`。
// ============================================================

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendMcpEvent,
  MCP_EVENT_MAX_LINES,
  mcpEventsFileExists,
  readMcpEvents,
} from ".";

function temporaryFile(): string {
  return join(
    mkdtempSync(join(tmpdir(), "statve-mcp-events-")),
    "mcp-events.jsonl",
  );
}

/** 一个固定的时钟：让 `ts` 可断言（默认 `Date.now` 在用例里没法比） */
function clock(start = 1_000): () => number {
  let current = start;
  return () => {
    current += 10;
    return current;
  };
}

describe("appendMcpEvent / readMcpEvents", () => {
  it("① 写什么读什么：四类事件各一条，按时间顺序、带 ts", () => {
    const filePath = temporaryFile();
    const now = clock();
    appendMcpEvent({
      filePath,
      now,
      event: { kind: "connected", server: "weather", detail: "6 把工具" },
    });
    appendMcpEvent({
      filePath,
      now,
      event: {
        kind: "tools-changed",
        server: "weather",
        detail: "6 → 5 把工具",
      },
    });
    appendMcpEvent({
      filePath,
      now,
      event: {
        kind: "disconnected",
        server: "weather",
        detail: "server 进程退出了",
      },
    });
    appendMcpEvent({
      filePath,
      now,
      event: { kind: "failed", server: "stall", detail: "60s 内没有完成握手" },
    });

    const events = readMcpEvents({ filePath });
    expect(events.map((event) => event.kind)).toEqual([
      "connected",
      "tools-changed",
      "disconnected",
      "failed",
    ]);
    expect(events[0]).toMatchObject({ ts: 1_010, server: "weather" });
    expect(events[3].detail).toContain("握手");
  });

  it("② 文件不存在 ⇒ 空数组（第一次启动就是这种状态，不是错误）", () => {
    expect(readMcpEvents({ filePath: temporaryFile() })).toEqual([]);
  });

  it("③ 滚动：超 200 条只留最近 200 条，且**先写的那批先被丢**", () => {
    const filePath = temporaryFile();
    const now = clock();
    for (let index = 0; index < MCP_EVENT_MAX_LINES + 5; index += 1) {
      appendMcpEvent({
        filePath,
        now,
        event: { kind: "connected", server: `s${index}`, detail: `${index}` },
      });
    }

    const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    expect(lines).toHaveLength(MCP_EVENT_MAX_LINES);

    const events = readMcpEvents({ filePath });
    // 最早的 5 条（s0–s4）被滚掉，第一条现在是 s5
    expect(events[0].server).toBe("s5");
    expect(events.at(-1)?.server).toBe(`s${MCP_EVENT_MAX_LINES + 4}`);
  });

  it("④ 半截末行（进程被杀）⇒ 跳过坏行，前面的照常读", () => {
    const filePath = temporaryFile();
    appendMcpEvent({
      filePath,
      now: clock(),
      event: { kind: "connected", server: "weather", detail: "6 把工具" },
    });
    // 手工追加一行**写了一半**的 JSON —— 这正是进程被杀时文件的真实形状
    writeFileSync(
      filePath,
      `${readFileSync(filePath, "utf8")}{"ts":2000,"kind":"failed","serv`,
      "utf8",
    );

    const events = readMcpEvents({ filePath });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("connected");
  });

  it("⑤ 目录还不存在也能写（第一次连上就该有日志，不该因为没目录而丢）", () => {
    const filePath = join(
      mkdtempSync(join(tmpdir(), "statve-mcp-events-")),
      "nested",
      "deeper",
      "mcp-events.jsonl",
    );
    expect(mcpEventsFileExists(filePath)).toBe(false);

    appendMcpEvent({
      filePath,
      now: clock(),
      event: { kind: "connected", server: "weather" },
    });

    expect(mcpEventsFileExists(filePath)).toBe(true);
    expect(readMcpEvents({ filePath })).toHaveLength(1);
  });
});
