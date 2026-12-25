import { describe, expect, it } from "vitest";
import {
  addAllowedTool,
  defaultApprovalMode,
  parseAllowedTools,
  parseStoredApprovalMode,
  removeAllowedTool,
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

describe("本次会话允许的工具名单（C146）", () => {
  it("parseAllowedTools：非数组 → []；只留非空字符串、trim、去重、保序", () => {
    for (const value of [undefined, null, "bash", 1, {}]) {
      expect(parseAllowedTools(value)).toEqual([]);
    }
    expect(
      parseAllowedTools(["bash", "", "  ", 1, " bash ", "write_file", "bash"]),
    ).toEqual(["bash", "write_file"]);
  });

  it("addAllowedTool：追加、幂等、不改原数组；非法名不改变名单", () => {
    const original = ["bash"];
    expect(addAllowedTool(original, "write_file")).toEqual([
      "bash",
      "write_file",
    ]);
    expect(addAllowedTool(original, " bash ")).toEqual(["bash"]);
    expect(addAllowedTool(original, "")).toEqual(["bash"]);
    expect(original).toEqual(["bash"]);
  });

  it("removeAllowedTool：只删目标、不改原数组", () => {
    const original = ["bash", "write_file"];
    expect(removeAllowedTool(original, "bash")).toEqual(["write_file"]);
    expect(removeAllowedTool(original, "not-in-list")).toEqual(original);
    expect(original).toEqual(["bash", "write_file"]);
  });
});
