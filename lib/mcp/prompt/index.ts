// ============================================================
// lib/mcp/prompt —— 系统提示词里的 MCP 那两节（6.11 + D12）
// ============================================================
// 两节对应模型能做的两件事：
//   ①「可用的 MCP server」：工具是 **deferred**（默认不摊进 tools），所以得先 `tool_search`。
//      没有这一节，工具就成了藏起来的东西 —— 模型不知道它存在，也就永远不会搜。
//   ②「还没连上的 MCP server」：让模型**知道它存在**（2026-12-08 · D12）。
//
// ② 为什么必须有（真机撞出来的）：冷启动第一条消息里 `weather` 还在连接，
// `toolCount` 是 0，被 ① 的过滤挡掉 ⇒ 模型**完全不知道有这台**，于是拿网页搜索把天气
// 答得很漂亮，一个字都不提 MCP（会话 `s_2026-12-08T07-35-38-969Z_oe4h6j`）。
// 用户的原话是「实际条件下我们很多任务**并没有平替**」—— 而模型连"有没有平替"都判断不了，
// 因为它看不见那台 server。**答得越像正常回答，越危险。**
//
// ⚠️ 与「关掉的那些」不是一回事：2026-12-04 随批准门删掉的「已配置但未启用」说的是
// **用户主动关掉**（模型改不了，也没必要知道）；② 说的是**没连上**（正在连 / 连不上）。
// 前者不出现，后者必须出现 —— 混起来就又回到"模型对着文件说假话"。
//
// 两条上限（抄 pi 的两级降级）：
//   · 每台一行最多 `MAX_LINE_CHARS` —— 描述来自外部，不设上限能把整段提示词吃掉
//   · 整节最多 `MAX_SECTION_CHARS` —— server 多的时候**先截断条目再截断整节**
//
// ⚠️ 这两节会随 server 状态变化 ⇒ 会废掉提示词的缓存。但**没有比它更省的办法**：
// 模型不知道有什么，就永远不会用；而**没配 MCP 时这里返回空串**，提示词与没接 MCP 时
// **逐字节相同**，不废缓存（这条不变量仍然成立）。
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
 * 渲染 MCP 那两节。**空串 = 两节都不出现** —— 提示词与没接 MCP 时逐字节相同
 * （缓存友好，也让"没配 MCP"这件事可验证）。
 */
export function renderMcpServersSection(
  servers: readonly McpPromptServer[],
): string {
  // 关掉的一台**不出现**：模型拿不到它的工具，知道它存在只会浪费上下文
  // （"开不开"由用户在界面上决定，模型没有能改变它的动作）。
  const live = servers.filter((server) => server.enabled !== false);
  const usable = live.filter((server) => server.toolCount > 0);
  // 0 把工具 = 还没连上（`idle` / `connecting`）或连不上（`backoff`）。
  // ⚠️ 别把它删掉：真机上正是因为这里被过滤，模型才不知道 weather 存在（D12）。
  const pending = live.filter((server) => server.toolCount === 0);

  const sections = [
    usable.length > 0 ? renderUsable(usable) : "",
    pending.length > 0 ? renderPending(pending) : "",
  ].filter((section) => section.length > 0);

  return sections.join("\n\n");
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

/**
 * 还没连上的那些。
 *
 * **这一节不是为了"让模型等"，是为了"让它别装作没这回事"**：真机里它拿网页把天气
 * 答完了、不提 MCP 一个字 —— 那比答错更糟（用户根本不知道自己在等什么）。
 * 所以话术只有一句：**说出来，让用户决定**。
 */
function renderPending(servers: readonly McpPromptServer[]): string {
  const header = [
    "## 还没连上的 MCP server",
    "",
    "下面这些**已经配好了**，但它们的工具现在拿不到。遇到这类任务**不要**默认改用网页搜索顶替：",
    "先用一句话告诉用户「哪台还没连上、现在是什么状态」，让他决定是等一下还是去看配置。",
    "",
  ];

  const result: string[] = [];
  let used = header.join("\n").length;
  for (const server of servers) {
    const summary = server.description ? ` · ${server.description}` : "";
    const line = clip(
      `- ${server.name}${summary}（${pendingStateText(server.state)}）`,
      MAX_LINE_CHARS,
    );
    if (used + line.length + 1 > MAX_SECTION_CHARS) break;
    result.push(line);
    used += line.length + 1;
  }

  return [...header, ...result].join("\n");
}

/** 状态词：只说我们确定的那几种，不猜原因（"为什么连不上"由读数负责） */
function pendingStateText(state: string): string {
  if (state === "backoff") return "连不上，正在自动重试";
  if (state === "stopped") return "已停用";
  return "正在连接";
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
