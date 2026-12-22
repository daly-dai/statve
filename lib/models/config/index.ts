// ============================================================
// lib/models/config —— models.json 的读写与校验（C25）
// ============================================================
// 真相只在磁盘：每次读都重新解析，不缓存。写用「同目录临时文件 + rename」，
// 失败不会留下半个文件。这里只处理非秘密配置；key 归 ../auth。
// ============================================================

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { config } from "@/lib/config";
import type {
  CustomProviderConfig,
  ModelRef,
  ModelSnapshot,
  ModelsConfigFile,
} from "../types";

export function modelsFilePath(home = config.paths.home): string {
  return join(home, "models.json");
}

export function authFilePath(home = config.paths.home): string {
  return join(home, "model-auth.json");
}

export function emptyModelsConfig(): ModelsConfigFile {
  return { configured: {}, customProviders: {} };
}

/** 读配置：文件不存在 → null（表示还没启用多模型，走旧 env 路径）。坏文件抛错。 */
export function readModelsConfig(
  home = config.paths.home,
): ModelsConfigFile | null {
  const path = modelsFilePath(home);
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`模型配置文件不是合法 JSON：${path}`);
  }
  return validateModelsConfig(raw, path);
}

export function writeModelsConfig(
  data: ModelsConfigFile,
  home = config.paths.home,
): void {
  const checked = validateModelsConfig(data, "待写入的模型配置");
  writeJsonAtomic(modelsFilePath(home), checked);
}

/** 同目录临时文件 + rename；同目录保证 rename 原子。 */
export function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temp, path);
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // 清理失败不掩盖原错误
    }
    throw error;
  }
}

/** 读接口的统一起点：文件存在但内容坏 → 抛错（不静默回退旧 env）。 */
export function readModelsConfigOrEmpty(
  home = config.paths.home,
): ModelsConfigFile {
  return readModelsConfig(home) ?? emptyModelsConfig();
}

// eslint-disable-next-line complexity -- 配置文件是多段并列字段的显式校验（每一段都给出具体错误）；拆散会丢掉来源上下文
export function validateModelsConfig(
  value: unknown,
  source = "models.json",
): ModelsConfigFile {
  if (!isRecord(value)) throw new Error(`${source}：顶层必须是对象`);
  const allowed = new Set(["defaultModel", "configured", "customProviders"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${source}：不认识的字段「${key}」`);
  }
  const result = emptyModelsConfig();
  if (value.defaultModel !== undefined && value.defaultModel !== null) {
    result.defaultModel = validateModelRef(value.defaultModel, source);
  }
  if (value.configured !== undefined) {
    if (!isRecord(value.configured)) {
      throw new Error(`${source}：configured 必须是对象`);
    }
    for (const [provider, models] of Object.entries(value.configured)) {
      if (!Array.isArray(models)) {
        throw new Error(`${source}：configured.${provider} 必须是数组`);
      }
      result.configured[provider] = models.map((model) =>
        validateSnapshot(model, `${source}：configured.${provider}`),
      );
      assertUniqueIds(
        result.configured[provider],
        `${source}：configured.${provider}`,
      );
    }
  }
  if (value.customProviders !== undefined) {
    if (!isRecord(value.customProviders)) {
      throw new Error(`${source}：customProviders 必须是对象`);
    }
    for (const [id, provider] of Object.entries(value.customProviders)) {
      if (!id.startsWith("custom-")) {
        throw new Error(
          `${source}：自定义 provider id 必须以 custom- 开头（${id}）`,
        );
      }
      result.customProviders[id] = validateCustomProvider(
        provider,
        `${source}：customProviders.${id}`,
      );
    }
  }
  const customIds = Object.keys(result.customProviders);
  if (customIds.some((id) => id in result.configured)) {
    throw new Error(`${source}：自定义 provider id 与内置已配置 id 重名`);
  }
  if (result.defaultModel)
    assertModelRefConfigured(result, result.defaultModel);
  return result;
}

export function newCustomProviderId(): string {
  return `custom-${randomBytes(5).toString("hex")}`;
}

export function cloneModelsConfig(data: ModelsConfigFile): ModelsConfigFile {
  return JSON.parse(JSON.stringify(data)) as ModelsConfigFile;
}

function validateModelRef(value: unknown, source: string): ModelRef {
  if (!isRecord(value)) throw new Error(`${source}：defaultModel 必须是对象`);
  const provider = requiredString(
    value.provider,
    `${source}：defaultModel.provider`,
  );
  const model = requiredString(value.model, `${source}：defaultModel.model`);
  return { provider, model };
}

export function validateSnapshot(
  value: unknown,
  source = "模型快照",
): ModelSnapshot {
  if (!isRecord(value)) throw new Error(`${source}：必须是对象`);
  const id = requiredString(value.id, `${source}.id`);
  const nameValue = value.name;
  if (nameValue !== undefined && typeof nameValue !== "string") {
    throw new Error(`${source}.name 必须是字符串`);
  }
  return {
    id,
    name: (nameValue ?? "").trim() || id,
    contextWindow: positiveInt(value.contextWindow, `${source}.contextWindow`),
    maxTokens: positiveInt(value.maxTokens, `${source}.maxTokens`),
  };
}

export function validateCustomProvider(
  value: unknown,
  source = "自定义厂商",
): CustomProviderConfig {
  if (!isRecord(value)) throw new Error(`${source}：必须是对象`);
  const name = requiredString(value.name, `${source}.name`);
  const baseUrl = requiredString(value.baseUrl, `${source}.baseUrl`);
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`${source}.baseUrl 不是合法 URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${source}.baseUrl 只接受 http/https`);
  }
  if (!Array.isArray(value.models) || value.models.length === 0) {
    throw new Error(`${source}：至少要有一个模型`);
  }
  const models = value.models.map((model) =>
    validateSnapshot(model, `${source}.models`),
  );
  assertUniqueIds(models, `${source}.models`);
  return { name, baseUrl, models };
}

function assertUniqueIds(models: ModelSnapshot[], source: string): void {
  const seen = new Set<string>();
  for (const model of models) {
    if (seen.has(model.id))
      throw new Error(`${source}：模型 id 重复（${model.id}）`);
    seen.add(model.id);
  }
}

export function assertModelRefConfigured(
  data: ModelsConfigFile,
  ref: ModelRef,
): void {
  const builtin = data.configured[ref.provider];
  if (builtin?.some((model) => model.id === ref.model)) return;
  const custom = data.customProviders[ref.provider];
  if (custom?.models.some((model) => model.id === ref.model)) return;
  throw new Error(`默认模型指向不存在的模型：${ref.provider}/${ref.model}`);
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} 必须是非空字符串`);
  }
  return value.trim();
}

function positiveInt(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} 必须是正整数`);
  }
  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
