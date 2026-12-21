// ============================================================
// 从头向前按块读（读数层用：只吐条目，不建整份 entries 数组）
// ============================================================

import { createReadStream } from "node:fs";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import type { SessionEntry } from "../../types";

const YIELD_EVERY_LINES = 200;

/**
 * 按「打开那一刻的文件大小」作为结尾，顺序吐条目。
 * 为什么固定结尾：读的过程中 run 还可能追加；这次读数应对应同一个版本，
 * 而不是前半段旧值 + 后半段新值混在一起。
 */
export async function* entriesForward(
  logPath: string,
  endOffset: number,
): AsyncGenerator<SessionEntry> {
  const stream = createReadStream(logPath, {
    encoding: "utf8",
    end: Math.max(0, endOffset - 1),
  });
  let carry = "";
  let sinceYield = 0;

  try {
    for await (const chunk of stream) {
      const split = splitCompleteLines(carry + chunk);
      carry = split.carry;
      for (const entry of split.entries) {
        yield entry;
        sinceYield += 1;
      }
      if (sinceYield >= YIELD_EVERY_LINES) {
        sinceYield = 0;
        await yieldToEventLoop();
      }
    }
    if (carry.trim()) yield JSON.parse(carry) as SessionEntry;
  } finally {
    stream.destroy();
  }
}

function splitCompleteLines(input: string): {
  entries: SessionEntry[];
  carry: string;
} {
  const entries: SessionEntry[] = [];
  let carry = input;
  let newlineAt = carry.indexOf("\n");
  while (newlineAt >= 0) {
    const line = carry.slice(0, newlineAt).trim();
    carry = carry.slice(newlineAt + 1);
    newlineAt = carry.indexOf("\n");
    if (line) entries.push(JSON.parse(line) as SessionEntry);
  }
  return { entries, carry };
}
