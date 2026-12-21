// ============================================================
// 从文件尾部向前读（按块读，不先把整份 JSONL 读进内存）
// ============================================================
// 只做字节层的事：给出行 / 单条条目。怎么挑出「一页可见消息」是 page.ts 的事。
// ============================================================

import { open, type FileHandle } from "node:fs/promises";
import type { SessionEntry } from "../../types";

const READ_CHUNK_BYTES = 64 * 1024;
const CURSOR_LINE_CHUNK_BYTES = 4 * 1024;
const NEWLINE = 0x0a;

export type RawLine = {
  /** 去掉首尾空白后的 JSON 文本 */
  text: string;
  /** 该行在文件里的起始字节偏移 */
  offset: number;
  /** 该行原始字节数（不含换行）：字节上限用 */
  bytes: number;
};

export type RawEntry = RawLine & { entry: SessionEntry };

async function readExact(
  handle: FileHandle,
  offset: number,
  length: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const result = await handle.read(
      buffer,
      filled,
      length - filled,
      offset + filled,
    );
    if (result.bytesRead === 0) break;
    filled += result.bytesRead;
  }
  return buffer.subarray(0, filled);
}

/**
 * 从 `fromOffset` 之前按块倒着吐行（不含 fromOffset 所在行）。
 * fromOffset 必须是行首（cursor.offset）或文件尾。
 */
export async function* linesBackward(
  logPath: string,
  fromOffset: number,
): AsyncGenerator<RawLine> {
  const handle = await open(logPath, "r");
  try {
    const file = await handle.stat();
    let position = Math.min(Math.max(0, fromOffset), file.size);
    let leftover: Buffer = Buffer.alloc(0);

    while (position > 0) {
      const readStart = Math.max(0, position - READ_CHUNK_BYTES);
      const chunk = await readExact(handle, readStart, position - readStart);
      position = readStart;
      const buffer =
        leftover.length > 0 ? Buffer.concat([chunk, leftover]) : chunk;

      const split = splitChunkBackward(buffer, readStart);
      for (const line of split.lines) yield line;
      leftover = split.leftover;
    }

    if (leftover.length > 0) {
      const line = toRawLine(leftover, { start: 0, end: leftover.length }, 0);
      if (line) yield line;
    }
  } finally {
    await handle.close();
  }
}

/** 从一个块里按换行从右往左切出完整行；开头不完整的一段留到下一块 */
function splitChunkBackward(
  buffer: Buffer,
  bufferStart: number,
): { lines: RawLine[]; leftover: Buffer } {
  const lines: RawLine[] = [];
  let segmentEnd = buffer.length;
  for (let i = buffer.length - 1; i >= 0; i -= 1) {
    if (buffer[i] !== NEWLINE) continue;
    if (segmentEnd > i + 1) {
      const line = toRawLine(
        buffer,
        { start: i + 1, end: segmentEnd },
        bufferStart,
      );
      if (line) lines.push(line);
    }
    segmentEnd = i;
  }
  return { lines, leftover: Buffer.from(buffer.subarray(0, segmentEnd)) };
}

function toRawLine(
  buffer: Buffer,
  range: { start: number; end: number },
  bufferStart: number,
): RawLine | null {
  const raw = buffer.subarray(range.start, range.end);
  const text = raw.toString("utf8").trim();
  if (!text) return null;
  return { text, offset: bufferStart + range.start, bytes: raw.length };
}

/**
 * 读指定字节偏移处的一行并解析。
 * 游标校验 / 取压缩摘要都用它；文件被改写后返回 null（调用方当作游标失效）。
 */
export async function readEntryAt(
  logPath: string,
  offset: number,
): Promise<RawEntry | null> {
  const handle = await open(logPath, "r");
  try {
    const file = await handle.stat();
    if (offset < 0 || offset >= file.size) return null;

    const parts: Buffer[] = [];
    let position = offset;
    while (position < file.size) {
      const length = Math.min(CURSOR_LINE_CHUNK_BYTES, file.size - position);
      const chunk = await readExact(handle, position, length);
      if (chunk.length === 0) break;
      const newlineAt = chunk.indexOf(NEWLINE);
      if (newlineAt >= 0) {
        parts.push(chunk.subarray(0, newlineAt));
        break;
      }
      parts.push(chunk);
      position += chunk.length;
    }

    const raw = Buffer.concat(parts);
    const text = raw.toString("utf8").trim();
    if (!text) return null;
    return {
      entry: JSON.parse(text) as SessionEntry,
      text,
      offset,
      bytes: raw.length,
    };
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}
