// ============================================================
// lib/mcp/search —— 工具检索索引（纯函数，零 IO）
// ============================================================
// 为什么要有它：MCP 工具**不全平铺**进 `tools`（6.11）。一台 200 把的 server
// 全平铺 = 名字 + 描述 + schema ≈ 120KB 常驻每一次请求，模型还选不准；而且
// 任一台 server 的清单变一个字，整段前缀缓存就作废。所以默认 `deferred`：
// 只给模型一份**很短的名单**，它要哪把就 `tool_search` 一下。
//
// 打分用 Okapi BM25（抄 pi 的选择）：它比"包含关键词就 +1"多考虑两件事 ——
// 词在**多少**工具里出现过（越普遍越不值钱）和工具**长短**（长描述不该因为字多
// 就占便宜）。参数取常见的 k1=1.5 / b=0.75。
//
// ⚠️ 已知限制（写进能力声明）：**中文查询召回不了英文工具名**。`Intl.Segmenter`
// 能把中文切词，但"发个 issue"切出来的词和 `create_issue` 对不上。真实链路是
// **模型自己把查询写成英文关键词**；做不到时它该退回按 server 列举。
// 这条是 C69 标的「最容易漏测、漏了最安静」那一格 —— 所以单测里有一条专门钉它。
// ============================================================

/** 索引里的一条：**只用得到**的字段（不许把 execute 之类塞进来，否则没法复用） */
export type IndexedTool = {
  /** 公开名（`mcp__<别名>__<原始名>`） */
  name: string;
  /** 给模型看的一行描述 */
  description: string;
  /** 来自哪台 server（按 server 列举时用） */
  server: string;
};

export type IndexEntry = IndexedTool & {
  /** 词频（名字里的词按 `NAME_WEIGHT` 加权计次） */
  termFreq: Map<string, number>;
  /** 这条的总词数（BM25 的长度归一化用） */
  length: number;
};

export type ToolIndex = {
  entries: IndexEntry[];
  /** 每个词出现在几条里（算 idf） */
  docFreq: Map<string, number>;
  /** 平均长度 */
  avgLength: number;
};

export type SearchHit = IndexedTool & { score: number };

/** BM25 参数（取常见值：k1 控制词频饱和，b 控制长度归一化强度） */
const K1 = 1.5;
const B = 0.75;

/** 名字里的词比描述里的更值钱（抄 pi 的 NAME_WEIGHT = 3） */
const NAME_WEIGHT = 3;

/** 默认一次最多给几条（抄 pi 的 limit 8 —— 再多模型也读不过来） */
export const DEFAULT_SEARCH_LIMIT = 8;

/** 按 server 列举时默认最多列几条 */
export const DEFAULT_LIST_LIMIT = 50;

export function buildIndex(tools: IndexedTool[]): ToolIndex {
  const docFreq = new Map<string, number>();
  const entries: IndexEntry[] = tools.map((tool) => {
    const termFreq = new Map<string, number>();
    for (const token of tokenize(tool.name)) {
      termFreq.set(token, (termFreq.get(token) ?? 0) + NAME_WEIGHT);
    }
    for (const token of tokenize(tool.description)) {
      termFreq.set(token, (termFreq.get(token) ?? 0) + 1);
    }
    for (const token of termFreq.keys()) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
    const length = [...termFreq.values()].reduce(
      (sum, count) => sum + count,
      0,
    );
    return { ...tool, termFreq, length };
  });

  const totalLength = entries.reduce((sum, entry) => sum + entry.length, 0);
  return {
    entries,
    docFreq,
    avgLength: entries.length > 0 ? totalLength / entries.length : 0,
  };
}

/**
 * 检索。返回得分 > 0 的条目，按分数降序、同分按名字升序（**确定性**：
 * 同样的查询必须给同样的顺序，否则模型每次看到的候选都在变）。
 */
export function searchTools(
  index: ToolIndex,
  query: string,
  limit: number = DEFAULT_SEARCH_LIMIT,
): SearchHit[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0 || index.entries.length === 0) return [];

  const scored = index.entries
    .map((entry) => ({ entry, score: scoreEntry(index, entry, terms) }))
    .filter((item) => item.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return left.entry.name.localeCompare(right.entry.name);
    })
    .slice(0, Math.max(1, limit));

  return scored.map(({ entry, score }) => ({
    name: entry.name,
    description: entry.description,
    server: entry.server,
    score,
  }));
}

/** 按 server 列举（工具少的 server，一次看全比检索准 —— 6.11） */
export function listByServer(
  index: ToolIndex,
  server: string,
  limit: number = DEFAULT_LIST_LIMIT,
): IndexedTool[] {
  return index.entries
    .filter((entry) => entry.server === server)
    .slice(0, Math.max(1, limit))
    .map(({ name, description, server: from }) => ({
      name,
      description,
      server: from,
    }));
}

/** 索引里有哪些 server、各自几把（检索落空时给模型一条退路） */
export function serversOf(index: ToolIndex): Array<{
  server: string;
  count: number;
}> {
  const counts = new Map<string, number>();
  for (const entry of index.entries) {
    counts.set(entry.server, (counts.get(entry.server) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([server, count]) => ({ server, count }))
    .sort((left, right) => left.server.localeCompare(right.server));
}

function scoreEntry(
  index: ToolIndex,
  entry: IndexEntry,
  terms: string[],
): number {
  const total = index.entries.length;
  let score = 0;

  for (const term of terms) {
    const freq = entry.termFreq.get(term) ?? 0;
    if (freq === 0) continue;
    const docFreq = index.docFreq.get(term) ?? 0;
    // idf：越普遍越不值钱（+1 保证永远为正，不会出现"命中反而扣分"）
    const idf = Math.log(1 + (total - docFreq + 0.5) / (docFreq + 0.5));
    const lengthRatio =
      index.avgLength > 0 ? entry.length / index.avgLength : 0;
    score +=
      (idf * (freq * (K1 + 1))) / (freq + K1 * (1 - B + B * lengthRatio));
  }

  return score;
}

/**
 * 切词：小写、按非字母数字切开。
 *
 * 为什么连 `_` 也切：公开名是 `mcp__fs__read_file`，不切的话整串是一个 token，
 * 模型查 "read" 永远命中不了。切开之后 `mcp` / `fs` / `read` / `file` 各自成词。
 * ⚠️ 中文会被切成单字（`\u4e00-\u9fff` 留在字符集里），能跟中文描述对上，
 * 但**对不上英文工具名** —— 这是上面说的已知限制。
 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/)
    .filter((token) => token.length > 0);
}
