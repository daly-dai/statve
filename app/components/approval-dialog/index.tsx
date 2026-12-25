"use client";

// ============================================================
// 审批卡片 —— 写/改/删工具 + bash 的人工确认（Phase 3）
// ============================================================
// 布局抄 Reasonix 的确认卡片（internal/serve/index.html）：
//   嵌在底部决策区（不打断，像一条待办卡片），不是居中弹框——
//   header（警告图标 + 标题）→ subject（工具 + 参数代码块）→
//   actions（按钮带快捷键徽标，键盘可操作）。
//
// 2026-12-25（C146）：用户改拍恢复「本次会话允许」——
//   允许(Y)       放行这一次
//   本次会话允许(A) 这个聊天里以后同名工具不再问（写进会话 settings；带撤销 chip）
//   拒绝(N)       拦截这次调用
// danger（越界）卡不出现 A：越界只能按 Y 放行这一次；A 的快捷键同样只在非越界时认。
//
// 快捷键：Y / A / N（Esc = 拒绝；A 只对非越界卡生效）。输入框聚焦时不响应（不抢用户的输入）。
// ============================================================

import { useEffect } from "react";
import type { ToolApprovalRequest } from "../../lib/use-agent-run";
import { isEditableTarget, isPlainKey } from "../../lib/keys";
import { AlertTriangleIcon } from "../ui/icons";
import styles from "./approval-dialog.module.css";

/** 用户对一次确认的决定：允许这一次 / 本次会话允许 / 拒绝 */
export type ApprovalDecision = {
  allow: boolean;
  allowForSession?: boolean;
};

type ApprovalDialogProps = {
  request: ToolApprovalRequest | null;
  onApprove: (decision: ApprovalDecision) => void;
};

export function ApprovalDialog({ request, onApprove }: ApprovalDialogProps) {
  const outside = request?.danger?.kind === "outside-workspace";
  // 键盘快捷键（抄 Reasonix：卡片出现期间 Y/N 可操作；
  // 输入框/文本域聚焦时不抢键——用户可能在打字）
  useEffect(() => {
    if (!request) return undefined;
    const onKey = (e: KeyboardEvent) => {
      // 前置判定提炼到 app/lib/keys.ts（纯函数层，可单测）：
      // 修饰键组合让路、焦点在编辑区让路（用户在打字，不抢键）
      if (!isPlainKey(e)) return;
      if (isEditableTarget(e.target as HTMLElement | null)) return;
      const k = e.key.toLowerCase();
      if (k === "y") {
        e.preventDefault();
        onApprove({ allow: true });
      } else if (k === "a" && !outside) {
        e.preventDefault();
        onApprove({ allow: true, allowForSession: true });
      } else if (k === "n" || k === "escape") {
        e.preventDefault();
        onApprove({ allow: false });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [request, onApprove, outside]);

  if (!request) return null;

  // bash 工具：把命令从 JSON 壳里提取出来单独渲染（大字、代码样式），
  // 其他工具才渲染完整 JSON——命令是"要执行的动作"，值得单独看
  const isBash = request.toolName === "bash";
  // 越界（C55）：显示绝对路径、换危险配色、说清"只对这几条路径生效一次"
  const targets = request.danger?.targets ?? [];
  const bashCommand =
    isBash && typeof request.args.command === "string"
      ? request.args.command
      : "";

  return (
    <div
      className={
        outside
          ? `${styles.approvalCard} ${styles.danger}`
          : styles.approvalCard
      }
      role="alertdialog"
      aria-modal="false"
    >
      <div className={styles.approvalHeader}>
        <AlertTriangleIcon className={styles.approvalIcon} size={18} />
        <span className={styles.approvalTitle}>
          {outside ? "越界操作，需要确认" : "需要人工确认"}
        </span>
      </div>

      <div className={styles.approvalSubject}>
        <span className={styles.approvalTool}>{request.toolName}</span>
        {bashCommand ? (
          <pre className={styles.approvalCommand}>{bashCommand}</pre>
        ) : (
          <pre className={styles.approvalArgs}>
            {JSON.stringify(request.args, null, 2)}
          </pre>
        )}
      </div>

      {outside ? (
        <div className={styles.dangerNote}>
          <p className={styles.dangerLead}>
            这次调用要碰<strong>工作空间之外</strong>
            的东西。批准只对下面这些路径生效一次。
          </p>
          <ul className={styles.dangerTargets}>
            {targets.map((target) => (
              <li key={target}>{target}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className={styles.approvalActions}>
        <button
          className={`${styles.approvalBtn} ${styles.approvalAllow}`}
          type="button"
          onClick={() => onApprove({ allow: true })}
        >
          <span className={styles.approvalKey}>Y</span>
          {outside ? "仍要执行" : "允许"}
        </button>
        {!outside && (
          <button
            className={`${styles.approvalBtn} ${styles.approvalRun}`}
            type="button"
            onClick={() => onApprove({ allow: true, allowForSession: true })}
          >
            <span className={styles.approvalKey}>A</span>
            本次会话允许{" "}
            <span className={styles.inlineTool}>{request.toolName}</span>
          </button>
        )}
        <button
          className={`${styles.approvalBtn} ${styles.approvalDeny}`}
          type="button"
          onClick={() => onApprove({ allow: false })}
        >
          <span className={styles.approvalKey}>N</span>
          拒绝
        </button>
      </div>

      {!outside && (
        <p className={styles.scopeNote}>
          <span className={styles.scopeA} aria-hidden="true">
            A
          </span>
          <span>
            <strong>
              本次会话允许{" "}
              <span className={styles.inlineTool}>{request.toolName}</span>
            </strong>
            ：
            {isBash
              ? "这个聊天里以后调用 bash 都直接执行，不再弹确认卡（按工具名，不只这一条命令；新开消息也不问）。输入台上会出现 bash · 本次会话已允许 ×，点 × 撤销。bash 可执行任意命令，也能访问工作空间之外。"
              : `这个聊天里以后调用任何 ${request.toolName} 都不再确认（按工具名，不只这一个参数）。输入台上会出现可撤销的标签。`}
          </span>
        </p>
      )}

      <p className={styles.approvalHint}>
        {outside
          ? "越界操作只能按 Y 放行这一次；「本次会话允许」不适用于越界。"
          : `Y 只放行这一次；下次调用 ${request.toolName} 还会问。要整个会话都不问，选 A。`}
      </p>
    </div>
  );
}
