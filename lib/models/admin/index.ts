// ============================================================
// lib/models/admin —— 配置页背后的读写操作（C25）
// ============================================================
// 路由只做解析/状态码；校验、写文件、清理默认模型都在这里。
// 所有函数每次从磁盘读、写回时原子替换；key 只写 auth 文件、不返回。
// ============================================================

import { config } from "@/lib/config";
import { BUILTIN_BRANDS, BUILTIN_BY_ID, snapshotsOfBuiltin } from "../catalog";
import { credentialStoreFor, maskApiKey } from "../auth";
import {
  cloneModelsConfig,
  emptyModelsConfig,
  newCustomProviderId,
  readModelsConfig,
  validateCustomProvider,
  validateSnapshot,
  writeModelsConfig,
} from "../config";
import {
  buildModelsForConfig,
  builtinSnapshotsFor,
  infoForRef,
} from "../runtime";
import { reasoningStateOf } from "../reasoning";
import type {
  ConfiguredEntryDto,
  ModelRef,
  ModelSnapshot,
  ModelsConfigDto,
  ModelsConfigFile,
  ModelsPickerDto,
  ModelsPickerGroupDto,
} from "../types";

export async function getModelsConfigView(
  home = config.paths.home,
): Promise<ModelsConfigDto> {
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  const credentials = credentialStoreFor(home);
  const models = buildModelsForConfig(data, credentials);
  const configured: ConfiguredEntryDto[] = [];

  for (const [provider, snapshots] of Object.entries(data.configured)) {
    if (snapshots.length === 0) continue;
    const def = BUILTIN_BY_ID.get(provider);
    if (!def) continue;
    const storedKey = await credentials.storedApiKey(provider);
    let auth;
    try {
      auth = await models.getAuth(provider);
    } catch {
      auth = undefined;
    }
    const missing = snapshots.filter(
      (snapshot) => !models.getModel(provider, snapshot.id),
    );
    const available = Boolean(auth) && snapshots.length > missing.length;
    configured.push({
      key: provider,
      kind: "builtin",
      provider,
      brandKey: def.brandKey,
      name: def.providerName,
      hasKey: Boolean(storedKey),
      ...(storedKey ? { keyHint: maskApiKey(storedKey) } : {}),
      available,
      ...(available
        ? {}
        : {
            unavailableReason: !auth
              ? "未配置可用的 API key"
              : "这些模型已不在当前 pi-ai 目录中",
          }),
      models: snapshots,
    });
  }

  for (const [provider, custom] of Object.entries(data.customProviders)) {
    const storedKey = await credentials.storedApiKey(provider);
    configured.push({
      key: provider,
      kind: "custom",
      provider,
      name: custom.name,
      hasKey: Boolean(storedKey),
      ...(storedKey ? { keyHint: maskApiKey(storedKey) } : {}),
      available: custom.models.length > 0,
      models: custom.models,
      baseUrl: custom.baseUrl,
    });
  }

  return {
    brands: BUILTIN_BRANDS,
    configured,
    defaultModel: data.defaultModel ?? null,
    mockMode: config.modelSecrets.mockMode,
  };
}

/** 保存本次新勾选的内置模型；只接受 pi-ai 当前目录里的 id。 */
export async function saveBuiltinSelection(params: {
  home?: string;
  provider: string;
  modelIds: string[];
  apiKey?: string;
}): Promise<ModelsConfigFile> {
  const { provider, modelIds } = params;
  const home = params.home ?? config.paths.home;
  if (!BUILTIN_BY_ID.has(provider))
    throw new Error(`不认识的内置厂商：${provider}`);
  const unique = [...new Set(modelIds)];
  if (unique.length === 0) throw new Error("至少勾选一个本次要添加的模型。");
  const validIds = new Set(snapshotsOfBuiltin(provider).map((m) => m.id));
  const unknown = unique.filter((id) => !validIds.has(id));
  if (unknown.length > 0) {
    throw new Error(`这些模型不在当前 pi-ai 目录里：${unknown.join("、")}`);
  }
  const snapshots = builtinSnapshotsFor(provider, unique);
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  const next = cloneModelsConfig(data);
  const existing = next.configured[provider] ?? [];
  const existingIds = new Set(existing.map((m) => m.id));
  const additions = snapshots.filter((m) => !existingIds.has(m.id));
  if (additions.length === 0) throw new Error("勾选的模型都已经添加过了。");

  const credentials = credentialStoreFor(home);
  const key = params.apiKey?.trim();
  if (key) await credentials.setApiKey(provider, key);
  const models = buildModelsForConfig(next, credentials);
  const auth = await models.getAuth(provider);
  if (!auth) {
    throw new Error("还没有可用的 API key：请先填写 API key。");
  }
  next.configured[provider] = [...existing, ...additions];
  if (!next.defaultModel) {
    next.defaultModel = { provider, model: additions[0].id };
  }
  writeModelsConfig(next, home);
  return next;
}

/**
 * 删掉某个 provider 的若干模型后，默认模型该变成什么。
 * 只处理「默认模型正好指向被删项」：同供应商剩下的第一项接班；没有剩余 → 清空。
 * 默认模型不在这个供应商（或没被删）→ 返回 undefined（调用方不动它）。
 */
export function defaultModelAfterRemoval(
  data: ModelsConfigFile,
  params: { provider: string; removedIds: readonly string[] },
): { from: ModelRef; to: ModelRef | null } | undefined {
  const from = data.defaultModel;
  if (!from || from.provider !== params.provider) return undefined;
  if (!params.removedIds.includes(from.model)) return undefined;
  const remaining = providerModelsOf(data, params.provider).filter(
    (model) => !params.removedIds.includes(model.id),
  );
  return {
    from: { ...from },
    to: remaining[0]
      ? { provider: params.provider, model: remaining[0].id }
      : null,
  };
}

/**
 * 删单个模型（内置 / 自定义都走这里）：
 * 保留同供应商其余模型与已存 key；最后一个模型不许删；默认模型被删则接班。
 */
export async function deleteModel(params: {
  home?: string;
  provider: string;
  modelId: string;
}): Promise<ModelsConfigFile> {
  const home = params.home ?? config.paths.home;
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  const next = cloneModelsConfig(data);
  const builtin = next.configured[params.provider];
  if (builtin) {
    if (!builtin.some((model) => model.id === params.modelId)) {
      throw new Error(`这个供应商没有模型：${params.modelId}`);
    }
    if (builtin.length <= 1) {
      throw new Error(lastModelErrorOf(params.provider));
    }
    next.configured[params.provider] = builtin.filter(
      (model) => model.id !== params.modelId,
    );
  } else {
    const custom = next.customProviders[params.provider];
    if (!custom) throw new Error(`没有这个已配置的厂商：${params.provider}`);
    if (!custom.models.some((model) => model.id === params.modelId)) {
      throw new Error(`这个供应商没有模型：${params.modelId}`);
    }
    if (custom.models.length <= 1) {
      throw new Error(`「${custom.name}」的${lastModelTail()}`);
    }
    custom.models = custom.models.filter(
      (model) => model.id !== params.modelId,
    );
  }
  applyDefaultAfterRemoval(next, params.provider, [params.modelId]);
  writeModelsConfig(next, home);
  return next;
}

/** 一次保存只允许删一个模型（用户 2026-12-29 定：只能一个一个删） */
export const ONE_MODEL_AT_A_TIME_MESSAGE =
  "一次只能删除一个模型，保存后再删下一个。";

/**
 * 内置厂商「编辑」保存：可选地更新 key、可选地删掉一个模型。
 * 取代原来只换 key 的 updateBuiltinKey；key 留空 = 保留原 key。
 */
export async function saveBuiltinProviderEdit(params: {
  home?: string;
  provider: string;
  apiKey?: string;
  removeModelId?: string;
}): Promise<ModelsConfigFile> {
  const home = params.home ?? config.paths.home;
  if (!BUILTIN_BY_ID.has(params.provider)) {
    throw new Error(`不认识的内置厂商：${params.provider}`);
  }
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  const next = cloneModelsConfig(data);
  const existing = next.configured[params.provider] ?? [];
  if (existing.length === 0) {
    throw new Error("这个厂商还没有已配置的模型。");
  }
  const removeIds = params.removeModelId ? [params.removeModelId] : [];
  const unknown = removeIds.filter(
    (id) => !existing.some((model) => model.id === id),
  );
  if (unknown.length > 0) {
    throw new Error(`要删除的模型不存在：${unknown.join("、")}`);
  }
  const remaining = existing.filter((model) => !removeIds.includes(model.id));
  if (remaining.length === 0) {
    throw new Error(lastModelErrorOf(params.provider));
  }
  const credentials = credentialStoreFor(home);
  const key = params.apiKey?.trim();
  if (key) await credentials.setApiKey(params.provider, key);
  if (!(await credentials.storedApiKey(params.provider))) {
    throw new Error("这个厂商还没有可用的 API key：请先填写 API key。");
  }
  next.configured[params.provider] = remaining;
  applyDefaultAfterRemoval(next, params.provider, removeIds);
  writeModelsConfig(next, home);
  return next;
}

export async function saveCustomProvider(params: {
  home?: string;
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  models: unknown;
}): Promise<{ id: string; config: ModelsConfigFile }> {
  const home = params.home ?? config.paths.home;
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  const next = cloneModelsConfig(data);
  const id = params.id ?? newCustomProviderId();
  if (params.id !== undefined) {
    if (!params.id.startsWith("custom-") || !next.customProviders[params.id]) {
      throw new Error("要编辑的自定义厂商不存在。");
    }
  }
  if (BUILTIN_BY_ID.has(id))
    throw new Error("自定义厂商 id 不能占用内置厂商。");
  const previous =
    params.id !== undefined ? next.customProviders[id] : undefined;
  const cleanModels = Array.isArray(params.models)
    ? params.models.map((model) => validateSnapshot(model, "自定义厂商的模型"))
    : [];
  const provider = validateCustomProvider(
    {
      name: params.name,
      baseUrl: params.baseUrl,
      models: cleanModels,
    },
    "自定义厂商",
  );
  const removedIds = previous
    ? previous.models
        .filter(
          (model) => !provider.models.some((kept) => kept.id === model.id),
        )
        .map((model) => model.id)
    : [];
  if (removedIds.length > 1) {
    throw new Error(ONE_MODEL_AT_A_TIME_MESSAGE);
  }
  next.customProviders[id] = provider;
  if (!next.defaultModel) {
    next.defaultModel = { provider: id, model: provider.models[0].id };
  }
  applyDefaultAfterRemoval(next, id, removedIds);
  writeModelsConfig(next, home);
  const key = params.apiKey?.trim();
  if (key) {
    const credentials = credentialStoreFor(home);
    await credentials.setApiKey(id, key);
  }
  return { id, config: next };
}

export async function deleteModelProvider(params: {
  home?: string;
  provider: string;
}): Promise<ModelsConfigFile> {
  const home = params.home ?? config.paths.home;
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  const next = cloneModelsConfig(data);
  if (next.customProviders[params.provider]) {
    delete next.customProviders[params.provider];
    clearDefaultIfMatches(next, (ref) => ref.provider === params.provider);
    writeModelsConfig(next, home);
    await credentialStoreFor(home).deleteKey(params.provider);
    return next;
  }
  if (next.configured[params.provider]) {
    delete next.configured[params.provider];
    clearDefaultIfMatches(next, (ref) => ref.provider === params.provider);
    writeModelsConfig(next, home);
    // 与原型删除文案一致：删除已配置厂商时也清除它已保存的密钥
    // （环境变量不归我们管，删不掉）。
    await credentialStoreFor(home).deleteKey(params.provider);
    return next;
  }
  throw new Error(`没有这个已配置的厂商：${params.provider}`);
}

export async function setDefaultModel(params: {
  home?: string;
  ref: ModelRef | null;
}): Promise<ModelsConfigFile> {
  const home = params.home ?? config.paths.home;
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  if (params.ref === null) {
    const next = cloneModelsConfig(data);
    delete next.defaultModel;
    writeModelsConfig(next, home);
    return next;
  }
  const info = infoForRef(data, params.ref);
  if (!info) throw new Error("默认模型必须指向当前已配置的模型。");
  const credentials = credentialStoreFor(home);
  const models = buildModelsForConfig(data, credentials);
  if (info.kind === "builtin" && !(await models.getAuth(params.ref.provider))) {
    throw new Error("这个模型所在的厂商还没有可用的 API key。");
  }
  if (!models.getModel(params.ref.provider, params.ref.model)) {
    throw new Error("这个模型已不在当前 pi-ai 目录中，不能设为默认。");
  }
  const next = cloneModelsConfig(data);
  next.defaultModel = {
    provider: params.ref.provider,
    model: params.ref.model,
  };
  writeModelsConfig(next, home);
  return next;
}

export type SessionModelView = {
  current: ModelsPickerDto["current"];
  groups: ModelsPickerGroupDto[];
  error?: string;
};

/**
 * 选择器数据：可用模型分组 + 当前有效选择（不可用时也如实给出原因）。
 * sessionRef 来自会话最新 model 条目；没有则用默认模型。
 */
// eslint-disable-next-line complexity -- 同时判 mock / 旧 env / 内置认证 / 自定义四类分支，逻辑是线性的查表与状态组装
export async function getPickerData(params: {
  home?: string;
  sessionRef?: ModelRef;
  /** 会话最新一条 reasoning 条目的 level（没有则用模型默认档位） */
  sessionReasoning?: string;
}): Promise<ModelsPickerDto> {
  const home = params.home ?? config.paths.home;
  if (config.modelSecrets.mockMode) {
    return {
      groups: [],
      current: {
        provider: "mock",
        model: "mock",
        providerName: "离线教学",
        modelName: "Mock",
        contextWindow: config.provider.contextWindow,
        available: true,
        kind: "mock",
      },
      mockMode: true,
      reasoning: { current: null, options: [] },
    };
  }
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  const credentials = credentialStoreFor(home);
  const models = buildModelsForConfig(data, credentials);
  const groups: ModelsPickerGroupDto[] = [];
  for (const [provider, snapshots] of Object.entries(data.configured)) {
    if (snapshots.length === 0) continue;
    const def = BUILTIN_BY_ID.get(provider);
    if (!def) continue;
    let auth;
    try {
      auth = await models.getAuth(provider);
    } catch {
      auth = undefined;
    }
    if (!auth) continue;
    const usable = snapshots.filter((snapshot) =>
      models.getModel(provider, snapshot.id),
    );
    if (usable.length > 0) {
      groups.push({
        provider,
        providerName: def.providerName,
        kind: "builtin",
        models: usable,
      });
    }
  }
  for (const [provider, custom] of Object.entries(data.customProviders)) {
    if (custom.models.length > 0) {
      groups.push({
        provider,
        providerName: custom.name,
        kind: "custom",
        models: custom.models,
      });
    }
  }
  const ref = params.sessionRef ?? data.defaultModel;
  if (!ref) {
    return {
      groups,
      current: null,
      error: "还没有可用模型，请去「配置 → 模型」添加。",
      mockMode: false,
      reasoning: { current: null, options: [] },
    };
  }
  const info = infoForRef(data, ref);
  if (!info) {
    return {
      groups,
      current: {
        provider: ref.provider,
        model: ref.model,
        providerName: ref.provider,
        modelName: ref.model,
        contextWindow: 0,
        available: false,
        error: "当前模型已不在已配置的模型里，请重新选择或去配置。",
        kind: ref.provider.startsWith("custom-") ? "custom" : "builtin",
      },
      mockMode: false,
      reasoning: { current: null, options: [] },
    };
  }
  let available = true;
  let error: string | undefined;
  if (info.kind === "builtin") {
    let auth;
    try {
      auth = await models.getAuth(ref.provider);
    } catch {
      auth = undefined;
    }
    if (!auth || !models.getModel(ref.provider, ref.model)) {
      available = false;
      error = !auth
        ? "当前模型的 API key 不可用，请去配置里补上。"
        : "当前模型已不在 pi-ai 目录中，请重新添加。";
    }
  }
  const piModel = models.getModel(ref.provider, ref.model);
  const reasoning =
    available && piModel
      ? reasoningStateOf(piModel, params.sessionReasoning)
      : { current: null, options: [] };
  return {
    groups,
    current: {
      provider: ref.provider,
      model: ref.model,
      providerName: info.providerName,
      modelName: info.modelName,
      contextWindow: info.contextWindow,
      available,
      ...(error ? { error } : {}),
      kind: info.kind,
    },
    mockMode: false,
    reasoning,
  };
}

function clearDefaultIfMatches(
  data: ModelsConfigFile,
  predicate: (ref: ModelRef) => boolean,
): void {
  if (data.defaultModel && predicate(data.defaultModel))
    delete data.defaultModel;
}

function providerModelsOf(
  data: ModelsConfigFile,
  provider: string,
): readonly ModelSnapshot[] {
  return (
    data.configured[provider] ?? data.customProviders[provider]?.models ?? []
  );
}

function applyDefaultAfterRemoval(
  data: ModelsConfigFile,
  provider: string,
  removedIds: readonly string[],
): void {
  const change = defaultModelAfterRemoval(data, { provider, removedIds });
  if (!change) return;
  if (change.to) data.defaultModel = change.to;
  else delete data.defaultModel;
}

function lastModelTail(): string {
  return "最后一个模型不能单独删除；要清掉请删除整个供应商。";
}

function lastModelErrorOf(providerId: string): string {
  const name = BUILTIN_BY_ID.get(providerId)?.providerName ?? providerId;
  return `「${name}」的${lastModelTail()}`;
}
