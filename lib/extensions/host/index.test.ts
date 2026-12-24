import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExtensionHost, type ExtensionHost } from ".";

const roots: string[] = [];
const LOG_KEY = "__statveHostTestLog";

function log(): unknown[] {
  return (globalThis as Record<string, unknown>)[LOG_KEY] as unknown[];
}

async function createHost(
  files: Record<string, string>,
  sessionId = "session-host-test",
): Promise<ExtensionHost> {
  const root = await mkdtemp(join(tmpdir(), "statve-ext-host-"));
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
  delete (globalThis as Record<string, unknown>)[LOG_KEY];
  delete (globalThis as Record<string, unknown>).__statveSealedApi;
  delete (globalThis as Record<string, unknown>).__statveObsResolve;
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

const tool = (name: string, description = "测试工具") => `{
  name: "${name}", description: "${description}", parameters: { type: "object" },
  execute: () => "${name}"
}`;

describe("ExtensionHost —— 初始化与原子提交", () => {
  it("坏扩展只留下自己的失败记录；重名 / 工厂抛错 / 不支持事件 / 编译失败都互不影响", async () => {
    const host = await createHost({
      "a-first.ts": `export default function (api) {
        api.registerTool(${tool("dup", "A 的工具")});
        api.registerCommand({ name: "a-cmd", description: "A 命令", handler: () => ({ kind: "success" }) });
        api.on("tool_call", () => undefined);
      }`,
      "b-collision.ts": `export default function (api) {
        api.registerTool(${tool("dup", "B 的工具")});
        api.registerCommand({ name: "b-cmd", description: "B 命令", handler: () => ({ kind: "success" }) });
      }`,
      "broken.ts": "export default function (",
      "c-throw.ts": `export default function (api) {
        api.registerTool(${tool("gone")});
        api.registerCommand({ name: "c-cmd", description: "C 命令", handler: () => ({ kind: "success" }) });
        throw new Error("工厂炸了");
      }`,
      "d-event.ts": `export default function (api) { api.on("message_update", () => {}); }`,
      "e-fine.ts": `export default function (api) { api.registerTool(${tool("fine")}); }`,
    });
    const snap = host.snapshot();
    expect(snap.extensions.map((item) => [item.id, item.status])).toEqual([
      ["a-first", "active"],
      ["b-collision", "failed"],
      ["broken", "failed"],
      ["c-throw", "failed"],
      ["d-event", "failed"],
      ["e-fine", "active"],
    ]);
    const byId = Object.fromEntries(
      snap.extensions.map((item) => [item.id, item]),
    );
    expect(byId["b-collision"]?.error).toContain("已被扩展「a-first」注册");
    expect(byId["b-collision"]?.commands).toEqual([]);
    expect(byId["c-throw"]?.error).toContain("工厂炸了");
    expect(byId["c-throw"]?.tools).toEqual([]);
    expect(byId["broken"]?.error).toContain("加载失败");
    expect(byId["d-event"]?.status).toBe("failed");
    expect(byId["d-event"]?.error).toContain("不支持的事件名");
    expect(host.extensionTools().map((entry) => entry.tool.name)).toEqual([
      "dup",
      "fine",
    ]);
    expect(host.extensionCommands().map((entry) => entry.command.name)).toEqual(
      ["a-cmd"],
    );
    expect(snap.diagnostics.length).toBeGreaterThanOrEqual(4);
  });

  it("同一扩展内重复工具 / 非法命令名 / 重复命令别名 → 整扩展失败", async () => {
    const host = await createHost({
      "a-dup-tool.ts": `export default function (api) {
        api.registerTool(${tool("same")}); api.registerTool(${tool("same")});
      }`,
      "b-bad-command.ts": `export default function (api) {
        api.registerCommand({ name: "Bad Name", description: "非法", handler: () => ({ kind: "success" }) });
      }`,
      "c-dup-command.ts": `export default function (api) {
        api.registerCommand({ name: "hello", description: "一", handler: () => ({ kind: "success" }) });
        api.registerCommand({ name: "hi", aliases: ["hello"], description: "二", handler: () => ({ kind: "success" }) });
      }`,
    });
    expect(host.snapshot().extensions.map((item) => item.status)).toEqual([
      "failed",
      "failed",
      "failed",
    ]);
    expect(host.extensionTools()).toEqual([]);
    expect(host.extensionCommands()).toEqual([]);
  });

  it("工厂返回后 API 封口：再注册会抛错", async () => {
    const host = await createHost({
      "seal.ts": `export default function (api) {
        globalThis.__statveSealedApi = api;
      }`,
    });
    expect(host.snapshot().extensions[0]?.status).toBe("active");
    const api = (globalThis as Record<string, unknown>).__statveSealedApi as {
      registerTool: (value: unknown) => void;
      on: (event: string, handler: () => void) => void;
    };
    expect(() => api.registerTool({})).toThrow(/初始化已经结束/);
    expect(() => api.on("turn_start", () => {})).toThrow(/初始化已经结束/);
  });
});

describe("ExtensionHost —— tool_call 链", () => {
  it("看见上一手改写、按加载顺序链式执行；直接改 event.args 不生效", async () => {
    const host = await createHost({
      "a-chain.ts": `export default function (api) {
        api.on("tool_call", (event) => {
          globalThis.${LOG_KEY}.push(["a1", event.toolName, event.args.value, event.sessionId, event.cwd]);
          event.args.value = "mutated";
          return { action: "rewrite", args: { value: "one" }, reason: "先改成 one" };
        });
        api.on("tool_call", (event) => {
          globalThis.${LOG_KEY}.push(["a2", event.args.value]);
          return { action: "rewrite", args: { value: "two" } };
        });
      }`,
      "b-chain.ts": `export default function (api) {
        api.on("tool_call", (event) => {
          globalThis.${LOG_KEY}.push(["b", event.args.value]);
        });
      }`,
    });
    const outcome = await host.runToolCall({
      toolCallId: "call-1",
      toolName: "read_file",
      args: { value: "orig" },
    });
    expect(outcome).toMatchObject({
      action: "continue",
      args: { value: "two" },
      rewritten: true,
    });
    if (outcome.action === "continue") {
      expect(outcome.reason).toBe("扩展「a-chain」改写了工具参数");
    }
    expect(log()).toEqual([
      [
        "a1",
        "read_file",
        "orig",
        "session-host-test",
        "E:/work-space/statve-test",
      ],
      ["a2", "one"],
      ["b", "two"],
    ]);
    expect(host.snapshot().extensions.every((item) => item.errors === 0)).toBe(
      true,
    );
  });

  it("block 立刻停：后面的 handler 不再跑，理由带扩展名", async () => {
    const host = await createHost({
      "a-block.ts": `export default function (api) {
        api.on("tool_call", (event) => {
          globalThis.${LOG_KEY}.push("block");
          return { action: "block", reason: "不允许读 .env" };
        });
        api.on("tool_call", () => { globalThis.${LOG_KEY}.push("block-after"); });
      }`,
      "b-normal.ts": `export default function (api) {
        api.on("tool_call", () => { globalThis.${LOG_KEY}.push("normal"); });
      }`,
    });
    const outcome = await host.runToolCall({
      toolCallId: "call-2",
      toolName: "read_file",
      args: { path: ".env" },
    });
    expect(outcome).toEqual({
      action: "block",
      reason: "扩展「a-block」：不允许读 .env",
    });
    expect(log()).toEqual(["block"]);
  });

  it("handler 抛错 / 返回怪值 → fail closed；后面的扩展不跑，错误计数加一", async () => {
    const host = await createHost({
      "a-throw.ts": `export default function (api) {
        api.on("tool_call", async () => { throw new Error("boom"); });
      }`,
      "b-invalid.ts": `export default function (api) {
        api.on("tool_call", () => ({ action: "explode" }));
      }`,
      "c-later.ts": `export default function (api) {
        api.on("tool_call", () => { globalThis.${LOG_KEY}.push("later"); });
      }`,
    });
    const thrown = await host.runToolCall({
      toolCallId: "call-3",
      toolName: "bash",
      args: {},
    });
    expect(thrown.action).toBe("block");
    if (thrown.action === "block") {
      expect(thrown.reason).toContain("扩展「a-throw」");
      expect(thrown.reason).toContain("boom");
    }
    expect(log()).toEqual([]);

    const onlyInvalid = await createHost({
      "a-invalid.ts": `export default function (api) {
        api.on("tool_call", () => ({ action: "explode" }));
      }`,
      "b-later.ts": `export default function (api) {
        api.on("tool_call", () => { globalThis.${LOG_KEY}.push("later"); });
      }`,
    });
    const invalid = await onlyInvalid.runToolCall({
      toolCallId: "call-4",
      toolName: "bash",
      args: {},
    });
    expect(invalid.action).toBe("block");
    if (invalid.action === "block") {
      expect(invalid.reason).toContain("扩展「a-invalid」");
      expect(invalid.reason).toContain("不支持");
    }
    expect(log()).toEqual([]);
    const status = onlyInvalid
      .snapshot()
      .extensions.find((item) => item.id === "a-invalid");
    expect(status).toMatchObject({ status: "active", errors: 1 });
    expect(status?.lastError).toContain("tool_call");
    expect(
      onlyInvalid.snapshot().extensions.find((item) => item.id === "b-later")
        ?.errors,
    ).toBe(0);
  });
});

describe("ExtensionHost —— tool_result 链", () => {
  it("正常返回后链式改写内容；后一个看见前一个结果；details 不受影响", async () => {
    const host = await createHost({
      "a-redact.ts": `export default function (api) {
        api.on("tool_result", (event) => {
          globalThis.${LOG_KEY}.push(["a", event.result.content[0].text]);
          return { content: event.result.content.map((block) => ({
            ...block, text: block.text.replace(/sk-[A-Za-z0-9_-]+/g, "sk-***"),
          })) };
        });
      }`,
      "b-see.ts": `export default function (api) {
        api.on("tool_result", (event) => {
          globalThis.${LOG_KEY}.push(["b", event.result.content[0].text, event.result.details]);
          return { details: { ...event.result.details, checked: true } };
        });
      }`,
    });
    const result = await host.runToolResult({
      toolCallId: "call-result-1",
      toolName: "read_file",
      args: { path: "config.ts" },
      result: {
        content: [{ type: "text", text: "key=sk-secret-123" }],
        details: { source: "file" },
      },
    });
    expect(result).toEqual({
      content: [{ type: "text", text: "key=sk-***" }],
      details: { source: "file", checked: true },
    });
    expect(log()).toEqual([
      ["a", "key=sk-secret-123"],
      ["b", "key=sk-***", { source: "file" }],
    ]);
  });

  it("抛错 / 怪形状 fail-open：保留上一手并继续，错误记到各自扩展", async () => {
    const host = await createHost({
      "a-throw.ts": `export default function (api) {
        api.on("tool_result", () => { throw new Error("坏后处理"); });
      }`,
      "b-redact.ts": `export default function (api) {
        api.on("tool_result", (event) => {
          globalThis.${LOG_KEY}.push(event.result.content[0].text);
          return { content: [{ type: "text", text: "ok sk-***" }] };
        });
      }`,
      "c-invalid.ts": `export default function (api) {
        api.on("tool_result", (event) => {
          globalThis.${LOG_KEY}.push(["after", event.result.content[0].text]);
          return { isError: false };
        });
      }`,
      "d-last.ts": `export default function (api) {
        api.on("tool_result", (event) => {
          globalThis.${LOG_KEY}.push(["last", event.result.content[0].text]);
        });
      }`,
    });
    const result = await host.runToolResult({
      toolCallId: "call-result-2",
      toolName: "read_file",
      args: {},
      result: {
        content: [{ type: "text", text: "ok sk-secret" }],
        details: { source: "file" },
      },
    });
    expect(result).toEqual({
      content: [{ type: "text", text: "ok sk-***" }],
      details: { source: "file" },
    });
    expect(log()).toEqual([
      "ok sk-secret",
      ["after", "ok sk-***"],
      ["last", "ok sk-***"],
    ]);
    const statuses = Object.fromEntries(
      host.snapshot().extensions.map((item) => [item.id, item]),
    );
    expect(statuses["a-throw"]?.errors).toBe(1);
    expect(statuses["b-redact"]?.errors).toBe(0);
    expect(statuses["c-invalid"]?.errors).toBe(1);
    expect(statuses["d-last"]?.errors).toBe(0);
  });
});

describe("ExtensionHost —— before_agent_start", () => {
  it("链式追加、同一扩展合并到一块；抛错 / 怪值被忽略，后面的扩展照常", async () => {
    const host = await createHost({
      "a-rules.ts": `export default function (api) {
        api.on("before_agent_start", (event) => {
          globalThis.${LOG_KEY}.push(["a1", event.systemPrompt]);
          return { systemPromptAppend: "A1" };
        });
        api.on("before_agent_start", (event) => {
          globalThis.${LOG_KEY}.push(["a2", event.systemPrompt]);
          return { systemPromptAppend: "A2" };
        });
      }`,
      "b-rules.ts": `export default function (api) {
        api.on("before_agent_start", (event) => {
          globalThis.${LOG_KEY}.push(["b", event.systemPrompt]);
          return { systemPromptAppend: "B" };
        });
      }`,
      "c-throw.ts": `export default function (api) {
        api.on("before_agent_start", async () => { throw new Error("规则坏了"); });
      }`,
      "d-invalid.ts": `export default function (api) {
        api.on("before_agent_start", () => ({ systemPromptAppend: 7 }));
      }`,
      "e-ok.ts": `export default function (api) {
        api.on("before_agent_start", () => ({ systemPromptAppend: "E" }));
      }`,
    });
    const outcome = await host.runBeforeAgentStart({
      systemPrompt: "base",
      messages: [],
      userText: "hi",
    });
    expect(outcome).toEqual({
      systemPrompt: "base\nA1\nA2\nB\nE",
      contributions: [
        {
          extensionId: "a-rules",
          file: expect.stringContaining("a-rules.ts"),
          text: "A1\nA2",
        },
        {
          extensionId: "b-rules",
          file: expect.stringContaining("b-rules.ts"),
          text: "B",
        },
        {
          extensionId: "e-ok",
          file: expect.stringContaining("e-ok.ts"),
          text: "E",
        },
      ],
    });
    expect(log()).toEqual([
      ["a1", "base"],
      ["a2", "base\nA1"],
      ["b", "base\nA1\nA2"],
    ]);
    const statuses = Object.fromEntries(
      host.snapshot().extensions.map((item) => [item.id, item]),
    );
    expect(statuses["c-throw"]?.errors).toBe(1);
    expect(statuses["d-invalid"]?.errors).toBe(1);
    expect(statuses["e-ok"]?.errors).toBe(0);
  });
});

describe("ExtensionHost —— 只读观察事件", () => {
  it("按顺序同步派发并带 sessionId / cwd；同步抛错、异步 reject 都不影响后面的 handler", async () => {
    const host = await createHost({
      "a-throws.ts": `export default function (api) {
        api.on("turn_start", (event) => {
          globalThis.${LOG_KEY}.push(["a", event.type, event.turn, event.sessionId, event.cwd]);
          throw new Error("sync boom");
        });
        api.on("agent_start", () => { globalThis.${LOG_KEY}.push("a-agent-start"); });
      }`,
      "b-slow.ts": `export default function (api) {
        api.on("turn_start", () => new Promise((resolve) => {
          globalThis.__statveObsResolve = resolve;
        }));
      }`,
      "c-after.ts": `export default function (api) {
        api.on("turn_start", () => { globalThis.${LOG_KEY}.push("c"); });
      }`,
      "d-reject.ts": `export default function (api) {
        api.on("turn_start", () => Promise.reject(new Error("async boom")));
      }`,
    });
    expect(() =>
      host.notifyObservation({ type: "turn_start", turn: 2 }),
    ).not.toThrow();
    expect(log()).toEqual([
      ["a", "turn_start", 2, "session-host-test", "E:/work-space/statve-test"],
      "c",
    ]);
    host.notifyObservation({ type: "agent_start" });
    expect(log()).toContain("a-agent-start");
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    const statuses = Object.fromEntries(
      host.snapshot().extensions.map((item) => [item.id, item]),
    );
    expect(statuses["a-throws"]?.errors).toBe(1);
    expect(statuses["b-slow"]?.errors).toBe(0);
    expect(statuses["c-after"]?.errors).toBe(0);
    expect(statuses["d-reject"]?.errors).toBe(1);
    const resolve = (globalThis as Record<string, unknown>)
      .__statveObsResolve as (() => void) | undefined;
    resolve?.();
  });
});
