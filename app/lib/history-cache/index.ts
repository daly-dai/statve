// ============================================================
// history-cache —— 浏览器端最近几条会话的历史页缓存（C27 · N8）
// ============================================================
// 纯内存、纯函数风格的小 LRU（最近最少使用淘汰）：
//   - 最多 maxSessions 个会话（含当前）；超了淘汰「最久没用过的非当前会话」
//   - 另设总字节上限；超了同样只淘汰非当前会话
//   - **当前会话永不淘汰**（哪怕它自己就超过字节上限）
//   - 只存「已经加载过的页」：不预载、不序列化到 localStorage
// 这里不碰 React/fetch；run-store 负责何时 put/get/delete。
// ============================================================

import type { AgentMessage } from "@/lib/types";

export type HistoryCacheConfig = {
  /** 最多几个会话（含当前） */
  maxSessions: number;
  /** 所有缓存条目的总字节上限；当前会话可以超 */
  maxBytes: number;
};

/** 工作值（先按 50 条/页 × 4 会话估；验收时用大输出夹具实测再调） */
export const HISTORY_CACHE_DEFAULTS: HistoryCacheConfig = {
  maxSessions: 4,
  maxBytes: 8_000_000,
};

export type CachedHistory = {
  sessionId: string;
  /** 已加载的历史页（按时间顺序；可能只是尾页或尾页 + 更早几页） */
  messages: AgentMessage[];
  /** 再往前一页的游标；null = 已到开头（或尚未分页） */
  nextCursor: string | null;
  /** 文件版本（大小 + 修改时间）；切回时用来判断缓存是否还能用 */
  version: string;
};

type Entry = CachedHistory & {
  bytes: number;
  lastUsed: number;
};

const encoder = new TextEncoder();

export function measureHistoryBytes(entry: CachedHistory): number {
  return encoder.encode(JSON.stringify(entry)).byteLength;
}

export class HistoryCache {
  private readonly entries = new Map<string, Entry>();
  private readonly config: HistoryCacheConfig;
  private tick = 0;

  constructor(config: HistoryCacheConfig = HISTORY_CACHE_DEFAULTS) {
    this.config = config;
  }

  /** 读取并把它标成「最近用过」；没有 → undefined */
  get(sessionId: string): CachedHistory | undefined {
    const entry = this.entries.get(sessionId);
    if (!entry) return undefined;
    this.tick += 1;
    entry.lastUsed = this.tick;
    return toCached(entry);
  }

  /**
   * 写入 / 更新一条缓存，然后按上限淘汰。
   * currentId 是「当前会话」：淘汰时跳过它；它自己超字节上限也留着。
   */
  set(history: CachedHistory, currentId: string): void {
    this.tick += 1;
    const entry: Entry = {
      ...history,
      bytes: measureHistoryBytes(history),
      lastUsed: this.tick,
    };
    this.entries.delete(history.sessionId);
    this.entries.set(history.sessionId, entry);
    this.evict(currentId);
  }

  delete(sessionId: string): void {
    this.entries.delete(sessionId);
  }

  has(sessionId: string): boolean {
    return this.entries.has(sessionId);
  }

  clear(): void {
    this.entries.clear();
    this.tick = 0;
  }

  /** 测试/诊断用：当前总条目数与字节数 */
  stats(): { sessions: number; bytes: number } {
    let bytes = 0;
    for (const entry of this.entries.values()) bytes += entry.bytes;
    return { sessions: this.entries.size, bytes };
  }

  private evict(currentId: string): void {
    let total = 0;
    for (const entry of this.entries.values()) total += entry.bytes;

    while (
      this.entries.size > this.config.maxSessions ||
      total > this.config.maxBytes
    ) {
      const victim = this.oldestEvictable(currentId);
      if (!victim) break; // 只剩当前会话：宁可保留，也不淘汰当前
      this.entries.delete(victim.sessionId);
      total -= victim.bytes;
    }
  }

  private oldestEvictable(currentId: string): Entry | undefined {
    let victim: Entry | undefined;
    for (const entry of this.entries.values()) {
      if (entry.sessionId === currentId) continue;
      if (!victim || entry.lastUsed < victim.lastUsed) victim = entry;
    }
    return victim;
  }
}

function toCached(entry: Entry): CachedHistory {
  return {
    sessionId: entry.sessionId,
    messages: entry.messages,
    nextCursor: entry.nextCursor,
    version: entry.version,
  };
}
