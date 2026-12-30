// ============================================================
// grep.test.ts —— grep（正则搜内容）
// ============================================================

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGrepTool } from "../grep";
import {
  createFixtureWorkspace,
  destroyFixtureWorkspace,
} from "../test-fixtures";

let root: string;
let tool: ReturnType<typeof createGrepTool>;

beforeAll(async () => {
  root = await createFixtureWorkspace();
  tool = createGrepTool(root);
});

afterAll(async () => {
  await destroyFixtureWorkspace(root);
});

describe("grep", () => {
  it("按内容匹配，返回 路径:行号:匹配行", async () => {
    const result = await tool.execute({ pattern: "content" });
    const content = (result.content[0] as { text: string }).text;
    expect(content).toContain(`${join("notes", "b.md")}:2:`);
    expect(content).toContain(`${join("sub", "deep.txt")}:1:`);
  });

  it("无匹配返回 (无匹配)", async () => {
    const result = await tool.execute({ pattern: "zzz-not-exist" });
    expect(result.details).toMatchObject({ count: 0, truncated: false });
    // B18：grep 的结果一定是 text 块，直接断言（原 if 条件断言会让类型意外时静默通过）
    expect(result.content[0].type).toBe("text");
    expect(result.content[0].text).toBe("(无匹配)");
  });

  it("无效正则抛错（输入问题回给模型）", async () => {
    await expect(tool.execute({ pattern: "(" })).rejects.toThrow(/无效正则/);
  });

  it("maxResults 限制匹配条数并标记 truncated", async () => {
    const result = await tool.execute({ pattern: ".", maxResults: 2 });
    const details = result.details as { count: number; truncated: boolean };
    expect(details.count).toBeLessThanOrEqual(2);
    // B18：测试名说"标记 truncated"就必须断言 truncated（fixture 匹配行数必 > 2）
    expect(details.truncated).toBe(true);
  });

  it("正则按行匹配（^ 锚定行首）", async () => {
    const result = await tool.execute({ pattern: "^#" });
    const content = (result.content[0] as { text: string }).text;
    expect(content).toContain(`${join("notes", "b.md")}:1:`);
  });

  it("path 传单个文件：只搜这个文件，返回 相对路径:行号:内容", async () => {
    const result = await tool.execute({
      pattern: "content",
      path: join("notes", "b.md"),
    });
    const content = (result.content[0] as { text: string }).text;
    expect(content).toBe(`${join("notes", "b.md")}:2: content line`);
    expect(content).not.toContain("deep.txt");
    expect(content).not.toContain("a.txt");
  });

  it("path 传单个文件且没有匹配 → (无匹配)", async () => {
    const result = await tool.execute({
      pattern: "zzz-not-exist",
      path: "a.txt",
    });
    expect(result.details).toMatchObject({ count: 0, truncated: false });
    expect(result.content[0].type).toBe("text");
    if (result.content[0].type === "text") {
      expect(result.content[0].text).toBe("(无匹配)");
    }
  });

  it("显式点名的隐藏文件也能搜", async () => {
    const result = await tool.execute({ pattern: "hidden", path: ".hidden" });
    expect(result.content[0].type).toBe("text");
    if (result.content[0].type === "text") {
      expect(result.content[0].text).toContain(".hidden:1:");
    }
  });

  it("path 不存在仍抛错（不吞成 (无匹配)）", async () => {
    await expect(
      tool.execute({ pattern: "content", path: "missing.txt" }),
    ).rejects.toThrow(/ENOENT/);
  });
});

describe("grep —— 正好 N 条不误报截断", () => {
  it("正好 maxResults 条时 truncated=false；多一条才报并给放大提示", async () => {
    const dir = mkdtempSync(join(tmpdir(), "grep-exact-"));
    try {
      writeFileSync(join(dir, "a.txt"), "hit\nhit\nhit\n");
      const tool = createGrepTool(dir);
      const exact = await tool.execute({ pattern: "hit", maxResults: 3 });
      expect(exact.details).toMatchObject({ count: 3, truncated: false });
      if (exact.content[0].type === "text") {
        expect(exact.content[0].text).not.toContain("匹配过多");
      }

      writeFileSync(join(dir, "b.txt"), "hit\n");
      const more = await tool.execute({ pattern: "hit", maxResults: 3 });
      expect(more.details).toMatchObject({ count: 3, truncated: true });
      if (more.content[0].type === "text") {
        expect(more.content[0].text).toContain("匹配过多");
        expect(more.content[0].text).toContain("增大 maxResults");
        expect(more.content[0].text).toContain("缩小 pattern");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
