// ============================================================
// file-search/index.test.ts —— 候选构建 / 打分 / 过滤（C14）
// ============================================================
// 夹具说明（AGENTS 11.5）：路径都取自**本仓库真实文件**——
//   app/components/composer/index.tsx（输入台）
//   app/lib/input-trigger/index.ts（本次新建的纯函数模块）
//   doc/plan/c14-file-mention.md（本项详案）
// 打分要守的行为来自 DSH search.ts:330-354 的阶梯，不是我自己发明的分档。
// ============================================================

import { describe, expect, it } from "vitest";
import type { FileEntry } from ".";
import { buildEntriesFromFiles, filterEntries, scoreEntry } from ".";

const PACKAGE_FILE: FileEntry = { path: "package.json", isDir: false };
const COMPOSER_FILE: FileEntry = {
  path: "app/components/composer/index.tsx",
  isDir: false,
};
const COMPOSER_DIR: FileEntry = {
  path: "app/components/composer",
  isDir: true,
};
const INPUT_TRIGGER: FileEntry = {
  path: "app/lib/input-trigger/index.ts",
  isDir: false,
};

describe("buildEntriesFromFiles —— 目录由路径推导", () => {
  it("一条文件路径带出它的所有祖先目录", () => {
    const entries = buildEntriesFromFiles([
      "app/components/composer/index.tsx",
    ]);
    expect(entries.map((entry) => entry.path)).toEqual([
      "app",
      "app/components",
      "app/components/composer",
      "app/components/composer/index.tsx",
    ]);
    expect(entries.filter((entry) => entry.isDir)).toHaveLength(3);
  });

  it("多个文件共用的目录只出现一次", () => {
    const entries = buildEntriesFromFiles([
      "app/lib/input-trigger/index.ts",
      "app/lib/input-trigger/index.test.ts",
    ]);
    const dirs = entries.filter((entry) => entry.isDir);
    expect(dirs.map((entry) => entry.path)).toEqual([
      "app",
      "app/lib",
      "app/lib/input-trigger",
    ]);
  });

  it("空 query 的基础顺序：层级浅 → 目录优先 → 字典序", () => {
    const entries = buildEntriesFromFiles([
      "package.json",
      "app/components/composer/index.tsx",
    ]);
    expect(entries.map((entry) => entry.path)).toEqual([
      "app",
      "package.json",
      "app/components",
      "app/components/composer",
      "app/components/composer/index.tsx",
    ]);
  });

  it("反斜杠 / 前导 ./ 归一，重复文件去重", () => {
    const entries = buildEntriesFromFiles([
      ".\\src\\a.ts",
      "src/a.ts",
      "/src/b.ts",
    ]);
    const files = entries
      .filter((entry) => !entry.isDir)
      .map((entry) => entry.path);
    expect(files).toEqual(["src/a.ts", "src/b.ts"]);
  });
});

describe("scoreEntry —— DSH 阶梯", () => {
  it("名字精确 1000；目录再 +25", () => {
    expect(scoreEntry(PACKAGE_FILE, "package.json")).toBe(1000);
    expect(scoreEntry(COMPOSER_DIR, "composer")).toBe(1000 + 25);
  });

  it("名字前缀 900 / 名字包含 700", () => {
    expect(scoreEntry(COMPOSER_DIR, "comp")).toBe(900 + 25);
    expect(scoreEntry(COMPOSER_DIR, "poser")).toBe(700 + 25);
  });

  it("只是路径包含 → 500（打 input 命中 input-trigger 那个文件）", () => {
    expect(scoreEntry(INPUT_TRIGGER, "input")).toBe(500);
  });

  it("子序列兜底 → 300 段（打 cpn 也能猜到 composer 那条路径）", () => {
    const score = scoreEntry(COMPOSER_FILE, "cpn");
    expect(score).toBeDefined();
    expect(score).toBeGreaterThanOrEqual(300);
    expect(score).toBeLessThan(500);
  });

  it("完全不命中 → undefined", () => {
    expect(scoreEntry(COMPOSER_FILE, "zzz")).toBeUndefined();
  });

  it("空 query 恒 0（面板刚打开，全部算命中）", () => {
    expect(scoreEntry(COMPOSER_FILE, "")).toBe(0);
  });
});

describe("filterEntries —— 排序、过滤、截断", () => {
  const entries = buildEntriesFromFiles([
    "app/components/composer/index.tsx",
    "app/components/command-menu/index.tsx",
    "app/lib/input-trigger/index.ts",
    "doc/plan/c14-file-mention.md",
    "package.json",
  ]);

  it("大小写不敏感", () => {
    const found = filterEntries(entries, "COMPOSER");
    expect(
      found.some((entry) => entry.path === "app/components/composer"),
    ).toBe(true);
    expect(
      found.some((entry) => entry.path.endsWith("composer/index.tsx")),
    ).toBe(true);
  });

  it("同分时目录优先（composer 目录排在 composer 文件前）", () => {
    const found = filterEntries(entries, "composer");
    const dirIndex = found.findIndex(
      (entry) => entry.path === "app/components/composer",
    );
    const fileIndex = found.findIndex(
      (entry) => entry.path === "app/components/composer/index.tsx",
    );
    expect(dirIndex).toBeGreaterThanOrEqual(0);
    expect(fileIndex).toBeGreaterThan(dirIndex);
  });

  it("含 / 的查询走全路径：src/ 只会命中它下面的条目", () => {
    const found = filterEntries(entries, "app/");
    expect(found.every((entry) => entry.path.startsWith("app"))).toBe(true);
    expect(found.some((entry) => entry.path === "app")).toBe(false);
  });

  it("空 query 截到 20 条，且浅层优先", () => {
    const many = Array.from({ length: 30 }, (_, index) => `f${index}.ts`);
    const found = filterEntries(buildEntriesFromFiles(many), "");
    expect(found).toHaveLength(20);
    expect(found[0]?.path).toBe("f0.ts");
  });

  it("空 query 不再重排：直接按传入顺序截前 N（条目表已由 buildEntriesFromFiles 排好）", () => {
    const unsorted: FileEntry[] = [
      { path: "b.ts", isDir: false },
      { path: "a.ts", isDir: false },
    ];
    expect(filterEntries(unsorted, "", 1).map((entry) => entry.path)).toEqual([
      "b.ts",
    ]);
  });

  it("limit 参数可控（下钻时 UI 可能想再少几条）", () => {
    expect(filterEntries(entries, "", 3)).toHaveLength(3);
  });

  it("不命中的查询返回空数组", () => {
    expect(filterEntries(entries, "zzzzz")).toEqual([]);
  });
});
