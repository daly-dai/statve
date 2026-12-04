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
  exposure: "direct" | "deferred";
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

/** 一个技能：开关记在 `<数据根>/skill-state.json`（按名字），**不写 `SKILL.md`** */
export type ConfigSkill = {
  name: string;
  description: string;
  /** 用户的开关：false = 我们关掉的（提示词 / 面板 / `skill` 工具 / 手打 全关） */
  enabled: boolean;
  /** 作者在 `SKILL.md` 里写了「只许手动」：这类技能不进提示词，但**面板照列** */
  authorManualOnly: boolean;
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
    skills: ConfigSkill[];
    diagnostics: ConfigSkillDiagnostic[];
  };
};
