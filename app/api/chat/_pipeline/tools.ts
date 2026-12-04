// ============================================================
// _pipeline/tools.ts —— 工具注册表组装（E2 步骤 3 从 route.ts 拆出）
// ============================================================
// 每请求组装（贴 pi create-harness：每次会话组装）。
// 业务 hooks 闭包都在这里统一绑定（todo + askUser）——两个 hooks
// 一处定义，不散到调用方（2026-08-27：曾把 askUser 闭包放 route 组装，
// 导致 hooks 分两处、可读性差，统一收进来）。
// signal/onChunk 仍是运行时参（引擎执行时注入），这里只烙业务。
// ============================================================

import { createToolRegistry } from "@/lib/tools";
import type { ToolContext } from "@/lib/tools";
import type { JsonlSessionStore } from "@/lib/session";
import type { TraceRecorder } from "@/lib/trace";
import type { StreamFrame } from "./frames";
import { askUserAnswer } from "./ask-user";

export function createPipelineTools(params: {
  /**
   * 这次请求的环境（工作区根 + 技能根；形状与理由见 `lib/tools/index.ts` 的 `ToolContext`）。
   * 它由 route.ts 组装一次、沿管道透传 —— **"环境"的定义只活在生产它的那一处**。
   */
  toolContext: ToolContext;
  store: JsonlSessionStore;
  /**
   * 轨迹记录器。这里**只用到 `runId`**（`ask_user_question` 的挂起问答要按 run 找回）。
   *
   * 收窄成 `Pick<…, "runId">` 是为了让只读探测（`GET /api/tools`）能不建真记录器 ——
   * 否则每探一次就多一个空轨迹文件。生产照旧传完整 recorder。
   */
  recorder: Pick<TraceRecorder, "runId">;
  send: (frame: StreamFrame) => void;
}) {
  return createToolRegistry(params.toolContext, {
    // todo_write：先落盘会话（todo 是会话事件），再推 SSE 帧让前端面板实时更新。
    // await 保证工具结果返回时已入库。
    onTodoWrite: async (todos) => {
      await params.store.appendTodo(todos);
      params.send({ type: "tool_todo", todos });
    },
    // ask_user_question（A4）：推提问帧 → 挂起等用户逐题回答（不超时，用户可跳过，
    // 返回未回答，run 不挂死）→ 回答回传工具结果给模型继续。
    // runId 来自 recorder（本请求唯一），与 onTodoWrite 同处绑定。
    onAskUser: (questions) =>
      askUserAnswer(questions, params.recorder.runId, params.send),
  });
}
