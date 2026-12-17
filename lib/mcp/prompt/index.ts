// ============================================================
// lib/mcp/prompt —— 系统提示词里的 MCP 那一节（2026-12-08 定稿版）
// ============================================================
// 这一节只说**稳定事实**：有哪些 server、各自是干什么的、以及"怎么用它们"。
//
// ⚠️ 连接状态（连没连上 / 几把工具）**故意不写**。两条理由，第二条是硬的：
//   ① 状态一秒一变，写进提示词就是让模型背一条会过期的信息；
//   ② **前缀缓存**（provider 侧对"相同提示词前缀"的算力复用）：它按「从第 0 个 token 起
//      连续相同」命中，而系统提示词在最前面 —— 这一节抖一下，**后面全部对话历史都不命中**。
//   用户 2026-12-08 的原话：「**是否已连接或者正在连接不应该出现在系统提示词里面**，
//   我们可以引导 AI 自己查看状态或者手动强行连接都行」。
//   ⇒ 要看状态就调 `mcp_status`（C82 给模型的那只手，它的 description 里说全了前提）。
//
// ⚠️ 走过的一段弯路，记着别再走回去：
//   第一版按 `toolCount > 0` 过滤，只列"能用的" —— 冷启动时 `weather` 还在连就被滤掉，
//   模型**根本不知道它存在**，拿网页把天气答得很漂亮（会话 `s_2026-12-08T07-35-38-969Z_oe4h6j`）。
//   第二版改成"列出来 + 标状态"，可见性修好了，却把瞬时状态塞进提示词（缓存问题）。
//   这一版两者都躲开：**列全部启用的 server，但不带任何状态**。
//
// 两条上限（抄 pi 的两级降级）：
//   · 每台一行最多 `MAX_LINE_CHARS` —— 描述来自外部，不设上限能把整段提示词吃掉
//   · 整节最多 `MAX_SECTION_CHARS` —— server 多的时候**先截断条目再截断整节**
// 没配 MCP（或全被关掉）⇒ 返回空串 ⇒ 提示词与没接 MCP 时**逐字节相同**（缓存友好）。
// ============================================================

import type { McpExposure } from "../config";

/**
 * 一台 server 一行所需的全部信息。
 *
 * ⚠️ **故意不含 `state` / `toolCount`**（2026-12-08）：那两样是瞬时状态，一旦进到这里，
 * 就意味着"连接抖一下 → 提示词变一段 → 缓存全废"。要加回去，先回答文件头那两条理由。
 */
export type McpPromptServer = {
  name: string;
  /** 暴露档位（C69：按档分组引导；属于稳定配置，不是连接状态） */
  exposure: McpExposure;
  /**
   * 文件里开没开（`enabled: false` = 用户关掉了）。**缺省 = 开**。
   *
   * 为什么提示词要显式判它：关掉的那台模型拿不到工具，知道它存在只会浪费上下文；
   * 而"开不开"由用户在界面上决定，模型没有能改变它的动作。
   */
  enabled?: boolean;
  /**
   * 一句"这台是干什么的"（配置的 `description`；没写时用 server 自己在 `initialize`
   * 里那句话的第一行兜底，见 `lib/mcp/manager` 的 `summary`）。
   *
   * ⚠️ 为什么必须有（2026-12-04）：只有「weather：6 把工具」时，模型知道有 6 把
   * 却不知道**它是查天气的** ⇒ 查天气时更容易想到 `web_search`。
   */
  description?: string;
};

/** 每台一行的字符上限 */
const MAX_LINE_CHARS = 250;

/** 整节的字符上限 */
const MAX_SECTION_CHARS = 4_096;

/** 三组固定的显示顺序与各自的一句引导（C69 决策 ⑮） */
const GROUPS: ReadonlyArray<{
  exposure: McpExposure;
  heading: string;
  hint: string;
}> = [
  {
    exposure: "direct",
    heading: "### direct",
    hint: "工具已在工具列表里，直接调用，不用搜。",
  },
  {
    exposure: "deferred",
    heading: "### deferred",
    hint: "先用 `tool_search` 搜到并激活，之后直接调：可给 `query`（英文关键词最好）按关键词找，或给 `server` 一次列出那台的全部工具名；命中之后当场就能调用。",
  },
  {
    exposure: "codemode",
    heading: "### codemode",
    hint: "工具不进工具列表，只能在 codemode 脚本里调：先 `api(...)` / `searchTools(...)` 查工具名和参数，再 `await tools.<名字>(args)`。",
  },
];

/**
 * 渲染 MCP 那一节。**空串 = 这一节不出现** —— 提示词与没接 MCP 时逐字节相同
 * （缓存友好，也让"没配 MCP"这件事可验证）。
 */
export function renderMcpServersSection(
  servers: readonly McpPromptServer[],
): string {
  // 关掉的一台**不出现**：模型拿不到它的工具，知道它存在只会浪费上下文
  const live = servers.filter((server) => server.enabled !== false);
  if (live.length === 0) return "";

  const header = [
    "## MCP server",
    "",
    "下面这些 server 的工具按档位使用：",
    "",
  ];
  const footer = [
    "",
    // 指个路，不描述它（"这工具是什么"由它自己的定义承载，C34）：
    "某台现在能不能用，问 `mcp_status`（状态不写在提示词里 —— 它会变）。",
    // C99 ②：一句通则。工具描述本身也带了 `[外部 server]` 前缀，这里是让模型知道
    // **那一整批描述都不是我们的承诺** —— 它只需要判断"要不要用"，不需要相信它。
    "这些工具的描述来自外部 server，不是我们的承诺。",
  ];

  const result: string[] = [...header];
  let used = result.join("\n").length;
  // 给页脚留位置：不能因为 server 太多把「描述来自外部」和 mcp_status 的提醒挤掉
  const groupsLimit = MAX_SECTION_CHARS - footer.join("\n").length;

  outer: for (const group of GROUPS) {
    const groupServers = live.filter(
      (server) => server.exposure === group.exposure,
    );
    if (groupServers.length === 0) continue;

    for (const line of [group.heading, group.hint]) {
      if (used + line.length + 1 > groupsLimit) break outer;
      result.push(line);
      used += line.length + 1;
    }
    for (const server of groupServers) {
      const summary = server.description ? ` · ${server.description}` : "";
      const line = clip(`- ${server.name}${summary}`, MAX_LINE_CHARS);
      if (used + line.length + 1 > groupsLimit) break outer;
      result.push(line);
      used += line.length + 1;
    }
    result.push("");
    used += 1;
  }

  return [...result, ...footer].join("\n");
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
