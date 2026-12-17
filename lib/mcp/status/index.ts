// ============================================================
// lib/mcp/status —— 「MCP 现在什么状态」的**唯一**渲染处（`/mcp` 与 `mcp_status` 共用）
// ============================================================
// 为什么要有这个模块（C82，2026-12-03 真机事故）：
// 用户在真会话里问「帮我看一下 mcp 的状态」，模型**没有任何东西可查** —— 于是跑去翻
// Claude Code / VS Code / Copilot 的配置文件，最后答「这台机器上几乎没有 MCP 在运行」。
// 根因不是它不听话，是它**没有能回答这个问题的手**：配置在数据根、工作空间之外，
// 文件工具读不到；状态只有用户敲 `/mcp` 才看得见。
//
// 所以修法是**给工具**，不是给劝告：
//   · `mcp_status` 随每一次请求进工具列表（0 台时也进）⇒ 被问状态时直接调它，拿到真状态
//   · 能力靠 `description` 承载（抄 DSH 的 `mcp_connector_status`：它也不靠散文）
//   · 系统提示词**一个字都不加** —— 那里只留"不点名工具"的通用规矩（C34 判据）
//
// 为什么两处共用一份文字：各写一份必然分叉，分叉之后**用户看到的和模型看到的不是一回事**
// —— 排障时两边互相打脸，而且没人会发现自己看到的是旧的那份。
// ============================================================

import { text } from "../../message";
import type { RegisteredTool, ToolAnnotations } from "../../tools/types";
import type { ToolResult } from "../../types";
import type { McpConfigProblem, McpExposure } from "../config";
import { describeState, type McpServerState } from "../manager";
import type { McpToolProblem } from "../tools";

/** 一台 server 给界面/提示词/工具看的读数（不含连接对象本身） */
export type McpServerReadout = {
  name: string;
  /** 暴露档位（C69：提示词按档分组用；不写进状态正文） */
  exposure: McpExposure;
  state: McpServerState;
  toolCount: number;
  /**
   * 文件里开没开（`enabled: false` = 用户关掉了）。
   *
   * ⚠️ 2026-12-04 起它**不是** `approved` 那套的替代物 —— 批准这个概念已经从
   * 产品里去掉了（`doc/plan/c83-mcp-trust.md` ⑦）。这里只有"开 / 关"两种。
   * 渲染时**先判 enabled**：关掉的那台不该被说成"还没开始连"。
   */
  enabled: boolean;
  /**
   * 一句"这台是干什么的"：配置的 `description` 优先，server 自己 `initialize`
   * 里的 `instructions` 兜底（见 `lib/mcp/manager` 的 `summary`）。
   */
  description?: string;
  lastError?: string;
};

export type McpStatusInput = {
  servers: readonly McpServerReadout[];
  problems: ReadonlyArray<McpConfigProblem | McpToolProblem>;
  /** 配置文件位置由调用方给（测试要用临时路径，不碰用户真配置） */
  configPath: string;
  /**
   * 这份读数是不是**旧快照**（宿主已经被重建：`/reload` 或改配置）。
   *
   * 为什么必须有（P0-2）：`servers: []` 有两种完全不同的含义 ——「确实一台都没配」和
   * 「这份快照读不到配置（宿主已 dispose，runtimes 被清空）」。混成一句就会
   * 对着自己的文件说假话，而那是这个项目最恨的失败形态。
   */
  stale?: boolean;
};

/**
 * 命令的用法行（`/mcp` 的正文和它的错误提示都要用，只写一份）。
 *
 * ⚠️ 2026-12-04 两次删减：`approve` 随批准门一起删（配置即授权）；
 * `disable` / `enable` **没做**（用户：「不留 没啥太大作用」）；最后 `reconnect`
 * 也删了（用户：「reconnect 也没啥用的 咱们不是有 reload 吗」）。
 * ⇒ `/mcp` 现在**没有子命令**，要它重新来一次就是 `/reload`。
 * **别在这里加回任何子命令**，那会推翻这几条决定。
 */
export const MCP_USAGE =
  "用法：`/mcp`（只看状态）。要它重新连 / 重读配置，敲 `/reload`。";

/** 旧快照的提示（只在这里写一份：`/mcp` 和 `mcp_status` 都要一模一样） */
const STALE_NOTICE =
  "⚠️ MCP 宿主已重载（配置变了或被 `/reload` 重建），这份是旧快照；下一轮会重新算。";

/** `/mcp` 与 `mcp_status` 共用的正文（两个调用方**都必须**走它） */
export function renderMcpStatus(input: McpStatusInput): string {
  const { servers, problems, configPath } = input;
  const stale = input.stale === true ? [STALE_NOTICE, ""] : [];

  // 0 台：说清"没配"、"配在哪"、"改完怎么生效" —— 这三句正好是用户下一步要的。
  // ⚠️ 但空数组有两种含义：真的没配 / 这份快照读不到配置。后者不许说成"没配"（P0-2）。
  if (servers.length === 0) {
    return [
      ...stale,
      input.stale === true
        ? "MCP：0 台（这份快照读不到服务器列表）"
        : "MCP：0 台（还没有配置任何 server）",
      "",
      `配置写在 ${configPath}；改完敲 \`/reload\` 生效（不用重启）。`,
    ].join("\n");
  }

  // 关掉的那些**照样列出来**：少列一台会让这里答"0 台（还没有配置任何 server）"，
  // 而配置文件里明明有一台 —— 对着自己的文件说假话是这项目最恨的失败形态。
  // 2026-12-08（C85）：按状态**分组**。等长列表在 4 台以上就读不动了，
  // 而用户真正想先知道的是"哪几台能用"。
  // ⚠️ **"正在连" 不是 "连不上"**（用户当场指出）：前者是正常路径上的一瞬间
  // （每次启动都会经过），后者才需要人去查配置。混在一起 = 每次开机都像出了故障。
  const enabledServers = servers.filter((server) => server.enabled);
  const connected = enabledServers.filter((server) => server.state === "ready");
  const connecting = enabledServers.filter(
    (server) => server.state === "idle" || server.state === "connecting",
  );
  const broken = enabledServers.filter(
    (server) =>
      server.state !== "ready" &&
      server.state !== "idle" &&
      server.state !== "connecting",
  );
  const disabled = servers.filter((server) => !server.enabled);

  const lines = [
    ...stale,
    `MCP：${servers.length} 台（${summaryOf({
      connected,
      connecting,
      broken,
      disabled,
    })}）`,
  ];

  if (connected.length > 0) {
    lines.push(
      "",
      "已连接",
      ...connected.map((server) => describeServer(server)),
    );
  }
  if (connecting.length > 0) {
    lines.push(
      "",
      "正在连接",
      ...connecting.map((server) => describeServer(server)),
    );
  }
  if (broken.length > 0) {
    lines.push("", "连不上", ...broken.map((server) => describeServer(server)));
  }
  if (disabled.length > 0) {
    lines.push(
      "",
      "已关闭",
      ...disabled.map((server) => describeServer(server)),
    );
  }

  if (problems.length > 0) {
    lines.push("", `配置问题 ${problems.length} 条：`);
    for (const problem of problems) {
      lines.push(`  · ${whereOf(problem)}：${problem.message}`);
    }
  }

  lines.push("", MCP_USAGE);
  return lines.join("\n");
}

/** 概览那句话：只列数量不为 0 的那几档（"连不上 0" 是噪音） */
function summaryOf(groups: {
  connected: readonly McpServerReadout[];
  connecting: readonly McpServerReadout[];
  broken: readonly McpServerReadout[];
  disabled: readonly McpServerReadout[];
}): string {
  const parts: string[] = [`已连接 ${groups.connected.length}`];
  if (groups.connecting.length > 0) {
    parts.push(`正在连接 ${groups.connecting.length}`);
  }
  if (groups.broken.length > 0) parts.push(`连不上 ${groups.broken.length}`);
  if (groups.disabled.length > 0) {
    parts.push(`已关闭 ${groups.disabled.length}`);
  }
  return parts.join(" · ");
}

/**
 * 一台 server 两行：
 *
 * ```
 *   deepwiki · 3 把工具
 *     DeepWiki：GitHub 仓库的 AI 文档问答
 * ```
 *
 * 为什么拆两行（2026-12-08 · C85 v2）：描述很长，和名字挤一行会让每台都占满整行宽度、
 * 密度比正文还高；而它只是「这台是干什么的」的提示，正文在配置页。
 * ⚠️ 缩进是**约定**：2 空格 = 一台的名字行，4 空格 = 它的描述/原因。
 * 卡片（`notice-card`）就靠这个分层，**不去解析 ` · ` 分隔符**（描述里可能也有）。
 */
function describeServer(server: McpServerReadout): string {
  const desc = server.description ? `\n    ${server.description}` : "";

  // 关掉的**先**判：它的 state 是 `stopped`，照抄会说成"已停用"，但用户要的是
  // "是我关的、在哪打开"这句话
  if (!server.enabled) {
    return `  ${server.name} · 已关闭${desc}\n    在配置里关掉了 —— 要用就在配置弹框里打开它`;
  }

  if (server.state === "ready") {
    return `  ${server.name} · ${server.toolCount} 把工具${desc}`;
  }

  // ⚠️ `idle` 在这里的含义是"刚被踢了一脚、连接还没开始翻页"（`/mcp` 自己就
  // 踢了它一脚，见 manager.snapshot）。直接照抄状态词会说成"还没开始连"，
  // 用户刚打开开关看到这句会以为没生效 —— 说"准备连接中"才是实情。
  const state =
    server.state === "idle"
      ? "准备连接中（再敲一次看进展）"
      : describeState(server.state);
  const error = server.lastError ? `\n    上次失败：${server.lastError}` : "";
  return `  ${server.name} · ${state}${desc}${error}`;
}

/** 问题出在哪：配置文件级 / 某一台（两种 problem 形状不同，收窄在这里） */
function whereOf(problem: McpConfigProblem | McpToolProblem): string {
  if (!("scope" in problem)) return problem.server;
  return problem.scope === "file" ? "配置文件" : (problem.server ?? "某一台");
}

/**
 * `mcp_status` —— 模型自己查状态的那只手。
 *
 * 为什么 `description` 写这么细：模型**只会照着这里的话行动**（系统提示词里
 * 关于 MCP 一个字都没有）。所以三件事必须在这里说全：查什么、配置在哪、只读。
 *
 * ⚠️ 2026-12-04：原来还有第四句「某台没启用时要让用户先敲 `/mcp approve`」，
 * 随批准门一起删了。现在被关掉的那台只能**由用户在界面上打开** —— 模型既不能
 * 批准也不能开关，所以它该做的是**说出来**，不是给一句走不通的命令。
 */
export function createMcpStatusTool(options: {
  /** 现取文本（执行时再取：请求开始时是 `connecting`，执行时可能已 `ready`） */
  read: () => string;
  configPath: string;
}): RegisteredTool {
  const annotations: ToolAnnotations = {
    // 只读 ⇒ 审批层不问人（E5 的判据：只有明确 true 才放行）
    readOnlyHint: true,
  };

  return {
    name: "mcp_status",
    description: [
      "查看 MCP（Model Context Protocol，模型上下文协议）server 的连接状态：",
      "每台是开着还是关着、连没连上、有几把工具，以及配置有没有问题。",
      `配置文件在 \`${options.configPath}\`（工作空间之外）；本工具只读，不连接也不修改任何东西。`,
      "有 server 被关掉时，把这件事如实告诉用户 —— 开关只能在配置界面里打开，你改不了它。",
    ].join("\n"),
    parameters: { type: "object", properties: {}, additionalProperties: false },
    annotations,

    async execute(): Promise<ToolResult> {
      return { content: [text(options.read())] };
    },
  };
}
