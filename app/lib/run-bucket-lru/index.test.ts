// ============================================================
// run-bucket-lru 测试（C165）：只读摘要，挑该淘汰的空闲会话桶
// ============================================================
// 夹具全部由 EMPTY_RUN + 字段覆盖得到 —— 那些字段组合都是 run-store 真实
// 会落到的状态（loading / 挂起审批 / 本轮草稿 / 重连中），不是凭空捏的状态。

import { describe, expect, it } from "vitest";
import { EMPTY_RUN, type RunState } from "@/app/lib/run-fold";
import {
  bucketBytes,
  isBucketIdle,
  measureHistoryBytes,
  pickEvictableBucketIds,
  type BucketSummary,
} from ".";

function idleBucket(id: string, bytes = 100): BucketSummary {
  return { id, bytes, idle: true };
}

function runWith(patch: Partial<RunState>): RunState {
  return { ...EMPTY_RUN, ...patch };
}

const timestamps = (entries: Array<[string, number]>) => new Map(entries);

describe("pickEvictableBucketIds —— 会话数上限", () => {
  it("超过 maxSessions 时从最久没看过的空闲非当前桶开始淘汰", () => {
    const victims = pickEvictableBucketIds({
      buckets: [idleBucket("a"), idleBucket("b"), idleBucket("c")],
      lastUsed: timestamps([
        ["a", 1],
        ["b", 2],
        ["c", 3],
      ]),
      viewingId: "c",
      maxSessions: 2,
      maxBytes: 1e9,
    });
    expect(victims).toEqual(["a"]);
  });

  it("最近看过的时间会改变淘汰顺序（心跳更新有效）", () => {
    const victims = pickEvictableBucketIds({
      buckets: [idleBucket("a"), idleBucket("b"), idleBucket("c")],
      lastUsed: timestamps([
        ["a", 5],
        ["b", 2],
        ["c", 9],
      ]),
      viewingId: "c",
      maxSessions: 2,
      maxBytes: 1e9,
    });
    expect(victims).toEqual(["b"]);
  });

  it("当前会话永不被选：即使它最旧、且自己就超上限", () => {
    const victims = pickEvictableBucketIds({
      buckets: [idleBucket("old", 100), idleBucket("current", 1e9)],
      lastUsed: timestamps([
        ["old", 1],
        ["current", 0],
      ]),
      viewingId: "current",
      maxSessions: 1,
      maxBytes: 1,
    });
    expect(victims).toEqual(["old"]);
  });

  it("全受保护时返回空数组：宁可超上限也不硬删", () => {
    const victims = pickEvictableBucketIds({
      buckets: [
        { id: "current", bytes: 100, idle: true },
        { id: "busy", bytes: 100, idle: false },
        { id: "old", bytes: 100, idle: false },
      ],
      lastUsed: timestamps([
        ["current", 9],
        ["busy", 8],
        ["old", 1],
      ]),
      viewingId: "current",
      maxSessions: 1,
      maxBytes: 1,
    });
    expect(victims).toEqual([]);
  });
});

describe("pickEvictableBucketIds —— 字节上限", () => {
  it("合计字节超 maxBytes 时继续淘汰最旧的空闲非当前桶", () => {
    const victims = pickEvictableBucketIds({
      buckets: [idleBucket("a", 60), idleBucket("b", 60), idleBucket("c", 60)],
      lastUsed: timestamps([
        ["a", 1],
        ["b", 2],
        ["c", 3],
      ]),
      viewingId: "c",
      maxSessions: 10,
      maxBytes: 120,
    });
    expect(victims).toEqual(["a"]);
  });

  it("在用的桶不计入可淘汰候选；只剩它一个时保留", () => {
    const victims = pickEvictableBucketIds({
      buckets: [
        { id: "busy", bytes: 500, idle: false },
        idleBucket("old", 100),
      ],
      lastUsed: timestamps([
        ["busy", 1],
        ["old", 2],
      ]),
      viewingId: "busy",
      maxSessions: 10,
      maxBytes: 500,
    });
    // old 被删后只剩 busy；busy 不空闲 → 停手（即使仍超字节）
    expect(victims).toEqual(["old"]);
    expect(
      pickEvictableBucketIds({
        buckets: [{ id: "busy", bytes: 500, idle: false }],
        lastUsed: new Map(),
        viewingId: "",
        maxSessions: 10,
        maxBytes: 1,
      }),
    ).toEqual([]);
  });

  it("不会把最后一个桶删掉（避免空 store）", () => {
    const victims = pickEvictableBucketIds({
      buckets: [idleBucket("only", 1e9)],
      lastUsed: new Map([["only", 1]]),
      viewingId: "",
      maxSessions: 0,
      maxBytes: 0,
    });
    expect(victims).toEqual([]);
  });
});

describe("isBucketIdle —— 只淘汰完全空闲的桶", () => {
  it("空闲：没有在途请求 / 活跃 run / 挂起项 / 草稿 / 重连", () => {
    expect(isBucketIdle(EMPTY_RUN)).toBe(true);
  });

  it.each([
    ["正在跑", { loading: true }],
    ["历史还在加载", { historyLoading: true }],
    ["命令执行中", { commandRunning: true }],
    [
      "等工具审批",
      { pendingApproval: { toolCallId: "t", toolName: "bash", args: {} } },
    ],
    ["等模型提问", { pendingAsk: { toolCallId: "t", questions: [] } }],
    [
      "本轮草稿还在",
      {
        messages: [
          { role: "user", content: [], timestamp: 1 },
        ] as RunState["messages"],
      },
    ],
    ["正在重连", { reconnectAttempt: 1 }],
    ["断线待恢复", { disconnected: true }],
  ])("%s → 不可淘汰", (_label, patch) => {
    expect(isBucketIdle(runWith(patch))).toBe(false);
  });
});

describe("measureHistoryBytes —— 字节口径只算历史页", () => {
  it("只随 historyMessages 变，不受本轮草稿影响", () => {
    const empty = measureHistoryBytes([]);
    const draftOnly = runWith({
      messages: [
        { role: "user", content: [{ type: "text", text: "x" }], timestamp: 1 },
      ] as RunState["messages"],
    });
    expect(bucketBytes(draftOnly)).toBe(empty);
  });
});
