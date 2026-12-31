"use client";

// ============================================================
// ProcessGroup —— 一个回合里的「过程组」（C57）
// ============================================================
// 职责一句话：**过程那一坨的折叠头 + 展开壳**（头上一行摘要，展开是若干条 StepView）。
//
// 两个判据住在外面（app/lib/transcript）：折没折、一条算什么类型。
// 这里只管三件事：摘要文案怎么拼、什么时候可以折、以及"用户手动开过就以他为准"。
// ============================================================

import { useState } from "react";
import { ChevronDownIcon } from "../ui/icons";
import { StepView } from "./step-view";
import {
  countToolCalls,
  formatElapsed,
  type ProcessStep,
} from "../../lib/transcript";
import styles from "./process-group.module.css";

/**
 * 过程组抬头只报两个真数：执行了几条命令、调用了多少次工具（含 bash，不算
 * 思考 / 过程文字）。旧版的「N 步」把三类混在一起，「写了 N 个文件」其实是
 * 写类调用数而不是不同文件数——两者都撤掉了。
 */
function processBrief(steps: readonly ProcessStep[]): string {
  const { total, commands } = countToolCalls(steps);
  const parts: string[] = [];
  if (commands > 0) parts.push(`执行了 ${commands} 条命令`);
  if (total > 0) parts.push(`调用了 ${total} 次工具`);
  return parts.join(" · ");
}

/** 进行中的那个回合：头上说"正在干什么"（比只说"正在执行"有用） */
function liveHead(steps: readonly ProcessStep[]): string {
  const running = steps.find(
    (step) => step.kind === "tool" && step.status === "pending",
  );
  if (running === undefined || running.kind !== "tool") return "正在回复…";
  return `正在执行 ${running.name}…`;
}

type ProcessGroupProps = {
  steps: readonly ProcessStep[];
  /** 进行中：头上一行说"正在…"；默认摊开，但仍可手动折叠 */
  streaming: boolean;
  collapsedByDefault: boolean;
  toolOutputs: Record<string, string> | undefined;
  /** 跑完之后显示在文案末尾的用时（已格式化；缺时间戳时为空串） */
  durationLabel: string;
  /** 进行中的毫秒数（计时器；`undefined` = 还没拿到起点） */
  liveElapsedMs: number | undefined;
  /** 这一回合的开头不在已加载窗口里（长会话分页被截断） */
  partial?: boolean;
};

export function ProcessGroup({
  steps,
  streaming,
  collapsedByDefault,
  toolOutputs,
  durationLabel,
  liveElapsedMs,
  partial = false,
}: ProcessGroupProps) {
  // 用户手动开/关过就以他为准；没表态时**跟着判据走** —— 所以跑完会自己折起来。
  // ⚠️ 不能写成 useState(!collapsedByDefault)：初值只在挂载时算一次，而这一轮是
  // "边跑边长"的（挂载时还没回答 ⇒ false），跑完之后判据翻成 true 也没人再读一次，
  // 于是"跑完不收、刷新才收"。派生值就没有这个坑。
  const [manual, setManual] = useState<boolean | null>(null);
  const brief = processBrief(steps);
  // 头的文案 = 读数串：段落之间用 ` · `，空的那段直接不出现
  // （所以 0 步的回合头是「12 秒」，不是「 · 12 秒」）。
  const head = (
    streaming
      ? [
          liveHead(steps),
          liveElapsedMs === undefined ? "" : formatElapsed(liveElapsedMs),
        ]
      : [brief, durationLabel]
  )
    .filter((part) => part !== "")
    .join(" · ");
  // 2026-12-31：运行中也能展开 / 收起（用户要求）—— 只要有步骤就能点。
  // 默认摊开给实时过程看；用户手动开 / 关过就以他为准（含跑完那一刻，不覆盖）。
  const canCollapse = steps.length > 0;
  const open = canCollapse ? (manual ?? !collapsedByDefault) : true;

  return (
    <div className={styles.process} data-open={open}>
      <button
        type="button"
        className={styles.processHead}
        onClick={() => canCollapse && setManual(!open)}
        aria-expanded={canCollapse ? open : undefined}
        title={head}
        disabled={!canCollapse}
      >
        {/* 行首箭头：**它**才是"这行能展开"的信号（下划线是分隔，两件事别挤在一起）。
            还没有步骤时这个槽位留空 —— 没东西可折，不出箭头。 */}
        <span className={styles.processLead} aria-hidden="true">
          {canCollapse && <ChevronDownIcon size={16} />}
        </span>
        <span className={styles.processLabel}>{head}</span>
        {partial && (
          <span
            className={styles.partialNote}
            title="更早的消息还没加载，这里的用时和计数只算已加载的部分"
          >
            仅已加载部分
          </span>
        )}
      </button>
      {open && steps.length > 0 && (
        <div className={styles.processBody}>
          {steps.map((step, i) => (
            <StepView
              key={`${step.kind}-${i}`}
              step={step}
              toolOutputs={toolOutputs}
              // 只有最后一条可能是"正在长"的那条（思考在跑时才有 running 态）
              running={streaming && i === steps.length - 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}
