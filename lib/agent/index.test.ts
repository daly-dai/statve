// ============================================================
// agent.test.ts —— 引擎循环单测（B16：引擎核心零测试补齐）
// ============================================================
// 覆盖（对齐 pi 引擎测试思想，packages/agent/test/agent-loop.test.ts）：
//   - 纯文本回复 → 正常结束，事件序列精确断言（pi agent.test.ts:172 同款）
//   - 工具调用 → toolResult 进 context → 第二轮模型能看到（ReAct 记忆闭环）
//   - block → 不执行工具、伪造 isError 结果进 context（spy 布尔断言没执行）
//   - rewrite → 用新参数执行，tool_permission 事件带 originalArgs/args 成对
//   - 工具抛错 → isError toolResult 回给模型，循环不崩（agent.ts:119 catch 分支）
//   - 无轮次上限 → 连续 40 轮 toolCall 后仍继续，直到模型给出最终答案
//   - 模型返回 error → 受控收尾（不执行工具、agent_end 正常发出）
//   - 默认 allow 不发 tool_permission；不改动调用方 messages；onEvent 双通道
//
// 不测（我们没实现，pi 有）：
//   - terminate 机制 / 并行工具执行 / length 截断保护（PLAN 遗留待办）
//   - 模型层抛错兜底（我们的引擎信任模型层不抛，DeepSeekModel 已统一转受控消息）
// ============================================================

import { describe, expect, it } from "vitest";
import { runAgentLoop } from "./index";
import { ToolRegistry } from "../tools";
import {
  createAssistantMessage,
  createUserMessage,
  messageText,
  text,
} from "../message";
import { FakeModel } from "../testing/fake-model";
import type { TeachingModel } from "../model";
import type {
  AgentEvent,
  AgentMessage,
  AssistantMessage,
  ToolCallContent,
  ToolResultMessage,
  ToolResult,
} from "../types";
import type { RegisteredTool, ToolExecutor } from "../tools/types";
import { createToolSearchTool } from "../tools/tool-search";
import { createCodemodeTool } from "../tools/codemode";
import { buildCodemodeCatalog } from "../codemode";

/** 造一条带 toolCall 的 assistant 消息 */
function assistantWithToolCall(
  id: string,
  name: string,
  args: Record<string, unknown>,
): AssistantMessage {
  return createAssistantMessage(
    [{ type: "toolCall", id, name, arguments: args }],
    "toolUse",
  );
}

/** 往注册表里注册一个记录调用的假工具（spy 模式，对齐 pi） */
function registerSpyTool(
  registry: ToolRegistry,
  name: string,
  execute: ToolExecutor,
): void {
  registry.register({
    name,
    description: `test tool ${name}`,
    parameters: { type: "object", properties: {} },
    execute,
  });
}

/** 造一个返回固定文本结果的 echo 工具；executed 记录收到的参数 */
function makeEchoTool(executed: Record<string, unknown>[]): ToolExecutor {
  return async (args): Promise<ToolResult> => {
    executed.push(args);
    return { content: [text(`echoed: ${String(args.value ?? "")}`)] };
  };
}

/** 构造一次 runAgentLoop 的最小参数（其余选项各测试自定） */
function baseOptions(overrides: {
  model: TeachingModel;
  registry?: ToolRegistry;
  tools?: ToolCallContent[];
}): Parameters<typeof runAgentLoop>[0] {
  return {
    systemPrompt: "test system prompt",
    messages: [createUserMessage("hi")],
    tools: [],
    model: overrides.model,
    toolRegistry: overrides.registry ?? new ToolRegistry(),
  };
}

describe("runAgentLoop —— 正常路径", () => {
  it("纯文本回复 → 正常结束，事件序列精确（pi 同款 toEqual 断言）", async () => {
    const model = new FakeModel([createAssistantMessage([text("你好")])]);

    const { newMessages, events } = await runAgentLoop(baseOptions({ model }));

    expect(newMessages).toHaveLength(1);
    expect(newMessages[0].role).toBe("assistant");
    expect(messageText(newMessages[0] as AssistantMessage)).toBe("你好");

    // 事件序列：pi agent.test.ts:172 同款精确断言（不是散点 toContain）
    expect(events.map((e) => e.type)).toEqual([
      "agent_start",
      "turn_start",
      "message_start",
      "message_end",
      "turn_end",
      "agent_end",
    ]);
  });

  it("工具调用 → toolResult 进 context，第二轮模型能看到（ReAct 记忆闭环）", async () => {
    const executed: Record<string, unknown>[] = [];
    const model = new FakeModel([
      assistantWithToolCall("tool-1", "echo", { value: "hello" }),
      createAssistantMessage([text("完成")]),
    ]);
    const registry = new ToolRegistry();
    registerSpyTool(registry, "echo", makeEchoTool(executed));

    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
    });

    // 工具被执行了一次，收到模型传的参数
    expect(executed).toEqual([{ value: "hello" }]);

    // 新消息 = assistant(toolCall) + toolResult + assistant(最终回答)
    expect(newMessages).toHaveLength(3);
    const toolResult = newMessages.find(
      (m): m is ToolResultMessage => m.role === "toolResult",
    );
    expect(toolResult?.toolCallId).toBe("tool-1");
    expect(toolResult?.isError).toBe(false);
    expect(messageText(toolResult!)).toBe("echoed: hello");

    // 事件含工具执行起止
    const toolStart = events.find((e) => e.type === "tool_execution_start");
    const toolEnd = events.find((e) => e.type === "tool_execution_end");
    expect(
      toolStart?.type === "tool_execution_start" && toolStart.toolName,
    ).toBe("echo");
    expect(toolEnd?.type === "tool_execution_end" && toolEnd.isError).toBe(
      false,
    );

    // ReAct 记忆闭环：第二轮模型请求的 messages 里必须包含第一条 toolResult
    expect(model.calls).toHaveLength(2);
    const secondCallMessages = model.calls[1].messages;
    const seenResults = secondCallMessages.filter(
      (m) => m.role === "toolResult",
    );
    expect(seenResults).toHaveLength(1);
    expect((seenResults[0] as ToolResultMessage).toolCallId).toBe("tool-1");
  });

  it("onEvent 回调与 events 数组一致（双通道：拉取 + 推送）", async () => {
    const model = new FakeModel([createAssistantMessage([text("ok")])]);
    const seen: AgentEvent[] = [];

    const { events } = await runAgentLoop({
      ...baseOptions({ model }),
      onEvent: (event) => seen.push(event),
    });

    expect(seen).toEqual(events);
  });

  it("不改动调用方传入的 messages 数组（副作用隔离）", async () => {
    const model = new FakeModel([createAssistantMessage([text("ok")])]);
    const input: AgentMessage[] = [createUserMessage("hi")];
    const snapshot = [...input];

    await runAgentLoop({ ...baseOptions({ model }), messages: input });

    expect(input).toEqual(snapshot);
  });
});

describe("runAgentLoop —— 审批（beforeToolCall）", () => {
  it("block：不执行工具，伪造 isError 结果进 context，循环继续", async () => {
    let executed = false;
    const model = new FakeModel([
      assistantWithToolCall("tool-1", "echo", { value: "x" }),
      createAssistantMessage([text("收到，已拦截")]),
    ]);
    const registry = new ToolRegistry();
    registerSpyTool(registry, "echo", async () => {
      executed = true;
      return { content: [text("不应执行")] };
    });

    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
      beforeToolCall: async () => ({ action: "block", reason: "政策不允许" }),
    });

    // 工具绝不能被调用（pi agent-loop.test.ts:1306 同款 spy 断言）
    expect(executed).toBe(false);

    // 伪造的 isError 工具结果：内容 + details 标记
    const blockedResult = newMessages.find(
      (m): m is ToolResultMessage => m.role === "toolResult",
    );
    expect(blockedResult?.isError).toBe(true);
    expect(messageText(blockedResult!)).toContain(
      "Tool call blocked: 政策不允许",
    );
    expect(blockedResult?.details).toEqual({
      blocked: true,
      reason: "政策不允许",
    });

    // 审计事件：action=block 且带原始参数
    const permission = events.find((e) => e.type === "tool_permission");
    expect(permission?.type === "tool_permission" && permission.action).toBe(
      "block",
    );
    expect(
      permission?.type === "tool_permission" && permission.originalArgs,
    ).toEqual({ value: "x" });

    // 关键：模型第二轮必须看到这条 isError 结果（block 不是丢弃，是"告知"）
    expect(model.calls).toHaveLength(2);
    const secondCallResults = model.calls[1].messages.filter(
      (m) => m.role === "toolResult",
    );
    expect(secondCallResults).toHaveLength(1);
    expect((secondCallResults[0] as ToolResultMessage).isError).toBe(true);
  });

  it("rewrite：用新参数执行，事件带 originalArgs/args 成对", async () => {
    const executed: Record<string, unknown>[] = [];
    const model = new FakeModel([
      assistantWithToolCall("tool-1", "echo", { value: "old" }),
      createAssistantMessage([text("完成")]),
    ]);
    const registry = new ToolRegistry();
    registerSpyTool(registry, "echo", makeEchoTool(executed));

    const { events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
      beforeToolCall: async () => ({
        action: "rewrite",
        args: { value: "new" },
        reason: "参数净化",
      }),
    });

    // 工具收到的是改写后的参数
    expect(executed).toEqual([{ value: "new" }]);

    // 审计事件：originalArgs = 模型原始参数，args = 改写后参数
    const permission = events.find((e) => e.type === "tool_permission");
    expect(
      permission?.type === "tool_permission" && permission.originalArgs,
    ).toEqual({ value: "old" });
    expect(permission?.type === "tool_permission" && permission.args).toEqual({
      value: "new",
    });
    expect(permission?.type === "tool_permission" && permission.action).toBe(
      "rewrite",
    );
  });

  it("不传 beforeToolCall → 默认全部放行，不发 tool_permission 事件", async () => {
    const executed: Record<string, unknown>[] = [];
    const model = new FakeModel([
      assistantWithToolCall("tool-1", "echo", { value: "x" }),
      createAssistantMessage([text("完成")]),
    ]);
    const registry = new ToolRegistry();
    registerSpyTool(registry, "echo", makeEchoTool(executed));

    const { events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
      // 不传 beforeToolCall
    });

    expect(executed).toHaveLength(1);
    // allow 太普通不发，避免刷屏（agent.ts 注释：只有非放行才发审计事件）
    expect(events.some((e) => e.type === "tool_permission")).toBe(false);
  });
});

describe("runAgentLoop —— 容错与护栏", () => {
  it("工具抛错 → isError toolResult 回给模型，循环不崩", async () => {
    const model = new FakeModel([
      assistantWithToolCall("tool-1", "boom", {}),
      createAssistantMessage([text("我看到了错误")]),
    ]);
    const registry = new ToolRegistry();
    registerSpyTool(registry, "boom", async () => {
      throw new Error("磁盘炸了");
    });

    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
    });

    // 抛错被转成 isError 工具结果，而不是把异常抛给调用方
    const errResult = newMessages.find(
      (m): m is ToolResultMessage => m.role === "toolResult",
    );
    expect(errResult?.isError).toBe(true);
    expect(messageText(errResult!)).toContain("磁盘炸了");

    // 工具结束事件也标记 isError
    const toolEnd = events.find((e) => e.type === "tool_execution_end");
    expect(toolEnd?.type === "tool_execution_end" && toolEnd.isError).toBe(
      true,
    );

    // 循环继续：模型第二轮仍被调用，且能看到错误结果
    expect(model.calls).toHaveLength(2);
    expect(
      model.calls[1].messages.some(
        (m) => m.role === "toolResult" && (m as ToolResultMessage).isError,
      ),
    ).toBe(true);
  });

  it("没有轮次上限：连续 40 轮 toolCall 后仍继续，直到模型给出最终答案", async () => {
    const model = new FakeModel((input) => {
      const toolResultCount = input.messages.filter(
        (message) => message.role === "toolResult",
      ).length;
      if (toolResultCount >= 40) {
        return createAssistantMessage([text("最终答案")]);
      }
      return assistantWithToolCall(`tool-${toolResultCount + 1}`, "echo", {
        value: String(toolResultCount + 1),
      });
    });
    const registry = new ToolRegistry();
    registerSpyTool(registry, "echo", makeEchoTool([]));

    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
    });

    // 旧代码默认 36 轮就会被 guardrail 截断；现在跑满 41 轮（40 轮工具 + 1 轮最终答案）
    expect(model.calls).toHaveLength(41);
    expect(events.filter((e) => e.type === "turn_start")).toHaveLength(41);
    const last = newMessages[newMessages.length - 1] as AssistantMessage;
    expect(last.role).toBe("assistant");
    expect(messageText(last)).toBe("最终答案");
    expect(events[events.length - 1].type).toBe("agent_end");
  });

  it("停止：工具执行期间用户取消 → 模型返回 aborted，循环受控收尾", async () => {
    const controller = new AbortController();
    const registry = new ToolRegistry();
    registerSpyTool(registry, "echo", async (): Promise<ToolResult> => {
      // 模拟用户在工具执行期间点了「停止」
      controller.abort();
      return { content: [text("echoed")] };
    });
    const model = new FakeModel((input) => {
      // 真实适配器 DeepSeekModel 的行为：看到取消信号已中止 → stopReason="aborted"
      if (input.signal?.aborted) {
        return createAssistantMessage([text("（请求已中止）")], "aborted");
      }
      return assistantWithToolCall("tool-1", "echo", { value: "1" });
    });

    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
      signal: controller.signal,
    });

    // 第 1 轮调工具（工具里点了停止）→ 第 2 轮模型立即返回 aborted → 不再有第 3 轮
    expect(model.calls).toHaveLength(2);
    expect(events.filter((e) => e.type === "turn_start")).toHaveLength(2);
    const last = newMessages[newMessages.length - 1] as AssistantMessage;
    expect(last.stopReason).toBe("aborted");
    expect(events[events.length - 1].type).toBe("agent_end");
  });

  it("模型返回 stopReason=error → 受控收尾（不执行工具、agent_end 正常发出）", async () => {
    const model = new FakeModel([
      {
        role: "assistant",
        content: [text("[模型错误] 服务不可用")],
        stopReason: "error",
        usage: { input: 0, output: 0, totalTokens: 0 },
        timestamp: Date.now(),
        errorMessage: "http: 500",
      },
    ]);
    const registry = new ToolRegistry();
    let executed = false;
    registerSpyTool(registry, "echo", async () => {
      executed = true;
      return { content: [text("不该执行")] };
    });

    const { newMessages, events } = await runAgentLoop(
      baseOptions({ model, registry }),
    );

    // 错误消息原样交付，工具不被调用
    expect(newMessages).toHaveLength(1);
    expect(newMessages[0].role).toBe("assistant");
    expect(executed).toBe(false);

    // 受控收尾：agent_end 正常发出（不是 throw，前端不会白屏）
    expect(events[events.length - 1].type).toBe("agent_end");
  });

  it("onToolOutput 旁路：工具 onChunk 原样透传给使用端", async () => {
    const model = new FakeModel([
      assistantWithToolCall("tool-1", "stream", {}),
      createAssistantMessage([text("完成")]),
    ]);
    const registry = new ToolRegistry();
    registerSpyTool(registry, "stream", async (_args, options) => {
      options?.onChunk?.("第一块");
      options?.onChunk?.("第二块");
      return { content: [text("done")] };
    });

    const outputs: Array<[string, string]> = [];
    await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(),
      onToolOutput: (toolCallId, chunk) => outputs.push([toolCallId, chunk]),
    });

    expect(outputs).toEqual([
      ["tool-1", "第一块"],
      ["tool-1", "第二块"],
    ]);
  });
});

// ---------- C58 P3：思考的独立通道 ----------

describe("runAgentLoop —— 思考通道（C58 P3）", () => {
  it("模型调 onReasoningDelta → 发出 reasoning_update（带 contentIndex），不混进 message_update", async () => {
    const model: TeachingModel = {
      async complete(input) {
        input.onReasoningDelta?.("先想", 0);
        input.onReasoningDelta?.("再想", 0);
        input.onDelta?.("答");
        return createAssistantMessage([text("答")]);
      },
    };

    const { events } = await runAgentLoop(baseOptions({ model }));

    const reasoning = events.filter((e) => e.type === "reasoning_update");
    expect(reasoning).toHaveLength(2);
    expect(reasoning[0]).toMatchObject({ contentIndex: 0, delta: "先想" });
    expect(reasoning[1]).toMatchObject({ contentIndex: 0, delta: "再想" });

    // 正文仍然只走 message_update —— 两条通道不串
    const textUpdates = events.filter((e) => e.type === "message_update");
    expect(textUpdates).toHaveLength(1);
    expect(textUpdates[0]).toMatchObject({ delta: "答" });
  });

  it("thinking 与正文的事件顺序：reasoning_update 全在 message_update 之前", async () => {
    const model: TeachingModel = {
      async complete(input) {
        input.onReasoningDelta?.("想", 0);
        input.onDelta?.("答");
        return createAssistantMessage([text("答")]);
      },
    };

    const { events } = await runAgentLoop(baseOptions({ model }));
    const streamed = events
      .map((e) => e.type)
      .filter(
        (type) => type === "reasoning_update" || type === "message_update",
      );

    expect(streamed).toEqual(["reasoning_update", "message_update"]);
  });
});

// ---------- C86：运行期注册的工具，同一 run 的下一轮就看得见 ----------
//
// 这道缝以前**没有任何测试**守着（`doc/plan/c86-tool-search-activation.md` 2.3）：
// 单测只测 `toolsForRequest(messages)` 与 `tool_search` 的文本，两者都在**跨请求**那一侧；
// 真机坏的是"同一次 run 里搜到之后、下一轮"—— 2026-12-03 的会话里，搜到 6 把之后
// 逐把调用全是 `Tool not found`，模型只能退回抓网页。
//
// 判据只有一条：**模型在第 N+1 轮"收到了什么工具定义"**，而不是"函数算得对不对"。

describe("runAgentLoop —— 运行期注册（C86）", () => {
  const REMOTE = "mcp__fs__read_file";

  /** 一把"命中之后才存在"的远端工具（形状同 `lib/mcp/tools` 的 buildTool） */
  function createRemoteTool(
    executed: Record<string, unknown>[],
  ): RegisteredTool {
    return {
      name: REMOTE,
      description: "读一个远端文件",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
      execute: async (args) => {
        executed.push(args);
        return { content: [text("远端文件内容")] };
      },
    };
  }

  it("⭐ 命中的工具 → 下一轮模型看得见，也当场调得通", async () => {
    const executed: Record<string, unknown>[] = [];
    const remote = createRemoteTool(executed);

    const registry = new ToolRegistry();
    // 与生产接线同形：`lib/mcp/runtime` 的 activate → `_pipeline` 的 onActivate → register
    registry.register(
      createToolSearchTool({
        tools: [
          { name: remote.name, description: remote.description, server: "fs" },
        ],
        activate: (names) => {
          if (names.includes(remote.name)) registry.register(remote);
        },
      }),
    );

    // ⚠️ 必须**每轮当场**记下模型看到的名字：`input.tools` 是同一个活数组，
    //    跑完之后再读第 1 轮那份，会看到"后来长出来的"工具 —— 那样就断言不到当时的真相。
    const seen: string[][] = [];
    const model = new FakeModel((input) => {
      seen.push(input.tools.map((tool) => tool.name));
      if (seen.length === 1) {
        return assistantWithToolCall("call-1", "tool_search", {
          query: "read file",
        });
      }
      if (seen.length === 2) {
        return assistantWithToolCall("call-2", remote.name, { path: "/tmp/a" });
      }
      return createAssistantMessage([text("完成")]);
    });

    const { newMessages } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(), // ← 生产上 `_pipeline` 用的就是它
    });

    // 第 1 轮：模型手上只有 tool_search
    expect(seen[0]).toEqual(["tool_search"]);
    // 第 2 轮：命中的工具已经出现在给模型的列表里（A1 的全部收益就在这一行）
    expect(seen[1]).toContain(remote.name);

    // 而且真的调通了 —— 不是"看得见、执行不了"
    expect(executed).toEqual([{ path: "/tmp/a" }]);
    const toolResults = newMessages.filter((m) => m.role === "toolResult");
    expect(toolResults.map((m) => m.isError)).toEqual([false, false]);
  });

  it("反证①：只报「能调」却不注册（C86 之前的形状）⇒ 下一轮 `Tool not found`", async () => {
    const model = new FakeModel([
      assistantWithToolCall("call-1", "tool_search", { query: "read file" }),
      assistantWithToolCall("call-2", REMOTE, { path: "/tmp/a" }),
      createAssistantMessage([text("完成")]),
    ]);
    const registry = new ToolRegistry();
    // 不给 `activate`：结果文本照样写着"能调"，但工具根本没进注册表
    registry.register(
      createToolSearchTool({
        tools: [{ name: REMOTE, description: "读一个远端文件", server: "fs" }],
      }),
    );

    const { newMessages } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(),
    });

    const failed = newMessages.filter(
      (message) => message.role === "toolResult" && message.isError,
    );
    expect(failed).toHaveLength(1);
    expect(messageText(failed[0])).toContain("Tool not found");
  });

  it("反证②：交给引擎的是 `definitions()` 快照 ⇒ 下一轮模型看不见（机制的另一半）", async () => {
    const executed: Record<string, unknown>[] = [];
    const remote = createRemoteTool(executed);

    const registry = new ToolRegistry();
    registry.register(
      createToolSearchTool({
        tools: [
          { name: remote.name, description: remote.description, server: "fs" },
        ],
        activate: (names) => {
          if (names.includes(remote.name)) registry.register(remote);
        },
      }),
    );

    const seen: string[][] = [];
    const model = new FakeModel((input) => {
      seen.push(input.tools.map((tool) => tool.name));
      if (seen.length === 1) {
        return assistantWithToolCall("call-1", "tool_search", {
          query: "read file",
        });
      }
      return createAssistantMessage([text("完成")]);
    });

    await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.definitions(), // ← 快照（日志 / 只读接口用的那份）
    });

    // 快照原地不长 ⇒ 模型这一轮仍然只看到 tool_search
    expect(seen[1]).toEqual(["tool_search"]);

    // ⚠️ 注意：**执行其实仍是通的** —— 注册表里它是活的（`activate` 已经 register 过）。
    //    "看不见" ≠ "调不通"。这正是为什么只测执行拦不住这个 bug：
    //    真机坏掉的是"模型不知道自己有这工具"，于是它去抓网页。
  });
});

describe("runAgentLoop —— 公共调用流水线与隐藏工具硬闸门（C69）", () => {
  it("模型直接调隐藏工具：不审批、不执行，只回一条说明原因的 isError", async () => {
    let executed = 0;
    let approvalCalls = 0;
    const model = new FakeModel([
      assistantWithToolCall("call-hidden", "hidden_tool", { value: "x" }),
      createAssistantMessage([text("完成")]),
    ]);
    const registry = new ToolRegistry();
    registry.register(
      {
        name: "hidden_tool",
        description: "只给脚本用的工具",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          executed++;
          return { content: [text("不应执行")] };
        },
      },
      { visible: false },
    );

    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(),
      beforeToolCall: async () => {
        approvalCalls++;
        return { action: "allow" };
      },
    });

    expect(executed).toBe(0);
    expect(approvalCalls).toBe(0);
    const result = newMessages.find(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    expect(result?.isError).toBe(true);
    expect(messageText(result!)).toContain("不可直接调用");
    expect(messageText(result!)).toContain("codemode");
    expect(
      events.some(
        (event) =>
          event.type === "tool_execution_start" &&
          event.toolName === "hidden_tool",
      ),
    ).toBe(false);
    expect(
      events.some(
        (event) =>
          event.type === "tool_execution_end" &&
          event.toolName === "hidden_tool",
      ),
    ).toBe(false);
    // 错误结果仍回给模型，循环继续到第二轮
    expect(model.calls).toHaveLength(2);
  });

  it("模型调用不存在的工具：在审批前直接报 Tool not found", async () => {
    let approvalCalls = 0;
    const model = new FakeModel([
      assistantWithToolCall("call-missing", "no_such_tool", {}),
      createAssistantMessage([text("完成")]),
    ]);
    const registry = new ToolRegistry();

    const { newMessages } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(),
      beforeToolCall: async () => {
        approvalCalls++;
        return { action: "allow" };
      },
    });

    expect(approvalCalls).toBe(0);
    const result = newMessages.find(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    expect(result?.isError).toBe(true);
    expect(messageText(result!)).toBe("Tool not found: no_such_tool");
  });

  it("脚本经公共流水线调隐藏工具：真的执行、走同一审批、回脚本但不进消息", async () => {
    const executedArgs: Record<string, unknown>[] = [];
    const approvalCalls: Array<{ name: string; signal?: AbortSignal }> = [];
    const childAbort = new AbortController();
    const runAbort = new AbortController();
    const registry = new ToolRegistry();

    registry.register(
      {
        name: "hidden_echo",
        description: "只给脚本用的回显工具",
        parameters: { type: "object", properties: {} },
        execute: async (args) => {
          executedArgs.push(args);
          return { content: [text(`hidden:${String(args.value)}`)] };
        },
      },
      { visible: false },
    );
    registry.register({
      name: "orchestrator",
      description: "模拟 codemode 调两次嵌套工具",
      parameters: { type: "object", properties: {} },
      execute: async (_args, options) => {
        const nested = options?.nestedToolCall;
        if (!nested) throw new Error("没有拿到 nestedToolCall");
        const first = await nested({
          name: "hidden_echo",
          args: { value: "one" },
        });
        const second = await nested({
          name: "hidden_echo",
          args: { value: "two" },
          signal: childAbort.signal,
        });
        const resultText = (outcome: typeof first) =>
          outcome.result.content.map((block) => block.text).join("\n");
        return {
          content: [text(`${resultText(first)}|${resultText(second)}`)],
        };
      },
    });

    const model = new FakeModel([
      assistantWithToolCall("call-top", "orchestrator", {}),
      createAssistantMessage([text("完成")]),
    ]);
    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(),
      signal: runAbort.signal,
      beforeToolCall: async (call, signal) => {
        approvalCalls.push({
          name: call.name,
          ...(signal ? { signal } : {}),
        });
        return { action: "allow" };
      },
    });

    // 真实执行、隐藏工具也调得到
    expect(executedArgs).toEqual([{ value: "one" }, { value: "two" }]);
    // 同一审批入口：顶层一次 + 嵌套两次；嵌套的取消信号来自调用方
    expect(approvalCalls.map((item) => item.name)).toEqual([
      "orchestrator",
      "hidden_echo",
      "hidden_echo",
    ]);
    expect(approvalCalls[0].signal).toBe(runAbort.signal);
    expect(approvalCalls[1].signal).toBe(runAbort.signal);
    expect(approvalCalls[2].signal).toBe(childAbort.signal);

    // 模型上下文里只有顶层 orchestrator 的结果；嵌套结果回给了调用它的工具
    const toolResults = newMessages.filter(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    expect(toolResults).toHaveLength(1);
    expect(toolResults[0].toolName).toBe("orchestrator");
    expect(toolResults[0].isError).toBe(false);
    expect(messageText(toolResults[0])).toBe("hidden:one|hidden:two");

    // 嵌套事件的子 id / 父 id / 起止配对
    const nestedStarts = events.filter(
      (event): event is Extract<AgentEvent, { type: "tool_execution_start" }> =>
        event.type === "tool_execution_start" &&
        event.parentToolCallId === "call-top",
    );
    const nestedEnds = events.filter(
      (event): event is Extract<AgentEvent, { type: "tool_execution_end" }> =>
        event.type === "tool_execution_end" &&
        event.parentToolCallId === "call-top",
    );
    expect(nestedStarts.map((event) => event.toolCallId)).toEqual([
      "call-top#1",
      "call-top#2",
    ]);
    expect(nestedEnds.map((event) => event.toolCallId)).toEqual([
      "call-top#1",
      "call-top#2",
    ]);
    expect(nestedEnds.map((event) => event.isError)).toEqual([false, false]);
    expect(nestedStarts.map((event) => event.toolName)).toEqual([
      "hidden_echo",
      "hidden_echo",
    ]);

    const topStartIndex = events.findIndex(
      (event) =>
        event.type === "tool_execution_start" &&
        event.toolCallId === "call-top",
    );
    const topEndIndex = events.findIndex(
      (event) =>
        event.type === "tool_execution_end" && event.toolCallId === "call-top",
    );
    const firstNestedIndex = events.findIndex(
      (event) =>
        event.type === "tool_execution_start" &&
        event.toolCallId === "call-top#1",
    );
    expect(topStartIndex).toBeLessThan(firstNestedIndex);
    expect(firstNestedIndex).toBeLessThan(topEndIndex);
    expect(
      events.some(
        (event) =>
          event.type === "tool_execution_start" &&
          event.toolCallId === "call-top" &&
          event.parentToolCallId !== undefined,
      ),
    ).toBe(false);
  });

  it("嵌套调用被拦截：返回 isError 给脚本，事件带父 id，工具不执行", async () => {
    let executed = 0;
    const registry = new ToolRegistry();
    registry.register(
      {
        name: "danger",
        description: "会被拦的隐藏工具",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          executed++;
          return { content: [text("不应执行")] };
        },
      },
      { visible: false },
    );
    registry.register({
      name: "orchestrator",
      description: "调用 danger",
      parameters: { type: "object", properties: {} },
      execute: async (_args, options) => {
        const outcome = await options!.nestedToolCall!({
          name: "danger",
          args: { value: "x" },
        });
        return {
          content: [
            text(
              `${outcome.isError}:${outcome.result.content
                .map((block) => block.text)
                .join("")}`,
            ),
          ],
        };
      },
    });
    const model = new FakeModel([
      assistantWithToolCall("call-top", "orchestrator", {}),
      createAssistantMessage([text("完成")]),
    ]);

    const { events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(),
      beforeToolCall: async (call) =>
        call.name === "danger"
          ? { action: "block", reason: "脚本里也不能绕过审批" }
          : { action: "allow" },
    });

    expect(executed).toBe(0);
    const permission = events.find(
      (event) =>
        event.type === "tool_permission" && event.toolCallId === "call-top#1",
    );
    expect(permission).toMatchObject({
      action: "block",
      reason: "脚本里也不能绕过审批",
      parentToolCallId: "call-top",
    });
    const end = events.find(
      (event) =>
        event.type === "tool_execution_end" &&
        event.toolCallId === "call-top#1",
    );
    expect(end).toMatchObject({
      isError: true,
      parentToolCallId: "call-top",
    });
    expect(
      events.some(
        (event) =>
          event.type === "tool_execution_start" &&
          event.toolCallId === "call-top#1",
      ),
    ).toBe(true);
  });

  it("嵌套调用被改写参数：用新参数执行，权限事件带原始与改写后的 args", async () => {
    const executedArgs: Record<string, unknown>[] = [];
    const registry = new ToolRegistry();
    registry.register(
      {
        name: "hidden_echo",
        description: "只给脚本用的工具",
        parameters: { type: "object", properties: {} },
        execute: async (args) => {
          executedArgs.push(args);
          return { content: [text(String(args.value))] };
        },
      },
      { visible: false },
    );
    registry.register({
      name: "orchestrator",
      description: "调用 hidden_echo",
      parameters: { type: "object", properties: {} },
      execute: async (_args, options) => {
        const outcome = await options!.nestedToolCall!({
          name: "hidden_echo",
          args: { value: "unsafe" },
        });
        return {
          content: outcome.result.content,
        };
      },
    });
    const model = new FakeModel([
      assistantWithToolCall("call-top", "orchestrator", {}),
      createAssistantMessage([text("完成")]),
    ]);

    const { events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(),
      beforeToolCall: async (call) =>
        call.name === "hidden_echo"
          ? {
              action: "rewrite",
              args: { value: "safe" },
              reason: "参数净化",
            }
          : { action: "allow" },
    });

    expect(executedArgs).toEqual([{ value: "safe" }]);
    const permission = events.find(
      (event) =>
        event.type === "tool_permission" && event.toolCallId === "call-top#1",
    );
    expect(permission).toMatchObject({
      action: "rewrite",
      reason: "参数净化",
      originalArgs: { value: "unsafe" },
      args: { value: "safe" },
      parentToolCallId: "call-top",
    });
  });

  it("真实 codemode 脚本 → 引擎 → 隐藏工具：整条链路打通", async () => {
    const executedArgs: Record<string, unknown>[] = [];
    const registry = new ToolRegistry();
    registry.register(
      {
        name: "hidden_echo",
        description: "只给脚本用的回显工具",
        parameters: { type: "object", properties: {} },
        execute: async (args) => {
          executedArgs.push(args);
          return { content: [text(`mcp:${String(args.city)}`)] };
        },
      },
      { visible: false },
    );
    registry.register(
      createCodemodeTool({
        getCatalog: () => buildCodemodeCatalog(registry.allTools()),
      }),
    );

    const model = new FakeModel([
      assistantWithToolCall("call-script", "codemode", {
        code: [
          'const result = await tools.hidden_echo({ city: "上海" });',
          "text(result.text);",
        ].join("\n"),
      }),
      createAssistantMessage([text("完成")]),
    ]);
    const { newMessages, events } = await runAgentLoop({
      ...baseOptions({ model, registry }),
      tools: registry.liveDefinitions(),
    });

    expect(executedArgs).toEqual([{ city: "上海" }]);
    const toolResults = newMessages.filter(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    expect(toolResults).toHaveLength(1);
    expect(toolResults[0].toolName).toBe("codemode");
    expect(toolResults[0].isError).toBe(false);
    expect(messageText(toolResults[0])).toContain("mcp:上海");

    const nestedStart = events.find(
      (event) =>
        event.type === "tool_execution_start" &&
        event.parentToolCallId === "call-script",
    );
    const nestedEnd = events.find(
      (event) =>
        event.type === "tool_execution_end" &&
        event.parentToolCallId === "call-script",
    );
    expect(nestedStart).toMatchObject({
      toolCallId: "call-script#1",
      toolName: "hidden_echo",
      parentToolCallId: "call-script",
    });
    expect(nestedEnd).toMatchObject({
      toolCallId: "call-script#1",
      toolName: "hidden_echo",
      isError: false,
      parentToolCallId: "call-script",
    });
  });
});
