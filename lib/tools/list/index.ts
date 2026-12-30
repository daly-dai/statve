// ============================================================
// list_files —— 列出工作区文件
// ============================================================

import type { RegisteredTool } from "../types";
import type { EscapePermits } from "../../permission/tool-escape";
import { resolveInsideWorkspace, stringArg } from "../path-utils";
import {
  MAX_LISTED_ENTRIES,
  MAX_TOOL_OUTPUT_CHARS,
  listFiles,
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

export function createListTool(
  workspaceRoot: string,
  permits?: EscapePermits,
): RegisteredTool {
  return {
    name: "list_files",
    annotations: { readOnlyHint: true },
    description:
      "递归列出一个目录里的文件（跳过隐藏项与 node_modules）；最多显示 500 项、正文 50,000 字符，超出会提示截断。默认在工作空间内；确实需要列工作空间外的目录时，可以用绝对路径提出（会先向人确认）。",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "目录路径：工作空间内用相对路径，默认 '.'；需要工作空间外时用绝对路径（会走一次人工确认）。",
        },
      },
    },
    async execute(args, options) {
      const dir = resolveInsideWorkspace(
        workspaceRoot,
        stringArg(args.path, "."),
        permits,
      );
      const entries = await listFiles(dir, workspaceRoot);
      const visible = entries.slice(0, MAX_LISTED_ENTRIES);
      const truncatedByEntries = entries.length > visible.length;
      const body = visible.length > 0 ? visible.join("\n") : "(空目录)";
      const countNote = truncatedByEntries
        ? `\n\n[共 ${entries.length} 项，仅显示前 ${visible.length} 项；用 path 指定子目录继续看]`
        : "";
      const store = options?.toolOutput;
      if (store) {
        const room =
          MAX_MODEL_TOOL_OUTPUT_CHARS -
          OUTPUT_NOTICE_RESERVE -
          countNote.length;
        const truncatedByChars = body.length > room;
        if (truncatedByEntries || truncatedByChars) {
          const fullText = entries.join("\n");
          let handle: ToolOutputHandle | undefined;
          try {
            handle = await store.save({
              text: fullText,
              sourceTool: "list_files",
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
              entries: visible,
              total: entries.length,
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
            entries: visible,
            total: entries.length,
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
          entries: visible,
          total: entries.length,
          truncated: truncatedByEntries || truncatedByChars,
        },
      };
    },
  };
}
