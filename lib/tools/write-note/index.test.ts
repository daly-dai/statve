// ============================================================
// write-note.test.ts —— write_note（低危特例：只写 notes/）
// ============================================================

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createWriteNoteTool } from "../write-note";
import {
  createFixtureWorkspace,
  destroyFixtureWorkspace,
} from "../test-fixtures";

let root: string;
let tool: ReturnType<typeof createWriteNoteTool>;

beforeAll(async () => {
  root = await createFixtureWorkspace();
  tool = createWriteNoteTool(root);
});

afterAll(async () => {
  await destroyFixtureWorkspace(root);
});

describe("write_note", () => {
  it("写入 notes/ 下，内容带换行结尾", async () => {
    const result = await tool.execute({
      fileName: "hello.md",
      content: "hi",
    });
    expect(result.details).toMatchObject({ path: join("notes", "hello.md") });
    expect(await readFile(join(root, "notes", "hello.md"), "utf8")).toBe(
      "hi\n",
    );
  });

  it("文件名里的 / 和 \\ 替换成 -（防路径逃逸第二道防线）", async () => {
    const result = await tool.execute({
      fileName: "../evil.md",
      content: "x",
    });
    // "../evil.md" → "..-evil.md"，仍落在 notes/ 内
    expect(result.details).toMatchObject({ path: join("notes", "..-evil.md") });
  });

  it("默认文件名 note.md", async () => {
    const result = await tool.execute({ content: "no name" });
    expect(result.details).toMatchObject({ path: join("notes", "note.md") });
  });

  it("绝对路径的文件名也被替换掉斜杠，写不进 notes/ 外", async () => {
    // 第二道防线：即使传入绝对路径，/ \ 全被替换成 -，仍是 notes/ 内的文件名
    const result = await tool.execute({
      fileName: "C:/tmp/evil.md",
      content: "x",
    });
    expect(result.details).toMatchObject({
      path: join("notes", "C:-tmp-evil.md"),
    });
  });
});

// ---------- B24（§14.1 第 17–19 条）：覆盖已有笔记 → details.diff ----------

describe("write_note：details.diff（B24）", () => {
  it("⑰ 覆盖已有笔记 ⇒ details.diff 存在，removed / added 合理", async () => {
    await tool.execute({ fileName: "b24-note.md", content: "第一行\n第二行" });
    const result = await tool.execute({
      fileName: "b24-note.md",
      content: "第一行\n改过的第二行\n第三行",
    });
    const details = result.details as {
      diff?: { added: number; removed: number };
    };
    expect(details.diff).toBeDefined();
    expect(details.diff?.removed).toBe(1);
    expect(details.diff?.added).toBe(2);
  });

  it("⑱ 同内容重写（含 / 不含结尾换行）⇒ details.diff 是 undefined（没有假删除行）", async () => {
    await tool.execute({ fileName: "b24-same-note.md", content: "一样\n内容" });
    const again = await tool.execute({
      fileName: "b24-same-note.md",
      content: "一样\n内容",
    });
    expect((again.details as { diff?: unknown }).diff).toBeUndefined();

    // 写盘的是 content + "\n"；再写同一个内容仍然无 diff
    const again2 = await tool.execute({
      fileName: "b24-same-note.md",
      content: "一样\n内容",
    });
    expect((again2.details as { diff?: unknown }).diff).toBeUndefined();
  });

  it("⑲ 新建笔记 ⇒ details.diff 是 undefined（v2 不做 write_note 绿块）", async () => {
    const result = await tool.execute({
      fileName: "b24-fresh-note.md",
      content: "全新",
    });
    expect((result.details as { diff?: unknown }).diff).toBeUndefined();
    expect((result.details as { path?: string }).path).toBe(
      join("notes", "b24-fresh-note.md"),
    );
  });
});
