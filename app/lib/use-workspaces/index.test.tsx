// @vitest-environment jsdom
// ============================================================
// use-workspaces/index.test.tsx —— C167：操作失败统一走 message.error
// ============================================================
// 以前四个动作（新建 / 改名 / 删除 / 打开）共用一个 error 状态，只有新建
// 时选文件夹弹框会读它；其余三个失败实际看不到。这里钉住“失败一定出 message，
// 成功不弹”，返回值语义保持不变。

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
  renameWorkspace: vi.fn(),
  removeWorkspace: vi.fn(),
  openWorkspaceFolder: vi.fn(),
}));
const messageMocks = vi.hoisted(() => ({
  error: vi.fn(),
}));
vi.mock("@/app/services/workspaces", () => mocks);
vi.mock("@/app/components/ui/message", () => ({ message: messageMocks }));

import { useWorkspaces } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof useWorkspaces>;

const workspace = {
  id: "w_1",
  path: "E:\\work-space\\statve",
  title: "statve",
  createdAt: "2026-12-31T00:00:00.000Z",
  updatedAt: "2026-12-31T00:00:00.000Z",
};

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
function Harness() {
  const value = useWorkspaces();
  useEffect(() => {
    remember(value);
  }, [value]);
  return null;
}

async function mount(): Promise<void> {
  await act(async () => {
    root.render(<Harness />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  latest = null;
  vi.clearAllMocks();
  mocks.listWorkspaces.mockResolvedValue({ workspaces: [workspace] });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("useWorkspaces 失败提示（C167）", () => {
  it("新建 / 改名 / 删除 / 打开失败都走 message.error，返回值保持原语义", async () => {
    mocks.createWorkspace.mockRejectedValue(new Error("已登记"));
    mocks.renameWorkspace.mockRejectedValue(new Error("标题不能为空"));
    mocks.removeWorkspace.mockRejectedValue(new Error("还有运行中的会话"));
    mocks.openWorkspaceFolder.mockRejectedValue(new Error("仅支持 Windows"));
    await mount();

    let created: unknown;
    let renamed: unknown;
    let removed: unknown;
    let opened: unknown;
    await act(async () => {
      created = await api().create(workspace.path);
      renamed = await api().rename(workspace.id, "新名字");
      removed = await api().remove(workspace.id);
      opened = await api().open(workspace.id);
    });

    expect(created).toBeNull();
    expect(renamed).toBe(false);
    expect(removed).toBeNull();
    expect(opened).toBe(false);
    expect(messageMocks.error.mock.calls.map(([text]) => text)).toEqual([
      "添加工作空间失败：已登记",
      "重命名工作空间失败：标题不能为空",
      "删除工作空间失败：还有运行中的会话",
      "打开文件夹失败：仅支持 Windows",
    ]);
  });

  it("成功时不弹 message，返回值仍是 workspace / 删除会话数 / true", async () => {
    mocks.createWorkspace.mockResolvedValue({ workspace });
    mocks.renameWorkspace.mockResolvedValue({ workspace });
    mocks.removeWorkspace.mockResolvedValue({ ok: true, deletedSessions: 2 });
    mocks.openWorkspaceFolder.mockResolvedValue({ ok: true });
    await mount();

    let created: unknown;
    let renamed: unknown;
    let removed: unknown;
    let opened: unknown;
    await act(async () => {
      created = await api().create(workspace.path);
      renamed = await api().rename(workspace.id, "新名字");
      removed = await api().remove(workspace.id);
      opened = await api().open(workspace.id);
    });

    expect(created).toEqual(workspace);
    expect(renamed).toBe(true);
    expect(removed).toBe(2);
    expect(opened).toBe(true);
    expect(messageMocks.error).not.toHaveBeenCalled();
  });
});
