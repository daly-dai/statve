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
// 技能一页与开关在 2026-12-07 拆出去了（`max-lines` 撞线，见 panes.tsx 头注释）
import { SkillsPane, Switch } from "./panes";
// toast 也单独一个文件（2026-12-09，C94）：计时 / 暂停 / 堆叠不该塞进这一页
import { ToastStack, useToasts, type ToastInput } from "./toast";
import {
  getConfig,
  setMcpServerEnabled,
  setSkillEnabled,
  testMcpServer,
} from "@/app/services/config";
import type {
  ConfigData,
  ConfigMcpServer,
  ConfigSkill,
  McpTestResult,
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
 *
 * `onCreateSkill`：技能页「＋ 手动创建技能」（C80 ⑩，2026-12-07）。
 * 传进来 = 按钮可点；不传（比如一个工作空间都没有）= 按钮禁用 ——
 * 会话必须挂在某个工作空间上，没有就建不出来。
 */
export function ConfigEntry({
  onClosed,
  onCreateSkill,
}: {
  onClosed?: () => void;
  /**
   * C80 ⑩：参数是**新技能该写到的根**（`skills.writeRoot` = `~/.statve/skills`）。
   * 由弹框里的技能页把它要过来（那是服务端算的），再原样交给页面拼预填语。
   */
  onCreateSkill?: (skillsRoot: string) => void;
} = {}) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    onClosed?.();
  };
  /**
   * C80 ⑩：先**关掉弹框**再去建会话。
   *
   * 顺序有意义 —— 用户点完要立刻看到输入框里多出来的引导语；
   * 弹框盖在上面的话，他会以为"点了没反应"（2026-12-07 真机就是这么发现的）。
   */
  const startSkillCreation = (skillsRoot: string) => {
    close();
    onCreateSkill?.(skillsRoot);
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
      {open ? (
        <ConfigDialog
          onClose={close}
          onCreateSkill={onCreateSkill ? startSkillCreation : undefined}
        />
      ) : null}
    </>
  );
}

export function ConfigDialog({
  onClose,
  onCreateSkill,
}: {
  onClose: () => void;
  onCreateSkill?: (skillsRoot: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("mcp");
  const [data, setData] = useState<ConfigData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 正在等的那个开关（`mcp:weather` / `skill:<路径>`）—— 期间别的开关也禁掉 */
  const [busy, setBusy] = useState<string | null>(null);
  /** 行内错误：key 与 busy 同构 */
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  /**
   * 每行的「测试连接」**在飞标记**（C94）。
   *
   * 为什么独立于上面的 `busy`：测一台的时候别的行**不该**被禁 —— «测试»和«开关»
   * 是两件事，共用一把锁会让"想顺手关掉那台"变成点不动。
   */
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  /** 结果走 toast（不留在行里）：见 `toast.tsx` 文件头 */
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();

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

  /**
   * 测一台（C94）：只连一下，**不改开关**。
   *
   * 结果通过 toast 说（用户 2026-12-09 定的形态）：成功 2.5s、失败 8s（悬停 / 展开证据时暂停）。
   * 失败也不替用户下结论 —— 服务端那句（含三段证据）原样放进去（详案 3.3）。
   */
  const testMcp = useCallback(
    async (server: ConfigMcpServer) => {
      setTesting((previous) => ({ ...previous, [server.name]: true }));
      try {
        const result = await testMcpServer({ name: server.name });
        pushToast(toastForResult(server, result));
      } catch (error) {
        // 路由那边已经把意外包成了人话（`{error}`）；这里兜网络层
        pushToast({
          kind: "bad",
          title: `「${server.name}」测试失败`,
          detail: messageOf(error),
        });
      } finally {
        setTesting((previous) => ({ ...previous, [server.name]: false }));
      }
    },
    [pushToast],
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
        {/* toast 层（fixed 定位，不受弹框裁切）；结果不留在行里 */}
        <ToastStack toasts={toasts} onDismiss={dismissToast} />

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
                {/* ⚠️ 这里原来有个"条目数"（MCP 4 / 技能 39）。2026-12-04 用户：
                    「skill mcp 禁用之后 左侧 tab 的统计数据没有变化 移除掉……没啥用」
                    —— 它数的是**条目数**，关掉一台/一个不会变，所以既不动也没意义。 */}
                <span>{item.label}</span>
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
                testing={testing}
                onToggle={toggleMcp}
                onTest={testMcp}
              />
            ) : (
              <SkillsPane
                data={data}
                busy={busy}
                rowErrors={rowErrors}
                onToggle={toggleSkill}
                onCreateSkill={onCreateSkill}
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
  /** 哪几行正在测（只禁本行的按钮） */
  testing: Record<string, boolean>;
  onToggle: (server: ConfigMcpServer) => void;
  onTest: (server: ConfigMcpServer) => void;
}) {
  const { data, busy, rowErrors, testing, onToggle, onTest } = input;
  return (
    <section className={styles.pane} aria-label="MCP server">
      <div className={styles.paneHead}>
        <div>
          <h2 className={styles.paneTitle}>MCP server</h2>
          <div className={styles.hint}>
            全局配置（<code>{data?.mcp.configPath ?? "…"}</code>）。
            关掉一台，它就不再出现在模型手里 —— 不连、不进工具、不进提示词；
            <b>不删配置</b>
            ，下次要用手打开就行。点「测试连接」只连一下、不改开关，测完就断开。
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
          const loading = testing[server.name] === true;
          return (
            <div
              key={server.name}
              className={styles.row}
              data-on={server.enabled ? "true" : "false"}
            >
              <div className={styles.rowMain}>
                <div className={styles.name}>
                  <span className={styles.label}>{server.name}</span>
                </div>
                {server.description ? (
                  <div className={styles.desc}>{server.description}</div>
                ) : null}
                <div className={styles.meta}>
                  <span>
                    {server.exposure === "direct"
                      ? "direct · 直接进工具列表"
                      : "deferred · 用 tool_search 取"}
                  </span>
                  <span className={styles.metaCommand}>{server.endpoint}</span>
                </div>
                {error ? <div className={styles.rowError}>{error}</div> : null}
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.testButton}
                  disabled={loading}
                  data-loading={loading ? "true" : "false"}
                  onClick={() => onTest(server)}
                >
                  {loading ? (
                    <>
                      <span className={styles.spinner} aria-hidden="true" />
                      测试中…
                    </>
                  ) : (
                    "测试连接"
                  )}
                </button>
                <Switch
                  checked={server.enabled}
                  disabled={busy !== null}
                  label={`启用 ${server.name}`}
                  onToggle={() => onToggle(server)}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className={styles.foot}>
        测试 <b>≠ 启用</b>：它只连一下、不改配置；关着的那台连完立刻断开。
        关闭只是停用，<b>不删配置</b>；改动在<b>下一次请求</b>生效。
      </div>
    </section>
  );
}

/**
 * 测试结果 → toast（C94）。
 *
 * 三种形态，措辞都只说**发生了什么**：
 *   · 成功：`「weather」已连上` / `6 把工具 · 1.2s`
 *   · 关着的那台：标题加「（这台当前是关闭的）」，副行加「测完已断开」（探针，`probed`）
 *   · 失败：标题一句结论 + 副行我们的话 + **三段证据**（详案 3.3）放 `<details>` 里
 *
 * ⚠️ 状态标签已经删掉（用户 2026-12-09：「已连接未连接的状态就不需要了」）——
 * 通不通由**这次测试**回答，而不是由一份可能过期的缓存读数回答。
 */
function toastForResult(
  server: ConfigMcpServer,
  result: McpTestResult,
): ToastInput {
  if (result.ok) {
    return {
      kind: "ok",
      title: result.probed
        ? `「${server.name}」已连上（这台当前是关闭的）`
        : `「${server.name}」已连上`,
      detail: `${result.toolCount} 把工具 · ${formatDuration(result.durationMs)}${
        result.probed ? " · 测完已断开" : ""
      }`,
    };
  }
  return {
    kind: "bad",
    title: `「${server.name}」连接失败`,
    ...(result.error ? { detail: result.error } : {}),
    ...(result.lastError ? { evidence: result.lastError } : {}),
  };
}

/** 耗时的人话（1.2s / 850ms）—— 与 `lib/tools/mcp-connect` 同一套口径 */
function formatDuration(ms: number): string {
  return ms >= 1_000 ? `${(ms / 1_000).toFixed(1)}s` : `${Math.round(ms)}ms`;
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
