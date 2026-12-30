import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defaultModelAfterRemoval,
  deleteModel,
  deleteModelProvider,
  getModelsConfigView,
  getPickerData,
  saveBuiltinProviderEdit,
  saveBuiltinSelection,
  saveCustomProvider,
  setDefaultModel,
} from ".";
import { credentialStoreFor } from "../auth";
import { createBuiltinModels } from "../catalog";
import {
  authFilePath,
  modelsFilePath,
  readModelsConfig,
  writeModelsConfig,
} from "../config";

let home = "";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "statve-model-admin-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("内置厂商配置生命周期", () => {
  it("只保存勾选的模型、首次自动设为默认、key 与 models 分文件", async () => {
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-test-secret",
      modelIds: ["deepseek-flash"],
    });
    const data = readModelsConfig(home);
    expect(data?.configured.deepseek.map((m) => m.id)).toEqual([
      "deepseek-flash",
    ]);
    expect(data?.defaultModel).toEqual({
      provider: "deepseek",
      model: "deepseek-flash",
    });
    expect(readFileSync(modelsFilePath(home), "utf8")).not.toContain(
      "sk-test-secret",
    );
    expect(readFileSync(authFilePath(home), "utf8")).toContain(
      "sk-test-secret",
    );

    const view = await getModelsConfigView(home);
    expect(view.configured).toHaveLength(1);
    expect(view.configured[0]).toMatchObject({
      kind: "builtin",
      provider: "deepseek",
      hasKey: true,
      available: true,
    });
    expect(view.configured[0].models.map((m) => m.id)).toEqual([
      "deepseek-flash",
    ]);
  });

  it("百炼内置：保存后用存储的 key 解析为当前模型，选择器能列出", async () => {
    await saveBuiltinSelection({
      home,
      provider: "bailian",
      apiKey: "sk-bailian-test",
      modelIds: ["qwen3.7-plus", "qwen-plus"],
    });
    const data = readModelsConfig(home);
    expect(data?.configured.bailian.map((model) => model.id)).toEqual([
      "qwen3.7-plus",
      "qwen-plus",
    ]);
    expect(data?.defaultModel).toEqual({
      provider: "bailian",
      model: "qwen3.7-plus",
    });
    const picker = await getPickerData({ home });
    expect(picker.groups).toEqual([
      expect.objectContaining({
        provider: "bailian",
        providerName: "阿里云百炼 · 通用（按量计费）",
        kind: "builtin",
      }),
    ]);
    expect(picker.current).toMatchObject({
      provider: "bailian",
      model: "qwen3.7-plus",
      available: true,
      contextWindow: 1_000_000,
    });
  });

  it("选择器带思考档位：默认不取最低档，能按会话存的档位返回", async () => {
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-deepseek-test",
      modelIds: ["deepseek-flash"],
    });
    const defaults = await getPickerData({ home });
    expect(defaults.reasoning).toEqual({
      current: "high",
      options: ["off", "low", "high", "max"],
    });
    const low = await getPickerData({ home, sessionReasoning: "low" });
    expect(low.reasoning.current).toBe("low");
    const invalid = await getPickerData({ home, sessionReasoning: "bogus" });
    expect(invalid.reasoning.current).toBe("high");
  });

  it("Coding Plan 内置：保存后用套餐 key 解析，默认模型与选择器都走套餐入口", async () => {
    await saveBuiltinSelection({
      home,
      provider: "bailian-coding",
      apiKey: "sk-sp-bailian-coding-test",
      modelIds: ["qwen3.7-plus", "kimi-k2.5"],
    });
    const data = readModelsConfig(home);
    expect(data?.configured["bailian-coding"].map((model) => model.id)).toEqual(
      ["qwen3.7-plus", "kimi-k2.5"],
    );
    const picker = await getPickerData({ home });
    expect(picker.groups[0]).toMatchObject({
      provider: "bailian-coding",
      providerName: "阿里云百炼 · Coding Plan",
      kind: "builtin",
    });
    expect(picker.current).toMatchObject({
      provider: "bailian-coding",
      model: "qwen3.7-plus",
      available: true,
      contextWindow: 1_000_000,
    });
  });

  it("再次添加只追加新模型；保存列表不回厂商全目录", async () => {
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-test",
      modelIds: ["deepseek-flash"],
    });
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: undefined,
      modelIds: ["deepseek-v4-pro"],
    });
    const data = readModelsConfig(home);
    expect(data?.configured.deepseek.map((m) => m.id)).toEqual([
      "deepseek-flash",
      "deepseek-v4-pro",
    ]);
    const picker = await getPickerData({ home });
    expect(picker.groups).toHaveLength(1);
    expect(picker.groups[0].models.map((m) => m.id)).toEqual([
      "deepseek-flash",
      "deepseek-v4-pro",
    ]);
    expect(picker.current).toMatchObject({
      provider: "deepseek",
      model: "deepseek-flash",
      available: true,
      contextWindow: 1000000,
    });
  });

  it("重复勾选 / 目录外 id 被拒；编辑 key 保留模型", async () => {
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-old",
      modelIds: ["deepseek-flash"],
    });
    await expect(
      saveBuiltinSelection({
        home,
        provider: "deepseek",
        modelIds: ["deepseek-flash"],
      }),
    ).rejects.toThrow(/都已经添加过/);
    await expect(
      saveBuiltinSelection({
        home,
        provider: "deepseek",
        modelIds: ["future-model"],
      }),
    ).rejects.toThrow(/不在当前 pi-ai 目录/);
    await saveBuiltinProviderEdit({
      home,
      provider: "deepseek",
      apiKey: "sk-new",
    });
    expect(
      readModelsConfig(home)?.configured.deepseek.map((m) => m.id),
    ).toEqual(["deepseek-flash"]);
    expect(readFileSync(authFilePath(home), "utf8")).toContain("sk-new");
  });

  it("删除内置配置：清模型、清默认、清已保存 key", async () => {
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-test",
      modelIds: ["deepseek-flash"],
    });
    await deleteModelProvider({ home, provider: "deepseek" });
    const data = readModelsConfig(home);
    expect(data?.configured.deepseek).toBeUndefined();
    expect(data?.defaultModel).toBeUndefined();
    expect(readFileSync(authFilePath(home), "utf8")).not.toContain("sk-test");
    const view = await getModelsConfigView(home);
    expect(view.configured).toEqual([]);
  });
});

describe("自定义厂商与默认模型", () => {
  const bailian = {
    name: "阿里云百炼（通义千问）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKey: "sk-custom-secret",
    models: [
      {
        id: "qwen3.7-plus",
        name: "Qwen3.7 Plus",
        contextWindow: 1000000,
        maxTokens: 65536,
      },
    ],
  };

  it("保存自定义 → 自动默认；编辑留空 key 保持旧 key；删除连 key 一起清", async () => {
    const saved = await saveCustomProvider({ home, ...bailian });
    expect(saved.id.startsWith("custom-")).toBe(true);
    expect(readModelsConfig(home)?.defaultModel).toEqual({
      provider: saved.id,
      model: "qwen3.7-plus",
    });
    const picker = await getPickerData({ home });
    expect(picker.groups[0]).toMatchObject({
      kind: "custom",
      provider: saved.id,
    });
    expect(picker.current?.available).toBe(true);

    await saveCustomProvider({
      home,
      id: saved.id,
      name: "新名字",
      baseUrl: bailian.baseUrl,
      apiKey: undefined,
      models: bailian.models,
    });
    expect(readFileSync(authFilePath(home), "utf8")).toContain(
      "sk-custom-secret",
    );
    expect((await getModelsConfigView(home)).configured[0]).toMatchObject({
      kind: "custom",
      name: "新名字",
      hasKey: true,
    });

    await deleteModelProvider({ home, provider: saved.id });
    expect(readModelsConfig(home)?.customProviders[saved.id]).toBeUndefined();
    expect(readModelsConfig(home)?.defaultModel).toBeUndefined();
    expect(readFileSync(authFilePath(home), "utf8")).not.toContain(
      "sk-custom-secret",
    );
  });

  it("默认模型必须已配置且可用；可显式清空", async () => {
    await expect(
      setDefaultModel({
        home,
        ref: { provider: "deepseek", model: "deepseek-flash" },
      }),
    ).rejects.toThrow(/必须指向当前已配置/);
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-test",
      modelIds: ["deepseek-flash"],
    });
    await setDefaultModel({
      home,
      ref: { provider: "deepseek", model: "deepseek-flash" },
    });
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      modelIds: ["deepseek-v4-pro"],
    });
    await setDefaultModel({ home, ref: null });
    expect(readModelsConfig(home)?.defaultModel).toBeUndefined();
  });
});

describe("C157 密钥掩码与环境变量隔离", () => {
  const snapshot = {
    id: "deepseek-flash",
    name: "DeepSeek Flash",
    contextWindow: 1000000,
    maxTokens: 384000,
  };

  function withEnv(value: string): () => void {
    const saved = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = value;
    return () => {
      if (saved === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = saved;
    };
  }

  it("内置/自定义都只回显掩码尾号，响应里没有完整 key", async () => {
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-1234567890abcd",
      modelIds: ["deepseek-flash"],
    });
    const custom = await saveCustomProvider({
      home,
      name: "自定义",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-custom-9999abcd",
      models: [snapshot],
    });
    const view = await getModelsConfigView(home);
    expect(
      view.configured.find((entry) => entry.provider === "deepseek")?.keyHint,
    ).toBe("••••••••abcd");
    expect(
      view.configured.find((entry) => entry.provider === custom.id)?.keyHint,
    ).toBe("••••••••abcd");
    const json = JSON.stringify(view);
    expect(json).not.toContain("sk-1234567890abcd");
    expect(json).not.toContain("sk-custom-9999abcd");
  });

  it("只有环境变量、没有存过 key：不算已配置 key、不可用", async () => {
    const restore = withEnv("sk-env-only-1234567890");
    try {
      writeModelsConfig(
        {
          defaultModel: { provider: "deepseek", model: "deepseek-flash" },
          configured: { deepseek: [snapshot] },
          customProviders: {},
        },
        home,
      );
      const models = createBuiltinModels(credentialStoreFor(home));
      expect(await models.getAuth("deepseek")).toBeUndefined();
      const view = await getModelsConfigView(home);
      const entry = view.configured.find(
        (candidate) => candidate.provider === "deepseek",
      );
      expect(entry).toMatchObject({ hasKey: false, available: false });
      expect(entry?.keyHint).toBeUndefined();
      expect(JSON.stringify(view)).not.toContain("sk-env-only-1234567890");
      const picker = await getPickerData({ home });
      expect(picker.groups).toEqual([]);
      expect(picker.current).toMatchObject({
        provider: "deepseek",
        available: false,
      });
    } finally {
      restore();
    }
  });

  it("models.json 不存在时：picker 不再回退 env 单模型，提示去配置", async () => {
    const restore = withEnv("sk-env-only-1234567890");
    try {
      const picker = await getPickerData({ home });
      expect(picker.groups).toEqual([]);
      expect(picker.current).toBeNull();
      expect(picker.error).toMatch(/配置 → 模型/);
    } finally {
      restore();
    }
  });
});

describe("C158 单模型删除与默认模型迁移", () => {
  const customModels = [
    { id: "m1", name: "M1", contextWindow: 1000, maxTokens: 100 },
    { id: "m2", name: "M2", contextWindow: 1000, maxTokens: 100 },
    { id: "m3", name: "M3", contextWindow: 1000, maxTokens: 100 },
  ];

  async function seedBuiltin(): Promise<void> {
    await saveBuiltinSelection({
      home,
      provider: "deepseek",
      apiKey: "sk-deepseek-secret",
      modelIds: ["deepseek-flash", "deepseek-v4-pro"],
    });
  }

  it("内置：删默认模型 → 默认切到同供应商剩下的第一个；key 保留", async () => {
    await seedBuiltin();
    await deleteModel({
      home,
      provider: "deepseek",
      modelId: "deepseek-flash",
    });
    const data = readModelsConfig(home);
    expect(data?.configured.deepseek.map((model) => model.id)).toEqual([
      "deepseek-v4-pro",
    ]);
    expect(data?.defaultModel).toEqual({
      provider: "deepseek",
      model: "deepseek-v4-pro",
    });
    expect(readFileSync(authFilePath(home), "utf8")).toContain(
      "sk-deepseek-secret",
    );
  });

  it("内置：删非默认模型 → 默认不变；删最后一个 → 拒绝且文件不变", async () => {
    await seedBuiltin();
    await deleteModel({
      home,
      provider: "deepseek",
      modelId: "deepseek-v4-pro",
    });
    expect(readModelsConfig(home)?.defaultModel).toEqual({
      provider: "deepseek",
      model: "deepseek-flash",
    });
    const before = readFileSync(modelsFilePath(home), "utf8");
    await expect(
      deleteModel({ home, provider: "deepseek", modelId: "deepseek-flash" }),
    ).rejects.toThrow(/最后一个模型/);
    expect(readFileSync(modelsFilePath(home), "utf8")).toBe(before);
  });

  it("自定义：删中间一个保留其余字段与 key；删默认切到第一个剩余；删最后拒绝", async () => {
    const saved = await saveCustomProvider({
      home,
      name: "自定义",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-custom-secret",
      models: customModels,
    });
    await deleteModel({ home, provider: saved.id, modelId: "m2" });
    const afterMiddle = readModelsConfig(home)?.customProviders[saved.id];
    expect(afterMiddle?.models.map((model) => model.id)).toEqual(["m1", "m3"]);
    expect(afterMiddle).toMatchObject({
      name: "自定义",
      baseUrl: "https://example.test/v1",
    });
    expect(readFileSync(authFilePath(home), "utf8")).toContain(
      "sk-custom-secret",
    );
    expect(readModelsConfig(home)?.defaultModel).toEqual({
      provider: saved.id,
      model: "m1",
    });
    await deleteModel({ home, provider: saved.id, modelId: "m1" });
    expect(readModelsConfig(home)?.defaultModel).toEqual({
      provider: saved.id,
      model: "m3",
    });
    await expect(
      deleteModel({ home, provider: saved.id, modelId: "m3" }),
    ).rejects.toThrow(/最后一个模型/);
  });

  it("内置编辑保存：只删模型 key 不变；带新 key 一起保存；未知 id 与删光都拒绝", async () => {
    await seedBuiltin();
    await saveBuiltinProviderEdit({
      home,
      provider: "deepseek",
      removeModelId: "deepseek-v4-pro",
    });
    expect(
      readModelsConfig(home)?.configured.deepseek.map((m) => m.id),
    ).toEqual(["deepseek-flash"]);
    expect(readFileSync(authFilePath(home), "utf8")).toContain(
      "sk-deepseek-secret",
    );
    await expect(
      saveBuiltinProviderEdit({
        home,
        provider: "deepseek",
        removeModelId: "no-such-model",
      }),
    ).rejects.toThrow(/要删除的模型不存在/);
    await expect(
      saveBuiltinProviderEdit({
        home,
        provider: "deepseek",
        removeModelId: "deepseek-flash",
      }),
    ).rejects.toThrow(/最后一个模型/);
    await saveBuiltinProviderEdit({
      home,
      provider: "deepseek",
      apiKey: "sk-new-deepseek",
    });
    expect(readFileSync(authFilePath(home), "utf8")).toContain(
      "sk-new-deepseek",
    );
    expect(
      readModelsConfig(home)?.configured.deepseek.map((m) => m.id),
    ).toEqual(["deepseek-flash"]);
  });

  it("内置编辑：没有已存 key 且没传新 key 时拒绝保存", async () => {
    writeModelsConfig(
      {
        defaultModel: { provider: "deepseek", model: "deepseek-flash" },
        configured: {
          deepseek: [
            {
              id: "deepseek-flash",
              name: "DeepSeek Flash",
              contextWindow: 1000000,
              maxTokens: 384000,
            },
          ],
        },
        customProviders: {},
      },
      home,
    );
    await expect(
      saveBuiltinProviderEdit({ home, provider: "deepseek" }),
    ).rejects.toThrow(/还没有可用的 API key/);
  });

  it("自定义编辑去掉 id = 删除：默认迁移；只改名字不触发迁移", async () => {
    const saved = await saveCustomProvider({
      home,
      name: "自定义",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-custom-secret",
      models: customModels,
    });
    await saveCustomProvider({
      home,
      id: saved.id,
      name: "改名",
      baseUrl: "https://example.test/v1",
      models: customModels.slice(1),
    });
    expect(readModelsConfig(home)?.defaultModel).toEqual({
      provider: saved.id,
      model: "m2",
    });
    await saveCustomProvider({
      home,
      id: saved.id,
      name: "再改名",
      baseUrl: "https://example.test/v2",
      models: customModels.slice(1),
    });
    expect(readModelsConfig(home)?.defaultModel).toEqual({
      provider: saved.id,
      model: "m2",
    });
    expect(
      readModelsConfig(home)?.customProviders[saved.id].models,
    ).toHaveLength(2);
  });

  it("defaultModelAfterRemoval：命中/不命中/清空", () => {
    const data = {
      defaultModel: { provider: "custom-x", model: "m1" },
      configured: {},
      customProviders: {
        "custom-x": { name: "X", baseUrl: "https://x", models: customModels },
        "custom-y": { name: "Y", baseUrl: "https://y", models: customModels },
      },
    };
    expect(
      defaultModelAfterRemoval(data, {
        provider: "custom-x",
        removedIds: ["m2"],
      }),
    ).toBeUndefined();
    expect(
      defaultModelAfterRemoval(data, {
        provider: "custom-y",
        removedIds: ["m1"],
      }),
    ).toBeUndefined();
    expect(
      defaultModelAfterRemoval(data, {
        provider: "custom-x",
        removedIds: ["m1"],
      }),
    ).toEqual({
      from: { provider: "custom-x", model: "m1" },
      to: { provider: "custom-x", model: "m2" },
    });
    expect(
      defaultModelAfterRemoval(data, {
        provider: "custom-x",
        removedIds: ["m1", "m2", "m3"],
      }),
    ).toEqual({
      from: { provider: "custom-x", model: "m1" },
      to: null,
    });
  });

  it("一次只能删一个模型：自定义编辑去掉两个会被拒绝，文件不变", async () => {
    const saved = await saveCustomProvider({
      home,
      name: "自定义",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-custom-secret",
      models: customModels,
    });
    await expect(
      saveCustomProvider({
        home,
        id: saved.id,
        name: "自定义",
        baseUrl: "https://example.test/v1",
        models: [customModels[2]],
      }),
    ).rejects.toThrow(/一次只能删除一个模型/);
    expect(
      readModelsConfig(home)?.customProviders[saved.id].models.map((m) => m.id),
    ).toEqual(["m1", "m2", "m3"]);
  });
});
