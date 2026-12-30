// ============================================================
// lib/models/types.ts —— 多模型配置的共享数据形状（C25）
// ============================================================
// 这里不放 pi-ai 类型：配置文件、API、前端 DTO 都用这一套人话形状。
// pi-ai 只在 lib/models/catalog 与 pi-ai-model 适配器里出现。
// ============================================================

/** 指向一个模型：provider 是内置 id 或 custom-*；model 是模型 id */
export type ModelRef = {
  provider: string;
  model: string;
};

/** 已配置模型 / 自定义模型的最小快照。name 可空时用 id。 */
export type ModelSnapshot = {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
};

/** 自定义厂商（第一版只支持 OpenAI Chat Completions 兼容端点） */
export type CustomProviderConfig = {
  name: string;
  baseUrl: string;
  models: ModelSnapshot[];
};

/** models.json 的完整形状（非秘密） */
export type ModelsConfigFile = {
  defaultModel?: ModelRef;
  /** 内置 provider 的「已勾选」模型快照；键 = 内置 provider id */
  configured: Record<string, ModelSnapshot[]>;
  /** 自定义 provider；键 = custom-<随机> */
  customProviders: Record<string, CustomProviderConfig>;
};

export type ModelKind = "builtin" | "custom" | "mock";

/**
 * 给会话/界面用的思考档位。除 off 外，值是 pi-ai 的原始档位；
 * "on" 只用于只认开关、不认 reasoning_effort 的模型（由 off/on 折叠而来）。
 */
export type ReasoningLevel =
  "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "on";

export type ReasoningState = {
  current: ReasoningLevel | null;
  options: ReasoningLevel[];
};

/** 一次解析的元数据：UI / 请求视图 / 轨迹都用它，不碰 pi-ai */
export type ModelInfo = {
  provider: string;
  model: string;
  providerName: string;
  modelName: string;
  /** 给 run 帧 / 轨迹看的完整标签 */
  label: string;
  kind: ModelKind;
  contextWindow: number;
  maxTokens: number;
};

/** 验证并获取模型的结果项（原顺序） */
export type ListedModel = {
  id: string;
  name: string;
  contextWindow?: number;
  maxTokens?: number;
  /** 响应 + pi-ai 目录都凑不齐规格时为 false（不可勾选，不瞎填窗口） */
  buildable: boolean;
  /** buildable=false 时的原因（给人看） */
  reason?: string;
};

/** providers API 里的品牌入口（只用于界面下拉） */
export type BuiltinBrandDto = {
  key: string;
  label: string;
  icon: string;
  hint?: string;
  custom?: boolean;
  options: Array<{ provider: string; label: string }>;
};

/** 配置页「已配置」一行 */
export type ConfiguredEntryDto = {
  key: string;
  kind: "builtin" | "custom";
  provider: string;
  brandKey?: string;
  name: string;
  hasKey: boolean;
  /** 已存 key 的掩码（只露末 4 位）；没存过没有这个字段，完整 key 不出服务端 */
  keyHint?: string;
  available: boolean;
  unavailableReason?: string;
  models: ModelSnapshot[];
  /** 仅自定义：编辑时回填 Base URL */
  baseUrl?: string;
};

export type ModelsConfigDto = {
  brands: BuiltinBrandDto[];
  configured: ConfiguredEntryDto[];
  defaultModel: ModelRef | null;
  mockMode: boolean;
};

export type ModelsPickerGroupDto = {
  provider: string;
  providerName: string;
  kind: "builtin" | "custom";
  models: ModelSnapshot[];
};

export type ModelsPickerDto = {
  groups: ModelsPickerGroupDto[];
  current: {
    provider: string;
    model: string;
    providerName: string;
    modelName: string;
    contextWindow: number;
    available: boolean;
    error?: string;
    kind: ModelKind;
  } | null;
  error?: string;
  mockMode: boolean;
  reasoning: ReasoningState;
};
