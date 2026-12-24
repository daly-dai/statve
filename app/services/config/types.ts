// ============================================================
// /api/config 的数据形状（与服务端 route 的返回一一对应）
// ============================================================
// ⚠️ 这里**只有形状**，没有状态：这一页是"配置文件的编辑器"，真相永远在
// `mcp.json` / `SKILL.md` 里（见 doc/plan/c77-c80-config-dialog.md 的 ②）。
// ============================================================

/** 一台 MCP server：**能编辑的配置项** + **当下的读数**合成一条 */
export type ConfigMcpServer = {
  /** 别名（`mcpServers` 的键）—— 也是开关的定位符 */
  name: string;
  /** 文件里开没开（`enabled: false` = 关掉了） */
  enabled: boolean;
  exposure: "direct" | "deferred" | "codemode";
  /** 走哪条管子：本地进程（stdio）还是远程服务（http，C78） */
  transport: "stdio" | "http";
  /** 一行等宽小字：stdio 是命令 + 参数，http 是服务地址 */
  endpoint: string;
  description?: string;
  /** 连接状态机的当前档（`idle` / `connecting` / `ready` / `backoff` / `stopped`） */
  state: string;
  toolCount: number;
  lastError?: string;
};

/** 一条配置问题（文件级 / 某一台） */
export type ConfigProblem = {
  scope: "file" | "server" | "tool";
  server?: string;
  message: string;
};

/**
 * 一个技能：开关 = **`SKILL.md` 里那一行** `disable-model-invocation`
 * （2026-12-07 第 3 次改判：不再有 `skill-state.json` 那本账，见详案 ⑨）。
 */
export type ConfigSkill = {
  name: string;
  description: string;
  /**
   * `false` = 文件里写了 `disable-model-invocation: true` ⇒ **AI 不会自己读它**。
   *
   * ⚠️ 不是"这个技能不存在"：`/` 菜单里仍在（排到最后），手打 `/名称` 照常能用。
   */
  enabled: boolean;
  /** 它从哪个技能根加载的（`~/.statve/skills` 或 `~/.agents/skills`） */
  root: string;
};

export type ConfigSkillDiagnostic = {
  name: string;
  dir: string;
  reason: string;
};

/** GET /api/config 的返回 */
export type ConfigData = {
  mcp: {
    configPath: string;
    servers: ConfigMcpServer[];
    problems: ConfigProblem[];
  };
  skills: {
    roots: string[];
    /**
     * 新技能默认写到哪（`~/.statve/skills`，C80 ⑩）。
     *
     * 前端拿它生成"手动创建技能"预填的那句话 —— 地址必须由服务端给
     * （数据根可被 `STATVE_HOME` 覆盖，前端拼不出来）。
     */
    writeRoot: string;
    skills: ConfigSkill[];
    diagnostics: ConfigSkillDiagnostic[];
  };
};

/**
 * POST /api/mcp/test 的返回（C94 配置页的「测试连接」）。
 *
 * `probed: true` = 这台是**关着的**，走了一次性探针（连 → 列工具 → 立刻关，
 * 不写回连接管理器）—— 界面据此标一句"这台当前是关闭的"。
 */
export type McpTestResult = {
  ok: boolean;
  /** 结束时那一档（`ready` / `connecting` / `backoff` / `stopped`） */
  state: string;
  toolCount: number;
  durationMs: number;
  probed: boolean;
  /** 我们的判断（超时 / 没有这一台） */
  error?: string;
  /** 连接自身说的（stderr 尾 / HTTP 状态码那段）—— 原样显示，不加工 */
  lastError?: string;
};

// C137：扩展管理（GET /api/config/extensions、POST .../check）。形状的唯一来源
// 在 lib/extensions/types；这里只转出去给界面用。
export type {
  ExtensionCheckResult,
  ExtensionConfigItem,
  ExtensionsConfigData,
} from "@/lib/extensions/types";
