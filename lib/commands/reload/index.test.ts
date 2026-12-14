// ============================================================
// lib/commands/reload/index.test.ts —— `/reload` 命令（参数解析 + 包装）
// ============================================================
// 重载**动作**本身在 `lib/reload` 测；这里只验"命令这一层"：
// 参数怎么解析、报告怎么变成用户看到的那段话、失败是不是 error。
// 执行者用注入的假函数 —— 真跑会去读用户配置、甚至起真进程。
// ============================================================

import { describe, expect, it } from "vitest";
import type { ReloadReport } from "../../reload";
import { createReloadCommand } from ".";

/** 一次命令调用的上下文（api 这层用不到，占位） */
function invocation(rawInput: string) {
  return {
    rawInput,
    signal: new AbortController().signal,
    api: {} as never,
  };
}

/** 记下"执行者被怎么调的"，并返回一份固定报告 */
function recorder(report: Partial<ReloadReport> = {}) {
  const calls: Array<{ force: boolean }> = [];
  const run = async (input: { force: boolean }) => {
    calls.push(input);
    return {
      ok: true,
      lines: ["✅ MCP：2 台"],
      notes: [],
      ...report,
    } satisfies ReloadReport;
  };
  return { calls, run };
}

describe("createReloadCommand", () => {
  it("元数据：顶层命令、`force` 只是**可选**参数 ⇒ 面板选中即执行（不补空格）", () => {
    const command = createReloadCommand({ run: recorder().run });
    expect(command.name).toBe("reload");
    expect(command.source).toBe("builtin");
    // C85：这个字段的含义是"选中后要不要补空格"，判据 = 必须有参数吗。
    // `/reload` 的 force 是可选的 ⇒ false。曾经是 true，导致"打全 /reload 回车只补空格"。
    expect(command.supportsInlineArgs).toBe(false);
    expect(command.inputHint).toMatch(/force/);
  });

  it("`/reload` ⇒ force=false", async () => {
    const { calls, run } = recorder();
    const result = await createReloadCommand({ run }).handler(invocation(""));
    expect(calls).toEqual([{ force: false }]);
    expect(result).toEqual({ kind: "success", text: "✅ MCP：2 台" });
  });

  it("`/reload force` ⇒ force=true（大小写与前后空格都不计较）", async () => {
    const { calls, run } = recorder();
    await createReloadCommand({ run }).handler(invocation("  FORCE "));
    expect(calls).toEqual([{ force: true }]);
  });

  it("别的参数 ⇒ 报用法，**不执行**（不接受 `--only mcp` 这类误用）", async () => {
    const { calls, run } = recorder();
    const result = await createReloadCommand({ run }).handler(
      invocation("mcp"),
    );
    expect(calls).toEqual([]);
    expect(result.kind).toBe("error");
    if (result.kind !== "error") return;
    expect(result.text).toMatch(/用法/);
  });

  it("报告里的 notes 会跟在后面（说清「哪些本来就热」）", async () => {
    const { run } = recorder({ notes: ["技能：本来就每次请求重新读"] });
    const result = await createReloadCommand({ run }).handler(invocation(""));
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.text).toContain("✅ MCP：2 台");
    expect(result.text).toContain("技能：本来就每次请求重新读");
  });

  it("报告 ok=false ⇒ 整条命令是 error（有对话在跑就是这种情况）", async () => {
    const { run } = recorder({
      ok: false,
      lines: ["有 1 个对话正在跑"],
    });
    const result = await createReloadCommand({ run }).handler(invocation(""));
    expect(result.kind).toBe("error");
    if (result.kind !== "error") return;
    expect(result.text).toContain("有 1 个对话正在跑");
  });
});
