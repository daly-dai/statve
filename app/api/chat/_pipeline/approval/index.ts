// ============================================================
// _pipeline/approval/index.ts —— 工具审批决策纯函数（E2 步骤 2 / C55 补记 14）
// ============================================================
// 从 route.ts handleToolApproval 提炼：把"决策"和"副作用"分开。
//   - decideToolCall(call, ctx) → ToolDecision：纯决策（同输入必同输出）
//   - 副作用（推确认帧、写轨迹事件）留在 route 壳 / approve 接口
//
// 2026-11-17（C55）曾砍掉全部"审批记忆"；2026-12-25（C146）用户改拍恢复
// **会话级**「本次会话允许」：`allowedTools` 存在会话 settings 里，每张普通确认卡
// 的 A 只把那把工具的**名字**写进去。它仍然住在这个纯决策函数之外：
// 名单由调用方每次现读传进来，本函数只判断「名字在不在名单里」。
// `never` 仍优先 block；danger 越界和 secret 仍由更前面的分支处理。
//
// ⭐ 2026-12-01（C1）：当时加了「MCP 工具一律弹框」这一条 —— 不是偏好，是实证。
//   当时 `TOOLS_NEEDING_CONFIRM` 是**写死的名字白名单**，而 MCP 工具的名字来自
//   外部 server（`mcp__<别名>__<原始名>`）—— **表里永远不会有它** ⇒ 它必然落到
//   兜底 `allow` ⇒ 远端工具一次都不问，直接执行。
//   ⚠️ 那是**补丁**（方案 A）。**2026-12-03 已由 E5 取代**：见文件头那段
//   「删掉名字白名单」—— 判断依据改成工具自己的声明，`isMcpToolName` 在审批层
//   已零引用（grep 可查）。
//   ⇒ 留下的判据：**动态来源的工具，不能靠静态名单把关。**
// ============================================================

// ⭐ 2026-12-03（C1 第 7 步 · E5 落地，用户拍 B 方案）：**删掉名字白名单**。
//   以前 `TOOLS_NEEDING_CONFIRM` 写死五个名字、外加一个 `isMcpToolName()`
//   前缀补丁 —— 那条补丁存在的唯一原因是"静态名单对**动态来源**的工具必然失效"
//   （MCP 工具名是运行期从 `tools/list` 来的）。现在改成**每个工具自己声明**
//   （`RegisteredTool.annotations`，语义抄 pi 的 tool annotations），审批层只读声明。
//
// ⭐ 2026-12-07（C83 后半）：**判据再收窄一次** —— 从「缺注解就问」改成
//   「**只有明确声明破坏性才问**」（详案 4.3）。当前的三条：
//     · `destructiveHint: true` ⇒ 问
//     · 其余（只读 / 没声明 / 只声明"不破坏"）⇒ 放行
//   ⇒ 判据从"名字对不对得上表"变成"这个工具自己说了什么"，再变成"它有没有说自己危险"。

import { classifyEscape } from "@/lib/permission/tool-escape";
import type { ApprovalMode } from "@/lib/approval-mode";
import type { ApprovalOutcome } from "@/lib/permission/approval-outcome";
import type { ToolAnnotations } from "@/lib/tools/types";
import type { ToolCallContent } from "@/lib/types";
import type { ToolDecision } from "@/lib/agent";

/** 用户在弹框里的选择：允许这一次 / 本次会话允许 / 拒绝 / 超时（超时按拒绝算） */
export type { ApprovalOutcome };

/**
 * decideToolCall 的返回类型：ToolDecision 三选一（allow/block/rewrite）+ request。
 * request = "需要人工确认"——副作用（推帧/日志）由调用方执行，
 * 因为 request 不是引擎能理解的结果，引擎只见最终三选一。
 */
export type ApprovalDecision =
  | ToolDecision
  // request：调用方（route 壳）自己知道要做什么副作用。
  // `danger` 是**升级提示**：越界这种调用不该长得和"普通写文件"一样
  | { action: "request"; danger?: EscapeDanger };

/** 什么让这次调用比普通写操作更危险（前端据此换样式、列绝对路径、改按钮文案） */
export type EscapeDanger = { kind: "outside-workspace"; targets: string[] };

/**
 * 审批决策的外部依赖（注入，测试传 stub）。
 */
export type ApprovalContext = {
  /** 越界判定的基准（会话头的 cwd）—— 没有它，越界判不出来 */
  workspaceRoot: string;
  getApprovalMode: () => ApprovalMode;
  /**
   * **这次调用的工具**声明了什么（`RegisteredTool.annotations`）。
   * `undefined` = 没声明 / 注册表里没有这把工具。**两种都不问**（C83 4.3）：
   * 没声明 = 没说自己危险；注册表里没有的，执行时也一定会 `Tool not found`。
   */
  annotations?: ToolAnnotations;
  /**
   * 会话 settings 里的「本次会话已允许」工具名（C146）。调用方每次现读；
   * 纯只读视图，测试可直接塞 Set。
   */
  allowedTools?: ReadonlySet<string>;
};

/**
 * 要不要问人。判据只有一条：**它有没有明确说"我会搞破坏"**（C83 4.3，2026-12-07）。
 *
 *   · `destructiveHint: true` ⇒ **问**（含"说只读又说破坏"这种自相矛盾的 —— 按最坏算）
 *   · 其余一律**不问**：只读、没声明、只声明"不破坏"，都不问
 *
 * ⚠️ 这条在 2026-12-03 是反过来的（「缺注解就问」）—— 当时的理由是"宁可多弹一次，
 * 也不许动态来源的工具滑到兜底放行"。2026-12-07 用户拍板收窄成「只在危险动作上弹框」：
 * MCP 工具**绝大多数不声明注解**，每把都问等于把 deferred 档的便利吃掉，接一台 server 就弹到怀疑人生。
 *
 * 代价照认（`c83-mcp-trust.md` 4.7）：**没声明注解的远端工具会静默执行**。
 * 缓解不在审批层，在可见性 —— `/mcp` 要标出"该 server 没声明任何注解"，让用户知道自己在信谁。
 * 内置工具**不受影响**：14 把都声明了自己是什么，`lib/tools/index.test.ts` 有一条笼子盯着，
 * 将来谁新增工具忘了写注解，那条测试会红（而不是悄悄变成静默放行）。
 */
function needsHumanConfirm(annotations: ToolAnnotations | undefined): boolean {
  return annotations?.destructiveHint === true;
}

/**
 * 纯决策：一次工具调用该放行/拦截/弹框/改写。
 * 不推帧、不写日志、不碰全局——副作用留给调用方。
 *
 * 这里只做**编排**：三条分支各有一件事、各有一个名字（硬性策略 /
 * 分级模式 / 人工确认），细节在下面那几个小函数里。
 */
export function decideToolCall(
  call: ToolCallContent,
  ctx: ApprovalContext,
): ApprovalDecision {
  const approvalMode = ctx.getApprovalMode();
  // 完全权限 = 解开所有审批 / 文件围栏（C120）：连 secret 文件名、越界、软链都放。
  // 必须在 blockSecretWrite / classifyEscape 之前 —— 后面那两道会直接 block。
  if (approvalMode === "full") return applyDefaultArguments(call);

  // --- 硬性策略：secret/秘密 永不弹框，直接拦 ---
  // ⚠️ 顺序：**必须在越界判定之前**。反了的话，写 `.env` 会被降级成"可以问人"，
  // secret 的"永不弹框、直接拦"就废了。
  const secretBlock = blockSecretWrite(call);
  if (secretBlock) return secretBlock;

  // --- 越界：不是"放行"，是"升级成更危险的弹框" ---
  const escape = classifyEscape(call, ctx.workspaceRoot);
  if (escape.kind === "linked") {
    // 软链出去：不问。见 classifyEscape 上的说明（工作空间的内容不能自己扩大根）
    return {
      action: "block",
      reason:
        "这条路径是工作空间内的软链（或 junction），指向工作空间之外。它不进入人工确认 —— 请在工作空间内的真实路径上操作。",
    };
  }
  if (escape.kind === "outside") {
    return decideEscape(ctx, escape.targets);
  }

  // --- 分级模式（抄 pi defaultProjectTrust / CodeWhale approval_mode）---
  // 要不要问人 = **这个工具自己声明的**（见 `needsHumanConfirm`）。
  // 不再有"名字表 + MCP 前缀补丁"：动态来源的工具名字是运行期的，表里永远没有它。
  const needsConfirm = needsHumanConfirm(ctx.annotations);
  if (approvalMode === "bypass") {
    // YOLO：除硬性策略外全部放行（没有"人机确认"过程，不记日志）
    return { action: "allow" };
  }
  if (approvalMode === "never" && needsConfirm) {
    return {
      action: "block",
      reason: "当前审批模式为 never：需人工确认的工具直接拒绝。",
    };
  }
  // 本次会话允许（C146）：名单在 never 之后才生效，所以「禁止」仍能盖过它。
  // 越界（danger）在这之前已经 return request；secret 更早 block；full/bypass 也已返回。
  if (needsConfirm && ctx.allowedTools?.has(call.name)) {
    return { action: "allow" };
  }

  // --- 人工确认（suggest 默认）：不在本次会话名单里的，每一次都问 ---
  if (needsConfirm) return { action: "request" };

  return applyDefaultArguments(call);
}

/**
 * 用户点了审批卡里的哪一档 → 给 approve 路由的结果（C146）。
 * 「本次会话允许」只有在服务端允许这张卡这么做（danger 卡为 false）时才成立；
 * 客户端伪造 allowForSession 也不会越过这道门。
 */
export function approvalOutcomeOf(input: {
  allow: boolean;
  allowForSession: boolean;
  canAllowForSession: boolean;
}): Exclude<ApprovalOutcome, "timeout"> {
  if (!input.allow) return "denied";
  return input.allowForSession && input.canAllowForSession
    ? "approved-for-session"
    : "approved";
}

/**
 * 越界怎么处理（C55 / 详案 4.6 ②）：**不是放行，是升级**。
 *
 *   bypass（YOLO）→ **block**："这次不问你" ⇒ 答案只能是"不行"。
 *                   若写成 allow，等于 YOLO 把围栏也关了。
 *   never         → block（与"需确认的一律拒绝"同义）
 *   suggest       → request + danger：前端据此弹危险样式、列**绝对路径**
 *
 * 为什么越界要独立于下面的"需确认工具表"：`read_file` 这类只读工具平时**不弹框**，
 * 但它越界读了工作区外的文件时，危险程度不低于写文件。
 */
function decideEscape(
  ctx: ApprovalContext,
  targets: string[],
): ApprovalDecision {
  const mode = ctx.getApprovalMode();
  if (mode === "bypass") {
    return {
      action: "block",
      reason:
        "当前是 YOLO（bypass）模式，越界调用不进入人工确认 ⇒ 直接拒绝。要执行请切回「建议」模式后再批准。",
    };
  }
  if (mode === "never") {
    return {
      action: "block",
      reason: "当前审批模式为 never：越界调用直接拒绝。",
    };
  }
  return {
    action: "request",
    danger: { kind: "outside-workspace", targets },
  };
}

/**
 * 硬性策略：写文件类工具的目标里出现 secret/秘密 → 永不弹框，直接拦。
 * 不需要拦时返回 undefined，调用方继续往下走。
 */
function blockSecretWrite(call: ToolCallContent): ApprovalDecision | undefined {
  if (call.name !== "write_note" && call.name !== "write_file") {
    return undefined;
  }

  // 取要检查的路径：write_note 用 fileName，write_file 用 path。
  // 不用嵌套三元——两层 ? : 叠在一起难读，if/else 直白。
  let target = "";
  if (typeof call.arguments.fileName === "string") {
    target = call.arguments.fileName;
  } else if (typeof call.arguments.path === "string") {
    target = call.arguments.path;
  }

  if (!/secret|秘密/i.test(target)) return undefined;

  return {
    action: "block",
    reason: "权限策略：不允许写入包含 secret/秘密 的文件。",
  };
}

/** 无需确认的工具：list_files 缺 path 时补默认值，其余直接放行 */
function applyDefaultArguments(call: ToolCallContent): ApprovalDecision {
  // list_files 没有 path 参数时补齐默认值
  if (call.name === "list_files" && typeof call.arguments.path !== "string") {
    return {
      action: "rewrite",
      args: { ...call.arguments, path: "." },
      reason: "补齐默认目录参数。",
    };
  }

  return { action: "allow" };
}
