// ============================================================
// lib/mcp/event-log —— 宿主级 MCP 事件流水（C95 ⑨ 的「存」这一层）
// ============================================================
// 为什么是**全局文件**、不是会话目录：MCP 配置本来就是全局的（`<数据根>/mcp.json`），
// 而事件也经常**不属于任何一次 run** —— 页面加载预热、退避重试、`/reload` 重建宿主。
// 塞进 run 的轨迹文件等于把不属于任何一轮的事按轮次记账。
//
// 为什么"只保证末行完整"：进程被杀时最后一行可能是半截 JSON。读的时候**跳过坏行**
// （`JSON.parse` 失败即丢），而不是让整个文件读不出来 —— 一份读到一半的日志也有用。
//
// 滚动：追加时数一下行数，超上限就重写最后 N 行（原子写：临时文件 + rename）。
// 为什么不按大小滚：事件条数才是有意义的单位（"最近 200 条"就是给人看的判据）。
// ============================================================

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** 留最近多少条（界面上的「最近 200 条」就是这个数） */
export const MCP_EVENT_MAX_LINES = 200;

/** 落盘后的事件（比 `McpEvent` 多一个时间戳 —— 界面要按时间排） */
export type StoredMcpEvent = {
  ts: number;
  kind: string;
  server: string;
  detail?: string;
};

export type AppendMcpEventInput = {
  /** 完整文件路径（数据根由调用方给：这一层不 import `lib/config`，保持可被裸 node 脚本引用） */
  filePath: string;
  event: { kind: string; server: string; detail?: string };
  /** 注入时钟（测试用；默认 `Date.now`） */
  now?: () => number;
};

/** 写一行。失败**不抛** —— 事件流水坏掉不该把一次连接也带崩（调用方会打日志） */
export function appendMcpEvent(input: AppendMcpEventInput): void {
  const { filePath, event } = input;
  const now = input.now ?? Date.now;
  mkdirSync(dirname(filePath), { recursive: true });

  const entry: StoredMcpEvent = {
    ts: now(),
    kind: event.kind,
    server: event.server,
    ...(event.detail ? { detail: event.detail } : {}),
  };
  appendFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
  rollIfNeeded(filePath);
}

/** 读最近 `limit` 条（默认上限）。坏行跳过；文件不存在 ⇒ 空数组 */
export function readMcpEvents(input: {
  filePath: string;
  limit?: number;
}): StoredMcpEvent[] {
  const text = readOrNull(input.filePath);
  if (text === null) return [];
  const events = text
    .split(/\r?\n/)
    .map(parseLine)
    .filter((event): event is StoredMcpEvent => event !== undefined);
  const limit = input.limit ?? MCP_EVENT_MAX_LINES;
  return events.slice(-limit);
}

function parseLine(line: string): StoredMcpEvent | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as Partial<StoredMcpEvent>;
    if (typeof parsed.kind !== "string" || typeof parsed.server !== "string") {
      return undefined;
    }
    return {
      ts: typeof parsed.ts === "number" ? parsed.ts : 0,
      kind: parsed.kind,
      server: parsed.server,
      ...(typeof parsed.detail === "string" ? { detail: parsed.detail } : {}),
    };
  } catch {
    return undefined;
  }
}

function readOrNull(filePath: string): string | null {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * 超过上限就把最后 N 行写成新文件（原子：同目录临时文件 → rename）。
 * ⚠️ 空行不算条数：只按"能解析的行"数，否则半截末行会把上限提前吃掉。
 */
function rollIfNeeded(filePath: string): void {
  const text = readOrNull(filePath);
  if (text === null) return;
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length <= MCP_EVENT_MAX_LINES) return;

  const kept = lines.slice(-MCP_EVENT_MAX_LINES).join("\n");
  const temporary = join(dirname(filePath), `.${Date.now()}.mcp-events.tmp`);
  writeFileSync(temporary, `${kept}\n`, "utf8");
  renameSync(temporary, filePath);
}

/** 供测试断言文件是否真的在（避免用例自己拼路径猜） */
export function mcpEventsFileExists(filePath: string): boolean {
  return existsSync(filePath);
}
