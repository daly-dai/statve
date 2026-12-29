import { describe, expect, it } from "vitest";
import {
  isRetryableStatus,
  MODEL_RETRY_MAX_DELAY_MS,
  retryAfterFromHeaders,
  retryAfterMs,
  retryDelayMs,
  shouldRetry,
} from "./index";

describe("isRetryableStatus —— 什么错能重试", () => {
  it("限流 / 服务端出错 / 超时 / 冲突 → 可重试", () => {
    for (const status of [408, 409, 429, 500, 502, 503]) {
      expect(isRetryableStatus(status)).toBe(true);
    }
  });

  it("400 / 401 / 403 / 404 → 永久错，不重试", () => {
    for (const status of [400, 401, 403, 404]) {
      expect(isRetryableStatus(status)).toBe(false);
    }
  });
});

describe("retryAfterMs —— 解析 retry-after 头", () => {
  it("秒数 → 毫秒", () => {
    expect(retryAfterMs("2")).toBe(2000);
  });

  it("HTTP-date → 与现在的日期差", () => {
    const future = new Date(Date.now() + 5000).toUTCString();
    const delay = retryAfterMs(future);
    expect(delay).not.toBeNull();
    // 差值和 5 秒最多差个一两百毫秒（日期只精确到秒）
    expect(delay!).toBeGreaterThan(3000);
    expect(delay!).toBeLessThanOrEqual(5000);
  });

  it("没给 / 解析不了 → null", () => {
    expect(retryAfterMs(null)).toBeNull();
    expect(retryAfterMs("")).toBeNull();
    expect(retryAfterMs("later")).toBeNull();
  });
});

describe("retryAfterFromHeaders —— 从响应头取等待时间", () => {
  it("retry-after-ms 优先", () => {
    const headers = new Headers({
      "retry-after-ms": "250",
      "retry-after": "9",
    });
    expect(retryAfterFromHeaders(headers)).toBe(250);
  });

  it("没有 retry-after-ms 时看 retry-after", () => {
    expect(retryAfterFromHeaders(new Headers({ "retry-after": "3" }))).toBe(
      3000,
    );
  });

  it("两个头都没有 → null", () => {
    expect(retryAfterFromHeaders(new Headers())).toBeNull();
  });
});

describe("shouldRetry —— 还要不要再试", () => {
  it("429 且还有次数 → 重试；次数用尽 → 不重试", () => {
    expect(shouldRetry({ status: 429, attempt: 0 })).toBe(true);
    expect(shouldRetry({ status: 429, attempt: 1 })).toBe(true);
    expect(shouldRetry({ status: 429, attempt: 2 })).toBe(false);
  });

  it("400 / 401 / 403 → 不重试（fail-fast）", () => {
    expect(shouldRetry({ status: 401, attempt: 0 })).toBe(false);
    expect(shouldRetry({ status: 403, attempt: 0 })).toBe(false);
    expect(shouldRetry({ status: 400, attempt: 0 })).toBe(false);
  });

  it("没有状态码（网络错误）→ 可重试", () => {
    expect(shouldRetry({ attempt: 0 })).toBe(true);
  });

  it("服务端要求的等待超过上界 → 判不重试（立即失败）", () => {
    expect(
      shouldRetry({
        status: 429,
        attempt: 0,
        retryAfterMs: MODEL_RETRY_MAX_DELAY_MS + 1,
      }),
    ).toBe(false);
  });
});

describe("retryDelayMs —— 第 n 次重试前等多久", () => {
  it("没有 retryAfter → 500 → 1000 → … 封顶 8000", () => {
    expect(retryDelayMs({ attempt: 0 })).toBe(500);
    expect(retryDelayMs({ attempt: 1 })).toBe(1000);
    expect(retryDelayMs({ attempt: 20 })).toBe(8000);
  });

  it("有 retryAfter → 听服务端的", () => {
    expect(retryDelayMs({ attempt: 0, retryAfter: 0 })).toBe(0);
    expect(retryDelayMs({ attempt: 0, retryAfter: 2500 })).toBe(2500);
  });
});
