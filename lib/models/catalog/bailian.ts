// ============================================================
// lib/models/catalog/bailian —— 阿里云百炼内置入口（C25 追加）
// ============================================================
// pi-ai 1.11 只有 Qwen Token Plan 工厂，没有通用百炼入口；但两者都是
// OpenAI Chat Completions 兼容接口、跑同一批千问模型。因此模型参数从
// Token Plan 的千问定义复制一份（换 provider / Base URL），不另造第三份。
// 另外补上 Token Plan 目录没有、但百炼文档有的文本模型（规格来自官方
// 模型页，2026-12-22 核对）；只收纯文本对话模型，多模态由别的入口处理。
// ============================================================

import {
  createProvider,
  envApiKeyAuth,
  type Model,
  type Provider,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { qwenTokenPlanCnProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan-cn";

export const BAILIAN_PROVIDER_ID = "bailian";
export const BAILIAN_BASE_URL =
  "https://dashscope.aliyuncs.com/compatible-mode/v1";

type BailianModel = Model<"openai-completions">;

/** Token Plan 目录里已有、但百炼当前规格更大的模型（官方模型页 2026-12-22）。 */
const SPEC_OVERRIDES: Record<string, Pick<BailianModel, "maxTokens">> = {
  "qwen3.7-plus": { maxTokens: 131_072 },
};

/**
 * 百炼有、Token Plan 目录没有的纯文本模型。
 * template 指向共享同一套协议兼容参数的千问定义；context / max 来自官方模型页。
 */
const EXTRA_MODELS: Array<{
  id: string;
  name: string;
  template: string;
  contextWindow: number;
  maxTokens: number;
}> = [
  {
    id: "qwen4-35b-a3b",
    name: "Qwen4 35B A3B",
    template: "qwen4-max",
    contextWindow: 1_000_000,
    maxTokens: 262_144,
  },
  {
    id: "qwen3.7-flash",
    name: "Qwen3.7 Flash",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 131_072,
  },
  {
    id: "qwen3.5-plus",
    name: "Qwen3.5 Plus",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
  },
  {
    id: "qwen3.5-flash",
    name: "Qwen3.5 Flash",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
  },
  {
    id: "qwen3-coder-flash",
    name: "Qwen3 Coder Flash",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
  },
  {
    id: "qwen-plus",
    name: "Qwen Plus",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 32_768,
  },
  {
    id: "qwen-flash",
    name: "Qwen Flash",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 32_768,
  },
];

function withBailianIdentity(model: BailianModel): BailianModel {
  return { ...model, provider: BAILIAN_PROVIDER_ID, baseUrl: BAILIAN_BASE_URL };
}

function withQwenMax(): BailianModel {
  // 旧版 qwen-max 不支持思考模式，不能借带 thinkingFormat 的模板。
  return {
    id: "qwen-max",
    name: "Qwen Max",
    api: "openai-completions",
    provider: BAILIAN_PROVIDER_ID,
    baseUrl: BAILIAN_BASE_URL,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 32_768,
    maxTokens: 8_192,
  };
}

function bailianModels(): BailianModel[] {
  const templates = qwenTokenPlanCnProvider().getModels();
  const byId = new Map(templates.map((model) => [model.id, model]));
  const models: BailianModel[] = templates
    .filter((model) => model.id.startsWith("qwen"))
    .map((model) =>
      withBailianIdentity({ ...model, ...SPEC_OVERRIDES[model.id] }),
    );
  for (const extra of EXTRA_MODELS) {
    const template = byId.get(extra.template);
    if (!template) {
      // 上游目录改名时宁可少一个可选模型，也不能生成缺参的请求定义。
      continue;
    }
    models.push(
      withBailianIdentity({
        ...template,
        id: extra.id,
        name: extra.name,
        contextWindow: extra.contextWindow,
        maxTokens: extra.maxTokens,
      }),
    );
  }
  models.push(withQwenMax());
  return models;
}

export function bailianProvider(): Provider<"openai-completions"> {
  return createProvider({
    id: BAILIAN_PROVIDER_ID,
    name: "阿里云百炼",
    baseUrl: BAILIAN_BASE_URL,
    auth: {
      apiKey: envApiKeyAuth("阿里云百炼 API key", ["DASHSCOPE_API_KEY"]),
    },
    models: bailianModels(),
    api: openAICompletionsApi(),
  });
}
