"use client";

// ============================================================
// 会话列表 —— 左侧栏：按工作空间分组（C49 + C51）
// ============================================================
// 本组件只回答"侧栏长什么样"，数据与操作全部由页面传入（不自己发请求）：
//
//   groups            已经分好组的会话（app/lib/session-groups 的纯函数算的）
//   onSelect/...      会话级动作
//   onCreateSession   在**某个**工作空间里新建会话（组头 ＋）
//   onCreateWorkspace 打开"选文件夹"对话框（侧栏头部 ＋）
//   onStartRenameWorkspace / onDeleteWorkspace / onOpenWorkspaceFolder
//
// 行内状态（重命名草稿、待删除会话）**单点持有在这里**：同一时刻只允许一行在
// 编辑或删除。组级状态（折叠、先 5 条）也在这里，因为它是"每组各一份"的集合，
// 放在组组件里会让"刷新后记住"这类需求无处安放（现在：不记住，刷新回默认）。
// ============================================================

import { useMemo, useRef, useState } from "react";
import type { SessionSummary } from "../../lib/use-sessions";
import type { Workspace } from "../../lib/use-workspaces";
import {
  foldGroup,
  INITIAL_VISIBLE_SESSIONS,
  nextVisibleCount,
  type SessionGroup,
} from "../../lib/session-groups";
import { SessionRow } from "./session-row";
import { WorkspaceGroup } from "../workspace-group";
import { FolderPlusIcon } from "../ui/icons";
import { Button } from "../ui/button";
import { Modal } from "../ui/modal";
import { useSelectionPill } from "@/app/lib/motion/use-selection-pill";
import { useMinuteNow } from "@/app/lib/use-minute-now";
import styles from "./session-list.module.css";

type SessionListProps = {
  groups: SessionGroup<SessionSummary>[];
  workspaces: Workspace[];
  currentId: string;
  onSelect: (id: string) => void;
  onCreateSession: (workspaceId: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onCreateWorkspace: () => void;
  onRenameWorkspace: (workspace: Workspace, title: string) => void;
  onOpenWorkspaceFolder: (workspace: Workspace) => void;
  onDeleteWorkspace: (workspace: Workspace) => void;
};

export function SessionList({
  groups,
  workspaces,
  currentId,
  onSelect,
  onCreateSession,
  onRename,
  onDelete,
  onCreateWorkspace,
  onRenameWorkspace,
  onOpenWorkspaceFolder,
  onDeleteWorkspace,
}: SessionListProps) {
  // C144：相对时间（「2小时 / 3天」）每 60 秒共用一次心跳；全列表只订阅一个时钟
  const now = useMinuteNow();
  // 行内重命名：editingId 是正在编辑的会话，draft 是输入框草稿
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  // 待删除的会话（居中确认弹框；null = 没打开）
  const [pendingDelete, setPendingDelete] = useState<SessionSummary | null>(
    null,
  );
  // 弹框打开时默认聚焦「取消」：和旧的确认弹框同款，回车不会误删
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  // 待删除的工作空间（居中确认弹框；null = 没打开）
  const [pendingWorkspaceDelete, setPendingWorkspaceDelete] =
    useState<Workspace | null>(null);
  const cancelWorkspaceDeleteRef = useRef<HTMLButtonElement>(null);

  // 工作空间级：折叠整组的 key 集合、组内"露到第几条"（C104）
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const [visibleCounts, setVisibleCounts] = useState<Map<string, number>>(
    () => new Map(),
  );
  // 正在改名的工作空间；待删除工作空间在 pendingWorkspaceDelete（C167）
  const [renamingWorkspaceId, setRenamingWorkspaceId] = useState<string | null>(
    null,
  );
  const [workspaceDraft, setWorkspaceDraft] = useState("");
  // C106：当前会话白卡片（绝对定位）的弹簧跟随；rowRef 只在当前行上
  const listRef = useRef<HTMLDivElement>(null);
  const currentRowRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  useSelectionPill({
    containerRef: listRef,
    rowRef: currentRowRef,
    pillRef,
  });

  const byId = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace])),
    [workspaces],
  );

  function toggleCollapsed(key: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** 多露 10 条（每次点击；封顶在纯函数里） */
  function showMore(key: string, total: number) {
    setVisibleCounts((prev) => {
      const next = new Map(prev);
      next.set(
        key,
        nextVisibleCount(prev.get(key) ?? INITIAL_VISIBLE_SESSIONS, total),
      );
      return next;
    });
  }

  /** 收起 = 删掉这一组的档位 ⇒ 回到默认 5 条（少存一个"5"这种事实） */
  function collapseSessions(key: string) {
    setVisibleCounts((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
  }

  function startRename(session: SessionSummary) {
    setEditingId(session.id);
    setDraft(session.title ?? "");
  }

  function cancelRename() {
    setEditingId(null);
    setDraft("");
  }

  function commitRename() {
    if (editingId && draft.trim()) onRename(editingId, draft.trim());
    cancelRename();
  }

  // C106：当前会话被折叠 / 被「先 5 条」折掉时，白卡片跟着隐藏（行不在了就没有可量的目标）
  const currentGroup = groups.find((group) =>
    group.sessions.some((session) => session.id === currentId),
  );
  const currentGroupCollapsed = currentGroup
    ? collapsedGroups.has(currentGroup.key)
    : true;
  const currentFoldedOut = currentGroup
    ? !foldGroup(
        currentGroup.sessions,
        visibleCounts.get(currentGroup.key) ?? INITIAL_VISIBLE_SESSIONS,
      ).visible.some((session) => session.id === currentId)
    : false;
  const pillHidden = currentGroupCollapsed || currentFoldedOut;
  // 确认弹框要说清会连带删掉几个会话（数据来自当前这一组的真实条数）
  const pendingWorkspaceCount = pendingWorkspaceDelete
    ? (groups.find((group) => group.workspaceId === pendingWorkspaceDelete.id)
        ?.sessions.length ?? 0)
    : 0;

  return (
    <>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarHead}>
          <span className={styles.sidebarTitle}>工作空间</span>
          <button
            className={styles.sidebarAdd}
            type="button"
            title="新增工作空间（选一个文件夹）"
            aria-label="新增工作空间"
            onClick={onCreateWorkspace}
          >
            <FolderPlusIcon size={16} />
          </button>
        </div>

        <div className={styles.sessionList} ref={listRef}>
          <div
            ref={pillRef}
            className={styles.highlight}
            data-hidden={pillHidden ? "true" : undefined}
            aria-hidden="true"
          />
          {groups.length === 0 ? (
            <p className={styles.sessionEmpty}>
              还没有工作空间。点右上角 ＋
              选一个文件夹，它会成为你的第一个工作空间。
            </p>
          ) : (
            groups.map((group) => {
              const workspace = byId.get(group.workspaceId);
              if (!workspace) return null; // 理论上不会：组就是从记录算出来的
              const folded = foldGroup(
                group.sessions,
                visibleCounts.get(group.key) ?? INITIAL_VISIBLE_SESSIONS,
              );

              return (
                <WorkspaceGroup
                  key={group.key}
                  title={group.title}
                  count={group.sessions.length}
                  collapsed={collapsedGroups.has(group.key)}
                  onToggleCollapse={() => toggleCollapsed(group.key)}
                  hiddenCount={folded.hiddenCount}
                  onShowMore={() => showMore(group.key, group.sessions.length)}
                  onCollapseSessions={() => collapseSessions(group.key)}
                  onCreateSession={() => onCreateSession(workspace.id)}
                  onStartRename={() => {
                    setRenamingWorkspaceId(workspace.id);
                    setWorkspaceDraft(workspace.title);
                  }}
                  onOpenFolder={() => onOpenWorkspaceFolder(workspace)}
                  onDelete={() => setPendingWorkspaceDelete(workspace)}
                  renaming={renamingWorkspaceId === workspace.id}
                  draft={workspaceDraft}
                  onDraftChange={setWorkspaceDraft}
                  onCommitRename={() => {
                    const title = workspaceDraft.trim();
                    // 改名落地交给页面（它调 PATCH 并刷新列表）；空名字等于取消
                    if (title) onRenameWorkspace(workspace, title);
                    setRenamingWorkspaceId(null);
                  }}
                  onCancelRename={() => setRenamingWorkspaceId(null)}
                >
                  {folded.visible.map((session) => (
                    <SessionRow
                      key={session.id}
                      session={session}
                      now={now}
                      rowRef={
                        session.id === currentId ? currentRowRef : undefined
                      }
                      current={session.id === currentId}
                      editing={session.id === editingId}
                      draft={draft}
                      onSelect={() => onSelect(session.id)}
                      onStartRename={() => startRename(session)}
                      onRenameDraft={setDraft}
                      onCommitRename={commitRename}
                      onCancelRename={cancelRename}
                      onRequestDelete={() => setPendingDelete(session)}
                    />
                  ))}
                </WorkspaceGroup>
              );
            })
          )}
        </div>
      </aside>
      <Modal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        size="confirm"
        initialFocusRef={cancelDeleteRef}
        title={
          pendingDelete
            ? `删除会话「${pendingDelete.title ?? pendingDelete.preview ?? "新会话"}」？`
            : ""
        }
        footer={
          <div className={styles.confirmFooter}>
            <Button
              ref={cancelDeleteRef}
              variant="default"
              onClick={() => setPendingDelete(null)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              danger
              onClick={() => {
                if (!pendingDelete) return;
                onDelete(pendingDelete.id);
                setPendingDelete(null);
              }}
            >
              删除
            </Button>
          </div>
        }
      >
        <p className={styles.confirmCopy}>
          删除后不可恢复。该会话的全部消息与轨迹会一起删除。
        </p>
      </Modal>
      {/* C167：删除工作空间从行内确认条改成居中弹框 —— 与删除会话同一种确认形态 */}
      <Modal
        open={pendingWorkspaceDelete !== null}
        onClose={() => setPendingWorkspaceDelete(null)}
        size="confirm"
        initialFocusRef={cancelWorkspaceDeleteRef}
        title={
          pendingWorkspaceDelete
            ? `删除工作空间「${pendingWorkspaceDelete.title}」？`
            : ""
        }
        footer={
          <div className={styles.confirmFooter}>
            <Button
              ref={cancelWorkspaceDeleteRef}
              variant="default"
              onClick={() => setPendingWorkspaceDelete(null)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              danger
              onClick={() => {
                if (!pendingWorkspaceDelete) return;
                onDeleteWorkspace(pendingWorkspaceDelete);
                setPendingWorkspaceDelete(null);
              }}
            >
              删除
            </Button>
          </div>
        }
      >
        <p className={styles.confirmCopy}>
          会连它名下的 {pendingWorkspaceCount} 个会话一起删除，不可恢复。
        </p>
      </Modal>
    </>
  );
}
