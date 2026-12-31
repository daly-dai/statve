"use client";

// ============================================================
// ReasoningRow —— 思考行（C58）
// ============================================================
// 职责一句话：**24px 折叠的一行「思考」，点开看完整推理。**
//
// 为什么和工具行长得像、却有自己的一套：工具行的行首是"类别标记"，思考行不是类别 ——
// 它是一条**内容**（模型的推理）。同尺度不同语义，所以不复用 ToolRow，只复用观感。
// 这也正是它单独成一个文件的原因（两家长得像但住着不欠对方的）。
// ============================================================

import { useState } from "react";
import { Markdown } from "../../markdown";
import { reasoningSummary, type ProcessStep } from "../../lib/transcript";
import { ChevronDownIcon, LightbulbIcon } from "../ui/icons";
import styles from "./reasoning-row.module.css";

export function ReasoningRow({
  step,
  running,
}: {
  step: Extract<ProcessStep, { kind: "reasoning" }>;
  running: boolean;
}) {
  const [open, setOpen] = useState(false);
  const summary = reasoningSummary(step.text, running);

  return (
    <div className={styles.reason}>
      <button
        type="button"
        className={styles.reasonHead}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        {/* 2026-12-31：不再「箭头 + 灯泡」并排 —— 两枚图标叠在同一格：
            收起未悬停显示灯泡，悬停 / 聚焦或展开显示折叠箭头（展开后常驻）。
            与工具行同一套规则，见 reasoning-row.module.css 的注释。
            尺寸（2026-12-31 二改）：灯泡 13→14，箭头 12→16（视觉对齐，原因见 tool-row）。 */}
        <span className={styles.reasonLead} aria-hidden="true">
          <LightbulbIcon size={14} className={styles.reasonBulb} />
          <ChevronDownIcon size={16} className={styles.reasonChevron} />
        </span>
        {/* 2026-12-14 拍甲：图标替代汉字。语义用 sr-only 文本兜住 ——
            屏幕阅读器读到的仍是"思考"，不是"一个图形"。 */}
        <span className={styles.srOnly}>思考</span>
        {/* 折叠时才给摘要：展开了正文就在下面，再留一行摘要是重复 */}
        {!open && summary !== "" && (
          <span
            className={styles.reasonSummary}
            data-running={running || undefined}
          >
            {summary}
          </span>
        )}
        {running && <span className={styles.srOnly}>正在思考</span>}
      </button>
      {open && (
        <div className={styles.reasonBody}>
          <Markdown>{step.text}</Markdown>
        </div>
      )}
    </div>
  );
}
