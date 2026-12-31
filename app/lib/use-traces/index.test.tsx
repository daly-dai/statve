// @vitest-environment jsdom
// ============================================================
// use-traces 测试（C165）：结果带 sessionId，不把上一条的轨迹挂到当前会话
// ============================================================

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TraceMeta } from "@/lib/trace";
import type { TraceFold } from "@/app/lib/trace-steps";

const mocks = vi.hoisted(() => ({ fetchTraceView: vi.fn() }));
vi.mock("@/app/services/chat", () => mocks);

import { useTraces, type TracesState } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Api = TracesState;
let container: HTMLDivElement;
let root: Root;
let latest: Api | null = null;

function remember(value: Api): void {
  latest = value;
}
function api(): Api {
  if (!latest) throw new Error("hook 还没渲染");
  return latest;
}

function Harness({ sessionId }: { sessionId: string }) {
  const value = useTraces(sessionId, { enabled: true, live: false });
  useEffect(() => {
    remember(value);
  }, [value]);
  return null;
}

const fold: TraceFold = {
  records: [],
  outline: { turns: [], steps: 0, errors: [] },
};

function meta(sessionId: string): TraceMeta {
  return {
    runId: `run-${sessionId}`,
    model: "m",
    sessionId,
    startedAt: 1,
    completed: true,
    bytes: 10,
  };
}

function view(sessionId: string) {
  return { sessionId, runs: [meta(sessionId)], fold };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  latest = null;
  mocks.fetchTraceView.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(sessionId: string): Promise<void> {
  await act(async () => {
    root.render(<Harness sessionId={sessionId} />);
  });
  await flush();
}

async function switchTo(sessionId: string): Promise<void> {
  await act(async () => {
    root.render(<Harness sessionId={sessionId} />);
  });
  await flush();
}

describe("useTraces（C165）", () => {
  it("A 的慢响应在 B 下回来也不显示；B 的结果回来后才显示 B 的轨迹", async () => {
    const slowA = deferred<ReturnType<typeof view>>();
    const slowB = deferred<ReturnType<typeof view>>();
    mocks.fetchTraceView.mockImplementation((id: string) =>
      id === "s_a" ? slowA.promise : slowB.promise,
    );
    await mount("s_a");
    await switchTo("s_b");
    expect(api().runs).toEqual([]);
    expect(api().loading).toBe(true);

    await act(async () => {
      slowA.resolve(view("s_a"));
    });
    await flush();
    expect(api().runs).toEqual([]);
    expect(api().loading).toBe(true);

    await act(async () => {
      slowB.resolve(view("s_b"));
    });
    await flush();
    expect(api().runs.map((run) => run.sessionId)).toEqual(["s_b"]);
    expect(api().loading).toBe(false);
    expect(api().error).toBeUndefined();
  });

  it("轨迹不做跨会话缓存：切回 A 会重新拉", async () => {
    mocks.fetchTraceView.mockImplementation((id: string) =>
      Promise.resolve(view(id)),
    );
    await mount("s_a");
    await switchTo("s_b");
    await switchTo("s_a");
    expect(
      mocks.fetchTraceView.mock.calls.filter(([id]) => id === "s_a"),
    ).toHaveLength(2);
    expect(
      mocks.fetchTraceView.mock.calls.filter(([id]) => id === "s_b"),
    ).toHaveLength(1);
  });
});
