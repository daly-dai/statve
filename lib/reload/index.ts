// ============================================================
// lib/reload —— 「把进程里读一次就缓存住的东西重读一遍」（C79）
// ============================================================
// 为什么需要：MCP 宿主这类东西是**进程级只读一次**的 —— 改完 `mcp.json`，
// 不重启进程就没反应；而用户装的是成品，不会去改环境变量、也不会重启。
// `/reload` 就是补上这条断掉的路。
//
// ⭐ **谁能进这张登记表**（唯一判据）：
//   · 从磁盘读来、且**读一次就缓存住** → 进（今天只有 MCP 宿主）
//   · 每请求都重读的（技能 / 斜杠命令 / 工作区记忆）→ **不进**，但要在输出里
//     如实说"本来就热、无需重载"
//   · **运行时状态**（在跑的 run / 待审批的框 / 审批模式）→ 绝对不碰
//   · **环境变量** → 不碰（进程起来之后基本固定，改它必须重启）
//
// ⚠️ 形态是**登记表**：将来加一个子系统 = 往数组里加一个 target，
// 命令本身一行都不改（用户 2026-12-02 定的形态）。
// ============================================================

import { getMcpHost, resetMcpHost } from "../mcp/runtime";
import { runControllers } from "../runControl";
import { disposeAllExtensionHosts } from "../extensions";

/** 一个可重载的子系统 */
export type ReloadTarget = {
  /** 显示名（"MCP"） */
  name: string;
  /** 一句话说清它是什么（出错时用户要知道重载的是什么） */
  describe: string;
  /** 执行重载，返回**一行结果**；抛错 = 这一项失败（其余照跑） */
  reset(): Promise<string>;
};

export type ReloadReport = {
  /** 整体成败：任何一项失败就是 false */
  ok: boolean;
  /** 每个 target 一行（成功/失败都写进来） */
  lines: string[];
  /** 明确"不需要重载"的说明 —— 如实报告，不许把"无需动作"写成"已重载" */
  notes: string[];
};

/**
 * 本来就每次请求重读的东西。写死在这儿是刻意的：它们**不是**重载目标，
 * 但用户有权知道"为什么这里没看到它们"。
 */
const RELOAD_NOTES = [
  "技能 / 内置斜杠命令 / 工作区记忆：本来就每次请求重新读，无需重载",
  "运行时状态（在跑的对话、待审批的弹窗）：按设计不碰",
];

/**
 * 默认登记表。今天只有 MCP 一项 —— 它是**唯一**"读一次就缓存住"的东西。
 * 将来的 pi 扩展如果也缓存配置，就往这里加一项。
 */
export function defaultReloadTargets(): ReloadTarget[] {
  return [
    {
      name: "MCP",
      describe: "MCP 配置与常驻连接",
      async reset() {
        // 先丢旧的（关连接 + 收子进程），再按现在的磁盘内容建新的
        await resetMcpHost();
        const host = getMcpHost();
        const request = host.toolsForRequest([]);

        const total = request.servers.length;
        const disabled = request.servers.filter(
          (server) => !server.enabled,
        ).length;
        const problems = request.problems.length;

        const parts = [`${total} 台`];
        if (disabled > 0) parts.push(`其中已关闭 ${disabled} 台`);
        parts.push(`配置问题 ${problems} 条`);
        // 连接是懒建的：刚重载完还看不到工具，别谎报 0 把工具（那是"还没连"）
        parts.push("连接会在下一次用到时建立");
        return parts.join("，");
      },
    },
    {
      name: "扩展",
      describe: "用户级扩展（会话宿主）",
      async reset() {
        const count = disposeAllExtensionHosts();
        return `已释放 ${count} 个会话上的扩展宿主；下一次用到重新加载`;
      },
    },
  ];
}

/** 上一次重载还没跑完时用它挡住并发 —— dispose 两遍会留下孤儿进程 */
let inFlight = false;

/**
 * 执行一次重载。
 *
 * ⚠️ **有对话在跑就拒绝**（2026-12-02 拍 A2，依据：每人一份 ⇒ N=1 代价可接受）。
 * 拒绝的理由不是"怕崩"，是 `dispose()` 会把**在途那一轮**手里的工具打成失效
 * —— 用户会看到几步莫名其妙的失败。`force` 是明示承担那个代价的逃生门。
 */
export async function runReload(options?: {
  targets?: readonly ReloadTarget[];
  force?: boolean;
}): Promise<ReloadReport> {
  const targets = options?.targets ?? defaultReloadTargets();
  const force = options?.force === true;
  const running = runControllers.size;

  if (!force && running > 0) {
    return {
      ok: false,
      lines: [
        `有 ${running} 个对话正在跑，先等它们结束 —— 现在重载会让那几轮里的 MCP 工具失效。`,
        "确定要现在重载就敲 `/reload force`。",
      ],
      notes: [],
    };
  }

  if (inFlight) {
    return {
      ok: false,
      lines: ["上一次重载还没跑完，等它一下再敲。"],
      notes: [],
    };
  }

  inFlight = true;
  try {
    const lines: string[] = [];
    let ok = true;
    if (force && running > 0) {
      lines.push(
        `⚠️ 强制重载：正在跑的 ${running} 个对话里，它们的 MCP 工具会失效一次。`,
      );
    }
    for (const target of targets) {
      try {
        lines.push(`✅ ${target.name}：${await target.reset()}`);
      } catch (error) {
        // 一项失败不连累其余 —— 与配置层"坏一台不连累别的"同一条纪律
        ok = false;
        lines.push(`❌ ${target.name}：${describeError(error)}`);
      }
    }
    return { ok, lines, notes: [...RELOAD_NOTES] };
  } finally {
    inFlight = false;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
