// ============================================================
// run-bucket-lru —— 从会话桶清单里挑「该淘汰的空闲桶」（C165）
// ============================================================
// 纯函数：不持有数据、不碰 React / fetch。run-store 负责把桶摘要交进来，
// 拿着返回的 id 去删桶。
//
// 规则（C165 · 甲方案，改写 C27 N8 的 HistoryCache）：
//   - 当前会话永不淘汰；有在途请求 / 活跃 run / 挂起审批或提问 /
//     本轮草稿 / 重连中的桶永不淘汰；
//   - 其余空闲桶按「最久没看过」先淘汰，直到会话数 ≤ maxSessions
//     且历史页合计字节 ≤ maxBytes；
//   - 全受保护时返回空数组（宁可超上限，也不删正在用的桶）。
// ============================================================

import type { AgentMessage } from "@/lib/types";
import type { RunState } from "../run-fold";

export type BucketLruConfig = {
  /** 最多几个会话桶（含当前 / 在用的；它们可以超上限） */
  maxSessions: number;
  /** 空闲桶的历史页字节合计上限 */
  maxBytes: number;
};

/** 沿用 C27 N8 的口径：4 个会话 / 8MB 历史页 */
export const BUCKET_LRU_DEFAULTS: BucketLruConfig = {
  maxSessions: 4,
  maxBytes: 8_000_000,
};

export type BucketSummary = {
  id: string;
  /** 桶内历史页的序列化字节数 */
  bytes: number;
  /** 完全空闲（没有在途请求 / 活跃 run / 挂起项 / 本轮草稿 / 重连） */
  idle: boolean;
};

export type PickEvictableInput = {
  buckets: BucketSummary[];
  /** sessionId → 最近一次「被看过 / 被加载」的递增序号 */
  lastUsed: ReadonlyMap<string, number>;
  /** 当前会话（永不淘汰） */
  viewingId: string;
  maxSessions: number;
  maxBytes: number;
};

const encoder = new TextEncoder();

/** 历史页的序列化字节数（只量 historyMessages，本轮草稿不进缓存账） */
export function measureHistoryBytes(messages: AgentMessage[]): number {
  return encoder.encode(JSON.stringify(messages)).byteLength;
}

/**
 * 这个桶能不能被淘汰：只有完全空闲的桶可以。
 * 任何一项「还没完」都算在用（I3：只淘汰空闲）。
 */
export function isBucketIdle(run: RunState): boolean {
  return (
    !run.loading &&
    !run.historyLoading &&
    !run.commandRunning &&
    !run.pendingApproval &&
    !run.pendingAsk &&
    run.messages.length === 0 &&
    run.reconnectAttempt === 0 &&
    !run.disconnected
  );
}

/** 桶的历史页占用（与 pickEvictableBucketIds 的 bytes 口径一致） */
export function bucketBytes(run: RunState): number {
  return measureHistoryBytes(run.historyMessages);
}

/**
 * 选出该淘汰的会话 id（按淘汰顺序）。只读桶摘要，不碰 store。
 *
 * - 当前会话、非空闲桶、以及最后剩下的那一个桶都不删；
 * - 超过会话数或字节上限时，从最久没碰过的空闲桶开始删；
 * - 全受保护 → 返回 []（允许超上限）。
 */
export function pickEvictableBucketIds(input: PickEvictableInput): string[] {
  const { buckets, lastUsed, viewingId, maxSessions, maxBytes } = input;
  const remaining = buckets.map((bucket, index) => ({
    ...bucket,
    index,
    lastUsed: lastUsed.get(bucket.id) ?? 0,
  }));
  let totalBytes = remaining.reduce((sum, bucket) => sum + bucket.bytes, 0);
  const victims: string[] = [];

  const legal = (bucket: (typeof remaining)[number]): boolean =>
    bucket.id !== viewingId && bucket.idle && remaining.length > 1;

  while (remaining.length > maxSessions || totalBytes > maxBytes) {
    let victimIndex = -1;
    for (let index = 0; index < remaining.length; index += 1) {
      const bucket = remaining[index];
      if (!legal(bucket)) continue;
      if (victimIndex === -1) {
        victimIndex = index;
        continue;
      }
      const current = remaining[victimIndex];
      if (
        bucket.lastUsed < current.lastUsed ||
        (bucket.lastUsed === current.lastUsed && bucket.index < current.index)
      ) {
        victimIndex = index;
      }
    }
    if (victimIndex === -1) break;
    const [victim] = remaining.splice(victimIndex, 1);
    totalBytes -= victim.bytes;
    victims.push(victim.id);
  }

  return victims;
}
