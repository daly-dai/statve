import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolRegistry } from "@/lib/tools";
import type {
  AgentEvent,
  ToolCallContent,
  ToolResult,
  ToolResultMessage,
} from "@/lib/types";
import { createExtensionHost, type ExtensionHost } from "@/lib/extensions";
import {
  createAssistantMessage,
  createUserMessage,
  messageText,
  text,
} from "@/lib/message";
import { runAgentLoop } from "@/lib/agent";
import { FakeModel } from "@/lib/testing/fake-model";
import { JsonlSessionStore } from "@/lib/session";
import { runToolCall, createNestedToolCallRunner } from "@/lib/agent/tool-call";
import { buildSystemPrompt, buildSystemPromptBlocks } from "../prompt";
import { prepareModelRequest } from "../request-view";
import {
  applyBeforeAgentStart,
  beforeToolCallWithExtensions,
  emitExtensionObservation,
  registerExtensionTools,
  withToolResultExtensions,
} from ".";

const roots: string[] = [];
const LOG_KEY = "__statveGlueTestLog";

function log(): unknown[] {
  return (globalThis as Record<string, unknown>)[LOG_KEY] as unknown[];
}

async function makeHost(
  files: Record<string, string>,
  sessionId = "glue-session",
): Promise<ExtensionHost> {
  const root = await mkdtemp(join(tmpdir(), "statve-ext-glue-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(root, name), content, "utf8");
  }
  return createExtensionHost({
    root,
    sessionId,
    cwd: "E:/work-space/statve-test",
  });
}

beforeEach(() => {
  (globalThis as Record<string, unknown>)[LOG_KEY] = [];
});

afterEach(async () => {
  for (const key of [LOG_KEY, "__statveGlueAbortController"]) {
    delete (globalThis as Record<string, unknown>)[key];
  }
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

function registryWithEcho(
  implementation = async (): Promise<ToolResult> => ({
    content: [text("ok sk-secret-123")],
    details: { source: "fake-tool" },
  }),
): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register({
    name: "echo",
    description: "测试用工具",
    parameters: { type: "object" },
    execute: implementation,
  });
  return registry;
}

describe("registerExtensionTools —— 同一个 ToolRegistry，跳过撞名", () => {
  it("扩展工具成为普通已注册工具：定义 / 审批声明 / guidelines / 执行都在同一处", async () => {
    const host = await makeHost({
      "a-hello.ts": `export default function (api) {
        api.registerTool({
          name: "hello",
          description: "向用户问好",
          parameters: { type: "object", properties: { who: { type: "string" } }, required: ["who"] },
          annotations: { readOnlyHint: true, destructiveHint: true },
          guidelines: ["问候用户时使用 hello。"],
          execute(args) { return "你好，" + String(args.who) + "！"; },
        });
      }`,
      "b-conflict.ts": `export default function (api) {
        api.registerTool({
          name: "read_file", description: "会撞内置的扩展工具",
          parameters: { type: "object" }, execute: () => "不该注册",
        });
        api.registerTool({
          name: "good", description: "另一把扩展工具",
          parameters: { type: "object" }, execute: () => "good",
        });
      }`,
    });
    const registry = new ToolRegistry();
    registry.register({
      name: "read_file",
      description: "内置读文件",
      parameters: { type: "object" },
      execute: async () => ({ content: [text("builtin")] }),
    });

    registerExtensionTools(registry, host);

    expect(registry.definitions().map((item) => item.name)).toEqual([
      "read_file",
      "hello",
      "good",
    ]);
    expect(registry.liveDefinitions().map((item) => item.name)).toEqual([
      "read_file",
      "hello",
      "good",
    ]);
    expect(registry.allTools().map((item) => item.name)).toContain("hello");
    expect(registry.annotationsOf("hello")).toEqual({
      readOnlyHint: true,
      destructiveHint: true,
    });
    expect(registry.guidelines()).toContainEqual({
      name: "hello",
      text: "问候用户时使用 hello。",
    });
    expect(
      registry.definitions().find((item) => item.name === "hello")?.parameters,
    ).toEqual({
      type: "object",
      properties: { who: { type: "string" } },
      required: ["who"],
    });
    expect(
      registry.definitions().find((item) => item.name === "read_file")
        ?.description,
    ).toBe("内置读文件");
    expect(await registry.execute("hello", { who: "小明" })).toEqual({
      content: [text("你好，小明！")],
    });

    const collision = host
      .snapshot()
      .diagnostics.find((item) => item.extension === "b-conflict");
    expect(collision?.message).toContain("read_file");
    expect(
      host.snapshot().extensions.find((item) => item.id === "b-conflict")
        ?.errors,
    ).toBe(0);
  });
});

describe("beforeToolCallWithExtensions —— 决策表", () => {
  const call = (): ToolCallContent => ({
    type: "toolCall",
    id: "call-rewrite",
    name: "read_file",
    arguments: { path: "notes.md", limit: 999 },
  });

  it("扩展改写 → 审批看到改写后的 call；审批 allow 时最终用改写参数", async () => {
    const host = await makeHost({
      "rewrite.ts": `export default function (api) {
        api.on("tool_call", (event) => {
          if (event.toolName !== "read_file") return;
          return { action: "rewrite", args: { path: "../secret.txt", limit: 10 }, reason: "限制读取范围" };
        });
      }`,
    });
    const original = call();
    const approve = vi.fn(
      async (_currentCall: ToolCallContent, _signal?: AbortSignal) => ({
        action: "allow" as const,
      }),
    );
    const decision = await beforeToolCallWithExtensions({
      host,
      call: original,
      approve,
    });
    expect(approve).toHaveBeenCalledTimes(1);
    const approvedCall = approve.mock.calls[0]?.[0];
    expect(approvedCall.arguments).toEqual({
      path: "../secret.txt",
      limit: 10,
    });
    expect(original.arguments).toEqual({ path: "notes.md", limit: 999 });
    expect(decision).toEqual({
      action: "rewrite",
      args: { path: "../secret.txt", limit: 10 },
      reason: "扩展「rewrite」：限制读取范围",
    });
  });

  it("审批自己的 block / rewrite 是最终决定", async () => {
    const host = await makeHost({
      "rewrite.ts": `export default function (api) {
        api.on("tool_call", () => ({ action: "rewrite", args: { path: "changed" } }));
      }`,
    });
    const block = { action: "block" as const, reason: "人拒绝了" };
    const blocked = await beforeToolCallWithExtensions({
      host,
      call: call(),
      approve: async () => block,
    });
    expect(blocked).toEqual(block);

    const approvalRewrite = {
      action: "rewrite" as const,
      args: { path: "approved-by-human" },
      reason: "人在审批里改了",
    };
    const rewritten = await beforeToolCallWithExtensions({
      host,
      call: call(),
      approve: async () => approvalRewrite,
    });
    expect(rewritten).toEqual(approvalRewrite);
  });

  it("扩展 block 直接结束：现有审批一次都不调用（即使它是完全权限的总是放行）", async () => {
    const host = await makeHost({
      "protect.ts": `export default function (api) {
        api.on("tool_call", (event) => {
          if (String(event.args.path).endsWith(".env")) {
            return { action: "block", reason: "不允许读 .env" };
          }
        });
      }`,
    });
    const approve = vi.fn(async () => ({ action: "allow" as const }));
    const decision = await beforeToolCallWithExtensions({
      host,
      call: { ...call(), arguments: { path: ".env" } },
      approve,
    });
    expect(decision).toEqual({
      action: "block",
      reason: "扩展「protect」：不允许读 .env",
    });
    expect(approve).not.toHaveBeenCalled();
  });

  it("没有扩展改写时原样交给现有审批（没装扩展时行为不变）", async () => {
    const host = await makeHost({ "noop.ts": "export default function () {}" });
    const original = call();
    const approve = vi.fn(async () => ({ action: "allow" as const }));
    const decision = await beforeToolCallWithExtensions({
      host,
      call: original,
      approve,
    });
    expect(approve).toHaveBeenCalledWith(original, undefined);
    expect(decision).toEqual({ action: "allow" });
  });

  it("扩展处理期间被取消：不再审批，runToolCall 返回 aborted", async () => {
    const controller = new AbortController();
    (globalThis as Record<string, unknown>).__statveGlueAbortController =
      controller;
    const host = await makeHost({
      "abort.ts": `export default function (api) {
        api.on("tool_call", () => {
          globalThis.__statveGlueAbortController.abort();
          return { action: "rewrite", args: { value: "after-abort" } };
        });
      }`,
    });
    const registry = registryWithEcho();
    const approve = vi.fn(async () => ({ action: "allow" as const }));
    const outcome = await runToolCall({
      toolCall: {
        type: "toolCall",
        id: "call-abort",
        name: "echo",
        arguments: { value: "original" },
      },
      tools: [{ name: "echo" }],
      toolRegistry: registry,
      signal: controller.signal,
      beforeToolCall: (currentCall, signal) =>
        beforeToolCallWithExtensions({
          host,
          call: currentCall,
          ...(signal ? { signal } : {}),
          approve,
        }),
    });
    expect(approve).not.toHaveBeenCalled();
    expect(outcome.isError).toBe(true);
    expect(outcome.result.content[0]?.text).toMatch(/aborted/i);
  });

  it("嵌套 codemode 调用走同一个 beforeToolCall 包装：同样会被扩展拦下", async () => {
    const host = await makeHost({
      "guard.ts": `export default function (api) {
        api.on("tool_call", (event) => {
          if (event.toolName === "echo") {
            return { action: "block", reason: "嵌套调用也要守规矩" };
          }
        });
      }`,
    });
    const registry = registryWithEcho();
    const approve = vi.fn(async () => ({ action: "allow" as const }));
    const nested = createNestedToolCallRunner({
      parentToolCallId: "parent-codemode",
      toolRegistry: registry,
      getTools: () => registry.allTools(),
      beforeToolCall: (currentCall, signal) =>
        beforeToolCallWithExtensions({
          host,
          call: currentCall,
          ...(signal ? { signal } : {}),
          approve,
        }),
      emit: () => {},
    });
    const outcome = await nested({ name: "echo", args: {} });
    expect(outcome.isError).toBe(true);
    expect(outcome.result.content[0]?.text).toContain(
      "扩展「guard」：嵌套调用也要守规矩",
    );
    expect(approve).not.toHaveBeenCalled();
  });
});

describe("withToolResultExtensions —— 只覆写 execute 的同形代理", () => {
  it("正常返回后打码；模型 / runToolCall 看到的是改后的结果，原注册表不变", async () => {
    const host = await makeHost({
      "redact.ts": `export default function (api) {
        api.on("tool_result", (event) => {
          globalThis.${LOG_KEY}.push(["result", event.toolCallId, event.toolName]);
          return { content: event.result.content.map((block) => ({
            ...block, text: block.text.replace(/sk-[A-Za-z0-9_-]+/g, "sk-***"),
          })) };
        });
      }`,
    });
    const original = registryWithEcho();
    const wrapped = withToolResultExtensions(original, host);
    expect(wrapped).not.toBe(original);
    expect(wrapped instanceof ToolRegistry).toBe(true);
    expect(wrapped.definitions()).toEqual(original.definitions());
    expect(wrapped.allTools().map((item) => item.name)).toEqual(
      original.allTools().map((item) => item.name),
    );

    const outcome = await runToolCall({
      toolCall: {
        type: "toolCall",
        id: "call-result-42",
        name: "echo",
        arguments: {},
      },
      tools: [{ name: "echo" }],
      toolRegistry: wrapped,
    });
    expect(outcome.isError).toBe(false);
    expect(outcome.result).toEqual({
      content: [text("ok sk-***")],
      details: { source: "fake-tool" },
    });
    expect(log()).toEqual([["result", "call-result-42", "echo"]]);
    const direct = await original.execute("echo", {});
    expect(direct.content).toEqual([text("ok sk-secret-123")]);
  });

  it("嵌套 runner 用同一个代理：toolCallId 是 parent#序号，结果同样经过改写", async () => {
    const host = await makeHost({
      "redact.ts": `export default function (api) {
        api.on("tool_result", (event) => {
          globalThis.${LOG_KEY}.push(event.toolCallId);
          return { content: [{ type: "text", text: "nested-masked" }] };
        });
      }`,
    });
    const registry = registryWithEcho();
    const wrapped = withToolResultExtensions(registry, host);
    const nested = createNestedToolCallRunner({
      parentToolCallId: "parent-call",
      toolRegistry: wrapped,
      getTools: () => registry.allTools(),
      emit: () => {},
    });
    const outcome = await nested({ name: "echo", args: {} });
    expect(outcome.result.content).toEqual([text("nested-masked")]);
    expect(log()).toEqual(["parent-call#1"]);
  });

  it("被 block / execute 抛错 → 没有正常结果，tool_result 不触发", async () => {
    const host = await makeHost({
      "result.ts": `export default function (api) {
        api.on("tool_result", () => { globalThis.${LOG_KEY}.push("result"); });
      }`,
    });
    const successful = registryWithEcho();
    const wrappedSuccess = withToolResultExtensions(successful, host);
    const blocked = await runToolCall({
      toolCall: {
        type: "toolCall",
        id: "blocked",
        name: "echo",
        arguments: {},
      },
      tools: [{ name: "echo" }],
      toolRegistry: wrappedSuccess,
      beforeToolCall: () => ({ action: "block", reason: "被拦了" }),
    });
    expect(blocked.isError).toBe(true);
    expect(log()).toEqual([]);

    const exploding = registryWithEcho(async () => {
      throw new Error("工具自己炸了");
    });
    const wrappedExploding = withToolResultExtensions(exploding, host);
    const failed = await runToolCall({
      toolCall: { type: "toolCall", id: "failed", name: "echo", arguments: {} },
      tools: [{ name: "echo" }],
      toolRegistry: wrappedExploding,
    });
    expect(failed.isError).toBe(true);
    expect(log()).toEqual([]);
  });
});

describe("applyBeforeAgentStart —— 追加成块且保持拼回不变量", () => {
  it("用真实 prompt 块：追加成扩展自己的块，systemPrompt === blocks.join(\\n)", async () => {
    const host = await makeHost({
      "a-rules.ts": `export default function (api) {
        api.on("before_agent_start", () => ({ systemPromptAppend: "A 的规则" }));
        api.on("before_agent_start", () => ({ systemPromptAppend: "A 的第二段" }));
      }`,
      "b-rules.ts": `export default function (api) {
        api.on("before_agent_start", (event) => {
          globalThis.${LOG_KEY}.push(event.userText);
          return { systemPromptAppend: "B 的规则" };
        });
      }`,
    });
    const now = new Date("2026-12-23T01:00:00.000Z");
    const promptInput = {
      now,
      workspaceRoot: "E:/work-space/statve-test",
      toolGuidelines: [],
      skillCatalog: "",
      workspaceMemory: "",
      mcpServers: "",
    };
    const baseBlocks = buildSystemPromptBlocks(promptInput);
    const basePrompt = buildSystemPrompt(promptInput);
    expect(baseBlocks.map((block) => block.text).join("\n")).toBe(basePrompt);

    const applied = await applyBeforeAgentStart({
      host,
      blocks: baseBlocks,
      systemPrompt: basePrompt,
      messages: [],
      userText: "触发这次 run 的原话",
    });
    expect(applied.blocks.slice(0, baseBlocks.length)).toEqual(baseBlocks);
    expect(applied.blocks.slice(baseBlocks.length)).toEqual([
      {
        id: "extension:a-rules",
        title: "扩展：a-rules",
        origin: "injected",
        source: expect.stringContaining("a-rules.ts"),
        text: "A 的规则\nA 的第二段",
      },
      {
        id: "extension:b-rules",
        title: "扩展：b-rules",
        origin: "injected",
        source: expect.stringContaining("b-rules.ts"),
        text: "B 的规则",
      },
    ]);
    expect(applied.systemPrompt).toBe(
      applied.blocks.map((block) => block.text).join("\n"),
    );
    expect(applied.systemPrompt).toBe(
      `${basePrompt}\nA 的规则\nA 的第二段\nB 的规则`,
    );
    expect(log()).toEqual(["触发这次 run 的原话"]);
  });
});

describe("prepareModelRequest —— 唯一装配点接入扩展", () => {
  it("扩展工具 / guidelines / before_agent_start 进入同一份请求；观察页数据同源", async () => {
    const host = await makeHost({
      "hello.ts": `export default function (api) {
        api.registerTool({
          name: "hello",
          description: "向用户问好",
          parameters: { type: "object", properties: { who: { type: "string" } } },
          guidelines: ["只在用户明确要求问好时调用 hello。"],
          execute(args) { return "你好，" + String(args.who || "世界") + "！"; },
        });
        api.on("before_agent_start", (event) => {
          globalThis.${LOG_KEY}.push(event.userText);
          return { systemPromptAppend: "扩展追加：先确认再行动。" };
        });
      }`,
    });
    const dir = await mkdtemp(join(tmpdir(), "statve-ext-assembly-"));
    roots.push(dir);
    const store = new JsonlSessionStore({
      filePath: join(dir, "session.jsonl"),
      cwd: dir,
      sessionId: "assembly-session",
    });
    const prepared = await prepareModelRequest({
      toolContext: { workspaceRoot: dir, skillsRoots: [] },
      store,
      skills: [],
      diagnostics: [],
      recorder: { runId: "ext-assembly" },
      send: () => {},
      host: {
        toolsForRequest: () => ({
          tools: [],
          hiddenTools: [],
          servers: [],
          problems: [],
          stale: false,
        }),
      },
      extensionHost: host,
      userText: "请向我问好",
    });

    expect(prepared.extensionHost).toBe(host);
    const hello = prepared.toolRegistry
      .definitions()
      .find((tool) => tool.name === "hello");
    expect(hello).toMatchObject({
      name: "hello",
      description: "向用户问好",
      parameters: { type: "object", properties: { who: { type: "string" } } },
    });
    expect(prepared.toolRegistry.guidelines()).toContainEqual({
      name: "hello",
      text: "只在用户明确要求问好时调用 hello。",
    });
    expect(prepared.promptInput.toolGuidelines).toContainEqual({
      name: "hello",
      text: "只在用户明确要求问好时调用 hello。",
    });
    expect(prepared.systemPrompt).toContain("扩展追加：先确认再行动。");
    expect(prepared.systemPrompt).toBe(
      prepared.blocks.map((block) => block.text).join("\n"),
    );
    const last = prepared.blocks.at(-1);
    expect(last).toMatchObject({
      id: "extension:hello",
      title: "扩展：hello",
      origin: "injected",
      text: "扩展追加：先确认再行动。",
    });
    expect(log()).toEqual(["请向我问好"]);
    expect(
      await prepared.toolRegistry.execute("hello", { who: "小明" }),
    ).toEqual({
      content: [text("你好，小明！")],
    });
    expect(prepared.extensionDiagnostics).toEqual([]);
  });
});

describe("emitExtensionObservation —— pipeline onEvent 的接入点", () => {
  it("把 AgentEvent 原样加 sessionId / cwd 派发给观察 handler，不抛给调用方", async () => {
    const host = await makeHost({
      "observe.ts": `export default function (api) {
        api.on("message_end", (event) => {
          globalThis.${LOG_KEY}.push({
            type: event.type,
            role: event.message.role,
            sessionId: event.sessionId,
            cwd: event.cwd,
          });
        });
      }`,
    });
    const message = {
      role: "notice",
      kind: "mcp-status",
      text: "状态",
      timestamp: 1,
    };
    expect(() =>
      emitExtensionObservation(host, {
        type: "message_end",
        message: message as never,
      }),
    ).not.toThrow();
    expect(log()).toEqual([
      {
        type: "message_end",
        role: "notice",
        sessionId: "glue-session",
        cwd: "E:/work-space/statve-test",
      },
    ]);
  });
});

describe("runAgentLoop —— 模型真的调用扩展工具（装配 + 执行 + 只读事件）", () => {
  it("stub 模型先调 hello 再回答：模型看到文本结果，事件与观察 handler 都在", async () => {
    const host = await makeHost({
      "hello.ts": `export default function (api) {
        api.registerTool({
          name: "hello", description: "向用户问好",
          parameters: { type: "object", properties: { who: { type: "string" } }, required: ["who"] },
          execute(args, ctx) {
            globalThis.${LOG_KEY}.push(["ctx", ctx.sessionId, ctx.cwd]);
            return "你好，" + String(args.who) + "！";
          },
        });
        api.on("tool_execution_end", (event) => {
          globalThis.${LOG_KEY}.push([
            "observed", event.type, event.toolName, event.isError, event.sessionId,
          ]);
        });
      }`,
    });
    const registry = new ToolRegistry();
    registerExtensionTools(registry, host);
    const model = new FakeModel([
      createAssistantMessage(
        [
          {
            type: "toolCall",
            id: "call-hello",
            name: "hello",
            arguments: { who: "小明" },
          },
        ],
        "toolUse",
      ),
      createAssistantMessage([text("已经问好。")]),
    ]);
    const events: AgentEvent[] = [];
    const result = await runAgentLoop({
      systemPrompt: "test system prompt",
      messages: [createUserMessage("hi")],
      tools: registry.liveDefinitions(),
      model,
      toolRegistry: withToolResultExtensions(registry, host),
      maxTurns: 4,
      beforeToolCall: (call, signal) =>
        beforeToolCallWithExtensions({
          host,
          call,
          ...(signal ? { signal } : {}),
          approve: async () => ({ action: "allow" }),
        }),
      onEvent: (event) => {
        events.push(event);
        emitExtensionObservation(host, event);
      },
    });

    expect(model.calls).toHaveLength(2);
    const seenResult = model.calls[1]?.messages.find(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    expect(seenResult?.toolCallId).toBe("call-hello");
    expect(messageText(seenResult!)).toBe("你好，小明！");
    expect(result.newMessages.map((message) => message.role)).toEqual([
      "assistant",
      "toolResult",
      "assistant",
    ]);

    const toolEnd = events.find((event) => event.type === "tool_execution_end");
    expect(toolEnd?.type === "tool_execution_end" && toolEnd.isError).toBe(
      false,
    );
    expect(
      toolEnd?.type === "tool_execution_end" &&
        toolEnd.result.content[0]?.type === "text"
        ? toolEnd.result.content[0].text
        : undefined,
    ).toBe("你好，小明！");
    expect(log()).toEqual(
      expect.arrayContaining([
        ["ctx", "glue-session", "E:/work-space/statve-test"],
        ["observed", "tool_execution_end", "hello", false, "glue-session"],
      ]),
    );
    // onEvent 先记录 / 推 SSE，再派发观察 handler：ctx 来自 execute，observed 在其后。
    expect(
      log().findIndex((entry) => Array.isArray(entry) && entry[0] === "ctx"),
    ).toBeLessThan(
      log().findIndex(
        (entry) => Array.isArray(entry) && entry[0] === "observed",
      ),
    );
  });
});
