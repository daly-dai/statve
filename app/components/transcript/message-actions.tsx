"use client";

// ============================================================
// MessageActions —— 消息底部那一行：时间 + 复制（C103）
// ============================================================
// 职责一句话：**一条消息底部的一簇读数与动作** —— 用户侧「时间 32 复制」贴右，
// 回答侧「复制 32 时间」贴左；两者**一起**在悬停这条消息时才现身。
//
// 尺寸抄 C61（`answer-actions` 的前身）与 pi-web：22px 高 / 11px 图标 / ✓ 1.5s；
// 命中区按 `--hit: 34px` 的判据用 ::before 撑到 32（视觉 22，点得到 32）。
//
// ⚠️ "悬停这条消息才现身"那条规则住在父组件（`transcript/index.module.css`），
// 因为它选的是 `.promptMsg` / `.answerMsg`；这里只挂 `data-role="message-actions"`
// 让父级能选中（CSS Modules 会哈希类名，跨文件写类名指不到 —— 这条坑拆组件时踩过）。
//
// ⚠️ 与 pi-web 的三处**故意不同**（用户 2026-12-14 定的，别当成抄错）：
//   ① 用户行的顺序相反（pi-web 是复制在左、时间在右）
//   ② 时间不常驻，跟复制一起 hover 才现
//   ③ 间距是 32（pi-web 是 8），且整簇贴自己那一侧、不两边对齐
// ============================================================

import { useState } from "react";
import { CheckIcon, CopyIcon } from "../ui/icons";
import { formatMessageTime } from "../../lib/transcript";
import styles from "./message-actions.module.css";

export function MessageActions({
  text,
  at,
  side,
}: {
  /** 要复制的内容：用户 = 这句话原文；模型 = 回答的 markdown 原文 */
  text: string;
  /** 这一侧的时刻（`undefined` / 非法 = 不渲染时间） */
  at: number | undefined;
  side: "user" | "model";
}) {
  const [copied, setCopied] = useState(false);
  const clock = formatMessageTime(at);
  // 文案按"谁的这条消息"分一次，别再在 JSX 里套三元
  const copyLabel = side === "user" ? "复制这句话" : "复制这条回答";
  const actionLabel = copied ? "已复制" : copyLabel;

  const copy = async () => {
    try {
      // 复制的是**原文**（用户那句话 / 回答的 markdown）：粘贴回去还能直接用
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 剪贴板不可用就算了：内容就在上面，手选也能复制 */
    }
  };

  const act = (
    <span className={styles.acts}>
      <button
        type="button"
        className={styles.act}
        onClick={copy}
        data-copied={copied || undefined}
        aria-label={actionLabel}
        title={actionLabel}
      >
        {copied ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
      </button>
    </span>
  );

  const time =
    clock === "" ? null : (
      <time
        className={styles.time}
        dateTime={new Date(at as number).toISOString()}
      >
        {clock}
      </time>
    );

  return (
    <div className={styles.row} data-side={side} data-role="message-actions">
      {/* 顺序按用户定：用户「时间 32 复制」、回答「复制 32 时间」 */}
      {side === "user" ? (
        <>
          {time}
          {act}
        </>
      ) : (
        <>
          {act}
          {time}
        </>
      )}
    </div>
  );
}
