// ============================================================
// lib/mcp/prompt —— 系统提示词里的 MCP 两节（6.11 · 第 6 步「未授权提醒」）
// ============================================================
// 为什么要有①「可用的 server」：MCP 工具默认**不进** `tools`（deferred），
// 模型得先知道"有哪些 server、可以搜"才会去调 `tool_search`。没有这一节，
// 工具就成了藏起来的东西 —— 模型不知道它存在，也就永远不会搜。
//
// 为什么要有②「已配置但未启用」：批准是**用户**的动作（要显示完整命令、
// 可取消）。在用户批准之前，模型对这台 server **一无所知** —— 用户问
// "我配的那个怎么用不了"时，模型答不上来。这一节把"它存在、但需要你批准"
// 告诉模型，它才能把下一步（敲 `/mcp approve <别名>`）说出来。
//
// 两条上限（抄 pi 的两级降级）：
//   · 每台一行最多 `MAX_LINE_CHARS` —— 描述来自外部，不设上限能把整段提示词吃掉
//   · 整节最多 `MAX_SECTION_CHARS` —— server 多的时候**先截断条目再截断整节**
//
// ⚠️ 这两节会随 server 增减而变化 ⇒ 会废掉提示词的缓存。但**没有比它更省的办法**：
// 模型不知道有什么，就永远不会用；而没配 MCP 时（或只有一台在连）这里返回空串，
// 提示词与没接 MCP 时**逐字节相同**，不废缓存。
// ============================================================

/** 一台 server 一行（给提示词看的信息，不含连接细节） */
export type McpPromptServer = {
  name: string;
  state: string;
  toolCount: number;
  /** 没批准 = 用户还没启用它（这时 toolCount 一定是 0） */
  approved?: boolean;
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
 * 渲染 MCP 的两节。**两节都空时返回空串** —— 空串意味着"这一节不出现"，
 * 提示词与没接 MCP 时逐字节相同（缓存友好，也让"没配 MCP"这件事可验证）。
 */
export function renderMcpServersSection(
  servers: readonly McpPromptServer[],
): string {
  const usable = servers.filter((server) => server.toolCount > 0);
  // `approved === false` 才是"没批准"；老调用方不传这个字段时按"已批准"看待
  const pending = servers.filter(
    (server) => server.approved === false && server.toolCount === 0,
  );

  const blocks: string[] = [];
  if (usable.length > 0) blocks.push(renderUsable(usable));
  if (pending.length > 0) blocks.push(renderPending(pending));
  return blocks.join("\n\n");
}

/** ① 能用的那些（模型可以 `tool_search` 找它们） */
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
 * ② 配了但没启用的那些 —— 让模型能把"为什么用不了"说出来。
 *
 * ⚠️ 措辞刻意写成"告诉用户去敲"：批准是**用户**的动作，模型不能替他点。
 */
function renderPending(servers: readonly McpPromptServer[]): string {
  const header = [
    "## 已配置但未启用的 MCP server",
    "",
    "下面这些 server 已经写在配置里，但用户还没批准启用 ⇒ **它们现在调不了**。",
    "如果用户问起，就告诉他：敲 `/mcp approve <别名>` 启用（需要他本人同意）。",
    "",
  ];

  const result: string[] = [];
  let used = header.join("\n").length;
  for (const server of servers) {
    const line = clip(
      `- ${server.name}：未启用 ← 让用户敲 \`/mcp approve ${server.name}\``,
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
