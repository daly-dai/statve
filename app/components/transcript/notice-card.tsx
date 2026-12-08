"use client";

import styles from "./notice-card.module.css";
import type { TranscriptTurn } from "@/app/lib/transcript";

/**
 * 一条系统播报（C85）：`/mcp` 之类命令的结果，以**消息**的身份出现在对话流里。
 *
 * 形态取舍（用户 2026-12-08 从三版里挑的 A）：
 * **不画任何线、不做卡片**，只靠「字号与正文一致 + 颜色淡一档 + 组标题留白」区分。
 * 理由：它住在一段对话里，而贯穿线 / 小字紧行距是"仪表盘"的语言 —— 插进来就会打断阅读。
 *
 * ⚠️ 正文是**已经渲染好的纯文本**（与模型的 `mcp_status` 同源），这里只按缩进分层：
 *   2 空格 = 一台的名字行（名字 · 状态/工具数）
 *   4 空格 = 那台的描述，或失败原因 / 已关闭说明
 * **不解析 ` · ` 分隔符**（描述里可能也有它）。
 */
const GROUP_TITLES = new Set(["已连接", "正在连接", "连不上", "已关闭"]);

const KIND_LABEL: Record<
  NonNullable<TranscriptTurn["notice"]>["kind"],
  string
> = {
  "mcp-status": "MCP 状态",
};

export function NoticeCard({
  notice,
  at,
}: {
  notice: NonNullable<TranscriptTurn["notice"]>;
  at: number;
}) {
  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <span className={styles.cmd}>/mcp</span>
        <span className={styles.sep}>·</span>
        <span>{KIND_LABEL[notice.kind]}</span>
        <span className={styles.sep}>·</span>
        <span>{formatClock(at)}</span>
      </div>
      <div className={styles.body}>{renderLines(notice.text)}</div>
    </div>
  );
}

function renderLines(text: string): React.ReactNode[] {
  return text.split("\n").map((line, index) => {
    if (line === "") return <div key={index} className={styles.gap} />;

    if (GROUP_TITLES.has(line)) {
      return (
        <p key={index} className={styles.group}>
          {line}
        </p>
      );
    }

    // 4 空格 = 描述 / 失败原因 / "在配置里关掉了"
    if (line.startsWith("    ")) {
      const detail = line.trim();
      return (
        <p
          key={index}
          className={
            detail.startsWith("上次失败") ? styles.failed : styles.desc
          }
          title={detail}
        >
          {detail}
        </p>
      );
    }

    // 2 空格 = 一台：`名字 · 状态或工具数`
    if (line.startsWith("  ")) {
      const [alias, tail] = line.trim().split(" · ", 2);
      return (
        <p key={index} className={styles.row}>
          <span className={styles.alias}>{alias}</span>
          {tail ? <span className={styles.tail}> · {tail}</span> : null}
        </p>
      );
    }

    // 概览句 / 结尾那句配置路径
    return (
      <p key={index} className={styles.plain}>
        {line}
      </p>
    );
  });
}

/** `19:27` —— 只有时分；日期由会话本身承担 */
function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
