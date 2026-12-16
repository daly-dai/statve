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
  /**
   * 命中之后**立刻把它们注册进这一代的注册表**（C86）。
   *
   * ⚠️ 为什么必须有：只写 `[activated: …]` 的话，激活要**等到下一次请求**才生效
   * （装配层从 `messages` 里重放）—— 而"搜完就在同一轮里调"是最自然的用法。
   * 真机撞到的就是它：搜到 6 把之后逐把调用全是 `Tool not found`。
   */
  activate?: (names: readonly string[]) => void;
  /**
   * 公开名 → 参数 schema（给了就在结果里附一行「参数：…」）。
   *
   * ⚠️ 不给自己也不影响"能调"，但模型只能猜参数名 —— MCP 工具的参数是远端定的，
   * 猜错的代价是一次失败调用 + 一次重试。
   */
  parametersOf?: (name: string) => Record<string, unknown> | undefined;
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
      "按关键词检索**当前没出现在工具列表里**的工具（MCP server 提供的工具默认不直接给出）。命中之后**立刻可以调用**（同一轮里继续就行），结果里会带上参数。也可以只给 server 名，一次列出那台 server 的全部工具名。",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "关键词：工具描述是英文时用英文（如 `issue create`、`read file`），是中文时用中文（如 `天气`）。跨语言时把查询翻成描述的语言，或改用 server 列举。",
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
        return byServer({
          index,
          server,
          limit: limit ?? options.listLimit,
          options,
        });
      }
      if (query) {
        return byQuery({
          index,
          query,
          limit: limit ?? options.searchLimit,
          options,
        });
      }
      return overview(index);
    },
  };
}

/** `byQuery` / `byServer` 的入参（超过 3 个一律对象传） */
type LookupInput = {
  index: ToolIndex;
  limit?: number;
  /** 原样传进来：命中的要激活（注册），能给的附参数 */
  options: ToolSearchOptions;
};

function byQuery(input: LookupInput & { query: string }): ToolResult {
  const { index, query, limit, options } = input;
  const hits = searchTools(index, query, limit);
  if (hits.length === 0) {
    // 落空时给退路，而不是干巴巴一句"没找到"：
    // 中文查询召回不了英文工具名（已知限制），这时按 server 列举是唯一出路。
    const servers = serversOf(index)
      .map((item) => `- ${item.server}（${item.count} 把）`)
      .join("\n");
    return result(
      `没有匹配「${query}」的工具。\n两种做法：① 换一组更贴近工具描述的关键词再试（描述是英文就用**英文**，是中文就用中文）；② 用 server 列举，比如 {"server": "名字"}。\n现有 server：\n${servers}`,
    );
  }

  const names = hits.map((hit) => hit.name);
  // 立刻注册：不等下一次请求（C86 —— 这里以前只写标记，同一轮内调不通）
  options.activate?.(names);

  const lines = hits.flatMap((hit) => {
    const head = `- ${hit.name} · ${oneLine(hit.description)}`;
    const parameters = parametersLine(options.parametersOf?.(hit.name));
    // 参数行只有真拿到了才追加（没给 parametersOf 的调用方保持老形状）
    return parameters ? [head, parameters] : [head];
  });
  return result(
    `找到 ${hits.length} 把（现在就能调用，不必等下一轮）：\n${lines.join("\n")}`,
    names,
  );
}

function byServer(input: LookupInput & { server: string }): ToolResult {
  const { index, server, limit, options } = input;
  const listed = listByServer(index, server, limit);
  if (listed.length === 0) {
    const servers = serversOf(index)
      .map((item) => `- ${item.server}（${item.count} 把）`)
      .join("\n");
    return result(`没有叫「${server}」的 server。现有 server：\n${servers}`);
  }

  const names = listed.map((tool) => tool.name);
  options.activate?.(names);

  // 按 server 列举**只给名字**：一台 200 把时，名字 ≈4KB、带描述 ≈120KB（6.11 的算术）
  // ⇒ 参数行同理不给（否则一次列举能吃掉整段上下文）。要参数就用按关键词检索。
  const lines = names.map((name) => `- ${name}`);
  return result(
    `${server} 共 ${listed.length} 把（现在就能调用，不必等下一轮）：\n${lines.join("\n")}`,
    names,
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

/**
 * 把一份 JSON Schema 压成一行「参数：名字: 类型（必填）· …」。
 *
 * 只给**顶层属性名 + 类型 + 必填**：远端 schema 可以很深，全量展开会把返回吃掉，
 * 而模型真正会错的只是"参数叫什么、要不要传"。
 */
function parametersLine(
  parameters: Record<string, unknown> | undefined,
): string {
  if (!parameters) return "";
  const properties = parameters.properties as
    Record<string, { type?: unknown }> | undefined;
  if (!properties) return "";
  const names = Object.keys(properties);
  if (names.length === 0) return "";
  const required = new Set(
    Array.isArray(parameters.required) ? (parameters.required as string[]) : [],
  );
  const parts = names.map((name) => {
    const type = properties[name]?.type;
    const shown = typeof type === "string" ? type : "any";
    return `${name}: ${shown}${required.has(name) ? "（必填）" : ""}`;
  });
  return `  参数：${parts.join(" · ")}`;
}

function stringArg(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numberArg(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : undefined;
}
