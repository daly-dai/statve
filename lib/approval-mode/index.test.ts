import { describe, expect, it } from "vitest";
import {
  defaultApprovalMode,
  parseStoredApprovalMode,
  resolveApprovalMode,
} from ".";

describe("审批模式纯解析（C116：session settings 是唯一来源）", () => {
  it("存档 / API 的四个合法值都能解析", () => {
    expect(parseStoredApprovalMode("suggest")).toBe("suggest");
    expect(parseStoredApprovalMode("bypass")).toBe("bypass");
    expect(parseStoredApprovalMode("never")).toBe("never");
    expect(parseStoredApprovalMode("full")).toBe("full");
  });

  it("非法 / 缺失的值 → undefined（调用方回退默认）", () => {
    for (const value of [undefined, null, "", "yolo", "FULL", 1, {}]) {
      expect(parseStoredApprovalMode(value)).toBeUndefined();
    }
  });

  it("默认只接受旧三档：config 默认不能是 full", () => {
    // 测试环境不设 APPROVAL_MODE ⇒ suggest；不写死具体环境值，只断言范围。
    expect(["suggest", "bypass", "never"]).toContain(defaultApprovalMode());
    expect(defaultApprovalMode()).not.toBe("full");
  });

  it("resolveApprovalMode：settings.approval 合法则优先；旧会话没有 → 回退默认", () => {
    expect(
      resolveApprovalMode({
        model: { provider: "deepseek", model: "deepseek-flash" },
        approval: "full",
      }),
    ).toBe("full");
    expect(resolveApprovalMode(undefined)).toBe(defaultApprovalMode());
    expect(
      resolveApprovalMode({
        model: { provider: "deepseek", model: "deepseek-flash" },
        reasoning: "high",
      }),
    ).toBe(defaultApprovalMode());
  });

  it("resolveApprovalMode：存档里是非法值 → 回退默认", () => {
    expect(resolveApprovalMode({ approval: "bogus" as never })).toBe(
      defaultApprovalMode(),
    );
  });
});
