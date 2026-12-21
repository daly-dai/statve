// ============================================================
// SSE 响应壳（C27）= POST /api/chat 与 GET /api/chat/run/stream 共用
// ============================================================
// 连接只是一个订阅者：第一帧由 RunHub 给 snapshot/idle，之后是增量。
// 客户端断开（cancel）只退订，绝不停止 run——run 归服务端。
// ============================================================

import { runHub } from "./run-hub";
import type { StreamFrame } from "../_pipeline/frames";

export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

/** 建一条 SSE 响应流：同步订阅 → 收到 snapshot（或 idle 后关流） */
export function runEventStream(sessionId: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | undefined;
  let closed = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (frame: StreamFrame): void => {
        if (closed) throw new Error("SSE stream closed");
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(frame)}\n\n`),
        );
      };
      const close = (): void => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // 已经关了（客户端取消 / 重复 close）
        }
      };
      const unsub = runHub.subscribe(sessionId, { send, close });
      if (unsub) {
        unsubscribe = unsub;
        return;
      }
      // 没有活跃 run ⇒ 一帧 idle 就结束（客户端据此重取磁盘历史、结束 loading）
      send({ type: "idle" });
      close();
    },
    cancel() {
      unsubscribe?.();
      unsubscribe = undefined;
      closed = true;
    },
  });
}
