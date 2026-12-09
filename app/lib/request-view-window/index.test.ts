// ============================================================
// request-view-window 单测（C87 §五 19 的「分页」那一半）
// ============================================================
// 只测边界：折叠阈值、每次一页、`extra` 超量、以及"不重复取同一条"
// （`index` 是行 key —— 重复 = React 挂错行）。

import { describe, expect, it } from "vitest";
import type { RequestContextItem } from "@/app/lib/request-view";
import { contextWindow } from ".";

function rows(count: number): RequestContextItem[] {
  return Array.from({ length: count }, (_, index) => ({
    index,
    role: "user" as const,
    chars: 3,
    preview: `第 ${index}`,
    sentToModel: true,
  }));
}

describe("contextWindow —— 首 2 + 尾 3 + 每次一页", () => {
  it("不超过 5 条：全挂上，没有「展开」按钮", () => {
    const result = contextWindow(rows(5), 0);
    expect(result.visible.map((item) => item.index)).toEqual([0, 1, 2, 3, 4]);
    expect(result.hidden).toBe(0);
  });

  it("6 条起折叠：中间 1 条先是藏着的", () => {
    const result = contextWindow(rows(6), 0);
    expect(result.visible.map((item) => item.index)).toEqual([0, 1, 3, 4, 5]);
    expect(result.hidden).toBe(1);
  });

  it("1000 条：默认只挂 5 条，点一次多 100 条", () => {
    const collapsed = contextWindow(rows(1000), 0);
    expect(collapsed.visible.map((item) => item.index)).toEqual([
      0, 1, 997, 998, 999,
    ]);
    expect(collapsed.hidden).toBe(995);

    const expanded = contextWindow(rows(1000), 100);
    expect(expanded.visible).toHaveLength(105);
    expect(expanded.visible[2]?.index).toBe(2); // 从中间第一条接着取
    expect(expanded.visible.at(-1)?.index).toBe(999);
    expect(expanded.hidden).toBe(895);
  });

  it("extra 超过中间段：一次全给，且不重复、顺序不乱", () => {
    const result = contextWindow(rows(1000), 5000);
    expect(result.hidden).toBe(0);
    expect(result.visible.map((item) => item.index)).toEqual(
      Array.from({ length: 1000 }, (_, index) => index),
    );
  });

  it("负数 extra 当作 0（不因为调用方手滑就多挂/少挂）", () => {
    expect(contextWindow(rows(10), -5).hidden).toBe(5);
  });
});
