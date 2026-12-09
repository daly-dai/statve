"use client";

// ============================================================
// mcp —— MCP 读数 + 技能 / 工作区记忆（C87 的两块小视图）
// ============================================================
// MCP 这一节只显示**读数**（状态 / 工具数 / 最后错误 / 配置问题），
// 不显示配置里的 headers / env / command（详案 §4.8）。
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
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>技能与工作区记忆</h2>
        <span className={styles.cardMeta}>
          {view.skills.count} 个技能 ·{" "}
          {view.memory.present ? "1 份 AGENTS.md" : "没有 AGENTS.md"}
        </span>
      </div>
      <div className={styles.resources}>
        <div>
          <h3 className={styles.resTitle}>技能 · {view.skills.count}</h3>
          <p className={styles.resText}>
            {view.skills.items.map((skill) => skill.name).join(" · ") ||
              "没有扫描到技能"}
          </p>
          {view.skills.diagnostics.map((diagnostic) => (
            <p key={diagnostic.name} className={styles.errorText}>
              {diagnostic.name}：{diagnostic.reason}
            </p>
          ))}
        </div>
        <div>
          <h3 className={styles.resTitle}>工作区记忆</h3>
          <p className={styles.resText}>
            {view.memory.present
              ? `${view.memory.bytes.toLocaleString()} 字节 · 注入 ${view.memory.injectedChars.toLocaleString()} 字符${view.memory.truncated ? " · 已截断" : ""}`
              : "没有 AGENTS.md（这一节不出现）"}
          </p>
          <p className={styles.mono}>{view.memory.path}</p>
        </div>
      </div>
    </section>
  );
}
