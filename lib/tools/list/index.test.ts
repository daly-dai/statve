// ============================================================
// list.test.ts —— list_files（fs 工具层，临时目录 fixture）
// ============================================================

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createListTool } from "../list";
import { createReadToolOutputTool } from "../read-tool-output";
import { createToolOutputStore } from "../../tool-output/store";
import {
  createFixtureWorkspace,
  destroyFixtureWorkspace,
} from "../test-fixtures";

let root: string;
let tool: ReturnType<typeof createListTool>;

beforeAll(async () => {
  root = await createFixtureWorkspace();
  tool = createListTool(root);
});

afterAll(async () => {
  await destroyFixtureWorkspace(root);
});

describe("list_files", () => {
  it("列出全部文件：相对路径、目录带 /、字母序", async () => {
    const result = await tool.execute({});
    expect(result.details).toMatchObject({
      entries: [
        "a.txt",
        "notes/",
        join("notes", "b.md"),
        "sub/",
        join("sub", "deep.txt"),
      ],
    });
  });

  it("跳过隐藏项（.hidden 不出现）", async () => {
    const result = await tool.execute({});
    const entries = (result.details as { entries: string[] }).entries;
    expect(entries.some((e) => e.includes(".hidden"))).toBe(false);
  });

  it("指定子目录列出其内容", async () => {
    const result = await tool.execute({ path: "sub" });
    expect(result.details).toMatchObject({
      entries: [join("sub", "deep.txt")],
    });
  });

  it("空目录返回 (空目录)", async () => {
    const { mkdir } = await import("node:fs/promises");
    const { join: pathJoin } = await import("node:path");
    await mkdir(pathJoin(root, "empty-dir"), { recursive: true });
    const result = await tool.execute({ path: "empty-dir" });
    expect(result.content[0].type).toBe("text");
    if (result.content[0].type === "text") {
      expect(result.content[0].text).toBe("(空目录)");
    }
  });
});

/** 每个用例自己造一个临时工作区：大目录很重，不能污染共享 fixture */
function makeTempWorkspace(): string {
  return mkdtempSync(join(tmpdir(), "list-tool-test-"));
}

describe("list_files —— 输出上限与 node_modules", () => {
  it("递归跳过 node_modules：目录本身在，里面的文件不列", async () => {
    const dir = makeTempWorkspace();
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "app.ts"), "x");
      mkdirSync(join(dir, "node_modules", "pkg"), { recursive: true });
      writeFileSync(join(dir, "node_modules", "pkg", "index.js"), "x");
      const tool = createListTool(dir);
      const result = await tool.execute({});
      const entries = (result.details as { entries: string[] }).entries;
      expect(entries).toContain("node_modules/");
      expect(entries).toContain(join("src", "app.ts"));
      expect(entries.some((entry) => entry.includes("pkg"))).toBe(false);

      // 显式指到 node_modules：仍能从它开始列（只跳过内部嵌套的 node_modules）
      const direct = await tool.execute({ path: "node_modules" });
      const directEntries = (direct.details as { entries: string[] }).entries;
      expect(directEntries).toContain(join("node_modules", "pkg", "index.js"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("超过 500 项：只显示前 500 项 + 总数提示，details 不再带全量列表", async () => {
    const dir = makeTempWorkspace();
    try {
      const many = join(dir, "many");
      mkdirSync(many);
      for (let i = 0; i < 520; i += 1) {
        writeFileSync(join(many, `file-${String(i).padStart(4, "0")}.txt`), "");
      }
      const tool = createListTool(dir);
      const result = await tool.execute({ path: "many" });
      const details = result.details as {
        entries: string[];
        total: number;
        truncated: boolean;
      };
      expect(details.entries).toHaveLength(500);
      expect(details.total).toBe(520);
      expect(details.truncated).toBe(true);
      if (result.content[0].type === "text") {
        expect(result.content[0].text).toContain("共 520 项，仅显示前 500 项");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("正文超过 50,000 字符：截断并带提示", async () => {
    const dir = makeTempWorkspace();
    try {
      const long = join(dir, "long");
      mkdirSync(long);
      for (let i = 0; i < 400; i += 1) {
        const name = `${String(i).padStart(3, "0")}-${"x".repeat(120)}.txt`;
        writeFileSync(join(long, name), "");
      }
      const tool = createListTool(dir);
      const result = await tool.execute({ path: "long" });
      const details = result.details as {
        entries: string[];
        truncated: boolean;
      };
      expect(details.entries).toHaveLength(400);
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

describe("list_files —— C44 完整列表落盘", () => {
  it("600 项：预览前 500 项 + id，输出件有 600 项且能读回 501-600", async () => {
    const workspace = makeTempWorkspace();
    const sessionDir = mkdtempSync(join(tmpdir(), "list-session-"));
    try {
      for (let i = 0; i < 600; i += 1) {
        writeFileSync(
          join(workspace, `file-${String(i).padStart(4, "0")}.txt`),
          "",
        );
      }
      const store = createToolOutputStore({ sessionDir });
      const tool = createListTool(workspace);
      const result = await tool.execute({}, { toolOutput: store });
      const details = result.details as {
        entries: string[];
        total: number;
        truncated: boolean;
        toolOutput?: { id: string; totalChars: number };
      };
      expect(details.entries).toHaveLength(500);
      expect(details.total).toBe(600);
      expect(details.truncated).toBe(true);
      expect(details.toolOutput).toBeDefined();
      const visible =
        result.content[0].type === "text" ? result.content[0].text : "";
      expect(visible.length).toBeLessThanOrEqual(50_000);
      expect(visible).toContain("共 600 项，仅显示前 500 项");
      expect(visible).toContain(details.toolOutput!.id);
      expect(visible).toContain("read_tool_output");

      const page = await store.read({
        id: details.toolOutput!.id,
        offset: 1,
        limit: 100_000,
      });
      expect(page.totalChars).toBe(details.toolOutput!.totalChars);
      const lines = page.text.split("\n");
      expect(lines).toHaveLength(600);
      expect(lines[0]).toBe("file-0000.txt");
      expect(lines[599]).toBe("file-0599.txt");

      // 用回读工具读取第 501 项之后的完整清单（按字符 offset，不是行号）
      const offset = page.text.indexOf(lines[500]) + 1;
      const readBack = await createReadToolOutputTool().execute(
        { id: details.toolOutput!.id, offset, limit: 2000 },
        { toolOutput: store },
      );
      const readBackText =
        readBack.content[0].type === "text" ? readBack.content[0].text : "";
      expect(readBackText).toContain("file-0599.txt");
      expect(readBackText).not.toContain("file-0499.txt");

      // 没有输出仓库（嵌套）时保持旧的 500 项上限，且不给 id
      const legacy = await tool.execute({});
      expect((legacy.details as { entries: string[] }).entries).toHaveLength(
        500,
      );
      if (legacy.content[0].type === "text") {
        expect(legacy.content[0].text).not.toContain("read_tool_output");
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
