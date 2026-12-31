// @vitest-environment jsdom
// ============================================================
// models-removal/index.test.tsx —— 删除确认的「先弹框、后查使用情况」契约（C158）
// ============================================================
// 为什么是 jsdom：这条交互的关键是时序——点删除后弹框必须先出现，
// 使用情况请求还没回来时确认按钮显示「检查中…」；回来后再更新文案 / 运行中改用 message。
// 用 React 自带 act，不引 @testing-library；使用情况接口用 vi.mock 换成可控的 Promise。
// ============================================================

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelUsageResult } from "@/app/services/models";
import type * as ModelsService from "@/app/services/models";

vi.mock("@/app/services/models", async (importOriginal) => {
  const actual = await importOriginal<typeof ModelsService>();
  return { ...actual, getModelUsage: vi.fn() };
});

vi.mock("@/app/components/ui/message", () => ({
  message: { error: vi.fn() },
}));

import { message } from "@/app/components/ui/message";
import { getModelUsage } from "@/app/services/models";
import { useModelRemoval, type RemovalTarget } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const target: RemovalTarget = {
  kind: "model",
  provider: "deepseek",
  providerName: "DeepSeek",
  modelId: "deepseek-flash",
  modelName: "DeepSeek V4.1 Flash",
};

const EMPTY_USAGE: ModelUsageResult = {
  running: [],
  idle: [],
  defaultModelChange: null,
};

type RequestFn = (
  target: RemovalTarget,
  action?: () => Promise<void>,
) => Promise<void>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let container: HTMLDivElement;
let root: Root | null = null;
let requestFn: RequestFn | null = null;

function Harness({ onReady }: { onReady: (request: RequestFn) => void }) {
  const { request, dialog } = useModelRemoval({
    defaultModelLabelOf: () => "DeepSeek / DeepSeek V4 Pro",
  });
  useEffect(() => {
    onReady(request);
  }, [onReady, request]);
  return <>{dialog}</>;
}

function dialogTitle(): string | null {
  return (
    document.querySelector('[role="dialog"] h2')?.textContent?.trim() ?? null
  );
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
}

async function mount(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<Harness onReady={(request) => (requestFn = request)} />);
  });
}

async function start(
  targetToRemove: RemovalTarget,
  action?: () => Promise<void>,
) {
  await act(async () => {
    void requestFn?.(targetToRemove, action);
  });
}

beforeEach(() => {
  requestFn = null;
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
});

describe("点删除：弹框立即出现，使用情况在后台查", () => {
  it("查询没回来时：弹框和基础文案已经在；确认按钮是「检查中…」禁用", async () => {
    const pending = deferred<ModelUsageResult>();
    vi.mocked(getModelUsage).mockReturnValue(pending.promise);
    await mount();

    await start(target);

    expect(dialogTitle()).toBe("删除模型「DeepSeek V4.1 Flash」？");
    expect(document.body.textContent).toContain(
      "删除后，它会从「DeepSeek」的模型清单里移除。",
    );
    const checking = buttonByText("检查中…");
    expect(checking).toBeDefined();
    expect(checking?.disabled).toBe(true);

    await act(async () => {
      pending.resolve(EMPTY_USAGE);
    });
    const confirm = buttonByText("确认删除");
    expect(confirm).toBeDefined();
    expect(confirm?.disabled).toBe(false);
  });

  it("后台查到运行中的会话：关掉弹框，只用 message.error 提示", async () => {
    const pending = deferred<ModelUsageResult>();
    vi.mocked(getModelUsage).mockReturnValue(pending.promise);
    await mount();

    await start(target);
    await act(async () => {
      pending.resolve({
        ...EMPTY_USAGE,
        running: [{ id: "s1", title: "在跑的会话" }],
      });
    });

    expect(dialogTitle()).toBeNull();
    expect(message.error).toHaveBeenCalledWith(
      "暂时不能删除：有会话正在运行并使用它，请等这些会话结束后再试。",
    );
  });

  it("查询失败：错误留在弹框里，确认按钮禁用（不冒险删）", async () => {
    const pending = deferred<ModelUsageResult>();
    vi.mocked(getModelUsage).mockReturnValue(pending.promise);
    await mount();

    await start(target);
    await act(async () => {
      pending.reject(new Error("boom"));
    });
    // 让 request 的 catch 跑完
    await act(async () => {});

    expect(document.body.textContent).toContain("检查使用情况失败：boom");
    expect(buttonByText("确认删除")?.disabled).toBe(true);
    expect(dialogTitle()).toBe("删除模型「DeepSeek V4.1 Flash」？");
  });

  it("查到历史会话 + 默认模型变更：两句文案都补上；确认后才执行动作", async () => {
    const pending = deferred<ModelUsageResult>();
    vi.mocked(getModelUsage).mockReturnValue(pending.promise);
    const action = vi.fn(async () => {});
    await mount();

    await start(target, action);
    await act(async () => {
      pending.resolve({
        ...EMPTY_USAGE,
        idle: [{ id: "s2", title: "历史会话" }],
        defaultModelChange: {
          from: { provider: "deepseek", model: "deepseek-flash" },
          to: { provider: "deepseek", model: "deepseek-v4-pro" },
        },
      });
    });

    expect(document.body.textContent).toContain(
      "有历史会话使用过它，删除后打开这些会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）。",
    );
    expect(document.body.textContent).toContain(
      "它是当前的默认模型，删除后会自动改用「DeepSeek / DeepSeek V4 Pro」。",
    );
    expect(action).not.toHaveBeenCalled();

    await act(async () => {
      buttonByText("确认删除")?.click();
    });
    expect(action).toHaveBeenCalledTimes(1);
    expect(dialogTitle()).toBeNull();
  });

  it("确认按钮点下去后如果服务端说运行中：关弹框 + message", async () => {
    const pending = deferred<ModelUsageResult>();
    vi.mocked(getModelUsage).mockReturnValue(pending.promise);
    const { ModelsRequestError } = await import("@/app/services/models");
    const action = vi.fn(async () => {
      throw new ModelsRequestError({
        message: "运行中",
        status: 409,
        code: "model_in_use_running",
      });
    });
    await mount();

    await start(target, action);
    await act(async () => {
      pending.resolve(EMPTY_USAGE);
    });
    await act(async () => {
      buttonByText("确认删除")?.click();
    });

    expect(action).toHaveBeenCalledTimes(1);
    expect(dialogTitle()).toBeNull();
    expect(message.error).toHaveBeenCalledWith(
      "暂时不能删除：有会话正在运行并使用它，请等这些会话结束后再试。",
    );
  });

  it("确认删除失败（非运行中）：弹框保留，失败原因走 message.error", async () => {
    const pending = deferred<ModelUsageResult>();
    vi.mocked(getModelUsage).mockReturnValue(pending.promise);
    const action = vi.fn(async () => {
      throw new Error("磁盘只读");
    });
    await mount();

    await start(target, action);
    await act(async () => {
      pending.resolve(EMPTY_USAGE);
    });
    await act(async () => {
      buttonByText("确认删除")?.click();
    });

    expect(action).toHaveBeenCalledTimes(1);
    expect(dialogTitle()).toBe("删除模型「DeepSeek V4.1 Flash」？");
    expect(message.error).toHaveBeenCalledWith("删除失败：磁盘只读");
    expect(document.body.textContent).not.toContain("磁盘只读");
  });
});
