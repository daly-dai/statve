// @vitest-environment jsdom
// ============================================================
// use-approval-mode 测试（C165）：按会话缓存 + 每会话自己的 revision
// ============================================================

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getApprovalMode: vi.fn(),
  setApprovalMode: vi.fn(),
  revokeAllowedTool: vi.fn(),
}));
const messageMocks = vi.hoisted(() => ({
  error: vi.fn(),
}));
vi.mock("@/app/services/chat", () => mocks);
vi.mock("@/app/components/ui/message", () => ({ message: messageMocks }));

import { useApprovalMode } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof useApprovalMode>;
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
  const value = useApprovalMode(sessionId, async () => {});
  useEffect(() => {
    remember(value);
  }, [value]);
  return null;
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
  mocks.getApprovalMode.mockReset();
  mocks.setApprovalMode.mockReset();
  mocks.revokeAllowedTool.mockReset();
  messageMocks.error.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function mount(sessionId: string): Promise<void> {
  await act(async () => {
    root.render(<Harness sessionId={sessionId} />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

async function switchTo(sessionId: string): Promise<void> {
  await act(async () => {
    root.render(<Harness sessionId={sessionId} />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useApprovalMode（C165）", () => {
  it("已有缓存的会话切回不重发 GET，直接显示自己的那份", async () => {
    mocks.getApprovalMode.mockImplementation((id: string) =>
      Promise.resolve(
        id === "s_a"
          ? { mode: "full", allowedTools: ["bash"] }
          : { mode: "bypass", allowedTools: [] },
      ),
    );
    await mount("s_a");
    expect(mocks.getApprovalMode).toHaveBeenCalledWith("s_a");
    expect(api().mode).toBe("full");
    expect(api().allowedTools).toEqual(["bash"]);

    await switchTo("s_b");
    expect(mocks.getApprovalMode).toHaveBeenCalledWith("s_b");
    expect(api().mode).toBe("bypass");

    await switchTo("s_a");
    expect(mocks.getApprovalMode).toHaveBeenCalledTimes(2);
    expect(api().mode).toBe("full");
    expect(api().allowedTools).toEqual(["bash"]);
  });

  it("A 的慢响应在 B 下回来后写进 A；B 仍显示自己的值，切回 A 也不再 GET", async () => {
    const slowA = deferred<{ mode: string; allowedTools: string[] }>();
    mocks.getApprovalMode.mockImplementation((id: string) =>
      id === "s_a"
        ? slowA.promise
        : Promise.resolve({ mode: "bypass", allowedTools: [] }),
    );
    await mount("s_a");
    await switchTo("s_b");
    expect(api().mode).toBe("bypass");

    await act(async () => {
      slowA.resolve({ mode: "full", allowedTools: ["bash"] });
      await Promise.resolve();
      await Promise.resolve();
    });
    // B 还没被 A 的慢响应改动
    expect(api().mode).toBe("bypass");

    await switchTo("s_a");
    expect(mocks.getApprovalMode).toHaveBeenCalledTimes(2);
    expect(api().mode).toBe("full");
    expect(api().allowedTools).toEqual(["bash"]);
  });

  it("同一会话内：慢的旧 GET 不能盖掉刚写入的新模式", async () => {
    const slowGet = deferred<{ mode: string; allowedTools: string[] }>();
    mocks.getApprovalMode.mockReturnValue(slowGet.promise);
    mocks.setApprovalMode.mockResolvedValue({
      ok: true,
      mode: "full",
      allowedTools: [],
    });
    await mount("s_a");

    await act(async () => {
      api().onChange("full");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api().mode).toBe("full");

    await act(async () => {
      slowGet.resolve({ mode: "suggest", allowedTools: [] });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api().mode).toBe("full");
  });

  it("别的会话的快照落地，不会让正在等待的当前会话重发 GET", async () => {
    const slowA = deferred<{ mode: string; allowedTools: string[] }>();
    const slowB = deferred<{ mode: string; allowedTools: string[] }>();
    mocks.getApprovalMode.mockImplementation((id: string) =>
      id === "s_a" ? slowA.promise : slowB.promise,
    );
    await mount("s_a");
    await switchTo("s_b");
    await act(async () => {
      slowA.resolve({ mode: "full", allowedTools: [] });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      mocks.getApprovalMode.mock.calls.filter(([id]) => id === "s_b"),
    ).toHaveLength(1);

    await act(async () => {
      slowB.resolve({ mode: "bypass", allowedTools: [] });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api().mode).toBe("bypass");
  });

  it("切换权限模式失败：走 message.error，不把失败原因塞进页面红条", async () => {
    mocks.getApprovalMode.mockResolvedValue({
      mode: "suggest",
      allowedTools: [],
    });
    mocks.setApprovalMode.mockRejectedValue(new Error("磁盘只读"));
    await mount("s_a");

    await act(async () => {
      api().onChange("full");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(messageMocks.error).toHaveBeenCalledWith(
      "切换权限模式失败：磁盘只读",
    );
    expect(api().mode).toBe("suggest");
  });
});
