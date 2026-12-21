// ============================================================
// 会话读取层（C115）：展示 / 列表 / 分页用的轻读
// ============================================================
// 与「给模型用」的 JsonlSessionStore 分开：
//   - 这里不建整份 entries、不 JSON.parse 整个文件；
//   - 列表摘要按 (size, mtime) 缓存，命中只 stat；
//   - 头只读开头；历史从尾部按块读（page.ts）；
//   - 读坏 / 文件被重写时按「拿不到 / 游标作废」处理，不假装成功。
// ============================================================

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { messageText } from "../../message";
import type { SessionEntry } from "../../types";
import { fileVersionOf } from "./page";
import { clearReadoutsCache, forgetReadoutsCache } from "./readouts";

export {
  DEFAULT_PAGE_LIMIT,
  DEFAULT_PAGE_MAX_BYTES,
  fileVersionOf,
  readHistoryPage,
  type HistoryPage,
  type HistoryPageOptions,
} from "./page";
export {
  decodeHistoryCursor,
  encodeHistoryCursor,
  StaleCursorError,
  type CompactionBoundary,
  type HistoryCursorState,
} from "./cursor";
export { readSessionReadouts, type SessionReadouts } from "./readouts";

const FORWARD_CHUNK_ENCODING = "utf8" as const;
const PREVIEW_MAX_CHARS = 60;

export type SessionHeader = Extract<SessionEntry, { type: "session" }>;

export type SessionFileSummary = {
  id: string;
  cwd: string;
  title?: string;
  preview?: string;
  updatedAt: number;
};

type CachedSummary = {
  version: string;
  summary: SessionFileSummary | null;
};

const summaryCache = new Map<string, CachedSummary>();

/** 只读会话头（文件开头那一行），不解析后面的消息。坏文件 → undefined */
export async function readSessionHeader(
  logPath: string,
): Promise<SessionHeader | undefined> {
  try {
    const first = await firstEntry(logPath);
    return first?.type === "session" ? first : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 列表用摘要：读头 + 扫到首条 user 消息就停；同 (size, mtime) 直接复用上次结果。
 * 坏文件 / 非会话 → null（不挂掉整个列表）。
 */
export async function readSessionSummary(
  logPath: string,
): Promise<SessionFileSummary | null> {
  let file: { size: number; mtimeMs: number };
  try {
    file = await stat(logPath);
  } catch {
    return null;
  }
  const version = fileVersionOf(file);
  const cached = summaryCache.get(logPath);
  if (cached?.version === version) return cached.summary;

  let summary: SessionFileSummary | null = null;
  try {
    summary = await readSummaryAt(logPath, file.mtimeMs);
  } catch {
    summary = null;
  }
  summaryCache.set(logPath, { version, summary });
  return summary;
}

/** 文件被删除 / 改名后清掉这条缓存（版本比对仍是主要失效手段；这是顺手省内存） */
export function forgetSessionReadCache(logPath: string): void {
  summaryCache.delete(logPath);
  forgetReadoutsCache(logPath);
}

export function clearSessionReadCache(): void {
  summaryCache.clear();
  clearReadoutsCache();
}

/** 文件里有没有任何 message 条目：只扫到第一条就停；读坏会抛（调用方决定 fail-closed） */
export async function hasAnyMessage(logPath: string): Promise<boolean> {
  let found = false;
  await forEachEntryFromStart(logPath, (entry) => {
    if (entry.type !== "message") return true;
    found = true;
    return false;
  });
  return found;
}

async function readSummaryAt(
  logPath: string,
  mtimeMs: number,
): Promise<SessionFileSummary | null> {
  const found: {
    header: SessionHeader | null;
    preview: string | undefined;
  } = { header: null, preview: undefined };

  await forEachEntryFromStart(logPath, (entry) => {
    if (found.header === null) {
      if (entry.type !== "session") return false;
      found.header = entry;
      return true;
    }
    if (entry.type === "message" && entry.message.role === "user") {
      found.preview = truncate(
        messageText(entry.message).replace(/\n/g, " "),
        PREVIEW_MAX_CHARS,
      );
      return false;
    }
    return true;
  });

  if (!found.header) return null;
  return {
    id: found.header.id,
    cwd: found.header.cwd,
    ...(found.header.title ? { title: found.header.title } : {}),
    updatedAt: mtimeMs,
    ...(found.preview ? { preview: found.preview } : {}),
  };
}

async function firstEntry(logPath: string): Promise<SessionEntry | undefined> {
  let first: SessionEntry | undefined;
  await forEachEntryFromStart(logPath, (entry) => {
    first = entry;
    return false;
  });
  return first;
}

/**
 * 从头按块解析 JSONL；visit 返回 false 就立刻停止（不再读后面）。
 * 为什么要停下来：列表只要头 + 首条 user 消息，标题检查只要头部之后的第一条消息。
 */
async function forEachEntryFromStart(
  logPath: string,
  visit: (entry: SessionEntry) => boolean,
): Promise<void> {
  const stream = createReadStream(logPath, {
    encoding: FORWARD_CHUNK_ENCODING,
  });
  let carry = "";
  try {
    for await (const chunk of stream) {
      const parsed = consumeCompleteLines(carry + chunk, visit);
      carry = parsed.carry;
      if (parsed.stopped) return;
    }
    if (carry.trim()) {
      visit(JSON.parse(carry) as SessionEntry);
    }
  } finally {
    stream.destroy();
  }
}

function consumeCompleteLines(
  input: string,
  visit: (entry: SessionEntry) => boolean,
): { carry: string; stopped: boolean } {
  let carry = input;
  let newlineAt = carry.indexOf("\n");
  while (newlineAt >= 0) {
    const line = carry.slice(0, newlineAt);
    carry = carry.slice(newlineAt + 1);
    if (line.trim() && visit(JSON.parse(line) as SessionEntry) === false) {
      return { carry, stopped: true };
    }
    newlineAt = carry.indexOf("\n");
  }
  return { carry, stopped: false };
}

function truncate(input: string, max: number): string {
  return input.length <= max ? input : `${input.slice(0, max)}…`;
}
