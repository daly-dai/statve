"use client";

// ============================================================
// useApprovalMode —— 当前会话自己的审批模式（C27 验收补）
// ============================================================
// 服务端按 sessionId 存模式；这里按会话缓存显示值，切换会话时重新读。
// 模式不写盘：服务重启后所有会话都回 config 默认（沿用原来的运行时语义）。
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { getApprovalMode, setApprovalMode } from "@/app/services/chat";
import type { ApprovalMode } from "@/app/services/chat/types";

export function useApprovalMode(sessionId: string): {
  mode: ApprovalMode;
  onChange: (mode: ApprovalMode) => void;
} {
  const [modes, setModes] = useState<Record<string, ApprovalMode>>({});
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
      void setApprovalMode(target, mode)
        .then(() => {
          if (revision.current !== current) return;
          setModes((prev) => ({ ...prev, [target]: mode }));
        })
        .catch(() => {
          /* 切换失败保持原状 */
        });
    },
    [sessionId],
  );

  return { mode: modes[sessionId] ?? "suggest", onChange };
}
