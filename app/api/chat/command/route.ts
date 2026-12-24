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
import { createCommands } from "../_pipeline/commands";
import { createSessionStore } from "../_pipeline/context";
import { resolveSessionModel } from "@/lib/models/runtime";
import { parseSlashName } from "@/lib/commands/parse";
import { createNoticeMessage } from "@/lib/message";
import { runHub } from "../_lib/run-hub";
import { sessionManager } from "@/lib/session";
import { getOrCreateExtensionHost } from "@/lib/extensions";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let sessionId = "default";
  let line: unknown;
  try {
    const body = await req.json();

    line = body?.line;

    if (typeof body?.sessionId === "string" && body.sessionId.trim()) {
      sessionId = body.sessionId.trim();
      // 安全：sessionId 会拼进文件路径，必须过白名单校验（同 route.ts）
      if (!isValidSessionId(sessionId)) {
        return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
      }
    }
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  if (typeof line !== "string" || line.trim().length === 0) {
    return NextResponse.json({ error: "缺少 line 字段" }, { status: 400 });
  }

  // N7：目标会话有活跃 run 时 /clear、/compact → 409（不替你自动停；别的会话在跑不影响）
  const blocked = busyCommandResponse(sessionId, line);
  if (blocked) return blocked;

  // 命令执行需要 store（/compact 落盘）+ model（生成摘要）——每请求组装。
  // 会话必须已经存在：命令作用在某个会话上，"顺手建一个空的"没有意义。
  const commandContext = await findCommandSession(sessionId);
  if (!commandContext) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  const { store, location } = commandContext;

  const selected = await resolveSessionModel({ store });
  if (!selected.ok) {
    return NextResponse.json({ error: selected.error }, { status: 400 });
  }

  const extensionHost = await getOrCreateExtensionHost({
    sessionId,
    cwd: location.cwd,
  });
  const registry = createCommands(extensionHost);
  // 生命周期日志（DSH command/run ↔ command/done 配对的 console 版，
  // 详案补记 2/3：不引入事件系统，先用日志保可观测性）
  console.log(`[command/run] ${line}`);

  const result = await registry.execute(
    line,
    { store, model: selected.model },
    req.signal, // 客户端断开 → 中止命令（/compact 的摘要生成响应取消）
  );

  if (result === null) {
    // 区分两种"执行不了"（review 修复）：
    //   - 解析不出命令名（/、/foo/bar 路径、/9abc）= 不是命令形态，
    //     不能报"未知命令：/src"这种事实错误
    //   - 解析出名字但未注册（/copmact）= 真正的未知命令 **或技能**
    // ⚠️ 下面那句必须说「命令**或技能**」—— **C8 T5 引入的缺陷**（2026-09-17
    //    T8 验收 ⑥ 抓到）：技能也注册进了同一份名单，而文案是 C13 时代写的。
    // ⚠️ 前端 `app/lib/use-command-menu.ts` 里还有**同一句话的另一份**，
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
  if (result.kind === "notice") {
    await store.appendMessage(noticeMessageFor(result));
  }

  console.log(`[command/done] ${line} → ${result.kind}`);
  return NextResponse.json({ result });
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
