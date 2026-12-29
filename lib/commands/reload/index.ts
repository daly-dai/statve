// ============================================================
// lib/commands/reload —— `/reload`：重读"进程里只读一次"的静态配置（C79）
// ============================================================
// 为什么是**顶层** `/reload` 而不是 `/mcp reload`（用户 2026-12-02 定）：
// 它管的不止 MCP —— 将来还有扩展、以及"还没想好"的那些静态配置。
// 所以它只负责"触发一次重载"，具体有哪些子系统由 `lib/reload` 的登记表决定。
//
// 与 `/clear` `/compact` 同一条通路：不走模型（命令自己执行，不发给模型）。
// ============================================================

import type { SlashCommand } from "../types";
import { runReload, type ReloadReport } from "../../reload";

/** 可注入的执行者（测试用它，避免真去读用户配置 / 起真进程） */
export type ReloadRunner = (input: { force: boolean }) => Promise<ReloadReport>;

export function createReloadCommand(options?: {
  run?: ReloadRunner;
}): SlashCommand {
  const run = options?.run ?? ((input) => runReload(input));

  return {
    name: "reload",
    description: "重读静态配置（MCP 等）—— 改完配置文件不用重启进程",
    source: "builtin",
    // C81：谁都不用 —— 只调 runReload，没 key / 没会话也能重读配置
    requires: { session: false },
    // ⚠️ 这个字段的实际含义是「**选中后要不要补一个空格**」，判据只有一条：
    // **这个条目必须有参数吗？** 技能必须有（`/名字 你的要求`）⇒ true；
    // 命令的参数都是可选的（`/reload` 的 `force` 只在"有对话在跑"时才有用）⇒ false，
    // 选中即执行。原来是 true —— 于是面板里打全 `/reload` 回车只补个空格（= 什么都没做），
    // 用户 2026-12-03 报的"回车没反应"就是这一格（C85）。
    supportsInlineArgs: false,
    inputHint: "force（有对话在跑时强制执行）",
    async handler(invocation) {
      const argument = invocation.rawInput.trim().toLowerCase();
      if (argument !== "" && argument !== "force") {
        return {
          kind: "error",
          text: `用法：\`/reload\` 或 \`/reload force\`（不接受 \`${argument}\`）`,
        };
      }

      const report = await run({ force: argument === "force" });
      const lines = [...report.lines];
      if (report.notes.length > 0) lines.push("", ...report.notes);
      const text = lines.join("\n");
      return report.ok ? { kind: "success", text } : { kind: "error", text };
    },
  };
}
