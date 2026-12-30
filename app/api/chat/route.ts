// ============================================================
// API 路由 —— 对话：发消息（SSE）/ 历史 / 清空 / 工具审批
// ============================================================
//
// C27 起 POST 的形状变了：
//   1. 先由 RunHub 同步占位（同一会话只能有一条活跃 run）
//   2. 真正执行放到后台（run 归服务端，不再挂在请求连接上）
//   3. 响应流只是 RunHub 的一个订阅者：第一帧 snapshot（有 run）或 idle
//   4. 客户端断开 / 刷新只退订，不会取消 run
// 帧协议见 _pipeline/frames.ts；快照形状见 app/lib/run-snapshot.ts。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  createUserMessage,
  config,
  generateRunId,
  isValidSessionId,
  readLatestApprovalState,
  resolveApprovalMode,
  sessionManager,
  startFirstTurnTitle,
  settleFirstTurnTitle,
  TITLE_SETTLE_MS,
} from "@/lib";
import { parseAllowedTools } from "@/lib/approval-mode";
import type {
  AgentMessage,
  ApprovalMode,
  TeachingModel,
  TitleAttempt,
  ToolAnnotations,
  ToolCallContent,
  ToolDecision,
  ToolContext,
  TraceRecorder,
} from "@/lib";
import type { ModelInfo } from "@/lib/models/types";
import type { StreamFrame } from "./_pipeline/frames";
import {
  decideToolCall,
  type ApprovalOutcome,
  type EscapeDanger,
} from "./_pipeline/approval";
import { askUserApproval } from "./_pipeline/approval/pending";
import {
  contextCapacityFailure,
  resolveSessionModel,
} from "@/lib/models/runtime";
import {
  computeContextPressure,
  createRequestContext,
  createSessionStore,
} from "./_pipeline/context";
import { runPipeline } from "./_pipeline/index";
import { runHub } from "./_lib/run-hub";
import { runEventStream, SSE_HEADERS } from "./_lib/stream-response";
import { disposeExtensionHost } from "@/lib/extensions";

export const runtime = "nodejs";

// --- POST /api/chat ---
// eslint-disable-next-line complexity -- C25 加了按会话解析与发前容量守卫，均为线性早退；拆 helper 反而把 Request→Response 的错误路径藏起来
export async function POST(req: NextRequest) {
  let text: unknown;
  // Phase 2 多会话：body 可选传 sessionId，不传用 default
  let sessionId = "default";

  try {
    const body = await req.json();
    text = body?.text;

    if (typeof body?.sessionId === "string" && body.sessionId.trim()) {
      sessionId = body.sessionId.trim();
      if (!isValidSessionId(sessionId)) {
        return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
      }
    }
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  if (!text || typeof text !== "string") {
    return NextResponse.json({ error: "缺少 text 字段" }, { status: 400 });
  }

  const trimmedText = text.trim();
  const userMessage = createUserMessage(trimmedText);
  const runId = generateRunId();

  // C25：模型按会话语义解析（会话条目 → 默认 → 旧 env）；运行前先查容量。
  const store = await createSessionStore(sessionId).catch(() => undefined);
  if (!store) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  const selected = await resolveSessionModel({ store });
  if (!selected.ok) {
    return NextResponse.json({ error: selected.error }, { status: 400 });
  }
  const tooLarge = contextCapacityFailure({
    store,
    contextWindow: selected.info.contextWindow,
    upcomingText: trimmedText,
  });
  if (tooLarge) {
    return NextResponse.json(
      {
        error: tooLarge.message,
        code: tooLarge.code,
        currentTokens: tooLarge.currentTokens,
        contextWindow: tooLarge.contextWindow,
      },
      { status: 400 },
    );
  }
  if (runHub.hasActive(sessionId)) {
    return NextResponse.json(
      {
        error: "该会话已有一条 run 正在运行，先停止或等它结束",
        code: "session_busy",
      },
      { status: 409 },
    );
  }
  // 第一次 run 钉住模型：改默认不影响已有会话；旧 env / MOCK 不钉。
  if (selected.shouldPin && !store.getLatestSettings()?.model) {
    await store.updateSettings({
      model: selected.ref,
      reasoning: selected.reasoning.current ?? null,
    });
  }

  // 同步占位：从这一刻起这个会话已有主；真正的异步准备 / 执行在背景里跑。
  // 水位线（baseMessageCount）等会话读出来再补，期间订阅者先收不到帧。
  const started = runHub.start({
    sessionId,
    runId,
    model: selected.info.label,
  });
  if (!started.ok) {
    return NextResponse.json(
      {
        error: "该会话已有一条 run 正在运行，先停止或等它结束",
        code: "session_busy",
        runId: started.activeRunId,
      },
      { status: 409 },
    );
  }

  // 必须先建流并登记订阅者，再启动后台执行（否则极快的 run 可能在订阅前就结束）
  const stream = runEventStream(sessionId);
  void executeChatRun({
    runId,
    sessionId,
    text: trimmedText,
    userMessage,
    model: selected.model,
    modelLabel: selected.info.label,
    modelInfo: selected.info,
    signal: started.controller.signal,
  });
  return new Response(stream, { headers: SSE_HEADERS });
}

/** 后台执行：准备上下文 → 跑 pipeline → recorder 收尾 → RunHub 摘牌 */
async function executeChatRun(params: {
  runId: string;
  sessionId: string;
  text: string;
  userMessage: AgentMessage;
  model: TeachingModel;
  modelLabel: string;
  modelInfo: ModelInfo;
  signal: AbortSignal;
}): Promise<void> {
  const {
    runId,
    sessionId,
    text,
    userMessage,
    model,
    modelLabel,
    modelInfo,
    signal,
  } = params;
  let recorder: TraceRecorder | undefined;
  let runError: string | undefined;
  let titleAttempt: TitleAttempt | undefined;

  try {
    const location = await sessionManager.locate(sessionId);
    if (!location) {
      throw new Error(`会话不存在：${sessionId}`);
    }
    const context = await createRequestContext({
      sessionId,
      location,
      modelLabel,
      runId,
    });
    recorder = context.recorder;
    const { store, toolContext } = context;
    // 初始快照只用于「文件里还没有 settings」时的回退；每次工具调用前会再读文件尾
    // （C147：运行中也能切模式；C146：「本次会话允许」写入后立刻生效）。
    const startSettings = store.getLatestSettings();
    const initialApprovalMode = resolveApprovalMode(startSettings);
    const initialAllowedTools = parseAllowedTools(startSettings?.allowedTools);

    // 水位线 = 本轮开始前的显示历史条数（含最新压缩的投影），在用户消息落盘前取
    runHub.setBaseMessageCount(runId, store.buildContext().length);
    // 兼容期：旧客户端还靠 run 帧拿 runId / model（新客户端从 snapshot 里已有）
    runHub.publish(runId, { type: "run", runId, model: modelLabel });

    // 新会话的标题：第一句话发出去后换成那句话；改不动不阻塞本次对话
    const adopted = await sessionManager.adoptFirstMessageAsTitle(
      sessionId,
      text,
    );
    // B15：只有「首轮 + 兜底标题刚写进去」才有资格让模型起一个更短的名字。
    // 同一模型、同一把 key，但思考档强制 off（分类任务不需要思考；不继承会话的档）。
    // 起名立刻并发、不 await —— 主回答照常流；MOCK 模式跳过（假模型会起假名）。
    if (adopted && !config.modelSecrets.mockMode) {
      const titleModel = await resolveSessionModel({
        store,
        reasoningOverride: "off",
      });
      if (titleModel.ok) {
        titleAttempt = startFirstTurnTitle({
          model: titleModel.model,
          firstUserMessage: text,
        });
      }
    }

    const publish = (frame: StreamFrame): void => {
      runHub.publish(runId, frame);
    };

    await runPipeline({
      model,
      modelInfo,
      userMessage,
      store,
      recorder,
      send: publish,
      signal,
      toolContext,
      sessionDir: location.dir,
      beforeToolCall: (request) =>
        handleToolApproval({
          ...request,
          initialApprovalMode,
          initialAllowedTools,
          sessionId,
          logPath: location.logPath,
          send: publish,
          toolContext,
        }),
    });

    // B15：首轮正常跑完才领模型起的标题（最多再等 TITLE_SETTLE_MS）。
    // 写回资格在 applyGeneratedTitle 里：盘上 title 仍 === 首句兜底才换。
    if (titleAttempt && !signal.aborted) {
      const title = await settleFirstTurnTitle(titleAttempt, TITLE_SETTLE_MS);
      if (title) {
        await sessionManager.applyGeneratedTitle(sessionId, title, text);
      }
    }
  } catch (error) {
    runError = (error as Error).message;
    // 准备阶段可能还没读到水位线：markReady 先把快照发给已登记的订阅者，
    // 随后 error 帧才能被广播出去。
    runHub.markReady(runId);
    runHub.publish(runId, { type: "error", message: runError });
  } finally {
    // 失败 / 中止 / 提前返回都不留晚到的标题请求（幂等；成功路径此时已结束）。
    titleAttempt?.cancel();
    try {
      if (recorder) {
        await recorder.end({
          messages: recorder.entries.length,
          error: runError,
        });
      }
    } catch (error) {
      console.warn("记录轨迹收尾失败", (error as Error).message);
    } finally {
      // 活跃表 / runControllers / 订阅者关闭 / clearRun 都在这里统一收尾
      runHub.finish(runId, runError === undefined ? "done" : "error");
    }
  }
}

// --- GET /api/chat?sessionId=xxx ---
// 返回会话历史（全部消息，按对话顺序），供前端挂载/切换会话时恢复多轮对话。
// C115 起页面改用 /api/chat/messages 分页；这里保留给旧调用方（/export 等不经过这里）。
export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") || "default";
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }
  const store = await createSessionStore(sessionId).catch(() => undefined);
  if (!store) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  const selected = await resolveSessionModel({ store });
  const contextWindow = selected.ok
    ? selected.info.contextWindow
    : selected.info?.contextWindow;
  return NextResponse.json({
    sessionId,
    messages: store.buildContext(),
    stats: store.stats(),
    todos: store.getLatestTodos() ?? [],
    contextPressure: computeContextPressure(
      store,
      contextWindow ?? config.provider.contextWindow,
    ),
  });
}

// --- DELETE /api/chat?sessionId=xxx ---
// 清空会话消息（保留会话本身）；目标会话有活跃 run 时 409（不替你自动停）。
export async function DELETE(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") || "default";
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "非法 sessionId" }, { status: 400 });
  }
  if (runHub.hasActive(sessionId)) {
    return NextResponse.json(
      { error: "该会话正在运行，先停止并等它收尾再清空", code: "session_busy" },
      { status: 409 },
    );
  }
  const store = await createSessionStore(sessionId).catch(() => undefined);
  if (!store) {
    return NextResponse.json(
      { error: `会话不存在：${sessionId}` },
      { status: 404 },
    );
  }
  await store.reset();
  // 会话还在，但扩展状态按清空后的新会话重新开始（C117）
  disposeExtensionHost(sessionId);
  return NextResponse.json({ ok: true, sessionId });
}

// --- 工具审批：硬性策略 + 人工确认 ---
// 引擎每次想调工具都会先来这里（beforeToolCall 钩子）。
// 两层把关：
//   1. 硬性安全策略：secret/秘密 文件名直接拦，不弹框（这类永远不该发生）
//   2. 人工确认：写/改/删工具 + bash 推确认帧给前端弹框，用户当场允许/拒绝
// 只读工具（list/read/grep/find）默认放行 —— ⚠️ 这里说的"只读"是**工具**，
// 不是 bash 命令：bash 不管读还是写**一样弹框**（C55 补记 14 删掉了静态分析）。
// 超时兜底：用户 5 小时不回应自动拒绝（block），避免挂起（前端不展示时间）。
// 具体挂起 / 超时 / 取消清理在 `_pipeline/approval/pending`（默认 5 小时，
// 可用 APPROVAL_TIMEOUT_MS 覆盖）。

async function handleToolApproval(params: {
  /** run 开工时的权限模式；文件里没有 settings / 读失败时回退到它 */
  initialApprovalMode: ApprovalMode;
  /** run 开工时的「本次会话允许」名单；只作同样情况下的回退 */
  initialAllowedTools: readonly string[];
  /** 审批挂起项 / 「本次会话允许」要写进的会话 */
  sessionId: string;
  /** 会话主日志：每次调用从它尾部现读最新 approval + allowedTools */
  logPath: string;
  call: ToolCallContent;
  send: (frame: StreamFrame) => void;
  toolContext: ToolContext;
  /** run 级取消信号：审批等待期间被停止时清理挂起请求（C69） */
  signal?: AbortSignal;
  /**
   * **这把工具自己声明了什么**（`RegisteredTool.annotations`）——
   * 由 pipeline 从注册表里查好传进来。缺省 = 没声明 ⇒ 审批层不问（C83 4.3）。
   */
  annotations?: ToolAnnotations;
}): Promise<ToolDecision> {
  const {
    initialApprovalMode,
    initialAllowedTools,
    sessionId,
    logPath,
    call,
    send,
    toolContext,
    signal,
    annotations,
  } = params;
  // C147 / C146：运行中也能切模式、点「本次会话允许」。run 开始时的 store 是旧快照，
  // 不能拿它读当前设置——从文件尾现读（没 settings / 读失败才回退初始值）。
  const latest = await readLatestApprovalState(logPath);
  const approvalMode = latest?.mode ?? initialApprovalMode;
  const allowedTools = new Set(latest?.allowedTools ?? initialAllowedTools);
  // C120：完全权限时把执行期围栏也解开（同一个 beforeToolCall 对所有顶层 / 嵌套调用都先跑）。
  toolContext.permits?.setUnrestricted(approvalMode === "full");
  const decision = decideToolCall(call, {
    // 越界判定基准 = 这个会话的工作空间（值来自会话头，不是全局配置）
    workspaceRoot: toolContext.workspaceRoot,
    getApprovalMode: () => approvalMode,
    allowedTools,
    annotations,
  });
  if (decision.action !== "request") return decision;

  const outcome = await askUserApproval({
    call,
    sessionId,
    send,
    danger: decision.danger,
    ...(signal ? { signal } : {}),
    // 人点头之后，把"这一次的目标"发成一次性凭据；围栏消费一次就作废
    grant: () => toolContext.permits?.grant(decision.danger?.targets ?? []),
  });

  if (signal?.aborted) {
    return { action: "block", reason: "运行已取消，工具调用未执行。" };
  }

  // 本次会话允许（C146）：approve 路由已先把 call.name 写进会话 settings 才 resolve 这个结果。
  // danger 卡本来就不提供会话级选项（allowForSession=false），这里再守一道。
  if (outcome === "approved-for-session" && !decision.danger) {
    return { action: "allow" };
  }

  if (outcome === "approved") {
    // ⭐ 审计（C55 补记 14）：越界被批准也要在轨迹留下一条 allow 的
    // tool_permission（带目标）。返回 allow + reason 后由公共流水线统一发，
    // 嵌套调用才能带上 parentToolCallId（不再由这里直接写轨迹）。
    if (decision.danger) {
      return {
        action: "allow",
        reason: `越界调用已获人工批准：${decision.danger.targets.join("、")}`,
      };
    }
    return { action: "allow" };
  }

  return {
    action: "block",
    reason: denyReason(outcome, decision.danger),
  };
}

/**
 * 拒绝时回给模型的理由。
 * 越界被拒要说清"拒的是越界"（连带目标）：只说"用户拒绝了"，模型下一轮
 * 会照原样再试一次 —— 它不知道问题出在路径上。
 */
function denyReason(outcome: ApprovalOutcome, danger?: EscapeDanger): string {
  if (outcome === "timeout") return "审批超时未回应，自动拒绝。";
  if (danger) {
    return `用户拒绝了这次越界到工作空间之外的调用（${danger.targets.join("、")}）。`;
  }
  return "用户拒绝了本次工具调用。";
}
