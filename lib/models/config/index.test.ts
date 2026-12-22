import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertModelRefConfigured,
  emptyModelsConfig,
  modelsFilePath,
  readModelsConfig,
  validateCustomProvider,
  writeModelsConfig,
} from ".";
import type { ModelsConfigFile } from "../types";

let home = "";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "statve-model-config-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const valid: ModelsConfigFile = {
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

describe("models.json 读写", () => {
  it("文件不存在 → null（表示走旧 env 路径）", () => {
    expect(readModelsConfig(home)).toBeNull();
  });

  it("写入后可往返；临时文件不残留", () => {
    writeModelsConfig(valid, home);
    expect(readModelsConfig(home)).toEqual(valid);
    expect(readdirSync(home)).toEqual(["models.json"]);
    expect(readFileSync(modelsFilePath(home), "utf8")).toContain(
      "qwen3.7-plus",
    );
  });

  it("坏 JSON 明确报错，不静默回退", () => {
    writeFileSync(modelsFilePath(home), "{ bad", "utf8");
    expect(() => readModelsConfig(home)).toThrow(/不是合法 JSON/);
  });

  it("未知字段 / 坏快照 / 重复 id 都报错", () => {
    expect(() =>
      writeModelsConfig({ ...emptyModelsConfig(), extra: true } as never, home),
    ).toThrow(/不认识的字段/);
    expect(() =>
      writeModelsConfig(
        {
          ...emptyModelsConfig(),
          configured: {
            deepseek: [{ id: "x", name: "x", contextWindow: 0, maxTokens: 1 }],
          },
        },
        home,
      ),
    ).toThrow(/contextWindow 必须是正整数/);
    expect(() =>
      writeModelsConfig(
        {
          ...emptyModelsConfig(),
          configured: {
            deepseek: [
              { id: "x", name: "x", contextWindow: 10, maxTokens: 1 },
              { id: "x", name: "x", contextWindow: 10, maxTokens: 1 },
            ],
          },
        },
        home,
      ),
    ).toThrow(/重复/);
  });

  it("自定义厂商只收 http(s) 且至少一个模型", () => {
    expect(() =>
      validateCustomProvider({
        name: "本地",
        baseUrl: "file:///tmp/x",
        models: [{ id: "m", name: "m", contextWindow: 10, maxTokens: 1 }],
      }),
    ).toThrow(/http\/https/);
    expect(() =>
      validateCustomProvider({ name: "x", baseUrl: "https://x", models: [] }),
    ).toThrow(/至少/);
  });

  it("默认模型必须指向已配置的项", () => {
    expect(() =>
      assertModelRefConfigured(valid, valid.defaultModel!),
    ).not.toThrow();
    expect(() =>
      assertModelRefConfigured(valid, { provider: "deepseek", model: "nope" }),
    ).toThrow(/不存在/);
  });
});
