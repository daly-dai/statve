// ============================================================
// 独立轻读数：统计 / 上下文占用 / 任务清单（C115 · N4）
// ============================================================
// 这些要扫全量，不能挡首屏：
//   - 用流式顺序读 + 每 200 行让出事件循环，不建整份 entries；
//   - 按文件版本缓存：没变就直接复用，变了重算；
//   - 只算和 JsonlSessionStore 同款口径的量，不另造一套算法。
// ============================================================

import { stat } from "node:fs/promises";
import { createCompactionSummaryMessage } from "../../message";
import { estimateMessageTokens } from "../store";
import type { SessionStats, TodoItem } from "../../types";
import { entriesForward } from "./forward";
import { fileVersionOf } from "./page";

export type SessionReadouts = {
  stats: SessionStats;
  todos: TodoItem[];
  /** = estimateTokens(buildContext()) */
  pressureTokens: number;
  version: string;
};

type CompactionFacts = {
  id: string;
  firstKeptEntryId: string;
  summary: string;
  tokensBefore: number;
  timestamp: string;
};

type FirstPass = {
  stats: SessionStats;
  todos: TodoItem[];
  latestCompaction: CompactionFacts | null;
};

const readoutsCache = new Map<string, SessionReadouts>();

export async function readSessionReadouts(
  logPath: string,
): Promise<SessionReadouts> {
  const file = await stat(logPath);
  const version = fileVersionOf(file);
  const cached = readoutsCache.get(logPath);
  if (cached?.version === version) return cached;

  const first = await firstPass(logPath, file.size);
  const pressureTokens = await contextTokens(
    logPath,
    file.size,
    first.latestCompaction,
  );
  const value: SessionReadouts = {
    stats: first.stats,
    todos: first.todos,
    pressureTokens,
    version,
  };
  readoutsCache.set(logPath, value);
  return value;
}

export function forgetReadoutsCache(logPath: string): void {
  readoutsCache.delete(logPath);
}

export function clearReadoutsCache(): void {
  readoutsCache.clear();
}

async function firstPass(
  logPath: string,
  endOffset: number,
): Promise<FirstPass> {
  const stats: SessionStats = { turns: 0, tools: 0, tokens: 0 };
  let todos: TodoItem[] = [];
  let latestCompaction: CompactionFacts | null = null;

  for await (const entry of entriesForward(logPath, endOffset)) {
    if (entry.type === "message") {
      if (entry.message.role === "assistant") {
        stats.turns += 1;
        stats.tokens += entry.message.usage.totalTokens;
      } else if (entry.message.role === "toolResult") {
        stats.tools += 1;
      }
      continue;
    }
    if (entry.type === "todo") {
      todos = entry.todos;
      continue;
    }
    if (entry.type === "compaction") {
      latestCompaction = {
        id: entry.id,
        firstKeptEntryId: entry.firstKeptEntryId,
        summary: entry.summary,
        tokensBefore: entry.tokensBefore,
        timestamp: entry.timestamp,
      };
    }
  }

  return { stats, todos, latestCompaction };
}

/**
 * 第二遍只算 token：与 buildContext() 的组成一致 ——
 * 最新摘要 + 它保留区里从 firstKeptEntryId 起的消息 + 压缩之后的全部消息。
 */
async function contextTokens(
  logPath: string,
  endOffset: number,
  compaction: CompactionFacts | null,
): Promise<number> {
  let tokens = compaction
    ? estimateMessageTokens(
        createCompactionSummaryMessage(
          compaction.summary,
          compaction.tokensBefore,
          new Date(compaction.timestamp).getTime(),
        ),
      )
    : 0;
  let keptStarted = false;
  let afterCompaction = false;

  for await (const entry of entriesForward(logPath, endOffset)) {
    if (
      entry.type === "compaction" &&
      compaction &&
      entry.id === compaction.id
    ) {
      afterCompaction = true;
      continue;
    }
    if (entry.type !== "message") continue;

    if (compaction && !afterCompaction) {
      if (entry.id === compaction.firstKeptEntryId) keptStarted = true;
      if (!keptStarted) continue;
    }
    tokens += estimateMessageTokens(entry.message);
  }

  return tokens;
}
