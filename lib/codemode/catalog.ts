// ============================================================
// lib/codemode/catalog —— 脚本能看见的工具目录（纯函数）
// ============================================================
// 目录 = 当前注册表里**除 codemode 自己外的全部工具**（C69 决策 ②）。
// 它只回答两件事：searchTools() 能搜到什么、api() 能看到的签名长什么样。
//
// 检索复用 lib/mcp/search 的同一套 BM25 + 中文分词；v1 只索引 name + description
// （C69 决策 ⑳），不索引参数名 / 参数描述。
// ============================================================

import {
  DEFAULT_LIST_LIMIT,
  buildIndex,
  listByServer,
  searchTools as searchIndex,
  serversOf,
  type IndexedTool,
  type SearchHit,
  type ToolIndex,
} from "../mcp/search";

/** 脚本目录的一条工具（RegisteredTool 结构上满足它；不需要 execute） */
export type CodemodeCatalogTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type CodemodeCatalogEntry = CodemodeCatalogTool & {
  /** 来自哪台 MCP server；内置工具没有这个字段 */
  server?: string;
};

export type CodemodeCatalog = {
  /** 已按名字排序、已排除 codemode 自身 */
  entries: CodemodeCatalogEntry[];
  byName: Map<string, CodemodeCatalogEntry>;
  index: ToolIndex;
};

export type CodemodeSearchOptions = {
  limit?: number;
  server?: string;
};

export type CodemodeSearchResult = {
  name: string;
  description: string;
  server?: string;
};

/** 搜索默认最多给几条（与 tool_search 一致） */
const DEFAULT_SEARCH_LIMIT = 6;

/** searchTools 的 limit 最多给到多少（防止脚本一次把整本目录倒出来） */
const MAX_SEARCH_LIMIT = 50;

/** api() 单次最多返回多少字符（长 schema 不能把上下文吃掉） */
const MAX_API_CHARS = 6_000;

/** 列表里每条描述最多显示多少字符 */
const ONE_LINE_DESCRIPTION = 120;

/** 名称必须排除的自身（递归调用没有意义） */
const SELF_NAME = "codemode";

/** 公开名 → server 名（内置工具没有 server） */
export function serverOfToolName(name: string): string | undefined {
  if (!name.startsWith("mcp__")) return undefined;
  const rest = name.slice("mcp__".length);
  const separator = rest.indexOf("__");
  return separator >= 0 ? rest.slice(0, separator) : undefined;
}

/**
 * 把「注册表里的工具」变成脚本目录。
 * 传入的 RegisteredTool 结构上满足 `CodemodeCatalogTool`。
 */
export function buildCodemodeCatalog(
  tools: readonly CodemodeCatalogTool[],
): CodemodeCatalog {
  const entries = tools
    .filter((tool) => tool.name !== SELF_NAME)
    .map((tool) => {
      const server = serverOfToolName(tool.name);
      return { ...tool, ...(server ? { server } : {}) };
    })
    .sort((left, right) => left.name.localeCompare(right.name));

  const index = buildIndex(entries.map(toIndexedTool));
  return {
    entries,
    byName: new Map(entries.map((entry) => [entry.name, entry])),
    index,
  };
}

/**
 * 脚本的 `searchTools(query, options)`。
 * 给了 `server` 就是**按 server 列举全部工具**（与 tool_search 一致，query 被忽略）。
 */
export function searchCodemodeTools(
  catalog: CodemodeCatalog,
  query: unknown,
  options?: unknown,
): CodemodeSearchResult[] {
  if (typeof query !== "string") {
    throw new Error("searchTools() 的第一个参数必须是字符串");
  }
  const { limit, server } = parseSearchOptions(options);
  if (server !== undefined) {
    return listByServer(
      catalog.index,
      server,
      clampLimit(limit, DEFAULT_LIST_LIMIT),
    ).map(toSearchResult);
  }
  if (query.trim().length === 0) return [];
  return searchIndex(
    catalog.index,
    query,
    clampLimit(limit, DEFAULT_SEARCH_LIMIT),
  ).map(toSearchResult);
}

/**
 * 脚本的 `api(...)`（C69 最小集）：每个参数可以是
 *   - `"server名"` —— 列出这台的每个工具与参数简表
 *   - `"工具全名"` —— 看它的完整描述 + JSON Schema 参数
 *   - `{ query, server?, limit? }` —— 搜索；`{ server }` 等价于 api("server")
 * 也支持一次传多个参数，按顺序拼起来返回。
 */
export function answerCodemodeApi(
  catalog: CodemodeCatalog,
  args: readonly unknown[],
): string {
  if (args.length === 0) return apiUsage(catalog);

  const blocks = args.map((arg) => answerOneApiArg(catalog, arg));
  return clip(blocks.join("\n\n"), MAX_API_CHARS);
}

function answerOneApiArg(catalog: CodemodeCatalog, arg: unknown): string {
  if (typeof arg === "string") return answerName(catalog, arg.trim());
  if (isRecord(arg)) return answerObject(catalog, arg);
  return `api() 只接受 server 名 / 工具全名 / { query, server?, limit? }。`;
}

function answerName(catalog: CodemodeCatalog, name: string): string {
  if (name.length === 0) return apiUsage(catalog);
  if (catalog.entries.some((entry) => entry.server === name)) {
    return namespaceListing(catalog, name);
  }
  const tool = catalog.byName.get(name);
  if (tool) return toolDetails(tool);
  return searchAnswer(catalog, name, { limit: DEFAULT_SEARCH_LIMIT });
}

function answerObject(
  catalog: CodemodeCatalog,
  input: Record<string, unknown>,
): string {
  const query = typeof input.query === "string" ? input.query.trim() : "";
  let server: string | undefined;
  if (typeof input.server === "string") server = input.server;
  else if (typeof input.namespace === "string") server = input.namespace;
  const limit = positiveInteger(input.limit);

  if (query.length > 0) {
    return searchAnswer(catalog, query, { limit, server });
  }
  if (server !== undefined) {
    if (catalog.entries.some((entry) => entry.server === server)) {
      return namespaceListing(catalog, server);
    }
    return `没有叫「${server}」的 server。${serverList(catalog)}`;
  }
  return apiUsage(catalog);
}

function apiUsage(catalog: CodemodeCatalog): string {
  return [
    "api() 用法：",
    '- api("server名")：看这台 server 的工具和参数简表',
    '- api("工具全名")：看完整描述和 JSON Schema 参数',
    '- api({ query: "关键词", server?, limit? })：搜索',
    "参数是工具全名（如 mcp__weather__forecast）时才查工具；否则当搜索词处理。",
    serverList(catalog),
  ].join("\n");
}

function serverList(catalog: CodemodeCatalog): string {
  const servers = serversOf(catalog.index).filter((item) => item.server !== "");
  const shown = servers.map((item) => `${item.server}（${item.count} 把）`);
  return shown.length > 0
    ? `可用的 MCP server：${shown.join("、")}`
    : '当前没有 MCP server 工具（内置工具可以按名字搜索或 api("工具全名") 查看）。';
}

function namespaceListing(catalog: CodemodeCatalog, server: string): string {
  const tools = catalog.entries.filter((entry) => entry.server === server);
  const header = `命名空间 ${server}（${tools.length} 把）：`;
  const full = [
    header,
    ...tools.map((tool) => `- ${compactSignature(tool)}`),
    `看完整参数：api("工具全名")。`,
  ].join("\n");
  if (full.length <= MAX_API_CHARS) return full;

  // 工具多的 server：先给名字（保证所有名字都看得到），别让几条长描述把后面的都挤掉
  const names = tools.map((tool) => `- ${scriptName(tool.name)}`).join("\n");
  return clip(
    `${header}\n${names}\n（工具较多，描述与参数已省略；api("工具全名") 看详情。）`,
    MAX_API_CHARS,
  );
}

function toolDetails(tool: CodemodeCatalogEntry): string {
  const body = [
    `${scriptName(tool.name)} — ${tool.description}`,
    `原工具名：${tool.name}`,
    "参数（JSON Schema）：",
    safeJson(tool.parameters),
  ].join("\n");
  return clip(body, MAX_API_CHARS);
}

function searchAnswer(
  catalog: CodemodeCatalog,
  query: string,
  options: { limit?: number; server?: string } = {},
): string {
  const limit = clampLimit(options.limit, DEFAULT_SEARCH_LIMIT);
  const hits = hitsFor({
    catalog,
    query,
    ...(options.server === undefined ? {} : { server: options.server }),
    limit,
  });
  if (hits.length === 0) {
    return clip(
      `没有匹配「${query}」的工具。可以换一组关键词，或 api("server名") 列出某台 server 的全部工具。${serverList(catalog)}`,
      MAX_API_CHARS,
    );
  }
  const lines = hits.map((hit) => `- ${compactSignature(hit)}`);
  return clip(
    [
      `搜索「${query}」命中 ${hits.length} 把：`,
      ...lines,
      '完整参数与描述：api("工具全名")。',
    ].join("\n"),
    MAX_API_CHARS,
  );
}

/** 搜索；带 server 时只在该命名空间内检索（不要拿别的 server 的命中凑数） */
function hitsFor(input: {
  catalog: CodemodeCatalog;
  query: string;
  server?: string;
  limit: number;
}): CodemodeCatalogEntry[] {
  const { catalog, query, server, limit } = input;
  const hits: SearchHit[] =
    server === undefined
      ? searchIndex(catalog.index, query, limit)
      : searchIndex(
          buildIndex(
            catalog.entries
              .filter((entry) => entry.server === server)
              .map(toIndexedTool),
          ),
          query,
          limit,
        );
  // 搜索命中一定来自目录；按名字拿回带 parameters 的条目
  return hits
    .map((hit) => catalog.byName.get(hit.name))
    .filter((entry): entry is CodemodeCatalogEntry => entry !== undefined);
}

function compactSignature(tool: CodemodeCatalogTool): string {
  const params = compactParameters(tool.parameters);
  const call = `${scriptName(tool.name)}(${params})`;
  const description = oneLine(tool.description);
  return description.length > 0 ? `${call} — ${description}` : call;
}

/** 顶层参数简表：`{ city: string; days?: number }`（只给名字、类型、必填） */
function compactParameters(parameters: Record<string, unknown>): string {
  const properties = isRecord(parameters.properties)
    ? parameters.properties
    : {};
  const names = Object.keys(properties);
  if (names.length === 0) return "{}";
  const required = new Set(
    Array.isArray(parameters.required)
      ? parameters.required.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  );
  const parts = names.map((name) => {
    const schema = properties[name];
    const type = typeLabel(schema);
    return `${name}${required.has(name) ? "" : "?"}: ${type}`;
  });
  return `{ ${parts.join("; ")} }`;
}

function typeLabel(schema: unknown): string {
  if (!isRecord(schema)) return "any";
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value) => safeJson(value)).join(" | ");
  }
  if (typeof schema.type === "string") return schema.type;
  if (Array.isArray(schema.type)) {
    return (
      schema.type
        .filter((item): item is string => typeof item === "string")
        .join(" | ") || "any"
    );
  }
  return "any";
}

function oneLine(description: string): string {
  const flat = description.replace(/\s+/g, " ").trim();
  return flat.length <= ONE_LINE_DESCRIPTION
    ? flat
    : `${flat.slice(0, ONE_LINE_DESCRIPTION - 1)}…`;
}

/** 在文档 / 报错里展示的调用写法：合法标识符用点，否则用方括号（原样可调） */
export function scriptName(name: string): string {
  const identifier = codemodeIdentifier(name);
  if (identifier === name) return `tools.${identifier}`;
  return `tools[${JSON.stringify(name)}]`;
}

/** 与 pi 一致：非法字符改成 `_`；首字符不能是数字（改成 `_`）；空名给 `_` */
export function codemodeIdentifier(name: string): string {
  let identifier = "";
  for (const character of name) {
    const valid =
      identifier.length === 0
        ? /^[A-Za-z_$]$/.test(character)
        : /^[A-Za-z0-9_$]$/.test(character);
    identifier += valid ? character : "_";
  }
  return identifier.length > 0 ? identifier : "_";
}

function parseSearchOptions(options: unknown): CodemodeSearchOptions {
  if (options === undefined || options === null) return {};
  if (!isRecord(options)) {
    throw new Error(
      "searchTools() 的第二个参数必须是对象：{ limit?, server? }",
    );
  }
  const limit = positiveInteger(options.limit);
  if (options.limit !== undefined && limit === undefined) {
    throw new Error("searchTools() 的 limit 必须是正整数");
  }
  if (options.server !== undefined && typeof options.server !== "string") {
    throw new Error("searchTools() 的 server 必须是字符串");
  }
  return {
    ...(limit !== undefined ? { limit } : {}),
    ...(typeof options.server === "string" ? { server: options.server } : {}),
  };
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : undefined;
}

function clampLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined) return fallback;
  return Math.min(Math.max(1, limit), MAX_SEARCH_LIMIT);
}

function toIndexedTool(entry: CodemodeCatalogEntry): IndexedTool {
  return {
    name: entry.name,
    description: entry.description,
    server: entry.server ?? "",
  };
}

function toSearchResult(hit: {
  name: string;
  description: string;
  server: string;
}): CodemodeSearchResult {
  return {
    name: hit.name,
    description: hit.description,
    ...(hit.server.length > 0 ? { server: hit.server } : {}),
  };
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const marker = "\n…（已截断）";
  return `${text.slice(0, Math.max(0, max - marker.length))}${marker}`;
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
