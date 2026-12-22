// ============================================================
// lib/models/admin —— 配置页背后的读写操作（C25）
// ============================================================
// 路由只做解析/状态码；校验、写文件、清理默认模型都在这里。
// 所有函数每次从磁盘读、写回时原子替换；key 只写 auth 文件、不返回。
// ============================================================

import { config } from "@/lib/config";
import { BUILTIN_BRANDS, BUILTIN_BY_ID, snapshotsOfBuiltin } from "../catalog";
import { credentialStoreFor } from "../auth";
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
  ModelsConfigDto,
  ModelsConfigFile,
  ModelsPickerDto,
  ModelsPickerGroupDto,
} from "../types";

export async function getModelsConfigView(
  home = config.paths.home,
): Promise<ModelsConfigDto> {
  const file = readModelsConfig(home);
  const data = file ?? emptyModelsConfig();
  const credentials = credentialStoreFor(home);
  const models = buildModelsForConfig(data, credentials);
  const configured: ConfiguredEntryDto[] = [];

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
      hasKey: Boolean(auth),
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
    configured.push({
      key: provider,
      kind: "custom",
      provider,
      name: custom.name,
      hasKey: await credentials.hasStoredKey(provider),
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
    legacy: file === null,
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
    throw new Error("还没有可用的 API key：请先填写，或配置对应环境变量。");
  }
  next.configured[provider] = [...existing, ...additions];
  if (!next.defaultModel) {
    next.defaultModel = { provider, model: additions[0].id };
  }
  writeModelsConfig(next, home);
  return next;
}

export async function updateBuiltinKey(params: {
  home?: string;
  provider: string;
  apiKey: string;
}): Promise<ModelsConfigFile> {
  const home = params.home ?? config.paths.home;
  if (!BUILTIN_BY_ID.has(params.provider))
    throw new Error(`不认识的内置厂商：${params.provider}`);
  const key = params.apiKey.trim();
  if (!key) throw new Error("新的 API key 不能为空。");
  const data = readModelsConfig(home) ?? emptyModelsConfig();
  if ((data.configured[params.provider] ?? []).length === 0) {
    throw new Error("这个厂商还没有已配置的模型。");
  }
  const credentials = credentialStoreFor(home);
  await credentials.setApiKey(params.provider, key);
  const next = cloneModelsConfig(data);
  const models = buildModelsForConfig(next, credentials);
  if (!(await models.getAuth(params.provider))) {
    throw new Error("该 API key 未能让这个厂商变为可用。");
  }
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
  next.customProviders[id] = provider;
  if (!next.defaultModel) {
    next.defaultModel = { provider: id, model: provider.models[0].id };
  }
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
  const data = readModelsConfig(home);
  if (!data) {
    return {
      groups: [],
      current: {
        provider: "legacy",
        model: config.provider.model,
        providerName: config.provider.label,
        modelName: config.provider.model,
        contextWindow: config.provider.contextWindow,
        available: true,
        kind: "legacy",
      },
      mockMode: false,
      reasoning: { current: null, options: [] },
    };
  }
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
