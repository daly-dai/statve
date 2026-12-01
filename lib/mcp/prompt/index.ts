// ============================================================
// lib/mcp/prompt —— 系统提示词里的「可用的 MCP server」那一节（6.11）
// ============================================================
// 为什么要有这一节：MCP 工具默认**不进** `tools`（deferred），模型得先知道
// "有哪些 server、可以搜"才会去调 `tool_search`。没有这一节，工具就成了
// 藏起来的东西 —— 模型不知道它存在，也就永远不会搜。
//
// 两条上限（抄 pi 的两级降级）：
//   · 每台一行最多 `MAX_LINE_CHARS` —— 描述来自外部，不设上限能把整段提示词吃掉
//   · 整节最多 `MAX_SECTION_CHARS` —— server 多的时候**先截断条目再截断整节**
//
// ⚠️ 这一节会随 server 增减而变化 ⇒ 它会废掉提示词的缓存。这是**必须付的代价**：
// 模型不知道有什么，就永远不会用。工具清单本身仍然稳定（MCP 工具不进 `tools`），
// 所以变化的只是这一小段。
// ============================================================

/** 一台 server 一行（给提示词看的信息，不含连接细节） */
export type McpPromptServer = {
  name: string;
  state: string;
  toolCount: number;
};

/** 每台一行的字符上限 */
const MAX_LINE_CHARS = 250;

/** 整节的字符上限 */
const MAX_SECTION_CHARS = 4_096;

/**
 * 渲染这一节。**没有可用的 server 时返回空串** —— 空串意味着"这一节不出现"，
 * 提示词与没接 MCP 时**逐字节相同**（缓存友好，也让"没配 MCP"这件事可验证）。
 */
export function renderMcpServersSection(
  servers: readonly McpPromptServer[],
): string {
  const usable = servers.filter((server) => server.toolCount > 0);
  if (usable.length === 0) return "";

  const header = [
    "## 可用的 MCP server",
    "",
    "下面这些 server 的工具**不在**工具列表里。要用的时候先 `tool_search`：",
    "给 `query`（英文关键词最好）按关键词找，或者给 `server` 一次列出那台的全部工具名。",
    "命中的工具从下一轮开始可以直接调用。",
    "",
  ];

  const lines: string[] = [];
  let used = header.join("\n").length;

  for (const server of usable) {
    const line = clip(
      `- ${server.name}：${server.toolCount} 把工具` +
        (server.state === "ready" ? "" : "（当前未连上，调用会失败）"),
      MAX_LINE_CHARS,
    );
    if (used + line.length + 1 > MAX_SECTION_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }

  return [...header, ...lines].join("\n");
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
