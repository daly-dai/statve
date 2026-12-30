// ============================================================
// lib/codemode/index.test.ts —— 目录 / 发现 / 薄执行器
// ============================================================
// 这里既测纯函数的目录（searchTools / api），也测真的起 worker + QuickJS 的执行
// （return / text / tools / 超时 / 取消 / 截断）。worker 走的是生产同一条
// worker-source 与 QuickJS 包，不 mock 沙箱。
// ============================================================

import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CODEMODE_MAX_OUTPUT_CHARS,
  CODEMODE_MAX_TOOL_CALLS,
  answerCodemodeApi,
  buildCodemodeCatalog,
  codemodeIdentifier,
  normalizeCodemodeTimeout,
  normalizeToolResult,
  runCodemodeScript,
  searchCodemodeTools,
  serverOfToolName,
  type CodemodeCatalogTool,
  type CodemodeToolResult,
} from ".";
import { createToolOutputStore } from "../tool-output/store";

const forecast: CodemodeCatalogTool = {
  name: "mcp__weather__forecast",
  description: "查询指定城市的天气情况",
  parameters: {
    type: "object",
    properties: {
      city: { type: "string" },
      days: { type: "number" },
    },
    required: ["city"],
  },
};

const weatherAlerts: CodemodeCatalogTool = {
  name: "mcp__weather__alerts",
  description: "查询指定城市的天气预警",
  parameters: { type: "object", properties: { city: { type: "string" } } },
};

const readFile: CodemodeCatalogTool = {
  name: "mcp__fs__read_file",
  description: "Read the complete contents of a file.",
  parameters: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
  },
};

const builtinRead: CodemodeCatalogTool = {
  name: "read_file",
  description: "读取文件",
  parameters: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
  },
};

const failingTool: CodemodeCatalogTool = {
  name: "mcp__fake__fail",
  description: "Always fails in tests",
  parameters: { type: "object", properties: {} },
};

function catalog() {
  return buildCodemodeCatalog([
    forecast,
    weatherAlerts,
    readFile,
    builtinRead,
    failingTool,
    {
      name: "codemode",
      description: "自己不能出现在脚本目录里",
      parameters: { type: "object", properties: {} },
    },
  ]);
}

describe("工具目录（纯函数）", () => {
  it("排除 codemode 自己，并给 MCP 工具附上 server；内置工具没有 server", () => {
    const built = catalog();
    expect(built.entries.map((entry) => entry.name)).toEqual([
      "mcp__fake__fail",
      "mcp__fs__read_file",
      "mcp__weather__alerts",
      "mcp__weather__forecast",
      "read_file",
    ]);
    expect(built.byName.get("mcp__weather__forecast")?.server).toBe("weather");
    expect(built.byName.get("read_file")?.server).toBeUndefined();
    expect(built.byName.has("codemode")).toBe(false);
    expect(serverOfToolName("mcp__a__b")).toBe("a");
    expect(serverOfToolName("read_file")).toBeUndefined();
  });

  it("中文描述用中文关键词可以搜到（与 tool_search 共用 Intl.Segmenter）", () => {
    const built = catalog();
    expect(searchCodemodeTools(built, "天气").map((hit) => hit.name)).toEqual([
      "mcp__weather__alerts",
      "mcp__weather__forecast",
    ]);
    expect(
      searchCodemodeTools(built, "读取文件").map((hit) => hit.name),
    ).toEqual(["read_file"]);
  });

  it("给 server 时按 server 列举全部工具（query 被忽略）", () => {
    const built = catalog();
    expect(
      searchCodemodeTools(built, "完全无关的查询", { server: "weather" }).map(
        (hit) => hit.name,
      ),
    ).toEqual(["mcp__weather__alerts", "mcp__weather__forecast"]);
    expect(searchCodemodeTools(built, "", { server: "fs" })).toEqual([
      {
        name: "mcp__fs__read_file",
        description: "Read the complete contents of a file.",
        server: "fs",
      },
    ]);
  });

  it("searchTools 参数不对 ⇒ 抛清楚错误（而不是悄悄返回空）", () => {
    const built = catalog();
    expect(() => searchCodemodeTools(built, 123)).toThrow(
      /第一个参数必须是字符串/,
    );
    expect(() => searchCodemodeTools(built, "x", { limit: 0 })).toThrow(
      /limit/,
    );
    expect(() => searchCodemodeTools(built, "x", { server: 1 })).toThrow(
      /server/,
    );
  });

  it('api("server") 给工具简表：参数名、类型、必填', () => {
    const text = answerCodemodeApi(catalog(), ["weather"]);
    expect(text).toContain(
      "tools.mcp__weather__forecast({ city: string; days?: number })",
    );
    expect(text).toContain("查询指定城市的天气情况");
    expect(text).toContain("tools.mcp__weather__alerts({ city?: string })");
  });

  it('api("工具全名") 给完整描述 + JSON Schema 参数', () => {
    const text = answerCodemodeApi(catalog(), ["mcp__weather__forecast"]);
    expect(text).toContain("查询指定城市的天气情况");
    expect(text).toContain("原工具名：mcp__weather__forecast");
    expect(text).toContain('"required"');
    expect(text).toContain('"city"');
  });

  it("api({ query }) 搜索并给可调用的紧凑签名；找不到时给 server 退路", () => {
    const found = answerCodemodeApi(catalog(), [
      { query: "天气", server: "weather", limit: 1 },
    ]);
    expect(found).toContain("搜索「天气」命中 1 把");
    expect(found).toContain("tools.mcp__weather__alerts");
    const missing = answerCodemodeApi(catalog(), [{ query: "kubernetes" }]);
    expect(missing).toContain("没有匹配「kubernetes」");
    expect(missing).toContain("weather（2 把）");
  });

  it("api() 无参数 / 无匹配名字给用法和可用 server", () => {
    const text = answerCodemodeApi(catalog(), []);
    expect(text).toContain("api()");
    expect(text).toContain("weather（2 把）");
  });

  it("非法标识符映射成合法标识符（也可用方括号写原名）", () => {
    expect(codemodeIdentifier("my-tool")).toBe("my_tool");
    expect(codemodeIdentifier("1tool")).toBe("_tool");
    expect(codemodeIdentifier("")).toBe("_");
    expect(answerCodemodeApi(catalog(), ["mcp__weather__forecast"])).toContain(
      "tools.mcp__weather__forecast",
    );
  });

  it("normalizeCodemodeTimeout：默认 / 校验 / 上限", () => {
    expect(normalizeCodemodeTimeout(undefined)).toBe(30_000);
    expect(normalizeCodemodeTimeout(250)).toBe(250);
    expect(normalizeCodemodeTimeout(999_999)).toBe(120_000);
    expect(() => normalizeCodemodeTimeout(0)).toThrow(/正数/);
    expect(() => normalizeCodemodeTimeout("1000")).toThrow(/正数/);
  });

  it("normalizeToolResult 只保留固定对象三个字段；缺 details 时不补 undefined 键", () => {
    expect(normalizeToolResult({ text: "ok", isError: false })).toEqual({
      text: "ok",
      isError: false,
    });
    expect(
      normalizeToolResult({ text: "bad", isError: true, details: { code: 1 } }),
    ).toEqual({ text: "bad", isError: true, details: { code: 1 } });
    expect(normalizeToolResult("不是对象").isError).toBe(true);
  });
});

describe("runCodemodeScript —— 真的起 worker + QuickJS", () => {
  it("可以顶层 return / await api() / await searchTools() / text()", async () => {
    const result = await runCodemodeScript({
      code: [
        'const hits = await searchTools("天气");',
        'text("找到 " + hits.length + " 把");',
        'return { first: hits[0].name, api: await api("weather") };',
      ].join("\n"),
      catalog: catalog(),
    });
    expect(result.ok).toBe(true);
    expect(result.isError).toBe(false);
    expect(result.text).toContain("找到 2 把");
    expect(result.text).toContain('"first": "mcp__weather__alerts"');
    expect(result.text).toContain("tools.mcp__weather__forecast");
  });

  it("沙箱里没有 Node 全局（require / process / fetch / WebAssembly 都是 undefined）", async () => {
    const result = await runCodemodeScript({
      code: [
        "return {",
        "  requireType: typeof require,",
        "  processType: typeof process,",
        "  fetchType: typeof fetch,",
        "  webAssemblyType: typeof WebAssembly,",
        "};",
      ].join("\n"),
      catalog: catalog(),
    });
    expect(result.ok).toBe(true);
    expect(result.text).toContain('"requireType": "undefined"');
    expect(result.text).toContain('"processType": "undefined"');
    expect(result.text).toContain('"fetchType": "undefined"');
    expect(result.text).toContain('"webAssemblyType": "undefined"');
  });

  it("tools.<名字>(args) 成功 / 失败都回到固定对象；失败不抛进脚本", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const result = await runCodemodeScript({
      code: [
        "const ok = await tools.mcp__weather__forecast({ city: '北京', days: 2 });",
        "const bad = await tools['mcp__fake__fail']({});",
        "return { ok, bad };",
      ].join("\n"),
      catalog: catalog(),
      callTool: async ({ name, args }) => {
        calls.push({ name, args });
        if (name === "mcp__fake__fail") {
          return { text: "假装失败", isError: true };
        }
        return {
          text: "晴 26°C",
          details: { city: args.city },
          isError: false,
        };
      },
    });
    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      { name: "mcp__weather__forecast", args: { city: "北京", days: 2 } },
      { name: "mcp__fake__fail", args: {} },
    ]);
    expect(result.text).toContain('"text": "晴 26°C"');
    expect(result.text).toContain('"isError": false');
    expect(result.text).toContain('"details"');
    expect(result.text).toContain("假装失败");
    expect(result.text).toContain('"isError": true');
    expect(result.toolCalls).toBe(2);
  });

  it("未知工具 / 非对象参数 ⇒ 返回 isError:true 的结果对象（不是抛错）", async () => {
    const result = await runCodemodeScript({
      code: [
        "const missing = await tools.no_such_tool({});",
        "const badArgs = await tools.mcp__weather__forecast('北京');",
        "return [missing.isError, badArgs.isError];",
      ].join("\n"),
      catalog: catalog(),
    });
    expect(result.ok).toBe(true);
    expect(result.text).toContain("true");
    expect(result.toolCalls).toBe(2);
  });

  it("脚本抛错 ⇒ ok:false，不把 worker 异常丢给调用方", async () => {
    const result = await runCodemodeScript({
      code: "throw new Error('boomerang');",
      catalog: catalog(),
    });
    expect(result.ok).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("boomerang");
  });

  it("语法错误 ⇒ ok:false", async () => {
    const result = await runCodemodeScript({
      code: "return (",
      catalog: catalog(),
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("脚本失败");
  });

  it("死循环 ⇒ 计算预算到点被中断（不会挂死）", async () => {
    const started = Date.now();
    const result = await runCodemodeScript({
      code: "while (true) {}",
      catalog: catalog(),
      timeoutMs: 120,
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("脚本超时");
    expect(result.text).toContain("120ms");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("⭐ 等工具不计入脚本超时：等待 250ms、预算只有 120ms 仍然成功", async () => {
    const result = await runCodemodeScript({
      code: "const r = await tools.mcp__weather__forecast({ city: '北京' }); return r.text;",
      catalog: catalog(),
      timeoutMs: 120,
      callTool: async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 250);
        });
        return { text: "等你的 250ms 不算预算", isError: false };
      },
    });
    expect(result.ok).toBe(true);
    expect(result.text).toContain("等你的 250ms 不算预算");
  });

  it("等待一个永远不会完成的 Promise ⇒ 明确失败，不无限挂着", async () => {
    const result = await runCodemodeScript({
      code: "await new Promise(() => {});",
      catalog: catalog(),
      timeoutMs: 1_000,
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("永远不会完成");
  });

  it("工具调用次数超过上限 ⇒ 直接停脚本（不能靠 await 绕过计算预算）", async () => {
    const result = await runCodemodeScript({
      code: [
        "for (let i = 0; i < " + (CODEMODE_MAX_TOOL_CALLS + 1) + "; i += 1) {",
        "  await tools.mcp__weather__forecast({ city: 'x' });",
        "}",
        "return 'done';",
      ].join("\n"),
      catalog: catalog(),
      callTool: async () => ({ text: "ok", isError: false }),
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("超过上限");
    // 第 51 次在发起前就被拒绝，所以只执行了 50 次
    expect(result.toolCalls).toBe(CODEMODE_MAX_TOOL_CALLS);
  });

  it("输出超上限 ⇒ 截断 + 明确提示", async () => {
    const result = await runCodemodeScript({
      code: "return 'x'.repeat(30000);",
      catalog: catalog(),
    });
    expect(result.ok).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(CODEMODE_MAX_OUTPUT_CHARS);
    expect(result.text).toContain("已截断");
  });

  it("run 级取消 ⇒ 立即停脚本，并把取消传给正在等结果的嵌套调用", async () => {
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;
    let calledResolve: (() => void) | undefined;
    const called = new Promise<void>((resolve) => {
      calledResolve = resolve;
    });

    const running = runCodemodeScript({
      code: "await tools.mcp__weather__forecast({ city: '北京' }); return '不应该返回';",
      catalog: catalog(),
      timeoutMs: 10_000,
      signal: controller.signal,
      callTool: async ({ signal }) => {
        observedSignal = signal;
        calledResolve?.();
        return new Promise<CodemodeToolResult>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
      },
    });

    await called;
    controller.abort();
    const result = await running;
    expect(result.ok).toBe(false);
    expect(result.text).toContain("取消");
    expect(observedSignal?.aborted).toBe(true);
  });
});

describe("runCodemodeScript —— C44 完整输出落盘", () => {
  const fixedId = "out_00000000-0000-4000-8000-000000000001";

  function setup() {
    const sessionDir = mkdtempSync(join(tmpdir(), "codemode-output-"));
    const store = createToolOutputStore({
      sessionDir,
      newId: () => fixedId,
    });
    return { sessionDir, store };
  }

  it("text() 输出 200k：模型预览仍 20k，完整文本进输出件", async () => {
    const { sessionDir, store } = setup();
    try {
      const draft = await store.openDraft!({
        sourceTool: "codemode",
        trust: "local",
        sourceTruncated: false,
      });
      const expected = `HEAD${"x".repeat(200_000)}TAIL`;
      const result = await runCodemodeScript({
        code: 'text("HEAD" + "x".repeat(200000) + "TAIL");',
        catalog: catalog(),
        outputDraft: draft,
      });
      expect(result.ok).toBe(true);
      expect(result.text.length).toBeLessThanOrEqual(CODEMODE_MAX_OUTPUT_CHARS);
      expect(result.text).toContain("read_tool_output");
      expect(result.text).toContain("输出过长");
      expect(result.text).not.toContain("TAIL");
      expect(result.toolOutput).toEqual({
        id: fixedId,
        totalChars: expected.length,
        sourceTruncated: false,
      });
      const page = await store.read({
        id: fixedId,
        offset: 1,
        limit: 300_000,
      });
      expect(page.text).toBe(expected);
      expect(page.totalChars).toBe(expected.length);
    } finally {
      rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  it("脚本 return 的大值也被完整采集（不只 text()）", async () => {
    const { sessionDir, store } = setup();
    try {
      const draft = await store.openDraft!({
        sourceTool: "codemode",
        trust: "local",
        sourceTruncated: false,
      });
      const result = await runCodemodeScript({
        code: "return 'y'.repeat(30000);",
        catalog: catalog(),
        outputDraft: draft,
      });
      expect(result.ok).toBe(true);
      expect(result.text.length).toBeLessThanOrEqual(CODEMODE_MAX_OUTPUT_CHARS);
      expect(result.text).toContain("read_tool_output");
      expect(result.toolOutput?.totalChars).toBe(30_000);
      const page = await store.read({
        id: fixedId,
        offset: 1,
        limit: 100_000,
      });
      expect(page.text).toBe("y".repeat(30_000));
    } finally {
      rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  it("未超过 20k 不产生输出件；脚本失败时草稿被丢弃", async () => {
    const { sessionDir, store } = setup();
    try {
      const small = await store.openDraft!({
        sourceTool: "codemode",
        trust: "local",
        sourceTruncated: false,
      });
      const okResult = await runCodemodeScript({
        code: 'text("small");',
        catalog: catalog(),
        outputDraft: small,
      });
      expect(okResult.ok).toBe(true);
      expect(okResult.text).toBe("small");
      expect(okResult.toolOutput).toBeUndefined();
      expect(readdirSync(join(sessionDir, "tool-output"))).toEqual([]);

      const failing = await store.openDraft!({
        sourceTool: "codemode",
        trust: "local",
        sourceTruncated: false,
      });
      const failedResult = await runCodemodeScript({
        code: 'text("partial output"); throw new Error("boom");',
        catalog: catalog(),
        outputDraft: failing,
      });
      expect(failedResult.ok).toBe(false);
      expect(failedResult.text).toContain("boom");
      expect(readdirSync(join(sessionDir, "tool-output"))).toEqual([]);
    } finally {
      rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
