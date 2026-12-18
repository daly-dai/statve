// ============================================================
// use-traces —— 加载某个会话的轨迹（A3；C96 改成服务端折叠）
// ============================================================
// 为什么是 hook（AGENTS 11.9）：它有状态 + 绑定的副作用（拉取 + 运行中轮询，
// 带清理）——纯数据变换那部分在 `app/lib/trace-steps`。
//
// C96：一次 GET /api/traces?sessionId= 就拿到整份视图（run 元信息 +
// 折叠好的记录/大纲）。折叠在服务端做（app/api/traces/_lib/session-view），
// 浏览器不再解析原始事件、也不再自己 foldTrace。
// 服务端按 run 缓存折叠结果：live 轮询时只有字节数变了的 run 会重读/重折。
//
// 轮询单飞：上一次请求**结束后**才排下一个 2 秒定时器，不会「上一次还没回来、
// 下一次又发出去」。run 结束（live=true→false）时 effect 重跑，补一次最终读取。
// ============================================================

import { useEffect, useState } from "react";
import type { TraceMeta } from "@/lib/trace";
import { fetchTraceView } from "@/app/services/chat";
import type { TraceFold } from "@/app/lib/trace-steps";

const LIVE_POLL_MS = 2_000;

const EMPTY_FOLD: TraceFold = {
  records: [],
  outline: { turns: [], steps: 0, errors: [] },
};

export type TracesState = {
  /** 与 fold 里的 runIndex 一一对应（下标即 runIndex） */
  runs: TraceMeta[];
  fold: TraceFold;
  loading: boolean;
  error?: string;
};

export function useTraces(
  sessionId: string,
  options: { enabled: boolean; live: boolean },
): TracesState {
  const [runs, setRuns] = useState<TraceMeta[]>([]);
  const [fold, setFold] = useState<TraceFold>(EMPTY_FOLD);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();

  // 只在真正需要时拉：没打开轨迹 tab（enabled=false）就不发请求
  const { enabled, live } = options;

  useEffect(() => {
    if (!enabled) return undefined;

    const controller = new AbortController();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load() {
      setLoading(true);
      try {
        const view = await fetchTraceView(sessionId, {
          signal: controller.signal,
        });
        if (cancelled) return;
        setRuns(view.runs);
        setFold(view.fold);
        setError(undefined);
      } catch (e) {
        // 卸载 / 切会话 / 切 live 导致的 abort 不是错误——静默退出
        if (cancelled) return;
        setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
      // 单飞：这次请求结束了才排下一次；卸载时 cleanup 会清掉定时器
      if (!cancelled && live) {
        timer = setTimeout(() => void load(), LIVE_POLL_MS);
      }
    }

    void load();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [sessionId, enabled, live]);

  return { runs, fold, loading, error };
}
