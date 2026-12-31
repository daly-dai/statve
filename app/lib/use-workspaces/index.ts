"use client";

// ============================================================
// useWorkspaces —— 工作空间列表 + 增删改（C51）
// ============================================================
// 页面用它拿 `workspaces`，再和会话列表一起交给 `groupSessions` 分组。
// 全部请求走 app/services/workspaces，本文件不直接 fetch。
//
// 为什么 `create` 返回 workspace 而不只是布尔：新建完要立刻选中它
// （界面上"刚加的空间"应该马上出现并可用），而 list 的刷新是异步的。
//
// C167：四个动作失败统一走 ui/message，不再把错误塞进一个页面级 error 状态
// —— 那个状态原来只在新建时被选文件夹弹框读到，重命名 / 删除 / 打开失败
// 实际是静默的。这里只负责发请求 + 返回结果，提示交给全局 message。
// ============================================================

import { useCallback, useEffect, useState } from "react";
import { message } from "@/app/components/ui/message";
import {
  createWorkspace,
  listWorkspaces,
  openWorkspaceFolder,
  removeWorkspace,
  renameWorkspace,
} from "@/app/services/workspaces";
import type { Workspace } from "@/app/services/workspaces/types";

export type { Workspace } from "@/app/services/workspaces/types";

export function useWorkspaces() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await listWorkspaces({ signal });
      setWorkspaces(data.workspaces ?? []);
      return data.workspaces ?? [];
    } catch (e) {
      if ((e as Error).name === "AbortError") return [];
      // 列表拉不到不阻塞页面（显式降级），下次操作会再刷新
      return [];
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 进 loading 要等 fetch，只能由 effect 驱动；改成派生值要推翻整个 hook 状态模型（重构级改动）→ 见池子 C46
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  /** 登记一个文件夹；失败把服务端那句话原样交给 message（409 的文案是给人看的） */
  const create = useCallback(
    async (path: string): Promise<Workspace | null> => {
      try {
        const data = await createWorkspace({ path });
        await refresh();
        return data.workspace;
      } catch (e) {
        message.error(`添加工作空间失败：${(e as Error).message}`);
        return null;
      }
    },
    [refresh],
  );

  const rename = useCallback(
    async (id: string, title: string) => {
      try {
        await renameWorkspace({ id, title });
        await refresh();
        return true;
      } catch (e) {
        message.error(`重命名工作空间失败：${(e as Error).message}`);
        return false;
      }
    },
    [refresh],
  );

  /** 删记录 + 连带删它名下的会话；返回删掉的会话数（null = 失败） */
  const remove = useCallback(
    async (id: string): Promise<number | null> => {
      try {
        const data = await removeWorkspace(id);
        await refresh();
        return data.deletedSessions;
      } catch (e) {
        message.error(`删除工作空间失败：${(e as Error).message}`);
        return null;
      }
    },
    [refresh],
  );

  /** 在资源管理器里打开；失败信息同样交给 message */
  const open = useCallback(async (id: string) => {
    try {
      await openWorkspaceFolder(id);
      return true;
    } catch (e) {
      message.error(`打开文件夹失败：${(e as Error).message}`);
      return false;
    }
  }, []);

  return { workspaces, refresh, create, rename, remove, open };
}
