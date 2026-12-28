// ============================================================
// delete.test.ts —— delete_file（不可逆操作）
// ============================================================

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createDeleteTool } from "../delete";
import {
  createFixtureWorkspace,
  destroyFixtureWorkspace,
} from "../test-fixtures";

let root: string;
let tool: ReturnType<typeof createDeleteTool>;

beforeAll(async () => {
  root = await createFixtureWorkspace();
  tool = createDeleteTool(root);
});

afterAll(async () => {
  await destroyFixtureWorkspace(root);
});

describe("delete_file", () => {
  it("删除文件后文件不存在", async () => {
    await tool.execute({ path: "a.txt" });
    await expect(stat(join(root, "a.txt"))).rejects.toThrow();
  });

  it("删除不存在的文件抛错", async () => {
    await expect(tool.execute({ path: "no-such.txt" })).rejects.toThrow(
      /文件不存在/,
    );
  });

  it("目标是目录抛错（只删文件）", async () => {
    await expect(tool.execute({ path: "sub" })).rejects.toThrow(/是目录/);
  });

  it("越界路径抛错", async () => {
    await expect(tool.execute({ path: "../x.txt" })).rejects.toThrow(
      /路径越界/,
    );
  });
});

// ---------- B24（§14.1 第 14–16 条）：删除前读旧文 → details.diff 整块红 ----------

describe("delete_file：details.diff（B24）", () => {
  it("⑭ 删除带内容的文件 ⇒ details.diff 全是 del、removed = 行数、added = 0", async () => {
    await writeFile(
      join(root, "b24-del.txt"),
      "第一行\n第二行\n第三行\n",
      "utf8",
    );
    const result = await tool.execute({ path: "b24-del.txt" });
    const details = result.details as {
      diff?: { added: number; removed: number; rows: Array<{ kind: string }> };
    };
    expect(details.diff?.added).toBe(0);
    expect(details.diff?.removed).toBe(3);
    expect(details.diff?.rows.every((row) => row.kind === "del")).toBe(true);
  });

  it("⑮ 文件不存在 ⇒ 仍抛「文件不存在」（原有行为不变）", async () => {
    await expect(tool.execute({ path: "b24-missing.txt" })).rejects.toThrow(
      /文件不存在/,
    );
  });

  it("⑯ 超过 400 行 ⇒ details.diff 是 undefined（删大文件退老样式）", async () => {
    const big = Array.from({ length: 401 }, (_, k) => `line ${k}`).join("\n");
    await writeFile(join(root, "b24-del-big.txt"), big, "utf8");
    const result = await tool.execute({ path: "b24-del-big.txt" });
    expect((result.details as { diff?: unknown }).diff).toBeUndefined();
    // 文件照样删掉
    await expect(stat(join(root, "b24-del-big.txt"))).rejects.toThrow();
  });
});
