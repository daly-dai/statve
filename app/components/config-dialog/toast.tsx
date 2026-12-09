"use client";

// ============================================================
// lib 侧没有 toast —— 它是**界面**（antd message 那个形状）
// ============================================================
// 为什么单独一个文件：配置弹框已经 490 行（`max-lines` 500），把 toast 的
// 计时 / 暂停 / 堆叠塞进去会立刻撞线，而且它是**可复用**的（以后别的页也要提示）。
//
// 关键行为（用户 2026-12-09 选的方案 C）：
//   · 成功 2.5s 自动消失；失败 8s —— 但**悬停或展开「看三段证据」时暂停计时**，
//     移开 / 收起后按**剩余时间**继续。失败的 toast 是给"看证据"用的，读数期间不该被抽走。
//   · 手动 ✕ 随时可关。
//   · 多条纵向叠在视口顶部居中；同屏最多 3 条（再多的先挤掉最旧的）。
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./toast.module.css";

export type ToastKind = "ok" | "bad";

/** 发起一条 toast 时给的东西（时长由 kind 决定，调用方不用管） */
export type ToastInput = {
  kind: ToastKind;
  /** 第一行：结论（`「weather」已连上` / `「weather-bad」连接失败：卡在起进程`） */
  title: string;
  /** 第二行：细节（`6 把工具 · 1.2s` / `试的命令：…`） */
  detail?: string;
  /** 失败时的三段证据；放 `<details>` 里，展开会暂停计时 */
  evidence?: string;
};

type Toast = ToastInput & { id: number; durationMs: number };

/** 给渲染层看的形状（`dismiss` 由 hook 提供） */
export type ToastStackProps = {
  toasts: Toast[];
  onDismiss: (id: number) => void;
};

/** 成功 / 失败各自的自动消失时长（ms） */
const DURATION_OK_MS = 2_500;
const DURATION_BAD_MS = 8_000;

/** 同屏最多几条（多了把最旧的挤掉，避免糊满整屏） */
const MAX_TOASTS = 3;

export type UseToasts = {
  toasts: Toast[];
  push: (input: ToastInput) => void;
  dismiss: (id: number) => void;
};

export function useToasts(): UseToasts {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const push = useCallback((input: ToastInput) => {
    const id = nextId.current;
    nextId.current += 1;
    const durationMs = input.kind === "bad" ? DURATION_BAD_MS : DURATION_OK_MS;
    setToasts((previous) => [
      ...previous.slice(-(MAX_TOASTS - 1)),
      { ...input, id, durationMs },
    ]);
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  return { toasts, push, dismiss };
}

export function ToastStack(input: ToastStackProps) {
  if (input.toasts.length === 0) return null;
  return (
    <div className={styles.layer} aria-live="polite" aria-atomic="false">
      {input.toasts.map((toast) => (
        <ToastItem
          key={toast.id}
          toast={toast}
          onClose={() => input.onDismiss(toast.id)}
        />
      ))}
    </div>
  );
}

/**
 * 一条 toast。
 *
 * 计时的实现要点：**剩余时间**存在 ref 里（不是重新开始计时）——
 * 悬停 2 秒再移开，应该只剩 0.5 秒，而不是又满 2.5 秒。
 */
function ToastItem(input: { toast: Toast; onClose: () => void }) {
  const { toast, onClose } = input;
  const [paused, setPaused] = useState(false);
  const remainingMs = useRef(toast.durationMs);
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (paused) return undefined;
    // 暂停期间的时间**不算**：每次恢复都从"剩余"重新起算
    startedAt.current = Date.now();
    timer.current = setTimeout(() => {
      onClose();
    }, remainingMs.current);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [paused, onClose]);

  const pause = (): void => {
    if (paused) return;
    const elapsed = Date.now() - startedAt.current;
    remainingMs.current = Math.max(0, remainingMs.current - elapsed);
    setPaused(true);
  };

  const resume = (): void => {
    if (!paused) return;
    setPaused(false);
  };

  const isBad = toast.kind === "bad";

  return (
    <div
      className={styles.toast}
      data-kind={toast.kind}
      role={isBad ? "alert" : "status"}
      // 悬停暂停（antd `message` 也是这套）；键盘用户移到 ✕ 上也算"在读它"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
    >
      <span className={styles.icon} aria-hidden="true">
        {isBad ? "✕" : "✓"}
      </span>
      <span className={styles.body}>
        <span className={styles.title}>{toast.title}</span>
        {toast.detail ? (
          <span className={styles.detail}>{toast.detail}</span>
        ) : null}
        {toast.evidence ? (
          <details
            className={styles.evidenceWrap}
            // 展开证据 = 用户正在读 ⇒ 暂停计时（收起后按剩余时间继续）
            onToggle={(event) => {
              if (event.currentTarget.open) pause();
              else resume();
            }}
          >
            <summary>看三段证据</summary>
            <pre className={styles.evidence}>{toast.evidence}</pre>
          </details>
        ) : null}
      </span>
      <button
        type="button"
        className={styles.close}
        aria-label="关闭提示"
        onClick={onClose}
      >
        ✕
      </button>
    </div>
  );
}
