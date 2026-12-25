// ============================================================
// session-allowed-tools —— 「本次会话允许」名单落盘（C146）
// ============================================================
// 这里 mock 掉会话定位与模型解析，只验 helper 的三件事：
//   ① 加 / 删名单后把完整模型 ref + 新名单交给 store.updateSettings；
//   ② 名单没变时不写快照；找不到会话 / 没有模型时返回失败、不写；
//   ③ 每次都调 createSessionStore（新建 store，不拿运行中的旧 store）。
// 真的「写盘 → 下一次工具读最新 settings」由 lib/session/read 与真机验收覆盖。

import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonlSessionStore } from "@/lib/session";
import { readLatestApprovalState } from "@/lib/session/read";

const mocks = vi.hoisted(() => ({
  createSessionStore: vi.fn(),
  resolveSessionModel: vi.fn(),
}));

vi.mock("../../_pipeline/context", () => ({
  createSessionStore: mocks.createSessionStore,
}));

vi.mock("@/lib/models/runtime", () => ({
  resolveSessionModel: mocks.resolveSessionModel,
}));

import { setAllowedToolForSession } from ".";

const MODEL_REF = { provider: "deepseek", model: "deepseek-flash" };

type FakeSettings = {
  allowedTools?: string[];
};

function makeStore(initial: FakeSettings) {
  let current = initial;
  const updateSettings = vi.fn(async (patch: FakeSettings) => {
    current = { ...current, ...patch };
  });
  return {
    getLatestSettings: () => current,
    updateSettings,
  };
}

beforeEach(() => {
  mocks.createSessionStore.mockReset();
  mocks.resolveSessionModel.mockReset();
  mocks.resolveSessionModel.mockResolvedValue({ ok: true, ref: MODEL_REF });
});

describe("setAllowedToolForSession（C146 会话级名单落盘）", () => {
  it("allow=true：追加工具名，并带着模型 ref 写完整快照", async () => {
    const store = makeStore({ allowedTools: ["bash"] });
    mocks.createSessionStore.mockResolvedValue(store);

    await expect(
      setAllowedToolForSession({
        sessionId: "s1",
        tool: "write_file",
        allow: true,
      }),
    ).resolves.toEqual({ ok: true, allowedTools: ["bash", "write_file"] });

    expect(store.updateSettings).toHaveBeenCalledWith({
      model: MODEL_REF,
      allowedTools: ["bash", "write_file"],
    });
  });

  it("allow=false：删除工具名", async () => {
    const store = makeStore({ allowedTools: ["bash", "write_file"] });
    mocks.createSessionStore.mockResolvedValue(store);

    await expect(
      setAllowedToolForSession({ sessionId: "s1", tool: "bash", allow: false }),
    ).resolves.toEqual({ ok: true, allowedTools: ["write_file"] });
    expect(store.updateSettings).toHaveBeenCalledWith({
      model: MODEL_REF,
      allowedTools: ["write_file"],
    });
  });

  it("名单没变（重复加 / 删不在名单里的）→ 不写快照", async () => {
    const store = makeStore({ allowedTools: ["bash"] });
    mocks.createSessionStore.mockResolvedValue(store);

    await expect(
      setAllowedToolForSession({ sessionId: "s1", tool: "bash", allow: true }),
    ).resolves.toEqual({ ok: true, allowedTools: ["bash"] });
    await expect(
      setAllowedToolForSession({
        sessionId: "s1",
        tool: "write_file",
        allow: false,
      }),
    ).resolves.toEqual({ ok: true, allowedTools: ["bash"] });
    expect(store.updateSettings).not.toHaveBeenCalled();
  });

  it("找不到会话 → ok:false + notFound:true（不调模型解析、不写）", async () => {
    mocks.createSessionStore.mockRejectedValue(new Error("会话不存在：s404"));

    await expect(
      setAllowedToolForSession({
        sessionId: "s404",
        tool: "bash",
        allow: true,
      }),
    ).resolves.toEqual({
      ok: false,
      notFound: true,
      error: "会话不存在：s404",
    });
    expect(mocks.resolveSessionModel).not.toHaveBeenCalled();
  });

  it("模型解析失败 → ok:false 且不写 settings（approve 会降级成只放一次）", async () => {
    const store = makeStore({ allowedTools: ["bash"] });
    mocks.createSessionStore.mockResolvedValue(store);
    mocks.resolveSessionModel.mockResolvedValue({
      ok: false,
      error: "当前会话还没有可用模型",
    });

    await expect(
      setAllowedToolForSession({
        sessionId: "s1",
        tool: "write_file",
        allow: true,
      }),
    ).resolves.toEqual({
      ok: false,
      notFound: false,
      error: "当前会话还没有可用模型",
    });
    expect(store.updateSettings).not.toHaveBeenCalled();
  });

  it("每次都重新调 createSessionStore（不吃运行中那份旧 store）", async () => {
    const first = makeStore({ allowedTools: [] });
    const second = makeStore({ allowedTools: ["bash"] });
    mocks.createSessionStore
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);

    await setAllowedToolForSession({
      sessionId: "s1",
      tool: "write_file",
      allow: true,
    });
    await setAllowedToolForSession({
      sessionId: "s1",
      tool: "bash",
      allow: false,
    });
    expect(mocks.createSessionStore).toHaveBeenCalledTimes(2);
    expect(second.updateSettings).toHaveBeenCalledWith({
      model: MODEL_REF,
      allowedTools: [],
    });
  });

  it("接真 JsonlSessionStore：写盘之后 readLatestApprovalState 读得到；撤销同理", async () => {
    const dir = mkdtempSync(join(tmpdir(), "statve-allowed-tools-"));
    const filePath = join(dir, "session.jsonl");
    try {
      const store = new JsonlSessionStore({
        filePath,
        cwd: dir,
        sessionId: "s1",
      });
      await store.updateSettings({ model: MODEL_REF, approval: "suggest" });
      mocks.createSessionStore.mockImplementation(() =>
        JsonlSessionStore.open({
          filePath,
          cwd: dir,
          sessionId: "s1",
        }),
      );

      await expect(
        setAllowedToolForSession({
          sessionId: "s1",
          tool: "bash",
          allow: true,
        }),
      ).resolves.toEqual({ ok: true, allowedTools: ["bash"] });
      await expect(readLatestApprovalState(filePath)).resolves.toEqual({
        mode: "suggest",
        allowedTools: ["bash"],
      });

      await expect(
        setAllowedToolForSession({
          sessionId: "s1",
          tool: "bash",
          allow: false,
        }),
      ).resolves.toEqual({ ok: true, allowedTools: [] });
      await expect(readLatestApprovalState(filePath)).resolves.toEqual({
        mode: "suggest",
        allowedTools: [],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
