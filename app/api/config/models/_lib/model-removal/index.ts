// ============================================================
// 删除模型 / 供应商前的「谁在用」检查（C158）
// ============================================================
// 只读会话：从每个会话的日志尾巴取「它自己记的模型」——
//   - 有记录模型且在跑 → 阻止删除（等它结束）；
//   - 有记录模型但没在跑 → 列进历史会话，等用户二次确认；
//   - 没记录模型的会话：只在「正在跑」时用当前默认模型兜底判断（跑过的会话都会钉住模型）。
// 绝不改写任何会话文件。运行中状态来自 runHub（同一份内存真相）。
// ============================================================

import { join } from "node:path";
import { config } from "@/lib/config";
import { readLatestSessionModel, SessionManager } from "@/lib/session";
import { readModelsConfig } from "@/lib/models/config";
import type { ModelsConfigFile } from "@/lib/models/types";
import { runHub } from "@/app/api/chat/_lib/run-hub";

export type SessionUsage = { id: string; title?: string };

export type ModelRemovalTarget = {
  provider: string;
  /** 给出 = 只匹配这些模型 id（单删 / 编辑弹框多删）；省略 = 整家供应商 */
  modelIds?: readonly string[];
};

export type ModelRemovalBlockedCode =
  "model_in_use_running" | "model_in_use_history";

export class ModelRemovalBlockedError extends Error {
  readonly code: ModelRemovalBlockedCode;
  readonly sessions: SessionUsage[];

  constructor(code: ModelRemovalBlockedCode, sessions: SessionUsage[]) {
    super(blockedMessage(code));
    this.name = "ModelRemovalBlockedError";
    this.code = code;
    this.sessions = sessions;
  }
}

function targets(
  usage: { provider: string; model: string },
  target: ModelRemovalTarget,
): boolean {
  if (usage.provider !== target.provider) return false;
  if (target.modelIds === undefined) return true;
  return target.modelIds.includes(usage.model);
}

/**
 * 谁在用这个模型：running（阻止）/ idle（二次确认）。
 * activeSessionIds 只给测试注入；默认就是 runHub 里当前活跃的会话集合。
 */
export async function findModelUsages(
  input: ModelRemovalTarget & {
    home?: string;
    activeSessionIds?: ReadonlySet<string>;
  },
): Promise<{ running: SessionUsage[]; idle: SessionUsage[] }> {
  const home = input.home ?? config.paths.home;
  const sessionsRoot =
    home === config.paths.home ? config.paths.sessions : join(home, "sessions");
  const manager = new SessionManager(sessionsRoot);
  const active =
    input.activeSessionIds ??
    new Set(runHub.listActive().map((run) => run.sessionId));
  const configData = readModelsConfig(home);
  const running: SessionUsage[] = [];
  const idle: SessionUsage[] = [];

  for (const summary of await manager.list()) {
    const location = await manager.locate(summary.id);
    if (!location) continue;
    const recorded = await readLatestSessionModel(location.logPath);
    const entry: SessionUsage = {
      id: summary.id,
      ...(summary.title ? { title: summary.title } : {}),
    };
    if (active.has(summary.id)) {
      const effective = recorded ?? effectiveDefault(configData);
      if (effective && targets(effective, input)) running.push(entry);
      continue;
    }
    if (recorded && targets(recorded, input)) idle.push(entry);
  }
  return { running, idle };
}

/** 没有记录模型的会话靠默认模型兜底判断；没配置文件就没有默认模型。 */
function effectiveDefault(
  data: ModelsConfigFile | null,
): { provider: string; model: string } | undefined {
  return data?.defaultModel ?? undefined;
}

/** running 永远拒；idle 要用户确认过（confirmed: true）才放行。 */
export async function assertModelRemovalAllowed(
  input: ModelRemovalTarget & {
    confirmed?: boolean;
    home?: string;
    activeSessionIds?: ReadonlySet<string>;
  },
): Promise<void> {
  const usage = await findModelUsages(input);
  if (usage.running.length > 0) {
    throw new ModelRemovalBlockedError("model_in_use_running", usage.running);
  }
  if (usage.idle.length > 0 && input.confirmed !== true) {
    throw new ModelRemovalBlockedError("model_in_use_history", usage.idle);
  }
}

function blockedMessage(code: ModelRemovalBlockedCode): string {
  return code === "model_in_use_running"
    ? "有会话正在运行并使用它，请等这些会话结束后再试。"
    : "有历史会话使用过它，删除后打开这些会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）。";
}
