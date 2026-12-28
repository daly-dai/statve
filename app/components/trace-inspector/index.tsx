"use client";

// ============================================================
// TraceInspector —— 右侧记录检查器（C20）
// ============================================================
// 纯展示：选中哪条、看哪个 tab 都由 TraceViewer 传进来。
// 参数 / 结果 / 正文的格式判断在 trace-display；Markdown 复用 app/markdown。

import { Markdown } from "@/app/markdown";
import { DiffBlock } from "@/app/components/transcript/diff-block";
import { formatMs, formatTokens } from "@/app/lib/format";
import type { TraceRunWindow } from "@/app/lib/trace-layout";
import type { TraceRecord } from "@/app/lib/trace-steps";
import {
  isMarkdownText,
  isToolRecord,
  kindLabelOf,
  paramsOf,
  seconds,
} from "@/app/lib/trace-display";
import styles from "./index.module.css";

export type InspectorTab = "diff" | "params" | "result" | "text" | "timing";

type TabDef = { id: InspectorTab; label: string };

/** 只有带 diff 的记录（edit_file / write_file 覆盖或新建 / delete_file / write_note）才有这个页签，排在工具页签最前 */
const DIFF_TAB: TabDef = { id: "diff", label: "改动" };
const TOOL_TABS: TabDef[] = [
  { id: "params", label: "参数" },
  { id: "result", label: "结果" },
  { id: "timing", label: "计时" },
];
const TEXT_TABS: TabDef[] = [
  { id: "text", label: "正文" },
  { id: "timing", label: "计时" },
];

/** 这条记录该有哪些页签：工具记录三件套，有 diff 的再加一个排最前的「改动」 */
function tabsFor(record: TraceRecord): TabDef[] {
  if (!isToolRecord(record)) return TEXT_TABS;
  return record.diff ? [DIFF_TAB, ...TOOL_TABS] : TOOL_TABS;
}

export function defaultInspectorTab(record: TraceRecord): InspectorTab {
  // 有 diff 的记录默认停在「改动」；没有就照旧（工具→参数，其余→正文）
  if (record.diff) return "diff";
  return isToolRecord(record) ? "params" : "text";
}

type TraceInspectorProps = {
  record?: TraceRecord;
  runWindow?: TraceRunWindow;
  /** 直接子记录（原始全集；计时 tab 的跳转链接用） */
  childRecords?: TraceRecord[];
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onGoto: (id: string) => void;
  /** 头部 × 的手动关闭入口（C152）；开 / 关的真相在 TraceViewer 的 selectedId */
  onClose: () => void;
};

export function TraceInspector({
  record,
  runWindow,
  childRecords = [],
  activeTab,
  onTabChange,
  onGoto,
  onClose,
}: TraceInspectorProps) {
  if (!record) {
    return (
      <aside className={styles.inspector} aria-label="记录检查器">
        <p className={styles.emptyState}>点一条记录查看参数、结果与计时。</p>
      </aside>
    );
  }

  const window =
    runWindow ??
    ({
      runIndex: record.runIndex,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      durationMs: Math.max(0, record.endedAt - record.startedAt),
    } satisfies TraceRunWindow);
  const tabs = tabsFor(record);
  const tab = tabs.some((item) => item.id === activeTab)
    ? activeTab
    : tabs[0].id;
  const offsetMs = Math.max(0, record.startedAt - window.startedAt);
  const title = titleOf(record);
  const metrics = metricsOf(record, offsetMs);

  return (
    <aside
      className={styles.inspector}
      aria-label="记录检查器"
      data-kind={record.kind}
    >
      <div className={styles.head}>
        <div className={styles.kicker}>
          <i className={styles.dot} />
          <span>
            {kindLabelOf(record)} · 第 {record.turn} 轮
          </span>
          <span className={styles.id}>{record.id}</span>
          <button
            type="button"
            className={styles.close}
            aria-label="关闭详情"
            title="关闭详情"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <h2
          className={`${styles.title}${
            isToolRecord(record) ? "" : ` ${styles.titleProse}`
          }`}
        >
          {title}
        </h2>
        <div className={styles.metrics}>
          {metrics.map((metric) => (
            <span className={styles.metric} key={metric.k}>
              <span className={styles.metricKey}>{metric.k}</span>
              <span className={styles.metricValue}>{metric.v}</span>
            </span>
          ))}
        </div>
      </div>

      <div className={styles.tabs} role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === tab}
            className={`${styles.tab}${item.id === tab ? ` ${styles.on}` : ""}`}
            onClick={() => onTabChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className={styles.body}>
        {tab === "diff" ? <DiffTab record={record} /> : null}
        {tab === "params" ? <ParamsTab record={record} /> : null}
        {tab === "result" ? <ResultTab record={record} /> : null}
        {tab === "text" ? <TextTab record={record} /> : null}
        {tab === "timing" ? (
          <TimingTab
            record={record}
            window={window}
            offsetMs={offsetMs}
            childRecords={childRecords}
            onGoto={onGoto}
          />
        ) : null}
      </div>
    </aside>
  );
}

function DiffTab({ record }: { record: TraceRecord }) {
  if (!record.diff)
    return <p className={styles.empty}>（这一步没有改动可看）</p>;
  // 复用转录那把 diff 块（C151）：同一套 +A −R 与红绿，不另画一种
  return <DiffBlock {...record.diff} />;
}

function ParamsTab({ record }: { record: TraceRecord }) {
  return (
    <>
      <pre className={styles.code}>{paramsOf(record)}</pre>
      <p className={styles.codeMeta}>
        {(record.argsText?.length ?? 0).toLocaleString("en-US")} 字符 · 完整入参
      </p>
    </>
  );
}

function ResultTab({ record }: { record: TraceRecord }) {
  const text = record.resultText;
  if (!text) return <p className={styles.empty}>（无输出）</p>;
  if (isMarkdownText(text)) {
    return (
      <>
        <div className={styles.md}>
          <Markdown>{text}</Markdown>
        </div>
        <p className={styles.codeMeta}>
          {text.length.toLocaleString("en-US")} 字符 · 完整出参 · Markdown
          已渲染
        </p>
      </>
    );
  }
  return (
    <>
      <pre className={styles.code}>{text}</pre>
      <p className={styles.codeMeta}>
        {text.length.toLocaleString("en-US")} 字符 · 完整出参
      </p>
    </>
  );
}

function TextTab({ record }: { record: TraceRecord }) {
  if (!record.text) {
    return (
      <p className={styles.empty}>
        {record.kind === "model"
          ? "这条助手消息只调用了工具，没有正文。"
          : "（无内容）"}
      </p>
    );
  }
  return (
    <>
      {record.kind === "model" ? (
        <div className={styles.md}>
          <Markdown>{record.text}</Markdown>
        </div>
      ) : (
        <div className={styles.prose}>{record.text}</div>
      )}
      {record.kind === "model" && record.tokens !== undefined ? (
        <p className={styles.codeMeta}>
          {record.chars ?? 0} 字 · {record.tokens.toLocaleString("en-US")}{" "}
          tokens
        </p>
      ) : null}
    </>
  );
}

type TimingTabProps = {
  record: TraceRecord;
  window: TraceRunWindow;
  offsetMs: number;
  childRecords: TraceRecord[];
  onGoto: (id: string) => void;
};

function TimingTab({
  record,
  window,
  offsetMs,
  childRecords,
  onGoto,
}: TimingTabProps) {
  const duration = record.durationMs;
  const total = window.durationMs;
  const left = total > 0 ? Math.min(100, (offsetMs / total) * 100) : 0;
  const width =
    duration !== undefined && total > 0
      ? Math.max((duration / total) * 100, 0.5)
      : 0;

  const links = numberedChildren(childRecords);

  return (
    <>
      {duration !== undefined ? (
        <div className={styles.timebar}>
          <span
            style={{
              left: `${left.toFixed(2)}%`,
              width: `${width.toFixed(2)}%`,
            }}
          />
        </div>
      ) : null}
      <dl className={styles.kv}>
        <dt>开始偏移</dt>
        <dd>+{seconds(offsetMs)}</dd>
        <dt>耗时</dt>
        <dd>{duration === undefined ? "未记录" : formatMs(duration)}</dd>
        <dt>结束偏移</dt>
        <dd>
          {duration === undefined
            ? "未记录"
            : `+${seconds(offsetMs + duration)}`}
        </dd>
        <dt>占本次运行</dt>
        <dd>{percentOf(duration, total)}</dd>
      </dl>
      {duration === undefined ? (
        <p className={styles.codeMeta}>只记录了开始位置；没有编造耗时。</p>
      ) : null}

      {links.length > 0 ? (
        <>
          <div className={styles.sectionLabel}>内部调用</div>
          <div className={styles.childLinks}>
            {links.map(({ child, label }) => (
              <button
                key={child.id}
                type="button"
                className={styles.childLink}
                onClick={() => onGoto(child.id)}
              >
                <span className={styles.childNum}>{label}</span>
                <span>{child.label || kindLabelOf(child)}</span>
                <span className={styles.childMs}>
                  {child.durationMs === undefined
                    ? "—"
                    : formatMs(child.durationMs)}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

function metricsOf(
  record: TraceRecord,
  offsetMs: number,
): Array<{ k: string; v: string }> {
  const metrics = [{ k: "开始", v: `+${seconds(offsetMs)}` }];
  if (isToolRecord(record)) {
    metrics.push({
      k: "耗时",
      v: record.durationMs === undefined ? "—" : formatMs(record.durationMs),
    });
    metrics.push({
      k: "结束",
      v:
        record.durationMs === undefined
          ? "—"
          : `+${seconds(offsetMs + record.durationMs)}`,
    });
  } else if (record.kind === "user") {
    metrics.push({ k: "字数", v: String(record.chars ?? 0) });
  } else if (record.kind === "model") {
    metrics.push({
      k: "字数",
      v: record.chars ? String(record.chars) : "—",
    });
    metrics.push({
      k: "tok",
      v: record.tokens === undefined ? "—" : formatTokens(record.tokens),
    });
  }
  return metrics;
}

function titleOf(record: TraceRecord): string {
  if (isToolRecord(record)) return record.label;
  if (record.kind === "user") return "用户指令";
  if (record.kind === "model") return "模型输出";
  return record.label;
}

function percentOf(duration: number | undefined, total: number): string {
  if (duration === undefined) return "—";
  if (total <= 0) return "0.0%";
  return `${((duration / total) * 100).toFixed(1)}%`;
}

function numberedChildren(
  children: TraceRecord[],
): Array<{ child: TraceRecord; label: string }> {
  let number = 0;
  return children.map((child) => ({
    child,
    label: isToolRecord(child) ? `#${(number += 1)}` : kindLabelOf(child),
  }));
}
