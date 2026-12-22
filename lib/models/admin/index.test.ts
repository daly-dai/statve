import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deleteModelProvider,
  getModelsConfigView,
  getPickerData,
  saveBuiltinSelection,
  saveCustomProvider,
  setDefaultModel,
  updateBuiltinKey,
} from ".";
import { authFilePath, modelsFilePath, readModelsConfig } from "../config";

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
    await updateBuiltinKey({ home, provider: "deepseek", apiKey: "sk-new" });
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
