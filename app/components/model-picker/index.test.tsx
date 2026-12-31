// @vitest-environment jsdom
// ============================================================
// model-picker 测试（C165）：模型清单按会话缓存、配置刷新号整体失效
// ============================================================

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelsPickerDto } from "@/app/services/models/types";

const mocks = vi.hoisted(() => ({
  getModelsPicker: vi.fn(),
  setSessionModel: vi.fn(),
  setSessionReasoning: vi.fn(),
}));
vi.mock("@/app/services/models", () => mocks);

import { ModelPicker } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function dto(sessionId: string): ModelsPickerDto {
  const modelId = `model-${sessionId}`;
  return {
    groups: [
      {
        provider: "p",
        providerName: "Provider",
        kind: "builtin",
        models: [
          {
            id: modelId,
            name: `Model ${sessionId}`,
            contextWindow: 128_000,
            maxTokens: 8_192,
          },
        ],
      },
    ],
    current: {
      provider: "p",
      model: modelId,
      providerName: "Provider",
      modelName: `Model ${sessionId}`,
      contextWindow: 128_000,
      available: true,
      kind: "builtin",
    },
    mockMode: false,
    reasoning: { current: "off", options: ["off", "low", "medium"] },
  };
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
  mocks.getModelsPicker.mockReset();
  mocks.setSessionModel.mockReset();
  mocks.setSessionReasoning.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(props: {
  sessionId: string;
  refreshToken?: number;
  onCurrentChange?: (current: ModelsPickerDto["current"]) => void;
}): Promise<void> {
  await act(async () => {
    root.render(
      <ModelPicker
        sessionId={props.sessionId}
        refreshToken={props.refreshToken}
        disabled={false}
        onCurrentChange={props.onCurrentChange}
      />,
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("ModelPicker（C165）", () => {
  it("切回同一配置刷新号下已取过的会话不重发 /api/models，立即显示缓存的模型名", async () => {
    mocks.getModelsPicker.mockImplementation((id: string) =>
      Promise.resolve(dto(id)),
    );
    await render({ sessionId: "s_a" });
    expect(mocks.getModelsPicker).toHaveBeenCalledWith("s_a");
    expect(container.textContent).toContain("Model s_a");

    await render({ sessionId: "s_b" });
    expect(mocks.getModelsPicker).toHaveBeenCalledWith("s_b");
    expect(container.textContent).toContain("Model s_b");

    await render({ sessionId: "s_a" });
    expect(
      mocks.getModelsPicker.mock.calls.filter(([id]) => id === "s_a"),
    ).toHaveLength(1);
    expect(mocks.getModelsPicker).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Model s_a");
  });

  it("refreshToken 变化：整体失效，当前与之后切到的会话都重新取", async () => {
    mocks.getModelsPicker.mockImplementation((id: string) =>
      Promise.resolve(dto(id)),
    );
    await render({ sessionId: "s_a", refreshToken: 0 });
    await render({ sessionId: "s_b", refreshToken: 0 });
    expect(mocks.getModelsPicker).toHaveBeenCalledTimes(2);

    await render({ sessionId: "s_a", refreshToken: 1 });
    expect(
      mocks.getModelsPicker.mock.calls.filter(([id]) => id === "s_a"),
    ).toHaveLength(2);

    await render({ sessionId: "s_b", refreshToken: 1 });
    expect(
      mocks.getModelsPicker.mock.calls.filter(([id]) => id === "s_b"),
    ).toHaveLength(2);
  });

  it("A 的慢响应在 B 下回来只写 A 的缓存，不回填当前页面；切回 A 有缓存不再取", async () => {
    const slowA = deferred<ModelsPickerDto>();
    mocks.getModelsPicker.mockImplementation((id: string) =>
      id === "s_a" ? slowA.promise : Promise.resolve(dto(id)),
    );
    const onCurrentChange = vi.fn();
    await render({ sessionId: "s_a", onCurrentChange });
    await render({ sessionId: "s_b", onCurrentChange });
    expect(onCurrentChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ modelName: "Model s_b" }),
    );

    await act(async () => {
      slowA.resolve(dto("s_a"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onCurrentChange).not.toHaveBeenCalledWith(
      expect.objectContaining({ modelName: "Model s_a" }),
    );

    await render({ sessionId: "s_a", onCurrentChange });
    expect(
      mocks.getModelsPicker.mock.calls.filter(([id]) => id === "s_a"),
    ).toHaveLength(1);
    expect(onCurrentChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ modelName: "Model s_a" }),
    );
  });
});
