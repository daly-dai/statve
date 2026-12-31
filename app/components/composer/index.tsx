"use client";

// ============================================================
// Composer —— 指令台：输入框卡片 + 工具栏 + 底栏读数（2026-11-19 从 page.tsx 拆出）
// ============================================================
// 职责一句话：**把用户的话送出去的那个框**（含发送/停止、审批档位、命令补全接线、读数）。
//
// 为什么拆：page.tsx 727 行超线（AGENTS 11.9）。这一刀最大（约 180 行），
// 因为它把四样东西攒在了一起：卡片、文本区、工具栏、底栏。
//
// ⚠️ 三条硬约束（C57 定案，拆的时候一条都不能破）：
//   ① **输入框不许重挂**：空会话 ↔ 有对话只换 props 与 `data-empty` 的 CSS，
//      绝不换父级。换父级 = 重挂 textarea = 焦点和没发出去的字一起丢
//      （DSH 在 EmptyHero.tsx 顶部专门写了这条）。
//   ② **审批/提问卡出现时不能卸载它**：`covered` 只是把它 absolute +
//      visibility:hidden 藏起来（DOM 和 ref 保留），卡一关就恢复
//      —— 规则见 app/page.module.css 的 `.decisionHost` / 这里的 `.consoleCovered`。
//   ③ **只收 props、不读 store**：这个组件不知道 session / store 的存在，
//      运行态由页面以 `run` / `state` 两组值喂进来。
// ============================================================

import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import styles from "./index.module.css";
import { ApprovalModeMenu } from "../approval-mode-menu";
import { ClearSessionConfirm } from "../clear-session-confirm";
import type { ReactNode } from "react";
import { TriggerMenu } from "../trigger-menu";
import { ContextMeter } from "../context-meter";
import { ConnectionNotice, type ConnectionState } from "../connection-notice";
import { StopIcon, ArrowUpIcon, FolderIcon } from "../ui/icons";
import { SkillChip } from "../skill-chip";
import { formatTokens } from "@/app/lib/format";
import { useSpring } from "@/app/lib/motion/use-spring";
import type { ContextPressure } from "@/app/lib/context-occupancy";
import type { CacheStats } from "@/app/lib/cache-stats";
import type { CommandMenuState } from "@/app/lib/use-command-menu";
import type { ApprovalMode } from "@/app/services/chat/types";
import type { SessionStats } from "@/lib/types";

// ============ 文案与空态零件（纯函数，不碰状态） ============

/**
 * 输入框的提示语。
 *
 * 以前是两句（"还没有会话"时换成「先在工作空间里开一个会话」）—— C67 之后
 * 那种情况**根本不渲染输入台**（右栏只留一句话，见 `<NoSessionHint>`），
 * 所以这句只剩一个值、也不再需要三元。
 *
 * ⚠️ 必须定义在组件**之前**：eslint 的 `no-use-before-define` 会报（常量不提升）。
 */
const COMPOSER_PLACEHOLDER = "描述你想要构建的内容，/ 调用指令，@ 引用文件";

function readoutText(
  stats: SessionStats,
  readouts: { pending: boolean; error: string },
): string {
  if (readouts.pending) return "读数加载中…";
  if (readouts.error) return "读数暂不可用";
  const tokenText =
    stats.tokensKnown === false ? "—" : formatTokens(stats.tokens);
  return `${stats.turns} 轮 · ${stats.tools} 工具 · ${tokenText} token`;
}

/** 发送 / 停止钮的真实弹簧参数（原型同款：按下 0.9、松手带一点回弹） */
const PRESS_SPRING = { response: 0.3, damping: 0.6 };

type ComposerProps = {
  /** useCommandMenu 的整套返回值：输入值 / 快照 / 键盘导航 / 提交 */
  command: CommandMenuState;
  /** 权限模式（原叫审批档位）：工具栏左侧那个下拉（C116） */
  approval: {
    mode: ApprovalMode;
    onChange: (mode: ApprovalMode) => void;
    /** 「本次会话允许」过的工具名（C146）；每个名字是一颗可撤销 chip */
    allowedTools: string[];
    onRevoke: (tool: string) => void;
  };
  /** 本次 run 的运行态：发送按钮「变身」成停止键要它 */
  run: { loading: boolean; runId: string; stop: (runId: string) => void };
  /** 会话级读数（底栏：轮次 / 工具数 / token） */
  stats: SessionStats;
  /** 上下文占用（圆环；无数据时不渲染） */
  contextPressure: ContextPressure | undefined;
  /** 读数占位 + 断流重连提示（都挂在输入框上） */
  ui: {
    readouts: { pending: boolean; error: string };
    connection: ConnectionState;
  };
  /** 这一轮的缓存命中读数（C68）：圆环面板里的三行。缺席 = provider 没报 */
  cacheStats: CacheStats | undefined;
  /** 输入框右下角的模型入口（C25）：由页面接 ModelPicker，Composer 不认识模型服务 */
  modelPicker: ReactNode;
  /** 当前模型不可用时的提示（C25，输入框上方；不静默回退） */
  modelNotice?: string;
  /** 空会话：卡片内顶部那行工作空间名 + 换一句 placeholder */
  empty: { visible: boolean; workspaceName?: string };
  /** 当前会话标题：/clear 的确认框要说明清空的是哪一条（C167） */
  sessionTitle?: string;
  /**
   * 输入台的可用性与遮挡。
   * ⚠️ C67 起**没有**"没有会话就不能发"这一档了 —— 无会话时页面根本不渲染输入台，
   * 所以 `disabled` 只表示"本次 run 还在跑"。
   */
  state: { disabled: boolean; covered: boolean };
};

export function Composer({
  command,
  approval,
  run,
  stats,
  contextPressure,
  ui,
  cacheStats,
  modelPicker,
  modelNotice,
  empty,
  sessionTitle,
  state,
}: ComposerProps) {
  const {
    input,
    inputRef,
    panel,
    menuRef,
    armedSkill,
    clearArmedSkill,
    handleInputChange,
    handleCursorMove,
    handleKeyDown,
    handleBlur,
    submit,
  } = command;

  // 被卡片占位时的隐藏态：absolute + visibility:hidden（而不是 display:none）
  // ——不占文档流，卡片独占决策区，视觉与改造前等价；同时不接收点击。
  const formClass = state.covered
    ? `${styles.console} ${styles.consoleCovered}`
    : styles.console;

  return (
    <>
      <ConnectionNotice state={ui.connection} />
      {modelNotice ? (
        <div className={styles.modelNotice} role="alert">
          <span className={styles.noticeMark} aria-hidden="true">
            !
          </span>
          <span>{modelNotice}</span>
        </div>
      ) : null}
      <form
        className={formClass}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className={styles.consoleFrame}>
          {/* 空会话：工作空间落在卡片内部的顶部左侧 —— 纯文本（位置先占住；
            以后要能切换，把它换成 button + 菜单，排版不用动） */}
          {workspaceRow(empty)}
          {/* C13 命令补全面板：贴输入框上方浮起；键盘导航在 textarea
            onKeyDown 处理（焦点始终在输入框，只移高亮项）。
            display:contents —— 包裹 div 不生成盒模型，不占 consoleFrame
            grid 的子项位（否则 popup 会把两列布局撑成两行），
            popup 的 absolute 定位祖先仍是 consoleFrame。 */}
          {panel.open && (
            <div ref={menuRef} className={styles.commandLayer}>
              <TriggerMenu
                groups={panel.groups}
                activeIndex={panel.activeIndex}
                onActiveChange={panel.setActiveIndex}
                onPick={panel.pick}
                loading={panel.loading}
                emptyText={panel.emptyText}
              />
            </div>
          )}
          {/* C8 T6 · R4-1：行首挂着一个技能 → 框内上沿一个可点的标签。
            放在 textarea **之前**：consoleFrame 是两列 grid，它 grid-column
            1/-1、自然落在第一行，textarea 与右侧按钮仍在第二行 */}
          {armedSkill && (
            <SkillChip name={armedSkill.name} onClear={clearArmedSkill} />
          )}
          <textarea
            className={styles.consoleInput}
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(event) =>
              handleInputChange(event.target.value, event.target.selectionStart)
            }
            onClick={(event) =>
              handleCursorMove(event.currentTarget.selectionStart)
            }
            onKeyUp={(event) =>
              handleCursorMove(event.currentTarget.selectionStart)
            }
            onSelect={(event) =>
              handleCursorMove(event.currentTarget.selectionStart)
            }
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            placeholder={COMPOSER_PLACEHOLDER}
            disabled={state.disabled}
            autoFocus
          />
          {/* 工具栏（三层里的第三层）：左 = 这次 run 用什么信任档，
            右 = 占位圆环 + 发送/停止。整行横跨卡片（grid-column 1/-1）。 */}
          <div className={styles.consoleActions}>
            <ApprovalModeMenu
              mode={approval.mode}
              onChange={approval.onChange}
            />
            {approval.allowedTools.length > 0 && (
              <div className={styles.allowedChips}>
                {approval.allowedTools.map((tool) => (
                  <button
                    key={tool}
                    type="button"
                    className={styles.allowedChip}
                    onClick={() => approval.onRevoke(tool)}
                    title={`撤销：本次会话不再允许 ${tool}`}
                    aria-label={`撤销本次会话对 ${tool} 的允许`}
                  >
                    <span className={styles.allowedChipTool}>{tool}</span>
                    <span aria-hidden="true">·</span>
                    本次会话已允许
                    <span className={styles.allowedChipX} aria-hidden="true">
                      ×
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className={styles.consoleActionsRight}>
              {modelPicker}
              <SubmitButton run={run} input={input} />
            </div>
          </div>
        </div>
        {/* 输入台底栏（A3，参考 DSH）：左 = 会话级读数，右 = 操作提示。
          读数原本长在 <TraceRail> 底部，轨迹栏下线后搬到这里——
          这样"会话跑了多少"在任何 tab 下都看得见。 */}
        <div className={styles.statusBar}>
          <span className={styles.statusStats}>
            {readoutText(stats, ui.readouts)}
          </span>
          <ContextMeter
            pressure={contextPressure}
            cacheStats={cacheStats}
            pending={ui.readouts.pending}
          />
        </div>
      </form>
      <ClearSessionConfirm
        open={command.pendingClear !== null}
        sessionTitle={sessionTitle}
        onCancel={command.cancelClear}
        onConfirm={command.confirmClear}
      />
    </>
  );
}

type SubmitButtonProps = {
  run: { loading: boolean; runId: string; stop: (runId: string) => void };
  /** 有字才可发（空白字符不算） */
  input: string;
};

/**
 * 发送 / 停止 —— 同一个位置的同一颗按钮，角色随 `loading` 切换。
 *
 * 为什么不拆成两个组件：拆开就必然在父级写三元选哪个，而"同一颗按钮换角色"
 * 这件事本身就是要让人一眼看出来的（位置永远不变，操作跟随视线）。
 */
function SubmitButton({ run, input }: SubmitButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const scale = useSpring({
    initial: 1,
    config: PRESS_SPRING,
    onFrame: (value) => {
      if (buttonRef.current) {
        buttonRef.current.style.transform = `scale(${value})`;
      }
    },
  });
  const pressHandlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      scale.to(0.9);
    },
    onPointerUp: () => scale.to(1),
    onPointerLeave: () => scale.to(1),
    onPointerCancel: () => scale.to(1),
  };

  if (run.loading) {
    return (
      <button
        ref={buttonRef}
        {...pressHandlers}
        className={styles.consoleStop}
        type="button"
        onClick={() => run.stop(run.runId)}
        disabled={!run.runId}
        aria-label="停止"
        title="停止这次运行"
      >
        <StopIcon size={10} />
      </button>
    );
  }

  return (
    <button
      ref={buttonRef}
      {...pressHandlers}
      className={styles.consoleSend}
      type="submit"
      disabled={!input.trim()}
      aria-label="发送"
      title="发送（Enter）"
    >
      <ArrowUpIcon size={15} />
    </button>
  );
}

// ============ 空态零件（纯函数，不碰状态） ============

/** 空会话：卡片内顶部那个「文件夹 + 工作空间名」轻 chip —— 纯文本，不是按钮 */
function workspaceRow(empty: { visible: boolean; workspaceName?: string }) {
  if (!empty.visible || empty.workspaceName === undefined) return null;

  return (
    <div className={styles.wsRow}>
      <span className={styles.wsMark} aria-hidden="true">
        <FolderIcon size={13} />
      </span>
      <span className={styles.wsName}>{empty.workspaceName}</span>
    </div>
  );
}
