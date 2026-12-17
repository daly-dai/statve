"use client";

// ============================================================
// TraceList —— C20 密列表
// ============================================================
// 左栏：一条记录一行（24px），轮次头压到约 20px。展开/收起只控制父子树；
// 点行其他位置是「选中记录，看右侧检查器」。

import { Fragment } from "react";
import type { TraceMeta } from "@/lib/trace";
import type {
  RecordItem,
  RunSeparator,
  TraceRecordNode,
  TraceViewItem,
  TurnSeparator,
} from "@/app/lib/trace-layout";
import type { TraceRecord } from "@/app/lib/trace-steps";
import { formatClock } from "@/app/lib/format";
import {
  argSnippetOf,
  isToolRecord,
  kindLabelOf,
  rowMetaOf,
  summarizeChildren,
  summaryOf,
} from "@/app/lib/trace-display";
import styles from "./index.module.css";

type TraceListProps = {
  items: TraceViewItem[];
  runs: Array<TraceMeta | undefined>;
  runStarts: ReadonlyMap<number, number>;
  selectedId?: string;
  collapsedIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
};

type TurnBlock = { header: TurnSeparator; records: RecordItem[] };
type RunBlock = { header: RunSeparator; turns: TurnBlock[] };

export function TraceList({
  items,
  runs,
  runStarts,
  selectedId,
  collapsedIds,
  onSelect,
  onToggle,
}: TraceListProps) {
  const blocks = groupByTurn(items);
  return (
    <div className={styles.sheet}>
      {blocks.map((run) => (
        <Fragment key={run.header.key}>
          <RunCaption item={run.header} />
          {run.turns.map((turn) => (
            <section className={styles.turn} key={turn.header.key}>
              <div className={styles.turnHead}>
                <span className={styles.turnId}>T{turn.header.turn}</span>
                <span className={styles.turnPrompt}>{turn.header.prompt}</span>
                <span className={styles.turnCount}>{turn.header.shown} 条</span>
              </div>
              {turn.records.map((item) => (
                <RecordNode
                  key={item.key}
                  node={{ record: item.record, children: item.children }}
                  runs={runs}
                  runStarts={runStarts}
                  selectedId={selectedId}
                  collapsedIds={collapsedIds}
                  onSelect={onSelect}
                  onToggle={onToggle}
                />
              ))}
            </section>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

function RunCaption({ item }: { item: RunSeparator }) {
  const meta = item.meta;
  const state = meta
    ? `${formatClock(meta.startedAt)} · ${item.shown} 条 · ${
        meta.completed ? "完整" : "中断"
      }`
    : `${item.shown} 条`;
  return (
    <div className={styles.runCap}>
      <b>第 {item.runIndex + 1} 次运行</b>
      <span>{state}</span>
    </div>
  );
}

type RecordNodeProps = {
  node: TraceRecordNode;
  childLabel?: string;
  runs: Array<TraceMeta | undefined>;
  runStarts: ReadonlyMap<number, number>;
  selectedId?: string;
  collapsedIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
};

function RecordNode(props: RecordNodeProps) {
  const { node, runs, runStarts, selectedId, collapsedIds } = props;
  const { record, children } = node;
  const isSelected = record.id === selectedId;
  const isCollapsed = collapsedIds.has(record.id);
  const hasChildren = children.length > 0;
  const runStart = runStarts.get(record.runIndex) ?? record.startedAt;
  const runMeta = runs[record.runIndex];

  return (
    <Fragment>
      <div
        className={`${styles.row}${isSelected ? ` ${styles.selected}` : ""}`}
        role="button"
        tabIndex={0}
        data-kind={record.kind}
        data-trace-id={record.id}
        onClick={() => props.onSelect(record.id)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          props.onSelect(record.id);
        }}
      >
        {hasChildren ? (
          <button
            type="button"
            className={styles.caret}
            aria-label="展开或折叠内部调用"
            aria-expanded={!isCollapsed}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggle(record.id);
            }}
          >
            {isCollapsed ? "▸" : "▾"}
          </button>
        ) : (
          <span className={styles.caretSpace} aria-hidden="true" />
        )}

        <span className={styles.kind}>
          <i className={styles.dot} />
          {props.childLabel ?? kindLabelOf(record)}
        </span>
        <RecordMain record={record} nodes={children} />
        <span className={styles.meta}>
          {rowMetaOf(record, runStart, runMeta)}
        </span>
      </div>

      {hasChildren && !isCollapsed ? (
        <div className={styles.children}>
          <ChildNodes
            nodes={children}
            runs={runs}
            runStarts={runStarts}
            selectedId={selectedId}
            collapsedIds={collapsedIds}
            onSelect={props.onSelect}
            onToggle={props.onToggle}
          />
        </div>
      ) : null}
    </Fragment>
  );
}

function ChildNodes(props: {
  nodes: TraceRecordNode[];
  runs: Array<TraceMeta | undefined>;
  runStarts: ReadonlyMap<number, number>;
  selectedId?: string;
  collapsedIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  let number = 0;
  return props.nodes.map((child) => {
    const label = isToolRecord(child.record)
      ? `#${(number += 1)}`
      : kindLabelOf(child.record);
    return (
      <RecordNode
        key={child.record.id}
        runs={props.runs}
        runStarts={props.runStarts}
        selectedId={props.selectedId}
        collapsedIds={props.collapsedIds}
        onSelect={props.onSelect}
        onToggle={props.onToggle}
        node={child}
        childLabel={label}
      />
    );
  });
}

function RecordMain({
  record,
  nodes,
}: {
  record: TraceRecord;
  nodes: TraceRecordNode[];
}) {
  if (!isToolRecord(record)) {
    const summary = summaryOf(record);
    return (
      <div className={styles.main}>
        <span
          className={`${styles.summary}${
            summary === "（仅工具调用）" ? ` ${styles.quiet}` : ""
          }`}
        >
          {summary}
        </span>
      </div>
    );
  }

  const summary = summarizeChildren(nodes);
  const snippet = argSnippetOf(record);
  return (
    <div className={styles.main}>
      <span className={styles.name}>{record.label}</span>
      {snippet ? <span className={styles.arg}>{snippet}</span> : null}
      {summary.calls > 0 ? (
        <span className={styles.childCount}>
          ↳ {summary.calls} 次
          {summary.errors > 0 ? ` · ${summary.errors} 失败` : ""}
        </span>
      ) : null}
    </div>
  );
}

function groupByTurn(items: TraceViewItem[]): RunBlock[] {
  const runs: RunBlock[] = [];
  let run: RunBlock | undefined;
  let turn: TurnBlock | undefined;

  for (const item of items) {
    if (item.kind === "run") {
      run = { header: item, turns: [] };
      runs.push(run);
      turn = undefined;
    } else if (item.kind === "turn") {
      turn = { header: item, records: [] };
      run?.turns.push(turn);
    } else if (turn) {
      turn.records.push(item);
    }
  }
  return runs;
}
