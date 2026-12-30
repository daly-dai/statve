// ============================================================
// find —— 按文件名通配搜索（Phase 3）
// ============================================================

import { basename } from "node:path";
import type { RegisteredTool } from "../types";
import type { EscapePermits } from "../../permission/tool-escape";
import { resolveInsideWorkspace, stringArg } from "../path-utils";
import {
  MAX_LISTED_ENTRIES,
  MAX_TOOL_OUTPUT_CHARS,
  escapeRegExp,
  listFilesForSearch,
  truncate,
} from "../shared";
import { text } from "../../message";
import {
  MAX_MODEL_TOOL_OUTPUT_CHARS,
  OUTPUT_NOTICE_RESERVE,
  buildOutputNotice,
  fitPreviewWithNotice,
  type ToolOutputHandle,
} from "../../tool-output";

export function createFindTool(
  workspaceRoot: string,
  permits?: EscapePermits,
): RegisteredTool {
  return {
    name: "find",
    annotations: { readOnlyHint: true },
    description:
      "按文件名模式查找文件（支持 * 通配符），返回相对路径（工作空间内）或绝对路径（工作空间外）；递归搜索跳过隐藏项与 node_modules，最多显示 500 项、正文 50,000 字符。默认在工作空间内；确实需要查外面时，可以用绝对路径作为起点提出（会先向人确认）。",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "文件名模式，如 *.md 或 agent-*。",
        },
        path: {
          type: "string",
          description:
            "搜索起点：目录（递归）或单个文件。工作空间内用相对路径，默认 '.'；需要工作空间外时用绝对路径（会走一次人工确认）。",
        },
      },
      required: ["pattern"],
    },
    async execute(args, options) {
      const pattern = stringArg(args.pattern, "");
      const rootDir = resolveInsideWorkspace(
        workspaceRoot,
        stringArg(args.path, "."),
        permits,
      );
      // 把用户友好的 * 通配转成正则；只匹配文件名（basename），不匹配目录
      // （listFiles 返回的目录带 "/" 后缀，先过滤掉——测试倒逼出的修正）
      const regex = new RegExp(
        `^${pattern.split("*").map(escapeRegExp).join(".*")}$`,
      );
      const files = await listFilesForSearch(rootDir, workspaceRoot);
      const hits = files.filter(
        (rel) => !rel.endsWith("/") && regex.test(basename(rel)),
      );
      const visible = hits.slice(0, MAX_LISTED_ENTRIES);
      const truncatedByEntries = hits.length > visible.length;
      const body = visible.length > 0 ? visible.join("\n") : "(无匹配)";
      const countNote = truncatedByEntries
        ? `\n\n[共 ${hits.length} 个匹配，仅显示前 ${visible.length} 个；用 path 缩小范围]`
        : "";
      const store = options?.toolOutput;
      if (store) {
        const room =
          MAX_MODEL_TOOL_OUTPUT_CHARS -
          OUTPUT_NOTICE_RESERVE -
          countNote.length;
        const truncatedByChars = body.length > room;
        if (truncatedByEntries || truncatedByChars) {
          const fullText = hits.join("\n");
          let handle: ToolOutputHandle | undefined;
          try {
            handle = await store.save({
              text: fullText,
              sourceTool: "find",
              trust: "local",
              sourceTruncated: false,
            });
          } catch {
            handle = undefined;
          }
          const final = fitPreviewWithNotice({
            previewBody: body,
            suffix: countNote,
            side: "head",
            buildNotice: (shownChars) =>
              buildOutputNotice({
                ...(handle ? { id: handle.id } : {}),
                totalChars: fullText.length,
                shownChars,
                shownLabel: "开头",
                sourceTruncated: false,
                saveFailed: handle === undefined,
              }),
          });
          return {
            content: [text(final)],
            details: {
              hits: visible,
              total: hits.length,
              truncated: true,
              ...(handle
                ? {
                    toolOutput: {
                      id: handle.id,
                      totalChars: handle.totalChars,
                      sourceTruncated: handle.sourceTruncated,
                    },
                  }
                : {}),
            },
          };
        }
        return {
          content: [text(body)],
          details: {
            hits: visible,
            total: hits.length,
            truncated: false,
          },
        };
      }
      let legacyBody = body;
      const capped = truncate(body, MAX_TOOL_OUTPUT_CHARS);
      const truncatedByChars = capped !== legacyBody;
      legacyBody = capped;
      if (truncatedByEntries) {
        legacyBody += countNote;
      }
      return {
        content: [text(legacyBody)],
        details: {
          hits: visible,
          total: hits.length,
          truncated: truncatedByEntries || truncatedByChars,
        },
      };
    },
  };
}
