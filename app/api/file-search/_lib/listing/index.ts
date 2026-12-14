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

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const GIT_MAX_ENTRIES = 200_000;
const WALK_MAX_ENTRIES = 50_000;
const WALK_MAX_DEPTH = 8;
const CACHE_TTL_MS = 10_000;
const CACHE_MAX_CWDS = 20;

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

type CacheEntry = FileListing & { expiresAt: number };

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
  const cache = getCache();
  const now = Date.now();
  const cached = cache.get(cwd);
  if (cached !== undefined && cached.expiresAt > now) {
    return { files: cached.files, truncated: cached.truncated };
  }

  const listing = (await listWithGit(cwd)) ?? (await listWithWalk(cwd));
  pruneCache(cache, now);
  if (cache.size >= CACHE_MAX_CWDS) {
    const oldest = cache.keys().next();
    if (oldest.done !== true) cache.delete(oldest.value);
  }
  cache.set(cwd, { ...listing, expiresAt: now + CACHE_TTL_MS });
  return listing;
}

/** 测试用：清掉进程内缓存（生产不调用） */
export function resetFileListingCache(): void {
  getCache().clear();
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
