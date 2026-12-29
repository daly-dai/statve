import { describe, expect, it } from "vitest";
import { PARSE_ERROR_KEY, parseErrorOf, parseToolArguments } from "./index";

describe("parseErrorOf —— 认出「参数没解析出来」的记号", () => {
  it("唯一键是 _parseError、值是字符串 → 返回原文", () => {
    const raw = '{"command": "ls';
    expect(parseErrorOf({ [PARSE_ERROR_KEY]: raw })).toBe(raw);
  });

  it("正常参数 → null", () => {
    expect(parseErrorOf({ command: "ls -la" })).toBeNull();
  });

  it("真参数里恰好也有 _parseError → null（只认「唯一键」这个形状）", () => {
    expect(
      parseErrorOf({ path: "a.txt", [PARSE_ERROR_KEY]: "user data" }),
    ).toBeNull();
  });

  it("值是字符串以外的东西 → null", () => {
    expect(parseErrorOf({ [PARSE_ERROR_KEY]: 123 })).toBeNull();
  });
});

describe("parseToolArguments —— 共享的参数解析入口", () => {
  it("合法 JSON 对象 → 原样返回", () => {
    expect(parseToolArguments('{"command":"ls"}')).toEqual({
      command: "ls",
    });
  });

  it("解析出来是标量 → 包成 { value }（与旧 safeJsonParse 同形状）", () => {
    expect(parseToolArguments("42")).toEqual({ value: 42 });
    expect(parseToolArguments("null")).toEqual({ value: null });
  });

  it("半截 JSON → 造 _parseError 记号（不修复、不猜）", () => {
    const raw = '{"command": "ls';
    const args = parseToolArguments(raw);
    expect(args).toEqual({ [PARSE_ERROR_KEY]: raw });
    expect(parseErrorOf(args)).toBe(raw);
  });

  it("空串 / 纯文本 → 也是记号", () => {
    expect(parseErrorOf(parseToolArguments(""))).toBe("");
    expect(parseErrorOf(parseToolArguments("not-json"))).toBe("not-json");
  });
});
