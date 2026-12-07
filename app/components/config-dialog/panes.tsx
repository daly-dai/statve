"use client";

// ============================================================
// config-dialog/panes.tsx —— 弹框里的「技能」一页 + 那一行开关
// ============================================================
// 为什么单独一个文件：`index.tsx` 撞上了 ESLint 的 `max-lines: 500`（2026-12-07 加
// 「＋ 手动创建技能」时），按 `AGENTS.md` 11.9「超过 500 行 → 拆组件」把它挪出来。
//
// 形态是**轻量例外**（同目录 `.tsx`，不是独立文件夹）：它只服务于这张弹框，
// 没有第二个消费者；独立文件夹那套是给"可复用组件"的（先例：`session-row.tsx`）。
//
// ⚠️ `Switch` 也在这里，虽然它看起来属于弹框骨架 —— 因为**只有这两个 pane 用它**，
// 而 `McpPane` 还留在 `index.tsx`（它没超，先不动）。两边都要用 ⇒ export。
// ============================================================

import { useState } from "react";
import styles from "./config-dialog.module.css";
import type { ConfigData, ConfigSkill } from "@/app/services/config/types";

// ---------------- 技能一页 ----------------

export function SkillsPane(input: {
  data: ConfigData | null;
  busy: string | null;
  rowErrors: Record<string, string>;
  onToggle: (skill: ConfigSkill) => void;
  /**
   * 「＋ 手动创建技能」。参数是**新技能该写到的根**（服务端给的 `skills.writeRoot`，
   * 也就是 `~/.statve/skills`）—— 调用方把它拼进预填的那句话里。
   *
   * 不传 = 没有工作空间（建不出会话）/ 配置还没读到 ⇒ 按钮禁用。
   */
  onCreateSkill?: (skillsRoot: string) => void;
}) {
  const { data, busy, rowErrors, onToggle, onCreateSkill } = input;
  const writeRoot = data?.skills.writeRoot ?? "";
  const canCreate = onCreateSkill !== undefined && writeRoot !== "";
  const createTitle = createButtonTitle(onCreateSkill !== undefined, writeRoot);
  return (
    <section className={styles.pane} aria-label="技能">
      <div className={styles.paneHead}>
        <div>
          <h2 className={styles.paneTitle}>技能</h2>
          {/* 2026-12-07 用户：「写了一堆的旁白……简练一点介绍功能就好」——
              原来那段讲了键名 / 三道闸 / "作者只是建议"，全是解释，不是功能 */}
          <div className={styles.hint}>
            关掉 = AI 不会自己读它；你手打 <code>/名称</code> 仍可用。
          </div>
        </div>
        <div className={styles.paneActions}>
          {/* C80 ⑩（2026-12-07 用户拍 A 方案）：点它 = 新建会话 + 预填 `/skill-creator `。
              没工作空间时禁用 —— 会话必须挂在某个文件夹上，否则建不出来。
              ⚠️ 已知：disabled 按钮上的 title 在多数浏览器里不弹（不响应鼠标事件），
              所以这行说明主要是给读屏和"哪天改成 aria-disabled"时用的。 */}
          <button
            type="button"
            className={styles.addButton}
            disabled={!canCreate}
            title={createTitle}
            onClick={() => onCreateSkill?.(writeRoot)}
          >
            ＋ 手动创建技能
          </button>
          {/* zip 导入：形态已定（同名默认拒绝 + 给一个「覆盖」按钮），还没做 —— 见详案 ⑩ 10.4 */}
          <button
            type="button"
            className={styles.addButton}
            disabled
            title="还没做：等安装通道"
          >
            ＋ 导入本地 zip
          </button>
        </div>
      </div>

      <div className={styles.scroll}>
        {!data ? <div className={styles.loading}>读取中…</div> : null}

        {data?.skills.diagnostics.length ? (
          <div className={styles.problems}>
            {data.skills.diagnostics.map((diagnostic) => (
              <div key={diagnostic.dir} className={styles.problem}>
                <span className={styles.problemWho}>{diagnostic.name}</span>
                {diagnostic.reason}
              </div>
            ))}
          </div>
        ) : null}

        {data && data.skills.skills.length === 0 ? (
          <div className={styles.empty}>
            这台机器上还没有全局技能。装到{" "}
            <code>~/.agents/skills/&lt;名字&gt;/SKILL.md</code>
            ，回来就能在这里开关它。
          </div>
        ) : null}

        {data?.skills.skills.map((skill) => (
          <SkillRow
            key={skill.name}
            skill={skill}
            busy={busy !== null}
            error={rowErrors[`skill:${skill.name}`]}
            onToggle={() => onToggle(skill)}
          />
        ))}
      </div>

      <div className={styles.foot}>
        开关直接改 <code>SKILL.md</code>{" "}
        的那一行，不另存状态。项目级技能不在本页。
      </div>
    </section>
  );
}

// ---------------- 一行技能 ----------------

/**
 * 一行技能。抽成组件只为一件事：**描述要能单独展开**（`useState`，2026-12-07）。
 *
 * 描述用 `<button>` 而不是 `<div onClick>`：键盘能 Tab 到、读屏会说"按钮"，
 * 而它确实是个可点开的东西。
 */
function SkillRow(input: {
  skill: ConfigSkill;
  busy: boolean;
  error?: string;
  onToggle: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { skill } = input;

  return (
    <div className={styles.row} data-on={skill.enabled ? "true" : "false"}>
      <div className={styles.rowMain}>
        <div className={styles.name}>
          <span className={styles.label}>{skill.name}</span>
          <span className={styles.tag}>用户级</span>
        </div>
        <button
          type="button"
          className={styles.desc}
          data-expanded={expanded ? "true" : "false"}
          aria-expanded={expanded}
          title={expanded ? "点一下收起" : "点一下看全文"}
          onClick={() => setExpanded((value) => !value)}
        >
          {skill.description}
        </button>
        <div className={styles.meta}>
          <span className={styles.metaCommand}>{skill.root}</span>
        </div>
        {input.error ? (
          <div className={styles.rowError}>{input.error}</div>
        ) : null}
      </div>
      <Switch
        checked={skill.enabled}
        disabled={input.busy}
        label={`允许 AI 自动使用 ${skill.name}`}
        onToggle={input.onToggle}
      />
    </div>
  );
}

// ---------------- 工具 ----------------

/**
 * 「手动创建技能」按钮的 title。
 *
 * 拆成函数而不是三元：**两种禁用原因说的不是同一句话**（"点了没反应"是最差的那种），
 * 而嵌套三元被 `no-nested-ternary` 禁掉了 —— 而且三条分支写在一行里也确实难读。
 */
function createButtonTitle(hasCallback: boolean, writeRoot: string): string {
  if (!hasCallback) return "先建一个工作空间 —— 新会话要挂在某个文件夹上";
  if (writeRoot === "") return "配置还在读 —— 等一下再点";
  return "新建一个会话，把目标目录写进 /skill-creator 的引导语里";
}

// ---------------- 开关 ----------------

/**
 * 开关。状态**只靠位置**表达（`role="switch"` + `aria-checked`），不配「开/关」中文
 * —— 2026-12-04 用户：「配置每一行的开关 不需要配备中文」。
 */
export function Switch(input: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={input.checked}
      aria-label={input.label}
      className={styles.sw}
      disabled={input.disabled}
      onClick={input.onToggle}
    >
      <span className={styles.swTrack}>
        <span className={styles.swKnob} />
      </span>
    </button>
  );
}
