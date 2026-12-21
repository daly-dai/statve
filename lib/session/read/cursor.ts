// ============================================================
// 历史分页游标（不透明字符串）
// ============================================================
// 客户端只负责原样带回；里面存的是「下一页从哪个字节、哪条消息往前读」。
// 为什么不是页码：run 进行中会不断往文件末尾追加，页码会整体错位；
// 字节位置 + 条目 id 在追加时保持不变（文件被重写 / 压缩后两者对不上 ⇒ 游标作废）。
// ============================================================

export type CompactionBoundary = {
  /** 最新压缩留下的保留区起点（buildContext 也认它） */
  firstKeptEntryId: string;
  /** compaction 条目所在字节偏移：页底要补摘要卡时回去取 */
  compactionOffset: number;
  compactionId: string;
};

export type HistoryCursorState = {
  v: 1;
  /** 上一页最早一条消息的字节起点：下一页只读它之前的内容 */
  offset: number;
  /** 该位置的条目 id，用来发现文件被重写 */
  id: string;
  /** 扫描已经越过最新压缩点时带上，后续页不必重新发现它 */
  boundary?: CompactionBoundary;
};

/** 游标失效（文件被压缩 / 重写 / 截断）。调用方据此回到尾页，不当成错误提示。 */
export class StaleCursorError extends Error {
  constructor(message = "历史游标已失效") {
    super(message);
    this.name = "StaleCursorError";
  }
}

export function encodeHistoryCursor(state: HistoryCursorState): string {
  return Buffer.from(JSON.stringify(state), "utf8").toString("base64url");
}

export function decodeHistoryCursor(raw: string): HistoryCursorState | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as unknown;
    return isCursorState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isCursorState(value: unknown): value is HistoryCursorState {
  if (!value || typeof value !== "object") return false;
  const state = value as Record<string, unknown>;
  return (
    state.v === 1 &&
    isNonNegativeInt(state.offset) &&
    isNonEmptyString(state.id) &&
    (state.boundary === undefined || isBoundary(state.boundary))
  );
}

function isBoundary(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    isNonEmptyString(candidate.firstKeptEntryId) &&
    isNonNegativeInt(candidate.compactionOffset) &&
    isNonEmptyString(candidate.compactionId)
  );
}

function isNonNegativeInt(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): boolean {
  return typeof value === "string" && value.length > 0;
}
