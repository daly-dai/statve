import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonlSessionStore, SessionManager } from "@/lib/session";
import { writeModelsConfig } from "@/lib/models/config";
import {
  assertModelRemovalAllowed,
  findModelUsages,
  ModelRemovalBlockedError,
} from ".";

let home = "";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "statve-model-removal-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

async function createSession(params: {
  title: string;
  cwd?: string;
  model?: { provider: string; model: string };
}): Promise<string> {
  const cwd = params.cwd ?? home;
  const manager = new SessionManager(join(home, "sessions"));
  const id = await manager.create({ cwd, title: params.title });
  if (params.model) {
    const location = await manager.locate(id);
    if (!location) throw new Error("找不到刚创建的会话");
    const store = new JsonlSessionStore({
      filePath: location.logPath,
      cwd,
      sessionId: id,
    });
    await store.updateSettings({ model: params.model });
  }
  return id;
}

function writeDefault(provider: string, model: string): void {
  writeModelsConfig(
    {
      defaultModel: { provider, model },
      configured: {
        [provider]: [
          { id: model, name: model, contextWindow: 1000000, maxTokens: 1000 },
        ],
      },
      customProviders: {},
    },
    home,
  );
}

describe("findModelUsages —— 谁在用这个模型", () => {
  it("有记录模型、没在跑 → idle（带标题）；没在跑的不进 running", async () => {
    const id = await createSession({
      title: "会话甲",
      model: { provider: "deepseek", model: "deepseek-flash" },
    });
    const usage = await findModelUsages({
      provider: "deepseek",
      modelIds: ["deepseek-flash"],
      home,
      activeSessionIds: new Set(),
    });
    expect(usage).toEqual({
      running: [],
      idle: [{ id, title: "会话甲" }],
    });
  });

  it("在跑 → running；删整家（不给 modelIds）时同供应商其它模型也算命中", async () => {
    const flash = await createSession({
      title: "Flash 会话",
      model: { provider: "deepseek", model: "deepseek-flash" },
    });
    const pro = await createSession({
      title: "Pro 会话",
      model: { provider: "deepseek", model: "deepseek-v4-pro" },
    });
    const active = new Set([flash]);
    const single = await findModelUsages({
      provider: "deepseek",
      modelIds: ["deepseek-flash"],
      home,
      activeSessionIds: active,
    });
    expect(single.running.map((s) => s.id)).toEqual([flash]);
    expect(single.idle).toEqual([]);

    const providerWide = await findModelUsages({
      provider: "deepseek",
      home,
      activeSessionIds: active,
    });
    expect(providerWide.running.map((s) => s.id)).toEqual([flash]);
    expect(providerWide.idle.map((s) => s.id)).toEqual([pro]);
  });

  it("没记录模型的会话：不列入 idle；在跑且默认模型命中 → running", async () => {
    const bare = await createSession({ title: "空会话" });
    writeDefault("deepseek", "deepseek-flash");

    const idleOnly = await findModelUsages({
      provider: "deepseek",
      modelIds: ["deepseek-flash"],
      home,
      activeSessionIds: new Set(),
    });
    expect(idleOnly).toEqual({ running: [], idle: [] });

    const running = await findModelUsages({
      provider: "deepseek",
      modelIds: ["deepseek-flash"],
      home,
      activeSessionIds: new Set([bare]),
    });
    expect(running.running.map((s) => s.id)).toEqual([bare]);

    const otherModel = await findModelUsages({
      provider: "deepseek",
      modelIds: ["deepseek-v4-pro"],
      home,
      activeSessionIds: new Set([bare]),
    });
    expect(otherModel).toEqual({ running: [], idle: [] });
  });

  it("一次删多个模型 id：合并命中，各会话只出现一次", async () => {
    const first = await createSession({
      title: "M1 会话",
      model: { provider: "custom-x", model: "m1" },
    });
    const second = await createSession({
      title: "M2 会话",
      model: { provider: "custom-x", model: "m2" },
    });
    await createSession({
      title: "M3 会话",
      model: { provider: "custom-x", model: "m3" },
    });
    const usage = await findModelUsages({
      provider: "custom-x",
      modelIds: ["m1", "m2"],
      home,
      activeSessionIds: new Set(),
    });
    expect(usage.running).toEqual([]);
    expect(usage.idle.map((s) => s.id).sort()).toEqual([first, second].sort());
  });
});

describe("assertModelRemovalAllowed —— running 永远拦，history 要确认", () => {
  async function seedIdleSession(): Promise<void> {
    await createSession({
      title: "历史会话",
      model: { provider: "deepseek", model: "deepseek-flash" },
    });
  }

  it("有运行中的会话：抛 model_in_use_running，confirmed: true 也拦", async () => {
    const id = await createSession({
      title: "在跑的会话",
      model: { provider: "deepseek", model: "deepseek-flash" },
    });
    for (const confirmed of [undefined, true]) {
      const error = await assertModelRemovalAllowed({
        provider: "deepseek",
        modelIds: ["deepseek-flash"],
        confirmed,
        home,
        activeSessionIds: new Set([id]),
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ModelRemovalBlockedError);
      const blocked = error as ModelRemovalBlockedError;
      expect(blocked.code).toBe("model_in_use_running");
      expect(blocked.sessions.map((s) => s.id)).toEqual([id]);
      expect(blocked.message).toContain("正在运行并使用它");
    }
  });

  it("只有历史会话：未确认抛 model_in_use_history，确认后通过", async () => {
    await seedIdleSession();
    const error = await assertModelRemovalAllowed({
      provider: "deepseek",
      modelIds: ["deepseek-flash"],
      home,
      activeSessionIds: new Set(),
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ModelRemovalBlockedError);
    expect((error as ModelRemovalBlockedError).code).toBe(
      "model_in_use_history",
    );
    expect((error as ModelRemovalBlockedError).sessions).toHaveLength(1);
    expect((error as ModelRemovalBlockedError).message).toBe(
      "有历史会话使用过它，删除后打开这些会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）。",
    );

    await expect(
      assertModelRemovalAllowed({
        provider: "deepseek",
        modelIds: ["deepseek-flash"],
        confirmed: true,
        home,
        activeSessionIds: new Set(),
      }),
    ).resolves.toBeUndefined();
  });

  it("没人用 → 直接通过", async () => {
    await expect(
      assertModelRemovalAllowed({
        provider: "deepseek",
        modelIds: ["deepseek-flash"],
        home,
        activeSessionIds: new Set(),
      }),
    ).resolves.toBeUndefined();
  });
});
