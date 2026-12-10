"use client";

// ============================================================
// ServiceActivity —— 轨迹页底部的「服务活动」（C95 ⑨ · A 为准）
// ============================================================
// 为什么单独一个组件：它有自己的取数生命周期（现读 `/api/mcp/events`），
// 而轨迹视图本体是**纯展示**（`fold` 传进来就画）。混在一起会让那个纯组件多一份副作用。
//
// 形态基准：`workspace/prototype-c95-service-activity.html`（用户已确认）——
// 标题 + 读数 + 右侧一句说明，下面是四列账页。
// ============================================================

import { useEffect, useState } from "react";
import {
  newestFirst,
  toEventViews,
  type McpEventRecord,
  type McpEventView,
} from "@/app/lib/mcp-events";
import styles from "./index.module.css";

type State =
  | { phase: "loading" }
  | { phase: "ready"; events: McpEventView[] }
  | { phase: "error"; message: string };

export function ServiceActivity() {
  const [state, setState] = useState<State>({ phase: "loading" });

  useEffect(() => {
    let alive = true;
    fetch("/api/mcp/events")
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<{ events: McpEventRecord[] }>;
      })
      .then((body) => {
        if (!alive) return;
        setState({
          phase: "ready",
          events: newestFirst(toEventViews(body.events)),
        });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setState({ phase: "error", message: messageOf(error) });
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section className={styles.sec} aria-label="服务活动">
      <div className={styles.head}>
        <b className={styles.title}>服务活动</b>
        <span className={styles.count}>
          {state.phase === "ready"
            ? `最近 200 条 · 共 ${state.events.length} 条`
            : "最近 200 条"}
        </span>
        <span className={styles.hint}>不属于任何一轮 run 的事，记在这里</span>
      </div>

      {state.phase === "loading" ? (
        <p className={styles.empty}>正在读事件流水…</p>
      ) : null}

      {state.phase === "error" ? (
        <p className={styles.error}>读不到事件流水：{state.message}</p>
      ) : null}

      {state.phase === "ready" && state.events.length === 0 ? (
        <p className={styles.empty}>
          还没有事件 —— 连过 / 掉过 / 重试过之后，这里会出现记录。
        </p>
      ) : null}

      {state.phase === "ready" && state.events.length > 0 ? (
        <table className={styles.table}>
          <thead>
            <tr>
              <th style={{ width: 86 }}>时间</th>
              <th style={{ width: 112 }}>事件</th>
              <th style={{ width: 96 }}>server</th>
              <th>细节</th>
            </tr>
          </thead>
          <tbody>
            {state.events.map((event) => (
              <tr key={event.key}>
                <td className={styles.time}>{event.time}</td>
                <td className={styles.event} data-tone={event.tone}>
                  <span className={styles.dot} aria-hidden="true" />
                  {event.label}
                </td>
                <td className={styles.server}>{event.server}</td>
                <td className={styles.detail}>{event.detail ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
