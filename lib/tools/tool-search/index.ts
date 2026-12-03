// ============================================================
// lib/tools/tool-search —— 检索"还没给模型"的工具（6.11 的落地）
// ============================================================
// 工具多的 server 不能全平铺（一台 200 把 ≈ 120KB），所以默认 `deferred`：
// 模型只看到很短的一份名单，要哪把就在这儿搜。
//
// 它是"一个工具、两副面孔"：
//   ① `{ query }`  → 按关键词召回 ≤ N 条「名字 · 一行描述」（工具多的 server）
//   ② `{ server }` → 列出那台的全部工具**名**（工具少的 server，一次看全更准）
//
// ⚠️ **激活状态不在这里存**。结果末尾那行 `[activated: a, b, c]` 会被装配层
// 从 `messages` 里**重放**出来（对齐"model-visible state 能从会话日志重建"）。
// 为什么不在内存里记一个 Set：pi 在这栽过**两次**（resume 之后激活丢了，
// CHANGELOG:150 / :811）—— 存到日志之外就会漏。见 6.11。
// ============================================================

import type { RegisteredTool } from "../types";
import type { ToolResult } from "../../types";
import { text } from "../../message";
import {
  buildIndex,
  listByServer,
  searchTools,
  serversOf,
  type IndexedTool,
  type ToolIndex,
} from "../../mcp/search";

/** 激活标记的前缀。装配层扫 `messages` 时认它（改这里等于改协议，两处要一起动） */
export const ACTIVATION_MARKER = "[activated:";

/** 描述在结果里压成一行最多这么长（长了模型读不过来，也白吃 token） */
const ONE_LINE_DESCRIPTION = 100;

export type ToolSearchOptions = {
  /** 这一代**没给模型**的工具（deferred 档） */
  tools: IndexedTool[];
  /** 检索最多给几条（默认用 `search` 模块的 8） */
  searchLimit?: number;
  /** 按 server 列举最多给几条（默认 50） */
  listLimit?: number;
};

export function createToolSearchTool(
  options: ToolSearchOptions,
): RegisteredTool {
  const index = buildIndex(options.tools);

  return {
    name: "tool_search",
    annotations: { readOnlyHint: true },
    description:
      "按关键词检索**当前没出现在工具列表里**的工具（MCP server 提供的工具默认不直接给出）。命中之后它们从下一轮开始可以直接调用。也可以只给 server 名，一次列出那台 server 的全部工具名。",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "关键词，**英文**效果最好（工具名和描述大多是英文）：比如 `issue create`、`read file`、`calendar`。",
        },
        server: {
          type: "string",
          description:
            "只想看某一台 server 的工具时给它的名字（会列出工具名，不带描述）。",
        },
        limit: {
          type: "number",
          description: "最多返回几条（默认 8；按 server 列举时默认 50）。",
        },
      },
    },

    async execute(args: Record<string, unknown>): Promise<ToolResult> {
      if (index.entries.length === 0) {
        return result(
          "当前没有任何「需要检索才能用」的工具：要么没接 MCP server，要么它们都不是 deferred 档。",
        );
      }

      const query = stringArg(args.query);
      const server = stringArg(args.server);
      const limit = numberArg(args.limit);

      if (server) {
        return byServer({ index, server, limit: limit ?? options.listLimit });
      }
      if (query) {
        return byQuery({ index, query, limit: limit ?? options.searchLimit });
      }
      return overview(index);
    },
  };
}

/** `byQuery` / `byServer` 的入参（超过 3 个一律对象传） */
type LookupInput = {
  index: ToolIndex;
  limit?: number;
};

function byQuery(input: LookupInput & { query: string }): ToolResult {
  const { index, query, limit } = input;
  const hits = searchTools(index, query, limit);
  if (hits.length === 0) {
    // 落空时给退路，而不是干巴巴一句"没找到"：
    // 中文查询召回不了英文工具名（已知限制），这时按 server 列举是唯一出路。
    const servers = serversOf(index)
      .map((item) => `- ${item.server}（${item.count} 把）`)
      .join("\n");
    return result(
      `没有匹配「${query}」的工具。\n两种做法：① 换成**英文**关键词再试（工具名和描述大多是英文，中文检索对不上）；② 用 server 列举，比如 {"server": "名字"}。\n现有 server：\n${servers}`,
    );
  }

  const lines = hits.map(
    (hit) => `- ${hit.name} · ${oneLine(hit.description)}`,
  );
  return result(
    `找到 ${hits.length} 把（都能直接调用，从下一轮开始出现在工具列表里）：\n${lines.join("\n")}`,
    hits.map((hit) => hit.name),
  );
}

function byServer(input: LookupInput & { server: string }): ToolResult {
  const { index, server, limit } = input;
  const listed = listByServer(index, server, limit);
  if (listed.length === 0) {
    const servers = serversOf(index)
      .map((item) => `- ${item.server}（${item.count} 把）`)
      .join("\n");
    return result(`没有叫「${server}」的 server。现有 server：\n${servers}`);
  }

  // 按 server 列举**只给名字**：一台 200 把时，名字 ≈4KB、带描述 ≈120KB（6.11 的算术）
  const lines = listed.map((tool) => `- ${tool.name}`);
  return result(
    `${server} 共 ${listed.length} 把（都能直接调用，从下一轮开始出现在工具列表里）：\n${lines.join("\n")}`,
    listed.map((tool) => tool.name),
  );
}

function overview(index: ReturnType<typeof buildIndex>): ToolResult {
  const servers = serversOf(index)
    .map((item) => `- ${item.server}（${item.count} 把）`)
    .join("\n");
  return result(
    `这里可以检索 ${index.entries.length} 把还没给出来的工具。给两种用法：\n- {"query": "英文关键词"} 按关键词找\n- {"server": "名字"} 列出某一台的全部工具名\n现有 server：\n${servers}`,
  );
}

/**
 * 统一出口：正文 + 末尾的激活标记。
 *
 * `activated` 为空时**不加标记** —— 空标记会让重放层以为"这次把一切都取消了"，
 * 而实际情况是"什么都没找到"。
 */
function result(body: string, activated: string[] = []): ToolResult {
  const names = activated.filter((name) => name.length > 0);
  const marker =
    names.length > 0 ? `\n\n${ACTIVATION_MARKER} ${names.join(", ")}]` : "";
  return {
    content: [text(`${body}${marker}`)],
    details: { activated: names },
  };
}

function oneLine(description: string): string {
  const flat = description.replace(/\s+/g, " ").trim();
  return flat.length > ONE_LINE_DESCRIPTION
    ? `${flat.slice(0, ONE_LINE_DESCRIPTION)}…`
    : flat;
}

function stringArg(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numberArg(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : undefined;
}
