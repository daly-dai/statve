"use client";

// ============================================================
// prompt-block —— 提示词里「一段文本」的条目化显示（C98）
// ============================================================
// 只负责"怎么排版"，不负责"内容是什么"：切分与还原都在 `app/lib/prompt-entries`。
//
// 为什么是两栏（名称列 + 描述列）而不是加分隔线：
//   描述在 12px 等宽列里折行后会**回到行首**，视觉上和"下一条"一模一样 ——
//   这是"没有明显分界"的根因。把名字放进固定列、描述折行停在描述列内，
//   分界靠**结构**，不靠线（线只是次要提示）。
//
// ⚠️ 不改字：名称列显示的是 `- \`名字\``（反引号保留），行上 `title` 是原始整行；
//    要逐字节核对，用卡片右上角的「按原文看」。
// ============================================================

import { useMemo, useState } from "react";
import { parsePromptText } from "@/app/lib/prompt-entries";
import styles from "./index.module.css";

/** 条目少的时候不显示筛选框（10 条以下，扫一眼就够） */
const FILTER_MIN_ITEMS = 10;

export function PromptBlockText({ text }: { text: string }) {
  const entries = useMemo(() => parsePromptText(text), [text]);
  const items = useMemo(
    () => entries.filter((entry) => entry.kind === "item"),
    [entries],
  );
  const [query, setQuery] = useState("");

  const keyword = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (keyword === "") return entries;
    return items.filter((entry) =>
      `${entry.name} ${entry.description}`.toLowerCase().includes(keyword),
    );
  }, [entries, items, keyword]);

  const shown = visible.filter((entry) => entry.kind === "item").length;

  return (
    <div className={styles.entries}>
      {items.length >= FILTER_MIN_ITEMS ? (
        <div className={styles.entriesTools}>
          <input
            className={styles.entriesFilter}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="过滤条目（名字或描述）"
            aria-label="过滤条目"
          />
          <span className={styles.entriesCount}>
            {keyword === ""
              ? `${items.length} 条`
              : `${shown} / ${items.length} 条`}
          </span>
        </div>
      ) : null}

      <div className={styles.entryList}>
        {visible.map((entry, index) => {
          if (entry.kind === "gap") {
            return <div key={index} className={styles.entryGap} />;
          }
          if (entry.kind === "plain") {
            return (
              <p key={index} className={styles.entryPlain}>
                {entry.text}
              </p>
            );
          }
          // 形态不标准的列表项：名字列为空，整行按普通行显示（不硬拆）
          if (entry.name === "") {
            return (
              <p key={index} className={styles.entryPlain}>
                {entry.raw}
              </p>
            );
          }
          return (
            <div key={index} className={styles.entry} title={entry.raw}>
              <span className={styles.entryName}>{`- \`${entry.name}\``}</span>
              <span className={styles.entryDesc}>{entry.description}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
