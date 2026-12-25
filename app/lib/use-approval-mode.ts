"use client";

// ============================================================
// useApprovalMode —— 当前会话自己的权限（审批）状态（C27 / C116 / C146 / C147）
// ============================================================
// 服务端把 { approval, allowedTools } 存在该会话的 settings 快照里（和模型、思考
// 档位一起），刷新 / 重启都还在；这里按会话缓存显示值，切换会话时重新读。
//   - mode：建议 / YOLO / 完全权限 / 禁止（C147 起运行中也能改）
//   - allowedTools：「本次会话允许」过的工具名，工具栏上的撤销 chip 用它
//   - onRevoke：点 chip 的 × → DELETE /api/chat/allowed-tools → 用响应里的名单更新
//   - refresh：重读服务端刚写入的名单
//   - onApprove：包一层页面给下来的审批回调；A 成功落盘后 refresh，把 chip 点亮
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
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
  error: string;
} {
  const [snapshots, setSnapshots] = useState<Record<string, ApprovalSnapshot>>(
    {},
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  // 每次读 / 写自增：切走或刚改完时，较慢的旧 GET 不能把新值盖回去
  const revision = useRef(0);

  useEffect(() => {
    if (!sessionId) return undefined;
    const target = sessionId;
    const current = ++revision.current;
    getApprovalMode(target)
      .then((result) => {
        if (revision.current !== current) return;
        setSnapshots((prev) => ({
          ...prev,
          [target]: { mode: result.mode, allowedTools: result.allowedTools },
        }));
        setErrors((prev) => (prev[target] ? { ...prev, [target]: "" } : prev));
      })
      .catch(() => {
        /* 接口失败保持默认 suggest / 空名单 */
      });
    return () => {
      revision.current += 1;
    };
  }, [sessionId]);

  const onChange = useCallback(
    (mode: ApprovalMode) => {
      const target = sessionId;
      const current = ++revision.current;
      setErrors((prev) => (prev[target] ? { ...prev, [target]: "" } : prev));
      void setApprovalMode(target, mode)
        .then((result) => {
          if (revision.current !== current) return;
          setSnapshots((prev) => ({
            ...prev,
            [target]: {
              mode: result.mode,
              allowedTools: result.allowedTools,
            },
          }));
        })
        .catch((error: unknown) => {
          if (revision.current !== current) return;
          const message =
            error instanceof Error ? error.message : String(error);
          setErrors((prev) => ({ ...prev, [target]: message }));
        });
    },
    [sessionId],
  );

  const refresh = useCallback(async (): Promise<void> => {
    if (!sessionId) return;
    const target = sessionId;
    const current = ++revision.current;
    try {
      const result = await getApprovalMode(target);
      if (revision.current !== current) return;
      setSnapshots((prev) => ({
        ...prev,
        [target]: { mode: result.mode, allowedTools: result.allowedTools },
      }));
      setErrors((prev) => (prev[target] ? { ...prev, [target]: "" } : prev));
    } catch (error) {
      if (revision.current !== current) return;
      const message = error instanceof Error ? error.message : String(error);
      setErrors((prev) => ({ ...prev, [target]: message }));
    }
  }, [sessionId]);

  const onRevoke = useCallback(
    (tool: string) => {
      const target = sessionId;
      const current = ++revision.current;
      setErrors((prev) => (prev[target] ? { ...prev, [target]: "" } : prev));
      void revokeAllowedTool(target, tool)
        .then((result) => {
          if (revision.current !== current) return;
          setSnapshots((prev) => {
            const existing = prev[target];
            if (!existing) return prev;
            return {
              ...prev,
              [target]: { ...existing, allowedTools: result.allowedTools },
            };
          });
        })
        .catch((error: unknown) => {
          if (revision.current !== current) return;
          const message =
            error instanceof Error ? error.message : String(error);
          setErrors((prev) => ({ ...prev, [target]: message }));
        });
    },
    [sessionId],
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
    error: errors[sessionId] ?? "",
  };
}
