// ============================================================
// session-view —— 把一个会话的轨迹读成「轨迹 tab 要的视图」（C96）
// ============================================================
// 为什么在服务端：原始事件流很大（代表会话 4.87 MiB → 折叠结果 0.12 MiB），
// 折叠又是纯函数，搬到这里做，浏览器只收记录 + 大纲 + run 元信息。
//
// 缓存：按「文件」存每个 run 单独折出来的 TraceFold（最多留 8 个会话目录）。
// 命中条件 = bytes 与 runIndex 都没变 ⇒ 不再 readTrace / parse / fold。
// live 时每 2 秒来一次，通常只有正在跑的那个 run 字节数在变；
// 已结束的 run 大小不变，直接复用缓存。
// （foldTrace 每个 run 的状态都会重置，所以单个 run 的结果可以独立缓存，再用 mergeFolds 拼。）
// ============================================================

import {
  listTraceFiles,
  readTrace,
  readTraceMeta,
  type TraceMeta,
} from "@/lib";
import { foldTrace, mergeFolds, type TraceFold } from "@/app/lib/trace-steps";

export type TraceView = {
  runs: TraceMeta[];
  fold: TraceFold;
};

type CachedRun = {
  bytes: number;
  runIndex: number;
  fold: TraceFold;
};

/** 会话目录 → （trace 文件路径 → 该 run 的折叠结果） */
const sessionCaches = new Map<string, Map<string, CachedRun>>();

/** 最多留几个会话的折叠缓存；Map 的插入顺序就是「最近用过」的顺序 */
const MAX_SESSIONS = 8;

/** 只给测试用：清空进程内缓存（正常请求不调用） */
export function clearTraceViewCache(): void {
  sessionCaches.clear();
}

export async function loadTraceView(
  sessionDirPath: string,
): Promise<TraceView> {
  const files = await listTraceFiles(sessionDirPath);
  const metas = await Promise.all(files.map((file) => readTraceMeta(file)));
  const valid = files.flatMap((file, index) => {
    const meta = metas[index];
    return meta ? [{ file, meta }] : [];
  });

  const previous = sessionCaches.get(sessionDirPath);
  const next = new Map<string, CachedRun>();
  const folds = await Promise.all(
    valid.map(async ({ file, meta }, runIndex) => {
      const cached = reusableFold({ previous, file, meta, runIndex });
      if (cached) {
        next.set(file, cached);
        return cached.fold;
      }
      const entries = await readTrace(file);
      const fold = foldTrace([{ runIndex, entries }]);
      next.set(file, { bytes: meta.bytes, runIndex, fold });
      return fold;
    }),
  );

  remember(sessionDirPath, next);
  return {
    runs: valid.map((item) => item.meta),
    fold: mergeFolds(folds),
  };
}

/** 这个 run 的折叠结果还能不能直接用：字节数没变、它在会话里的序号也没变 */
function reusableFold(params: {
  previous: Map<string, CachedRun> | undefined;
  file: string;
  meta: TraceMeta;
  runIndex: number;
}): CachedRun | undefined {
  const cached = params.previous?.get(params.file);
  if (!cached) return undefined;
  if (cached.bytes !== params.meta.bytes) return undefined;
  if (cached.runIndex !== params.runIndex) return undefined;
  return cached;
}

function remember(sessionDirPath: string, cache: Map<string, CachedRun>): void {
  // 先删再加：让它排到「最近用过」的末尾
  sessionCaches.delete(sessionDirPath);
  sessionCaches.set(sessionDirPath, cache);
  while (sessionCaches.size > MAX_SESSIONS) {
    const oldest = sessionCaches.keys().next().value;
    if (oldest === undefined) break;
    sessionCaches.delete(oldest);
  }
}
