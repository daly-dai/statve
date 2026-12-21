// ============================================================
// 历史分页：把「按块倒读」变成一页给界面看的消息
// ============================================================
// 页 = buildContext 的显示投影的尾部，不是原始文件尾行：
//   - 最新 compaction 之后的消息照常显示；
//   - 它之前：只保留 firstKeptEntryId 起的消息（与 JsonlSessionStore.buildContext 对齐）；
//   - 摘要卡（compactionSummary）是合成消息，不占文件里的条目，到边界时补在最前。
// ============================================================

import { stat } from "node:fs/promises";
import { createCompactionSummaryMessage } from "../../message";
import type { AgentMessage, SessionEntry } from "../../types";
import { linesBackward, readEntryAt } from "./backward";
import {
  decodeHistoryCursor,
  encodeHistoryCursor,
  StaleCursorError,
  type CompactionBoundary,
  type HistoryCursorState,
} from "./cursor";

export const DEFAULT_PAGE_LIMIT = 50;
export const DEFAULT_PAGE_MAX_BYTES = 1_000_000;

export type HistoryPageOptions = {
  cursor?: string | null;
  limit?: number;
  maxBytes?: number;
};

export type HistoryPage = {
  messages: AgentMessage[];
  /** 再往前一页要带回来的游标；null = 已经到开头 */
  nextCursor: string | null;
  /** 文件版本（大小 + 修改时间）：客户端缓存用 */
  version: string;
};

type Collected = {
  id: string;
  offset: number;
  message: AgentMessage;
  bytes: number;
};

type CollectInput = {
  logPath: string;
  startOffset: number;
  boundary: CompactionBoundary | null;
  limit: number;
  maxBytes: number;
};

type CollectResult = {
  collected: Collected[];
  boundary: CompactionBoundary | null;
  includeSummary: boolean;
  hasMore: boolean;
};

type CollectState = {
  collected: Collected[];
  boundary: CompactionBoundary | null;
  keptCandidateStart: number | null;
  bytes: number;
  stoppedByLimit: boolean;
  reachedBoundary: boolean;
};

type PageLimits = { limit: number; maxBytes: number };

export function fileVersionOf(file: { size: number; mtimeMs: number }): string {
  return `${file.size}:${file.mtimeMs}`;
}

export async function readHistoryPage(
  logPath: string,
  options: HistoryPageOptions = {},
): Promise<HistoryPage> {
  const file = await stat(logPath);
  const version = fileVersionOf(file);
  const limit = positiveInt(options.limit, DEFAULT_PAGE_LIMIT);
  const maxBytes = positiveInt(options.maxBytes, DEFAULT_PAGE_MAX_BYTES);
  const cursor = options.cursor
    ? await loadValidCursor(logPath, file.size, options.cursor)
    : null;

  const result = await collectPage({
    logPath,
    startOffset: cursor?.offset ?? file.size,
    boundary: cursor?.boundary ?? null,
    limit,
    maxBytes,
  });

  const chronological = [...result.collected].reverse();
  let messages = chronological.map((item) => item.message);
  if (result.includeSummary && result.boundary) {
    messages = [await summaryMessageAt(logPath, result.boundary), ...messages];
  }

  let nextCursor: string | null = null;
  if (result.hasMore && chronological.length > 0) {
    const oldest = chronological[0];
    nextCursor = encodeHistoryCursor({
      v: 1,
      offset: oldest.offset,
      id: oldest.id,
      ...(result.boundary ? { boundary: result.boundary } : {}),
    });
  }

  return { messages, nextCursor, version };
}

async function collectPage(input: CollectInput): Promise<CollectResult> {
  const state: CollectState = {
    collected: [],
    boundary: input.boundary,
    keptCandidateStart: input.boundary ? 0 : null,
    bytes: 0,
    stoppedByLimit: false,
    reachedBoundary: false,
  };

  for await (const raw of linesBackward(input.logPath, input.startOffset)) {
    const entry = parseEntry(raw.text);

    if (entry.type === "message") {
      if (acceptMessage({ state, entry, raw, limits: input }) === "stop") {
        break;
      }
      continue;
    }

    if (entry.type === "compaction" && state.boundary === null) {
      rememberBoundary(state, entry, raw.offset);
    }
  }

  return finalizeCollection(state);
}

function acceptMessage(params: {
  state: CollectState;
  entry: Extract<SessionEntry, { type: "message" }>;
  raw: { offset: number; bytes: number };
  limits: PageLimits;
}): "continue" | "stop" {
  const { state, entry, raw, limits } = params;
  if (pageIsFull(state, raw.bytes, limits)) {
    state.stoppedByLimit = true;
    return "stop";
  }
  state.collected.push({
    id: entry.id,
    offset: raw.offset,
    message: entry.message,
    bytes: raw.bytes,
  });
  state.bytes += raw.bytes;

  if (state.boundary && entry.id === state.boundary.firstKeptEntryId) {
    state.reachedBoundary = true;
    return "stop";
  }
  if (
    state.collected.length >= limits.limit ||
    state.bytes >= limits.maxBytes
  ) {
    state.stoppedByLimit = true;
    return "stop";
  }
  return "continue";
}

function rememberBoundary(
  state: CollectState,
  entry: Extract<SessionEntry, { type: "compaction" }>,
  offset: number,
): void {
  state.boundary = {
    firstKeptEntryId: entry.firstKeptEntryId,
    compactionOffset: offset,
    compactionId: entry.id,
  };
  state.keptCandidateStart = state.collected.length;
}

function finalizeCollection(state: CollectState): CollectResult {
  const exhausted = !state.stoppedByLimit && !state.reachedBoundary;
  let includeSummary = false;

  if (state.boundary) {
    if (state.reachedBoundary || exhausted) {
      includeSummary = true;
      // firstKeptEntryId 找不到（坏文件）：buildContext 会跳过被压区的全部旧消息。
      if (!state.reachedBoundary && state.keptCandidateStart !== null) {
        state.collected.splice(state.keptCandidateStart);
      }
    }
  }

  return {
    collected: state.collected,
    boundary: state.boundary,
    includeSummary,
    hasMore: state.stoppedByLimit,
  };
}

function pageIsFull(
  state: { collected: Collected[]; bytes: number },
  nextBytes: number,
  limits: PageLimits,
): boolean {
  if (state.collected.length >= limits.limit) return true;
  return (
    state.collected.length > 0 && state.bytes + nextBytes > limits.maxBytes
  );
}

function parseEntry(text: string): SessionEntry {
  return JSON.parse(text) as SessionEntry;
}

async function loadValidCursor(
  logPath: string,
  fileSize: number,
  raw: string,
): Promise<HistoryCursorState> {
  const state = decodeHistoryCursor(raw);
  if (!state || state.offset >= fileSize) throw new StaleCursorError();

  const at = await readEntryAt(logPath, state.offset);
  if (!at || at.entry.type !== "message" || at.entry.id !== state.id) {
    throw new StaleCursorError();
  }

  if (state.boundary) await assertBoundary(logPath, state.boundary);
  return state;
}

async function assertBoundary(
  logPath: string,
  boundary: CompactionBoundary,
): Promise<void> {
  const at = await readEntryAt(logPath, boundary.compactionOffset);
  if (
    !at ||
    at.entry.type !== "compaction" ||
    at.entry.id !== boundary.compactionId ||
    at.entry.firstKeptEntryId !== boundary.firstKeptEntryId
  ) {
    throw new StaleCursorError();
  }
}

async function summaryMessageAt(
  logPath: string,
  boundary: CompactionBoundary,
): Promise<AgentMessage> {
  const at = await readEntryAt(logPath, boundary.compactionOffset);
  if (!at || at.entry.type !== "compaction") throw new StaleCursorError();
  return createCompactionSummaryMessage(
    at.entry.summary,
    at.entry.tokensBefore,
    new Date(at.entry.timestamp).getTime(),
  );
}

function positiveInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  const integer = Math.floor(value);
  return integer >= 1 ? integer : fallback;
}
