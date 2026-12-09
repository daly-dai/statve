"use client";

// ============================================================
// context-section —— 上下文摘要（C87）
// ============================================================
// 长会话（300~400 轮）的真问题不是 JSON，是 DOM：1500 条消息一次挂上就是
// 上万节点。所以默认只挂**首 2 + 尾 3**，点一次「展开中间」只多挂 100 条。
//
// 两条诚实标注：
//   · `notice` → **不发给模型**（适配器跳过），必须写出来；
//   · `compactionSummary` → 给摘要全文 + "压缩前多少 token"（模型看到的就是它）。
// ============================================================

import { useMemo, useState } from "react";
import type { RequestContextItem, RequestView } from "@/app/lib/request-view";
import styles from "./index.module.css";

/** 每点一次「展开中间」多挂多少条 */
const CONTEXT_PAGE = 100;

const ROLE_LABEL: Record<RequestContextItem["role"], string> = {
  user: "用户",
  assistant: "模型",
  toolResult: "工具结果",
  compactionSummary: "压缩摘要",
  notice: "系统播报",
};

type ContextSectionProps = {
  context: RequestView["context"];
};

export function ContextSection({ context }: ContextSectionProps) {
  // 外层用 `key={fetchedAt}` 重挂载本组件 ⇒ 每次重新抓取都回到"首 2 + 尾 3"，
  // 不需要 effect 里 setState（那会触发 cascading render，ESLint 会拦）。
  const [extra, setExtra] = useState(0);

  const windowed = useMemo(
    () => contextWindow(context.items, extra),
    [context.items, extra],
  );

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>上下文</h2>
        <span className={styles.cardMeta}>
          {context.count} 条 · {context.chars.toLocaleString()} 字符 · 预估{" "}
          {(context.pressure.pressureTokens ?? 0).toLocaleString()} /{" "}
          {context.pressure.contextWindow.toLocaleString()} tokens
        </span>
      </div>
      <p className={styles.hint}>
        会话累计 {context.history.turns} 轮 / {context.history.tools} 次工具 ——
        与「这次真正发出去的 {context.count} 条」是两回事。
        {context.compacted ? " 已压缩过：首条是摘要。" : ""}
      </p>
      <ul className={styles.context}>
        {windowed.visible.map((item) => (
          <ContextRow key={item.index} item={item} />
        ))}
      </ul>
      {windowed.hidden > 0 ? (
        <button
          type="button"
          className={styles.smallButton}
          onClick={() => setExtra((value) => value + CONTEXT_PAGE)}
        >
          展开中间（还剩 {windowed.hidden} 条，每次 {CONTEXT_PAGE} 条）
        </button>
      ) : null}
    </section>
  );
}

function ContextRow({ item }: { item: RequestContextItem }) {
  const injected = item.source === "skill-invocation" ? " · 技能注入" : "";
  return (
    <li className={styles.msg} data-sent={item.sentToModel ? undefined : ""}>
      <span className={styles.msgIndex}>
        {String(item.index + 1).padStart(2, "0")}
      </span>
      <span className={styles.role}>{ROLE_LABEL[item.role]}</span>
      <div className={styles.msgBody}>
        <p className={styles.msgPreview}>
          {item.source ? (
            <span className={styles.msgSource}>{item.source}</span>
          ) : null}
          {item.preview}
        </p>
        <p className={styles.msgMeta}>
          {item.chars.toLocaleString()} 字符{injected}
          {item.sentToModel ? "" : " · 不发给模型"}
          {item.tokensBefore !== undefined
            ? ` · 压缩前 ${item.tokensBefore.toLocaleString()} tokens`
            : ""}
        </p>
        {item.summary ? (
          <pre className={styles.summary}>{item.summary}</pre>
        ) : null}
      </div>
    </li>
  );
}

/** 首 2 + 尾 3；`extra` 从中间往上多取（每次一页） */
function contextWindow(
  items: RequestContextItem[],
  extra: number,
): { visible: RequestContextItem[]; hidden: number } {
  if (items.length <= 5) return { visible: items, hidden: 0 };
  const middle = items.slice(2, items.length - 3);
  const take = Math.min(extra, middle.length);
  return {
    visible: [
      ...items.slice(0, 2),
      ...middle.slice(0, take),
      ...items.slice(-3),
    ],
    hidden: middle.length - take,
  };
}
