// ============================================================
// lib/mcp/prompt —— 系统提示词里的 MCP 那一节（6.11）
// ============================================================
// 为什么要有①「可用的 server」：MCP 工具默认**不进** `tools`（deferred），
// 模型得先知道"有哪些 server、可以搜"才会去调 `tool_search`。没有这一节，
// 工具就成了藏起来的东西 —— 模型不知道它存在，也就永远不会搜。
//
// ⚠️ 2026-12-04：原来还有②「已配置但未启用」（让模型能把"为什么用不了"说出来）。
// 随批准门一起**删掉了**：现在没有"待批准"这个中间态，一台 server 要么开着
// （进这一节）、要么被用户关掉。关掉是用户的动作，模型既改不了也不必知道
// —— 它只需要知道"现在手上能用什么"。
//
// 两条上限（抄 pi 的两级降级）：
//   · 每台一行最多 `MAX_LINE_CHARS` —— 描述来自外部，不设上限能把整段提示词吃掉
//   · 整节最多 `MAX_SECTION_CHARS` —— server 多的时候**先截断条目再截断整节**
//
// ⚠️ 这一节会随 server 增减而变化 ⇒ 会废掉提示词的缓存。但**没有比它更省的办法**：
// 模型不知道有什么，就永远不会用；而没配 MCP 时（或只有一台在连）这里返回空串，
// 提示词与没接 MCP 时**逐字节相同**，不废缓存。
// ============================================================

/** 一台 server 一行（给提示词看的信息，不含连接细节） */
export type McpPromptServer = {
  name: string;
  state: string;
  toolCount: number;
  /**
   * 文件里开没开（`enabled: false` = 用户关掉了）。**缺省 = 开**。
   *
   * 为什么提示词要显式判它、而不是靠"关掉的 toolCount 恰好是 0 所以进不了 usable"：
   * 那是**巧合**，不是契约。哪天给关掉的 server 也留了上一代工具清单（`backoff`
   * 期间就是保留的），它就会悄悄回到模型眼前。写一行判断，把巧合变成规矩。
   */
  enabled?: boolean;
  /**
   * 一句"这台是干什么的"（配置 `description` → server 自己的 `instructions`）。
   *
   * ⚠️ 为什么必须有（2026-12-04）：只有「weather：6 把工具」时，模型知道有 6 把
   * 却不知道**它是查天气的** ⇒ 查天气时更容易想到 `web_search`。pi 的 `mcp_servers`
   * 段正是每台带一句摘要（`config.description || connection.instructions`）。
   */
  description?: string;
};

/** 每台一行的字符上限 */
const MAX_LINE_CHARS = 250;

/** 整节的字符上限 */
const MAX_SECTION_CHARS = 4_096;

/**
 * 渲染 MCP 那一节。**空串 = 这一节不出现** —— 提示词与没接 MCP 时逐字节相同
 * （缓存友好，也让"没配 MCP"这件事可验证）。
 */
export function renderMcpServersSection(
  servers: readonly McpPromptServer[],
): string {
  // 关掉的一台**不出现**：模型拿不到它的工具，知道它存在只会浪费上下文
  // （"开不开"由用户在界面上决定，模型没有能改变它的动作）。
  const live = servers.filter((server) => server.enabled !== false);
  const usable = live.filter((server) => server.toolCount > 0);

  return usable.length > 0 ? renderUsable(usable) : "";
}

/** 能用的那些（模型可以 `tool_search` 找它们） */
function renderUsable(servers: readonly McpPromptServer[]): string {
  const header = [
    "## 可用的 MCP server",
    "",
    "下面这些 server 的工具**不在**工具列表里。要用的时候先 `tool_search`：",
    "给 `query`（英文关键词最好）按关键词找，或者给 `server` 一次列出那台的全部工具名。",
    "命中之后**当场**就能调用（同一轮里继续就行）。",
    "",
  ];

  const result: string[] = [];
  let used = header.join("\n").length;
  for (const server of servers) {
    // 一行里放三件事：别名、几把工具、**这台是干什么的**（最后一件是 2026-12-04 加的，
    // 没有它模型只知道"有 6 把"，不知道"它是查天气的"）
    const summary = server.description ? ` · ${server.description}` : "";
    const line = clip(
      `- ${server.name}：${server.toolCount} 把工具${summary}` +
        (server.state === "ready" ? "" : "（当前未连上，调用会失败）"),
      MAX_LINE_CHARS,
    );
    if (used + line.length + 1 > MAX_SECTION_CHARS) break;
    result.push(line);
    used += line.length + 1;
  }

  return [...header, ...result].join("\n");
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
