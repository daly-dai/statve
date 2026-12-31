"use client";

// ============================================================
// useSessions —— 会话列表 + 当前会话（Phase 2 多会话）
// ============================================================
//
// 页面用它拿 currentId，传给 useAgentRun({ sessionId })：
// 「切换会话」= 换 currentId，聊天区随之加载对应历史。
//
// 行为一览：
//   refresh()  拉会话列表（GET /api/sessions）
//   select(id) 切换当前会话（只改本地 state，数据加载由 useAgentRun 响应）
//   create()   新建空会话并切过去（POST /api/sessions）
//   rename()   重命名（PATCH /api/sessions）
//   remove()   删除会话；删的是当前会话时自动切到列表第一个（DELETE）
//
// 请求全部走 app/services 接口层，本文件不再直接 fetch：
//   listSessions / createSession / renameSession / removeSession
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import {
  listSessions,
  createSession,
  discardEmptySession,
  renameSession,
  removeSession,
} from "@/app/services/sessions";
import { sessionIdFromSearch, withSessionInSearch } from "../session-url";
import { useRunStore } from "../run-store";
import { message } from "@/app/components/ui/message";
import { DEFAULT_SESSION_TITLE } from "@/lib/types";
import { firstMessageTitle } from "@/lib/session-title";

// 类型定义搬到 app/services/sessions/types.ts；
// 这里 re-export 保持组件 import（session-list.tsx）不变
export type { SessionSummary } from "@/app/services/sessions/types";
import type { SessionSummary } from "@/app/services/sessions/types";

export function useSessions() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [currentId, setCurrentId] = useState("");
  // currentId 的同步副本：异步流程（create）await 回来时要判断「用户是否
  // 已经切走」，而 state 在闭包里是旧值 —— 所以每次切换都在这里同步写一份。
  const currentIdRef = useRef("");
  // 同一时刻只允许一次「新建」在路上（防快速连点建出两条空会话）。
  const creatingRef = useRef(false);
  // C67：初值是 **true**。首屏（含服务端渲染的那一版 HTML）在列表回来之前
  // 什么都别画 —— 否则"没有会话"那句话会先出现、被客户端 effect 的 loading 抹掉、
  // 然后又出现（闪三下）。页面用 `stageModeOf` 区分"加载中"与"真的没有会话"。
  const [loading, setLoading] = useState(true);

  /** 切换当前会话（state + 同步副本 + store 的保护位一起写） */
  const showCurrent = useCallback((id: string) => {
    currentIdRef.current = id;
    // C165：清桶/淘汰只认 sessionId；这里只告诉 store「当前看的是谁」，
    // 保护它不被 LRU 淘汰（同步写，不等 React 渲染）。
    useRunStore.getState().noteViewingSession(id);
    setCurrentId(id);
  }, []);

  /** 拉列表；返回最新列表，供 create/remove 决定切到哪 */
  const refresh = useCallback(
    async (signal?: AbortSignal): Promise<SessionSummary[]> => {
      try {
        const data = await listSessions({ signal });
        const list = data.sessions ?? [];
        setSessions(list);
        return list;
      } catch (e) {
        if ((e as Error).name === "AbortError") return []; // 组件卸载导致的取消
        // 其他失败：列表拉取失败不阻塞页面，下次操作会再刷新（显式降级）
        return [];
      }
    },
    [],
  );

  // 挂载：拉列表，默认选中第一个（最近活跃的）
  // AbortController：卸载时 abort() 取消请求，替代手写 cancelled 标志。
  // useEffect 不能直接传 async 函数（会返回 Promise 触发 React 警告），
  // 所以包一层 async load() 再调用——比 .then 链读起来更统一
  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 进 loading 要等 fetch，只能由 effect 驱动；改成派生值要推翻整个 hook 状态模型（重构级改动）→ 见池子 C46
    setLoading(true);
    async function load() {
      const list = await refresh(controller.signal);
      if (controller.signal.aborted) return; // 已卸载，不再 setState
      setLoading(false);
      const fromUrl = sessionIdFromSearch(
        window.location.search,
        list.map((session) => session.id),
      );
      showCurrent(currentIdRef.current || fromUrl || list[0]?.id || "");
    }
    load();
    return () => controller.abort();
  }, [refresh, showCurrent]);

  // 当前会话 → URL `?session=`（刷新 / 后退能回到同一条；非法 id 不写）
  useEffect(() => {
    if (loading) return;
    const next = withSessionInSearch(window.location.search, currentId);
    const url = `${window.location.pathname}${next}${window.location.hash}`;
    window.history.replaceState(null, "", url);
  }, [currentId, loading]);

  // 浏览器后退 / 前进：按 URL 里的 ?session= 切回（只在列表里存在的 id 才算）
  useEffect(() => {
    const onPopState = (): void => {
      const known = sessions.map((session) => session.id);
      const id = sessionIdFromSearch(window.location.search, known);
      showCurrent(id ?? sessions[0]?.id ?? "");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [sessions, showCurrent]);

  const select = useCallback(
    (id: string) => {
      showCurrent(id);
    },
    [showCurrent],
  );

  /**
   * 丢掉一条**空**会话（"建了没用"的那条）。
   *
   * 服务端会再判一次（`?ifEmpty=1`）：如果里面已经有消息，它**一个字节都不删**，
   * 这里拿到 `deleted:false` 就什么都不做 —— 客户端的"空"可能是过期视图。
   * 真删掉时本地立刻去掉那一行，避免"行还在、点进去 404"。
   */
  const discardEmpty = useCallback(async (id: string) => {
    if (!id) return false;
    try {
      const { deleted } = await discardEmptySession(id);
      if (deleted) {
        setSessions((prev) => prev.filter((item) => item.id !== id));
      }
      return deleted;
    } catch {
      return false; // 清理是可选动作，失败不打扰用户
    }
  }, []);

  const create = useCallback(
    async (workspaceId: string, title?: string) => {
      // 创建 = POST 建会话 → 刷新列表 → 切过去。这中间有两个必须防的缝
      // （2026-12-30，浏览器实测出来的）：用户又点了一次「+」（会建出两条），
      // 或用户已经切去了别的会话（完成后被拉回新会话、空会话留在列表里）。
      if (creatingRef.current) return "";
      creatingRef.current = true;
      const startedOn = currentIdRef.current;
      try {
        const data = await createSession(
          title ? { workspaceId, title } : { workspaceId },
        );
        // 先等列表刷新回来，再切 currentId：本文件就是列表的唯一来源；
        // 先切的话页面会有一小段指着「列表里不存在的会话」——空会话卡片
        // 顶部的工作空间名靠它反查，会先消失再出现，卡片高度一跳。
        await refresh();
        if (currentIdRef.current !== startedOn) {
          // 用户已经切走：不要把他拉回新会话；刚建的空会话按规则删掉。
          // 服务端 ?ifEmpty=1 会再确认（万一那边已经有消息就保留）。
          await discardEmpty(data.id);
          return "";
        }
        showCurrent(data.id); // 新建即切换 —— 此时列表里已经有它
        return data.id;
      } catch {
        return "";
      } finally {
        creatingRef.current = false;
      }
    },
    [refresh, discardEmpty, showCurrent],
  );

  const rename = useCallback(
    async (id: string, title: string) => {
      try {
        await renameSession({ id, title });
        await refresh();
        return true;
      } catch (e) {
        message.error(`重命名失败：${(e as Error).message}`);
        return false;
      }
    },
    [refresh],
  );

  /**
   * B15：发出第一条消息的这一刻，侧栏就显示「首句兜底标题」。
   *
   * 服务端 adoptFirstMessageAsTitle 本来就在 run 开头改盘上标题，但会话列表
   * 只在 run 结束时才刷新 —— 不补这一步，首轮回答期间侧栏仍是「新会话」。
   * 只改还有资格被自动命名的行（title 为空或仍是默认名）；后续由 run 结束后的
   * refresh() 用盘上的权威值（可能是模型短标题）覆盖。
   */
  const previewFirstMessageTitle = useCallback((id: string, text: string) => {
    const next = firstMessageTitle(text);
    if (!id || !next) return;
    setSessions((prev) =>
      prev.map((session) => {
        if (session.id !== id) return session;
        const current = session.title?.trim();
        if (current && current !== DEFAULT_SESSION_TITLE) return session;
        return { ...session, title: next };
      }),
    );
  }, []);

  const remove = useCallback(
    async (id: string) => {
      try {
        await removeSession(id);
        // 服务端真的删掉了才清本地运行态（409 时保留桶，别把还在跑的会话从界面抹掉）
        useRunStore.getState().deleteRun(id);
        const list = await refresh();
        // 删的是当前会话 → 切到列表第一个（决策：不自动新建）
        if (currentIdRef.current === id) showCurrent(list[0]?.id ?? "");
        return true;
      } catch (e) {
        // 2026-08-26：原来静默吞错 → 「点了删除没反应」。留警告便于排查
        // （幽灵会话 bug 就是靠它暴露的：审批日志/副本 id 非法 → 400 → 吞掉）
        console.warn("删除会话失败", (e as Error).message, id);
        message.error(`删除会话失败：${(e as Error).message}`);
        return false;
      }
    },
    [refresh, showCurrent],
  );

  return {
    sessions,
    currentId,
    loading,
    refresh,
    select,
    create,
    discardEmpty,
    rename,
    previewFirstMessageTitle,
    remove,
  };
}
