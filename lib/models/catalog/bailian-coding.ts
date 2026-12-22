// ============================================================
// lib/models/catalog/bailian-coding —— 阿里云百炼 Coding Plan（C25 追加）
// ============================================================
// Coding Plan 是单独订阅的套餐：key（sk-sp- 开头）、Base URL 与百炼通用
// 按量计费入口都不互通，混用会 401 或产生按量费用。这里单独注册一个
// OpenAI Chat Completions 兼容入口；模型清单与规格按官方 Coding Plan /
// OpenClaw 接入页（2026-12-22）核对，只有套餐白名单里的 6 个模型。
// ============================================================

import {
  createProvider,
  envApiKeyAuth,
  type Model,
  type Provider,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { qwenTokenPlanCnProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan-cn";

export const BAILIAN_CODING_PROVIDER_ID = "bailian-coding";
export const BAILIAN_CODING_BASE_URL =
  "https://coding.dashscope.aliyuncs.com/v1";

type CodingPlanModel = Model<"openai-completions">;

/** Token Plan 目录里可借用的协议定义 + 需要改成的套餐模型。 */
const TEMPLATE_MODELS: Array<{
  id: string;
  name: string;
  template: string;
  contextWindow: number;
  maxTokens: number;
  reasoning?: boolean;
}> = [
  {
    id: "qwen3.7-plus",
    name: "Qwen3.7 Plus",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
  },
  {
    id: "qwen3.6-plus",
    name: "Qwen3.6 Plus",
    template: "qwen3.6-plus",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
  },
  {
    id: "qwen3.5-plus",
    name: "Qwen3.5 Plus",
    template: "qwen3.7-plus",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
    reasoning: false,
  },
  {
    id: "kimi-k2.5",
    name: "Kimi K2.5",
    template: "kimi-k2.6",
    contextWindow: 262_144,
    maxTokens: 98_304,
  },
  {
    id: "glm-5",
    name: "GLM-5",
    template: "glm-5.2",
    contextWindow: 202_752,
    maxTokens: 16_384,
  },
];

function withCodingPlanIdentity(model: CodingPlanModel): CodingPlanModel {
  return {
    ...model,
    provider: BAILIAN_CODING_PROVIDER_ID,
    baseUrl: BAILIAN_CODING_BASE_URL,
  };
}

function codingPlanModels(): CodingPlanModel[] {
  const templates = qwenTokenPlanCnProvider().getModels();
  const byId = new Map(templates.map((model) => [model.id, model]));
  const models: CodingPlanModel[] = [];
  for (const spec of TEMPLATE_MODELS) {
    const template = byId.get(spec.template);
    if (!template) continue; // 上游目录改名时宁缺一个可选模型，也不拼缺参定义
    models.push(
      withCodingPlanIdentity({
        ...template,
        id: spec.id,
        name: spec.name,
        contextWindow: spec.contextWindow,
        maxTokens: spec.maxTokens,
        ...(spec.reasoning === undefined ? {} : { reasoning: spec.reasoning }),
      }),
    );
  }
  // Token Plan 目录没有 MiniMax；按官方 Coding Plan 接入页的规格/flag 手写。
  models.push({
    id: "MiniMax-M2.5",
    name: "MiniMax-M2.5",
    api: "openai-completions",
    provider: BAILIAN_CODING_PROVIDER_ID,
    baseUrl: BAILIAN_CODING_BASE_URL,
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 196_608,
    maxTokens: 32_768,
    compat: {
      supportsStore: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      supportsStrictMode: false,
    },
  });
  return models;
}

export function bailianCodingProvider(): Provider<"openai-completions"> {
  return createProvider({
    id: BAILIAN_CODING_PROVIDER_ID,
    name: "阿里云百炼 Coding Plan",
    baseUrl: BAILIAN_CODING_BASE_URL,
    auth: {
      apiKey: envApiKeyAuth("阿里云百炼 Coding Plan API key", [
        "BAILIAN_CODING_PLAN_API_KEY",
        "DASHSCOPE_CODING_PLAN_API_KEY",
      ]),
    },
    models: codingPlanModels(),
    api: openAICompletionsApi(),
  });
}
