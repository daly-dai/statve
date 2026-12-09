"use client";

// ============================================================
// summary —— 「请求」观察页的头行 + 读数条（C87）
// ============================================================
// 两块都只读 `RequestView`。抽出来的理由：页面的壳要短（500 行上限），
// 而"读数条"是纯展示、可以独立看。
// ============================================================

import { approvalModeLabel } from "@/app/lib/approval-modes";
import type { RequestView } from "@/app/lib/request-view";
import styles from "./index.module.css";

export function Header({
  view,
  loading,
  onReload,
}: {
  view: RequestView;
  loading: boolean;
  onReload: () => void;
}) {
  return (
    <div className={styles.head}>
      <div>
        <h1 className={styles.title}>请求</h1>
        <p className={styles.lede}>
          这一屏是<b>下一次请求</b>
          会发出去的东西：系统提示词、工具清单、上下文摘要、
          模型与审批。每次打开或点「重新抓取」都重新装配 —— 不缓存。
        </p>
      </div>
      <div className={styles.headActions}>
        <span className={styles.fetched}>
          抓取于 {new Date(view.fetchedAt).toLocaleTimeString()}
        </span>
        <button
          type="button"
          className={styles.button}
          onClick={onReload}
          disabled={loading}
        >
          {loading ? "抓取中…" : "重新抓取"}
        </button>
      </div>
    </div>
  );
}

export function Readouts({ view }: { view: RequestView }) {
  // 缺 key 时模型不可用，但提示词 / 工具照常能看
  const model = "error" in view.model ? "不可用" : view.model.model;
  return (
    <dl className={styles.readouts}>
      <Readout label="模型" value={model} mono />
      <Readout label="审批模式" value={approvalModeLabel(view.approval.mode)} />
      <Readout label="工作空间" value={view.workspaceRoot} mono />
      <Readout
        label="上下文"
        value={`${view.context.count} 条 · ${view.context.chars.toLocaleString()} 字符`}
      />
      <Readout label="工具" value={`${view.tools.count} 把`} />
      <Readout
        label="提示词"
        value={`${view.prompt.chars.toLocaleString()} 字符 · #${view.prompt.hash}`}
        mono
      />
    </dl>
  );
}

function Readout({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className={styles.readout}>
      <dt>{label}</dt>
      <dd className={mono ? styles.mono : undefined} title={value}>
        {value}
      </dd>
    </div>
  );
}
