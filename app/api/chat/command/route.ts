// ============================================================
// API 路由 —— POST /api/chat/command：执行一条斜杠命令（C13）
// ============================================================
// 命令执行不走模型（DSH：without sending the command to the model）。
// 流程：解析 → 注册表命中 → handler（api 通道注入 store/model）→ CommandResult。
//   - 语法错/未知命令 → 400（硬边界：命令拼错必须报错，不能让模型收到
//     `/copmact` 当正文——codex SubmissionValidation）
//   - handler 抛错 → 500（命令实现 bug，不是业务错误）
// 成功只返回 result；前端需要刷新消息流（GET /api/chat）拿压缩卡片——
// 命令不推送 SSE，保持"命令 = 独立动作"的简单语义。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isValidSessionId, type CommandResult } from "@/lib";
import { commandNeeds, createCommands } from "../_pipeline/commands";
import { createSessionStore } from "../_pipeline/context";
import { resolveSessionModel } from "@/lib/models/runtime";
import type { TeachingModel } from "@/lib/model";
import { parseSlashName } from "@/lib/commands/parse";
import { createNoticeMessage } from "@/lib/message";
import { runHub } from "../_lib/run-hub";
import { sessionManager } from "@/lib/session";
import { getOrCreateExtensionHost } from "@/lib/extensions";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const request = await readCommandRequest(req);
  if (request instanceof NextResponse) return request;
  const { sessionId, line } = request;

  // N7：目标会话有活跃 run 时 /clear、/compact → 409（不替你自动停；别的会话在跑不影响）
  const blocked = busyCommandResponse(sessionId, line);
  if (blocked) return blocked;

  // C81：照命令自己的声明取前置条件（要会话才查会话、要模型才选模型）
  const prepared = await prepareCommand(sessionId, line);
  if (prepared instanceof NextResponse) return prepared;
  const { store, location, model } = prepared;

  // 扩展宿主需要 cwd（来自会话）—— 没有会话就不造它
  // （needs.session:false 的都是内置命令，不传宿主不影响）。
  const extensionHost =
    location !== undefined
      ? await getOrCreateExtensionHost({ sessionId, cwd: location.cwd })
      : undefined;
  const registry = createCommands(extensionHost);
  // 生命周期日志（DSH command/run ↔ command/done 配对的 console 版，
  // 详案补记 2/3：不引入事件系统，先用日志保可观测性）
  console.log(`[command/run] ${line}`);

  const result = await registry.execute(
    line,
    {
      ...(store !== undefined ? { store } : {}),
      ...(model !== undefined ? { model } : {}),
    },
    req.signal, // 客户端断开 → 中止命令（/compact 的摘要生成响应取消）
  );

  if (result === null) {
    // 区分两种"执行不了"（review 修复）：
    //   - 解析不出命令名（/、/foo/bar 路径、/9abc）= 不是命令形态，
    //     不能报"未知命令：/src"这种事实错误
    //   - 解析出名字但未注册（/copmact）= 真正的未知命令 **或技能**
    // ⚠️ 下面那句必须说「命令**或技能**」—— **C8 T5 引入的缺陷**（2026-09-17
    //    T8 验收 ⑥ 抓到）：技能也注册进了同一份名单，而文案是 C13 时代写的。
    // ⚠️ 前端 `app/lib/use-command-menu/index.ts` 里还有**同一句话的另一份**，
    //    **改要一起改**（为什么不做成共享函数，那边注释写了理由）。
    const parsed = parseSlashName(line);
    const error =
      parsed === null
        ? `不是命令：${line.trim().split(/\s/)[0]}`
        : `未知命令或技能：/${parsed.name}`;
    console.log(`[command/done] ${line} → ${error}`);
    return NextResponse.json({ error }, { status: 400 });
  }
  // notice 类结果要**落进会话**（C85）：它是"给人看的一条消息"，不是横幅文案。
  // ⚠️ 落盘之后前端会重新拉历史（和 /compact 同一条路），所以顺序必须是先写再返回。
  // 没有会话（needs.session:false，例如空白状态下的 /mcp）就没有地方落盘 —— 跳过写，
  // 结果照常返回给前端（C81：以前这种情况在 404 就断了）。
  if (result.kind === "notice" && store !== undefined) {
    await store.appendMessage(noticeMessageFor(result));
  }

  console.log(`[command/done] ${line} → ${result.kind}`);
  return NextResponse.json({ result });
}

/** 读请求体：`{ sessionId?, line }`。坏请求 → 400（文案同 C13 起的老行为） */
async function readCommandRequest(
  req: NextRequest,
): Promise<{ sessionId: string; line: string } | NextResponse> {
  let sessionId = "default";
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const record = body as { line?: unknown; sessionId?: unknown } | null;
  const line = record?.line;
  if (typeof line !== "string" || line.trim().length === 0) {
    return NextResponse.json({ error: "缺少 line 字段" }, { status: 400 });
  }

  if (typeof record?.sessionId === "string" && record.sessionId.trim()) {
    sessionId = record.sessionId.trim();
    // 安全：sessionId 会拼进文件路径，必须过白名单校验（同 route.ts）
    if (!isValidSessionId(sessionId)) {
      return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
    }
  }
  return { sessionId, line };
}

type SessionContext = NonNullable<
  Awaited<ReturnType<typeof findCommandSession>>
>;

/** 路由照声明取到的前置条件：没有的字段就是「这条命令用不着」 */
type PreparedCommand = Partial<SessionContext> & { model?: TeachingModel };

/**
 * C81：**照命令自己的声明取前置条件**，不再「全都得有」。
 * 原来一律要会话（404）+ 要模型（400）—— 于是没配 key 时 /reload /mcp /clear
 * /export 全 400，没有会话时 /reload /mcp 也 404（详案 c81 §2.1）。
 * 未知名字（拼错 / 扩展 / 技能）→ 缺省 { session: true, model: false }（老行为）。
 *
 * 返回 NextResponse 时 POST 直接把它发出去（404 / 400 / 500，文案与老行为一致）。
 */
async function prepareCommand(
  sessionId: string,
  line: string,
): Promise<PreparedCommand | NextResponse> {
  const name = parseSlashName(line)?.name ?? "";
  const needs = commandNeeds(name);

  // 会话必须已经存在：命令作用在某个会话上，"顺手建一个空的"没有意义。
  // 只有声明了 `requires.session` 的命令才查（否则连 404 都不该发生）。
  const commandContext = needs.session
    ? await findCommandSession(sessionId)
    : null;
  if (needs.session && !commandContext) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }

  // 模型也是按需：只有 /compact 这种声明了 `requires.model` 的才选模型。
  // 声明 model:true 却没有会话 = 声明 bug（选哪个模型是基于会话的，
  // resolveSessionModel 要 store）—— 说清原因，别静默当成"没 key"。
  if (!needs.model) {
    return commandContext ? { ...commandContext } : {};
  }
  if (!commandContext) {
    return NextResponse.json(
      { error: `命令 /${name} 声明了需要模型，但路由没有拿到会话` },
      { status: 500 },
    );
  }
  const selected = await resolveSessionModel({ store: commandContext.store });
  if (!selected.ok) {
    return NextResponse.json({ error: selected.error }, { status: 400 });
  }
  return { ...commandContext, model: selected.model };
}

/** N7：会改写会话文件的两条命令在目标会话有活跃 run 时拒绝（别的命令不受影响） */
function busyCommandResponse(
  sessionId: string,
  line: string,
): NextResponse | null {
  const command = parseSlashName(line);
  if (!command) return null;
  if (command.name !== "clear" && command.name !== "compact") return null;
  if (!runHub.hasActive(sessionId)) return null;
  return NextResponse.json(
    {
      error: "该会话正在运行，先停止并等它收尾再执行这条命令",
      code: "session_busy",
    },
    { status: 409 },
  );
}

/** 命令执行需要真正的会话（store）和它的 cwd；两者一起取，少一次分支。 */
async function findCommandSession(sessionId: string) {
  const [store, location] = await Promise.all([
    createSessionStore(sessionId).catch(() => undefined),
    sessionManager.locate(sessionId),
  ]);
  if (!store || !location) return null;
  return { store, location };
}

/** notice 结果 → 落进会话的消息；command-result 额外带上命令与扩展来源。 */
function noticeMessageFor(
  result: Extract<CommandResult, { kind: "notice" }>,
): ReturnType<typeof createNoticeMessage> {
  return createNoticeMessage({
    kind: result.noticeKind,
    text: result.text,
    timestamp: Date.now(),
    ...(result.command !== undefined ? { command: result.command } : {}),
    ...(result.extensionId !== undefined
      ? { extensionId: result.extensionId }
      : {}),
  });
}
