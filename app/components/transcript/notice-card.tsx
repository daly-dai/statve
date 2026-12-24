"use client";

import styles from "./notice-card.module.css";
import { formatMessageTime, type TranscriptTurn } from "@/app/lib/transcript";

/**
 * 一条系统播报（C85 / C117）：`/mcp` 或扩展命令的结果，以**消息**的身份出现在对话流里。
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

type TranscriptNotice = NonNullable<TranscriptTurn["notice"]>;

function describeNotice(notice: TranscriptNotice): {
  command: string;
  label: string;
} {
  if (notice.kind === "command-result") {
    return {
      command: notice.command ? `/${notice.command}` : "/命令",
      label: notice.extensionId ? `扩展 ${notice.extensionId}` : "扩展命令",
    };
  }
  return { command: "/mcp", label: "MCP 状态" };
}

export function NoticeCard({
  notice,
  at,
}: {
  notice: TranscriptNotice;
  at: number;
}) {
  const heading = describeNotice(notice);
  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <span className={styles.cmd}>{heading.command}</span>
        <span className={styles.sep}>·</span>
        <span>{heading.label}</span>
        <span className={styles.sep}>·</span>
        <span>{formatMessageTime(at)}</span>
      </div>
      {notice.kind === "command-result" ? (
        <div className={styles.commandBody}>{notice.text}</div>
      ) : (
        <div className={styles.body}>{renderLines(notice.text)}</div>
      )}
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
