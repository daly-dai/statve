// ============================================================
// listing —— 把一个工作区目录列成「相对路径清单」（C14 · P2）
// ============================================================
// 为什么在服务端：cwd 只能由服务端按 sessionId 反查（DSH 的信任模型），
// 浏览器不能自报目录；忽略规则也应该和 git / 盘上真实状态一致。
//
// 两条路（抄 pi-web `app/api/file-index/route.ts:53-101`）：
//   1. 先试 `git ls-files --cached --others --exclude-standard -z`
//      ⇒ 天然尊重 .gitignore（含未被跟踪但未忽略的文件）；
//   2. 不是 git 仓库 / 没有 git ⇒ BFS 回退：排除构建与依赖目录、限深度与条目数。
//
// 缓存（pi-web 同款）：按 cwd 缓存 10 秒、最多 20 个目录。面板每敲一个字都要
// 问一次清单，没有缓存就会反复走整棵树。
// ============================================================

import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildEntriesFromFiles, type FileEntry } from "@/app/lib/file-search";

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const GIT_MAX_ENTRIES = 200_000;
const WALK_MAX_ENTRIES = 50_000;
const WALK_MAX_DEPTH = 8;
const CACHE_TTL_MS = 10_000;
/** 同时缓存几个工作空间：16G 机器上 5 个 DSH 级仓库 ≈ 90MB，够用且不浪费 */
const CACHE_MAX_CWDS = 5;

/** 没有任何生态拿这些名字当源码目录（DSH `search.ts:31-47` 的取舍，取常用子集） */
const EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".venv",
  "__pycache__",
  "target",
]);

export type FileListing = {
  /** 工作区相对路径，POSIX 分隔符 */
  files: string[];
  /** 是否触到硬上限（UI 可据此提示「结果可能不全」） */
  truncated: boolean;
};

type CacheEntry = FileListing & {
  expiresAt: number;
  /** 懒构建：只在第一次需要条目（含目录推导 + 排序）时算一次 */
  entries?: FileEntry[];
};

/** 同一个 cwd 的并发请求共用一次遍历（避免双击/多标签同时打进来时重复 spawn git） */
const inflight = new Map<string, Promise<CacheEntry>>();

declare global {
  var __statveFileListingCache: Map<string, CacheEntry> | undefined;
}

type WalkItem = { abs: string; rel: string; depth: number };

/**
 * 列出 `cwd` 下的文件（相对路径）。命中缓存则直接返回，不重新遍历。
 *
 * 抛错 = 根目录本身不可读（那是真异常，调用方应回 500）；子目录不可读只丢
 * 它自己的候选（见 walk）。
 */
export async function listWorkspaceFiles(cwd: string): Promise<FileListing> {
  const entry = await getOrLoadListing(cwd);
  return { files: entry.files, truncated: entry.truncated };
}

export type WorkspaceIndex = {
  entries: FileEntry[];
  truncated: boolean;
};

/**
 * 与 `listWorkspaceFiles` 共享同一份缓存，额外缓存**派生条目表**
 * （目录推导 + 基础排序），并带回「是否触到上限」。
 *
 * 为什么：DSH 规模（约 2.5 万文件）实测构建约 94ms —— 暖缓存下每次按键都重建
 * 会明显卡；缓存后暖请求只剩过滤（约 26ms）。条目表跟着 files 一起过期，
 * 不会出现“文件已删、目录还在”的第二份真相。
 */
export async function loadWorkspaceIndex(cwd: string): Promise<WorkspaceIndex> {
  const entry = await getOrLoadListing(cwd);
  if (entry.entries === undefined) {
    entry.entries = buildEntriesFromFiles(entry.files);
  }
  return { entries: entry.entries, truncated: entry.truncated };
}

async function getOrLoadListing(cwd: string): Promise<CacheEntry> {
  const cache = getCache();
  const now = Date.now();
  const cached = cache.get(cwd);
  if (cached !== undefined && cached.expiresAt > now) return cached;

  const pending = inflight.get(cwd);
  if (pending !== undefined) return pending;

  const task = loadListing(cwd)
    .then((listing) => {
      const stamp = Date.now();
      const entry: CacheEntry = {
        ...listing,
        expiresAt: stamp + CACHE_TTL_MS,
      };
      cache.set(cwd, entry);
      enforceCapacity(cache, stamp);
      return entry;
    })
    .finally(() => {
      inflight.delete(cwd);
    });
  inflight.set(cwd, task);
  return task;
}

async function loadListing(cwd: string): Promise<FileListing> {
  return (await listWithGit(cwd)) ?? (await listWithWalk(cwd));
}

/** 先清过期的，再按插入顺序淘汰最老的，保证缓存不超过上限 */
function enforceCapacity(cache: Map<string, CacheEntry>, now: number): void {
  pruneCache(cache, now);
  while (cache.size > CACHE_MAX_CWDS) {
    const oldest = cache.keys().next();
    if (oldest.done === true) break;
    cache.delete(oldest.value);
  }
}

/** 测试用：清掉进程内缓存（生产不调用） */
export function resetFileListingCache(): void {
  getCache().clear();
  inflight.clear();
}

async function listWithGit(cwd: string): Promise<FileListing | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      [
        "-C",
        cwd,
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
      ],
      {
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        encoding: "utf8",
        windowsHide: true,
      },
    );
    const files = stdout.split("\0").filter((path) => path !== "");
    if (files.length > GIT_MAX_ENTRIES) {
      return { files: files.slice(0, GIT_MAX_ENTRIES), truncated: true };
    }
    return { files, truncated: false };
  } catch {
    // 不是 git 仓库 / 机器上没有 git —— 交给 BFS 回退
    return null;
  }
}

async function listWithWalk(cwd: string): Promise<FileListing> {
  const files: string[] = [];
  const queue: WalkItem[] = [{ abs: cwd, rel: "", depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;

    let dirents: Dirent[];
    try {
      dirents = await readdir(current.abs, { withFileTypes: true });
    } catch {
      if (current.rel === "") throw new Error(`工作区目录不可读：${cwd}`);
      continue;
    }

    for (const dirent of dirents) {
      if (files.length >= WALK_MAX_ENTRIES) {
        return { files, truncated: true };
      }
      visitWalkEntry({ dirent, current, files, queue });
    }
  }
  return { files, truncated: false };
}

/**
 * 处理一个目录项（拆出来只为把嵌套压到 max-depth 以内）。
 *
 * 软链接可能是环、也可能指到工作区外：V1 一律不跟（DSH 的 walker 里也有对应取舍）。
 */
function visitWalkEntry(input: {
  dirent: Dirent;
  current: WalkItem;
  files: string[];
  queue: WalkItem[];
}): void {
  const { dirent, current, files, queue } = input;
  if (dirent.isSymbolicLink()) return;

  const rel =
    current.rel === "" ? dirent.name : `${current.rel}/${dirent.name}`;
  if (dirent.isDirectory()) {
    if (EXCLUDED_DIRS.has(dirent.name)) return;
    if (current.depth + 1 > WALK_MAX_DEPTH) return;
    queue.push({
      abs: join(current.abs, dirent.name),
      rel,
      depth: current.depth + 1,
    });
    return;
  }
  if (!dirent.isFile()) return;
  if (EXCLUDED_DIRS.has(dirent.name)) return;
  files.push(rel);
}

function getCache(): Map<string, CacheEntry> {
  if (globalThis.__statveFileListingCache === undefined) {
    globalThis.__statveFileListingCache = new Map();
  }
  return globalThis.__statveFileListingCache;
}

function pruneCache(cache: Map<string, CacheEntry>, now: number): void {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
}
