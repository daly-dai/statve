// ============================================================
// lib/tool-output/store —— 文件型输出件仓库（C44）
// ============================================================
// 每个会话一个目录：<会话目录>/tool-output/。
// 每个输出件两份文件：<id>.txt（原文）、<id>.json（来源 / 总长 / 是否源头截断 / 时间）。
// 会话删除 = 整个会话目录删掉，输出件跟着走（不再另加 TTL / 配额）。
//
// 读用流式：输出件可能远大于 read_file 的 8MB 上限，不能整文件读进内存再判断。
// 写保存用「先正文、后元数据」；元数据写失败就删正文并报错 —— 绝不留一个
// 「看起来有 id、实际读不了」的坏输出件。
// ============================================================

import { createReadStream, createWriteStream, type WriteStream } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isValidToolOutputId,
  newToolOutputId,
  type ToolOutputHandle,
  type ToolOutputSource,
  type ToolOutputStore,
  type ToolOutputTrust,
} from "..";

const OUTPUT_DIR_NAME = "tool-output";

export type CreateToolOutputStoreOptions = {
  /** 会话目录（<数据根>/sessions/<工作空间>/<会话>） */
  sessionDir: string;
  /** 生成 id；测试注入固定值用，生产缺省 randomUUID */
  newId?: () => string;
};

type ToolOutputMeta = ToolOutputSource & {
  id: string;
  totalChars: number;
  createdAt: string;
};

const TRUST_VALUES: readonly ToolOutputTrust[] = [
  "web",
  "mcp",
  "local",
  "unknown",
];

export function createToolOutputStore(
  options: CreateToolOutputStoreOptions,
): ToolOutputStore {
  const { sessionDir } = options;
  const dir = join(sessionDir, OUTPUT_DIR_NAME);
  const makeId = options.newId ?? newToolOutputId;

  const textPathOf = (id: string) => join(dir, `${id}.txt`);
  const metaPathOf = (id: string) => join(dir, `${id}.json`);

  return {
    async save(input) {
      await ensureDir(dir);
      const id = makeId();
      const meta = buildMeta({
        id,
        input: { ...input, totalChars: input.text.length },
      });
      await writeText(textPathOf(id), input.text);
      try {
        await writeMeta(metaPathOf(id), meta);
      } catch (error) {
        await safeUnlink(textPathOf(id));
        throw new Error(`保存输出件元数据失败：${messageOf(error)}`);
      }
      return {
        id,
        totalChars: input.text.length,
        sourceTruncated: input.sourceTruncated,
      };
    },

    async read(input) {
      const { id, offset, limit } = input;
      if (!isValidToolOutputId(id)) {
        throw new Error(`输出件 id 不合法：${id}`);
      }
      requirePositiveInteger(offset, "offset");
      requirePositiveInteger(limit, "limit");
      const meta = await readMeta(metaPathOf(id));
      const { text, totalChars, startOffset, endOffset } = await readTextRange(
        textPathOf(id),
        {
          offset,
          limit,
        },
      );
      if (meta.totalChars !== totalChars) {
        throw new Error(
          `输出件 ${id} 的元数据与正文长度不一致（元数据 ${meta.totalChars}，正文 ${totalChars}）；内容可能已损坏`,
        );
      }
      const nextOffset = endOffset < totalChars ? endOffset + 1 : undefined;
      return {
        text,
        totalChars,
        startOffset,
        endOffset,
        ...(nextOffset !== undefined ? { nextOffset } : {}),
        sourceTool: meta.sourceTool,
        trust: meta.trust,
        sourceTruncated: meta.sourceTruncated,
      };
    },

    async openDraft(input) {
      await ensureDir(dir);
      const id = makeId();
      const textPath = textPathOf(id);
      const stream = createWriteStream(textPath, {
        encoding: "utf8",
        flags: "wx",
      });
      let streamError: Error | undefined;
      let totalChars = 0;
      let settled = false;
      stream.on("error", (error) => {
        streamError ??= error;
      });

      const cleanup = async (): Promise<void> => {
        await safeUnlink(textPath);
        await safeUnlink(metaPathOf(id));
      };

      return {
        get totalChars() {
          return totalChars;
        },
        append(text) {
          if (settled || text.length === 0) return;
          totalChars += text.length;
          if (streamError === undefined) stream.write(text);
        },
        async commit() {
          if (settled) throw new Error(`输出件 ${id} 已结束，不能再提交`);
          settled = true;
          await endStream(stream);
          if (streamError !== undefined) {
            await cleanup();
            throw new Error(`保存输出件失败：${messageOf(streamError)}`);
          }
          const handle: ToolOutputHandle = {
            id,
            totalChars,
            sourceTruncated: input.sourceTruncated,
          };
          const meta = buildMeta({
            id,
            input: { ...input, totalChars },
          });
          try {
            await writeMeta(metaPathOf(id), meta);
          } catch (error) {
            await cleanup();
            throw new Error(`保存输出件元数据失败：${messageOf(error)}`);
          }
          return handle;
        },
        async discard() {
          if (settled) return;
          settled = true;
          await endStream(stream);
          await cleanup();
        },
      };
    },
  };
}

function buildMeta(input: {
  id: string;
  input: ToolOutputSource & { totalChars?: number };
}): ToolOutputMeta {
  return {
    id: input.id,
    sourceTool: input.input.sourceTool,
    totalChars: input.input.totalChars ?? 0,
    sourceTruncated: input.input.sourceTruncated,
    trust: input.input.trust,
    createdAt: new Date().toISOString(),
    ...(input.input.toolCallId !== undefined
      ? { toolCallId: input.input.toolCallId }
      : {}),
  };
}

async function writeText(path: string, text: string): Promise<void> {
  try {
    await writeFile(path, text, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    throw new Error(`保存输出件失败：${messageOf(error)}`);
  }
}

async function writeMeta(path: string, meta: ToolOutputMeta): Promise<void> {
  await writeFile(path, JSON.stringify(meta, null, 2), {
    encoding: "utf8",
    flag: "wx",
  });
}

async function readMeta(path: string): Promise<ToolOutputMeta> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new Error(`输出件不存在或已被清理（${messageOf(error)}）`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("输出件元数据不是合法 JSON，内容可能已损坏");
  }
  return parseMeta(parsed);
}

function parseMeta(value: unknown): ToolOutputMeta {
  if (!isRecord(value)) {
    throw new Error("输出件元数据格式不正确");
  }
  const id = requireString(value.id, "id");
  if (!isValidToolOutputId(id)) {
    throw new Error("输出件元数据字段不完整或类型不对");
  }
  const sourceTool = requireString(value.sourceTool, "sourceTool");
  if (sourceTool.length === 0) {
    throw new Error("输出件元数据字段不完整或类型不对");
  }
  const totalChars = requireNonNegativeInteger(value.totalChars, "totalChars");
  const sourceTruncated = requireBoolean(
    value.sourceTruncated,
    "sourceTruncated",
  );
  const trust = requireTrust(value.trust);
  const createdAt = requireString(value.createdAt, "createdAt");
  const toolCallId =
    value.toolCallId === undefined
      ? undefined
      : requireString(value.toolCallId, "toolCallId");
  return {
    id,
    sourceTool,
    totalChars,
    sourceTruncated,
    trust,
    createdAt,
    ...(toolCallId !== undefined ? { toolCallId } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string") {
    throw new Error(`输出件元数据字段 ${name} 类型不对`);
  }
  return value;
}

function requireBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`输出件元数据字段 ${name} 类型不对`);
  }
  return value;
}

function requireNonNegativeInteger(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`输出件元数据字段 ${name} 类型不对`);
  }
  return value;
}

function requireTrust(value: unknown): ToolOutputTrust {
  if (
    typeof value !== "string" ||
    !TRUST_VALUES.includes(value as ToolOutputTrust)
  ) {
    throw new Error("输出件元数据字段 trust 类型不对");
  }
  return value as ToolOutputTrust;
}

function requirePositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} 必须是正整数（1 起始）`);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function ensureDir(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
  } catch (error) {
    throw new Error(`保存输出件失败：${messageOf(error)}`);
  }
}

async function safeUnlink(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // 清理失败不覆盖真正的保存错误；残留文件不会得到可用的 id（元数据缺失）
  }
}

function endStream(stream: WriteStream): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    const done = (): void => {
      if (finished) return;
      finished = true;
      resolve();
    };
    stream.once("error", done);
    stream.end(done);
  });
}

/** 读文件的 [offset, offset+limit) 字符区间；流式，不会整文件进内存 */
async function readTextRange(
  path: string,
  range: { offset: number; limit: number },
): Promise<{
  text: string;
  totalChars: number;
  startOffset: number;
  endOffset: number;
}> {
  const startIndex = range.offset - 1;
  const endExclusive = startIndex + range.limit;
  // 多取前后各 1 个码元，用来判断代理对边界，避免把 emoji 切一半
  const readFrom = Math.max(0, startIndex - 1);
  const readTo = endExclusive + 1;
  let position = 0;
  let window = "";
  const stream = createReadStream(path, {
    encoding: "utf8",
    highWaterMark: 64 * 1024,
  });
  for await (const chunk of stream) {
    const text = typeof chunk === "string" ? chunk : String(chunk);
    const chunkStart = position;
    const chunkEnd = position + text.length;
    if (chunkEnd > readFrom && chunkStart < readTo) {
      const from = Math.max(readFrom, chunkStart) - chunkStart;
      const to = Math.min(readTo, chunkEnd) - chunkStart;
      window += text.slice(from, to);
    }
    position = chunkEnd;
  }
  const totalChars = position;
  if (startIndex >= totalChars) {
    throw new Error(
      `offset ${range.offset} 超过完整内容长度（共 ${totalChars} 字符）`,
    );
  }
  let localStart = startIndex - readFrom;
  let localEnd = Math.min(endExclusive, totalChars) - readFrom;
  if (
    localStart > 0 &&
    isLowSurrogate(window.charCodeAt(localStart)) &&
    isHighSurrogate(window.charCodeAt(localStart - 1))
  ) {
    // offset 落在代理对中间：把整对都包含进来
    localStart -= 1;
  }
  if (
    localEnd > localStart &&
    localEnd < window.length &&
    isHighSurrogate(window.charCodeAt(localEnd - 1)) &&
    isLowSurrogate(window.charCodeAt(localEnd))
  ) {
    localEnd -= 1;
  }
  const text = window.slice(localStart, localEnd);
  return {
    text,
    totalChars,
    startOffset: readFrom + localStart + 1,
    endOffset: readFrom + localEnd,
  };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}
