"use client";

// ============================================================
// ConnectionNotice —— 输入框上方的「连接中断 / 正在重连」提示（C27 · N6）
// ============================================================
// 形态来自 2026-12-21 用户确认的静态 demo：
//   - 重连中：转圈 + 「连接中断，正在重连…」+ 第 N / 4 次
//   - 重试用尽：虚线圈 + 「连接已中断」+ 无法确认… + 「重试连接」
// 放在输入框正上方（Composer 内部、consoleFrame 之前），不占正文顶部。
// ============================================================

import { Button } from "@/app/components/ui/button";
import styles from "./index.module.css";

export type ConnectionState = {
  reconnecting: boolean;
  attempt: number;
  disconnected: boolean;
  maxAttempts: number;
  onRetry: () => void | Promise<void>;
};

export function ConnectionNotice({ state }: { state: ConnectionState }) {
  if (!state.disconnected && !(state.reconnecting && state.attempt > 0)) {
    return null;
  }

  if (state.disconnected) {
    return (
      <div className={styles.notice} role="status" aria-live="polite">
        <span className={styles.offlineMark} aria-hidden="true" />
        <span className={styles.copy}>
          <strong>连接已中断</strong>
          <span className={styles.sub}>
            无法确认这轮 run 是否还在服务端继续。已重试 {state.maxAttempts} 次。
          </span>
        </span>
        <Button
          variant="default"
          className={styles.retry}
          onClick={() => void state.onRetry()}
        >
          重试连接
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.notice} role="status" aria-live="polite">
      <div className={styles.row}>
        <span className={styles.spin} aria-hidden="true" />
        <span className={styles.text}>连接中断，正在重连…</span>
        <span className={styles.count}>
          第 {state.attempt} / {state.maxAttempts} 次
        </span>
      </div>
    </div>
  );
}
