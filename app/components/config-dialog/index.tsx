"use client";

// ============================================================
// 配置弹框（C77 MCP 一页 + C80 技能一页）—— 「配置文件的编辑器」
// ============================================================
// 形态来自用户逐条确认过的静态原型 `workspace/prototype-config-dialog-v3.html`：
//   · 入口在左侧栏**最底部固定**（不随会话列表滚动）
//   · 弹框**不是页面**：宽度 min(880px,100%)、高度 min(620px, calc(100vh - 64px))，超出滚动
//   · **tab 在左边**（176px | 1fr 左右布局）—— 以后还会加：扩展 · 模型 · 审批与沙箱 · 工作区记忆
//   · 每行只有**一个开关**，不配「开/关」中文；关掉后整行文字变灰
//
// 三条约束（都是踩过的坑，不是审美）：
//   ① **视图不缓存**（C87）：打开就 GET，开关写完再 GET 一次。缓存过一次的后果是
//      "改了没反应"，而那时用户没法判断是写失败还是界面没刷新。
//   ② **只读真相**：这一页不持有任何业务状态，全部来自 `mcp.json` / `SKILL.md`
//      （用户 2026-12-04 定：状态就存在它本来就在读的那个文件里）。
//   ③ **失败要说在行上**：写盘被拒（文件坏了 / 别名没了 / 不是用户级技能）时
//      开关弹回去 + 那一行下面出红字。不弹系统 alert —— 那会把这个弹框顶掉。
// ============================================================

import { useCallback, useEffect, useState } from "react";
import styles from "./config-dialog.module.css";
import {
  getConfig,
  setMcpServerEnabled,
  setSkillEnabled,
} from "@/app/services/config";
import type {
  ConfigData,
  ConfigMcpServer,
  ConfigSkill,
} from "@/app/services/config/types";

type Tab = "mcp" | "skills";

/** 左 tab。顺序 = 以后加新页时它长在哪（扩展 / 模型 / 审批与沙箱 / 工作区记忆） */
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "mcp", label: "MCP server" },
  { id: "skills", label: "技能" },
];

/**
 * 左侧栏最底部那个固定入口。
 *
 * 为什么入口和弹框住在一个文件夹：入口只做"开门"一件事，拆成两个组件会让
 * 那个 open 状态在两个文件夹之间来回传，而它没有任何别的地方要用。
 *
 * `onClosed`：弹框关掉后通知页面刷一次**命令面板的快照**。
 * 那个快照只跟着 `sessionId` 拉，而拨技能开关不会换会话 ——
 * 不刷就会出现"我启用了，面板还是没有"（2026-12-04 真机撞到）。
 */
export function ConfigEntry({ onClosed }: { onClosed?: () => void } = {}) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    onClosed?.();
  };
  return (
    <>
      <button
        type="button"
        className={styles.entry}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <span className={styles.entryIcon} aria-hidden="true">
          ⚙
        </span>
        配置
      </button>
      {open ? <ConfigDialog onClose={close} /> : null}
    </>
  );
}

export function ConfigDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("mcp");
  const [data, setData] = useState<ConfigData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 正在等的那个开关（`mcp:weather` / `skill:<路径>`）—— 期间别的开关也禁掉 */
  const [busy, setBusy] = useState<string | null>(null);
  /** 行内错误：key 与 busy 同构 */
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setData(await getConfig({ signal }));
      setLoadError(null);
    } catch (error) {
      if (signal?.aborted) return;
      setLoadError(messageOf(error));
    }
  }, []);

  // 打开即读（约束 ①：不缓存）。关闭时 abort —— 弹框卸载后再 setState 会报警告。
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggleMcp = useCallback(
    async (server: ConfigMcpServer) => {
      const key = `mcp:${server.name}`;
      setBusy(key);
      setRowErrors((prev) => withoutKey(prev, key));
      try {
        await setMcpServerEnabled({
          name: server.name,
          enabled: !server.enabled,
        });
        await load();
      } catch (error) {
        setRowErrors((prev) => ({ ...prev, [key]: messageOf(error) }));
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const toggleSkill = useCallback(
    async (skill: ConfigSkill) => {
      const key = `skill:${skill.name}`;
      setBusy(key);
      setRowErrors((prev) => withoutKey(prev, key));
      try {
        await setSkillEnabled({ name: skill.name, enabled: !skill.enabled });
        await load();
      } catch (error) {
        setRowErrors((prev) => ({ ...prev, [key]: messageOf(error) }));
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const counts = {
    mcp: data?.mcp.servers.length ?? 0,
    skills: data?.skills.skills.length ?? 0,
  };

  return (
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        // 点遮罩关闭：只在"按下的就是遮罩本身"时关 —— 从弹框里拖选文字
        // 松手时落在遮罩上，用 click 会把弹框误关
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="配置"
      >
        <header className={styles.head}>
          <div>
            <h1 className={styles.title}>配置</h1>
            <div className={styles.subtitle}>改动即时生效，不需要重启</div>
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="关闭"
          >
            ✕
          </button>
        </header>

        <div className={styles.body}>
          <nav className={styles.nav} aria-label="配置分类">
            <div className={styles.navLabel}>能力</div>
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={styles.navItem}
                aria-current={tab === item.id ? "page" : undefined}
                onClick={() => setTab(item.id)}
              >
                <span>{item.label}</span>
                <span className={styles.navCount}>
                  {data ? counts[item.id] : ""}
                </span>
              </button>
            ))}
            <div className={styles.navFuture}>
              以后还会有：扩展 · 模型 · 审批与沙箱 · 工作区记忆
            </div>
          </nav>

          <div className={styles.panes}>
            {loadError ? (
              <div className={styles.loadError} role="alert">
                读配置失败：{loadError}
              </div>
            ) : null}
            {tab === "mcp" ? (
              <McpPane
                data={data}
                busy={busy}
                rowErrors={rowErrors}
                onToggle={toggleMcp}
              />
            ) : (
              <SkillsPane
                data={data}
                busy={busy}
                rowErrors={rowErrors}
                onToggle={toggleSkill}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- MCP 一页 ----------------

function McpPane(input: {
  data: ConfigData | null;
  busy: string | null;
  rowErrors: Record<string, string>;
  onToggle: (server: ConfigMcpServer) => void;
}) {
  const { data, busy, rowErrors, onToggle } = input;
  return (
    <section className={styles.pane} aria-label="MCP server">
      <div className={styles.paneHead}>
        <div>
          <h2 className={styles.paneTitle}>MCP server</h2>
          <div className={styles.hint}>
            全局配置（<code>{data?.mcp.configPath ?? "…"}</code>）。
            关掉一台，它就不再出现在模型手里 —— 不连、不进工具、不进提示词；
            <b>不删配置</b>，下次要用手打开就行。
          </div>
        </div>
      </div>

      <div className={styles.scroll}>
        {!data ? <div className={styles.loading}>读取中…</div> : null}

        {data?.mcp.problems.length ? (
          <div className={styles.problems}>
            {data.mcp.problems.map((problem, index) => (
              <div key={`${problem.scope}-${index}`} className={styles.problem}>
                <span className={styles.problemWho}>
                  {problem.scope === "file"
                    ? "配置文件"
                    : (problem.server ?? "某一台")}
                </span>
                {problem.message}
              </div>
            ))}
          </div>
        ) : null}

        {data && data.mcp.servers.length === 0 ? (
          <div className={styles.empty}>
            还没有配置任何 server。手写一台：
            <pre className={styles.snippet}>{`{
  "mcpServers": {
    "weather": {
      "command": "npx",
      "args": ["-y", "@dangahagan/weather-mcp@latest"],
      "description": "天气预报与逐小时预报"
    }
  }
}`}</pre>
            写进上面那个路径，回来就能在这里开关它。
          </div>
        ) : null}

        {data?.mcp.servers.map((server) => {
          const key = `mcp:${server.name}`;
          const error = rowErrors[key];
          return (
            <div
              key={server.name}
              className={styles.row}
              data-on={server.enabled ? "true" : "false"}
            >
              <div className={styles.rowMain}>
                <div className={styles.name}>
                  <span className={styles.label}>{server.name}</span>
                  <span className={styles.tag}>{mcpStateLabel(server)}</span>
                </div>
                {server.description ? (
                  <div className={styles.desc}>{server.description}</div>
                ) : null}
                <div className={styles.meta}>
                  <span>{server.toolCount} 把工具</span>
                  <span>
                    {server.exposure === "direct"
                      ? "direct · 直接进工具列表"
                      : "deferred · 用 tool_search 取"}
                  </span>
                  <span className={styles.metaCommand}>{server.endpoint}</span>
                </div>
                {error ? <div className={styles.rowError}>{error}</div> : null}
              </div>
              <Switch
                checked={server.enabled}
                disabled={busy !== null}
                label={`启用 ${server.name}`}
                onToggle={() => onToggle(server)}
              />
            </div>
          );
        })}
      </div>

      <div className={styles.foot}>
        关闭只是停用，<b>不删配置</b>；改动在<b>下一次请求</b>生效。
      </div>
    </section>
  );
}

/** 一行标签：关掉的先判（关着的时候说"未连接"没有意义） */
function mcpStateLabel(server: ConfigMcpServer): string {
  if (!server.enabled) return "已关闭";
  if (server.state === "ready") return "已连接";
  if (server.state === "connecting") return "连接中";
  if (server.state === "backoff") return "连不上";
  if (server.state === "stopped") return "已停止";
  return "未连接";
}

// ---------------- 技能一页 ----------------

function SkillsPane(input: {
  data: ConfigData | null;
  busy: string | null;
  rowErrors: Record<string, string>;
  onToggle: (skill: ConfigSkill) => void;
}) {
  const { data, busy, rowErrors, onToggle } = input;
  return (
    <section className={styles.pane} aria-label="技能">
      <div className={styles.paneHead}>
        <div>
          <h2 className={styles.paneTitle}>技能</h2>
          <div className={styles.hint}>
            全局技能（<code>~/.agents/skills</code>
            ）。关掉一个 = <b>彻底不用</b>：提示词、<code>/</code> 面板、
            <code>skill</code> 工具、手打 <code>/名称</code> 四处一起关，而且
            <b>不改那份 SKILL.md</b>。 改动<b>下一次请求</b>生效。
          </div>
        </div>
        <div className={styles.paneActions}>
          {/* 下一批：手动创建技能 = 新建会话 + 自动发引导语；导入 zip = 等安装通道接口 */}
          <button type="button" className={styles.addButton} disabled>
            ＋ 手动创建技能
          </button>
          <button type="button" className={styles.addButton} disabled>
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

        {data?.skills.skills.map((skill) => {
          const key = `skill:${skill.name}`;
          const error = rowErrors[key];
          return (
            <div
              key={skill.name}
              className={styles.row}
              data-on={skill.enabled ? "true" : "false"}
            >
              <div className={styles.rowMain}>
                <div className={styles.name}>
                  <span className={styles.label}>{skill.name}</span>
                  <span className={styles.tag}>用户级</span>
                  {/* 作者写了「只许手动」：这类技能不进提示词，但面板里照列 ——
                      标出来，免得用户以为"我明明开着，模型怎么不用" */}
                  {skill.authorManualOnly ? (
                    <span className={styles.tag}>作者限定：只许手动</span>
                  ) : null}
                </div>
                <div className={styles.desc}>{skill.description}</div>
                <div className={styles.meta}>
                  <span className={styles.metaCommand}>{skill.root}</span>
                </div>
                {error ? <div className={styles.rowError}>{error}</div> : null}
              </div>
              <Switch
                checked={skill.enabled}
                disabled={busy !== null}
                label={`启用 ${skill.name}`}
                onToggle={() => onToggle(skill)}
              />
            </div>
          );
        })}
      </div>

      <div className={styles.foot}>
        关掉的技能<b>不删文件</b>、也<b>不改那份 SKILL.md</b> ——
        开关记在我们自己的账上 （<code>~/.statve/skill-state.json</code>）。带
        <b>「作者限定：只许手动」</b>标签的是作者在 SKILL.md
        里写了不许模型自己调： 它不进提示词，但面板里照列，你随时能{" "}
        <code>/名字</code> 用它。项目级技能不在本页 —— 本页只看全局。
      </div>
    </section>
  );
}

// ---------------- 开关 ----------------

/**
 * 开关。状态**只靠位置**表达（`role="switch"` + `aria-checked`），不配「开/关」中文
 * —— 2026-12-04 用户：「配置每一行的开关 不需要配备中文」。
 */
function Switch(input: {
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

// ---------------- 工具 ----------------

function withoutKey(
  record: Record<string, string>,
  key: string,
): Record<string, string> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
