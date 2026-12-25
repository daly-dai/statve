// ============================================================
// RunHub 测试（C27 · 阶段 2）
// ============================================================
// 只测纯内存的登记处：占位互斥、快照 + 增量、订阅者隔离、收尾与最近结局。
// 不启 HTTP / 不调模型；路由壳留给后面的集成测试。
// ============================================================

import { describe, expect, it } from "vitest";
import { createUserMessage } from "@/lib";
import { runControllers } from "@/lib/runControl";
import { toolApprovals } from "@/lib/toolApproval";
import { userAnswers } from "@/lib/userAnswers";
import type { StreamFrame } from "../../_pipeline/frames";
import { RunHub, type RunSubscriber } from ".";

function userMessage(textValue: string) {
  return createUserMessage(textValue);
}

function startHub(
  hub: RunHub,
  sessionId: string,
  runId: string,
): ReturnType<RunHub["start"]> {
  return hub.start({
    sessionId,
    runId,
    model: "test-model",
    baseMessageCount: 3,
  });
}

function eventFrame(message: ReturnType<typeof userMessage>): StreamFrame {
  return {
    type: "event",
    event: { type: "message_start", message },
  };
}

function collectSubscriber(): {
  frames: StreamFrame[];
  subscriber: RunSubscriber;
} {
  const frames: StreamFrame[] = [];
  return { frames, subscriber: { send: (frame) => frames.push(frame) } };
}

describe("RunHub 占位与互斥", () => {
  it("同一会话第二次 start 被拒（busy）；不同会话可以并行；finish 后可重新占位", () => {
    const hub = new RunHub();
    const first = startHub(hub, "s-a", "run-a");
    expect(first.ok).toBe(true);

    const second = startHub(hub, "s-a", "run-a-2");
    expect(second).toMatchObject({
      ok: false,
      reason: "busy",
      activeRunId: "run-a",
    });

    const other = startHub(hub, "s-b", "run-b");
    expect(other.ok).toBe(true);
    expect(
      hub
        .listActive()
        .map((run) => run.sessionId)
        .sort(),
    ).toEqual(["s-a", "s-b"]);

    try {
      expect(first.ok).toBe(true);
      hub.finish("run-a", "done");
      expect(hub.listActive().map((run) => run.sessionId)).toEqual(["s-b"]);
      expect(runControllers.has("run-a")).toBe(false);

      const retry = startHub(hub, "s-a", "run-a-3");
      expect(retry.ok).toBe(true);
      if (retry.ok) hub.finish("run-a-3", "done");
    } finally {
      hub.finish("run-a", "done");
      hub.finish("run-b", "done");
    }
  });

  it("重复 runId 直接抛错（而不是静默覆盖别人的 controller）", () => {
    const hub = new RunHub();
    const first = startHub(hub, "s-a", "run-dup");
    expect(first.ok).toBe(true);
    try {
      expect(() => startHub(hub, "s-b", "run-dup")).toThrow("runId 重复");
    } finally {
      hub.finish("run-dup", "done");
    }
  });
});

describe("RunHub 快照 + 增量", () => {
  it("订阅第一帧是 snapshot（整份草稿不含 observed）；之后的增量实时广播", () => {
    const hub = new RunHub();
    const started = startHub(hub, "s-a", "run-a");
    expect(started.ok).toBe(true);
    const { frames, subscriber } = collectSubscriber();
    const unsubscribe = hub.subscribe("s-a", subscriber);
    expect(unsubscribe).not.toBeNull();

    try {
      expect(frames).toHaveLength(1);
      expect(frames[0].type).toBe("snapshot");
      if (frames[0].type !== "snapshot") throw new Error("not snapshot");
      const snapshot = frames[0].run;
      expect(snapshot.runId).toBe("run-a");
      expect(snapshot.baseMessageCount).toBe(3);
      expect(snapshot.draft.loading).toBe(true);
      expect("observed" in snapshot.draft).toBe(false);

      const msg = userMessage("你好");
      hub.publish("run-a", eventFrame(msg));
      hub.publish("run-a", {
        type: "event",
        event: { type: "message_end", message: msg },
      });

      expect(frames.map((frame) => frame.type)).toEqual([
        "snapshot",
        "event",
        "event",
      ]);
      if (frames[0].type !== "snapshot") throw new Error("not snapshot");
      // 快照是那一刻的拷贝：后来的发布不应回写已经发出去的 snapshot
      expect(frames[0].run.draft.messages).toEqual([]);

      // 后加入的订阅者拿到「此刻」的整份草稿（含已流出的消息）
      const late = collectSubscriber();
      hub.subscribe("s-a", late.subscriber);
      const lateSnapshot = late.frames[0];
      expect(lateSnapshot.type).toBe("snapshot");
      if (lateSnapshot.type === "snapshot") {
        expect(lateSnapshot.run.draft.messages).toHaveLength(1);
      }

      // 再发一帧：两个订阅者都收到
      hub.publish("run-a", {
        type: "tool_todo",
        todos: [{ content: "测试", status: "pending" }],
      });
      expect(frames.at(-1)?.type).toBe("tool_todo");
      expect(late.frames.at(-1)?.type).toBe("tool_todo");
    } finally {
      unsubscribe?.();
      hub.finish("run-a", "done");
    }
  });

  it("setBaseMessageCount 与订阅：水位线随快照带出", () => {
    const hub = new RunHub();
    startHub(hub, "s-a", "run-a");
    try {
      hub.setBaseMessageCount("run-a", 42);
      const snapshot = hub.getSnapshot("s-a");
      expect(snapshot?.baseMessageCount).toBe(42);
    } finally {
      hub.finish("run-a", "done");
    }
  });

  it("水位线未定（准备阶段）先登记的订阅者：等 setBaseMessageCount 才收到第一帧快照", () => {
    const hub = new RunHub();
    const started = hub.start({
      sessionId: "s-a",
      runId: "run-prep",
      model: "test-model",
    });
    expect(started.ok).toBe(true);
    try {
      const { frames, subscriber } = collectSubscriber();
      hub.subscribe("s-a", subscriber);
      expect(frames).toEqual([]);

      hub.publish("run-prep", eventFrame(userMessage("准备中")));
      expect(frames).toEqual([]); // 水位线没定之前不广播（先攒草稿）

      hub.setBaseMessageCount("run-prep", 12);
      expect(frames).toHaveLength(1);
      const first = frames[0];
      expect(first.type).toBe("snapshot");
      if (first.type === "snapshot") {
        expect(first.run.baseMessageCount).toBe(12);
        expect(first.run.draft.messages).toHaveLength(1);
      }

      hub.publish("run-prep", {
        type: "tool_todo",
        todos: [{ content: "继续", status: "pending" }],
      });
      expect(frames.at(-1)?.type).toBe("tool_todo");
    } finally {
      hub.finish("run-prep", "done");
    }
  });

  it("没有活跃 run：subscribe 返回 null（调用方发 idle 并关流）", () => {
    const hub = new RunHub();
    const { subscriber } = collectSubscriber();
    expect(hub.subscribe("s-none", subscriber)).toBeNull();
    expect(hub.getSnapshot("s-none")).toBeNull();
  });
});

describe("RunHub 订阅者隔离与状态摘要", () => {
  it("一个订阅者发送抛错只摘它自己，其余订阅者继续收到帧", () => {
    const hub = new RunHub();
    startHub(hub, "s-a", "run-a");
    try {
      let calls = 0;
      const broken: RunSubscriber = {
        send: () => {
          calls += 1;
          if (calls > 1) throw new Error("订阅者坏了");
        },
      };
      const good = collectSubscriber();
      // broken 第一次（snapshot）成功，第二次开始抛错
      hub.subscribe("s-a", broken);
      hub.subscribe("s-a", good.subscriber);

      expect(() =>
        hub.publish("run-a", eventFrame(userMessage("一"))),
      ).not.toThrow();
      expect(() =>
        hub.publish("run-a", eventFrame(userMessage("二"))),
      ).not.toThrow();
      expect(
        good.frames.filter((frame) => frame.type === "event"),
      ).toHaveLength(2);
    } finally {
      hub.finish("run-a", "done");
    }
  });

  it("等待审批 / 等待回答进入 active 摘要的 phase", () => {
    const hub = new RunHub();
    startHub(hub, "s-approval", "run-approval");
    startHub(hub, "s-ask", "run-ask");
    const timer = setTimeout(() => {}, 60_000);
    toolApprovals.set("t1", {
      toolName: "write_file",
      sessionId: "s-test",
      allowForSession: true,
      resolve: () => {},
      timer,
    });
    userAnswers.set("a1", { resolve: () => {} });
    try {
      hub.publish("run-approval", {
        type: "tool_permission_request",
        toolCallId: "t1",
        toolName: "write_file",
        args: {},
      });
      hub.publish("run-ask", {
        type: "ask_user_request",
        toolCallId: "a1",
        questions: [{ question: "继续吗？" }],
      });
      const phases = Object.fromEntries(
        hub.listActive().map((run) => [run.sessionId, run.phase]),
      );
      expect(phases).toEqual({
        "s-approval": "waiting-approval",
        "s-ask": "waiting-ask",
      });
    } finally {
      toolApprovals.delete("t1");
      userAnswers.delete("a1");
      clearTimeout(timer);
      hub.finish("run-approval", "done");
      hub.finish("run-ask", "done");
    }
  });

  it("挂起表里已没有的审批 / 提问：新快照不带旧卡，侧栏阶段回到 running", () => {
    const hub = new RunHub();
    startHub(hub, "s-a", "run-a");
    const timer = setTimeout(() => {}, 60_000);
    toolApprovals.set("t-resolved", {
      toolName: "write_file",
      sessionId: "s-test",
      allowForSession: true,
      resolve: () => {},
      timer,
    });
    userAnswers.set("a-resolved", { resolve: () => {} });
    try {
      hub.publish("run-a", {
        type: "tool_permission_request",
        toolCallId: "t-resolved",
        toolName: "write_file",
        args: {},
      });
      hub.publish("run-a", {
        type: "ask_user_request",
        toolCallId: "a-resolved",
        questions: [{ question: "继续吗？" }],
      });
      const waiting = hub.getSnapshot("s-a");
      expect(waiting?.draft.pendingApproval?.toolCallId).toBe("t-resolved");
      expect(waiting?.draft.pendingAsk?.toolCallId).toBe("a-resolved");

      // 用户已批准 / 已回答：挂起表删了，但服务端草稿里还没有新帧来清字段。
      toolApprovals.delete("t-resolved");
      userAnswers.delete("a-resolved");

      const snapshot = hub.getSnapshot("s-a");
      expect(snapshot?.draft.pendingApproval).toBeNull();
      expect(snapshot?.draft.pendingAsk).toBeNull();
      expect(hub.listActive()[0]?.phase).toBe("running");

      const late = collectSubscriber();
      hub.subscribe("s-a", late.subscriber);
      const first = late.frames[0];
      expect(first.type).toBe("snapshot");
      if (first.type === "snapshot") {
        expect(first.run.draft.pendingApproval).toBeNull();
        expect(first.run.draft.pendingAsk).toBeNull();
      }
    } finally {
      toolApprovals.delete("t-resolved");
      userAnswers.delete("a-resolved");
      clearTimeout(timer);
      hub.finish("run-a", "done");
    }
  });

  it("已连着的订阅者：审批在别处结束后，下一帧前先收到去卡快照（且只发一次）", () => {
    const hub = new RunHub();
    startHub(hub, "s-a", "run-a");
    const timer = setTimeout(() => {}, 60_000);
    // 真实会发生：同一会话可能在两个标签页打开。A 标签点「允许」后服务端
    // 删掉挂起项，但 B 标签的原 SSE 还连着，不会自己知道审批已结束。
    toolApprovals.set("t-other-tab", {
      toolName: "bash",
      sessionId: "s-test",
      allowForSession: true,
      resolve: () => {},
      timer,
    });
    try {
      hub.publish("run-a", {
        type: "tool_permission_request",
        toolCallId: "t-other-tab",
        toolName: "bash",
        args: { command: "echo hi" },
      });
      const { frames, subscriber } = collectSubscriber();
      hub.subscribe("s-a", subscriber);
      expect(frames).toHaveLength(1);
      expect(frames[0].type).toBe("snapshot");
      if (frames[0].type === "snapshot") {
        expect(frames[0].run.draft.pendingApproval?.toolCallId).toBe(
          "t-other-tab",
        );
      }

      toolApprovals.delete("t-other-tab");
      hub.publish("run-a", eventFrame(userMessage("审批已过，继续")));

      expect(frames.map((frame) => frame.type)).toEqual([
        "snapshot", // 订阅时的初始快照（还带着审批）
        "snapshot", // 发现挂起表已清 → 先通知去卡
        "event", // 再照常发这一帧
      ]);
      const cleared = frames[1];
      if (cleared.type === "snapshot") {
        expect(cleared.run.draft.pendingApproval).toBeNull();
        expect(cleared.run.draft.messages).toEqual([]);
      }

      // 后续帧不再重复发快照
      hub.publish("run-a", eventFrame(userMessage("后续")));
      expect(frames.map((frame) => frame.type)).toEqual([
        "snapshot",
        "snapshot",
        "event",
        "event",
      ]);
    } finally {
      toolApprovals.delete("t-other-tab");
      clearTimeout(timer);
      hub.finish("run-a", "done");
    }
  });
});

describe("RunHub 收尾与最近结局", () => {
  it("finish：关闭订阅者、活跃表移除、记最近结局；过 TTL 后清掉", () => {
    let now = 1_000;
    const hub = new RunHub({ now: () => now, recentTtlMs: 500 });
    startHub(hub, "s-a", "run-a");
    let closed = false;
    const { subscriber } = collectSubscriber();
    hub.subscribe("s-a", { ...subscriber, close: () => (closed = true) });

    expect(hub.finish("run-a", "done")).toBe(true);
    expect(closed).toBe(true);
    expect(hub.hasActive("s-a")).toBe(false);
    expect(hub.finish("run-a", "done")).toBe(false); // 幂等：第二次 no-op

    expect(hub.runningSnapshot().recent).toEqual([
      { sessionId: "s-a", runId: "run-a", outcome: "done", endedAt: 1_000 },
    ]);

    now = 1_501;
    expect(hub.runningSnapshot().recent).toEqual([]);
  });
});
