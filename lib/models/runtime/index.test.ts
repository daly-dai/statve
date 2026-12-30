import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonlSessionStore } from "@/lib/session";
import { createUserMessage } from "@/lib/message";
import { credentialStoreFor } from "../auth";
import { modelsFilePath, writeModelsConfig } from "../config";
import type { ModelsConfigFile } from "../types";
import {
  contextCapacityFailure,
  resolveDefaultBackgroundModel,
  resolveSessionModel,
} from ".";

let home = "";
let store: JsonlSessionStore;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "statve-model-runtime-"));
  store = new JsonlSessionStore({
    filePath: join(home, "session.jsonl"),
    cwd: home,
    sessionId: "session-1",
  });
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function config(): ModelsConfigFile {
  return {
    defaultModel: { provider: "deepseek", model: "deepseek-flash" },
    configured: {
      deepseek: [
        {
          id: "deepseek-flash",
          name: "DeepSeek V4.1 Flash",
          contextWindow: 1000000,
          maxTokens: 384000,
        },
      ],
    },
    customProviders: {
      "custom-bailian": {
        name: "阿里云百炼（通义千问）",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        models: [
          {
            id: "qwen3.7-plus",
            name: "Qwen3.7 Plus",
            contextWindow: 1000000,
            maxTokens: 65536,
          },
        ],
      },
    },
  };
}

describe("会话模型解析", () => {
  it("会话没有 settings 快照 → 默认模型；PiAiModel 拿到的 info 来自已配置快照", async () => {
    writeModelsConfig(config(), home);
    await credentialStoreFor(home).setApiKey("deepseek", "sk-test");
    const resolved = await resolveSessionModel({ store, home });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.info).toMatchObject({
      provider: "deepseek",
      model: "deepseek-flash",
      contextWindow: 1000000,
      kind: "builtin",
    });
    expect(resolved.shouldPin).toBe(true);
    expect(resolved.reasoning).toEqual({
      current: "high",
      options: ["off", "low", "high", "max"],
    });
  });

  it("会话选过的模型优先于默认；自定义 keyless 也能解析", async () => {
    writeModelsConfig(config(), home);
    await credentialStoreFor(home).setApiKey("deepseek", "sk-test");
    await store.updateSettings({
      model: { provider: "custom-bailian", model: "qwen3.7-plus" },
    });
    const resolved = await resolveSessionModel({ store, home });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.info).toMatchObject({
      provider: "custom-bailian",
      model: "qwen3.7-plus",
      kind: "custom",
    });
    expect(resolved.shouldPin).toBe(true);
    expect(resolved.reasoning).toEqual({ current: null, options: [] });
  });

  it("reasoningOverride=off：辅助调用不继承会话的思考档（标题请求用）", async () => {
    writeModelsConfig(config(), home);
    await credentialStoreFor(home).setApiKey("deepseek", "sk-test");
    await store.updateSettings({
      model: { provider: "deepseek", model: "deepseek-flash" },
      reasoning: "max",
    });
    const resolved = await resolveSessionModel({
      store,
      home,
      reasoningOverride: "off",
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.reasoning.current).toBe("off");
  });

  it("会话思考档位：存的合法档位优先；不合法回落模型默认", async () => {
    writeModelsConfig(config(), home);
    await credentialStoreFor(home).setApiKey("deepseek", "sk-test");
    await store.updateSettings({
      model: { provider: "deepseek", model: "deepseek-flash" },
      reasoning: "low",
    });
    const low = await resolveSessionModel({ store, home });
    expect(low.ok && low.reasoning.current).toBe("low");

    await store.updateSettings({
      model: { provider: "deepseek", model: "deepseek-flash" },
      reasoning: "bogus",
    });
    const fallback = await resolveSessionModel({ store, home });
    expect(fallback.ok && fallback.reasoning.current).toBe("high");
  });

  it("models.json 存在但没默认模型 / 默认模型不存在 → 报错，不回退旧 env", async () => {
    writeModelsConfig({ configured: {}, customProviders: {} }, home);
    const missingDefault = await resolveSessionModel({ store, home });
    expect(missingDefault.ok).toBe(false);
    const broken = config();
    broken.defaultModel = { provider: "deepseek", model: "gone" };
    // 正常写入路径会拒绝坏默认；这里模拟手工编辑坏了文件
    writeFileSync(modelsFilePath(home), JSON.stringify(broken), "utf8");
    const missingModel = await resolveSessionModel({ store, home });
    expect(missingModel.ok).toBe(false);
    if (missingModel.ok) return;
    expect(missingModel.error).toMatch(/默认模型指向不存在|不在已配置|不存在/);
  });

  it("后台默认模型解析与上下文容量检查", async () => {
    writeModelsConfig(config(), home);
    await credentialStoreFor(home).setApiKey("deepseek", "sk-test");
    const background = await resolveDefaultBackgroundModel({ home });
    expect(background.ok).toBe(true);

    await store.appendMessage(createUserMessage("长".repeat(10000)));
    const tooSmall = contextCapacityFailure({ store, contextWindow: 20000 });
    expect(tooSmall).toMatchObject({ code: "context_too_large" });
    expect(tooSmall?.message).toMatch(/先.*压缩/);
    expect(
      contextCapacityFailure({ store, contextWindow: 1_000_000 }),
    ).toBeNull();
    const upcoming = contextCapacityFailure({
      store,
      contextWindow: 1_000_000,
      upcomingText: "字".repeat(2_000_000),
    });
    expect(upcoming?.code).toBe("context_too_large");
  });
});

describe("C157 不再回退环境变量", () => {
  function withEnv(value: string): () => void {
    const saved = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = value;
    return () => {
      if (saved === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = saved;
    };
  }

  it("没有 models.json 且 env 有 key：会话/后台都不放行", async () => {
    const restore = withEnv("sk-env-only-1234567890");
    try {
      const session = await resolveSessionModel({ store, home });
      expect(session.ok).toBe(false);
      const background = await resolveDefaultBackgroundModel({ home });
      expect(background.ok).toBe(false);
    } finally {
      restore();
    }
  });

  it("有 models.json 但只有 env key：默认模型不可用", async () => {
    const restore = withEnv("sk-env-only-1234567890");
    try {
      writeModelsConfig(config(), home);
      const resolved = await resolveSessionModel({ store, home });
      expect(resolved.ok).toBe(false);
      if (resolved.ok) return;
      expect(resolved.error).toMatch(/API key/);
    } finally {
      restore();
    }
  });
});
