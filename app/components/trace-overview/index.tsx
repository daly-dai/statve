"use client";

// ============================================================
// TraceOverview —— 顶部三条泳道：指令 / 输出 / 工具
// ============================================================
// 只画当前这一次运行的顶层节点（子调用在列表里展开，不与父调用在时间上重叠）。
// 几何全部来自 TraceRecord.startedAt / durationMs；耗时没记录的工具只画一条
// 固定细条表示「开始在这里」，不编造长度。

import { Fragment } from "react";
import type { TraceRunWindow } from "@/app/lib/trace-layout";
import type { TraceRecord } from "@/app/lib/trace-steps";
import { formatClock, formatMs } from "@/app/lib/format";
import { argSnippetOf, kindLabelOf, seconds } from "@/app/lib/trace-display";
import styles from "./index.module.css";

type Lane = "user" | "model" | "tool";

const LANES: Lane[] = ["user", "model", "tool"];
const LANE_NAMES: Record<Lane, string> = {
  user: "指令",
  model: "输出",
  tool: "工具",
};

type TraceOverviewProps = {
  records: TraceRecord[];
  runWindow: TraceRunWindow;
  selectedId?: string;
  onPick: (id: string) => void;
};

export function TraceOverview({
  records,
  runWindow,
  selectedId,
  onPick,
}: TraceOverviewProps) {
  const runRecords = records.filter(
    (record) => record.runIndex === runWindow.runIndex && !record.parentId,
  );
  const lanes: Record<Lane, TraceRecord[]> = {
    user: [],
    model: [],
    tool: [],
  };
  for (const record of runRecords) lanes[laneOf(record)].push(record);

  const selected = records.find((record) => record.id === selectedId);
  const needleLeft = selected
    ? clampPercent(recordOffset(selected, runWindow), runWindow.durationMs)
    : undefined;

  return (
    <section className={styles.overview} aria-label="时间泳道总览">
      <div className={styles.head}>
        <span>
          <b>第 {runWindow.runIndex + 1} 次运行</b> ·{" "}
          {formatMs(runWindow.durationMs)} · {formatClock(runWindow.startedAt)}{" "}
          → {formatClock(runWindow.endedAt)}
        </span>
        <span className={styles.hint}>点色块定位</span>
      </div>

      <div className={styles.lanes}>
        {LANES.map((lane) => (
          <Fragment key={lane}>
            <span className={styles.laneName}>{LANE_NAMES[lane]}</span>
            <div className={styles.lane}>
              {lanes[lane].map((record) => {
                const tick = tickGeometry(record, lane, runWindow);
                const label =
                  lane === "tool" && tick.widthPct >= 12
                    ? shorten(record.label, 20)
                    : "";
                const tone = toneOf(record, lane);
                const title = [
                  kindLabelOf(record),
                  `+${seconds(recordOffset(record, runWindow))}`,
                  argSnippetOf(record),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <button
                    key={record.id}
                    type="button"
                    className={`${styles.tick}${
                      record.id === selectedId ? ` ${styles.selected}` : ""
                    }`}
                    data-tone={tone}
                    aria-label={title}
                    title={title}
                    style={{
                      left: `${tick.leftPct}%`,
                      width: `${tick.widthPct}%`,
                    }}
                    onClick={() => onPick(record.id)}
                  >
                    {label ? (
                      <span className={styles.tickLabel}>{label}</span>
                    ) : null}
                  </button>
                );
              })}
              {needleLeft !== undefined ? (
                <i
                  className={styles.needle}
                  style={{ left: `${needleLeft}%` }}
                  aria-hidden="true"
                />
              ) : null}
            </div>
          </Fragment>
        ))}
      </div>

      <div className={styles.axis}>
        <span>0s</span>
        <span>{formatMs(runWindow.durationMs)}</span>
      </div>
    </section>
  );
}

function laneOf(record: TraceRecord): Lane {
  if (record.kind === "user") return "user";
  if (record.kind === "model") return "model";
  return "tool";
}

function toneOf(
  record: TraceRecord,
  lane: Lane,
): "user" | "model" | "tool" | "error" | "signal" {
  if (record.kind === "error" || record.kind === "signal") return record.kind;
  return lane;
}

function recordOffset(record: TraceRecord, runWindow: TraceRunWindow): number {
  return Math.max(0, record.startedAt - runWindow.startedAt);
}

function clampPercent(offsetMs: number, durationMs: number): number {
  const span = Math.max(durationMs, 1);
  return Math.min(100, Math.max(0, (offsetMs / span) * 100));
}

function tickGeometry(
  record: TraceRecord,
  lane: Lane,
  runWindow: TraceRunWindow,
): { leftPct: number; widthPct: number } {
  const span = Math.max(runWindow.durationMs, 1);
  const leftPct = clampPercent(
    recordOffset(record, runWindow),
    runWindow.durationMs,
  );
  const baseWidth = lane === "user" ? 0.9 : 0.35;
  const widthPct =
    lane === "tool" && record.durationMs !== undefined
      ? Math.max((record.durationMs / span) * 100, 0.75)
      : baseWidth;
  return { leftPct, widthPct };
}

function shorten(value: string, cap: number): string {
  return value.length > cap ? `${value.slice(0, cap - 1)}…` : value;
}
