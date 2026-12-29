import { describe, expect, it, vi } from "vitest";
import { text } from "../../message";
import { ToolRegistry } from "../../tools";
import type { ToolCallContent } from "../../types";
import { runToolCall, type ToolDecision } from "./index";

function makeCall(
  name = "echo",
  args: Record<string, unknown> = { value: "x" },
  id = "call-1",
): ToolCallContent {
  return { type: "toolCall", id, name, arguments: args };
}

function makeRegistry(
  name = "echo",
  execute: (
    args: Record<string, unknown>,
  ) => Promise<{ content: ReturnType<typeof text>[] }> = async (args) => ({
    content: [text(`echoed: ${String(args.value ?? "")}`)],
  }),
): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register({
    name,
    description: "test tool",
    parameters: { type: "object", properties: {} },
    execute: execute as never,
  });
  return registry;
}

function outcomeText(outcome: Awaited<ReturnType<typeof runToolCall>>): string {
  return outcome.result.content.map((block) => block.text).join("\n");
}

describe("runToolCall —— 按调用方给的 tools 名单执行", () => {
  it("不在名单里的工具：不审批、不执行，返回 isError", async () => {
    const executed = vi.fn();
    const registry = makeRegistry("hidden", executed);
    const beforeToolCall = vi.fn();

    const outcome = await runToolCall({
      toolCall: makeCall("hidden"),
      tools: [],
      toolRegistry: registry,
      beforeToolCall,
      unavailableToolMessage: (name) => `只能经脚本调用：${name}`,
    });

    expect(outcome.isError).toBe(true);
    expect(outcomeText(outcome)).toBe("只能经脚本调用：hidden");
    expect(executed).not.toHaveBeenCalled();
    expect(beforeToolCall).not.toHaveBeenCalled();
  });

  it("名单里的工具：执行并把取消信号传给 beforeToolCall", async () => {
    const executed = vi.fn(async (args: Record<string, unknown>) => ({
      content: [text(`ok:${String(args.value)}`)],
    }));
    const registry = makeRegistry("echo", executed);
    const controller = new AbortController();
    const receivedSignals: Array<AbortSignal | undefined> = [];
    const started: ToolCallContent[] = [];
    const permissions: ToolDecision[] = [];

    const outcome = await runToolCall({
      toolCall: makeCall("echo", { value: "hi" }),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      signal: controller.signal,
      beforeToolCall: (call, signal) => {
        receivedSignals.push(signal);
        expect(call.name).toBe("echo");
        return { action: "allow" };
      },
      onPermission: (decision) => permissions.push(decision),
      onStart: (call) => started.push(call),
    });

    expect(outcome.isError).toBe(false);
    expect(outcomeText(outcome)).toBe("ok:hi");
    expect(executed).toHaveBeenCalledWith({ value: "hi" }, expect.anything());
    expect(receivedSignals).toEqual([controller.signal]);
    expect(started).toHaveLength(1);
    expect(permissions).toEqual([]);
  });

  it("rewrite：用新参数执行，通知里同时给原始参数与改写参数", async () => {
    const executed = vi.fn(async (args: Record<string, unknown>) => ({
      content: [text(`new:${String(args.value)}`)],
    }));
    const registry = makeRegistry("echo", executed);
    const started: ToolCallContent[] = [];
    const permissions: Array<{
      decision: ToolDecision;
      originalArgs: Record<string, unknown>;
    }> = [];

    const outcome = await runToolCall({
      toolCall: makeCall("echo", { value: "old" }),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      beforeToolCall: () => ({
        action: "rewrite",
        args: { value: "new" },
        reason: "参数净化",
      }),
      onPermission: (decision, original) =>
        permissions.push({ decision, originalArgs: original.arguments }),
      onStart: (call) => started.push(call),
    });

    expect(outcome.isError).toBe(false);
    expect(executed).toHaveBeenCalledWith({ value: "new" }, expect.anything());
    expect(started[0].arguments).toEqual({ value: "new" });
    expect(permissions).toEqual([
      {
        decision: {
          action: "rewrite",
          args: { value: "new" },
          reason: "参数净化",
        },
        originalArgs: { value: "old" },
      },
    ]);
  });

  it("allow 带 reason：照常执行，并通知调用方留一条审批放行事件", async () => {
    const permissions: ToolDecision[] = [];
    const registry = makeRegistry();

    const outcome = await runToolCall({
      toolCall: makeCall("echo"),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      beforeToolCall: () => ({
        action: "allow",
        reason: "越界调用已获人工批准：工作空间之外",
      }),
      onPermission: (decision) => permissions.push(decision),
    });

    expect(outcome.isError).toBe(false);
    expect(permissions).toEqual([
      {
        action: "allow",
        reason: "越界调用已获人工批准：工作空间之外",
      },
    ]);
  });

  it("block：返回带上原始原因的 isError，不发 onStart", async () => {
    const executed = vi.fn();
    const registry = makeRegistry("echo", executed);
    const started = vi.fn();
    const permissions: ToolDecision[] = [];

    const outcome = await runToolCall({
      toolCall: makeCall("echo"),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      beforeToolCall: () => ({ action: "block", reason: "政策不允许" }),
      onPermission: (decision) => permissions.push(decision),
      onStart: started,
    });

    expect(outcome.isError).toBe(true);
    expect(outcome.result.details).toEqual({
      blocked: true,
      reason: "政策不允许",
    });
    expect(outcomeText(outcome)).toBe("Tool call blocked: 政策不允许");
    expect(executed).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
    expect(permissions).toEqual([{ action: "block", reason: "政策不允许" }]);
  });

  it("已取消：进审批前就返回 isError，不审批也不执行", async () => {
    const executed = vi.fn();
    const registry = makeRegistry("echo", executed);
    const beforeToolCall = vi.fn();
    const controller = new AbortController();
    controller.abort();

    const outcome = await runToolCall({
      toolCall: makeCall("echo"),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      beforeToolCall,
      signal: controller.signal,
    });

    expect(outcome.isError).toBe(true);
    expect(outcomeText(outcome)).toContain("aborted");
    expect(executed).not.toHaveBeenCalled();
    expect(beforeToolCall).not.toHaveBeenCalled();
  });

  it("审批等待期间被取消：取消优先于审批结论", async () => {
    const executed = vi.fn();
    const registry = makeRegistry("echo", executed);
    const controller = new AbortController();
    const permissions = vi.fn();

    const outcome = await runToolCall({
      toolCall: makeCall("echo"),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      signal: controller.signal,
      beforeToolCall: async () => {
        controller.abort();
        return { action: "rewrite", args: { value: "late" } };
      },
      onPermission: permissions,
    });

    expect(outcome.isError).toBe(true);
    expect(outcomeText(outcome)).toContain("aborted");
    expect(executed).not.toHaveBeenCalled();
    expect(permissions).not.toHaveBeenCalled();
  });

  it("审批钩子抛错与工具抛错：都包成 isError，不往外抛", async () => {
    const registry = makeRegistry("echo", async () => {
      throw new Error("磁盘炸了");
    });

    const hookOutcome = await runToolCall({
      toolCall: makeCall("echo"),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      beforeToolCall: () => {
        throw new Error("审批器坏了");
      },
    });
    expect(hookOutcome.isError).toBe(true);
    expect(outcomeText(hookOutcome)).toBe("审批器坏了");

    const toolOutcome = await runToolCall({
      toolCall: makeCall("echo"),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
    });
    expect(toolOutcome.isError).toBe(true);
    expect(outcomeText(toolOutcome)).toBe("磁盘炸了");
  });
});

describe("runToolCall —— C39 参数没解析出来（截断的 toolCall）不执行", () => {
  const truncatedArgs = { _parseError: '{"command": "ls' };

  it("返回 isError，不审批、不执行、不发 onStart", async () => {
    const executed = vi.fn();
    const registry = makeRegistry("echo", executed);
    const beforeToolCall = vi.fn();
    const started = vi.fn();
    const permissions = vi.fn();

    const outcome = await runToolCall({
      toolCall: makeCall("echo", truncatedArgs),
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      beforeToolCall,
      onStart: started,
      onPermission: permissions,
    });

    expect(outcome.isError).toBe(true);
    expect(executed).not.toHaveBeenCalled();
    expect(beforeToolCall).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
    expect(permissions).not.toHaveBeenCalled();
  });

  it("文案说清三件事：参数不是合法 JSON / 这次没执行 / 让模型重试", async () => {
    const outcome = await runToolCall({
      toolCall: makeCall("echo", truncatedArgs),
      tools: [{ name: "echo" }],
      toolRegistry: makeRegistry(),
    });

    const message = outcomeText(outcome);
    expect(message).toContain("not valid JSON");
    expect(message).toContain("not executed");
    expect(message).toContain("retry");
  });

  it("原文太长时只附开头 200 字符，不把整段半截 JSON 塞回上下文", async () => {
    const raw = `{"command":"${"x".repeat(500)}`;
    const outcome = await runToolCall({
      toolCall: makeCall("echo", { _parseError: raw }),
      tools: [{ name: "echo" }],
      toolRegistry: makeRegistry(),
    });

    const message = outcomeText(outcome);
    expect(message).toContain(`Received: ${raw.slice(0, 200)}…`);
    expect(message).not.toContain("x".repeat(201));
  });
});
