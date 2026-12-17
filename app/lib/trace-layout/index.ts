// ============================================================
// trace-layout —— 把折叠结果 + run 元信息排成「视图行」（纯函数）
// ============================================================
//
// 为什么单独一层（AGENTS 11.9）：这是**纯数据变换**，不含 React 状态/副作用，
// 所以它属于 `app/lib/` 而不是组件里的 useMemo——node 环境可单测，不用 jsdom。
//
// 它干这些事：
//   1. 插「run 分隔」与「轮次分隔」——把平铺 records 排成有层次的视图行
//   2. 「只看错误」/ 搜索过滤：过滤**记录**，然后**重建**分隔条（不留空壳）
//   3. 工具栏读数（总量）
//   4. 轮次可见条数与一次运行的时间窗（泳道 / 检查器用）
//
// ⚠️ **runIndex 的约定（重要的隐式契约，写在这里以免以后忘）**：
//   `runMetas[i]` 就代表 `runIndex === i`。两边顺序由**同一个**排序决定——
//   `listTraceFiles` 按 runId 升序（runId 含定宽 ISO 时间戳 → 字典序 = 时间序）。
//   客户端的加载顺序必须与它一致：先取列表、再按同一顺序取每个 run 的 entries。
//   列表接口会把"不是轨迹"的文件丢掉，客户端也就不会去取它，所以两边不会错位。
// ============================================================

import type { TraceMeta } from "@/lib/trace";
import type { TraceFold, TraceRecord } from "@/app/lib/trace-steps";

/** run 分隔条（A3 决策 e：多次 run 是一条连续时间线，用分隔条标记边界） */
export type RunSeparator = {
  kind: "run";
  key: string;
  runIndex: number;
  /** 列表接口给的元信息（可能还没加载回来） */
  meta?: TraceMeta;
  /** 这个 run 下**当前可见**的记录条数——与它下面真正渲染出来的行数一致 */
  shown: number;
};

/** 轮次分隔条（对应原型的 T1 / T2 刻度） */
export type TurnSeparator = {
  kind: "turn";
  key: string;
  runIndex: number;
  turn: number;
  /** 该轮首条人类指令的封顶预览；该轮没有人类消息时为空串 */
  prompt: string;
  /** 这一轮当前可见的记录数（含嵌套子调用） */
  shown: number;
};

export type RecordItem = {
  kind: "record";
  key: string;
  record: TraceRecord;
  /** 嵌套调用的直接子记录（工具调用 / 嵌套审批信号），按事件出现顺序 */
  children: TraceRecordNode[];
};

export type TraceRecordNode = {
  record: TraceRecord;
  children: TraceRecordNode[];
};

export type TraceViewItem = RunSeparator | TurnSeparator | RecordItem;

/** 工具栏读数——**总量**，不随「只看错误」变化（读数描述的是这次运行） */
export type TraceCounts = {
  runs: number;
  turns: number;
  steps: number;
  errors: number;
};

export type TraceView = {
  items: TraceViewItem[];
  counts: TraceCounts;
};

export function buildTraceView(
  fold: TraceFold,
  runMetas: Array<TraceMeta | undefined>,
  options: { onlyErrors?: boolean; query?: string } = {},
): TraceView {
  const visible = visibleRecords(fold, options);
  const filtering = Boolean(options.onlyErrors || options.query?.trim());

  const recordsByRun = groupByRun(visible);
  const prompts = promptLookup(fold);
  const shownByTurn = countByTurn(visible);

  const items: TraceViewItem[] = [];
  for (let runIndex = 0; runIndex < runMetas.length; runIndex++) {
    const records = recordsByRun.get(runIndex) ?? [];
    const roots = buildForest(records);

    // 「只看错误」时，一条错都没有的 run 不占位——空分隔条只是噪音。
    // 不过滤时**哪怕 0 条也要出现**：崩掉的残 run（completed: false、没写几条）
    // 恰恰是最需要被看见的那种，不能因为它空就消失。
    if (filtering && roots.length === 0) continue;

    items.push({
      kind: "run",
      key: `run-${runIndex}`,
      runIndex,
      meta: runMetas[runIndex],
      shown: countNodes(roots),
    });

    let lastTurn = -1;
    for (const node of roots) {
      const record = node.record;
      // 轮次号在每个 run 内从 1 重来，所以 lastTurn 在 run 边界重置
      if (record.turn !== lastTurn) {
        lastTurn = record.turn;
        items.push({
          kind: "turn",
          key: `turn-${runIndex}-${record.turn}`,
          runIndex,
          turn: record.turn,
          prompt: prompts.get(`${runIndex}:${record.turn}`) ?? "",
          shown: shownByTurn.get(`${runIndex}:${record.turn}`) ?? 0,
        });
      }
      items.push({
        kind: "record",
        key: record.id,
        record,
        children: node.children,
      });
    }
  }

  return {
    items,
    counts: {
      runs: runMetas.length,
      turns: fold.outline.turns.length,
      steps: fold.records.length,
      errors: fold.outline.errors.length,
    },
  };
}

export type TraceRunWindow = {
  runIndex: number;
  startedAt: number;
  endedAt: number;
  /** endedAt - startedAt；可能为 0（极短或只有同一毫秒的记录） */
  durationMs: number;
};

/**
 * 一次运行的时间窗：起点优先用 run 元信息（trace_start），终点取记录里最大的
 * endedAt。时间缺字段的记录以 startedAt 兜底；没有任何记录时返回 undefined。
 */
export function traceRunWindow(
  fold: TraceFold,
  runMetas: Array<TraceMeta | undefined>,
  runIndex: number,
): TraceRunWindow | undefined {
  const records = fold.records.filter((record) => record.runIndex === runIndex);
  if (records.length === 0) return undefined;

  const earliest = Math.min(...records.map((record) => record.startedAt));
  const startedAt = runMetas[runIndex]?.startedAt ?? earliest;
  let endedAt = startedAt;
  for (const record of records) {
    const toolEnd = record.startedAt + (record.durationMs ?? 0);
    endedAt = Math.max(endedAt, record.endedAt, toolEnd);
  }
  return {
    runIndex,
    startedAt,
    endedAt,
    durationMs: Math.max(0, endedAt - startedAt),
  };
}

// ------------------------------------------------------------
// 纯辅助
// ------------------------------------------------------------

function groupByRun(records: TraceRecord[]): Map<number, TraceRecord[]> {
  const grouped = new Map<number, TraceRecord[]>();
  for (const record of records) {
    const bucket = grouped.get(record.runIndex);
    if (bucket) bucket.push(record);
    else grouped.set(record.runIndex, [record]);
  }
  return grouped;
}

function countByTurn(records: TraceRecord[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of records) {
    const key = `${record.runIndex}:${record.turn}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * 把扁平记录按 parentId 挂成树。
 *
 * 只认**排在当前记录之前**的父记录：真实事件里父工具一定先 start 再调子工具；
 * 这样坏数据里的环（A→B→A）会退化成顶层记录，而不是让整棵树消失。
 */
function buildForest(records: TraceRecord[]): TraceRecordNode[] {
  const nodes: TraceRecordNode[] = records.map((record) => ({
    record,
    children: [],
  }));
  const indexById = new Map(records.map((record, index) => [record.id, index]));
  const roots: TraceRecordNode[] = [];

  records.forEach((record, index) => {
    const parentIndex = record.parentId
      ? indexById.get(record.parentId)
      : undefined;
    if (parentIndex !== undefined && parentIndex < index) {
      nodes[parentIndex].children.push(nodes[index]);
    } else {
      roots.push(nodes[index]);
    }
  });

  return roots;
}

/** 「只看错误」时保留出错的记录及其所有祖先，作为上下文。 */
function withErrorAncestors(records: TraceRecord[]): TraceRecord[] {
  const byId = new Map(records.map((record) => [record.id, record]));
  const visible = new Set<string>();

  for (const record of records) {
    if (record.kind !== "error") continue;
    let current: TraceRecord | undefined = record;
    while (current && !visible.has(current.id)) {
      visible.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }

  return records.filter((record) => visible.has(record.id));
}

/**
 * 搜索：命中的记录保留祖先 + 显示它的后代；无父记录的命中仍按顶层出现。
 * 只判断真实存在的内容字段（label / 正文 / 入参 / 出参），不搜视图拼出来的文案。
 */
function withSearch(records: TraceRecord[], rawQuery: string): TraceRecord[] {
  const needle = rawQuery.trim().toLowerCase();
  if (!needle) return records;

  const byId = new Map(records.map((record) => [record.id, record]));
  const children = new Map<string, TraceRecord[]>();
  for (const record of records) {
    if (!record.parentId) continue;
    const list = children.get(record.parentId);
    if (list) list.push(record);
    else children.set(record.parentId, [record]);
  }

  const visible = new Set<string>();
  const includeDescendants = (id: string): void => {
    for (const child of children.get(id) ?? []) {
      if (visible.has(child.id)) continue;
      visible.add(child.id);
      includeDescendants(child.id);
    }
  };

  for (const record of records) {
    const hay = [record.label, record.text, record.argsText, record.resultText]
      .filter(Boolean)
      .join("\n")
      .toLowerCase();
    if (!hay.includes(needle)) continue;

    visible.add(record.id);
    let parentId = record.parentId;
    while (parentId && !visible.has(parentId)) {
      visible.add(parentId);
      parentId = byId.get(parentId)?.parentId;
    }
    includeDescendants(record.id);
  }
  return records.filter((record) => visible.has(record.id));
}

function visibleRecords(
  fold: TraceFold,
  options: { onlyErrors?: boolean; query?: string },
): TraceRecord[] {
  let records = fold.records;
  if (options.query?.trim()) records = withSearch(records, options.query);
  if (options.onlyErrors) {
    const allowed = new Set(
      withErrorAncestors(fold.records).map((record) => record.id),
    );
    records = records.filter((record) => allowed.has(record.id));
  }
  return records;
}

function countNodes(nodes: TraceRecordNode[]): number {
  return nodes.reduce(
    (total, node) => total + 1 + countNodes(node.children),
    0,
  );
}

/** `runIndex:turn` → 该轮指令预览（轮次号跨 run 重复，所以键必须带 runIndex） */
function promptLookup(fold: TraceFold): Map<string, string> {
  return new Map(
    fold.outline.turns.map((turn) => [
      `${turn.runIndex}:${turn.turn}`,
      turn.prompt,
    ]),
  );
}
