"use client";

// ============================================================
// useApprovalMode —— 当前会话自己的权限（审批）状态（C27 / C116 / C146 / C147）
// ============================================================
// 服务端把 { approval, allowedTools } 存在该会话的 settings 快照里（和模型、思考
// 档位一起），刷新 / 重启都还在；这里按会话缓存显示值。
//   - C165：每个会话有自己的 revision（最新一发请求才落盘）；切走时在途的
//     慢响应照样写回它自己的会话，不再因为「现在没在看它」而丢弃；
//     已有缓存的会话切回不重发 GET（只在该会话没有快照时读一次）。
//   - mode：建议 / YOLO / 完全权限 / 禁止（C147 起运行中也能改）
//   - allowedTools：「本次会话允许」过的工具名，工具栏上的撤销 chip 用它
//   - onRevoke：点 chip 的 × → DELETE /api/chat/allowed-tools → 用响应里的名单更新
//   - refresh：重读服务端刚写入的名单（只作用于它发起时的会话）
//   - onApprove：包一层页面给下来的审批回调；A 成功落盘后 refresh，把 chip 点亮
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { message } from "@/app/components/ui/message";
import {
  getApprovalMode,
  revokeAllowedTool,
  setApprovalMode,
} from "@/app/services/chat";
import type { ApprovalMode } from "@/app/services/chat/types";

type ApprovalSnapshot = {
  mode: ApprovalMode;
  allowedTools: string[];
};

type ApproveDecision = { allow: boolean; allowForSession?: boolean };

type RevisionMap = { current: Record<string, number> };

function bumpRevision(store: RevisionMap, sessionId: string): number {
  const next = (store.current[sessionId] ?? 0) + 1;
  store.current[sessionId] = next;
  return next;
}

function isLatest(
  store: RevisionMap,
  sessionId: string,
  revision: number,
): boolean {
  return store.current[sessionId] === revision;
}

export function useApprovalMode(
  sessionId: string,
  approve: (decision: ApproveDecision) => Promise<void>,
): {
  mode: ApprovalMode;
  allowedTools: string[];
  onChange: (mode: ApprovalMode) => void;
  onRevoke: (tool: string) => void;
  onApprove: (decision: ApproveDecision) => void;
  refresh: () => Promise<void>;
} {
  const [snapshots, setSnapshots] = useState<Record<string, ApprovalSnapshot>>(
    {},
  );
  const snapshotsRef = useRef<Record<string, ApprovalSnapshot>>({});
  // C165：每会话一个 revision（同一会话内「最新的读写赢」，跨会话互不影响）
  const revisions = useRef<Record<string, number>>({});

  const storeSnapshot = useCallback(
    (target: string, snapshot: ApprovalSnapshot) => {
      const next = { ...snapshotsRef.current, [target]: snapshot };
      snapshotsRef.current = next;
      setSnapshots(next);
    },
    [],
  );

  useEffect(() => {
    if (!sessionId) return;
    // 已有缓存：切回直接显示，不重发 GET；只有当前会话的快照缺席时才读
    if (snapshotsRef.current[sessionId]) return;
    const target = sessionId;
    const current = bumpRevision(revisions, target);
    getApprovalMode(target)
      .then((result) => {
        if (!isLatest(revisions, target, current)) return;
        storeSnapshot(target, {
          mode: result.mode,
          allowedTools: result.allowedTools,
        });
      })
      .catch(() => {
        /* 接口失败保持默认 suggest / 空名单；下次切到它时再试 */
      });
    // 没有 cleanup：切走后旧会话的响应仍写它自己的快照（C165）
  }, [sessionId, storeSnapshot]);

  const onChange = useCallback(
    (mode: ApprovalMode) => {
      const target = sessionId;
      const current = bumpRevision(revisions, target);
      void setApprovalMode(target, mode)
        .then((result) => {
          if (!isLatest(revisions, target, current)) return;
          storeSnapshot(target, {
            mode: result.mode,
            allowedTools: result.allowedTools,
          });
        })
        .catch((error: unknown) => {
          if (!isLatest(revisions, target, current)) return;
          message.error(
            `切换权限模式失败：${error instanceof Error ? error.message : String(error)}`,
          );
        });
    },
    [sessionId, storeSnapshot],
  );

  const refresh = useCallback(async (): Promise<void> => {
    if (!sessionId) return;
    const target = sessionId;
    const current = bumpRevision(revisions, target);
    try {
      const result = await getApprovalMode(target);
      if (!isLatest(revisions, target, current)) return;
      storeSnapshot(target, {
        mode: result.mode,
        allowedTools: result.allowedTools,
      });
    } catch (error) {
      if (!isLatest(revisions, target, current)) return;
      message.error(
        `刷新权限状态失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }, [sessionId, storeSnapshot]);

  const onRevoke = useCallback(
    (tool: string) => {
      const target = sessionId;
      const current = bumpRevision(revisions, target);
      void revokeAllowedTool(target, tool)
        .then((result) => {
          if (!isLatest(revisions, target, current)) return;
          const existing = snapshotsRef.current[target];
          if (!existing) return;
          storeSnapshot(target, {
            ...existing,
            allowedTools: result.allowedTools,
          });
        })
        .catch((error: unknown) => {
          if (!isLatest(revisions, target, current)) return;
          message.error(
            `撤销允许失败：${error instanceof Error ? error.message : String(error)}`,
          );
        });
    },
    [sessionId, storeSnapshot],
  );

  const onApprove = useCallback(
    (decision: ApproveDecision) => {
      void approve(decision).then(() => {
        if (decision.allowForSession) void refresh();
      });
    },
    [approve, refresh],
  );

  return {
    mode: snapshots[sessionId]?.mode ?? "suggest",
    allowedTools: snapshots[sessionId]?.allowedTools ?? [],
    onChange,
    onRevoke,
    onApprove,
    refresh,
  };
}
