// ============================================================
// grep —— 按正则搜索文件内容（Phase 3）
// ============================================================

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { RegisteredTool } from "../types";
import type { EscapePermits } from "../../permission/tool-escape";
import { resolveInsideWorkspace, stringArg } from "../path-utils";
import { listFilesForSearch, truncate } from "../shared";
import { text } from "../../message";

export function createGrepTool(
  workspaceRoot: string,
  permits?: EscapePermits,
): RegisteredTool {
  return {
    name: "grep",
    annotations: { readOnlyHint: true },
    description:
      "按正则表达式搜索文件内容，返回 路径:行号:匹配行；递归搜索跳过隐藏项与 node_modules。默认最多返回 50 条，匹配过多时会提示：可以增大 maxResults，或缩小 pattern / path 的范围。默认在工作空间内；确实需要搜工作空间外时，可以用绝对路径作为起点提出（会先向人确认）。",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "JS 正则表达式。",
        },
        path: {
          type: "string",
          description:
            "搜索起点：目录（递归）或单个文件。工作空间内用相对路径，默认 '.'；需要工作空间外时用绝对路径（会走一次人工确认）。",
        },
        maxResults: {
          type: "number",
          description: "最多返回的匹配行数，默认 50。",
        },
      },
      required: ["pattern"],
    },
    async execute(args) {
      const pattern = stringArg(args.pattern, "");
      let regex: RegExp;
      try {
        regex = new RegExp(pattern);
      } catch (error) {
        // 无效正则是「输入问题」不是「系统问题」：转成错误结果回给模型让它改
        throw new Error(
          `grep: 无效正则表达式：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const rootDir = resolveInsideWorkspace(
        workspaceRoot,
        stringArg(args.path, "."),
        permits,
      );
      const maxResults =
        typeof args.maxResults === "number"
          ? Math.max(1, Math.floor(args.maxResults))
          : 50;

      const files = await listFilesForSearch(rootDir, workspaceRoot);
      const matches: string[] = [];
      for (const rel of files) {
        // 多找一条：正好 maxResults 条时不能误报「匹配过多」
        if (matches.length > maxResults) break;
        let content: string;
        try {
          content = await readFile(resolve(workspaceRoot, rel), "utf8");
        } catch {
          continue; // 读不了（二进制/权限）就跳过，不让一个文件打挂整个搜索
        }
        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i++) {
          // 提前返回式守卫：不匹配就下一行，匹配分支才留在这一层
          if (!regex.test(lines[i])) continue;
          matches.push(`${rel}:${i + 1}: ${truncate(lines[i].trim(), 200)}`);
          if (matches.length > maxResults) break;
        }
      }

      const truncated = matches.length > maxResults;
      const displayed = truncated ? matches.slice(0, maxResults) : matches;
      const truncatedNote = truncated
        ? `\n(匹配过多，仅显示前 ${maxResults} 条；可增大 maxResults 或缩小 pattern / path 来取更多)`
        : "";
      return {
        content: [
          text(
            displayed.length > 0
              ? displayed.join("\n") + truncatedNote
              : "(无匹配)",
          ),
        ],
        details: {
          count: displayed.length,
          truncated,
        },
      };
    },
  };
}
