"use client";

// ============================================================
// TraceViewer —— C20 轨迹视图（密列表 + 检查器 + 泳道总览）
// ============================================================
// 只负责编排 UI 状态与取数后的展示；折叠 / 过滤 / 时间窗在 app/lib，
// 三块界面分别在 trace-overview / trace-list / trace-inspector。
//
// 状态全是 UI 状态：
//   onlyErrors / query —— 工具栏筛选
//   selectedId + activeTab —— 哪条记录、检查器看哪页
//   collapsedIds —— 嵌套子调用展开 / 收起（默认全展开）
//   errorCursor —— 「下一个错误」的循环游标
//
// 选中的默认值是「最后一条记录」（不写入 state）；用户一旦点过某行，
// 就锁定在那一条。这样 live 跟上时检查器会自动看最新一条，又不抢用户选择。

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/app/components/ui/button";
import type { TraceMeta } from "@/lib/trace";
import { buildTraceView, traceRunWindow } from "@/app/lib/trace-layout";
import type { TraceFold, TraceRecord } from "@/app/lib/trace-steps";
import { readMotionEnv, scrollBehaviorOf } from "@/app/lib/motion";
import { useStickyScroll } from "@/app/lib/use-sticky-scroll";
import { ServiceActivity } from "../service-activity";
import {
  TraceInspector,
  defaultInspectorTab,
  type InspectorTab,
} from "../trace-inspector";
import { TraceList } from "../trace-list";
import { TraceOverview } from "../trace-overview";
import styles from "./index.module.css";

type TraceViewerProps = {
  fold: TraceFold;
  /** 与 fold 的 runIndex 一一对应（下标即 runIndex） */
  runs: Array<TraceMeta | undefined>;
  loading: boolean;
};

export function TraceViewer({ fold, runs, loading }: TraceViewerProps) {
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [query, setQuery] = useState("");
  const [errorCursor, setErrorCursor] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>("params");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const pendingScrollId = useRef<string | null>(null);
  const [scrollSignal, setScrollSignal] = useState(0);
  const follow = useStickyScroll(listRef);

  const { items, counts } = useMemo(
    () => buildTraceView(fold, runs, { onlyErrors, query }),
    [fold, runs, onlyErrors, query],
  );
  const recordsById = useMemo(
    () => new Map(fold.records.map((record) => [record.id, record])),
    [fold.records],
  );
  const childrenByParent = useMemo(
    () => directChildrenOf(fold.records),
    [fold.records],
  );
  const runStarts = useMemo(
    () => runStartsOf(fold.records, runs),
    [fold.records, runs],
  );

  const latest = fold.records[fold.records.length - 1];
  const selected =
    (selectedId ? recordsById.get(selectedId) : undefined) ?? latest;
  const activeRun = selected?.runIndex;
  const activeWindow =
    activeRun === undefined ? undefined : traceRunWindow(fold, runs, activeRun);
  const selectedChildren = selected
    ? (childrenByParent.get(selected.id) ?? [])
    : [];

  // 新记录到达时吸底跟随；用户往上滚就停（是否停靠由 useStickyScroll 判定）。
  // 依赖记录总数而不是过滤后的条数：切换筛选不应该把列表又拽到底。
  useEffect(() => {
    if (!follow) return;
    listRef.current?.scrollTo(0, listRef.current.scrollHeight);
  }, [fold.records.length, follow]);

  useEffect(() => {
    const id = pendingScrollId.current;
    if (!id) return;
    pendingScrollId.current = null;
    const list = listRef.current;
    if (!list) return;
    const row = Array.from(
      list.querySelectorAll<HTMLElement>("[data-trace-id]"),
    ).find((element) => element.dataset.traceId === id);
    row?.scrollIntoView({
      block: "nearest",
      behavior: scrollBehaviorOf(readMotionEnv()),
    });
  }, [scrollSignal]);

  function selectRecord(
    id: string,
    options: {
      clearSearch?: boolean;
      clearFilters?: boolean;
      scroll?: boolean;
    } = {},
  ): void {
    const record = recordsById.get(id);
    if (!record) return;
    setSelectedId(id);
    setActiveTab(defaultInspectorTab(record));
    if (options.clearFilters) {
      setQuery("");
      setOnlyErrors(false);
    } else if (options.clearSearch) {
      setQuery("");
    }
    setCollapsedIds((previous) =>
      expandAncestors(previous, record, recordsById),
    );
    if (options.scroll) {
      pendingScrollId.current = id;
      setScrollSignal((signal) => signal + 1);
    }
  }

  function jumpToNextError(): void {
    const ids = fold.outline.errors;
    if (ids.length === 0) return;
    const target = ids[errorCursor % ids.length];
    setErrorCursor((cursor) => (cursor + 1) % ids.length);
    selectRecord(target, { clearSearch: true, scroll: true });
  }

  return (
    <div className={styles.viewer}>
      <div className={styles.bar}>
        <span className={styles.stat}>
          <b>{counts.runs}</b> 次运行<i>·</i>
          <b>{counts.turns}</b> 轮<i>·</i>
          <b>{counts.steps}</b> 条记录
          {counts.errors > 0 ? (
            <em className={styles.errRead}> · {counts.errors} 个错误</em>
          ) : null}
        </span>
        <input
          className={styles.search}
          type="search"
          placeholder="筛选：名称 / 入参 / 出参"
          aria-label="筛选轨迹记录"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCollapsedIds(new Set());
            listRef.current?.scrollTo(0, 0);
          }}
        />
        <Button
          variant={onlyErrors ? "primary" : "default"}
          aria-pressed={onlyErrors}
          onClick={() => {
            setOnlyErrors((on) => !on);
            setCollapsedIds(new Set());
            listRef.current?.scrollTo(0, 0);
          }}
        >
          只看错误
        </Button>
        <Button
          variant="default"
          onClick={jumpToNextError}
          disabled={counts.errors === 0}
        >
          下一个错误 <span className={styles.k}>↓</span>
        </Button>
      </div>

      {activeWindow ? (
        <TraceOverview
          records={fold.records}
          runWindow={activeWindow}
          selectedId={selected?.id}
          onPick={(id) =>
            selectRecord(id, { clearFilters: true, scroll: true })
          }
        />
      ) : null}

      <div className={styles.body}>
        <div className={styles.list} ref={listRef} aria-label="轨迹记录列表">
          {items.length > 0 ? (
            <TraceList
              items={items}
              runs={runs}
              runStarts={runStarts}
              selectedId={selected?.id}
              collapsedIds={collapsedIds}
              onSelect={(id) => selectRecord(id)}
              onToggle={(id) =>
                setCollapsedIds((previous) => {
                  const next = new Set(previous);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            />
          ) : (
            <p className={styles.empty}>
              {emptyText(loading, onlyErrors, query)}
            </p>
          )}
          <ServiceActivity />
        </div>

        <TraceInspector
          record={selected}
          runWindow={activeWindow}
          childRecords={selectedChildren}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onGoto={(id) =>
            selectRecord(id, { clearFilters: true, scroll: true })
          }
        />
      </div>
    </div>
  );
}

function directChildrenOf(records: TraceRecord[]): Map<string, TraceRecord[]> {
  const map = new Map<string, TraceRecord[]>();
  for (const record of records) {
    if (!record.parentId) continue;
    const children = map.get(record.parentId);
    if (children) children.push(record);
    else map.set(record.parentId, [record]);
  }
  return map;
}

function runStartsOf(
  records: TraceRecord[],
  runs: Array<TraceMeta | undefined>,
): Map<number, number> {
  const starts = new Map<number, number>();
  for (const record of records) {
    const current = starts.get(record.runIndex);
    if (current === undefined || record.startedAt < current) {
      starts.set(record.runIndex, record.startedAt);
    }
  }
  // run 元信息的 trace_start 是权威起点；没有时才退回最早记录。
  runs.forEach((meta, runIndex) => {
    if (meta) starts.set(runIndex, meta.startedAt);
  });
  return starts;
}

function expandAncestors(
  collapsed: ReadonlySet<string>,
  record: TraceRecord,
  byId: Map<string, TraceRecord>,
): Set<string> {
  const next = new Set(collapsed);
  let parentId = record.parentId;
  while (parentId) {
    next.delete(parentId);
    parentId = byId.get(parentId)?.parentId;
  }
  return next;
}

function emptyText(
  loading: boolean,
  onlyErrors: boolean,
  query: string,
): string {
  if (loading) return "正在读取轨迹…";
  if (query.trim()) return `没有匹配「${query.trim()}」的记录。`;
  if (onlyErrors) return "这次会话没有出错的记录。";
  return "这次会话还没有轨迹。发一条消息，这里就会开始记录。";
}
