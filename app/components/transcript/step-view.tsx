"use client";

// ============================================================
// StepView —— 过程里的"一条"：按 kind 分派到各自的渲染（C57）
// ============================================================
// 职责一句话：**手里有一条 ProcessStep，决定它长什么样。**
//
// 四种：工具行（ToolRow）/ 思考行（ReasoningRow）/ 中途叙述（正文段落）/
// 非对话记录（技能卡片 or 一行标签）。这一层很薄，但它把"分派"这件事
// 从过程组里拿出来了 —— 否则过程组要同时管折叠状态和四种渲染。
// ============================================================

import { Markdown } from "../../markdown";
import { SkillCard } from "../skill-card";
import { ReasoningRow } from "./reasoning-row";
import { ToolRow } from "./tool-row";
import type { ProcessStep } from "../../lib/transcript";
import styles from "./step-view.module.css";

export function StepView({
  step,
  toolOutputs,
  running,
}: {
  step: ProcessStep;
  toolOutputs: Record<string, string> | undefined;
  /** 是不是"正在跑的最后一条"（只有它显示进行中的态） */
  running: boolean;
}) {
  if (step.kind === "tool") {
    return <ToolRow step={step} live={toolOutputs?.[step.id]} />;
  }
  if (step.kind === "reasoning") {
    return <ReasoningRow step={step} running={running} />;
  }
  if (step.kind === "text") {
    // 中途叙述走 Markdown（C97）：模型会在这里写整段分析（标题 / 列表 / 表格），
    // 用 `<p>` 原样输出等于把结构标记当字面量。字号由 CSS 压在 13px —— 它是过程，
    // 不是第二个回答区（15px 留给最终回答）。
    return (
      <div className={styles.processText}>
        <Markdown>{step.text}</Markdown>
      </div>
    );
  }
  if (step.note === "skill" && step.name !== undefined) {
    return <SkillCard name={step.name} payload={step.text} />;
  }
  return <span className={styles.noteLabel}>{step.label}</span>;
}
