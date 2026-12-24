import { describe, expect, it } from "vitest";
import { FakeModel } from "../testing/fake-model";
import { createAssistantMessage, messageText } from "../message";
import type { TeachingModel } from "../model";
import {
  buildTitleUserPrompt,
  firstMessageTitle,
  generateSessionTitle,
  parseGeneratedTitle,
  settleFirstTurnTitle,
  startFirstTurnTitle,
  TITLE_INPUT_MAX_CHARS,
  TITLE_MAX_CHARS,
  TITLE_SYSTEM_PROMPT,
} from ".";

function reply(
  text: string,
  stopReason: "stop" | "length" | "error" | "aborted" | "toolUse" = "stop",
) {
  return createAssistantMessage([{ type: "text", text }], stopReason);
}

describe("buildTitleUserPrompt", () => {
  it("把首条用户消息包成 JSON 数组，换行 / 引号不破坏边界", () => {
    const prompt = buildTitleUserPrompt('第一行"\n第二行');
    const jsonLine = prompt.split("\n").at(-1) ?? "";
    const parsed = JSON.parse(jsonLine) as Array<{
      role: string;
      text: string;
    }>;
    expect(parsed).toEqual([{ role: "user", text: '第一行"\n第二行' }]);
  });

  it("超过 2000 字只取前 2000 字（按字符，不拆代理对）", () => {
    const prompt = buildTitleUserPrompt(
      "一".repeat(TITLE_INPUT_MAX_CHARS + 25),
    );
    const parsed = JSON.parse(prompt.split("\n").at(-1) ?? "[]") as Array<{
      text: string;
    }>;
    expect(Array.from(parsed[0].text)).toHaveLength(TITLE_INPUT_MAX_CHARS);
  });
});

describe("firstMessageTitle（首句兜底，前后端共用）", () => {
  it("压成单行、去掉首尾空白", () => {
    expect(firstMessageTitle("  把侧栏改成\n单行  显示  ")).toBe(
      "把侧栏改成 单行 显示",
    );
  });

  it("超过 30 字加省略号（与 adoptFirstMessageAsTitle 的旧规则一致）", () => {
    expect(firstMessageTitle("一".repeat(50))).toBe(`${"一".repeat(30)}…`);
  });

  it("只有空白 → 空串", () => {
    expect(firstMessageTitle("   \n  ")).toBe("");
  });
});

describe("parseGeneratedTitle", () => {
  it.each([
    ["修复侧边栏样式", "修复侧边栏样式"],
    ["\n\n**修复侧边栏样式**\n解释文字", "修复侧边栏样式"],
    ["「修复侧边栏样式」", "修复侧边栏样式"],
    ['"修复侧边栏样式"', "修复侧边栏样式"],
    ["标题：修复侧边栏样式。", "修复侧边栏样式"],
    ["Title: Fix sidebar layout", "Fix sidebar layout"],
    ["修复侧边栏样式。\n第二行", "修复侧边栏样式"],
    ["  修复   侧边栏  样式  ", "修复 侧边栏 样式"],
    ["```markdown\n修复侧边栏\n```", "修复侧边栏"],
    ["自动会话命名？", "自动会话命名"],
  ])("%j → %j", (raw, expected) => {
    expect(parseGeneratedTitle(raw)).toBe(expected);
  });

  it("超过 30 个字符按码点截断（emoji 不被劈成半截）", () => {
    const got = parseGeneratedTitle(`${"😀".repeat(20)}${"修".repeat(20)}`);
    expect(Array.from(got ?? "")).toHaveLength(TITLE_MAX_CHARS);
    expect(got?.endsWith("修".repeat(10))).toBe(true);
  });

  it.each(["", "   \n  ", "。！？", "```"])("没有可用文字 %j → null", (raw) => {
    expect(parseGeneratedTitle(raw)).toBeNull();
  });
});

describe("generateSessionTitle", () => {
  it("只调一次 complete：无工具、system 是标题提示、输出被清洗", async () => {
    const model = new FakeModel([reply("  **修复侧边栏样式**\n多余解释")]);
    const controller = new AbortController();
    const title = await generateSessionTitle({
      model,
      firstUserMessage: "帮我把侧边栏弄好看一点",
      signal: controller.signal,
    });

    expect(title).toBe("修复侧边栏样式");
    expect(model.calls).toHaveLength(1);
    const call = model.calls[0];
    expect(call.tools).toEqual([]);
    expect(call.systemPrompt).toBe(TITLE_SYSTEM_PROMPT);
    expect(call.signal).toBe(controller.signal);
    expect(call.messages).toHaveLength(1);
    expect(messageText(call.messages[0])).toContain("帮我把侧边栏弄好看一点");
  });

  it.each(["length", "error", "aborted", "toolUse"] as const)(
    "stopReason=%s → null（不把截断的标题当真的用）",
    async (stopReason) => {
      const model = new FakeModel([reply("半截标题", stopReason)]);
      await expect(
        generateSessionTitle({ model, firstUserMessage: "帮我看看" }),
      ).resolves.toBeNull();
    },
  );

  it("模型抛异常 / 输出不可用 → null，不往外抛", async () => {
    const throwing: TeachingModel = {
      complete: async () => {
        throw new Error("network down");
      },
    };
    await expect(
      generateSessionTitle({ model: throwing, firstUserMessage: "帮我看看" }),
    ).resolves.toBeNull();

    const empty = new FakeModel([reply("...")]);
    await expect(
      generateSessionTitle({ model: empty, firstUserMessage: "帮我看看" }),
    ).resolves.toBeNull();
  });

  it("空首条消息 → 不调模型，直接 null", async () => {
    const model = new FakeModel([reply("不该用到")]);
    await expect(
      generateSessionTitle({ model, firstUserMessage: "  \n " }),
    ).resolves.toBeNull();
    expect(model.calls).toHaveLength(0);
  });
});

describe("startFirstTurnTitle / settleFirstTurnTitle", () => {
  it("在窗口内回来 → 返回生成的标题", async () => {
    const model = new FakeModel([reply("侧边栏视觉打磨")]);
    const attempt = startFirstTurnTitle({
      model,
      firstUserMessage: "帮我优化一下侧边栏样式",
    });
    await expect(settleFirstTurnTitle(attempt, 200)).resolves.toBe(
      "侧边栏视觉打磨",
    );
  });

  it("窗口到点还没回来 → null，并 abort 请求（晚到结果不再落盘）", async () => {
    let captured: AbortSignal | undefined;
    const hanging: TeachingModel = {
      complete: (input) => {
        captured = input.signal;
        return new Promise((_, reject) => {
          input.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        });
      },
    };
    const attempt = startFirstTurnTitle({
      model: hanging,
      firstUserMessage: "帮我看看",
    });
    await expect(settleFirstTurnTitle(attempt, 20)).resolves.toBeNull();
    expect(captured?.aborted).toBe(true);
  });
});
