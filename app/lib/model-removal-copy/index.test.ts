import { describe, expect, it } from "vitest";
import {
  buildModelRemovalCopy,
  HISTORY_SESSION_COPY,
  PROVIDER_HISTORY_COPY,
} from ".";

describe("删除确认框文案（C158 定稿）", () => {
  it("普通删除单模型：只保留「从清单里移除」一句", () => {
    const copy = buildModelRemovalCopy({
      target: {
        kind: "model",
        providerName: "通义千问 Token Plan · 个人版 · 国内",
        modelName: "Qwen3.8 Flash",
      },
      hasHistory: false,
    });
    expect(copy.title).toBe("删除模型「Qwen3.8 Flash」？");
    expect(copy.paragraphs).toEqual([
      "删除后，它会从「通义千问 Token Plan · 个人版 · 国内」的模型清单里移除。",
    ]);
    expect(JSON.stringify(copy)).not.toContain("这只是配置改动");
  });

  it("历史会话：固定一句，不出现数量或会话标题", () => {
    const copy = buildModelRemovalCopy({
      target: { kind: "model", providerName: "通义千问", modelName: "Qwen" },
      hasHistory: true,
    });
    expect(copy.paragraphs).toEqual([HISTORY_SESSION_COPY]);
  });

  it("删默认模型：只说会改用谁", () => {
    const copy = buildModelRemovalCopy({
      target: { kind: "model", providerName: "DeepSeek", modelName: "Flash" },
      hasHistory: false,
      defaultModelLabel: "DeepSeek / DeepSeek V4 Pro",
    });
    expect(copy.paragraphs).toEqual([
      "它是当前的默认模型，删除后会自动改用「DeepSeek / DeepSeek V4 Pro」。",
    ]);
  });

  it("历史会话 + 删默认模型：两句都保留", () => {
    const copy = buildModelRemovalCopy({
      target: { kind: "model", providerName: "DeepSeek", modelName: "Flash" },
      hasHistory: true,
      defaultModelLabel: "DeepSeek / DeepSeek V4 Pro",
    });
    expect(copy.paragraphs).toEqual([
      HISTORY_SESSION_COPY,
      "它是当前的默认模型，删除后会自动改用「DeepSeek / DeepSeek V4 Pro」。",
    ]);
  });

  it("删供应商：固定两段（配置 + key / 历史会话）", () => {
    const copy = buildModelRemovalCopy({
      target: { kind: "provider", providerName: "DeepSeek" },
      hasHistory: false,
    });
    expect(copy.title).toBe("删除供应商「DeepSeek」？");
    expect(copy.paragraphs).toEqual([
      "删除后会移除它的模型配置和已保存的 API key。",
      PROVIDER_HISTORY_COPY,
    ]);
  });
});
