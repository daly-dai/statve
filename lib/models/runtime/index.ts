// ============================================================
// lib/models/runtime —— 解析「这个会话现在该用哪个模型」（C25）
// ============================================================
// 优先级：MOCK → 会话 settings 快照（旧 model / reasoning 条目只读兼容）
//          → models.json 默认模型 → 旧 env 路径。
// models.json 存在但没默认 / 不可用时明确报错，不静默回退旧 env。
// ============================================================

import type { Api, Model, MutableModels } from "@earendil-works/pi-ai";
import { config } from "@/lib/config";
import { credentialStoreFor, type FileCredentialStore } from "../auth";
import {
  BUILTIN_BY_ID,
  createBuiltinModels,
  registerCustomProviders,
  snapshotsOfBuiltin,
} from "../catalog";
import { readModelsConfig } from "../config";
import { PiAiModel } from "../pi-ai-model";
import type {
  ModelInfo,
  ModelRef,
  ModelSnapshot,
  ModelsConfigFile,
  ReasoningState,
} from "../types";
import { reasoningForRequest, reasoningStateOf } from "../reasoning";
import { estimateTokens, type JsonlSessionStore } from "@/lib/session";
import type { TeachingModel } from "@/lib/model";
import { MockModel } from "@/lib/mockModel";
import { selectModel } from "@/lib/selectModel";

export type ResolvedSessionModel =
  | {
      ok: true;
      model: TeachingModel;
      info: ModelInfo;
      ref: ModelRef;
      /** 旧 env / MOCK 不写会话条目；内置/自定义首次 run 要钉住 */
      shouldPin: boolean;
      /** 当前会话/模型实际生效的思考档位；界面只读这一份 */
      reasoning: ReasoningState;
    }
  | {
      ok: false;
      error: string;
      /** 如果能从配置里知道当前指向，这里带上（给界面显示不可用状态） */
      ref?: ModelRef;
      info?: ModelInfo;
    };

export type AvailableGroup = {
  provider: string;
  providerName: string;
  kind: "builtin" | "custom";
  models: ModelSnapshot[];
};

export function buildModelsForConfig(
  data: ModelsConfigFile,
  credentials: FileCredentialStore,
): MutableModels {
  const models = createBuiltinModels(credentials);
  registerCustomProviders(models, data.customProviders);
  return models;
}

export async function resolveSessionModel(params: {
  store: JsonlSessionStore;
  home?: string;
  /**
   * 只在辅助调用上覆盖思考档（当前只有 B15 的标题请求传 "off"）：
   * 起名是分类任务，继承会话的思考档只会多付 token + 延迟（pi-web 同款取舍）。
   */
  reasoningOverride?: "off";
}): Promise<ResolvedSessionModel> {
  const { store, home = config.paths.home } = params;
  if (config.modelSecrets.mockMode) {
    return {
      ok: true,
      model: new MockModel(),
      info: {
        provider: "mock",
        model: "mock",
        providerName: "离线教学",
        modelName: "Mock",
        label: "mock",
        kind: "mock",
        contextWindow: config.provider.contextWindow,
        maxTokens: 0,
      },
      ref: { provider: "mock", model: "mock" },
      shouldPin: false,
      reasoning: { current: null, options: [] },
    };
  }

  let data: ModelsConfigFile | null;
  try {
    data = readModelsConfig(home);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  if (data === null) {
    try {
      const selected = selectModel();
      return {
        ok: true,
        model: selected.model,
        info: {
          provider: "legacy",
          model: config.provider.model,
          providerName: config.provider.label,
          modelName: config.provider.model,
          label: selected.label,
          kind: "legacy",
          contextWindow: config.provider.contextWindow,
          maxTokens: 0,
        },
        ref: { provider: "legacy", model: config.provider.model },
        shouldPin: false,
        reasoning: { current: null, options: [] },
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  // 模型与档位必须来自同一份快照：分两次读可能在两次调用间插进新的设置。
  const settings = store.getLatestSettings();
  const ref = settings?.model ?? data.defaultModel;
  if (!ref) {
    return {
      ok: false,
      error:
        "还没有选择模型，也没有设置默认模型。请去「配置 → 模型」添加并选择。",
    };
  }
  return resolveRefWithRuntime({
    data,
    ref,
    home,
    sessionId: store.getSessionId(),
    storedReasoning: params.reasoningOverride ?? settings?.reasoning,
  });
}

async function resolveRefWithRuntime(params: {
  data: ModelsConfigFile;
  ref: ModelRef;
  home: string;
  sessionId: string;
  storedReasoning?: string;
}): Promise<ResolvedSessionModel> {
  const { data, ref, home, sessionId, storedReasoning } = params;
  const info = infoForRef(data, ref);
  if (!info) {
    return {
      ok: false,
      ref,
      error: `当前模型不可用：${ref.provider}/${ref.model} 不在已配置的模型里，请重新选择或去配置。`,
    };
  }
  const credentials = credentialStoreFor(home);
  const models = buildModelsForConfig(data, credentials);
  if (info.kind === "custom") {
    const piModel = models.getModel(ref.provider, ref.model);
    if (!piModel) {
      return {
        ok: false,
        ref,
        info,
        error: `当前模型不可用：找不到 ${info.label}。`,
      };
    }
    return resolvedRuntimeModel({
      models,
      piModel,
      info,
      ref,
      sessionId,
      storedReasoning,
    });
  }
  const def = BUILTIN_BY_ID.get(ref.provider);
  if (!def) {
    return {
      ok: false,
      ref,
      info,
      error: `当前模型不可用：不认识的厂商 ${ref.provider}。`,
    };
  }
  let auth;
  try {
    auth = await models.getAuth(ref.provider);
  } catch (error) {
    return {
      ok: false,
      ref,
      info,
      error: `当前模型不可用的密钥问题：${(error as Error).message}`,
    };
  }
  if (!auth) {
    return {
      ok: false,
      ref,
      info,
      error: `当前模型不可用：${def.providerName} 还没有可用的 API key，请去配置里补上。`,
    };
  }
  const piModel = models.getModel(ref.provider, ref.model);
  if (!piModel) {
    return {
      ok: false,
      ref,
      info,
      error: `当前模型不可用：pi-ai 目录里没有 ${ref.model}，请重新添加或升级依赖。`,
    };
  }
  return resolvedRuntimeModel({
    models,
    piModel,
    info,
    ref,
    sessionId,
    storedReasoning,
  });
}

function resolvedRuntimeModel(params: {
  models: MutableModels;
  piModel: Model<Api>;
  info: ModelInfo;
  ref: ModelRef;
  sessionId: string;
  storedReasoning?: string;
}): ResolvedSessionModel {
  const { models, piModel, info, ref, sessionId, storedReasoning } = params;
  const reasoning = reasoningStateOf(piModel, storedReasoning);
  const requestReasoning = reasoningForRequest(piModel, reasoning.current);
  return {
    ok: true,
    model: new PiAiModel({
      models,
      model: piModel,
      info,
      sessionId,
      ...(requestReasoning ? { reasoning: requestReasoning } : {}),
    }),
    info,
    ref,
    shouldPin: true,
    reasoning,
  };
}

/**
 * 无会话的后台任务（仓库更新摘要）用：MOCK → 默认模型 → 旧 env。
 * 新配置存在但没有默认/不可用 → 明确失败（调用方按既有语义降级）。
 */
export async function resolveDefaultBackgroundModel(
  params: {
    home?: string;
  } = {},
): Promise<ResolvedSessionModel> {
  const home = params.home ?? config.paths.home;
  if (config.modelSecrets.mockMode) return resolveMockModel();
  let data: ModelsConfigFile | null;
  try {
    data = readModelsConfig(home);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  if (data === null) {
    try {
      const selected = selectModel();
      return {
        ok: true,
        model: selected.model,
        info: legacyInfo(selected.label),
        ref: { provider: "legacy", model: config.provider.model },
        shouldPin: false,
        reasoning: { current: null, options: [] },
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }
  if (!data.defaultModel) {
    return { ok: false, error: "还没有设置默认模型。" };
  }
  return resolveRefWithRuntime({
    data,
    ref: data.defaultModel,
    home,
    sessionId: "background",
    // 后台摘要不属于任何会话，不继承用户的档位；能关就关，避免额外思考开销。
    storedReasoning: "off",
  });
}

function resolveMockModel(): ResolvedSessionModel {
  return {
    ok: true,
    model: new MockModel(),
    info: {
      provider: "mock",
      model: "mock",
      providerName: "离线教学",
      modelName: "Mock",
      label: "mock",
      kind: "mock",
      contextWindow: config.provider.contextWindow,
      maxTokens: 0,
    },
    ref: { provider: "mock", model: "mock" },
    shouldPin: false,
    reasoning: { current: null, options: [] },
  };
}

function legacyInfo(label: string): ModelInfo {
  return {
    provider: "legacy",
    model: config.provider.model,
    providerName: config.provider.label,
    modelName: config.provider.model,
    label,
    kind: "legacy",
    contextWindow: config.provider.contextWindow,
    maxTokens: 0,
  };
}

/** 只按配置快照回答「指向哪个模型」，不检查 key；给不可用状态/API 用。 */
export function infoForRef(
  data: ModelsConfigFile,
  ref: ModelRef,
): ModelInfo | undefined {
  const builtinSnapshot = data.configured[ref.provider]?.find(
    (m) => m.id === ref.model,
  );
  if (builtinSnapshot) {
    const providerName =
      BUILTIN_BY_ID.get(ref.provider)?.providerName ?? ref.provider;
    return infoOf({
      kind: "builtin",
      ref,
      providerName,
      snapshot: builtinSnapshot,
    });
  }
  const custom = data.customProviders[ref.provider];
  const customSnapshot = custom?.models.find((m) => m.id === ref.model);
  if (custom && customSnapshot) {
    return infoOf({
      kind: "custom",
      ref,
      providerName: custom.name,
      snapshot: customSnapshot,
    });
  }
  return undefined;
}

function infoOf(input: {
  kind: "builtin" | "custom";
  ref: ModelRef;
  providerName: string;
  snapshot: ModelSnapshot;
}): ModelInfo {
  const { kind, ref, providerName, snapshot } = input;
  return {
    provider: ref.provider,
    model: ref.model,
    providerName,
    modelName: snapshot.name || snapshot.id,
    label: `${providerName} / ${snapshot.name || snapshot.id}`,
    kind,
    contextWindow: snapshot.contextWindow,
    maxTokens: snapshot.maxTokens,
  };
}

/**
 * 选择器要的「当前可用模型」分组：内置必须认证可用且目录里还有这个 id；
 * 自定义 provider 始终视为可用（key 可空）。保序、不去重重复配置。
 */
export async function availableGroups(params: {
  data: ModelsConfigFile;
  models: MutableModels;
}): Promise<AvailableGroup[]> {
  const { data, models } = params;
  const groups: AvailableGroup[] = [];
  for (const [provider, configured] of Object.entries(data.configured)) {
    if (configured.length === 0) continue;
    const def = BUILTIN_BY_ID.get(provider);
    if (!def) continue;
    let auth;
    try {
      auth = await models.getAuth(provider);
    } catch {
      auth = undefined;
    }
    if (!auth) continue;
    const usable = configured.filter((snapshot) =>
      Boolean(models.getModel(provider, snapshot.id)),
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
    if (custom.models.length === 0) continue;
    groups.push({
      provider,
      providerName: custom.name,
      kind: "custom",
      models: custom.models,
    });
  }
  return groups;
}

/** 新勾选的内置模型要落进快照：只认 pi-ai 目录里当前存在的 id。 */
export function builtinSnapshotsFor(
  providerId: string,
  ids: readonly string[],
): ModelSnapshot[] {
  const catalog = new Map(snapshotsOfBuiltin(providerId).map((m) => [m.id, m]));
  const result: ModelSnapshot[] = [];
  for (const id of ids) {
    const snapshot = catalog.get(id);
    if (snapshot) result.push(snapshot);
  }
  return result;
}

export type ContextCapacityFailure = {
  code: "context_too_large";
  message: string;
  currentTokens: number;
  contextWindow: number;
  limit: number;
};

/**
 * 发前/切换前容量检查（C25）。返回 null = 装得下。
 * 这里的估算是我们既有的本地估算（与圆环同一把尺）；不调模型、不压缩。
 */
export function contextCapacityFailure(params: {
  store: JsonlSessionStore;
  contextWindow: number;
  /** 即将发出的新消息（用户原文）；切换检查时不传 */
  upcomingText?: string;
}): ContextCapacityFailure | null {
  const { store, contextWindow, upcomingText } = params;
  const limit = Math.max(0, contextWindow - config.provider.reserveTokens);
  const base = estimateTokens(store.buildContext());
  const upcoming = upcomingText ? Math.ceil(upcomingText.length / 2) : 0;
  const currentTokens = base + upcoming;
  if (currentTokens <= limit) return null;
  return {
    code: "context_too_large",
    message:
      `当前对话约 ${currentTokens} tokens，超过这个模型的安全线 ${limit}（窗口 ${contextWindow}，预留 ${config.provider.reserveTokens}）。` +
      "请先用能装下它的当前模型执行 /compact 压缩，再切换或发送；不会自动改用别的模型。",
    currentTokens,
    contextWindow,
    limit,
  };
}
