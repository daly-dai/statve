"use client";

// ============================================================
// useFileCandidates —— @ 面板的文件候选（C14）
// ============================================================
// 从 use-input-trigger 里拆出来，只为一件事：把「请求 / debounce / abort /
// stale-while-revalidate」这团副作用关在一个小 hook 里（AGENTS 11.9 ①：
// 状态与副作用才住 hook；数据变换在 app/lib/file-search）。
//
// 三条行为（详案 5.5）：
//   · 150ms 防抖；新 query 先 abort 上一条；
//   · loading 时**保留旧候选**（不闪空），另给 UI 一个 loading 提示；
//   · 换会话立刻不显示旧会话的路径（stale 只允许跨 query，不允许跨工作空间）。
// ============================================================

import { useEffect, useMemo, useState } from "react";
import type { FileEntry } from "@/app/lib/file-search";

const DEBOUNCE_MS = 150;

type UseFileCandidatesOptions = {
  sessionId: string;
  /** 当前 `@` token 的 query；null = 面板没开 / 不是文件触发 */
  query: string | null;
};

type FileCandidates = {
  entries: FileEntry[];
  /** 请求在飞 */
  loading: boolean;
  /** 当前 query 还没有落地（debounce 中 / 请求中） */
  pending: boolean;
  failed: boolean;
};

export function useFileCandidates({
  sessionId,
  query,
}: UseFileCandidatesOptions): FileCandidates {
  const [data, setData] = useState<{
    sessionId: string;
    entries: FileEntry[];
  }>({ sessionId: "", entries: [] });
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const fetchKey = query === null ? null : `${sessionId}\u0000${query}`;
  const entries = useMemo(
    () => (data.sessionId === sessionId ? data.entries : []),
    [data, sessionId],
  );
  const pending = fetchKey !== null && settledKey !== fetchKey && !failed;

  useEffect(() => {
    if (query === null || sessionId === "") return undefined;

    const controller = new AbortController();
    const key = `${sessionId}\u0000${query}`;
    const timer = setTimeout(() => {
      setLoading(true);
      setFailed(false);
      const params = new URLSearchParams({ sessionId, q: query });
      fetch(`/api/file-search?${params.toString()}`, {
        signal: controller.signal,
      })
        .then((response) => {
          if (!response.ok) {
            throw new Error(`搜索失败：${response.status}`);
          }
          return response.json() as Promise<{ matches?: FileEntry[] }>;
        })
        .then((payload) => {
          if (controller.signal.aborted) return;
          setData({ sessionId, entries: payload.matches ?? [] });
          setSettledKey(key);
          setLoading(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setFailed(true);
          setSettledKey(key);
          setLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, sessionId]);

  return { entries, loading, pending, failed };
}
