// ============================================================
// history-cache 测试（C27 · N8 的客户端历史页缓存）
// ============================================================

import { describe, expect, it } from "vitest";
import { createUserMessage } from "@/lib";
import { HistoryCache, measureHistoryBytes, type CachedHistory } from ".";

function history(
  sessionId: string,
  messageCount = 1,
  chars = 20,
): CachedHistory {
  return {
    sessionId,
    messages: Array.from({ length: messageCount }, (_, index) =>
      createUserMessage(`${sessionId}-${index}-${"x".repeat(chars)}`),
    ),
    nextCursor: null,
    version: "v1",
  };
}

describe("HistoryCache —— 会话数上限（LRU）", () => {
  it("超过 maxSessions 淘汰最久未用的非当前会话", () => {
    const cache = new HistoryCache({ maxSessions: 2, maxBytes: 1e9 });
    cache.set(history("s-a"), "s-a");
    cache.set(history("s-b"), "s-b");
    cache.set(history("s-c"), "s-c");

    expect(cache.get("s-a")).toBeUndefined();
    expect(cache.get("s-b")?.sessionId).toBe("s-b");
    expect(cache.get("s-c")?.sessionId).toBe("s-c");
    expect(cache.stats().sessions).toBe(2);
  });

  it("get() 把会话标成最近用过：下一次淘汰的是更久没碰的那条", () => {
    const cache = new HistoryCache({ maxSessions: 2, maxBytes: 1e9 });
    cache.set(history("s-a"), "s-a");
    cache.set(history("s-b"), "s-b");
    cache.get("s-a"); // a 现在比 b 新
    cache.set(history("s-c"), "s-c");

    expect(cache.get("s-b")).toBeUndefined();
    expect(cache.get("s-a")?.sessionId).toBe("s-a");
    expect(cache.get("s-c")?.sessionId).toBe("s-c");
  });

  it("当前会话可以超上限，且永远不会被淘汰（只剩它时不再淘汰）", () => {
    const cache = new HistoryCache({ maxSessions: 2, maxBytes: 10 });
    cache.set(history("s-old", 1, 40), "s-old");
    cache.set(history("s-current", 5, 200), "s-current");

    expect(cache.get("s-old")).toBeUndefined();
    expect(cache.get("s-current")?.messages).toHaveLength(5);
    expect(cache.stats().bytes).toBeGreaterThan(10);
  });
});

describe("HistoryCache —— 总字节上限与覆盖", () => {
  it("总字节超过 maxBytes：淘汰最久没用的非当前会话", () => {
    const sample = history("s-a", 1, 200);
    const oneBytes = measureHistoryBytes(sample);
    const cache = new HistoryCache({
      maxSessions: 10,
      maxBytes: oneBytes * 2,
    });
    cache.set(history("s-a", 1, 200), "s-a");
    cache.set(history("s-b", 1, 200), "s-b");
    cache.set(history("s-c", 1, 200), "s-c");

    expect(cache.get("s-a")).toBeUndefined();
    expect(cache.get("s-b")?.sessionId).toBe("s-b");
    expect(cache.get("s-c")?.sessionId).toBe("s-c");
    expect(cache.stats().bytes).toBe(oneBytes * 2);
  });

  it("更新已有会话不重复计数，字节数按新内容算", () => {
    const cache = new HistoryCache({ maxSessions: 4, maxBytes: 1e9 });
    cache.set(history("s-a", 1, 20), "s-a");
    cache.set(history("s-a", 2, 20), "s-a");

    expect(cache.stats().sessions).toBe(1);
    expect(cache.get("s-a")?.messages).toHaveLength(2);
    expect(cache.stats().bytes).toBe(
      measureHistoryBytes(history("s-a", 2, 20)),
    );
  });

  it("delete / clear：删掉的缓存读不到；clear 清空字节账", () => {
    const cache = new HistoryCache();
    cache.set(history("s-a"), "s-a");
    cache.set(history("s-b"), "s-b");
    cache.delete("s-a");
    expect(cache.get("s-a")).toBeUndefined();
    expect(cache.get("s-b")).toBeDefined();

    cache.clear();
    expect(cache.stats()).toEqual({ sessions: 0, bytes: 0 });
  });
});
