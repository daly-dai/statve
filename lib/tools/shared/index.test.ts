// ============================================================
// shared.test.ts —— 工具共享纯函数
// ============================================================

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  countOccurrences,
  escapeRegExp,
  listFiles,
  listFilesForSearch,
  readOldTextForDiff,
  truncate,
} from ".";
import {
  createFixtureWorkspace,
  destroyFixtureWorkspace,
} from "../test-fixtures";

describe("truncate —— 长文本截断", () => {
  it("短文本原样返回", () => {
    expect(truncate("abc", 10)).toBe("abc");
  });

  it("恰好等于上限不截断", () => {
    expect(truncate("abcdef", 6)).toBe("abcdef");
  });

  it("超限截断并提示差额", () => {
    expect(truncate("abcdef", 3)).toBe("abc\n... [截断 3 字符]");
  });
});

describe("countOccurrences —— 非重叠计数", () => {
  it("无匹配返回 0", () => {
    expect(countOccurrences("abc", "x")).toBe(0);
  });

  it("单次匹配", () => {
    expect(countOccurrences("abc", "b")).toBe(1);
  });

  it("多次匹配", () => {
    expect(countOccurrences("a-b-a", "a")).toBe(2);
  });

  it("重叠不计（'aa' 在 'aaa' 中只算 1 次）", () => {
    expect(countOccurrences("aaa", "aa")).toBe(1);
  });
});

describe("escapeRegExp —— 正则特殊字符转义", () => {
  it("点号被转义", () => {
    expect(escapeRegExp("a.b")).toBe("a\\.b");
  });

  it("星号被转义", () => {
    expect(escapeRegExp("a*b")).toBe("a\\*b");
  });

  it("组合特殊字符", () => {
    expect(escapeRegExp("(x)[y]{z}?")).toBe("\\(x\\)\\[y\\]\\{z\\}\\?");
  });

  it("普通文本不受影响", () => {
    expect(escapeRegExp("hello")).toBe("hello");
  });
});

describe("listFilesForSearch —— grep/find 的搜索起点可以是文件", () => {
  let root: string;

  beforeAll(async () => {
    root = await createFixtureWorkspace();
  });

  afterAll(async () => {
    await destroyFixtureWorkspace(root);
  });

  it("传目录时与 listFiles 完全一致（递归 + 跳过隐藏项）", async () => {
    await expect(listFilesForSearch(root, root)).resolves.toEqual(
      await listFiles(root, root),
    );
  });

  it("传单个文件时返回它的工作区相对路径（单元素）", async () => {
    const absolute = join(root, "notes", "b.md");
    await expect(listFilesForSearch(absolute, root)).resolves.toEqual([
      join("notes", "b.md"),
    ]);
  });

  it("显式点名的隐藏文件也能作为搜索起点", async () => {
    const absolute = join(root, ".hidden");
    await expect(listFilesForSearch(absolute, root)).resolves.toEqual([
      ".hidden",
    ]);
  });

  it("不存在的路径照常抛 ENOENT（不吞成空列表）", async () => {
    await expect(
      listFilesForSearch(join(root, "missing.txt"), root),
    ).rejects.toThrow(/ENOENT/);
  });

  it("递归跳过 node_modules：目录本身保留，里面的文件不列", async () => {
    await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(root, "node_modules", "pkg", "index.js"), "x");
    const files = await listFiles(root, root);
    expect(files).toContain("node_modules/");
    expect(files.some((file) => file.includes("pkg"))).toBe(false);
  });
});

// ---------- B24（§14.1 第 20 条）：readOldTextForDiff ----------

describe("readOldTextForDiff —— 读旧文给 diff 用", () => {
  let root: string;

  beforeAll(async () => {
    root = await createFixtureWorkspace();
  });

  afterAll(async () => {
    await destroyFixtureWorkspace(root);
  });

  it("正常文件 ⇒ 返回文件内容", async () => {
    await expect(readOldTextForDiff(join(root, "a.txt"))).resolves.toBe(
      "hello world",
    );
  });

  it("缺文件 ⇒ null（不抛）", async () => {
    await expect(
      readOldTextForDiff(join(root, "b24-no-such.txt")),
    ).resolves.toBeNull();
  });

  it("目录 ⇒ null", async () => {
    await expect(readOldTextForDiff(join(root, "sub"))).resolves.toBeNull();
  });

  it("超字节上限 ⇒ null（不读）", async () => {
    // a.txt 是 11 字节；把上限压到 4 字节即可触发
    await expect(
      readOldTextForDiff(join(root, "a.txt"), 4),
    ).resolves.toBeNull();
  });
});
