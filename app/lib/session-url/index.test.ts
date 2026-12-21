// ============================================================
// session-url 测试（C27 · 刷新 / 后退恢复当前会话）
// ============================================================

import { describe, expect, it } from "vitest";
import { sessionIdFromSearch, withSessionInSearch } from ".";

describe("session-url", () => {
  it("合法且存在的 session → 返回；不存在 / 缺失 → null", () => {
    const ids = ["s_a", "s_b"];
    expect(sessionIdFromSearch("?session=s_b", ids)).toBe("s_b");
    expect(sessionIdFromSearch("?session=s_dead", ids)).toBeNull();
    expect(sessionIdFromSearch("", ids)).toBeNull();
    expect(sessionIdFromSearch("?other=1", ids)).toBeNull();
  });

  it("写 ?session= 时保留其它 query 参数", () => {
    expect(withSessionInSearch("?foo=1&session=old", "s_new")).toBe(
      "?foo=1&session=s_new",
    );
  });

  it("空 id 会删掉 session 参数；没有参数时返回空串", () => {
    expect(withSessionInSearch("?foo=1&session=s_a", "")).toBe("?foo=1");
    expect(withSessionInSearch("", "")).toBe("");
  });

  it("id 做 URL 编码", () => {
    expect(withSessionInSearch("", "s a/b")).toBe("?session=s+a%2Fb");
  });
});
