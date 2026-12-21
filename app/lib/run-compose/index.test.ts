// ============================================================
// run-compose 测试（N1：历史页 + 草稿，不重不漏）
// ============================================================

import { describe, expect, it } from "vitest";
import { createAssistantMessage, createUserMessage, text } from "@/lib/message";
import { composeHistoryWithDraft, suffixPrefixOverlap } from ".";

const user = (value: string) => createUserMessage(value);
const assistant = (value: string) => createAssistantMessage([text(value)]);

describe("composeHistoryWithDraft —— 水位线切法", () => {
  it("历史覆盖到水位线：只保留水位线之前的历史 + 整份草稿", () => {
    const history = [user("h1"), user("h2"), user("h3"), user("h4")];
    const draft = [user("新问题"), assistant("回答")];
    const composed = composeHistoryWithDraft({
      history,
      draft,
      baseMessageCount: 3,
    });
    expect(composed.slice(0, 3)).toEqual(history.slice(0, 3));
    expect(composed.slice(3)).toEqual(draft);
  });

  it("baseMessageCount = 0：历史全不要，只显示草稿", () => {
    const draft = [user("新问题"), assistant("回答")];
    const composed = composeHistoryWithDraft({
      history: [user("刚落盘的问题")],
      draft,
      baseMessageCount: 0,
    });
    expect(composed).toEqual(draft);
  });
});

describe("composeHistoryWithDraft —— 尾页重叠去重", () => {
  it("只加载尾页（base > 历史长度）：历史后缀与草稿前缀重复的部分只保留草稿", () => {
    const duplicate = user("本轮用户消息");
    const earlier1 = user("更早一");
    const earlier2 = user("更早二");
    const history = [earlier1, earlier2, duplicate];
    const draft = [duplicate, assistant("半截回答")];
    const composed = composeHistoryWithDraft({
      history,
      draft,
      baseMessageCount: 20,
    });
    expect(composed).toEqual([earlier1, earlier2, draft[0], draft[1]]);
    // 重要：duplicate 只出现一次
    expect(
      composed.filter((m) => JSON.stringify(m) === JSON.stringify(duplicate))
        .length,
    ).toBe(1);
  });

  it("多条先落盘的消息（用户消息 + 注入件）都重叠时全部去掉", () => {
    const earlier = user("更早");
    const first = user("用户原话");
    const injected = {
      ...user("技能正文"),
      source: { kind: "skill-invocation" as const, name: "x", baseDir: "/tmp" },
    };
    const history = [earlier, first, injected];
    const draft = [first, injected, assistant("回答")];
    const composed = composeHistoryWithDraft({
      history,
      draft,
      baseMessageCount: 99,
    });
    expect(composed).toHaveLength(4); // 更早 + 草稿 3 条
    expect(composed[0]).toEqual(earlier);
  });

  it("没有重叠：历史在前、草稿在后直接接上", () => {
    const history = [user("更早"), user("更早二")];
    const draft = [user("新问题"), assistant("回答")];
    expect(
      composeHistoryWithDraft({ history, draft, baseMessageCount: null }),
    ).toEqual([...history, ...draft]);
  });

  it("没有草稿：返回历史本身（内容相同的新数组）", () => {
    const history = [user("一"), user("二")];
    const composed = composeHistoryWithDraft({ history, draft: [] });
    expect(composed).toEqual(history);
    expect(composed).not.toBe(history);
  });

  it("suffixPrefixOverlap：取最长重叠而不是最短", () => {
    const a = user("a");
    const b = user("b");
    expect(suffixPrefixOverlap([x(), a, b], [a, b, assistant("c")])).toBe(2);
  });
});

function x() {
  return user("别的");
}
