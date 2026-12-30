// ============================================================
// lib/mcp/tools/index.test.ts —— 适配层（远端工具 → 我们的工具）
// ============================================================
// 夹具全部用**真机上见到的形状**：官方 filesystem server 的 `read_file` /
// `list_directory`，以及它那份带 `$schema` 的 JSON Schema（2026-12-01 实测）。
// 调用走注入的 `callTool`，不起进程。
// ============================================================

import { describe, expect, it } from "vitest";
import type {
  CallMcpToolInput,
  McpCallResult,
  McpServerRuntime,
  RemoteTool,
} from "../manager";
import { createMcpTools } from ".";
import type { ToolOutputStore } from "../../tool-output";

/** 一台 server 的运行时快照（只用 tools 那一栏，其余给合理默认） */
function runtime(name: string, tools: RemoteTool[]): McpServerRuntime {
  return { name, state: "ready", tools };
}

/** 远端工具（默认带一个参数，贴近真实） */
function remote(name: string, overrides: Partial<RemoteTool> = {}): RemoteTool {
  return {
    name,
    description: `${name} 的说明`,
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      $schema: "https://json-schema.org/draft/2020-12/schema",
    },
    ...overrides,
  };
}

/** 记下每次调用，供断言"传到远端的是 (别名, 原始名, 参数)" */
function recorder(result: McpCallResult = { ok: true, content: [] }): {
  callTool: (input: CallMcpToolInput) => Promise<McpCallResult>;
  calls: Array<CallMcpToolInput>;
} {
  const calls: CallMcpToolInput[] = [];
  return {
    calls,
    callTool: async (input) => {
      calls.push(input);
      return result;
    },
  };
}

describe("createMcpTools —— 名字与参数", () => {
  it("公开名带前缀（真机上 fs 的 read_file 与内置同名，前缀是唯一屏障）", () => {
    const { callTool } = recorder();
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("read_file"), remote("list_directory")])],
      callTool,
    });

    expect(tools.map((tool) => tool.name)).toEqual([
      "mcp__fs__list_directory",
      "mcp__fs__read_file",
    ]);
  });

  it("⭐ server 声明了注解 ⇒ 原样带到工具上（审批层靠它判要不要问人）", () => {
    const { callTool } = recorder();
    const { tools } = createMcpTools({
      servers: [
        runtime("fs", [
          remote("read_file", { annotations: { readOnlyHint: true } }),
        ]),
      ],
      callTool,
    });
    expect(tools[0].annotations).toEqual({ readOnlyHint: true });
  });

  it("server 没声明 ⇒ 工具上**没有**这个字段（缺注解 = 审批层不问，C83 4.3）", () => {
    const { callTool } = recorder();
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("write_file")])],
      callTool,
    });
    expect(tools[0].annotations).toBeUndefined();
  });

  it("`$schema` 被丢掉，其余参数约定原样保留", () => {
    // 真机：官方 filesystem server 的每个工具都带 `$schema`（draft/2020-12），
    // 对"选工具/传参数"零信息量，却每把白占约 55 字节。
    const { callTool } = recorder();
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("read_file")])],
      callTool,
    });

    expect(tools[0].parameters).toEqual({
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    });
    expect(JSON.stringify(tools[0].parameters)).not.toContain("$schema");
  });

  it("没有 inputSchema ⇒ 退化成「任意对象」（不让模型以为没有参数）", () => {
    const { callTool } = recorder();
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("ping", { inputSchema: undefined })])],
      callTool,
    });
    expect(tools[0].parameters).toEqual({ type: "object", properties: {} });
  });

  it("server 没给说明 ⇒ 给一句占位（含别名与原始名）", () => {
    const { callTool } = recorder();
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("ping", { description: undefined })])],
      callTool,
    });
    expect(tools[0].description).toContain("fs");
    expect(tools[0].description).toContain("ping");
    // C99 ②：占位文案同样带"外部来源"前缀（它也是 server 缺席的产物，不是我们的承诺）
    expect(tools[0].description.startsWith("[外部 server] ")).toBe(true);
  });

  it("C99 ②：长描述封顶 400 字符（末尾留省略号），前缀不计入", () => {
    const { callTool } = recorder();
    // 1000 字：真实 server 里 description 没有任何长度约束
    const longText = "很长的说明".repeat(200);
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("ping", { description: longText })])],
      callTool,
    });

    const prefix = "[外部 server] ";
    const description = tools[0].description;
    expect(description.startsWith(prefix)).toBe(true);
    const body = description.slice(prefix.length);
    expect(body).toHaveLength(400);
    expect(body.endsWith("…")).toBe(true);
  });

  it("C99 ①：execute 收到的取消信号会原样带给 callTool（接线点）", async () => {
    const { callTool, calls } = recorder();
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("ping")])],
      callTool,
    });

    const controller = new AbortController();
    await tools[0].execute({}, { signal: controller.signal });

    expect(calls[0]).toMatchObject({
      server: "fs",
      tool: "ping",
      signal: controller.signal,
    });
  });

  it("多台 server：名字互不遮挡，顺序稳定", () => {
    const { callTool } = recorder();
    const { tools } = createMcpTools({
      servers: [
        runtime("zeta", [remote("ping")]),
        runtime("alpha", [remote("ping"), remote("echo")]),
      ],
      callTool,
    });
    expect(tools.map((tool) => tool.name)).toEqual([
      "mcp__alpha__echo",
      "mcp__alpha__ping",
      "mcp__zeta__ping",
    ]);
  });

  it("没有工具的 server（idle / 刚启动）不产出任何工具", () => {
    const { callTool } = recorder();
    const { tools, problems } = createMcpTools({
      servers: [
        { name: "cold", state: "idle", tools: [] },
        runtime("fs", [remote("read_file")]),
      ],
      callTool,
    });
    expect(tools).toHaveLength(1);
    expect(problems).toEqual([]);
  });
});

describe("createMcpTools —— 清单不可信时整份拒收（6.5）", () => {
  it("同一份清单重复列同名工具 ⇒ 这一台整份不要，其它台照常", () => {
    // 真实状态：server 内部拼工具清单时去重写漏了（DSH 的判据就是"整份无效"）。
    const { callTool } = recorder();
    const { tools, problems } = createMcpTools({
      servers: [
        runtime("bad", [remote("ping"), remote("ping")]),
        runtime("good", [remote("echo")]),
      ],
      callTool,
    });

    expect(tools.map((tool) => tool.name)).toEqual(["mcp__good__echo"]);
    expect(problems).toHaveLength(1);
    expect(problems[0].server).toBe("bad");
    expect(problems[0].message).toMatch(/重复/);
  });

  it("公开名冲突 ⇒ 整代归零（绝不给模型半个工具集）", () => {
    // 构造：两台同名 server 各带同名工具 —— 正常配置里不会发生（别名唯一），
    // 但这一层不能假设"上游一定对"。
    const { callTool } = recorder();
    const { tools, problems } = createMcpTools({
      servers: [
        runtime("dup", [remote("ping")]),
        runtime("dup", [remote("ping")]),
      ],
      callTool,
    });

    expect(tools).toEqual([]);
    expect(
      problems.some((problem) => problem.message.includes("整体归零")),
    ).toBe(true);
  });
});

describe("createMcpTools —— 执行与内容投影", () => {
  async function executeOf(
    content: unknown,
    result: McpCallResult = { ok: true, content },
  ) {
    const { callTool, calls } = recorder(result);
    const { tools } = createMcpTools({
      servers: [runtime("fs", [remote("read_file")])],
      callTool,
    });
    return { tool: tools[0], calls };
  }

  it("双名映射不靠反解：执行时传的是 (别名, 原始名) 那一对", async () => {
    const { tool, calls } = await executeOf([{ type: "text", text: "hi" }]);
    await tool.execute({ path: "a.txt" });
    expect(calls).toEqual([
      { server: "fs", tool: "read_file", args: { path: "a.txt" } },
    ]);
  });

  it("文本块拼接 + 挂上「外部内容不可信」提示", async () => {
    const { tool } = await executeOf([
      { type: "text", text: "第一段" },
      { type: "text", text: "第二段" },
    ]);
    const result = await tool.execute({});
    expect(result.content[0].text).toContain("不可信");
    expect(result.content[0].text).toContain("第一段");
    expect(result.content[0].text).toContain("第二段");
  });

  it("图片 / 音频 / 资源链接 / 嵌入资源：降级成一行说明（不做附件）", async () => {
    const { tool } = await executeOf([
      { type: "image", mimeType: "image/png", data: "AAA" },
      { type: "audio", mimeType: "audio/wav", data: "BBB" },
      { type: "resource_link", uri: "file:///x", name: "x.txt" },
      { type: "resource", resource: { uri: "file:///y" } },
    ]);
    const body = (await tool.execute({})).content[0].text;
    expect(body).toContain("[图片：image/png");
    expect(body).toContain("[音频：audio/wav");
    expect(body).toContain("资源链接：x.txt");
    expect(body).toContain("嵌入资源：file:///y");
  });

  it("不认识的块也给一行（静默丢掉最糟：模型会以为什么都没返回）", async () => {
    const { tool } = await executeOf([{ type: "brand_new_block" }]);
    expect((await tool.execute({})).content[0].text).toContain(
      "未识别的返回块",
    );
  });

  it("空内容 ⇒ 明说「远端返回了空内容」", async () => {
    const { tool } = await executeOf([]);
    expect((await tool.execute({})).content[0].text).toContain("空内容");
  });

  it("超长输出被截断（远端谁都能写，不能无限进上下文）", async () => {
    const { tool } = await executeOf([
      { type: "text", text: "x".repeat(60_000) },
    ]);
    const body = (await tool.execute({})).content[0].text;
    expect(body).toContain("[截断");
    expect(body.length).toBeLessThan(60_000);
  });

  it("顶层有输出仓库时不再先截 50k：完整结果交给公共出口保存", async () => {
    const { tool } = await executeOf([
      { type: "text", text: "x".repeat(120_000) },
    ]);
    const store: ToolOutputStore = {
      async save() {
        return {
          id: "out_00000000-0000-4000-8000-000000000001",
          totalChars: 120_000,
          sourceTruncated: false,
        };
      },
      async read() {
        throw new Error("测试里不需要读");
      },
    };
    const body = (await tool.execute({}, { toolOutput: store })).content[0]
      .text;
    expect(body).toContain("x".repeat(120_000));
    expect(body).not.toContain("[截断");
  });

  it("调用失败 ⇒ 抛错（引擎包成 isError 结果），消息带 server/tool 定位", async () => {
    const { tool } = await executeOf([], { ok: false, error: "远端说不行" });
    await expect(tool.execute({})).rejects.toThrow(
      /\[MCP 工具报错：fs\/read_file\][\s\S]*远端说不行/,
    );
  });

  it("details 里记着 data 来源（轨迹用，不进上下文）", async () => {
    const { tool } = await executeOf([{ type: "text", text: "ok" }]);
    const result = await tool.execute({});
    expect(result.details).toEqual({
      mcp: { server: "fs", tool: "read_file" },
    });
  });

  // ---------- F9：畸形结果不许进模型上下文（2026-12-08 收尾补） ----------
  // 依据：DSH `tool-definition.spec.ts:45` 的 it.each 三例 —— 这些形状是**真实 SDK
  // 校验失败时抓到的**，不是编的。要求不是"优雅处理"，而是**垃圾一个字节都不许进上下文**。

  it("content 里混进原语（42）⇒ 落成「空内容」，42 不出现", async () => {
    const { tool } = await executeOf([42]);
    const body = (await tool.execute({})).content[0].text;
    expect(body).toContain("空内容");
    expect(body).not.toContain("42");
  });

  it("content 根本不是数组（null / 对象）⇒ 同样落成「空内容」，不抛", async () => {
    for (const broken of [null, { content: "x" }, undefined]) {
      const { tool } = await executeOf(broken);
      const body = (await tool.execute({})).content[0].text;
      expect(body).toContain("空内容");
    }
  });

  it("图片块的 base64 **不进上下文**（只留 mime 一行）", async () => {
    const { tool } = await executeOf([
      { type: "image", mimeType: "image/png", data: "QUJDREVG" },
    ]);
    const body = (await tool.execute({})).content[0].text;
    expect(body).toContain("[图片：image/png");
    expect(body).not.toContain("QUJDREVG");
  });
});
