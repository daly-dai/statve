// ============================================================
// _pipeline/index.ts —— runPipeline 编排（E2 步骤 4）
// ============================================================
// 一次 POST 请求的"编排层"：按序调用各阶段文件。
//   - 1b 落盘用户消息 + 读上下文
//   - 1c 组装工具注册表
//   - 2  跑 Agent Loop（引擎）
//   - 2b 落盘本轮新消息
//   - 2c 可能压缩
//   - 3  推 done 权威结果
//
// 边界（为什么这些留 route 壳、不进这里）：
//   - send（SSE 帧推送）、abort、req.signal、finalizeRun → route 壳
//     （Next.js 特有的请求生命周期，不该进编排层）
//   - 本文件只"编排"，不碰 SSE 管道细节。
//   - 未来新阶段（C13 斜杠命令 → commands.ts、C14 @注入 → mentions.ts）
//     在这里按序插入，route 壳不动——这是"膨胀被结构挡住"的落点。
// ============================================================

import type { AgentMessage, ToolCallContent, UserMessage } from "@/lib/types";
import type { ToolAnnotations } from "@/lib/tools/types";
import type { TeachingModel } from "@/lib/model";
import type { JsonlSessionStore } from "@/lib/session";
import type { TraceRecorder } from "@/lib/trace";
import { runAgentLoop, type ToolDecision } from "@/lib/agent";
import {
  loadSkills,
  renderSkillContent,
  findSkillInvocations,
  messageText,
  type Skill,
} from "@/lib";
import type { ToolContext } from "@/lib/tools";
import { config } from "@/lib/config";
import type { StreamFrame } from "./frames";
import { prepareModelRequest } from "./request-view";
import { getMcpHost } from "@/lib/mcp/runtime";
import { maybeCompact } from "./compact";
import { computeContextPressure } from "./context";
import type { ModelInfo } from "@/lib/models/types";
import { getOrCreateExtensionHost } from "@/lib/extensions";
import {
  beforeToolCallWithExtensions,
  emitExtensionObservation,
  withToolResultExtensions,
} from "./extensions";
import { withModelToolOutputGuard } from "./tool-output";
import { createToolOutputStore } from "@/lib/tool-output/store";

export type RunPipelineParams = {
  model: TeachingModel;
  /** 当前会话模型元数据（contextWindow 等；C25） */
  modelInfo: ModelInfo;
  userMessage: AgentMessage;
  store: JsonlSessionStore;
  // 轨迹记录器
  recorder: TraceRecorder;
  send: (frame: StreamFrame) => void;
  signal: AbortSignal;
  /**
   * 这次请求的环境（工作区根 + 技能根）：工具注册表与（T3 之后的）系统提示词共用它。
   * 由 route.ts 组装一次 —— 值与理由见 `lib/tools/index.ts` 的 `ToolContext`。
   */
  toolContext: ToolContext;
  /** 本会话目录（输出件 <会话目录>/tool-output/ 用它；删会话时随目录一起删） */
  sessionDir: string;
  /**
   * 审批钩子（route 组装，含副作用：日志+弹框）。
   *
   * ⚠️ **用对象传参，不用第二个位置参数**（2026-12-03 真机抓到的 bug）：
   * 原先签名是 `(call, annotations)`，而 route 那边的箭头只写了 `(call)` ——
   * 少接一个位置参数**是合法的**，TS 不报错，注解就被静默丢掉，
   * 结果所有 MCP 工具又回到一律弹框（真机上验出来的）。
   * 改成对象之后，route 用 `{ ...request }` 转发就不可能漏掉。
   */
  beforeToolCall: (request: {
    call: ToolCallContent;
    annotations?: ToolAnnotations;
    /** run 级取消信号：审批等待要用它清理挂起请求（C69） */
    signal?: AbortSignal;
  }) => Promise<ToolDecision>;
};

// 运行整个 pipeline：用户消息 + 落盘 + Agent Loop + 压缩 + 推 done
export async function runPipeline(params: RunPipelineParams) {
  const {
    model,
    modelInfo,
    userMessage,
    store,
    recorder,
    send,
    signal,
    toolContext,
  } = params;
  // 扩展宿主要在开头这几条用户消息事件之前就位：message_start / message_end
  // 也是只读观察事件，不能只覆盖 runAgentLoop 里的循环事件（C117）。
  const extensionHost = await getOrCreateExtensionHost({
    sessionId: store.getSessionId(),
    cwd: toolContext.workspaceRoot,
  });

  // 1) 用户消息生命周期事件：既进 SSE（前端画气泡），也进轨迹（黑匣子）
  const userStart = { type: "message_start" as const, message: userMessage };
  const userEnd = { type: "message_end" as const, message: userMessage };

  // 轨迹记录器，记录用户消息开始事件
  recorder.record(userStart);
  // 发送用户消息开始事件
  send({ type: "event", event: userStart });
  // 轨迹记录器，记录用户消息结束事件
  recorder.record(userEnd);
  // 发送用户消息结束事件
  send({ type: "event", event: userEnd });
  emitExtensionObservation(extensionHost, userStart);
  emitExtensionObservation(extensionHost, userEnd);

  // 1b) 技能根**每请求只扫这一遍**（C8）：手势注入与系统提示词清单共用这份结果。
  //     ⚠️ 必须在 `buildContext()` **之前** —— 上下文一旦读出来，再往 store 里追加就
  //     赶不上这一轮的请求体了；而"模型零工具调用"靠的正是正文已经在这一轮的上下文里。
  const { skills, diagnostics } = loadSkills(toolContext.skillsRoots);
  for (const diagnostic of diagnostics) {
    // 坏技能**不阻塞**（跳过，其余照常加载），但**诊断必须看得见** —— 三处一起兜（详案 §17）：
    //   ① 服务端日志（就是下面这一行）
    //   ② `GET /api/chat/commands` 的响应字段（前端**目前不渲染**，是留给"资源视图"的接口）
    //   ③ ⭐ **系统提示词里那段交代** —— 抄 Reasonix：把话**写给模型**、让模型转告用户
    //      （`buildSkillCatalog` 的第二个参数；这是我们唯一"真的到得了人眼前"的一处）
    console.warn(
      `[skill] ${diagnostic.name}：${diagnostic.reason}（${diagnostic.dir}）`,
    );
  }

  // 1c) 多轮记忆的核心：先把用户消息落盘，再按文件顺序读出完整上下文。
  await store.appendMessage(userMessage);

  // 1d) 技能手势（C8 T4）：扫刚落的**这一条**消息里有没有 `/技能名`，命中就再追加一条
  //     user 消息放技能正文 —— 形状抄 DSH，模型**零工具调用**。
  //     三条边界（R3-3）：① 只扫这一条，不回头扫历史（否则旧消息每轮都重复注入）
  //       ② 带 `source` 标记的注入件不再被扫（防递归 / 防伪造）
  //       ③ 查不中静默当普通文本（`/usr/bin`、`5/8` 天然查不中 —— 我们查名单，不用正则猜）
  if (userMessage.role === "user" && userMessage.source === undefined) {
    for (const skill of findSkillInvocations(
      messageText(userMessage),
      skills,
    )) {
      const injected = createSkillInvocationMessage(skill);
      // 事件推给前端 —— 界面上那块"已加载技能 X"就来自它。
      // ⚠️ **不需要新帧**（详案落点 10 判断有误，2026-09-16 T4 施工时核正）：`done` 发的是
      // `store.buildContext()`（全量历史），注入件已经落盘 ⇒ 它在 done 之后照样留在界面里。
      const injectedStart = {
        type: "message_start" as const,
        message: injected,
      };
      const injectedEnd = { type: "message_end" as const, message: injected };
      for (const event of [injectedStart, injectedEnd]) {
        recorder.record(event);
        send({ type: "event", event });
        emitExtensionObservation(extensionHost, event);
      }
      await store.appendMessage(injected);
    }
  }

  // 1e) 装配"这一代给模型的东西"（C87 唯一装配点，2026-12-09）：
  //     上下文 / 工具注册表 / MCP 工具 / 工作区记忆 / 系统提示词全在 `prepareModelRequest`。
  //     `GET /api/request` 调的是同一个函数 —— 观察页和真实请求才可能一致。
  //     ⚠️ 调用方负责"前戏"：用户消息已落盘、技能手势已注入（有副作用，观察页不做）。
  //
  // ⭐ 2026-12-08：**先等正在连的 MCP 落定，再算工具清单**（只有 pipeline 等，观察页不等）。
  //    懒连接的直接后果是"冷启动后第一条消息里 server 还在 connecting、工具清单为空、
  //    连 tool_search 都不注册"——模型只能退回联网。而这些 MCP 往往**没有平替**。
  //    上限 `config.mcp.readyTimeoutMs`（默认 20s）；只等首次连接，不等失败退避。
  const host = getMcpHost();
  await host.manager.waitForConnected(config.mcp.readyTimeoutMs);

  const { context, toolRegistry, systemPrompt } = await prepareModelRequest({
    toolContext,
    store,
    skills,
    diagnostics,
    recorder,
    send,
    host,
    extensionHost,
    ...(userMessage.role === "user"
      ? { userText: messageText(userMessage) }
      : {}),
  });

  // 2) 运行 Agent Loop。onEvent 同时落盘轨迹 + 推浏览器。
  const extensionToolRegistry = withToolResultExtensions(
    toolRegistry,
    extensionHost,
  );
  // C164 + C44：扩展钩子之后、引擎之前做统一封顶与输出仓库注入。
  const toolRegistryWithOutputGuard = withModelToolOutputGuard(
    extensionToolRegistry,
    createToolOutputStore({ sessionDir: params.sessionDir }),
  );
  const result = await runAgentLoop({
    // 系统提示词
    systemPrompt,
    // 上下文
    messages: context,
    // ·工具注册表
    //   ⚠️ 必须是 `liveDefinitions()`（活视图），不是 `definitions()`（快照）——
    //   引擎每轮读同一个数组引用，`tool_search` 运行期注册的工具才能被下一轮看见（C86）。
    tools: toolRegistry.liveDefinitions(),
    // 模型
    model,
    // 工具注册表
    toolRegistry: toolRegistryWithOutputGuard,
    // 工具调用前审批钩子。
    // ⚠️ 包一层：引擎给 `call` 和取消信号，这里补上"这把工具声明了什么"（查注册表）。
    //    工具没注册 / 没声明 ⇒ undefined ⇒ 审批层按「不问」处理（C83 4.3）。
    beforeToolCall: (call, signal) =>
      beforeToolCallWithExtensions({
        host: extensionHost,
        call,
        ...(signal ? { signal } : {}),
        approve: (currentCall, approvalSignal) =>
          params.beforeToolCall({
            call: currentCall,
            annotations: toolRegistry.annotationsOf(currentCall.name),
            ...(approvalSignal ? { signal: approvalSignal } : {}),
          }),
      }),
    // 取消信号
    signal,
    // 工具调用输出
    onToolOutput: (toolCallId, text) => {
      send({ type: "tool_output", toolCallId, text });
    },
    // 轨迹记录器 + 推浏览器
    onEvent: (event) => {
      recorder.record(event);
      // 事件监听
      send({ type: "event", event });
      // 扩展只读事件：在轨迹 / SSE 之后派发，不 await、不影响这一轮
      emitExtensionObservation(extensionHost, event);
    },
  });

  // 2b) 本轮新增的 assistant/toolResult 逐条落盘，成为下一轮的"记忆"
  for (const message of result.newMessages) {
    await store.appendMessage(message);
  }

  // 2c) 上下文超窗口时压缩（_pipeline/compact.ts，含 MOCK 降级）
  await maybeCompact({
    store,
    model,
    contextWindow: modelInfo.contextWindow,
    signal,
    onCompacting: (tokensBefore) => send({ type: "compacting", tokensBefore }),
  });

  // 3) 推送最终权威结果（小字段；全量历史不再随 done 发——客户端收到后重取尾页）
  send({
    type: "done",
    runId: recorder.runId,
    stats: store.stats(),
    todos: store.getLatestTodos() ?? [],
    contextPressure: computeContextPressure(store, modelInfo.contextWindow),
  });
}

/**
 * 造一条「宿主注入的技能正文」消息（C8 T4）。
 *
 * 两句引导语都是**故意**的：
 *   - "已经加载好了，不要再调 `skill` 工具加载它" —— 清单（`buildSkillCatalog`）里
 *     **故意不写**这条（它只对手势路径有意义，写成每请求都付的清单成本不划算，
 *     见 `lib/skill` 里那条注释），所以由注入这一侧就近说。
 *   - 点名 `/${skill.name}` —— 让模型知道"这是谁要的"，而不是凭空冒出一段说明书。
 *
 * 正文用**和 `skill` 工具同一个** `renderSkillContent`：两条加载路径给模型的形状一致。
 */
function createSkillInvocationMessage(skill: Skill): UserMessage {
  return {
    role: "user",
    content: [
      {
        type: "text",
        text:
          `用户用 /${skill.name} 主动加载了这个技能，正文见下 —— 已经加载好了，` +
          "不要再调 `skill` 工具加载它。\n\n" +
          renderSkillContent(skill),
      },
    ],
    timestamp: Date.now(),
    source: {
      kind: "skill-invocation",
      name: skill.name,
      baseDir: skill.baseDir,
    },
  };
}
