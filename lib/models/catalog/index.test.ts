import { describe, expect, it } from "vitest";
import {
  BUILTIN_BRANDS,
  BUILTIN_BY_ID,
  builtinBaseUrl,
  createBuiltinModels,
  snapshotsOfBuiltin,
} from ".";
import { BAILIAN_BASE_URL, bailianProvider } from "./bailian";
import {
  BAILIAN_CODING_BASE_URL,
  bailianCodingProvider,
} from "./bailian-coding";

describe("阿里云百炼内置入口", () => {
  it("品牌表与 provider 工厂表都有它，Base URL 是 OpenAI 兼容入口", () => {
    const brand = BUILTIN_BRANDS.find((item) => item.key === "bailian");
    expect(brand).toMatchObject({ label: "阿里云百炼" });
    expect(brand?.options).toEqual([
      { provider: "bailian", label: "通用（按量计费）" },
      { provider: "bailian-coding", label: "Coding Plan" },
    ]);
    expect(BUILTIN_BY_ID.get("bailian")?.providerName).toBe(
      "阿里云百炼 · 通用（按量计费）",
    );
    expect(BUILTIN_BY_ID.get("bailian-coding")?.providerName).toBe(
      "阿里云百炼 · Coding Plan",
    );
    expect(builtinBaseUrl("bailian")).toBe(BAILIAN_BASE_URL);
    expect(BAILIAN_BASE_URL).toBe(
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
    );
  });

  it("模型快照包含千问文本模型且规格正确，供选择器/容量判断使用", () => {
    const snapshots = snapshotsOfBuiltin("bailian");
    const byId = new Map(snapshots.map((model) => [model.id, model]));
    expect(byId.get("qwen3.7-plus")).toMatchObject({
      contextWindow: 1_000_000,
      maxTokens: 131_072,
    });
    expect(byId.get("qwen4-35b-a3b")).toMatchObject({
      contextWindow: 1_000_000,
      maxTokens: 262_144,
    });
    expect(byId.get("qwen-plus")).toMatchObject({
      contextWindow: 1_000_000,
      maxTokens: 32_768,
    });
    expect(byId.get("qwen-max")).toMatchObject({
      contextWindow: 32_768,
      maxTokens: 8_192,
    });
    expect(new Set(snapshots.map((model) => model.id)).size).toBe(
      snapshots.length,
    );
  });

  it("provider 内的模型身份/地址都换成百炼，不沿用 Token Plan 的", () => {
    const models = createBuiltinModels();
    const model = models.getModel("bailian", "qwen3.7-plus");
    expect(model).toMatchObject({
      id: "qwen3.7-plus",
      provider: "bailian",
      baseUrl: BAILIAN_BASE_URL,
    });
    expect(
      bailianProvider()
        .getModels()
        .every((item) => item.provider === "bailian"),
    ).toBe(true);
  });
});

describe("阿里云百炼 Coding Plan 内置入口", () => {
  it("单独的 provider id / Base URL / 套餐 key 环境变量", () => {
    expect(builtinBaseUrl("bailian-coding")).toBe(BAILIAN_CODING_BASE_URL);
    expect(BAILIAN_CODING_BASE_URL).toBe(
      "https://coding.dashscope.aliyuncs.com/v1",
    );
    expect(
      snapshotsOfBuiltin("bailian-coding")
        .map((model) => model.id)
        .sort(),
    ).toEqual(
      [
        "MiniMax-M2.5",
        "glm-5",
        "kimi-k2.5",
        "qwen3.5-plus",
        "qwen3.6-plus",
        "qwen3.7-plus",
      ].sort(),
    );
  });

  it("套餐六个模型的上下文/最大输出按官方 Coding Plan 接入页", () => {
    const byId = new Map(
      snapshotsOfBuiltin("bailian-coding").map((model) => [model.id, model]),
    );
    expect(byId.get("qwen3.7-plus")).toMatchObject({
      contextWindow: 1_000_000,
      maxTokens: 65_536,
    });
    expect(byId.get("qwen3.6-plus")).toMatchObject({
      contextWindow: 1_000_000,
      maxTokens: 65_536,
    });
    expect(byId.get("qwen3.5-plus")).toMatchObject({
      contextWindow: 1_000_000,
      maxTokens: 65_536,
    });
    expect(byId.get("kimi-k2.5")).toMatchObject({
      contextWindow: 262_144,
      maxTokens: 98_304,
    });
    expect(byId.get("glm-5")).toMatchObject({
      contextWindow: 202_752,
      maxTokens: 16_384,
    });
    expect(byId.get("MiniMax-M2.5")).toMatchObject({
      contextWindow: 196_608,
      maxTokens: 32_768,
    });
  });

  it("Coding Plan 的模型身份/地址不沿用 Token Plan", () => {
    const model = createBuiltinModels().getModel("bailian-coding", "glm-5");
    expect(model).toMatchObject({
      id: "glm-5",
      provider: "bailian-coding",
      baseUrl: BAILIAN_CODING_BASE_URL,
    });
    expect(
      bailianCodingProvider()
        .getModels()
        .every(
          (item) =>
            item.provider === "bailian-coding" &&
            item.baseUrl === BAILIAN_CODING_BASE_URL,
        ),
    ).toBe(true);
  });
});
