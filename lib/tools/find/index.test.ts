// ============================================================
// find.test.ts —— find（文件名通配搜索）
// ============================================================

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFindTool } from "../find";
import { createToolOutputStore } from "../../tool-output/store";
import {
  createFixtureWorkspace,
  destroyFixtureWorkspace,
} from "../test-fixtures";

let root: string;
let tool: ReturnType<typeof createFindTool>;

beforeAll(async () => {
  root = await createFixtureWorkspace();
  tool = createFindTool(root);
});

afterAll(async () => {
  await destroyFixtureWorkspace(root);
});

describe("find", () => {
  it("*.md 通配命中 notes/b.md", async () => {
    const result = await tool.execute({ pattern: "*.md" });
    expect(result.details).toMatchObject({ hits: [join("notes", "b.md")] });
  });

  it("* 通配命中全部文件", async () => {
    const result = await tool.execute({ pattern: "*" });
    const hits = (result.details as { hits: string[] }).hits;
    expect(hits).toContain("a.txt");
    expect(hits).toContain(join("notes", "b.md"));
    expect(hits).toContain(join("sub", "deep.txt"));
  });

  it("无匹配返回 (无匹配)", async () => {
    const result = await tool.execute({ pattern: "*.xyz" });
    expect(result.details).toMatchObject({ hits: [] });
    if (result.content[0].type === "text") {
      expect(result.content[0].text).toBe("(无匹配)");
    }
  });

  it("只匹配文件名不匹配目录（目录带 / 后缀不会命中）", async () => {
    const result = await tool.execute({ pattern: "sub" });
    const hits = (result.details as { hits: string[] }).hits;
    // 目录项是 "sub/"（带斜杠），已被过滤；文件命中才返回
    expect(hits).toEqual([]);
  });

  it("越界路径抛错", async () => {
    await expect(
      tool.execute({ pattern: "*.md", path: "../x" }),
    ).rejects.toThrow(/路径越界/);
  });

  it("path 传单个文件：命中时只返回这个文件", async () => {
    const result = await tool.execute({
      pattern: "b.md",
      path: join("notes", "b.md"),
    });
    expect(result.details).toMatchObject({
      hits: [join("notes", "b.md")],
    });
  });

  it("path 传单个文件但不匹配文件名 → 无匹配", async () => {
    const result = await tool.execute({ pattern: "*.md", path: "a.txt" });
    expect(result.details).toMatchObject({ hits: [] });
    if (result.content[0].type === "text") {
      expect(result.content[0].text).toBe("(无匹配)");
    }
  });

  it("显式点名的隐藏文件也能找", async () => {
    const result = await tool.execute({ pattern: ".hidden", path: ".hidden" });
    expect(result.details).toMatchObject({ hits: [".hidden"] });
  });

  it("path 不存在仍抛错（不吞成 (无匹配)）", async () => {
    await expect(
      tool.execute({ pattern: "*", path: "missing.txt" }),
    ).rejects.toThrow(/ENOENT/);
  });
});

describe("find —— C44 完整命中落盘", () => {
  it("600 个命中：预览前 500 个 + id，输出件含全部命中", async () => {
    const workspace = makeTempWorkspace();
    const sessionDir = mkdtempSync(join(tmpdir(), "find-session-"));
    try {
      for (let i = 0; i < 600; i += 1) {
        writeFileSync(
          join(workspace, `match-${String(i).padStart(4, "0")}.txt`),
          "",
        );
      }
      const store = createToolOutputStore({ sessionDir });
      const tool = createFindTool(workspace);
      const result = await tool.execute(
        { pattern: "match-*.txt" },
        { toolOutput: store },
      );
      const details = result.details as {
        hits: string[];
        total: number;
        truncated: boolean;
        toolOutput?: { id: string; totalChars: number };
      };
      expect(details.hits).toHaveLength(500);
      expect(details.total).toBe(600);
      expect(details.truncated).toBe(true);
      expect(details.toolOutput).toBeDefined();
      const visible =
        result.content[0].type === "text" ? result.content[0].text : "";
      expect(visible.length).toBeLessThanOrEqual(50_000);
      expect(visible).toContain("共 600 个匹配，仅显示前 500 个");
      expect(visible).toContain("read_tool_output");

      const page = await store.read({
        id: details.toolOutput!.id,
        offset: 1,
        limit: 100_000,
      });
      const lines = page.text.split("\n");
      expect(lines).toHaveLength(600);
      expect(lines[599]).toBe("match-0599.txt");

      const legacy = await tool.execute({ pattern: "match-*.txt" });
      expect((legacy.details as { hits: string[] }).hits).toHaveLength(500);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});

function makeTempWorkspace(): string {
  return mkdtempSync(join(tmpdir(), "find-tool-test-"));
}

describe("find —— 输出上限", () => {
  it("超过 500 个命中：只显示前 500 个 + 总数提示", async () => {
    const dir = makeTempWorkspace();
    try {
      mkdirSync(join(dir, "many"));
      for (let i = 0; i < 501; i += 1) {
        writeFileSync(
          join(dir, "many", `file-${String(i).padStart(4, "0")}.txt`),
          "",
        );
      }
      const tool = createFindTool(dir);
      const result = await tool.execute({ pattern: "*", path: "many" });
      const details = result.details as {
        hits: string[];
        total: number;
        truncated: boolean;
      };
      expect(details.hits).toHaveLength(500);
      expect(details.total).toBe(501);
      expect(details.truncated).toBe(true);
      if (result.content[0].type === "text") {
        expect(result.content[0].text).toContain(
          "共 501 个匹配，仅显示前 500 个",
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("正文超过 50,000 字符：截断并带提示", async () => {
    const dir = makeTempWorkspace();
    try {
      mkdirSync(join(dir, "long"));
      for (let i = 0; i < 400; i += 1) {
        const name = `${String(i).padStart(3, "0")}-${"y".repeat(120)}.txt`;
        writeFileSync(join(dir, "long", name), "");
      }
      const tool = createFindTool(dir);
      const result = await tool.execute({ pattern: "*", path: "long" });
      const details = result.details as {
        hits: string[];
        truncated: boolean;
      };
      expect(details.hits).toHaveLength(400);
      expect(details.truncated).toBe(true);
      if (result.content[0].type === "text") {
        expect(result.content[0].text).toContain("截断");
        expect(result.content[0].text.length).toBeLessThan(50_200);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
