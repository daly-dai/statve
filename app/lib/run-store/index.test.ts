import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRunStore } from "./index";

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

beforeEach(() => {
  useRunStore.setState({
    runs: {},
    reading: {},
    runStarted: {},
    runningActive: [],
    runningRecent: [],
    remoteUnread: {},
    remoteRead: {},
    sessionActionError: "",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = String(input);
      const url = new URL(raw, "http://localhost");
      if (url.pathname === "/api/chat/messages") {
        const id = url.searchParams.get("sessionId") ?? "";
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
      if (url.pathname === "/api/chat/readouts") {
        await sleep(5);
        return Response.json(emptyReadouts);
      }
      if (url.pathname === "/api/chat/run/stream") {
        return sse([{ type: "idle" }]);
      }
      if (url.pathname === "/api/chat" && init?.method === "POST") {
        const body = JSON.parse(String(init.body ?? "{}")) as {
          sessionId?: string;
        };
        const sessionId = body.sessionId ?? "default";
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
      throw new Error(`unexpected fetch ${raw}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("switching sessions while hydrate is in flight", () => {
  // 真实场景：上一条会话 A 的历史请求（GET /api/chat/messages）还在路上，
  // 用户已经切到新会话 B；A 的响应晚到后 syncHistoryCache 会回收「不在缓存里
  // 的桶」——B 刚由 hydrate 建出来、还没进缓存，于是被误删。之后 B 的 hydrate
  // 结果也因为桶已不在而丢弃；这时在 B 里发消息，服务端照跑，页面却永远空白。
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
