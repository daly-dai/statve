// ============================================================
// lib/tools/tool-search/index.test.ts —— 检索工具的两副面孔
// ============================================================
// 夹具用真机见过的工具名/描述（filesystem server），因为"公开名能不能被切开"
// 这类事只有真名字才测得到。
// ============================================================

import { describe, expect, it } from "vitest";
import type { IndexedTool } from "../../mcp/search";
import { ACTIVATION_MARKER, createToolSearchTool } from ".";

function pool(): IndexedTool[] {
  return [
    {
      name: "mcp__fs__read_file",
      description:
        "Read the complete contents of a file from the file system. Handles many encodings and very long lines, so the description here is intentionally long enough to be shortened.",
      server: "fs",
    },
    {
      name: "mcp__fs__write_file",
      description: "Create a new file or overwrite an existing file.",
      server: "fs",
    },
    {
      name: "mcp__github__create_issue",
      description: "Create a new issue in a repository.",
      server: "github",
    },
  ];
}

function bodyOf(result: { content: Array<{ text: string }> }): string {
  return result.content[0].text;
}

describe("tool_search —— 按关键词检索", () => {
  it("命中：给「名字 · 一行描述」，并在末尾带激活标记", async () => {
    const tool = createToolSearchTool({ tools: pool() });
    const result = await tool.execute({ query: "read file" });
    const body = bodyOf(result);

    expect(body).toContain("mcp__fs__read_file");
    expect(body).toContain(ACTIVATION_MARKER);
    expect(body).toContain(
      "[activated: mcp__fs__read_file, mcp__fs__write_file]",
    );
    expect(result.details).toEqual({
      activated: expect.arrayContaining(["mcp__fs__read_file"]),
    });
  });

  it("描述压成一行（长的截断，别让一条描述吃掉半屏）", async () => {
    const tool = createToolSearchTool({ tools: pool() });
    const body = bodyOf(await tool.execute({ query: "read file" }));
    const line = body.split("\n").find((item) => item.includes("read_file"))!;
    expect(line.length).toBeLessThan(160);
    expect(line).not.toContain("\n");
  });

  it("落空：不掉链子 —— 说清为什么 + 给两条退路 + **不带**激活标记", async () => {
    const tool = createToolSearchTool({ tools: pool() });
    const result = await tool.execute({ query: "读文件" });
    const body = bodyOf(result);

    expect(body).toContain("没有匹配");
    expect(body).toContain("英文");
    expect(body).toContain("server 列举");
    expect(body).toContain("fs（2 把）");
    // 空标记会被重放层误读成"把之前的激活都取消"，所以必须没有
    expect(body).not.toContain(ACTIVATION_MARKER);
  });

  it("limit 生效", async () => {
    const tool = createToolSearchTool({ tools: pool() });
    const result = await tool.execute({ query: "file", limit: 1 });
    expect((result.details as { activated: string[] }).activated).toHaveLength(
      1,
    );
  });
});

describe("tool_search —— 按 server 列举", () => {
  it("只给工具名（不带描述），并激活它们", async () => {
    const tool = createToolSearchTool({ tools: pool() });
    const result = await tool.execute({ server: "fs" });
    const body = bodyOf(result);

    expect(body).toContain("mcp__fs__read_file");
    expect(body).toContain("mcp__fs__write_file");
    expect(body).not.toContain("Read the complete contents");
    expect(body).toContain(ACTIVATION_MARKER);
    expect((result.details as { activated: string[] }).activated).toHaveLength(
      2,
    );
  });

  it("server 不存在 ⇒ 指出并列出有哪些", async () => {
    const tool = createToolSearchTool({ tools: pool() });
    const body = bodyOf(await tool.execute({ server: "nope" }));
    expect(body).toContain("没有叫「nope」");
    expect(body).toContain("github（1 把）");
  });
});

describe("tool_search —— 什么都不给 / 池子为空", () => {
  it("什么都不给 ⇒ 说明两种用法 + 列出 server（不激活任何东西）", async () => {
    const tool = createToolSearchTool({ tools: pool() });
    const result = await tool.execute({});
    const body = bodyOf(result);
    expect(body).toContain("可以检索 3 把");
    expect(body).toContain(`{"query"`);
    expect(body).toContain(`{"server"`);
    expect(body).not.toContain(ACTIVATION_MARKER);
  });

  it("池子为空 ⇒ 明说没有可检索的工具（而不是给一个空列表）", async () => {
    const tool = createToolSearchTool({ tools: [] });
    const body = bodyOf(await tool.execute({ query: "read" }));
    expect(body).toContain("没有");
  });

  it("注册形状正确（名字 / 三个参数 / 不是需要审批的那种）", () => {
    const tool = createToolSearchTool({ tools: pool() });
    expect(tool.name).toBe("tool_search");
    expect(Object.keys(tool.parameters.properties as object).sort()).toEqual([
      "limit",
      "query",
      "server",
    ]);
    expect(tool.guidelines).toBeUndefined();
  });
});
