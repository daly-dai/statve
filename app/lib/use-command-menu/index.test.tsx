// @vitest-environment jsdom
// ============================================================
// use-command-menu 测试（C165）：命令快照按会话缓存 + 全局失效号
// ============================================================

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandDescriptor } from "@/lib/commands";

const mocks = vi.hoisted(() => ({
  fetchCommands: vi.fn(),
  downloadSessionFile: vi.fn(),
}));
vi.mock("@/app/services/chat", () => mocks);

import { useCommandMenu } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof useCommandMenu>;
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

type Handlers = {
  onRunCommand: (line: string) => Promise<boolean>;
  onSend: (text: string) => void;
  onError: (message: string) => void;
};

function Harness({
  sessionId,
  handlers,
}: {
  sessionId: string;
  handlers: Handlers;
}) {
  const value = useCommandMenu({
    ...handlers,
    sessionId,
    disabled: false,
  });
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

function command(name: string, source: CommandDescriptor["source"]) {
  return { name, description: `${name} 的描述`, source };
}

let handlers: Handlers;

beforeEach(() => {
  latest = null;
  mocks.fetchCommands.mockReset();
  mocks.downloadSessionFile.mockReset();
  handlers = {
    onRunCommand: vi.fn(async () => true),
    onSend: vi.fn(),
    onError: vi.fn(),
  };
  window.localStorage.clear();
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
    root.render(<Harness sessionId={sessionId} handlers={handlers} />);
  });
  await flush();
}

async function switchTo(sessionId: string): Promise<void> {
  await act(async () => {
    root.render(<Harness sessionId={sessionId} handlers={handlers} />);
  });
  await flush();
}

describe("useCommandMenu —— 按会话缓存命令快照（C165）", () => {
  it("切回同一 epoch 下已取过的会话不重取；refreshCommands 让所有会话失效", async () => {
    mocks.fetchCommands.mockImplementation((id: string) =>
      Promise.resolve({
        commands: [command(id === "s_a" ? "cmd-a" : "cmd-b", "builtin")],
        diagnostics: [],
      }),
    );
    await mount("s_a");
    expect(mocks.fetchCommands).toHaveBeenCalledWith("s_a");
    await switchTo("s_b");
    expect(mocks.fetchCommands).toHaveBeenCalledWith("s_b");
    const calls = mocks.fetchCommands.mock.calls.length;

    await switchTo("s_a");
    expect(mocks.fetchCommands.mock.calls.length).toBe(calls);

    await act(async () => {
      api().refreshCommands();
    });
    await flush();
    expect(
      mocks.fetchCommands.mock.calls.filter(([id]) => id === "s_a"),
    ).toHaveLength(2);

    await switchTo("s_b");
    expect(
      mocks.fetchCommands.mock.calls.filter(([id]) => id === "s_b"),
    ).toHaveLength(2);
  });

  it("A 的慢响应在 B 下回来：只写 A 的缓存，B 不把 A 的技能当成自己的", async () => {
    const slowA = deferred<{
      commands: CommandDescriptor[];
      diagnostics: [];
    }>();
    const slowB = deferred<{
      commands: CommandDescriptor[];
      diagnostics: [];
    }>();
    mocks.fetchCommands.mockImplementation((id: string) =>
      id === "s_a" ? slowA.promise : slowB.promise,
    );
    await mount("s_a");
    await switchTo("s_b");

    await act(async () => {
      slowA.resolve({
        commands: [command("ghost", "skill")],
        diagnostics: [],
      });
    });
    await flush();

    // B 的命令快照还没回来 → 前端校验必须跳过，交给后端判（不是按 A 的名单）
    await act(async () => {
      api().handleInputChange("/ghost hi", "/ghost hi".length);
    });
    await act(async () => {
      api().submit();
    });
    expect(handlers.onRunCommand).toHaveBeenCalledWith("/ghost hi");
    expect(handlers.onSend).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
  });
});

describe("useCommandMenu —— /clear 二次确认（C167）", () => {
  beforeEach(() => {
    // 命令快照里要有 clear：submit 的前端白名单校验会先跑，未知命令到不了确认这一步
    mocks.fetchCommands.mockResolvedValue({
      commands: [command("clear", "builtin")],
      diagnostics: [],
    });
  });

  it("手打 /clear 回车：先停在确认态，不执行、不清草稿；取消保留，确认才执行", async () => {
    await mount("s_a");
    await act(async () => {
      api().handleInputChange("/clear", "/clear".length);
    });
    await act(async () => {
      api().submit();
    });

    expect(api().pendingClear?.line).toBe("/clear");
    expect(handlers.onRunCommand).not.toHaveBeenCalled();
    expect(api().input).toBe("/clear");

    await act(async () => {
      api().cancelClear();
    });
    expect(api().pendingClear).toBeNull();
    expect(api().input).toBe("/clear");
    expect(handlers.onRunCommand).not.toHaveBeenCalled();

    await act(async () => {
      api().submit();
    });
    await act(async () => {
      api().confirmClear();
    });
    expect(handlers.onRunCommand).toHaveBeenCalledWith("/clear");
    expect(api().input).toBe("");
  });

  it("命令面板选中 /clear 也先弹确认，不直接执行", async () => {
    mocks.fetchCommands.mockResolvedValue({
      commands: [command("clear", "builtin")],
      diagnostics: [],
    });
    await mount("s_a");

    await act(async () => {
      api().panel.pick({
        id: "/clear",
        label: "/clear",
        kind: "command",
        payload: "clear",
      });
    });

    expect(api().pendingClear?.line).toBe("/clear");
    expect(handlers.onRunCommand).not.toHaveBeenCalled();
  });

  it("切到别的会话后待确认自动失效，不会清空错的那条会话", async () => {
    await mount("s_a");
    await act(async () => {
      api().handleInputChange("/clear", "/clear".length);
    });
    await act(async () => {
      api().submit();
    });
    expect(api().pendingClear).not.toBeNull();

    await switchTo("s_b");
    expect(api().pendingClear).toBeNull();
    expect(handlers.onRunCommand).not.toHaveBeenCalled();

    await switchTo("s_a");
    expect(api().pendingClear).toBeNull();
    expect(handlers.onRunCommand).not.toHaveBeenCalled();
  });
});
