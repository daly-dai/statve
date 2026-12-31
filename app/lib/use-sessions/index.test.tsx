// @vitest-environment jsdom
// ============================================================
// use-sessions/index.test.tsx —— 新建会话时的切换时机（2026-12-30）
// ============================================================
// 为什么测这一条：新建会话的抖动有一半来自「currentId 先切、会话列表后回来」——
// 当前会话会短暂指到列表里还不存在的 id，靠它反查的「工作空间名」随之消失。
// 这里把列表刷新的返回挂起，逼出那段时间，断言 currentId 仍停在旧会话。

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CreateSessionResult,
  SessionListResult,
} from "@/app/services/sessions/types";

const mocks = vi.hoisted(() => ({
  listSessions: vi.fn(),
  createSession: vi.fn(),
  discardEmptySession: vi.fn(),
  renameSession: vi.fn(),
  removeSession: vi.fn(),
}));
const messageMocks = vi.hoisted(() => ({
  error: vi.fn(),
}));
vi.mock("@/app/services/sessions", () => mocks);
vi.mock("@/app/components/ui/message", () => ({ message: messageMocks }));

import { useSessions } from ".";
import { resetRunStoreRuntimeForTests, useRunStore } from "@/app/lib/run-store";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof useSessions>;

let container: HTMLDivElement;
let root: Root;
let latest: Api | null = null;

function remember(value: Api): void {
  latest = value;
}

function Harness({ onReady }: { onReady: (value: Api) => void }) {
  const value = useSessions();
  useEffect(() => {
    onReady(value);
  }, [onReady, value]);
  return null;
}

function api(): Api {
  if (!latest) throw new Error("hook 还没渲染");
  return latest;
}

const oldSession = {
  id: "s_old",
  title: "旧会话",
  updatedAt: 1,
  cwd: "C:\\work",
};
const otherSession = {
  id: "s_other",
  title: "另一条会话",
  updatedAt: 3,
  cwd: "C:\\work",
};
const newSession = {
  id: "s_new",
  title: "新会话",
  updatedAt: 2,
  cwd: "C:\\work",
};
const sessionsRoot = "C:\\sessions";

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
  resetRunStoreRuntimeForTests();
  latest = null;
  mocks.listSessions.mockReset();
  mocks.createSession.mockReset();
  mocks.discardEmptySession.mockReset();
  mocks.renameSession.mockReset();
  mocks.removeSession.mockReset();
  messageMocks.error.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.history.replaceState(null, "", "/");
});

async function mountWith(sessions: (typeof oldSession)[]): Promise<void> {
  mocks.listSessions.mockResolvedValueOnce({
    sessions,
    sessionsRoot,
  } satisfies SessionListResult);
  await act(async () => {
    root.render(<Harness onReady={remember} />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useSessions().create —— 列表里先有它，再切 currentId", () => {
  it("列表刷新还没回来时，currentId 仍停在旧会话；列表带上新会话后才切", async () => {
    let releaseList!: (value: SessionListResult) => void;
    const refreshed = new Promise<SessionListResult>((resolve) => {
      releaseList = resolve;
    });
    await mountWith([oldSession]);
    expect(api().currentId).toBe("s_old");
    mocks.listSessions.mockReturnValueOnce(refreshed);
    mocks.createSession.mockResolvedValue({
      id: "s_new",
    } satisfies CreateSessionResult);

    let created!: Promise<string>;
    await act(async () => {
      created = api().create("w1");
      await Promise.resolve();
      await Promise.resolve();
    });
    // 修复前这里是 s_new —— 列表里还没有它，页面反查不到工作空间名
    expect(api().currentId).toBe("s_old");
    expect(api().sessions.map((session) => session.id)).toEqual(["s_old"]);
    expect(mocks.createSession).toHaveBeenCalledWith({ workspaceId: "w1" });

    await act(async () => {
      releaseList({
        sessions: [newSession, oldSession],
        sessionsRoot,
      });
      expect(await created).toBe("s_new");
    });
    expect(api().currentId).toBe("s_new");
    expect(api().sessions.map((session) => session.id)).toEqual([
      "s_new",
      "s_old",
    ]);
  });

  it("创建期间用户切到别的会话：不拉回新会话，并把刚建的空会话删掉", async () => {
    await mountWith([oldSession, otherSession]);
    expect(api().currentId).toBe("s_old");
    const refreshed = deferred<SessionListResult>();
    mocks.listSessions.mockReturnValueOnce(refreshed.promise);
    mocks.createSession.mockResolvedValue({
      id: "s_new",
    } satisfies CreateSessionResult);
    mocks.discardEmptySession.mockResolvedValue({ ok: true, deleted: true });

    let created!: Promise<string>;
    await act(async () => {
      created = api().create("w1");
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      api().select("s_other");
    });
    expect(api().currentId).toBe("s_other");

    let result: string | undefined;
    await act(async () => {
      refreshed.resolve({
        sessions: [newSession, oldSession, otherSession],
        sessionsRoot,
      });
      result = await created;
    });
    expect(result).toBe("");
    expect(api().currentId).toBe("s_other");
    expect(mocks.discardEmptySession).toHaveBeenCalledWith("s_new");
    expect(api().sessions.map((session) => session.id)).toEqual([
      "s_old",
      "s_other",
    ]);
  });

  it("创建还没完成时再点一次：只发一次 POST", async () => {
    await mountWith([oldSession]);
    const post = deferred<CreateSessionResult>();
    mocks.listSessions.mockResolvedValueOnce({
      sessions: [newSession, oldSession],
      sessionsRoot,
    });
    mocks.createSession.mockReturnValueOnce(post.promise);

    let first!: Promise<string>;
    let second!: Promise<string>;
    await act(async () => {
      first = api().create("w1");
      second = api().create("w1");
    });
    await expect(second).resolves.toBe("");
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    expect(api().currentId).toBe("s_old");

    await act(async () => {
      post.resolve({ id: "s_new" });
      await expect(first).resolves.toBe("s_new");
    });
    expect(api().currentId).toBe("s_new");
  });

  it("删除失败走 message.error，列表里保留那一行", async () => {
    await mountWith([oldSession]);
    mocks.removeSession.mockRejectedValueOnce(new Error("该会话正在运行"));
    let ok: boolean | undefined;
    await act(async () => {
      ok = await api().remove("s_old");
    });
    expect(ok).toBe(false);
    expect(messageMocks.error).toHaveBeenCalledWith(
      "删除会话失败：该会话正在运行",
    );
    expect(api().sessions.map((session) => session.id)).toEqual(["s_old"]);
  });

  it("重命名失败走 message.error，不改本地列表", async () => {
    await mountWith([oldSession]);
    mocks.renameSession.mockRejectedValueOnce(new Error("标题不能为空"));
    let ok: boolean | undefined;
    await act(async () => {
      ok = await api().rename("s_old", "");
    });
    expect(ok).toBe(false);
    expect(messageMocks.error).toHaveBeenCalledWith("重命名失败：标题不能为空");
    expect(api().sessions.map((session) => session.title)).toEqual(["旧会话"]);
  });

  it("每次切换都同步通知 run-store 当前看的是谁（保护它不被淘汰）", async () => {
    const spy = vi.spyOn(useRunStore.getState(), "noteViewingSession");
    await mountWith([oldSession, otherSession]);
    expect(spy).toHaveBeenCalledWith("s_old");
    await act(async () => {
      api().select("s_other");
    });
    expect(spy).toHaveBeenLastCalledWith("s_other");
    await act(async () => {
      window.history.replaceState(null, "", "/?session=s_old");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(spy).toHaveBeenLastCalledWith("s_old");
    spy.mockRestore();
  });
});
