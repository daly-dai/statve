// ============================================================
// file-search —— 文件候选的构建、打分、过滤（2026-12-14 · C14）
// ============================================================
// 为什么是纯函数模块（AGENTS 11.9）：这些全是「数组 → 数组」的数据变换，
// 不含 React 状态、不碰文件系统 ⇒ 住 app/lib/，node 可单测。
// 真正读盘（git ls-files / BFS）在 app/api/file-search/_lib/listing，本模块只吃路径。
//
// 抄谁（2026-12-14 实读快照）：
//   · 打分阶梯 ← DSH `packages/context/file-reference-local/src/search.ts:330-354`
//     （名精确 1000 > 前缀 900 > 包含 700 > 路径包含 500 > 子序列 300+；目录 +25；
//      同分依次按目录优先 → 路径更短 → 字典序）。
//   · 目录由文件路径前缀推导 ← pi-web `lib/file-fuzzy.ts:59-76`。
//   · 结果上限 20 ← 三家一致（DSH 20 / codex 引擎 20 / pi-web 20）。
//
// 明确不做：不在这里读 .gitignore（那是 listing 的活，git 场景交给 git ls-files）。
// ============================================================

export type FileEntry = {
  /** 工作区相对路径，POSIX 分隔符，无前导 `/` */
  path: string;
  isDir: boolean;
};

/** 面板一次给多少条（三家一致；再多就要靠用户继续输入收敛） */
export const FILE_SEARCH_LIMIT = 20;

/** 命中档位：数值只用于排序，不对外暴露语义 */
const SCORE_EXACT_NAME = 1000;
const SCORE_NAME_PREFIX = 900;
const SCORE_NAME_INCLUDES = 700;
const SCORE_PATH_INCLUDES = 500;
const SCORE_SUBSEQUENCE_BASE = 300;
/** 子序列的间隙预算：越分散越不像用户要找的 */
const SUBSEQUENCE_GAP_BUDGET = 20;
const DIRECTORY_BONUS = 25;

/**
 * 从服务端的扁平文件清单构建条目：
 * - 目录由路径前缀推导（索引只回文件也能下钻）；
 * - 去重、归一成 POSIX 相对路径；
 * - 基础顺序 = 层级浅优先 → 字典序（空 query 时就是「根目录附近」）。
 */
export function buildEntriesFromFiles(files: readonly string[]): FileEntry[] {
  const dirs = new Set<string>();
  const entries: FileEntry[] = [];
  const seen = new Set<string>();

  for (const raw of files) {
    const path = normalizePath(raw);
    if (path === "" || seen.has(path)) continue;
    seen.add(path);
    entries.push({ path, isDir: false });

    let slash = path.indexOf("/");
    while (slash !== -1) {
      dirs.add(path.slice(0, slash));
      slash = path.indexOf("/", slash + 1);
    }
  }

  for (const dir of dirs) {
    entries.push({ path: dir, isDir: true });
  }
  entries.sort(compareBaseOrder);
  return entries;
}

/**
 * 给一个条目打分。`query` 必须是**已小写**的输入。
 * 返回 `undefined` = 不命中（调用方据此过滤）。
 */
export function scoreEntry(
  entry: FileEntry,
  lowerQuery: string,
): number | undefined {
  if (lowerQuery === "") return 0;

  const path = entry.path.toLowerCase();
  const slash = path.lastIndexOf("/");
  const name = slash === -1 ? path : path.slice(slash + 1);
  const directoryBonus = entry.isDir ? DIRECTORY_BONUS : 0;

  if (name === lowerQuery) return SCORE_EXACT_NAME + directoryBonus;
  if (name.startsWith(lowerQuery)) return SCORE_NAME_PREFIX + directoryBonus;
  if (name.includes(lowerQuery)) return SCORE_NAME_INCLUDES + directoryBonus;
  if (path.includes(lowerQuery)) return SCORE_PATH_INCLUDES + directoryBonus;

  const subsequence = subsequenceScore(path, lowerQuery);
  return subsequence === undefined
    ? undefined
    : SCORE_SUBSEQUENCE_BASE + subsequence + directoryBonus;
}

/**
 * 过滤 + 排序 + 截断。
 *
 * 空 query 也走同一套排序（层级浅 → 字典序），这样「刚打 @」看到的是
 * 根目录附近与短路径，而不是整棵树里最深的随机文件。
 */
export function filterEntries(
  entries: readonly FileEntry[],
  query: string,
  limit: number = FILE_SEARCH_LIMIT,
): FileEntry[] {
  const lowerQuery = query.trim().toLowerCase();
  if (lowerQuery === "") {
    // 调用方传的是 buildEntriesFromFiles 的输出（已按「层级浅 → 目录 → 字典序」
    // 排好）；这里只截前 N 条。裸 @ 不再每次重排几万条（DSH 规模实测 26ms → ~0）。
    return entries.slice(0, limit);
  }

  const scored: Array<{ entry: FileEntry; score: number }> = [];
  for (const entry of entries) {
    const score = scoreEntry(entry, lowerQuery);
    if (score !== undefined) scored.push({ entry, score });
  }
  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.entry.isDir !== b.entry.isDir) return a.entry.isDir ? -1 : 1;
    const depth = pathDepth(a.entry.path) - pathDepth(b.entry.path);
    if (depth !== 0) return depth;
    return comparePath(a.entry.path, b.entry.path);
  });
  return scored.slice(0, limit).map((item) => item.entry);
}

function subsequenceScore(path: string, needle: string): number | undefined {
  let needleIndex = 0;
  let firstMatch = -1;
  let lastMatch = -1;

  for (let index = 0; index < path.length; index += 1) {
    if (path[index] !== needle[needleIndex]) continue;
    if (firstMatch === -1) firstMatch = index;
    lastMatch = index;
    needleIndex += 1;
    if (needleIndex === needle.length) break;
  }
  if (needleIndex < needle.length) return undefined;

  const span = lastMatch - firstMatch + 1;
  const gaps = span - needle.length;
  return Math.max(0, SUBSEQUENCE_GAP_BUDGET - gaps);
}

function compareBaseOrder(a: FileEntry, b: FileEntry): number {
  const depth = pathDepth(a.path) - pathDepth(b.path);
  if (depth !== 0) return depth;
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
  return comparePath(a.path, b.path);
}

function pathDepth(path: string): number {
  let depth = 0;
  for (const char of path) if (char === "/") depth += 1;
  return depth;
}

/** 不依赖 locale 的字典序（测试要可复现；比 localeCompare 更适合路径） */
function comparePath(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function normalizePath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/gu, "/")
    .replace(/^\.\//u, "")
    .replace(/^\/+/u, "")
    .replace(/\/+$/u, "");
}
