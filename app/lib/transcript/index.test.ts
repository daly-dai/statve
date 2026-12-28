import { describe, expect, it } from "vitest";
import type {
  AgentMessage,
  AssistantMessage,
  CompactionSummaryMessage,
  TextContent,
  ToolCallContent,
  ToolResultMessage,
  UserMessage,
} from "@/lib/types";
import {
  buildTranscript,
  countByCategory,
  countToolCalls,
  formatElapsed,
  formatMessageTime,
  reasoningSummary,
  toolCategoryOf,
} from "./index";

// 夹具照真机数据的形状写（见 doc/plan/chat-surface-dsh-alignment.md 4.13 的实测：
// 一个回合 = 用户 + 若干「助手带 toolCall」+ 同样多的 toolResult + 最后一条助手正文）。
// 每条不超过几行，看 diff 的人一眼能看穿。

const text = (t: string): TextContent => ({ type: "text", text: t });

const call = (
  id: string,
  name: string,
  args: Record<string, unknown> = {},
): ToolCallContent => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});

const user = (t: string, extra: Partial<UserMessage> = {}): UserMessage => ({
  role: "user",
  content: [text(t)],
  timestamp: 100,
  ...extra,
});

const assistant = (
  content: Array<TextContent | ToolCallContent>,
  stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage => ({
  role: "assistant",
  content,
  stopReason,
  usage: { input: 10, output: 5, totalTokens: 15 },
  timestamp: 200,
});

/** 成功的结果（绝大多数）；失败的单独一个名字，测试里读起来更像人话 */
const result = (id: string, name: string, t: string): ToolResultMessage => ({
  role: "toolResult",
  toolCallId: id,
  toolName: name,
  content: [text(t)],
  isError: false,
  timestamp: 300,
});

const failureResult = (
  id: string,
  name: string,
  t: string,
): ToolResultMessage => ({
  ...result(id, name, t),
  isError: true,
});

const compaction = (summary: string): CompactionSummaryMessage => ({
  role: "compactionSummary",
  summary,
  tokensBefore: 9000,
  timestamp: 400,
});

describe("buildTranscript：回合边界", () => {
  it("⭐ notice 自己开一个回合，内容挂在 `notice` 字段上（C85）", () => {
    // 它既不是提问也不是回答：prompt/answer/steps 全空，只有 notice 有值。
    // 组件据此渲染成一张卡片，而不是"用户问了什么 / 助手答了什么"。
    const turns = buildTranscript([
      user("看看 mcp 状态"),
      {
        role: "notice",
        kind: "mcp-status",
        text: "MCP：4 台（已连接 3 · 已关闭 1）",
        timestamp: 500,
      },
    ]);

    expect(turns).toHaveLength(2);
    expect(turns[1].notice).toEqual({
      kind: "mcp-status",
      text: "MCP：4 台（已连接 3 · 已关闭 1）",
    });
    expect(turns[1].prompt).toBe("");
    expect(turns[1].answer).toBe("");
    expect(turns[1].steps).toEqual([]);
  });

  it("command-result notice 保留命令名与扩展来源（C117 方案 A）", () => {
    const turns = buildTranscript([
      {
        role: "notice",
        kind: "command-result",
        text: "你好，小明！",
        command: "hello",
        extensionId: "hello-command",
        timestamp: 600,
      },
    ]);

    expect(turns[0].notice).toEqual({
      kind: "command-result",
      text: "你好，小明！",
      command: "hello",
      extensionId: "hello-command",
    });
    expect(turns[0].prompt).toBe("");
    expect(turns[0].answer).toBe("");
  });

  it("两条用户消息 ⇒ 两个回合（一条用户消息开一回合）", () => {
    const turns = buildTranscript([
      user("第一个问题"),
      assistant([text("第一个回答")]),
      user("第二个问题"),
      assistant([text("第二个回答")]),
    ]);
    expect(turns.map((t) => t.prompt)).toEqual(["第一个问题", "第二个问题"]);
    expect(turns.map((t) => t.answer)).toEqual(["第一个回答", "第二个回答"]);
  });

  it("compactionSummary 开新回合，prompt 为空、摘要进过程 note", () => {
    const turns = buildTranscript([
      user("问"),
      assistant([text("答")]),
      compaction("旧对话的摘要"),
      user("压缩之后的问题"),
    ]);
    expect(turns).toHaveLength(3);
    expect(turns[1].prompt).toBe("");
    expect(turns[1].steps).toEqual([
      {
        kind: "note",
        note: "compaction",
        label: "上下文已压缩",
        text: "旧对话的摘要",
      },
    ]);
    expect(turns[2].prompt).toBe("压缩之后的问题");
  });

  it("技能注入（source=skill-invocation）不开新回合，算过程里的一条 note", () => {
    const turns = buildTranscript([
      user("用一下那个技能"),
      user("技能正文……", {
        source: { kind: "skill-invocation", name: "review", baseDir: "/s" },
      }),
      assistant([text("好了")]),
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0].steps[0]).toMatchObject({
      kind: "note",
      note: "skill",
      label: "已加载技能 review",
    });
    expect(turns[0].answer).toBe("好了");
  });
});

describe("buildTranscript：最终回答怎么切", () => {
  it("最后一条助手消息只有正文 ⇒ 整条就是回答，过程为空", () => {
    const [turn] = buildTranscript([user("问"), assistant([text("答")])]);
    expect(turn.answer).toBe("答");
    expect(turn.steps).toEqual([]);
  });

  it("最后一条是 `[正文, toolCall]` ⇒ 没有回答，那段正文算过程（pi-web 同款切法）", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([text("我先看看"), call("t1", "read_file", { path: "a.md" })]),
      result("t1", "read_file", "内容"),
    ]);
    expect(turn.answer).toBe("");
    expect(turn.steps[0]).toEqual({ kind: "text", text: "我先看看" });
    expect(turn.steps[1]).toMatchObject({
      kind: "tool",
      name: "read_file",
      status: "ok",
    });
  });

  it("中途叙述进过程、最终回答单独出来（顺序不乱）", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([text("第一段叙述"), call("t1", "bash")]),
      result("t1", "bash", "输出"),
      assistant([text("最后的结论")]),
    ]);
    expect(turn.answer).toBe("最后的结论");
    expect(turn.steps.map((s) => s.kind)).toEqual(["text", "tool"]);
  });

  it("一个回合里的多段回答文本会按顺序拼起来", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([text("前半"), call("t1", "read_file")]),
      result("t1", "read_file", "x"),
      assistant([text("总结一"), text("总结二")]),
    ]);
    expect(turn.answer).toBe("总结一\n\n总结二");
  });

  it("空文本块不进任何东西（流式占位不留空行）", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([text("   "), text("真内容")]),
    ]);
    expect(turn.answer).toBe("真内容");
    expect(turn.steps).toEqual([]);
  });
});

describe("buildTranscript：工具与结局", () => {
  it("toolResult 按 toolCallId 归位；isError ⇒ status=error", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([call("t1", "read_file"), call("t2", "bash")]),
      result("t1", "read_file", "内容"),
      failureResult("t2", "bash", "炸了"),
      assistant([text("答")]),
    ]);
    const tools = turn.steps.filter((s) => s.kind === "tool");
    expect(tools).toMatchObject([
      { id: "t1", status: "ok", result: "内容" },
      { id: "t2", status: "error", result: "炸了" },
    ]);
  });

  it("没有结果的工具（被打断）⇒ status=pending", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([call("t1", "bash")], "aborted"),
    ]);
    expect(turn.steps[0]).toMatchObject({ kind: "tool", status: "pending" });
    expect(turn.status).toBe("aborted");
  });

  it("回合结局取最后一条助手消息的 stopReason", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([text("出错了")], "error"),
    ]);
    expect(turn.status).toBe("error");
  });
});

// ---------- B4b v1（§7.3）：工具结果的 details 透传 ----------

describe("buildTranscript：details 透传（B4b v1）", () => {
  it("toolResult 带 details ⇒ 对应 step 拿到的是同一个对象", () => {
    const details = { path: "a.txt", created: true };
    const [turn] = buildTranscript([
      user("写个文件"),
      assistant([call("w1", "write_file", { path: "a.txt", content: "x" })]),
      { ...result("w1", "write_file", "a.txt"), details },
      assistant([text("写好了")]),
    ]);

    const step = turn.steps[0];
    if (step.kind !== "tool") throw new Error("期望是一条工具步");
    // 同一个引用：折叠只负责搬运，不改也不深拷贝
    expect(step.details).toBe(details);
  });

  it("不带 details（老记录）⇒ undefined，不编一个空对象", () => {
    const [turn] = buildTranscript([
      user("写个文件"),
      assistant([call("w1", "write_file", { path: "a.txt", content: "x" })]),
      result("w1", "write_file", "a.txt"),
    ]);

    const step = turn.steps[0];
    if (step.kind !== "tool") throw new Error("期望是一条工具步");
    expect(step.details).toBeUndefined();
  });
});

describe("类别与计数", () => {
  it("工具名映射到类别；没见过的落 other", () => {
    expect(toolCategoryOf("read_file")).toBe("read");
    expect(toolCategoryOf("list_files")).toBe("read");
    expect(toolCategoryOf("grep")).toBe("search");
    expect(toolCategoryOf("web_search")).toBe("search");
    expect(toolCategoryOf("write_file")).toBe("write");
    expect(toolCategoryOf("delete_file")).toBe("write");
    expect(toolCategoryOf("bash")).toBe("command");
    expect(toolCategoryOf("codemode")).toBe("code");
    expect(toolCategoryOf("web_fetch")).toBe("fetch");
    expect(toolCategoryOf("ask_user_question")).toBe("ask");
    expect(toolCategoryOf("todo_write")).toBe("plan");
    expect(toolCategoryOf("skill")).toBe("skill");
    expect(toolCategoryOf("mystery_tool")).toBe("other");
  });

  it("countByCategory 按固定顺序给计数（界面摘要就用它）", () => {
    const [turn] = buildTranscript([
      user("问"),
      assistant([
        call("a", "read_file"),
        call("b", "read_file"),
        call("c", "bash"),
        call("d", "web_search"),
      ]),
      result("a", "read_file", "1"),
      result("b", "read_file", "2"),
      result("c", "bash", "3"),
      result("d", "web_search", "4"),
      assistant([text("答")]),
    ]);
    expect(countByCategory(turn.steps)).toEqual([
      { category: "read", count: 2 },
      { category: "search", count: 1 },
      { category: "command", count: 1 },
    ]);
  });
});

describe("真实形状：16 条记录折成 1 个回合", () => {
  it("7 条助手 + 9 条结果 + 1 用户 ⇒ 1 回合、9 个工具步、1 段回答", () => {
    const messages: AgentMessage[] = [user("帮我介绍一下这个项目")];
    for (let i = 0; i < 9; i += 1) {
      messages.push(
        assistant([call(`t${i}`, "read_file", { path: `f${i}.md` })]),
      );
      messages.push(result(`t${i}`, "read_file", `内容 ${i}`));
    }
    messages.push(assistant([text("一句话结论：这是 Zustand 的源码仓库。")]));

    const turns = buildTranscript(messages);
    expect(turns).toHaveLength(1);
    expect(turns[0].prompt).toBe("帮我介绍一下这个项目");
    expect(turns[0].steps).toHaveLength(9);
    expect(turns[0].answer).toBe("一句话结论：这是 Zustand 的源码仓库。");
    expect(countByCategory(turns[0].steps)).toEqual([
      { category: "read", count: 9 },
    ]);
  });
});

describe("durationMs：这一轮花了多久", () => {
  it("取回合内最早到最晚的时间戳之差（不是某一条 assistant 的）", () => {
    // 一轮里有两次模型调用（用户 100 → 助手 2000 → 结果 3000 → 助手 4000）。
    // 只取「最后一条 assistant」会得到 2000；整轮是 3900 —— 这条钉的就是"整轮"。
    // 时间戳递增是真实形状：助手消息的 timestamp 在**流读完装配最终消息**时写。
    const turn = buildTranscript([
      user("问"),
      {
        ...assistant([call("c1", "read_file", { path: "a.md" })]),
        timestamp: 2000,
      },
      { ...result("c1", "read_file", "内容"), timestamp: 3000 },
      { ...assistant([text("答")]), timestamp: 4000 },
    ])[0];
    expect(turn.durationMs).toBe(3900);
  });

  it("只有一条消息（run 什么都没产出）⇒ 0，不是 undefined", () => {
    const turn = buildTranscript([user("问")])[0];
    expect(turn.durationMs).toBe(0);
  });

  it("两个回合各算各的，不串", () => {
    const turns = buildTranscript([
      user("第一问"),
      { ...assistant([text("第一答")]), timestamp: 2000 },
      { ...user("第二问"), timestamp: 10_000 },
      { ...assistant([text("第二答")]), timestamp: 25_000 },
    ]);
    expect(turns.map((t) => t.durationMs)).toEqual([1900, 15_000]);
  });
});

describe("formatElapsed：时长只有一个写法（中文分秒）", () => {
  // ⭐ 2026-11-18 用户定的第二版：统一成中文分秒。
  // 我先后试过「两种写法」和「统一成 mm:ss」，两次都被否 —— 别再走回头路。
  it("秒 / 分秒 / 小时，取整用 floor", () => {
    expect(formatElapsed(0)).toBe("不到 1 秒");
    expect(formatElapsed(999)).toBe("不到 1 秒");
    expect(formatElapsed(16_000)).toBe("16 秒");
    expect(formatElapsed(59_900)).toBe("59 秒");
    expect(formatElapsed(118_800)).toBe("1 分 58 秒"); // 秒表读数：不四舍五入
    expect(formatElapsed(120_000)).toBe("2 分"); // 整分不写「2 分 0 秒」
    expect(formatElapsed(3_600_000)).toBe("1 小时");
    expect(formatElapsed(3_735_000)).toBe("1 小时 2 分");
  });
});

// ---------- C103：消息底部的时间 ----------

describe("answeredAt：这一轮回答是什么时候回来的", () => {
  it("= 回合内最晚消息时间戳（有回答时就是最后那条 assistant 的时刻）", () => {
    // 与上面 durationMs 的夹具同源：用户 100 → 助手 2000 → 工具结果 3000 → 助手 4000
    const turn = buildTranscript([
      user("问"),
      {
        ...assistant([call("c1", "read_file", { path: "a.md" })]),
        timestamp: 2000,
      },
      { ...result("c1", "read_file", "内容"), timestamp: 3000 },
      { ...assistant([text("答")]), timestamp: 4000 },
    ])[0];

    expect(turn.answer).toBe("答");
    expect(turn.answeredAt).toBe(4000);
  });

  it("没有回答（只有工具调用）⇒ 不给 answeredAt", () => {
    const turn = buildTranscript([
      user("问"),
      {
        ...assistant([call("c1", "read_file", { path: "a.md" })]),
        timestamp: 2000,
      },
      { ...result("c1", "read_file", "内容"), timestamp: 3000 },
    ])[0];

    expect(turn.answer).toBe("");
    expect(turn.answeredAt).toBeUndefined();
  });

  it("缺时间戳（老数据）⇒ undefined，不编数字", () => {
    const turn = buildTranscript([
      user("问", { timestamp: undefined as unknown as number }),
      {
        ...assistant([text("答")]),
        timestamp: undefined as unknown as number,
      },
    ])[0];

    expect(turn.answeredAt).toBeUndefined();
    expect(turn.durationMs).toBeUndefined();
  });
});

describe("formatMessageTime：时刻只有一个写法", () => {
  const now = new Date(2026, 11, 14, 18, 0).getTime(); // 2026-12-14 18:00

  it("同一天 → 只有时分", () => {
    const at = new Date(2026, 11, 14, 14, 12).getTime();
    expect(formatMessageTime(at, now)).toBe("14:12");
  });

  it("同一年、别的天 → 月日 + 时分", () => {
    const at = new Date(2026, 11, 13, 21, 40).getTime();
    expect(formatMessageTime(at, now)).toBe("12月13日 21:40");
  });

  it("跨年 → 年月日 + 时分", () => {
    const at = new Date(2025, 11, 13, 21, 40).getTime();
    expect(formatMessageTime(at, now)).toBe("2025年12月13日 21:40");
  });

  it("缺 / 非法时间戳 → 空串（界面据此不渲染）", () => {
    expect(formatMessageTime(undefined, now)).toBe("");
    expect(formatMessageTime(Number.NaN, now)).toBe("");
  });
});
// ---------- C58：思考块在数据层的去处 ----------

describe("思考块（C58 P1）", () => {
  /** 一条「思考 + 正文」的助手消息 */
  function withReasoning(): AssistantMessage {
    return {
      role: "assistant",
      content: [{ type: "reasoning", text: "先想了一下" }, text("答案")],
      stopReason: "stop",
      usage: { input: 1, output: 1, totalTokens: 2 },
      timestamp: 200,
    };
  }

  it("进过程组，但**不是**工具步 —— 旧代码把它当 toolCall（args: undefined），崩在组件里", () => {
    const turn = buildTranscript([user("问"), withReasoning()])[0];

    expect(turn.steps.some((step) => step.kind === "tool")).toBe(false);
    expect(turn.steps[0]).toMatchObject({
      kind: "reasoning",
      text: "先想了一下",
    });
  });

  it("思考算「非文本块」，所以它之后的正文才是回答", () => {
    const turn = buildTranscript([user("问"), withReasoning()])[0];

    expect(turn.answer).toBe("答案");
  });
});

describe("思考摘要（C58 P2）", () => {
  it("结束后取全文首行", () => {
    expect(reasoningSummary("先看目录\n再看文件", false)).toBe("先看目录");
  });

  it("运行中取「最近一个已完成段落」的首行（半截段落不算）", () => {
    const streaming = "第一段第一行\n第一段第二行\n\n第二段还没写完";
    expect(reasoningSummary(streaming, true)).toBe("第一段第一行");
  });

  it("运行中还没有任何完成段落时不给摘要", () => {
    expect(reasoningSummary("只有一行还没换行", true)).toBe("");
  });

  it("去掉 ** 标记（24px 是纯文本行，不是 Markdown）", () => {
    expect(reasoningSummary("**重点**：看这里", false)).toBe("重点：看这里");
  });

  it("空思考返回空串（组件据此整行不渲染）", () => {
    expect(reasoningSummary("   ", false)).toBe("");
  });
});

// ---------- C149：长会话被分页切断时，第一个回合标 partial ----------

describe("buildTranscript：partial（C149）", () => {
  it("还有更早的页 + 第一条是 assistant → 第一个回合 partial: true", () => {
    const [turn] = buildTranscript([assistant([text("答")])], {
      hasEarlierMessages: true,
    });
    expect(turn.partial).toBe(true);
  });

  it("第一条是 toolResult 或技能注入 → 同样不是回合起点，partial: true", () => {
    const [fromTool] = buildTranscript([result("x", "read_file", "内容")], {
      hasEarlierMessages: true,
    });
    expect(fromTool.partial).toBe(true);

    const [fromSkill] = buildTranscript(
      [
        user("技能正文", {
          source: {
            kind: "skill-invocation",
            name: "demo",
            baseDir: "/skills/demo",
          },
        }),
      ],
      { hasEarlierMessages: true },
    );
    expect(fromSkill.partial).toBe(true);
  });

  it("第一条是 user → 已经是回合起点，不标", () => {
    const [turn] = buildTranscript([user("问"), assistant([text("答")])], {
      hasEarlierMessages: true,
    });
    expect(turn.partial).toBeUndefined();
  });

  it("hasEarlierMessages 为 false 或省略 → 不标（即使第一条是 assistant）", () => {
    const message = assistant([text("答")]);
    expect(buildTranscript([message]).at(0)?.partial).toBeUndefined();
    expect(
      buildTranscript([message], { hasEarlierMessages: false })[0].partial,
    ).toBeUndefined();
  });

  it("两个回合时只有第一个可能 partial；后面那个以 user 开头的没有", () => {
    const turns = buildTranscript(
      [assistant([text("半截")]), user("下一问"), assistant([text("下一答")])],
      { hasEarlierMessages: true },
    );
    expect(turns).toHaveLength(2);
    expect(turns[0].partial).toBe(true);
    expect(turns[1].partial).toBeUndefined();
  });

  it("compactionSummary / notice 本身是回合起点 → 不标 partial", () => {
    const [fromCompaction] = buildTranscript([compaction("摘要")], {
      hasEarlierMessages: true,
    });
    expect(fromCompaction.partial).toBeUndefined();

    const [fromNotice] = buildTranscript(
      [
        {
          role: "notice",
          kind: "mcp-status",
          text: "MCP 状态",
          timestamp: 500,
        },
      ],
      { hasEarlierMessages: true },
    );
    expect(fromNotice.partial).toBeUndefined();
  });
});

describe("countToolCalls（C149 新读数）", () => {
  it("只数工具：reasoning / 过程文字不算；commands 只数 command 类", () => {
    const mixed: AssistantMessage = {
      ...assistant([call("c1", "bash"), call("c2", "read_file")], "toolUse"),
      content: [
        { type: "reasoning", text: "先想一下" },
        text("先说一句过程"),
        call("c1", "bash"),
        call("c2", "read_file"),
      ],
    };
    const [turn] = buildTranscript([
      user("问"),
      mixed,
      result("c1", "bash", "ok"),
      result("c2", "read_file", "ok"),
      assistant([text("答")]),
    ]);
    expect(countToolCalls(turn.steps)).toEqual({ total: 2, commands: 1 });
  });

  it("没有工具步（纯文字 / 思考）→ 0 / 0", () => {
    const [turn] = buildTranscript([user("问"), assistant([text("答")])]);
    expect(countToolCalls(turn.steps)).toEqual({ total: 0, commands: 0 });
  });
});
