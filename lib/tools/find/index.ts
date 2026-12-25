// ============================================================
// find —— 按文件名通配搜索（Phase 3）
// ============================================================

import { basename } from "node:path";
import type { RegisteredTool } from "../types";
import type { EscapePermits } from "../../permission/tool-escape";
import { resolveInsideWorkspace, stringArg } from "../path-utils";
import { escapeRegExp, listFilesForSearch } from "../shared";
import { text } from "../../message";

export function createFindTool(
  workspaceRoot: string,
  permits?: EscapePermits,
): RegisteredTool {
  return {
    name: "find",
    annotations: { readOnlyHint: true },
    description:
      "按文件名模式查找文件（支持 * 通配符），返回相对路径（工作空间内）或绝对路径（工作空间外）。默认在工作空间内；确实需要查外面时，可以用绝对路径作为起点提出（会先向人确认）。",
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
    async execute(args) {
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
      return {
        content: [text(hits.length > 0 ? hits.join("\n") : "(无匹配)")],
        details: { hits },
      };
    },
  };
}
