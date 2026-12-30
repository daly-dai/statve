import type {
  BuiltinBrandDto,
  ConfiguredEntryDto,
} from "@/app/services/models/types";

export type DraftModel = {
  id: string;
  name: string;
  contextWindow: string;
  maxTokens: string;
};

export const LAST_MODEL_HINT =
  "只剩 1 个模型，不能单独删除；要清掉请删除整个供应商。";
export const ONE_AT_A_TIME_HINT = "一次只能删除一个模型，保存后再删下一个。";
export const BAILIAN = {
  name: "阿里云百炼（通义千问）",
  baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
};

export function formatContext(value: number): string {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}

/** 编辑草稿相对已存清单少了哪些模型（改 id 也算删旧 + 加新） */
export function removedIdsOf(
  original: readonly { id: string }[],
  drafts: readonly DraftModel[],
): string[] {
  const kept = new Set(
    drafts.map((draft) => draft.id.trim()).filter((id) => id.length > 0),
  );
  return original
    .filter((model) => !kept.has(model.id))
    .map((model) => model.id);
}

export function initialBrandKeyOf(editing: ConfiguredEntryDto | null): string {
  if (!editing) return "";
  if (editing.kind === "custom") return "custom";
  return editing.brandKey ?? editing.provider;
}

export function initialProviderIdOf(
  editing: ConfiguredEntryDto | null,
  brands: readonly BuiltinBrandDto[],
  brandKey: string,
): string {
  if (editing?.kind === "builtin") return editing.provider;
  const brand = brands.find((item) => item.key === brandKey);
  if (brand && !brand.custom) return brand.options[0]?.provider ?? "";
  return "";
}

export function initialCustomDraftsOf(
  editing: ConfiguredEntryDto | null,
): DraftModel[] {
  if (editing?.kind === "custom" && editing.models.length > 0) {
    return editing.models.map((model) => ({
      id: model.id,
      name: model.name === model.id ? "" : model.name,
      contextWindow: String(model.contextWindow),
      maxTokens: String(model.maxTokens),
    }));
  }
  return [{ id: "", name: "", contextWindow: "", maxTokens: "" }];
}

export function initialPresetOf(
  editing: ConfiguredEntryDto | null,
): "bailian" | "blank" {
  if (editing?.kind !== "custom") return "blank";
  return /百炼|dashscope/i.test(`${editing.name} ${editing.baseUrl ?? ""}`)
    ? "bailian"
    : "blank";
}

export function saveDisabledOf(input: {
  saving: boolean;
  editingBuiltin: boolean;
  editingHasKey: boolean;
  custom: boolean;
  apiKey: string;
  addBuiltinSaveDisabled: boolean;
}): boolean {
  if (input.saving) return true;
  if (input.editingBuiltin) {
    return !input.editingHasKey && !input.apiKey.trim();
  }
  if (input.custom) return false;
  return input.addBuiltinSaveDisabled;
}

export function positiveInteger(value: string): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 内置厂商密钥框的占位文字：添加 / 编辑各自的「留空」含义不同 */
export function builtinKeyPlaceholderOf(input: {
  editing: boolean;
  hasSavedKey: boolean;
  keyHint?: string;
}): string {
  if (!input.hasSavedKey) return "输入 API key";
  if (input.editing) {
    return input.keyHint
      ? `输入新 key（留空保留已保存的 ${input.keyHint}）`
      : "输入新 key（留空保留原 key）";
  }
  return input.keyHint
    ? `输入新 key（留空用已保存的 ${input.keyHint} 验证）`
    : "输入新 key（留空用已保存的 key 验证）";
}

/** 自定义厂商密钥框：新增 / 编辑沿用同一套「留空保留」说法 */
export function customKeyPlaceholderOf(input: {
  editing: boolean;
  hasKey: boolean;
  keyHint?: string;
}): string {
  if (!input.editing || !input.hasKey) return "输入 API key（可留空）";
  return input.keyHint
    ? `输入新 key（留空保留已保存的 ${input.keyHint}）`
    : "输入新 key（留空保留原 key）";
}
