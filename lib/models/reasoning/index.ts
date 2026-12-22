// ============================================================
// lib/models/reasoning —— 思考档位的能力查询与默认值（C25 后续）
// ============================================================
// pi-ai 已经按模型给出：
//   · model.reasoning —— 有没有思考能力
//   · getSupportedThinkingLevels(model) —— 内部档位名列表
//   · compat.supportsReasoningEffort —— 是否认 reasoning_effort 的细分档
// 本模块只做两件事：拼给界面看的选项、把选项转成发给 pi-ai 的档位。
// 目录里没有「中文档位」或每档的说明；界面直接显示内部英文名。
// ============================================================

import {
  getSupportedThinkingLevels,
  type Api,
  type Model,
  type ThinkingLevel,
} from "@earendil-works/pi-ai";
import type { ReasoningLevel, ReasoningState } from "../types";

/**
 * 切模型后的默认档位偏好：从均衡档往下一档选，绝不把最低档（off）当默认。
 * 不取 max；没有 medium 的模型（DeepSeek Flash）落到 high。
 */
const DEFAULT_PREFERENCE: readonly ReasoningLevel[] = [
  "medium",
  "high",
  "xhigh",
  "max",
  "low",
  "minimal",
  "on",
];

/**
 * 当前模型实际可选的档位。
 * `supportsReasoningEffort === false` 时，内部枚举里的 minimal/low/... 实际都只等于
 * 「开」：pi-ai 只会开关 thinking，不会发送 reasoning_effort，因此界面折叠成 off / on。
 */
export function reasoningOptionsOf(model: Model<Api>): ReasoningLevel[] {
  if (!model.reasoning) return [];
  const levels = getSupportedThinkingLevels(model);
  const compat = model.compat as
    { supportsReasoningEffort?: boolean } | undefined;
  if (compat?.supportsReasoningEffort !== false) return [...levels];
  const options: ReasoningLevel[] = [];
  if (levels.includes("off")) options.push("off");
  if (levels.some((level) => level !== "off")) options.push("on");
  return options;
}

/** 解析会话里存的档位：不支持的值回落到这个模型的默认，不沿用旧模型的档位。 */
export function reasoningStateOf(
  model: Model<Api>,
  stored?: string | null,
): ReasoningState {
  const options = reasoningOptionsOf(model);
  if (options.length === 0) return { current: null, options: [] };
  const current =
    typeof stored === "string" && (options as string[]).includes(stored)
      ? (stored as ReasoningLevel)
      : defaultReasoningLevel(options);
  return { current, options };
}

export function defaultReasoningLevel(
  options: readonly ReasoningLevel[],
): ReasoningLevel | null {
  for (const wanted of DEFAULT_PREFERENCE) {
    if (options.includes(wanted)) return wanted;
  }
  return options[0] ?? null;
}

/**
 * 界面档位 → 发给 pi-ai 的 simple-stream `reasoning` 值。
 * - `off`：不发 reasoning（streamSimple 的字段类型本身不含 off）
 * - `on`：只认开关的模型，任取一个受支持的非 off 档（优先 low）来打开 thinking
 * - 其余值就是 pi-ai 的原始档位名。
 */
export function reasoningForRequest(
  model: Model<Api>,
  choice: ReasoningLevel | null,
): ThinkingLevel | undefined {
  if (!choice || choice === "off") return undefined;
  if (choice !== "on") return choice;
  const enabled = getSupportedThinkingLevels(model).filter(
    (level) => level !== "off",
  );
  if (enabled.includes("low")) return "low";
  return enabled[0];
}
