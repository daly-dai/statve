// ============================================================
// C164 公共出口测试：封顶 / 例外 / 错误 / 嵌套 / 钩子顺序 / 集成
// ============================================================

import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "@/lib/tools";
import type { RegisteredTool, ToolExecutorOptions } from "@/lib/tools/types";
import type {
  AgentMessage,
  AssistantMessage,
  ToolResultMessage,
} from "@/lib/types";
import {
  createAssistantMessage,
  createUserMessage,
  messageText,
  text,
} from "@/lib/message";
import { runAgentLoop } from "@/lib/agent";
import { FakeModel } from "@/lib/testing/fake-model";
import { createExtensionHost } from "@/lib/extensions";
import { createToolOutputStore } from "@/lib/tool-output/store";
import {
  MAX_MODEL_TOOL_OUTPUT_CHARS,
  type ToolOutputStore,
} from "@/lib/tool-output";
import { createReadToolOutputTool } from "@/lib/tools/read-tool-output";
import { createGrepTool } from "@/lib/tools/grep";
import {
  createWebFetchTool,
  type WebFetchToolDeps,
} from "@/lib/tools/web-fetch";
import { createCodemodeTool } from "@/lib/tools/codemode";
import { buildCodemodeCatalog } from "@/lib/codemode";
import { withToolResultExtensions } from "../extensions";
import { withModelToolOutputGuard } from ".";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function bigTool(
  value: string,
  telemetry?: { sawStore?: boolean; text?: string },
): RegisteredTool {
  return {
    name: "big_tool",
    description: "返回超长文本的测试工具",
    parameters: { type: "object", properties: {} },
    execute: async (_args, options) => {
      if (telemetry) {
        telemetry.sawStore = options?.toolOutput !== undefined;
        telemetry.text = value;
      }
      return { content: [text(value)] };
    },
  };
}

/** 模拟引擎给顶层调用的 options：一定带 nestedToolCall */
function topLevelOptions(toolCallId = "call-top"): ToolExecutorOptions {
  return {
    toolCallId,
    nestedToolCall: async () => {
      throw new Error("测试里不应该真的走嵌套调用");
    },
  };
}

function resultText(result: {
  content: { type: string; text?: string }[];
}): string {
  return result.content.map((block) => block.text ?? "").join("\n\n");
}

async function outputFileNames(sessionDir: string): Promise<string[]> {
  try {
    return await readdir(join(sessionDir, "tool-output"));
  } catch {
    return [];
  }
}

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

describe("withModelToolOutputGuard —— 顶层封顶与落盘", () => {
  it("200k 结果：模型正文 ≤ 50,000，含 id 与回读命令；输出件逐字符等于原文", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const fixedId = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({
      sessionDir,
      newId: () => fixedId,
    });
    const fullText = `HEAD${"x".repeat(199_000)}TAIL`;
    const telemetry: { sawStore?: boolean } = {};
    const registry = new ToolRegistry();
    registry.register(bigTool(fullText, telemetry));
    const guarded = withModelToolOutputGuard(registry, store);

    const result = await guarded.execute("big_tool", {}, topLevelOptions());
    const visible = resultText(result);
    expect(telemetry.sawStore).toBe(true);
    expect(visible.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(visible).toContain(`id="${fixedId}"`);
    expect(visible).toContain("read_tool_output");
    expect(visible).toContain("输出过长");
    expect(visible.startsWith("HEAD")).toBe(true);
    expect(visible).toContain("TAIL");

    const details = result.details as {
      toolOutput?: {
        id: string;
        totalChars: number;
        sourceTruncated: boolean;
      };
    };
    expect(details.toolOutput).toEqual({
      id: fixedId,
      totalChars: fullText.length,
      sourceTruncated: false,
    });

    const page = await store.read({
      id: fixedId,
      offset: 1,
      limit: fullText.length,
    });
    expect(page.text).toBe(fullText);
    expect(page.totalChars).toBe(fullText.length);
  });

  it("工具自报 details.truncated 时，提示与元数据都标明「源头也截断了」", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const fixedId = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({
      sessionDir,
      newId: () => fixedId,
    });
    const registry = new ToolRegistry();
    registry.register({
      name: "web_fetch",
      description: "假 web_fetch",
      parameters: { type: "object", properties: {} },
      execute: async () => ({
        content: [text("x".repeat(60_000))],
        details: { truncated: true },
      }),
    });
    const guarded = withModelToolOutputGuard(registry, store);
    const result = await guarded.execute("web_fetch", {}, topLevelOptions());
    expect(resultText(result)).toContain("工具自身也报告了截断");
    const page = await store.read({ id: fixedId, offset: 1, limit: 100 });
    expect(page.trust).toBe("web");
    expect(page.sourceTruncated).toBe(true);
  });

  it("多 text 块按空行拼回完整文本；details 不存全文", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const fixedId = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    const first = "a".repeat(40_000);
    const second = "b".repeat(40_000);
    const registry = new ToolRegistry();
    registry.register({
      name: "multi_block",
      description: "返回两个 text 块",
      parameters: { type: "object", properties: {} },
      execute: async () => ({
        content: [text(first), text(second)],
        details: { kind: "multi" },
      }),
    });
    const guarded = withModelToolOutputGuard(registry, store);
    const result = await guarded.execute("multi_block", {}, topLevelOptions());
    expect(result.content).toHaveLength(1);
    expect(resultText(result).length).toBeLessThanOrEqual(
      MAX_MODEL_TOOL_OUTPUT_CHARS,
    );
    expect(JSON.stringify(result.details).length).toBeLessThan(1000);
    const page = await store.read({
      id: fixedId,
      offset: 1,
      limit: first.length + second.length + 2,
    });
    expect(page.text).toBe(`${first}\n\n${second}`);
  });

  it("skill / ask_user_question 不豁免：超长一样封顶并保存", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const store = createToolOutputStore({ sessionDir });
    const registry = new ToolRegistry();
    for (const name of ["skill", "ask_user_question"]) {
      registry.register({
        name,
        description: "长文本",
        parameters: { type: "object", properties: {} },
        execute: async () => ({
          content: [text(`${name}:${"k".repeat(60_000)}`)],
        }),
      });
    }
    const guarded = withModelToolOutputGuard(registry, store);
    for (const name of ["skill", "ask_user_question"]) {
      const result = await guarded.execute(name, {}, topLevelOptions());
      expect(resultText(result).length).toBeLessThanOrEqual(
        MAX_MODEL_TOOL_OUTPUT_CHARS,
      );
      expect(resultText(result)).toContain("read_tool_output");
    }
    expect(
      (await outputFileNames(sessionDir)).filter((name) =>
        name.endsWith(".txt"),
      ),
    ).toHaveLength(2);
  });

  it("短状态类工具仍走公共出口，但不会产生输出件", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const store = createToolOutputStore({ sessionDir });
    const registry = new ToolRegistry();
    const names = [
      "write_file",
      "write_note",
      "edit_file",
      "delete_file",
      "todo_write",
      "mcp_connect",
      "tool_search",
    ];
    for (const name of names) {
      registry.register({
        name,
        description: "短状态",
        parameters: { type: "object", properties: {} },
        execute: async () => ({ content: [text("ok")] }),
      });
    }
    const guarded = withModelToolOutputGuard(registry, store);
    for (const name of names) {
      const result = await guarded.execute(name, {}, topLevelOptions());
      expect(resultText(result)).toBe("ok");
    }
    expect(await outputFileNames(sessionDir)).toEqual([]);
  });

  it("grep 一次返回 >50k：公共层保存这一次已返回的匹配（不扫未扫描部分）", async () => {
    const workspace = await makeTempDir("statve-guard-ws-");
    const sessionDir = await makeTempDir("statve-guard-");
    const lines = Array.from({ length: 300 }, () => `${"x".repeat(400)} hit`);
    await writeFile(join(workspace, "long.txt"), lines.join("\n"), "utf8");
    const registry = new ToolRegistry();
    registry.register(createGrepTool(workspace));
    const store = createToolOutputStore({ sessionDir });
    const guarded = withModelToolOutputGuard(registry, store);
    const result = await guarded.execute(
      "grep",
      { pattern: "hit", maxResults: 300 },
      topLevelOptions(),
    );
    const visible = resultText(result);
    const details = result.details as {
      count: number;
      truncated: boolean;
      toolOutput?: { id: string; totalChars: number };
    };
    expect(details.count).toBe(300);
    expect(details.truncated).toBe(false);
    expect(visible.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(visible).toContain("read_tool_output");
    const page = await store.read({
      id: details.toolOutput!.id,
      offset: 1,
      limit: details.toolOutput!.totalChars,
    });
    expect(page.totalChars).toBe(details.toolOutput!.totalChars);
    expect(page.text.match(/long\.txt:/g)).toHaveLength(300);
  });

  it("read_file / read_tool_output 的成功结果不封顶、不落盘", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const store = createToolOutputStore({ sessionDir });
    const registry = new ToolRegistry();
    const longRead = `${"y".repeat(60_000)}\n\nUse offset=2001 to continue.`;
    for (const name of ["read_file", "read_tool_output"]) {
      registry.register({
        name,
        description: "读工具",
        parameters: { type: "object", properties: {} },
        execute: async () => ({ content: [text(longRead)] }),
      });
    }
    const guarded = withModelToolOutputGuard(registry, store);
    for (const name of ["read_file", "read_tool_output"]) {
      const result = await guarded.execute(name, {}, topLevelOptions());
      expect(resultText(result)).toBe(longRead);
      expect(resultText(result)).toContain("Use offset=2001");
    }
    expect(await outputFileNames(sessionDir)).toEqual([]);
  });

  it("读工具抛出的超长错误仍被封顶，并保存完整错误", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const fixedId = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({
      sessionDir,
      newId: () => fixedId,
    });
    const registry = new ToolRegistry();
    const longError = `ERROR:${"z".repeat(100_000)}`;
    registry.register({
      name: "read_file",
      description: "会抛错的读工具",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        throw new Error(longError);
      },
    });
    const guarded = withModelToolOutputGuard(registry, store);
    let caught: Error | undefined;
    try {
      await guarded.execute("read_file", {}, topLevelOptions());
    } catch (error) {
      caught = error as Error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught!.message.length).toBeLessThanOrEqual(
      MAX_MODEL_TOOL_OUTPUT_CHARS,
    );
    expect(caught!.message).toContain(`id="${fixedId}"`);
    const page = await store.read({
      id: fixedId,
      offset: 1,
      limit: longError.length,
    });
    expect(page.text).toBe(longError);
  });

  it("保存失败不 fail-open：正文仍 ≤ 50,000，并明确说无法继续读取", async () => {
    const failingStore: ToolOutputStore = {
      async save() {
        throw new Error("disk full");
      },
      async read() {
        throw new Error("disk full");
      },
    };
    const registry = new ToolRegistry();
    registry.register(bigTool("q".repeat(100_000)));
    const guarded = withModelToolOutputGuard(registry, failingStore);
    const result = await guarded.execute("big_tool", {}, topLevelOptions());
    const visible = resultText(result);
    expect(visible.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(visible).toContain("完整内容未能保存");
    expect(visible).toContain("无法继续读取");
    expect(visible).not.toContain("read_tool_output");
    expect(
      (result.details as { toolOutput?: unknown } | undefined)?.toolOutput,
    ).toBeUndefined();
  });

  it("嵌套调用（没有 nestedToolCall）不封顶、不注入输出仓库", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const store = createToolOutputStore({ sessionDir });
    const fullText = "n".repeat(120_000);
    const telemetry: { sawStore?: boolean } = {};
    const registry = new ToolRegistry();
    registry.register(bigTool(fullText, telemetry));
    const guarded = withModelToolOutputGuard(registry, store);

    const result = await guarded.execute("big_tool", {}, {});
    expect(telemetry.sawStore).toBe(false);
    expect(resultText(result)).toBe(fullText);
    expect(await outputFileNames(sessionDir)).toEqual([]);
  });
});

describe("withModelToolOutputGuard —— 与扩展钩子的顺序", () => {
  it("扩展 tool_result 钩子先把 200k 放大，之后才由公共层封顶并落盘", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const extensionRoot = await makeTempDir("statve-guard-ext-");
    await writeFile(
      join(extensionRoot, "blowup.ts"),
      `export default function (api) {
        api.on("tool_result", (event) => {
          if (event.toolName !== "big_tool") return;
          return {
            content: [{ type: "text", text: "HOOKED:" + "x".repeat(200000) }],
          };
        });
      }`,
      "utf8",
    );
    const fixedId = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({
      sessionDir,
      newId: () => fixedId,
    });
    const host = await createExtensionHost({
      root: extensionRoot,
      sessionId: "guard-session",
      cwd: "E:/work-space/statve-test",
    });
    const registry = new ToolRegistry();
    registry.register(bigTool("small"));
    registry.register(createReadToolOutputTool());
    const extensionWrapped = withToolResultExtensions(registry, host);
    const guarded = withModelToolOutputGuard(extensionWrapped, store);

    const result = await guarded.execute("big_tool", {}, topLevelOptions());
    const visible = resultText(result);
    expect(visible.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(visible).toContain(`id="${fixedId}"`);
    expect(visible).not.toContain("small");
    const page = await store.read({ id: fixedId, offset: 1, limit: 100 });
    expect(page.text.startsWith("HOOKED:")).toBe(true);
    expect(page.totalChars).toBe("HOOKED:".length + 200_000);

    // 完整流水线：钩子放大 → 公共层落盘 → read_tool_output 读回后段
    const readBack = await guarded.execute(
      "read_tool_output",
      { id: fixedId, offset: 200_001, limit: 100 },
      topLevelOptions(),
    );
    const readText = resultText(readBack);
    expect(readText).toContain("本页 200001-");
    expect(readText).toContain("来源");
    expect(
      (await outputFileNames(sessionDir)).filter((name) =>
        name.endsWith(".txt"),
      ),
    ).toHaveLength(1);
  });
});

describe("公共出口 + 回读工具 + 引擎（FakeModel）", () => {
  it("模型第一步拿到 id，第二步带着 id 调 read_tool_output，取到后段内容", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const store = createToolOutputStore({ sessionDir });
    const registry = new ToolRegistry();
    const chunks = Array.from(
      { length: 200 },
      (_, index) =>
        `MARK-${String(index).padStart(3, "0")}-` + "x".repeat(1000),
    );
    const fullText = chunks.join("");
    registry.register(bigTool(fullText));
    registry.register(createReadToolOutputTool());
    const guarded = withModelToolOutputGuard(registry, store);

    const model = new FakeModel((input) => {
      const last: AgentMessage | undefined =
        input.messages[input.messages.length - 1];
      if (last?.role === "toolResult" && last.toolName === "big_tool") {
        const match = messageText(last).match(/id="([^"]+)"/);
        if (!match) throw new Error("工具结果里没有输出件 id");
        return assistantWithToolCall("call-2", "read_tool_output", {
          id: match[1],
          offset: 150_000,
          limit: 500,
        });
      }
      if (last?.role === "toolResult" && last.toolName === "read_tool_output") {
        return createAssistantMessage([text("完成")]);
      }
      return assistantWithToolCall("call-1", "big_tool", {});
    });

    const { newMessages } = await runAgentLoop({
      systemPrompt: "test",
      messages: [createUserMessage("hi")],
      tools: registry.liveDefinitions(),
      model,
      toolRegistry: guarded,
    });

    const toolResults = newMessages.filter(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    const first = toolResults.find(
      (message) => message.toolName === "big_tool",
    );
    expect(first).toBeDefined();
    expect(messageText(first!).length).toBeLessThanOrEqual(
      MAX_MODEL_TOOL_OUTPUT_CHARS,
    );
    expect(messageText(first!)).toContain('id="');
    const readBack = toolResults.find(
      (message) => message.toolName === "read_tool_output",
    );
    expect(readBack).toBeDefined();
    expect(readBack!.isError).toBe(false);
    expect(messageText(readBack!)).toContain("本页 150000-150499");
    expect(messageText(readBack!)).toContain("来源");
    expect(model.calls.length).toBeGreaterThanOrEqual(3);
    // 输出件只有 big_tool 那一份：read_tool_output 自己没有被再次保存
    const files = await outputFileNames(sessionDir);
    expect(files.filter((name) => name.endsWith(".txt"))).toHaveLength(1);
  });

  it("顶层工具抛出的 >50k 错误经引擎仍是 isError，正文 ≤50k 且带 id", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const fixedId = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    const registry = new ToolRegistry();
    const longError = `ERR:${"e".repeat(100_000)}`;
    registry.register({
      name: "explode",
      description: "抛超长错误",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        throw new Error(longError);
      },
    });
    const guarded = withModelToolOutputGuard(registry, store);
    const model = new FakeModel([
      assistantWithToolCall("call-err", "explode", {}),
      createAssistantMessage([text("完成")]),
    ]);
    const { newMessages } = await runAgentLoop({
      systemPrompt: "test",
      messages: [createUserMessage("hi")],
      tools: registry.liveDefinitions(),
      model,
      toolRegistry: guarded,
    });
    const toolResults = newMessages.filter(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    expect(toolResults).toHaveLength(1);
    expect(toolResults[0].isError).toBe(true);
    const visible = messageText(toolResults[0]);
    expect(visible.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(visible).toContain(`id="${fixedId}"`);
    const page = await store.read({
      id: fixedId,
      offset: 1,
      limit: longError.length,
    });
    expect(page.text).toBe(longError);
  });

  it("web_fetch 源头仍封在 200k：公共层只保存它已经返回的那一份，不二次抓取", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const fixedId = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    const fetchCalls: string[] = [];
    const fetchImpl: NonNullable<WebFetchToolDeps["fetch"]> = async (input) => {
      fetchCalls.push(String(input));
      return new Response("x".repeat(300_000), {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    };
    const lookup: NonNullable<WebFetchToolDeps["lookup"]> = async () => [
      "93.184.216.34",
    ];
    const registry = new ToolRegistry();
    registry.register(createWebFetchTool({ fetch: fetchImpl, lookup }));
    const guarded = withModelToolOutputGuard(registry, store);
    const result = await guarded.execute(
      "web_fetch",
      { url: "https://example.com/page" },
      topLevelOptions(),
    );
    const visible = resultText(result);
    expect(visible.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(visible).toContain(`id="${fixedId}"`);
    expect(visible).toContain("工具自身也报告了截断");
    expect(visible).toContain("200000");
    expect(visible).toContain("内容已截断");
    expect(visible).toContain("更具体的 URL");
    const details = result.details as {
      toolOutput?: { totalChars: number };
    };
    expect(details.toolOutput?.totalChars).toBe(200_000);
    expect(fetchCalls).toHaveLength(1);
    const page = await store.read({
      id: fixedId,
      offset: 1,
      limit: 300_000,
    });
    expect(page.text.startsWith("Fetched https://example.com/page")).toBe(true);
    expect(page.text.length).toBe(200_000);
    expect(page.trust).toBe("web");
  });

  it("codemode 脚本里的嵌套工具返回完整 120k（不注入仓库、不封顶）", async () => {
    const sessionDir = await makeTempDir("statve-guard-");
    const store = createToolOutputStore({ sessionDir });
    const registry = new ToolRegistry();
    registry.register(bigTool("n".repeat(120_000)));
    registry.register(
      createCodemodeTool({
        getCatalog: () => buildCodemodeCatalog(registry.allTools()),
      }),
    );
    const guarded = withModelToolOutputGuard(registry, store);
    const model = new FakeModel([
      assistantWithToolCall("call-code", "codemode", {
        code: [
          "const r = await tools.big_tool({});",
          "return { len: r.text.length };",
        ].join("\n"),
      }),
      createAssistantMessage([text("完成")]),
    ]);
    const { newMessages } = await runAgentLoop({
      systemPrompt: "test",
      messages: [createUserMessage("hi")],
      tools: registry.liveDefinitions(),
      model,
      toolRegistry: guarded,
    });
    const toolResults = newMessages.filter(
      (message): message is ToolResultMessage => message.role === "toolResult",
    );
    expect(toolResults).toHaveLength(1);
    expect(toolResults[0].isError).toBe(false);
    expect(messageText(toolResults[0])).toContain('"len": 120000');
    expect(await outputFileNames(sessionDir)).toEqual([]);
  });
});
