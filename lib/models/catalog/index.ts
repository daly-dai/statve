// ============================================================
// lib/models/catalog —— 本批内置厂商目录（C25）
// ============================================================
// 只注册用户确认的国内厂商（含其国内/国际入口与套餐入口）。
// 协议层全部交给 pi-ai；这里是一张静态表 + 取模型快照的纯查询。
// ============================================================

import {
  createModels,
  createProvider,
  type Model,
  type MutableModels,
  type Provider,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { qwenTokenPlanProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan";
import { qwenTokenPlanCnProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan-cn";
import { qwenTokenPlanIndividualProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan-individual";
import { qwenTokenPlanIndividualCnProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan-individual-cn";
import { zaiProvider } from "@earendil-works/pi-ai/providers/zai";
import { zaiCodingCnProvider } from "@earendil-works/pi-ai/providers/zai-coding-cn";
import { moonshotaiProvider } from "@earendil-works/pi-ai/providers/moonshotai";
import { moonshotaiCnProvider } from "@earendil-works/pi-ai/providers/moonshotai-cn";
import { minimaxProvider } from "@earendil-works/pi-ai/providers/minimax";
import { minimaxCnProvider } from "@earendil-works/pi-ai/providers/minimax-cn";
import { xiaomiProvider } from "@earendil-works/pi-ai/providers/xiaomi";
import { xiaomiTokenPlanCnProvider } from "@earendil-works/pi-ai/providers/xiaomi-token-plan-cn";
import { xiaomiTokenPlanAmsProvider } from "@earendil-works/pi-ai/providers/xiaomi-token-plan-ams";
import { xiaomiTokenPlanSgpProvider } from "@earendil-works/pi-ai/providers/xiaomi-token-plan-sgp";
import type { AuthContext, CredentialStore } from "@earendil-works/pi-ai";
import { bailianProvider } from "./bailian";
import { bailianCodingProvider } from "./bailian-coding";
import type {
  BuiltinBrandDto,
  CustomProviderConfig,
  ModelSnapshot,
  ModelsConfigFile,
} from "../types";

export type BuiltinProviderDef = {
  providerId: string;
  brandKey: string;
  providerName: string;
  factory: () => Provider;
};

type BrandSource = {
  key: string;
  label: string;
  icon: string;
  hint?: string;
  custom?: boolean;
  options: Array<{
    providerId: string;
    label: string;
    factory?: () => Provider;
  }>;
};

const BRAND_SOURCES: BrandSource[] = [
  {
    key: "deepseek",
    label: "DeepSeek",
    icon: "D",
    options: [
      { providerId: "deepseek", label: "DeepSeek", factory: deepseekProvider },
    ],
  },
  {
    key: "qwen-token-plan",
    label: "通义千问 Token Plan",
    icon: "千",
    options: [
      {
        providerId: "qwen-token-plan-individual-cn",
        label: "个人版 · 国内",
        factory: qwenTokenPlanIndividualCnProvider,
      },
      {
        providerId: "qwen-token-plan-individual",
        label: "个人版 · 国际",
        factory: qwenTokenPlanIndividualProvider,
      },
      {
        providerId: "qwen-token-plan-cn",
        label: "团队版 · 国内",
        factory: qwenTokenPlanCnProvider,
      },
      {
        providerId: "qwen-token-plan",
        label: "团队版 · 国际",
        factory: qwenTokenPlanProvider,
      },
    ],
  },
  {
    key: "bailian",
    label: "阿里云百炼",
    icon: "百",
    options: [
      {
        providerId: "bailian",
        label: "通用（按量计费）",
        factory: bailianProvider,
      },
      {
        providerId: "bailian-coding",
        label: "Coding Plan",
        factory: bailianCodingProvider,
      },
    ],
  },
  {
    key: "zai",
    label: "智谱 GLM",
    icon: "智",
    options: [
      { providerId: "zai", label: "Z.AI（通用）", factory: zaiProvider },
      {
        providerId: "zai-coding-cn",
        label: "Z.AI Coding（国内）",
        factory: zaiCodingCnProvider,
      },
    ],
  },
  {
    key: "moonshotai",
    label: "月之暗面 Kimi",
    icon: "K",
    options: [
      {
        providerId: "moonshotai-cn",
        label: "国内",
        factory: moonshotaiCnProvider,
      },
      { providerId: "moonshotai", label: "国际", factory: moonshotaiProvider },
    ],
  },
  {
    key: "minimax",
    label: "MiniMax",
    icon: "M",
    options: [
      { providerId: "minimax-cn", label: "国内", factory: minimaxCnProvider },
      { providerId: "minimax", label: "国际", factory: minimaxProvider },
    ],
  },
  {
    key: "xiaomi",
    label: "小米",
    icon: "米",
    options: [
      {
        providerId: "xiaomi",
        label: "Xiaomi（通用）",
        factory: xiaomiProvider,
      },
      {
        providerId: "xiaomi-token-plan-cn",
        label: "Token Plan · 国内",
        factory: xiaomiTokenPlanCnProvider,
      },
      {
        providerId: "xiaomi-token-plan-ams",
        label: "Token Plan · 阿姆斯特丹",
        factory: xiaomiTokenPlanAmsProvider,
      },
      {
        providerId: "xiaomi-token-plan-sgp",
        label: "Token Plan · 新加坡",
        factory: xiaomiTokenPlanSgpProvider,
      },
    ],
  },
  {
    key: "custom",
    label: "OpenAI 兼容",
    icon: "{}",
    hint: "百炼等端点",
    custom: true,
    options: [],
  },
];

function providerNameOf(brand: BrandSource, optionLabel: string): string {
  return brand.options.length <= 1
    ? brand.label
    : `${brand.label} · ${optionLabel}`;
}

const builtinList: BuiltinProviderDef[] = [];
for (const brand of BRAND_SOURCES) {
  for (const option of brand.options) {
    if (!option.factory) continue;
    builtinList.push({
      providerId: option.providerId,
      brandKey: brand.key,
      providerName: providerNameOf(brand, option.label),
      factory: option.factory,
    });
  }
}

export const BUILTIN_PROVIDERS: readonly BuiltinProviderDef[] = builtinList;

export const BUILTIN_BY_ID: ReadonlyMap<string, BuiltinProviderDef> = new Map(
  builtinList.map((entry) => [entry.providerId, entry]),
);

export const BUILTIN_BRANDS: BuiltinBrandDto[] = BRAND_SOURCES.map((brand) => ({
  key: brand.key,
  label: brand.label,
  icon: brand.icon,
  ...(brand.hint ? { hint: brand.hint } : {}),
  ...(brand.custom ? { custom: true } : {}),
  options: brand.options.map((option) => ({
    provider: option.providerId,
    label: option.label,
  })),
}));

export function providerNameOfId(providerId: string): string {
  return BUILTIN_BY_ID.get(providerId)?.providerName ?? providerId;
}

/**
 * 只认注入的凭据存储：pi-ai 默认会去读 process.env 和环境里的认证文件，
 * 我们要求模型密钥只能来自「配置 → 模型」保存的那一份。
 */
const STORED_ONLY_AUTH_CONTEXT: AuthContext = {
  env: async () => undefined,
  fileExists: async () => false,
};

/** 注册本批所有内置 provider 的 Models 集合（带凭据存储）。 */
export function createBuiltinModels(
  credentials?: CredentialStore,
): MutableModels {
  const models = createModels({
    ...(credentials ? { credentials } : {}),
    authContext: STORED_ONLY_AUTH_CONTEXT,
  });
  for (const entry of BUILTIN_PROVIDERS) models.setProvider(entry.factory());
  return models;
}

export function snapshotsOfBuiltin(providerId: string): ModelSnapshot[] {
  const def = BUILTIN_BY_ID.get(providerId);
  if (!def) return [];
  const provider = def.factory();
  const models = createModels();
  models.setProvider(provider);
  return models.getModels(providerId).map(snapshotOfModel);
}

export function snapshotOfModel(model: {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
}): ModelSnapshot {
  return {
    id: model.id,
    name: model.name || model.id,
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
  };
}

export function builtinBaseUrl(providerId: string): string {
  const provider = BUILTIN_BY_ID.get(providerId)?.factory();
  if (!provider) return "";
  if (provider.baseUrl) return provider.baseUrl;
  const models = createModels();
  models.setProvider(provider);
  return models.getModels(providerId)[0]?.baseUrl ?? "";
}

/**
 * 把所有自定义 provider 转成 pi-ai provider 注册到同一个集合。
 * key 可空：resolver 从（注入的）CredentialStore 拿；没存也视为「已配置」，
 * 这样本地 Ollama/vLLM 不需要 key 也能用。
 */
export function registerCustomProviders(
  models: MutableModels,
  customProviders: ModelsConfigFile["customProviders"],
): void {
  for (const [providerId, providerConfig] of Object.entries(customProviders)) {
    models.setProvider(createCustomProvider(providerId, providerConfig));
  }
}

export function createCustomProvider(
  providerId: string,
  providerConfig: CustomProviderConfig,
): Provider {
  const providerModels: Model<"openai-completions">[] =
    providerConfig.models.map((model) => ({
      id: model.id,
      name: model.name || model.id,
      api: "openai-completions" as const,
      provider: providerId,
      baseUrl: providerConfig.baseUrl,
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
    }));
  return createProvider({
    id: providerId,
    name: providerConfig.name,
    baseUrl: providerConfig.baseUrl,
    auth: {
      apiKey: {
        name: `${providerConfig.name} API key`,
        resolve: async ({ credential }) => ({
          auth: credential?.key ? { apiKey: credential.key } : {},
        }),
      },
    },
    models: providerModels,
    api: openAICompletionsApi(),
  });
}
