"use client";

// ============================================================
// useModelPickerCache —— 模型选择器的按会话缓存（C165）
// ============================================================
// 每个 sessionId 各存一份模型清单（groups / current / reasoning）。
// token 是页面的配置刷新号 refreshToken：它一变，所有旧 token 的缓存都
// 当作没有，当前会话重新 GET，别的会话下次切到时再取。
// 慢响应只在 token 没变时落盘，且只写它发起时的会话——切走不会把它
// 当成新会话的数据。
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { getModelsPicker } from "@/app/services/models";
import type { ModelsPickerDto } from "@/app/services/models/types";

type PickerEntry = {
  /** 拉取时的配置刷新号；和当前 refreshToken 不同 = 这份缓存已过期 */
  token: number;
  loading: boolean;
  data: ModelsPickerDto | null;
  error: string;
};

export type ModelPickerCache = {
  data: ModelsPickerDto | null;
  loading: boolean;
  error: string;
  /** 当前会话没有可用缓存时重试一次（由 UI 在打开 / 失败后调） */
  retry: () => void;
  /** 选择成功后就地改这一份缓存（只认它发起时的 token） */
  updateData: (
    id: string,
    token: number,
    update: (data: ModelsPickerDto) => ModelsPickerDto,
  ) => void;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useModelPickerCache(
  sessionId: string,
  refreshToken: number,
): ModelPickerCache {
  const [entries, setEntries] = useState<Record<string, PickerEntry>>({});
  const entriesRef = useRef<Record<string, PickerEntry>>({});

  const startEntry = useCallback((id: string, token: number) => {
    const next = {
      ...entriesRef.current,
      [id]: { token, loading: true, data: null, error: "" },
    };
    entriesRef.current = next;
    setEntries(next);
  }, []);

  const commitEntry = useCallback(
    (input: {
      id: string;
      token: number;
      data: ModelsPickerDto | null;
      error: string;
    }) => {
      const { id, token, data, error } = input;
      const existing = entriesRef.current[id];
      // refreshToken 变了（更新的配置）：旧请求的结果不覆盖新缓存
      if (existing?.token !== token) return;
      const next = {
        ...entriesRef.current,
        [id]: { token, loading: false, data, error },
      };
      entriesRef.current = next;
      setEntries(next);
    },
    [],
  );

  const load = useCallback(
    async (id: string, token: number) => {
      startEntry(id, token);
      try {
        const next = await getModelsPicker(id);
        commitEntry({ id, token, data: next, error: "" });
      } catch (error) {
        commitEntry({
          id,
          token,
          data: null,
          error: messageOf(error),
        });
      }
    },
    [startEntry, commitEntry],
  );

  useEffect(() => {
    if (!sessionId) return undefined;
    const existing = entriesRef.current[sessionId];
    if (existing?.token === refreshToken) return undefined;
    void load(sessionId, refreshToken);
    return undefined;
  }, [sessionId, refreshToken, load]);

  const validEntry =
    entries[sessionId]?.token === refreshToken ? entries[sessionId] : undefined;

  const retry = useCallback(() => {
    void load(sessionId, refreshToken);
  }, [load, sessionId, refreshToken]);

  const updateData = useCallback(
    (
      id: string,
      token: number,
      update: (data: ModelsPickerDto) => ModelsPickerDto,
    ) => {
      const entry = entriesRef.current[id];
      if (!entry || entry.token !== token || !entry.data) return;
      const next = {
        ...entriesRef.current,
        [id]: { ...entry, data: update(entry.data) },
      };
      entriesRef.current = next;
      setEntries(next);
    },
    [],
  );

  return {
    data: validEntry?.data ?? null,
    loading: validEntry?.loading ?? true,
    error: validEntry?.error ?? "",
    retry,
    updateData,
  };
}
