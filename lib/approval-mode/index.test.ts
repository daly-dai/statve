import { describe, expect, it } from "vitest";
import { getApprovalMode, setApprovalMode } from ".";

describe("审批模式按会话隔离", () => {
  it("给一个会话切模式，不改变另一个会话", () => {
    const a = "s_approval_test_a";
    const b = "s_approval_test_b";
    const defaultMode = getApprovalMode(a);
    expect(getApprovalMode(b)).toBe(defaultMode);

    setApprovalMode(a, "bypass");
    expect(getApprovalMode(a)).toBe("bypass");
    expect(getApprovalMode(b)).toBe(defaultMode);

    setApprovalMode(b, "never");
    expect(getApprovalMode(a)).toBe("bypass");
    expect(getApprovalMode(b)).toBe("never");
  });

  it("同一个会话能再切回来", () => {
    const sessionId = "s_approval_test_roundtrip";
    setApprovalMode(sessionId, "bypass");
    setApprovalMode(sessionId, "suggest");
    expect(getApprovalMode(sessionId)).toBe("suggest");
  });
});
