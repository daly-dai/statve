"use client";

// ============================================================
// ToolRow —— 过程里的一行工具调用（C57）
// ============================================================
// 职责一句话：**24px 的一行「调了什么工具」，点开才给入参 / 出参。**
//
// 为什么单独成文件：转录稿原本 480 行（AGENTS 11.9 的线是 500），
// 这一块连同它自己的三个小表（类别标记 / 状态标记 / 参数摘要）是最独立的一刀。
// 数值（24px 行 / 出参 220px 限高 + 内部滚动）对应当时的原型
// （原型文件已于 2026-12-10 清理）。
// ============================================================

import { useState, type ComponentType } from "react";
import type { ProcessStep, ToolCategory } from "../../lib/transcript";
import {
  BookOpenIcon,
  BracesIcon,
  DotIcon,
  FilePenIcon,
  GlobeIcon,
  ListChecksIcon,
  MessageCircleQuestionIcon,
  SearchIcon,
  SparklesIcon,
  TerminalIcon,
  type IconProps,
} from "../ui/icons";
import styles from "./tool-row.module.css";

/**
 * 类别标记：**图标**（2026-12-14 用户拍甲：图标替代汉字）。
 *
 * 换掉了原来的九个汉字「读 / 搜 / 写 / 令 / 取 / 问 / 计 / 技 / ·」——
 * 为什么可以不要文字：这一行右边紧跟着**工具真名**（`read_file` / `bash` …），
 * 语义在那里；行首这个 20px 的槽只回答"哪一类"。
 */
const CATEGORY_ICON: Record<ToolCategory, ComponentType<IconProps>> = {
  read: BookOpenIcon,
  search: SearchIcon,
  write: FilePenIcon,
  command: TerminalIcon,
  code: BracesIcon,
  fetch: GlobeIcon,
  ask: MessageCircleQuestionIcon,
  plan: ListChecksIcon,
  skill: SparklesIcon,
  other: DotIcon,
};

/** 状态标记：✓ 成功 / ✗ 失败 / … 还没有结果 */
const STATUS_MARK: Record<"ok" | "error" | "pending", string> = {
  ok: "✓",
  error: "✗",
  pending: "…",
};

/** 参数摘要：行上只给最关键的几项，别把整坨 JSON 摊在 24px 里 */
function argBrief(args: Record<string, unknown>): string {
  const keys = Object.keys(args);
  if (keys.length === 0) return "";
  const first = keys[0];
  const value = args[first];
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.replace(/\s+/g, " ").slice(0, 60);
}

type ToolRowProps = {
  step: Extract<ProcessStep, { kind: "tool" }>;
  /** 还在跑的那一步的实时输出（bash） */
  live: string | undefined;
};

export function ToolRow({ step, live }: ToolRowProps) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const output = step.result || live || "";
  const lines = output === "" ? 0 : output.split("\n").length;
  const CategoryIcon = CATEGORY_ICON[step.category];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      /* 剪贴板不可用就算了：内容在下面，手选也能复制 */
    }
  };

  return (
    <div>
      <button
        type="button"
        className={styles.step}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        data-status={step.status}
      >
        <span className={styles.stepCat} aria-hidden="true">
          <CategoryIcon size={14} />
        </span>
        <span className={styles.stepName}>{step.name}</span>
        <span className={styles.stepArg}>{argBrief(step.args)}</span>
        <span className={styles.stepStatus}>
          {STATUS_MARK[step.status]}
          {lines > 0 && <span className={styles.stepLines}>{lines} 行</span>}
        </span>
      </button>

      {open && (
        <div className={styles.stepBody}>
          <div>
            {Object.entries(step.args).map(([key, value]) => (
              <div key={key} className={styles.kvRow}>
                <span className={styles.kvKey}>{key}</span>
                <span className={styles.kvValue}>
                  {typeof value === "string" ? value : JSON.stringify(value)}
                </span>
              </div>
            ))}
          </div>
          <div className={styles.stepTools}>
            <button
              type="button"
              className={styles.ghost}
              onClick={() => setRaw(!raw)}
            >
              {raw ? "收起原始 JSON" : "原始 JSON"}
            </button>
            {output !== "" && (
              <button type="button" className={styles.ghost} onClick={copy}>
                {copied ? "已复制" : "复制全文"}
              </button>
            )}
          </div>
          {raw && (
            <pre className={styles.raw}>
              {JSON.stringify(step.args, null, 2)}
            </pre>
          )}
          {output !== "" && <pre className={styles.out}>{output}</pre>}
        </div>
      )}
    </div>
  );
}
