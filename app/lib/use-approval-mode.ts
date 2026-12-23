"use client";

// ============================================================
// useApprovalMode —— 当前会话自己的权限（审批）模式（C27 验收补 / C116 持久化）
// ============================================================
// 服务端把模式存在该会话的 settings 快照里（和模型、思考档位一起），
// 刷新 / 重启都还在；这里按会话缓存显示值，切换会话时重新读。
// C116：切换失败不再静默 —— 暴露 error（409 时就是服务端的「运行中不能切换…」）。
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { getApprovalMode, setApprovalMode } from "@/app/services/chat";
import type { ApprovalMode } from "@/app/services/chat/types";

export function useApprovalMode(sessionId: string): {
  mode: ApprovalMode;
  onChange: (mode: ApprovalMode) => void;
  error: string;
} {
  const [modes, setModes] = useState<Record<string, ApprovalMode>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // 每次读 / 写自增：切走或刚改完时，较慢的旧 GET 不能把新值盖回去
  const revision = useRef(0);

  useEffect(() => {
    if (!sessionId) return undefined;
    const current = ++revision.current;
    getApprovalMode(sessionId)
      .then((result) => {
        if (revision.current !== current) return;
        setModes((prev) =>
          prev[sessionId] === result.mode
            ? prev
            : { ...prev, [sessionId]: result.mode },
        );
        setErrors((prev) =>
          prev[sessionId] ? { ...prev, [sessionId]: "" } : prev,
        );
      })
      .catch(() => {
        /* 接口失败保持默认 suggest */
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
        .then(() => {
          if (revision.current !== current) return;
          setModes((prev) => ({ ...prev, [target]: mode }));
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

  return {
    mode: modes[sessionId] ?? "suggest",
    onChange,
    error: errors[sessionId] ?? "",
  };
}
