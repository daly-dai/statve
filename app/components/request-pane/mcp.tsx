"use client";

// ============================================================
// mcp —— MCP 读数 + 技能 / 工作区记忆（C87 的两块小视图）
// ============================================================
// MCP 这一节只显示**读数**（状态 / 工具数 / 最后错误 / 配置问题），
// 不显示配置里的 headers / env / command（详案 §4.8）。
//
// 技能这一节（C98）：按「进不进提示词」分两组 chip。判据是作者在 SKILL.md 里
// 写的 `disable-model-invocation` —— 它同时决定了 `buildSkillCatalog` 收不收这条
// （不是页面自己藏了谁）。名字挤成一串时，"有几个 / 哪些生效"两个读数根本看不出来。
// ============================================================

import type { RequestView } from "@/app/lib/request-view";
import styles from "./index.module.css";

/** manager 的状态机值 → 人话（`stopped` 在关掉的那台上另有说法，先判 enabled） */
const SERVER_STATE: Record<string, string> = {
  idle: "未开始",
  connecting: "连接中",
  ready: "已连接",
  backoff: "退避中",
  stopped: "已停止",
};

export function McpSection({
  servers,
  problems,
  stale,
}: Pick<RequestView["mcp"], "servers" | "problems" | "stale">) {
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>MCP server</h2>
        <span className={styles.cardMeta}>
          {servers.length} 台 · 打开本页会踢一脚懒连接
        </span>
      </div>
      {servers.length === 0 ? (
        <p className={styles.hint}>没有配置任何 server（或宿主读不到配置）。</p>
      ) : (
        <ul className={styles.servers}>
          {servers.map((server) => (
            <li key={server.name} className={styles.server}>
              <span className={styles.mono}>{server.name}</span>
              <span className={styles.serverState}>
                {server.enabled
                  ? `${SERVER_STATE[server.state] ?? server.state} · ${server.toolCount} 把`
                  : "关着"}
              </span>
              <span className={styles.serverWhat}>
                {server.description}
                {server.lastError ? ` · ${server.lastError}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {problems.map((problem, index) => (
        <p
          key={`${problem.server ?? "config"}-${index}`}
          className={styles.errorText}
        >
          {problem.server ? `${problem.server}：` : ""}
          {problem.message}
        </p>
      ))}
      {stale ? (
        <p className={styles.hint}>宿主已重建：这份读数是旧快照。</p>
      ) : null}
    </section>
  );
}

export function ResourcesSection({ view }: { view: RequestView }) {
  const callable = view.skills.items.filter((skill) => skill.modelInvocable);
  const manual = view.skills.items.filter((skill) => !skill.modelInvocable);

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>技能与工作区记忆</h2>
        <span className={styles.cardMeta}>
          {view.skills.count} 个 · {callable.length} 进提示词 · {manual.length}{" "}
          只许手动
        </span>
      </div>

      <h3 className={styles.resTitle}>
        可被模型调用
        <span className={styles.resCount}>
          {callable.length} 个 · 在系统提示词的清单里
        </span>
      </h3>
      <div className={styles.chips}>
        {callable.length === 0 ? (
          <span className={styles.resText}>没有扫描到技能</span>
        ) : (
          callable.map((skill) => (
            <span
              key={skill.name}
              className={styles.chip}
              title={skill.description}
            >
              {skill.name}
            </span>
          ))
        )}
      </div>

      <h3 className={styles.resTitle}>
        只许手动
        <span className={styles.resCount}>
          {manual.length} 个 · 不进提示词，只能 /名字 触发
        </span>
      </h3>
      <div className={styles.chips}>
        {manual.length === 0 ? (
          <span className={styles.resText}>没有只许手动的技能</span>
        ) : (
          manual.map((skill) => (
            <span
              key={skill.name}
              className={styles.chip}
              data-manual=""
              title={skill.description}
            >
              {skill.name}
            </span>
          ))
        )}
      </div>

      {view.skills.diagnostics.map((diagnostic) => (
        <p key={diagnostic.name} className={styles.errorText}>
          {diagnostic.name}：{diagnostic.reason}
        </p>
      ))}

      <hr className={styles.divider} />

      <h3 className={styles.resTitle}>工作区记忆</h3>
      <p className={styles.resText}>
        {view.memory.present
          ? `${view.memory.bytes.toLocaleString()} 字节 · 注入 ${view.memory.injectedChars.toLocaleString()} 字符${view.memory.truncated ? " · 已截断" : ""}`
          : "没有 AGENTS.md（这一节不出现）"}
      </p>
      <p className={styles.mono}>{view.memory.path}</p>
    </section>
  );
}
