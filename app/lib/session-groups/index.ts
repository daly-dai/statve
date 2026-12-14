// ============================================================
// 会话分组（C49）—— 纯函数，node 可测
// ============================================================
// 输入：会话列表（每条带 cwd）+ 工作空间记录表。
// 输出：按工作空间分好的组。**不做任何请求、不持有状态** —— 所以它是
// `app/lib/` 里的纯函数，而不是 hook（第 11.9 条的分界）。
//
// 归属判据：会话头里的 `cwd` 与记录的 `path` 相等（注册表不存会话，
// 也不另存 workspaceId —— 少一个会漂的字段）。
//
// ⚠️ 注册表里**没有被任何会话引用的工作空间也要出现**（空组）：用户刚建的
// 空工作空间必须看得见，否则"先建空间、再开会话"这条路上第一个人会以为没建成。

import type { Workspace } from "@/lib/workspace";

/** 每组默认先渲染几条（详案 4.4 规则 7） */
export const INITIAL_VISIBLE_SESSIONS = 5;

/** 点一次「展开其余 N 个」多露几条（C104，用户 2026-12-14 定） */
export const EXPAND_STEP = 10;

/** 分组只依赖这三个字段：传进来的对象原样保留（title / preview 都跟着走） */
export type GroupableSession = {
  id: string;
  updatedAt: number;
  cwd: string;
};

export type SessionGroup<T extends GroupableSession> = {
  /** 工作空间的 canonical 路径 */
  key: string;
  title: string;
  /** 每个组都对应一条真实记录（不再有"未登记"这种没有记录的分组） */
  workspaceId: string;
  sessions: T[];
};

/**
 * 按工作空间分组。
 * 组顺序 = 工作空间记录的 `updatedAt` 倒序（最近动过的排前面）；
 * 组内按会话 `updatedAt` 倒序。
 */
export function groupSessions<T extends GroupableSession>(
  sessions: T[],
  workspaces: Workspace[],
): SessionGroup<T>[] {
  const byPath = new Map(
    workspaces.map((workspace) => [workspace.path, workspace]),
  );
  const buckets = new Map<string, T[]>();

  for (const session of sessions) {
    // 匹配不到记录的会话**丢弃**（见文件头：bootstrap 保证这种状态不该存在）
    const workspace = byPath.get(session.cwd);
    if (workspace === undefined) continue;
    const bucket = buckets.get(workspace.path) ?? [];
    bucket.push(session);
    buckets.set(workspace.path, bucket);
  }

  return [...workspaces]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((workspace) => ({
      key: workspace.path,
      title: workspace.title,
      workspaceId: workspace.id,
      sessions: sortByUpdatedDesc(buckets.get(workspace.path) ?? []),
    }));
}

/**
 * 点一次「展开」之后露到第几条：**每次 +10**，封顶到总数。
 * 已经是全部（`current >= total`）就原样返回 —— 那时按钮已经变成「收起」了，
 * 但函数保持幂等，免得"多调一次就出负数"。
 */
export function nextVisibleCount(current: number, total: number): number {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeCurrent = Number.isFinite(current)
    ? Math.max(0, Math.floor(current))
    : INITIAL_VISIBLE_SESSIONS;
  if (safeCurrent >= safeTotal) return safeTotal;
  return Math.min(safeTotal, safeCurrent + EXPAND_STEP);
}

/**
 * 折叠：给定"露到第几条"，算可见列表与剩余数。
 *
 * 两处夹取（界面因此不需要自己兜底）：
 *   · 少于默认值 ⇒ 按 `INITIAL_VISIBLE_SESSIONS` 算（界面不该能传更小）；
 *   · 超过总数 ⇒ 按总数算（删掉会话之后会撞到）。
 */
export function foldGroup<T>(
  sessions: T[],
  visibleCount: number = INITIAL_VISIBLE_SESSIONS,
): { visible: T[]; hiddenCount: number } {
  if (sessions.length <= INITIAL_VISIBLE_SESSIONS) {
    return { visible: sessions, hiddenCount: 0 };
  }
  const wanted = Number.isFinite(visibleCount)
    ? Math.floor(visibleCount)
    : INITIAL_VISIBLE_SESSIONS;
  const limit = Math.min(
    sessions.length,
    Math.max(wanted, INITIAL_VISIBLE_SESSIONS),
  );
  return {
    visible: sessions.slice(0, limit),
    hiddenCount: sessions.length - limit,
  };
}

function sortByUpdatedDesc<T extends GroupableSession>(sessions: T[]): T[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt);
}
