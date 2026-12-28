"use client";

// ============================================================
// DiffBlock —— 转录里的一块红绿单栏 diff（B4b v1）
// ============================================================
// 职责一句话：**把 `StepDiff` 画出来**（头部 + 逐行 + 折叠），不算 diff
// （算在 `lib/line-diff`，这里只负责画）。
//
// 为什么单栏不并排（原型已定，DSH DiffBlock 同理）：转录列本来就窄，
// 两栏一挤每行只剩二十来个字符，长行会折成一坨 —— 源码靠缩进读，折行就废了。
//
// 数值全部照已确认的原型 `workspace/prototype-b4-transcript-diff.html`：
// 行号槽 38px · 符号槽 14px · 折叠阈值 16 行（头 9 + 尾 7）· 不折行（横向滚动）。
//
// 与原型的两处**有意**差异（用户 2026-12-25 定）：
//   ① 不画 footer 的 `└ +A −R · path` —— 头部已经给了同一组数，footer 是重复；
//   ② `mode === "create"` 只画 `+N`（不画 `−0`：没有删除侧，写个 0 只是噪音）；
//      B24 的 `mode === "delete"` 对称：只画 `−N` + 头部「删除」标（不画 `+0`）。
// ============================================================

import { useState } from "react";
import type { DiffRow, StepDiff } from "@/lib/line-diff";
import styles from "./diff-block.module.css";

/** 默认最多画 16 行，超了折起来 */
const MAX_ROWS = 16;
/** 折叠时留头 9 行（`ceil(16 / 2) + 1`，同原型） */
const HEAD_ROWS = 9;
/** 折叠时留尾 7 行（= 16 − 9） */
const TAIL_ROWS = MAX_ROWS - HEAD_ROWS;

/** 一行 html；gap 是「中间 N 行没改」那一条（不可点、整行占位） */
function Row({ row }: { row: DiffRow }) {
  if (row.kind === "gap") {
    return <div className={styles.gap}>⋯ {row.count} 行未改</div>;
  }
  if (row.kind === "ctx") {
    return (
      <div className={`${styles.line} ${styles.ctx}`}>
        <span className={styles.no}>{row.newNo}</span>
        <span className={styles.sign}> </span>
        <span className={styles.text}>{row.text}</span>
      </div>
    );
  }
  const isAdd = row.kind === "add";
  return (
    <div className={`${styles.line} ${isAdd ? styles.add : styles.del}`}>
      <span className={styles.no}>{isAdd ? row.newNo : row.oldNo}</span>
      <span className={styles.sign}>{isAdd ? "+" : "−"}</span>
      <span className={styles.text}>{row.text}</span>
    </div>
  );
}

export function DiffBlock({ path, mode, diff }: StepDiff) {
  const [expanded, setExpanded] = useState(false);
  const rows = diff.rows;
  const folding = !expanded && rows.length > MAX_ROWS;
  const head = folding ? rows.slice(0, HEAD_ROWS) : rows;
  const tail = folding ? rows.slice(rows.length - TAIL_ROWS) : [];

  return (
    <div>
      <div className={styles.head}>
        <span className={styles.path}>{path}</span>
        {/* create 只画 +A（不画 −0）；delete 只画 −R（不画 +0）；edit 两个都画。
            B24 新增的只有 delete 这一支：头部「删除」标 + 整块红。 */}
        {mode !== "delete" && (
          <span className={styles.statAdd}>+{diff.added}</span>
        )}
        {mode !== "create" && (
          <span className={styles.statDel}>−{diff.removed}</span>
        )}
        {mode === "create" && <span className={styles.tag}>新建</span>}
        {mode === "delete" && <span className={styles.tag}>删除</span>}
      </div>
      <div className={styles.box}>
        {head.map((row, index) => (
          <Row key={`h${index}`} row={row} />
        ))}
        {folding && (
          <button
            type="button"
            className={styles.fold}
            onClick={() => setExpanded(true)}
          >
            ⋯ 展开 {rows.length - MAX_ROWS} 行
          </button>
        )}
        {tail.map((row, index) => (
          <Row key={`t${index}`} row={row} />
        ))}
      </div>
    </div>
  );
}
