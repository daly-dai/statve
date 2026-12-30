// ============================================================
// lib/tools/codemode/index.test.ts —— 模型看到的 codemode 工具
// ============================================================

import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCodemodeCatalog } from "../../codemode";
import { text } from "../../message";
import { createCodemodeTool, toScriptToolResult } from ".";
import { createToolOutputStore } from "../../tool-output/store";

const forecast = {
  name: "mcp__weather__forecast",
  description: "查询指定城市的天气情况",
  parameters: {
    type: "object",
    properties: { city: { type: "string" } },
    required: ["city"],
  },
};

const tool = () =>
  createCodemodeTool({
    getCatalog: () => buildCodemodeCatalog([forecast]),
  });

describe("createCodemodeTool —— 登记形状", () => {
  it("名字 / 参数 / 描述固定：不带 server 或工具清单（不抖前缀缓存）", () => {
    const registered = tool();
    expect(registered.name).toBe("codemode");
    expect(registered.parameters).toMatchObject({
      type: "object",
      required: ["code"],
    });
    expect(
      Object.keys(registered.parameters.properties as object).sort(),
    ).toEqual(["code", "timeoutMs"]);
    expect(registered.description).toContain("tools.<名字>(args)");
    expect(registered.description).toContain("isError");
    expect(registered.description).not.toContain("mcp__weather__forecast");
  });

  it("不是破坏性工具：顶层 codemode 不弹框；嵌套的破坏性调用各自走审批", () => {
    expect(tool().annotations?.destructiveHint).not.toBe(true);
  });
});

describe("createCodemodeTool —— 执行与结果映射", () => {
  it("没传 nestedToolCall 也能做发现；tools.* 拿不到执行入口时返回 isError 结果对象", async () => {
    const result = await tool().execute({
      code: [
        'const hits = await searchTools("天气");',
        'const failed = await tools.mcp__weather__forecast({ city: "北京" });',
        "return { hits: hits.map(h => h.name), isError: failed.isError };",
      ].join("\n"),
    });
    const body =
      result.content[0]?.type === "text" ? result.content[0].text : "";
    expect(body).toContain("mcp__weather__forecast");
    expect(body).toContain('"isError": true');
  });

  it("nestedToolCall 走同一个入口，并把 ToolResult 投影成固定对象", async () => {
    const seen: Array<{
      name: string;
      args: Record<string, unknown>;
      signal?: AbortSignal;
    }> = [];
    const controller = new AbortController();
    const result = await tool().execute(
      {
        code: [
          'const first = await tools.mcp__weather__forecast({ city: "北京" });',
          "return { text: first.text, details: first.details, isError: first.isError };",
        ].join("\n"),
      },
      {
        signal: controller.signal,
        nestedToolCall: async (input) => {
          seen.push(input);
          return {
            result: {
              content: [text("晴 26°C")],
              details: { city: "北京" },
            },
            isError: false,
          };
        },
      },
    );

    expect(seen).toEqual([
      {
        name: "mcp__weather__forecast",
        args: { city: "北京" },
        signal: expect.any(AbortSignal),
      },
    ]);
    const body =
      result.content[0]?.type === "text" ? result.content[0].text : "";
    expect(body).toContain("晴 26°C");
    expect(body).toContain("北京");
    expect(result.details).toEqual({
      codemode: { durationMs: expect.any(Number), toolCalls: 1 },
    });
  });

  it("嵌套工具 isError ⇒ 脚本收到 isError:true（不抛）；脚本检查后可以继续", async () => {
    const result = await tool().execute(
      {
        code: [
          'const bad = await tools.mcp__weather__forecast({ city: "北京" });',
          'text(bad.isError ? "我看到了失败" : "不该发生");',
          "return bad.isError;",
        ].join("\n"),
      },
      {
        nestedToolCall: async () => ({
          result: { content: [text("远端报错")] },
          isError: true,
        }),
      },
    );
    const body =
      result.content[0]?.type === "text" ? result.content[0].text : "";
    expect(body).toContain("我看到了失败");
    expect(body).toContain("true");
  });

  it("脚本抛错 / 参数不是字符串 ⇒ execute 抛 Error，由引擎包成 isError", async () => {
    await expect(
      tool().execute({ code: "throw new Error('boom')" }),
    ).rejects.toThrow(/boom/);
    await expect(tool().execute({ code: 123 })).rejects.toThrow(
      /code 必须是字符串/,
    );
  });

  it("toScriptToolResult：多个 text 块换行拼接、details 原样保留、没有就不加键", () => {
    expect(
      toScriptToolResult({
        result: {
          content: [text("第一行"), text("第二行")],
          details: { lines: 2 },
        },
        isError: false,
      }),
    ).toEqual({
      text: "第一行\n第二行",
      details: { lines: 2 },
      isError: false,
    });
    expect(
      toScriptToolResult({
        result: { content: [text("失败")] },
        isError: true,
      }),
    ).toEqual({ text: "失败", isError: true });
  });

  it("有输出仓库时：details 带输出件信息，模型正文仍 ≤20k", async () => {
    const sessionDir = mkdtempSync(join(tmpdir(), "codemode-tool-output-"));
    try {
      const store = createToolOutputStore({ sessionDir });
      const result = await tool().execute(
        { code: "return 'x'.repeat(30000);" },
        { toolOutput: store },
      );
      const body =
        result.content[0]?.type === "text" ? result.content[0].text : "";
      expect(body.length).toBeLessThanOrEqual(20_000);
      expect(body).toContain("read_tool_output");
      const details = result.details as {
        codemode: { durationMs: number; toolCalls: number };
        toolOutput?: { id: string; totalChars: number };
      };
      expect(details.codemode.toolCalls).toBe(0);
      expect(details.toolOutput?.totalChars).toBe(30_000);
      const page = await store.read({
        id: details.toolOutput!.id,
        offset: 1,
        limit: 100_000,
      });
      expect(page.text).toBe("x".repeat(30_000));
    } finally {
      rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
