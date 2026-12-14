// ============================================================
// listing/index.test.ts —— 工作区清单（C14 · P2）
// ============================================================
// 夹具说明（AGENTS 11.5）：临时目录里造的是**真实会出现的结构**——
//   · node_modules / dist 是「巨型目录混进搜索范围」那个老坑（C14 详案 08-27 实测）；
//   · 9 层嵌套用来锁「深度上限」；.gitignore + ignored.log 用来锁 git 语义；
//   · 缓存用例锁「同一 cwd 10 秒内不重扫」——面板每敲一个字都会问一次。
// 每个用例用独立 mkdtemp，并清进程内缓存，避免互相污染。
// ============================================================

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  listWorkspaceFiles,
  loadWorkspaceIndex,
  resetFileListingCache,
} from ".";

const createdDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "statve-file-search-"));
  createdDirs.push(dir);
  return dir;
}

function gitAvailable(): boolean {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const GIT_AVAILABLE = gitAvailable();

beforeEach(() => {
  resetFileListingCache();
});

afterAll(async () => {
  for (const dir of createdDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("listWorkspaceFiles —— 非 git 回退（BFS）", () => {
  it("列出源码、排除 node_modules/dist、限制深度、不解析 .gitignore", async () => {
    const dir = await makeTempDir();
    await writeFile(join(dir, "a.ts"), "");
    await writeFile(join(dir, ".gitignore"), "ignored.log\n");
    await writeFile(join(dir, "ignored.log"), "");

    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "b.ts"), "");

    await mkdir(join(dir, "node_modules", "dep"), { recursive: true });
    await writeFile(join(dir, "node_modules", "dep", "x.js"), "");

    await mkdir(join(dir, "dist"), { recursive: true });
    await writeFile(join(dir, "dist", "y.js"), "");

    const deepDir = join(
      dir,
      "d1",
      "d2",
      "d3",
      "d4",
      "d5",
      "d6",
      "d7",
      "d8",
      "d9",
    );
    await mkdir(deepDir, { recursive: true });
    await writeFile(join(deepDir, "deep.ts"), "");

    const listing = await listWorkspaceFiles(dir);
    const files = new Set(listing.files);

    expect(files.has("a.ts")).toBe(true);
    expect(files.has("src/b.ts")).toBe(true);
    // 非 git 路径不解析 .gitignore：被忽略的文件仍会出现（详案里写明的差异）
    expect(files.has("ignored.log")).toBe(true);
    expect(files.has("node_modules/dep/x.js")).toBe(false);
    expect(files.has("dist/y.js")).toBe(false);
    // 超过 8 层的文件不进来
    expect(files.has("d1/d2/d3/d4/d5/d6/d7/d8/d9/deep.ts")).toBe(false);
    expect(listing.truncated).toBe(false);
  });

  it("根目录不可读 → 抛错（交给路由回 500，不静默给空清单）", async () => {
    const dir = await makeTempDir();
    await expect(
      listWorkspaceFiles(join(dir, "does-not-exist")),
    ).rejects.toThrow(/不可读/u);
  });
});

describe("listWorkspaceFiles —— 缓存", () => {
  it("同一 cwd 10 秒内不重扫；手动清缓存后能看到新文件", async () => {
    const dir = await makeTempDir();
    await writeFile(join(dir, "a.ts"), "");

    const first = await listWorkspaceFiles(dir);
    expect(first.files).toEqual(["a.ts"]);

    await writeFile(join(dir, "b.ts"), "");
    const cached = await listWorkspaceFiles(dir);
    expect(cached.files).toEqual(["a.ts"]);

    resetFileListingCache();
    const refreshed = await listWorkspaceFiles(dir);
    expect(new Set(refreshed.files)).toEqual(new Set(["a.ts", "b.ts"]));
  });
});

describe("loadWorkspaceIndex —— 派生条目表缓存", () => {
  it("条目表与 files 同一份缓存：第二次返回同一个数组（不重建）", async () => {
    const dir = await makeTempDir();
    await writeFile(join(dir, "a.ts"), "");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "b.ts"), "");

    const first = await loadWorkspaceIndex(dir);
    const second = await loadWorkspaceIndex(dir);

    expect(second.entries).toBe(first.entries);
    expect(first.entries.map((entry) => entry.path)).toEqual([
      "src",
      "a.ts",
      "src/b.ts",
    ]);
    expect(first.truncated).toBe(false);
  });
});

describe("listWorkspaceFiles —— git 仓库", () => {
  it.skipIf(!GIT_AVAILABLE)(
    "用 git ls-files：尊重 .gitignore，未跟踪但未忽略的文件也在",
    async () => {
      const dir = await makeTempDir();
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });

      await writeFile(join(dir, ".gitignore"), "ignored.log\n");
      await writeFile(join(dir, "tracked.ts"), "");
      await writeFile(join(dir, "untracked.ts"), "");
      await writeFile(join(dir, "ignored.log"), "");

      const listing = await listWorkspaceFiles(dir);
      const files = new Set(listing.files);

      expect(files.has("tracked.ts")).toBe(true);
      expect(files.has("untracked.ts")).toBe(true);
      expect(files.has(".gitignore")).toBe(true);
      expect(files.has("ignored.log")).toBe(false);
    },
  );
});
