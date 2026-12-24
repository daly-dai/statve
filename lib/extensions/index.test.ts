// ============================================================
// 示例扩展交付测试（C117 A16）
// ============================================================
// 把 examples/extensions/ 原样复制到临时用户级目录 → 走真实 loader + host。
// 每个示例对应一种 v1 能力；示例过期或某能力把示例弄坏，这里会红。
// ============================================================

import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAssistantMessage, text } from "../message";
import { createExtensionHost, type ExtensionHost } from ".";

const roots: string[] = [];
const AUDIT_ENV = "STATVE_EXTENSION_AUDIT_LOG";

async function loadExamples(): Promise<{ host: ExtensionHost; root: string }> {
  const root = await mkdtemp(join(tmpdir(), "statve-ext-examples-"));
  roots.push(root);
  await cp(join(process.cwd(), "examples", "extensions"), root, {
    recursive: true,
  });
  const host = await createExtensionHost({
    root,
    sessionId: "examples-session",
    cwd: "E:/work-space/statve-test",
  });
  return { host, root };
}

afterEach(async () => {
  delete process.env[AUDIT_ENV];
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("examples/extensions —— 7 个示例都加载并逐项可触发", () => {
  const context = {
    sessionId: "examples-session",
    cwd: "E:/work-space/statve-test",
  };

  it("全部加载成功；_template 不被加载；没有 failed 诊断", async () => {
    const { host } = await loadExamples();
    const snap = host.snapshot();
    expect(snap.extensions.map((item) => item.id)).toEqual([
      "audit-log",
      "hello-command",
      "hello",
      "house-rules",
      "protect-env",
      "redact-secrets",
      "rewrite-tool-args",
    ]);
    expect(snap.extensions.every((item) => item.status === "active")).toBe(
      true,
    );
    expect(snap.diagnostics).toEqual([]);
    expect(snap.extensions.map((item) => item.id)).not.toContain("_template");
  });

  it("hello：注册成功、文本结果、带自己的 guidelines", async () => {
    const { host } = await loadExamples();
    const entry = host
      .extensionTools()
      .find((item) => item.tool.name === "hello");
    expect(entry?.extensionId).toBe("hello");
    expect(entry?.tool.guidelines?.length).toBeGreaterThan(0);
    expect(await entry?.tool.execute({ who: "小明" }, context)).toBe(
      "你好，小明！",
    );
  });

  it("protect-env：读 / 写 .env 都被拦；普通文件放行", async () => {
    const { host } = await loadExamples();
    const blocked = await host.runToolCall({
      toolCallId: "env-read",
      toolName: "read_file",
      args: { path: "config/.env.local" },
    });
    expect(blocked).toEqual({
      action: "block",
      reason: "扩展「protect-env」：不允许读取或修改 .env 文件",
    });
    const writeBlocked = await host.runToolCall({
      toolCallId: "env-write",
      toolName: "write_file",
      args: { path: ".env" },
    });
    expect(writeBlocked.action).toBe("block");
    const normal = await host.runToolCall({
      toolCallId: "normal-read",
      toolName: "read_file",
      args: { path: "src/config.ts" },
    });
    expect(normal.action).toBe("continue");
  });

  it("rewrite-tool-args：read_file 的 limit 超限时被改成 400", async () => {
    const { host } = await loadExamples();
    const outcome = await host.runToolCall({
      toolCallId: "too-large-read",
      toolName: "read_file",
      args: { path: "notes.md", limit: 9999 },
    });
    expect(outcome).toEqual({
      action: "continue",
      rewritten: true,
      args: { path: "notes.md", limit: 400 },
      reason: "扩展「rewrite-tool-args」：单次 read_file 最多读取 400 行",
    });
    const within = await host.runToolCall({
      toolCallId: "small-read",
      toolName: "read_file",
      args: { path: "notes.md", limit: 100 },
    });
    expect(within.action).toBe("continue");
    if (within.action === "continue") expect(within.rewritten).toBe(false);
  });

  it("redact-secrets：sk-… 被替换成 sk-***，details 保留", async () => {
    const { host } = await loadExamples();
    const result = await host.runToolResult({
      toolCallId: "secret-result",
      toolName: "read_file",
      args: { path: "config.ts" },
      result: {
        content: [text("API_KEY=sk-secret-123 和 sk-another")],
        details: { path: "config.ts" },
      },
    });
    expect(result).toEqual({
      content: [text("API_KEY=sk-*** 和 sk-***")],
      details: { path: "config.ts" },
    });
  });

  it("hello-command：/hello 小明 走扩展 handler 返回文本，别名也在", async () => {
    const { host } = await loadExamples();
    const entry = host
      .extensionCommands()
      .find((item) => item.command.name === "hello");
    expect(entry?.command).toMatchObject({
      name: "hello",
      description: "向某人问好（不经过模型）",
      aliases: ["greet"],
      supportsInlineArgs: true,
      inputHint: "名字",
    });
    const signal = new AbortController().signal;
    expect(
      await entry?.command.handler({
        rawInput: "小明",
        signal,
        ...context,
      }),
    ).toEqual({ kind: "success", text: "你好，小明！" });
  });

  it("audit-log：tool_execution_end / turn_end 写成两行 JSONL", async () => {
    const { host, root } = await loadExamples();
    const auditFile = join(root, "audit.jsonl");
    process.env[AUDIT_ENV] = auditFile;
    host.notifyObservation({
      type: "tool_execution_end",
      toolCallId: "audit-call",
      toolName: "read_file",
      result: { content: [text("ok")] },
      isError: false,
    });
    host.notifyObservation({
      type: "turn_end",
      turn: 2,
      message: createAssistantMessage([text("done")]),
      toolResults: [],
    });
    const lines = (await readFile(auditFile, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      type: "tool_execution_end",
      sessionId: "examples-session",
      toolCallId: "audit-call",
      toolName: "read_file",
      isError: false,
    });
    expect(lines[1]).toMatchObject({
      type: "turn_end",
      sessionId: "examples-session",
      turn: 2,
    });
  });

  it("house-rules：before_agent_start 追加规则到系统提示词", async () => {
    const { host } = await loadExamples();
    const outcome = await host.runBeforeAgentStart({
      systemPrompt: "基础提示词",
      messages: [],
      userText: "hi",
    });
    expect(outcome.systemPrompt).toContain("house-rules 扩展");
    expect(outcome.contributions).toEqual([
      {
        extensionId: "house-rules",
        file: expect.stringContaining("house-rules.ts"),
        text: expect.stringContaining("修改前先读相关文件"),
      },
    ]);
    // 再问一次（模拟观察页重复 prepare）没有叠加：handler 自己看到已有块就跳过。
    const again = await host.runBeforeAgentStart({
      systemPrompt: outcome.systemPrompt,
      messages: [],
      userText: "hi again",
    });
    expect(again.contributions).toEqual([]);
  });

  it("示例目录可读写；_template 是合法 TS（作为复制模板不会编译失败）", async () => {
    const template = await readFile(
      join(process.cwd(), "examples", "extensions", "_template.ts"),
      "utf8",
    );
    expect(template).toContain("export default function");
    expect(template).toContain("_ 开头");
    // 只是确认文件存在可读；loader 的忽略行为已在上面的 id 断言里钉住。
    const copied = await mkdtemp(join(tmpdir(), "statve-ext-template-"));
    roots.push(copied);
    await writeFile(join(copied, "_template.ts"), template, "utf8");
    const host = await createExtensionHost({
      root: copied,
      sessionId: "template-only",
      cwd: "E:/w",
    });
    expect(host.snapshot().extensions).toEqual([]);
  });
});
