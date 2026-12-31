import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRunStoreRuntimeForTests, useRunStore } from "./index";

const encoder = new TextEncoder();

function sse(frames: unknown[], delayMs = 0): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        if (delayMs > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, delayMs);
          });
        }
        for (const frame of frames) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(frame)}\n\n`),
          );
        }
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

type ControlledSse = {
  response: Response;
  send: (frame: unknown) => void;
  close: () => void;
};

/** 可控流：测试自己决定什么时候推帧 / 关流；signal abort 时像真 fetch 一样断流 */
function controlledSse(signal?: AbortSignal): ControlledSse {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      signal?.addEventListener(
        "abort",
        () => {
          try {
            controller.error(new DOMException("流已被中止", "AbortError"));
          } catch {
            // 已关流：什么也不做
          }
        },
        { once: true },
      );
    },
  });
  return {
    response: new Response(stream, {
      headers: { "Content-Type": "text/event-stream" },
    }),
    send(frame) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
    },
    close() {
      controller.close();
    },
  };
}

function page(sessionId: string, messages: unknown[] = []) {
  return {
    sessionId,
    messages,
    nextCursor: null,
    version: "v1",
  };
}

const emptyReadouts = {
  stats: { turns: 0, tools: 0, tokens: 0 },
  todos: [],
  contextPressure: undefined,
  version: "v1",
};

const userMessage = {
  role: "user",
  content: [{ type: "text", text: "hi" }],
  timestamp: 1,
};

function snapshot(sessionId: string) {
  return {
    type: "snapshot",
    run: {
      runId: "r1",
      sessionId,
      model: "m",
      startedAt: 1,
      baseMessageCount: 0,
      draft: {
        messages: [],
        loading: true,
        error: "",
        runId: "r1",
        model: "m",
        stats: { turns: 0, tools: 0, tokens: 0 },
        pendingApproval: null,
        pendingAsk: null,
        toolOutputs: {},
        todos: [],
        compacting: false,
        contextPressure: undefined,
        lastOutcome: "none",
      },
    },
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

let activeRunStream: ControlledSse | null = null;
let attachProbe: { aborted: () => boolean } | null = null;
let messagesRequests: string[] = [];

async function mockMessages(url: URL): Promise<Response> {
  const id = url.searchParams.get("sessionId") ?? "";
  messagesRequests.push(id);
  if (id === "A") {
    await sleep(30);
    return Response.json(page("A"));
  }
  if (id === "B") {
    await sleep(60);
    return Response.json(page("B", [userMessage]));
  }
  // 第二条用例里「桶被删后重发」的会话：服务端已有一条消息
  return Response.json(page(id, [userMessage]));
}

function mockRunStream(url: URL, init?: RequestInit): Response {
  const id = url.searchParams.get("sessionId") ?? "";
  if (id === "stream-S") {
    const stream = controlledSse(init?.signal ?? undefined);
    attachProbe = { aborted: () => init?.signal?.aborted === true };
    return stream.response;
  }
  return sse([{ type: "idle" }]);
}

function mockChatPost(init?: RequestInit): Response {
  const body = JSON.parse(String(init?.body ?? "{}")) as {
    sessionId?: string;
  };
  const sessionId = body.sessionId ?? "default";
  if (sessionId === "stream-A") {
    activeRunStream = controlledSse(init?.signal ?? undefined);
    return activeRunStream.response;
  }
  return sse(
    [
      snapshot(sessionId),
      {
        type: "event",
        event: { type: "message_start", message: userMessage },
      },
      {
        type: "event",
        event: { type: "message_end", message: userMessage },
      },
      { type: "done", runId: "r1", ...emptyReadouts },
    ],
    10,
  );
}

async function fakeFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const raw = String(input);
  const url = new URL(raw, "http://localhost");
  if (url.pathname === "/api/chat/messages") return mockMessages(url);
  if (url.pathname === "/api/chat/readouts") {
    await sleep(5);
    return Response.json(emptyReadouts);
  }
  if (url.pathname === "/api/chat/run/stream") {
    return mockRunStream(url, init);
  }
  if (url.pathname === "/api/chat" && init?.method === "POST") {
    return mockChatPost(init);
  }
  throw new Error(`unexpected fetch ${raw}`);
}

beforeEach(() => {
  resetRunStoreRuntimeForTests();
  activeRunStream = null;
  attachProbe = null;
  messagesRequests = [];
  useRunStore.setState({
    runs: {},
    reading: {},
    runStarted: {},
    runningActive: [],
    runningRecent: [],
    remoteUnread: {},
    remoteRead: {},
  });
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("switching sessions while hydrate is in flight", () => {
  // 真实场景：上一条会话 A 的历史请求（GET /api/chat/messages）还在路上，
  // 用户已经切到新会话 B。C165 之前，A 的响应晚到时 syncHistoryCache 会回收
  // 「不在缓存里的桶」——B 刚由 hydrate 建出来、还没进缓存，于是被误删。
  // C165 之后：晚到的 A 只写 A 自己的桶，B 的桶谁也不能删。这个夹具继续守着
  // 「两个桶都在、B 能正常发消息」。
  // 两个延迟（A 先到、B 后到）就是复现这个「晚到的上一条历史」的夹具。
  it("keeps the new session bucket and shows a message sent to it", async () => {
    const store = useRunStore.getState();
    const hydratingA = store.hydrateIfMissing("A");
    const hydratingB = store.hydrateIfMissing("B");
    await Promise.all([hydratingA, hydratingB]);
    expect(useRunStore.getState().runs.B).toBeTruthy();

    await store.startRun("B", "hi");
    await sleep(40);
    const run = useRunStore.getState().runs.B;
    expect(run).toBeTruthy();
    expect(
      (run?.messages.length ?? 0) > 0 || (run?.historyMessages.length ?? 0) > 0,
    ).toBe(true);
  });

  it("发消息时桶不在（被误删）也要自建桶，不能让 run 静默消失", async () => {
    const store = useRunStore.getState();
    expect(store.runs.ghost).toBeUndefined();
    await store.startRun("ghost", "hi");
    await sleep(40);
    const run = useRunStore.getState().runs.ghost;
    expect(run).toBeTruthy();
    expect(
      (run?.messages.length ?? 0) > 0 || (run?.historyMessages.length ?? 0) > 0,
    ).toBe(true);
  });
});

describe("C165 —— 切走不拆状态、写入只认自己的会话", () => {
  it("A 在后台继续收帧到 done；切走时草稿 / loading / 挂起审批都在；B 不受影响", async () => {
    const store = useRunStore.getState();
    store.noteViewingSession("stream-A");
    const started = store.startRun("stream-A", "hi");
    await sleep(10);
    expect(activeRunStream).toBeTruthy();

    // 用户切到 B 并打开它的历史 —— A 没被 abort，桶也没被清
    store.noteViewingSession("B");
    await store.hydrateIfMissing("B");
    await sleep(15); // 等 B 的独立读数落完，后面的断言只盯 A 的帧有没有串过来
    const bBefore = useRunStore.getState().runs.B;

    activeRunStream!.send({
      type: "event",
      event: { type: "message_start", message: userMessage },
    });
    await sleep(5);
    let a = useRunStore.getState().runs["stream-A"];
    expect(a.loading).toBe(true);
    expect(a.messages).toHaveLength(1);

    // 审批请求在「正在看 B」时到达：只挂在 A 的桶上
    activeRunStream!.send({
      type: "tool_permission_request",
      toolCallId: "approve-1",
      toolName: "bash",
      args: {},
    });
    await sleep(5);
    a = useRunStore.getState().runs["stream-A"];
    expect(a.pendingApproval).not.toBeNull();
    expect(useRunStore.getState().runs.B.pendingApproval).toBeNull();

    activeRunStream!.send({ type: "done", runId: "r1", ...emptyReadouts });
    activeRunStream!.close();
    await started;
    await sleep(30);

    a = useRunStore.getState().runs["stream-A"];
    expect(a.loading).toBe(false);
    expect(a.messages).toHaveLength(0); // refreshAfterDone 用历史权威替换草稿
    expect(a.historyMessages.length).toBeGreaterThan(0);
    const bAfter = useRunStore.getState().runs.B;
    expect(bAfter.historyMessages).toEqual(bBefore.historyMessages);
    expect(bAfter.messages).toEqual(bBefore.messages);
    expect(bAfter.loading).toBe(false);

    // 切回 A：桶还在 → hydrateIfMissing 不再重拉历史
    const before = messagesRequests.filter((id) => id === "stream-A").length;
    await store.hydrateIfMissing("stream-A");
    expect(messagesRequests.filter((id) => id === "stream-A")).toHaveLength(
      before,
    );
  });

  it("A 的历史响应晚到时只写 A 的桶；B 的桶照常保留自己的历史", async () => {
    const store = useRunStore.getState();
    store.noteViewingSession("B");
    const hydratingA = store.hydrateIfMissing("A");
    const hydratingB = store.hydrateIfMissing("B");
    await Promise.all([hydratingA, hydratingB]);

    const runs = useRunStore.getState().runs;
    expect(runs.A.historyVersion).toBe("v1");
    expect(runs.B.historyVersion).toBe("v1");
    expect(runs.B.historyMessages).toHaveLength(1);
    expect(runs.A.historyLoading).toBe(false);
    expect(runs.B.historyLoading).toBe(false);

    const before = messagesRequests.filter((id) => id === "A").length;
    await store.hydrateIfMissing("A");
    expect(messagesRequests.filter((id) => id === "A")).toHaveLength(before);
  });

  it("切回已加载的空闲会话：attach 收到 idle 不重拉历史", async () => {
    const store = useRunStore.getState();
    store.noteViewingSession("idle-s");
    await store.hydrateIfMissing("idle-s");
    const before = messagesRequests.filter((id) => id === "idle-s").length;

    await store.attachRunStream("idle-s");
    await sleep(10);
    expect(messagesRequests.filter((id) => id === "idle-s").length).toBe(
      before,
    );
  });

  it("startRun 先断掉同一会话之前 attach 的流：同一会话只留一条", async () => {
    const store = useRunStore.getState();
    const attaching = store.attachRunStream("stream-S");
    await sleep(10);
    expect(attachProbe).toBeTruthy();
    expect(attachProbe!.aborted()).toBe(false);

    await store.startRun("stream-S", "hi");
    await attaching;
    expect(attachProbe!.aborted()).toBe(true);
    await sleep(20);

    const run = useRunStore.getState().runs["stream-S"];
    expect(run).toBeTruthy();
    expect(run.loading).toBe(false);
    expect(run.lastOutcome).toBe("done");
  });
});

describe("C165 —— 只淘汰空闲且非当前的整只桶", () => {
  it("第 5 个空桶进来时淘汰最久没看的空闲非当前桶；被淘汰的桶下次打开会重拉历史", async () => {
    const store = useRunStore.getState();
    for (const id of ["lru-1", "lru-2", "lru-3", "lru-4", "lru-5"]) {
      store.noteViewingSession(id);
      await store.hydrateIfMissing(id);
    }
    expect(Object.keys(useRunStore.getState().runs).sort()).toEqual([
      "lru-2",
      "lru-3",
      "lru-4",
      "lru-5",
    ]);

    const before = messagesRequests.filter((id) => id === "lru-1").length;
    store.noteViewingSession("lru-1");
    await store.hydrateIfMissing("lru-1");
    expect(messagesRequests.filter((id) => id === "lru-1").length).toBe(
      before + 1,
    );
  });

  it("当前会话永不淘汰：即使连着打开 5 个其它空桶也留着它", async () => {
    const store = useRunStore.getState();
    await store.hydrateIfMissing("cur");
    for (const id of ["b", "c", "d", "e"]) {
      store.noteViewingSession("cur");
      await store.hydrateIfMissing(id);
    }
    const runs = useRunStore.getState().runs;
    expect(runs.cur).toBeTruthy();
    expect(Object.keys(runs)).toHaveLength(4);
    expect(runs.b).toBeUndefined();
  });
});
