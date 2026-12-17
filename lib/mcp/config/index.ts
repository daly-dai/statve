// ============================================================
// lib/mcp/config —— MCP server 配置的唯一入口（读 + 校验，纯 IO 一处）
// ============================================================
// 落点（2026-12-01 拍）：`<数据根>/mcp.json`，默认 `~/.statve/mcp.json`
// （`STATVE_HOME` 改数据根时它跟着走）。
//
// 为什么单独一个文件、而不是塞进 `config` 的环境变量：这份清单是**人手动改**的
// （加一台 server = 加一段 JSON），一串 JSON 塞进 env 谁都读不动；而且 §十 的
// 一手观察是「**配置文件永远是真相，图形页只是它的编辑器**」—— VS Code /
// Cursor / Cline / opencode / pi 全都落在某个 `mcp.json` 上。
//
// 顶层键用 `mcpServers`（Claude Desktop / Cursor / Cline 的约定）：好处是
// **别人文档里的那段配置，粘过来就能用**，不用教人改写。
//
// 校验原则：**坏一台不连累别的**（对齐 6.6 的软降级）。
//   - 文件读不了 / JSON 坏 / 根形状不对 ⇒ 一条**文件级**问题，0 台 server
//   - 某一台的字段不对 ⇒ 一条**该台**的问题，其余照常加载
//   - 文件不存在 ⇒ **不是错误**（首次运行就是这样，还没加过 server）
//
// ⚠️ 这里**只做形状校验**，不做三件事：不连、不 spawn、不探活。
// "命令存不存在 / 起来能不能说话"是 `lib/mcp/manager` 第一次懒连接时的事
// —— 校验层去 spawn 一下，等于每次加载配置都拖慢一次启动。
// ============================================================

import { readFileSync } from "node:fs";
import { MAX_SERVER_NAME_LENGTH, isValidServerName } from "../naming";

/**
 * 五档暴露（6.9-11 的枚举）：**五档都认、实现三档**。
 * `model-only` / `hidden` 仍只是认得的枚举，留给将来（不当成笔误）。
 */
const EXPOSURE_VALUES = [
  "direct",
  "deferred",
  "codemode",
  "model-only",
  "hidden",
] as const;

/** 第一版**真的实现**的三档（C69 起加 codemode） */
const IMPLEMENTED_EXPOSURES = ["direct", "deferred", "codemode"] as const;

/** 配置里能写的 exposure（只有实现了的才算合法值） */
export type McpExposure = (typeof IMPLEMENTED_EXPOSURES)[number];

/** 一台 server 的形态 —— **校验过**的样子；原始 JSON 不再往外传 */
type McpServerCommon = {
  /** 别名：**我们自己起的**，用来拼公开名 `mcp__<别名>__<原始名>`（不用 server 自报的名字） */
  name: string;
  /** 暴露方式（默认 `codemode`；`direct` / `deferred` 由用户显式 opt-in） */
  exposure: McpExposure;
  /**
   * 这台 server 现在开没开（`enabled: false` = 用户把它关了）。
   *
   * 为什么状态存在**这个文件里**、而不是另开一份 `mcp-state.json`（2026-12-04 用户拍板）：
   * pi-web 一手的做法就是 `mcp.json` 每条带一个 `enabled`（`lib/mcp-config-read.ts:425`
   * 的 `enabled: config.enabled !== false`），别家客户端也认这个键 ⇒ **不新增真相源**。
   * "关掉"= 停止它（不连、不进工具、不进提示词），**不删配置**。
   *
   * 缺省 `true`；读出来的**永远是布尔**（不会留 `undefined`）—— 上层每处都
   * `if (!server.enabled)` 比"三个值"好读。
   */
  enabled: boolean;
  /**
   * 一句「这台 server 是干什么的」——**给模型看的**，会进系统提示词的 MCP 那一节。
   *
   * 为什么需要（2026-12-04）：提示词里原来只有「weather：6 把工具」——
   * 模型知道有 6 把，但不知道**它是查天气的**，于是查天气时更容易想到 `web_search`。
   * pi 的做法正是每台带一句摘要（`config.description` 优先，兜底用 server 自己
   * `initialize` 返回的 `instructions`，见 `lib/mcp/manager`）。
   */
  description?: string;
  /**
   * 协议版本协商模式（6.9-0b 的子开关）。不写 = 用官方默认 `legacy`。
   * `auto` 会先探测"新代次"再回退 —— 实验档，第一版只给需要的人开。
   */
  versionNegotiation?: "legacy" | "auto";
};

/** 本地进程（第一版就有的那条路） */
export type McpStdioConfig = McpServerCommon & {
  /**
   * 传输方式 —— **写文件时不用写**，由配置里有没有 `command` / `url` 推出来
   * （写进文件里的 `transport` 字段会被忽略；`type: "sse"` 会被明确拒绝）。
   */
  transport: "stdio";
  /** 起子进程的命令 */
  command: string;
  args: string[];
  /** 子进程的环境变量（凭据放这里；**不与 `process.env` 混**，见 6.4 的 env 白名单） */
  env: Record<string, string>;
  /** 子进程的工作目录；不写就跟着 dev server 的 cwd 走 */
  cwd?: string;
};

/** 远程服务（C78）：streamable HTTP，配置里只写 `url`（+ 可选 `headers`） */
export type McpHttpConfig = McpServerCommon & {
  transport: "http";
  /** 服务端地址，必须是 http(s) */
  url: string;
  /** 每次请求都带上的头（API key 放这里，比如 `X-API-Key`）。**没有 `env`** —— 不起进程 */
  headers: Record<string, string>;
};

export type McpServerConfig = McpStdioConfig | McpHttpConfig;

/** 一条配置问题。**不抛异常**：配置坏了也要能开界面，把它显示出来 */
export type McpConfigProblem = {
  /** 文件级（整份用不了）/ 某一台（其余照常） */
  scope: "file" | "server";
  /** `scope = "server"` 时是那台的别名（别名本身非法时是配置里的原文） */
  server?: string;
  /** 人话，直接能显示在界面上 */
  message: string;
};

export type McpConfig = {
  servers: McpServerConfig[];
  /** 空数组 = 全部正常 */
  problems: McpConfigProblem[];
};

/**
 * 读并校验配置。
 *
 * @param filePath **必传**。为什么不留默认值：默认值要用数据根（`~/.statve`），
 *   而那个规则住在 `lib/config` —— 一 import 它，整个模块就绑上了 `@/` 别名，
 *   于是 `scripts/mcp-approve.ts` 这类**裸 node 小工具**再也引不动它。
 *   现在这一层是纯粹的"给路径、给结果"，默认路径由 `lib/mcp/runtime` 负责。
 */
export function loadMcpConfig(filePath: string): McpConfig {
  const text = readConfigText(filePath);
  if (typeof text !== "string") return { servers: [], problems: text.problems };

  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (error) {
    return {
      servers: [],
      problems: [
        {
          scope: "file",
          message: `${filePath} 不是合法的 JSON：${messageOf(error)}`,
        },
      ],
    };
  }

  const raw = serversObjectOf(root);
  if (raw === undefined) {
    return {
      servers: [],
      problems: [
        {
          scope: "file",
          message: `${filePath} 的形状不对：顶层要是一个对象，且带 \`mcpServers\`（形如 {"mcpServers": {"别名": {"command": "npx", "args": []}}}）`,
        },
      ],
    };
  }

  const problems: McpConfigProblem[] = [];
  const servers: McpServerConfig[] = [];
  for (const [name, entry] of Object.entries(raw)) {
    const server = parseServer(name, entry, problems);
    if (server) servers.push(server);
  }

  // 排序不是为了好看：**顺序稳定 ⇒ 工具清单稳定 ⇒ 提示词里那段不抖**
  // （工具定义在消息之前，抖一次就整段历史不吃缓存）。按别名排，
  // 人怎么改文件顺序都不影响产物。
  servers.sort((a, b) => a.name.localeCompare(b.name));
  return { servers, problems };
}

/**
 * 读文件内容。三种结果：拿到文本 / 文件不存在（合法）/ 读不了（有问题）。
 * 返回值用联合类型而不是 throw —— "配置坏了"是**要显示出来的状态**，不是异常。
 */
function readConfigText(
  filePath: string,
): string | { problems: McpConfigProblem[] } {
  try {
    return readFileSync(filePath, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return { problems: [] };
    return {
      problems: [
        { scope: "file", message: `读不了 ${filePath}：${messageOf(error)}` },
      ],
    };
  }
}

/** 顶层取 `mcpServers`（对象）。形状不对返回 undefined */
function serversObjectOf(root: unknown): Record<string, unknown> | undefined {
  if (!isPlainObject(root)) return undefined;
  const servers = root.mcpServers;
  return isPlainObject(servers) ? servers : undefined;
}

/**
 * 校验一台的**身份**，再按"有没有 url"分流到 HTTP / stdio 两个读者。
 *
 * 判据只有一条：**写 `url` = 远程服务，写 `command` = 本地进程**（Claude Desktop /
 * Cursor / Cline / pi 都是这个约定，别人文档里的配置粘过来就能用）。
 * 两个都写 = 说不清是哪一种 ⇒ 报错，不猜。
 */
function parseServer(
  name: string,
  entry: unknown,
  problems: McpConfigProblem[],
): McpServerConfig | undefined {
  const fail = (message: string): undefined => {
    problems.push({ scope: "server", server: name, message });
    return undefined;
  };

  if (!isValidServerName(name)) {
    return fail(
      `别名不合法：只允许 1-${MAX_SERVER_NAME_LENGTH} 位字母/数字/下划线/连字符（它会变成工具名的前缀，模型侧不接受别的字符）`,
    );
  }
  if (!isPlainObject(entry)) {
    return fail("这一项要是对象：本地进程写 command，远程服务写 url");
  }
  // ⚠️ 不认识的字段**只提示、不拒收**（P0-3，2026-12-08）：
  // 静默忽略是这个项目最恨的形态 —— `"enable": false`（少个 d）不报错、按默认开着，
  // 用户以为关了，其实它一直在连、一直在把工具给模型。而同一份文件里 `exposure`
  // 写错是明确报错的，两种态度。不拒收的理由：用户可能手写了我们还不认识的扩展字段，
  // 拒收会把他的配置锁死。
  for (const key of unknownKeysOf(entry)) {
    problems.push({
      scope: "server",
      server: name,
      message: unknownKeyMessage(key),
    });
  }
  if (entry.type === "sse") {
    // 旧的 HTTP+SSE 传输（2024-11 那版规范）。官方客户端仍有，但我们只认
    // streamable HTTP —— 明确说出来，别让人以为"接上了但没工具"。
    return fail(
      "写的是旧 SSE 传输（type: sse）—— 不做了。把 type 去掉、只留 url 就是 streamable HTTP",
    );
  }

  const url = typeof entry.url === "string" ? entry.url.trim() : "";
  const command = typeof entry.command === "string" ? entry.command.trim() : "";
  if (url !== "" && command !== "") {
    return fail(
      "url 和 command 只能二选一 —— 一个条目是远程服务还是本地进程要能一口说清",
    );
  }

  const common = readCommon(entry, fail);
  if (!common) return undefined;

  if (url !== "") return readHttpFields({ name, entry, url, common, fail });
  if (command === "") {
    return fail("缺 command（本地进程）或 url（远程服务）");
  }
  return readStdioFields({ name, entry, command, common, fail });
}

/** 两类 server 共有的那几个字段（exposure / enabled / description / 版本协商） */
type CommonFields = {
  exposure: McpExposure;
  enabled: boolean;
  description?: string;
  versionNegotiation?: "legacy" | "auto";
};

/** 认识的字段（写错时列出来，让用户自己对） */
const KNOWN_KEYS = [
  "command",
  "args",
  "env",
  "cwd",
  "url",
  "headers",
  "type",
  "description",
  "exposure",
  "enabled",
  "versionNegotiation",
] as const;

/**
 * 手滑最常撞上的那几个。`enable` → `enabled` 是真实高频（少打一个 d），
 * 而它的后果最坏：**静默按"开着"处理** —— 用户以为关了，其实一直在连。
 */
const LIKELY_TYPOS: Record<string, string> = {
  enable: "enabled",
  enableds: "enabled",
  enviroment: "env",
  environment: "env",
  exposer: "exposure",
  exposition: "exposure",
  comand: "command",
  cmd: "command",
  header: "headers",
  desc: "description",
  version: "versionNegotiation",
};

/** 这一项里我们不认识的字段（纯函数；`parseServer` 只拿它拼提示） */
function unknownKeysOf(entry: Record<string, unknown>): string[] {
  return Object.keys(entry).filter(
    (key) => !(KNOWN_KEYS as readonly string[]).includes(key),
  );
}

/** 一条"有个字段我不认识"的提示：能给正确写法就给，给不出就列全集 */
function unknownKeyMessage(key: string): string {
  const likely = LIKELY_TYPOS[key.toLowerCase()];
  if (likely) {
    return `有个不认识的字段 \`${key}\`，是不是想写 \`${likely}\`？（不是的话这条可以忽略）`;
  }
  return `有个不认识的字段 \`${key}\`，会被忽略。认识的字段：${KNOWN_KEYS.join(" / ")}`;
}

/**
 * 读两类共有的字段。**抽出来是为了"一处只读一遍"**：分流成两个读者之后，
 * 如果各抄一份，就会出现"stdio 认 enabled、http 忘了认"这种静默的差别。
 */
function readCommon(
  entry: Record<string, unknown>,
  fail: (message: string) => undefined,
): CommonFields | undefined {
  const enabled = readEnabled(entry);
  if (enabled === null) {
    return fail("enabled 要是 true / false（这个键不写 = 开着）");
  }

  const description = readDescription(entry);
  if (description === null) {
    return fail(
      "description 要是字符串（一句「这台是干什么的」，会进提示词给模型看）",
    );
  }

  const exposure = readExposure(entry.exposure);
  if (exposure === undefined) return fail(exposureMessage(entry.exposure));

  // 版本协商只有两个合法值；不写 = 官方默认 legacy（`client.d.ts` 的
  // `VersionNegotiationOptions`：`mode` 缺省 'legacy'）
  const versionNegotiation = readVersionNegotiation(entry.versionNegotiation);
  if (versionNegotiation === null) {
    return fail("versionNegotiation 可选：legacy / auto（不写 = legacy）");
  }

  const common: CommonFields = { exposure, enabled };
  if (versionNegotiation) common.versionNegotiation = versionNegotiation;
  if (description) common.description = description;
  return common;
}

/** `readStdioFields` 的入参：四个以上一律对象传（`AGENTS.md` 第 2 条的硬规则） */ type StdioFieldsInput =
  {
    name: string;
    entry: Record<string, unknown>;
    /** 已校验过的 command（trim 过） */
    command: string;
    common: CommonFields;
    /** 记一条问题并返回 undefined（错误只在这一处出口） */
    fail: (message: string) => undefined;
  };

/** 读 args / env / cwd —— 任一字段不对，整台作废（不半信半疑地连） */
function readStdioFields({
  name,
  entry,
  command,
  common,
  fail,
}: StdioFieldsInput): McpServerConfig | undefined {
  const args = entry.args === undefined ? [] : readStringArray(entry.args);
  if (args === undefined) return fail("args 要是字符串数组");

  const env = entry.env === undefined ? {} : readStringMap(entry.env);
  if (env === undefined) {
    return fail("env 要是「字符串 → 字符串」的对象（凭据都放这里）");
  }

  if (entry.cwd !== undefined && typeof entry.cwd !== "string") {
    return fail("cwd 要是字符串路径");
  }

  const server: McpStdioConfig = {
    name,
    transport: "stdio",
    command,
    args,
    env,
    ...common,
  };
  if (typeof entry.cwd === "string") server.cwd = entry.cwd;
  return server;
}

/** `readHttpFields` 的入参（同上，对象传） */
type HttpFieldsInput = {
  name: string;
  entry: Record<string, unknown>;
  /** 已校验过的 url（trim 过） */
  url: string;
  common: CommonFields;
  fail: (message: string) => undefined;
};

/**
 * 读 url / headers。
 *
 * 为什么 `headers` 是唯一放凭据的地方（没有 `env`）：这条路不起进程，
 * 认证只能靠请求头。**不校验具体头名** —— `X-API-Key` / `Authorization` 都对，
 * 各家叫法不一样，认死一个反而挡人。
 */
function readHttpFields({
  name,
  entry,
  url,
  common,
  fail,
}: HttpFieldsInput): McpServerConfig | undefined {
  if (!/^https?:\/\//i.test(url)) {
    return fail("url 要是 http:// 或 https:// 开头的完整地址");
  }
  if (entry.headers !== undefined) {
    const headers = readStringMap(entry.headers);
    if (headers === undefined) {
      return fail("headers 要是「字符串 → 字符串」的对象（API key 放这里）");
    }
    return { name, transport: "http", url, headers, ...common };
  }
  return { name, transport: "http", url, headers: {}, ...common };
}

/**
 * 读 `enabled`。三种结果：`true`（默认，含没写）/ `false`（用户关掉了）/ `null`（写成了非布尔）。
 *
 * 为什么 `null` 不静默当 `true`：写成 `"enabled": "false"`（带引号的字符串）是很常见的
 * 手滑，静默当开着的后果是"我明明关了它怎么还在连"—— 一条查不到的谜，和 exposure 那条纪律同源。
 */
function readEnabled(entry: Record<string, unknown>): boolean | null {
  if (entry.enabled === undefined) return true;
  return typeof entry.enabled === "boolean" ? entry.enabled : null;
}

/**
 * 读 `versionNegotiation`。三种结果：`undefined`（没写 = legacy）/ 合法值 / `null`（写错）。
 * 拆出来是为了压住 `readServerFields` 的圈复杂度（eslint `complexity` 限 15）。
 */
function readVersionNegotiation(
  raw: unknown,
): McpServerConfig["versionNegotiation"] | null {
  if (raw === undefined) return undefined;
  return raw === "legacy" || raw === "auto" ? raw : null;
}

/**
 * 读可选的 `description`。
 *
 * 三种结果：`undefined` = 没写 / 写了空串；字符串 = 有；`null` = 写成了非字符串。
 * 拆成独立函数是为了压住 `readServerFields` 的圈复杂度（eslint `complexity` 限 15）。
 */
function readDescription(
  entry: Record<string, unknown>,
): string | undefined | null {
  if (entry.description === undefined) return undefined;
  if (typeof entry.description !== "string") return null;
  const trimmed = entry.description.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * 读 exposure。缺省 = `codemode`（2026-12-16 拍，对齐 pi；MCP 默认不进 `tools`）。
 * ⚠️ **不静默降级**：不认识的、或认得不实现的，都返回 undefined 让调用方报错
 * —— 否则"我配了 deferred 怎么还全冒出来"会变成查不到的谜（6.11 的警告）。
 */
function readExposure(raw: unknown): McpExposure | undefined {
  if (raw === undefined) return "codemode";
  if (typeof raw !== "string") return undefined;
  return (IMPLEMENTED_EXPOSURES as readonly string[]).includes(raw)
    ? (raw as McpExposure)
    : undefined;
}

/** exposure 出问题时的人话：区分"没实现"和"不认识"（前者是将来，后者多半是笔误） */
function exposureMessage(raw: unknown): string {
  if (raw === undefined || typeof raw !== "string") {
    return `exposure 要是字符串，可选：${IMPLEMENTED_EXPOSURES.join(" / ")}`;
  }
  if ((EXPOSURE_VALUES as readonly string[]).includes(raw)) {
    return `exposure = "${raw}" 这一档第一版没实现（只做了 ${IMPLEMENTED_EXPOSURES.join(" / ")}）—— 不会静默降级成 direct`;
  }
  return `exposure = "${raw}" 认不出来（五档：${EXPOSURE_VALUES.join(" / ")}）`;
}

function readStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.every((item) => typeof item === "string")
    ? (raw as string[])
    : undefined;
}

function readStringMap(raw: unknown): Record<string, string> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") return undefined;
    map[key] = value;
  }
  return map;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 文件不存在（首次运行）——用错误码判，不靠报错文案 */
function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
