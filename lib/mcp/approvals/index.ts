// ============================================================
// lib/mcp/approvals —— "这台 server 人批准过"的记档（6.3 第一层 / 9.6）
// ============================================================
// 规范把"装一个 server 要先得到同意"写成 **MUST**（2.5(d)）：新 server 第一次
// 启用时要有同意动作，且不截断地显示命令、标注危险、显式批准、可取消。
// 那个弹窗属于第 6 步（`/mcp` + 同意框）；**这里只负责"批准过没有"这件事的落地**。
//
// 为什么单独一份文件（2026-12-01 拍）：
//   - `mcp.json` 是**人手动改**的（加一台 server 就是加一段 JSON）；
//   - 批准记档是**程序写的**。混在一起会出现两拨人往同一个文件里写。
//
// ⚠️ **批准绑"命令指纹"**（`command + args + env + cwd` 的 sha256）：
// 不绑的话，批准过一次之后把 `command` 改成别的，就绕过了同意框 —— 那个框白做。
// 所以配置一变（哪怕只改一个参数），指纹对不上 ⇒ **视为未批准、重新问**。
//
// ⚠️ 写记档时顺手丢掉"配置里已经没有的别名"：删掉再加 = 重新批准（更安全），
// 也避免记档越攒越大。
// ============================================================

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { McpServerConfig } from "../config";

/** 记档里的一台：指纹 + 批准时刻（时间戳只给人看，不参与判断） */
export type ApprovalRecord = {
  fingerprint: string;
  approvedAt: string;
};

export type Approvals = Record<string, ApprovalRecord>;

/**
 * 一台 server 的"命令指纹"。
 *
 * 用**排好序的 JSON**（`JSON.stringify` 的键序跟着对象字面量走 —— 我们自己构造，
 * 所以稳定）。`env` 的值也进指纹：把 token 换掉同样该重新批准。
 */
export function serverFingerprint(server: McpServerConfig): string {
  const material = JSON.stringify({
    command: server.command,
    args: server.args,
    env: Object.entries(server.env).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
    cwd: server.cwd ?? "",
  });
  return createHash("sha256").update(material).digest("hex");
}

/** 这台 server 批准过吗（指纹对得上才算） */
export function isApproved(
  approvals: Approvals,
  server: McpServerConfig,
): boolean {
  return approvals[server.name]?.fingerprint === serverFingerprint(server);
}

/**
 * 读记档。文件不存在 / JSON 坏 ⇒ 当成"什么都没批准"。
 *
 * 为什么坏文件不报错：这一份是**程序自己写的**，坏了只能是被人手改错或者写坏。
 * 两种情况下"当成没批准、重新问一遍"都是安全的方向（宁可多问，不可少问）。
 */
export function loadApprovals(filePath: string): Approvals {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return {};
    return sanitize(parsed as Record<string, unknown>);
  } catch {
    return {};
  }
}

/**
 * 记一条批准（会顺手清掉配置里已经没有的别名）。
 *
 * @param input.configured 当前配置里的全部 server —— 用来剪枝
 */
export function saveApproval(input: {
  filePath: string;
  approvals: Approvals;
  server: McpServerConfig;
  configured: readonly McpServerConfig[];
}): Approvals {
  const { filePath, approvals, server, configured } = input;
  const kept: Approvals = {};
  for (const candidate of configured) {
    const record = approvals[candidate.name];
    if (record) kept[candidate.name] = record;
  }
  kept[server.name] = {
    fingerprint: serverFingerprint(server),
    approvedAt: new Date().toISOString(),
  };
  writeApprovals(filePath, kept);
  return kept;
}

/** 只写文件（测试和将来的"撤销批准"用） */
export function writeApprovals(filePath: string, approvals: Approvals): void {
  // 数据目录可能还不存在（第一次用）：顺手建出来
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(approvals, null, 2)}\n`, "utf8");
}

/** 把任意 JSON 洗成"只有形状对的条目" */
function sanitize(raw: Record<string, unknown>): Approvals {
  const approvals: Approvals = {};
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== "object" || value === null) continue;
    const candidate = value as { fingerprint?: unknown; approvedAt?: unknown };
    if (typeof candidate.fingerprint !== "string") continue;
    approvals[name] = {
      fingerprint: candidate.fingerprint,
      approvedAt:
        typeof candidate.approvedAt === "string" ? candidate.approvedAt : "",
    };
  }
  return approvals;
}
