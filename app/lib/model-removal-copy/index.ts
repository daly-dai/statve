// ============================================================
// app/lib/model-removal-copy —— 删除确认框的文案（纯函数，C158）
// ============================================================
// 用户 2026-12-29 定稿：普通删除不写"这只是配置改动"那类废话；
// 历史会话不列数量 / 标题，只说固定的一句；删的是默认模型只补一句会改用谁；
// 删整个供应商固定两段。UI 只负责把这些句子摆进 Modal。
// ============================================================

export type RemovalCopyTarget =
  | { kind: "provider"; providerName: string }
  | { kind: "model"; providerName: string; modelName: string };

export const HISTORY_SESSION_COPY =
  "有历史会话使用过它，删除后打开这些会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）。";
export const PROVIDER_HISTORY_COPY =
  "历史会话如果使用过它的模型，删除后打开这个会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）。";

export function buildModelRemovalCopy(input: {
  target: RemovalCopyTarget;
  /** 历史会话里有人用过它（不展示数量 / 标题） */
  hasHistory: boolean;
  /** 默认模型会改成谁，形如「DeepSeek / DeepSeek V4 Pro」；空 = 不改默认模型 */
  defaultModelLabel?: string;
}): { title: string; paragraphs: string[] } {
  const { target } = input;
  if (target.kind === "provider") {
    return {
      title: `删除供应商「${target.providerName}」？`,
      paragraphs: [
        "删除后会移除它的模型配置和已保存的 API key。",
        PROVIDER_HISTORY_COPY,
      ],
    };
  }
  const paragraphs: string[] = [];
  if (input.hasHistory) paragraphs.push(HISTORY_SESSION_COPY);
  if (input.defaultModelLabel) {
    paragraphs.push(
      `它是当前的默认模型，删除后会自动改用「${input.defaultModelLabel}」。`,
    );
  }
  if (paragraphs.length === 0) {
    paragraphs.push(
      `删除后，它会从「${target.providerName}」的模型清单里移除。`,
    );
  }
  return {
    title: `删除模型「${target.modelName}」？`,
    paragraphs,
  };
}
