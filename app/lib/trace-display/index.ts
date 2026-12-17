// ============================================================
// trace-display —— 轨迹视图的纯展示变换
// ============================================================
// 供列表 / 泳道 / 检查器共用的格式判断与文案拼装。
// 这里不碰 React：同样的输入永远给出同样的输出，可在 node 环境直接测。

import type { TraceMeta } from "@/lib/trace";
import { formatMs, formatTokens } from "../format";
import type { TraceRecordNode } from "../trace-layout";
import type { TraceRecord } from "../trace-steps";

export function isToolRecord(record: TraceRecord): boolean {
  return record.kind === "tool" || record.kind === "error";
}

export function kindLabelOf(record: TraceRecord): string {
  if (record.kind === "user") return "指令";
  if (record.kind === "model") return "输出";
  if (record.kind === "error") return "错误";
  if (record.kind === "signal") return "信号";
  return "工具";
}

export function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** 列表里非工具行的摘要：正文压成一行；没有正文的助手消息给占位说明。 */
export function summaryOf(record: TraceRecord): string {
  if (record.text) return oneLine(record.text);
  if (record.kind === "model") return "（仅工具调用）";
  return record.label || "—";
}

/**
 * 工具行里常驻的入参摘要。
 * 实测数据里同一个键顺序不一：按人读得懂的那几个优先，其余只取前三个。
 */
export function argSnippetOf(record: TraceRecord): string {
  try {
    const args = parseObject(record.argsText);
    if (!args) return oneLine(record.argsText ?? "");
    if (typeof args.code === "string") return oneLine(args.code);

    const bits: string[] = [];
    for (const key of ["city_name", "days", "granularity", "detail"]) {
      const value = args[key];
      if (value === undefined) continue;
      const entry = encodedField(key, value);
      if (entry !== undefined) bits.push(entry);
    }
    if (bits.length === 0) bits.push(...firstFieldsOf(args));
    return bits.join(" · ");
  } catch {
    return oneLine(record.argsText ?? "");
  }
}

/** 参数 tab 的文本：普通 JSON 缩进；codemode 把 code 字段取出当脚本原文。 */
export function paramsOf(record: TraceRecord): string {
  const raw = record.argsText ?? "";
  if (!raw) return "—";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (record.label === "codemode") {
      const code = codeFieldOf(parsed);
      if (code !== undefined) return code;
    }
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

/** 行尾的「开始偏移 · 已有读数」。耗时缺失时沿用 v1 的运行中 / 中断判断，不编数。 */
export function rowMetaOf(
  record: TraceRecord,
  runStartedAt: number,
  runMeta?: TraceMeta,
): string {
  const offset = `+${seconds(record.startedAt - runStartedAt)}`;
  if (record.durationMs !== undefined) {
    return `${offset} · ${formatMs(record.durationMs)}`;
  }
  if (isToolRecord(record)) {
    return `${offset} · ${runMeta?.completed === false ? "中断" : "运行中"}`;
  }
  if (record.kind === "user") {
    return `${offset} · ${record.chars ?? 0} 字`;
  }
  if (record.kind === "model") {
    return record.tokens === undefined
      ? offset
      : `${offset} · ${formatTokens(record.tokens)} tok`;
  }
  return offset;
}

/** 行里的「↳ N 次 / M 失败」：只数工具记录，不把审批信号算成调用。 */
export function summarizeChildren(children: TraceRecordNode[]): {
  calls: number;
  errors: number;
} {
  return children.reduce(
    (summary, node) => {
      const nested = summarizeChildren(node.children);
      return {
        calls:
          summary.calls + (isToolRecord(node.record) ? 1 : 0) + nested.calls,
        errors:
          summary.errors +
          (node.record.kind === "error" ? 1 : 0) +
          nested.errors,
      };
    },
    { calls: 0, errors: 0 },
  );
}

/**
 * 是否是 Markdown 结果：按内容而不是工具名。
 * 这些标记已足够覆盖本仓库真实出参（标题 / 粗体 / 列表 / 引用 / 代码块 / 表格），
 * 纯 JSON、纯文本会落回原文；代码围栏是明确标记，避免误判 JSON。
 */
export function isMarkdownText(text: string): boolean {
  const normalized = text.replace(/\r\n?/g, "\n");
  return (
    /^#{1,6}\s/m.test(normalized) ||
    /\*\*[^*\n]+\*\*/.test(normalized) ||
    /^\s*(?:[-*+]|\d+\.)\s+\S/m.test(normalized) ||
    /^>\s?/m.test(normalized) ||
    /^```/m.test(normalized) ||
    (/^\|.*\|\s*$/m.test(normalized) && /^\|[\s:|-]+\|\s*$/m.test(normalized))
  );
}

function parseObject(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

function encodedField(key: string, value: unknown): string | undefined {
  const encoded = JSON.stringify(value);
  return encoded === undefined ? undefined : `${key}: ${encoded}`;
}

function firstFieldsOf(args: Record<string, unknown>): string[] {
  const bits: string[] = [];
  for (const [key, value] of Object.entries(args).slice(0, 3)) {
    const entry = encodedField(key, value);
    if (entry !== undefined) bits.push(entry);
  }
  return bits;
}

function codeFieldOf(parsed: unknown): string | undefined {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }
  const code = (parsed as Record<string, unknown>).code;
  return typeof code === "string" ? code : undefined;
}
