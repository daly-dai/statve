"use client";

// ============================================================
// skill-card —— 「宿主往上下文里注入了一块东西」（C8 T7；C155 改成工具行同族）
// ============================================================
// 为什么必须有这一行：手势加载（你打 `/名字`）注入的是一条 **role="user"**
// 的消息，而 message-row 把任何 user 消息都渲染成「你」说的话 —— 那是
// **事实错误**（那句话不是你打的）。所以这条消息不进 Row：没有发言人栏，
// 也就没有"你"这个标签。
//
// C155（2026-12-29）：它和工具行在同一个过程组里并排出场，长得却像两个控件。
// 现在改成**工具行同族的一行**（样式 `composes` 自 tool-row.module.css，不另写一份）：
//   - 行首 Sparkles 图标（琥珀 = 宿主注入，不是一次工具调用）
//   - `/技能名` + 灰色「上下文注入」+ 右侧「4,612 字符」
//   - 整行可点展开，展开体复用 `.stepBody` + 一个「复制全文」
//   - 正文仍是原文（信封 + 正文）、等宽、pre-wrap、**不做 Markdown 渲染**
// 原型：workspace/prototype-skill-injection-row.html（Designer 定稿，Owner 认可）
// ============================================================

import { useState } from "react";
import { Button } from "@/app/components/ui/button";
import { ChevronDownIcon, SparklesIcon } from "../ui/icons";
import styles from "./index.module.css";

type SkillCardProps = {
  /** 技能名（身份 = 目录名），展示成 `/名字` —— 跟你在输入框里打的对得上 */
  name: string;
  /** 注入给模型的**原文**（信封 + 正文），默认折叠，点开才看 */
  payload: string;
};

export function SkillCard({ name, payload }: SkillCardProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(payload);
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
        data-injected="true"
      >
        <span className={styles.stepCat} aria-hidden="true">
          {/* 与工具行同一格两态（2026-12-31）：默认 Sparkles，悬停 / 展开换箭头；
              尺寸与工具行一致：类别图标 14px、箭头 16px（视觉对齐） */}
          <SparklesIcon size={14} className={styles.stepIcon} />
          <ChevronDownIcon size={16} className={styles.stepChevron} />
        </span>
        <span className={styles.stepName}>/{name}</span>
        <span className={styles.stepArg}>上下文注入</span>
        {/* 它吃了多少上下文 —— 折着也能看见，因为这是这一行唯一量化的代价 */}
        <span className={styles.stepStatus}>
          <span>{payload.length.toLocaleString("en-US")} 字符</span>
        </span>
      </button>

      {open && (
        <div className={styles.stepBody}>
          <div className={styles.stepTools}>
            <Button variant="default" size="small" onClick={copy}>
              {copied ? "已复制" : "复制全文"}
            </Button>
          </div>
          <pre className={styles.payload}>{payload}</pre>
        </div>
      )}
    </div>
  );
}
