import { describe, expect, it } from "vitest";
import {
  builtinKeyPlaceholderOf,
  customKeyPlaceholderOf,
  initialCustomDraftsOf,
  removedIdsOf,
  saveDisabledOf,
} from "./shared";

describe("编辑弹框：草稿里删了哪些已存模型（C158）", () => {
  const original = [{ id: "m1" }, { id: "m2" }, { id: "m3" }];
  const draft = (id: string) => ({
    id,
    name: "",
    contextWindow: "",
    maxTokens: "",
  });

  it("去掉 m2 → 只算删了 m2", () => {
    expect(removedIdsOf(original, [draft("m1"), draft("m3")])).toEqual(["m2"]);
  });

  it("把 m1 的 id 改成 m1-new → 算删旧 m1 + 加新，不会悄悄当成改名", () => {
    expect(
      removedIdsOf(original, [draft("m1-new"), draft("m2"), draft("m3")]),
    ).toEqual(["m1"]);
  });

  it("只新增一行 → 不算删除", () => {
    expect(
      removedIdsOf(original, [
        draft("m1"),
        draft("m2"),
        draft("m3"),
        draft("m4"),
      ]),
    ).toEqual([]);
  });

  it("去掉两个已存模型 → 返回两个（调用方据此拦住一次删多个）", () => {
    expect(removedIdsOf(original, [draft("m3")])).toEqual(["m1", "m2"]);
  });
});

describe("添加 / 编辑弹框的保存按钮状态", () => {
  const base = {
    saving: false,
    editingBuiltin: false,
    editingHasKey: false,
    custom: false,
    apiKey: "",
    addBuiltinSaveDisabled: false,
  };

  it("编辑内置：有已存 key 时留空可以保存（旧版必须重填）", () => {
    expect(
      saveDisabledOf({ ...base, editingBuiltin: true, editingHasKey: true }),
    ).toBe(false);
  });

  it("编辑内置：没有已存 key 且没输入新 key → 禁用", () => {
    expect(
      saveDisabledOf({ ...base, editingBuiltin: true, editingHasKey: false }),
    ).toBe(true);
    expect(
      saveDisabledOf({
        ...base,
        editingBuiltin: true,
        editingHasKey: false,
        apiKey: "sk-new",
      }),
    ).toBe(false);
  });

  it("添加内置：由校验与勾选决定；自定义新增不拦", () => {
    expect(saveDisabledOf({ ...base, addBuiltinSaveDisabled: true })).toBe(
      true,
    );
    expect(saveDisabledOf({ ...base, custom: true })).toBe(false);
  });
});

describe("自定义厂商编辑草稿的初始形状", () => {
  it("已有模型 → 按原清单回填（显示名等于 id 时留空，输入时默认用 id）", () => {
    const drafts = initialCustomDraftsOf({
      key: "custom-x",
      kind: "custom",
      provider: "custom-x",
      name: "X",
      hasKey: true,
      available: true,
      models: [
        { id: "m1", name: "M1", contextWindow: 1000, maxTokens: 100 },
        { id: "m2", name: "m2", contextWindow: 1000, maxTokens: 100 },
      ],
    });
    expect(drafts).toEqual([
      { id: "m1", name: "M1", contextWindow: "1000", maxTokens: "100" },
      { id: "m2", name: "", contextWindow: "1000", maxTokens: "100" },
    ]);
  });
});

describe("密钥输入框的占位文字（添加 / 编辑要能一眼区分）", () => {
  const mask = "••••••••a1b2";

  it("添加内置：留空是用已保存的 key 去验证，不是「保留」", () => {
    expect(
      builtinKeyPlaceholderOf({
        editing: false,
        hasSavedKey: true,
        keyHint: mask,
      }),
    ).toBe(`输入新 key（留空用已保存的 ${mask} 验证）`);
  });

  it("编辑内置：留空是保留已保存的 key", () => {
    expect(
      builtinKeyPlaceholderOf({
        editing: true,
        hasSavedKey: true,
        keyHint: mask,
      }),
    ).toBe(`输入新 key（留空保留已保存的 ${mask}）`);
  });

  it("没有保存过 key：两种情况都是「输入 API key」，不出现「已保存」", () => {
    for (const editing of [false, true]) {
      expect(builtinKeyPlaceholderOf({ editing, hasSavedKey: false })).toBe(
        "输入 API key",
      );
    }
  });

  it("有 key 但拿不到尾号时的兜底", () => {
    expect(builtinKeyPlaceholderOf({ editing: false, hasSavedKey: true })).toBe(
      "输入新 key（留空用已保存的 key 验证）",
    );
    expect(builtinKeyPlaceholderOf({ editing: true, hasSavedKey: true })).toBe(
      "输入新 key（留空保留原 key）",
    );
  });

  it("自定义厂商：没有 key 时可留空；新增（沿用编辑形态）与编辑都说「留空保留」", () => {
    expect(customKeyPlaceholderOf({ editing: false, hasKey: false })).toBe(
      "输入 API key（可留空）",
    );
    expect(
      customKeyPlaceholderOf({ editing: true, hasKey: true, keyHint: mask }),
    ).toBe(`输入新 key（留空保留已保存的 ${mask}）`);
    expect(customKeyPlaceholderOf({ editing: true, hasKey: true })).toBe(
      "输入新 key（留空保留原 key）",
    );
  });
});
