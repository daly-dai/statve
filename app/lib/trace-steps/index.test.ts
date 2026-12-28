// ============================================================
// trace-steps/index.test.ts —— 轨迹折叠的纯函数（A3）
// ============================================================
// 测 seam：foldTrace(runs) → { records, outline }。纯函数、无 React，
// 直接喂 TraceEntry[] 断言记录与大纲（AGENTS.md 6.5 同目录 + 11.9 纯函数）。
// 造数据只用到 lib/trace 的 TraceEntry 壳（seq/ts/event），runId 不参与折叠。
// ============================================================

import { describe, expect, it } from "vitest";
import type {
  AgentEvent,
  AgentMessage,
  AssistantMessage,
  ToolResult,
} from "@/lib/types";
import type { TraceEntry } from "@/lib/trace";
import { buildLineDiff } from "@/lib/line-diff";
import {
  PROMPT_PREVIEW,
  RESPONSE_PREVIEW,
  foldTrace,
  mergeFolds,
  type TraceRun,
} from "./index";

// ---- 测试助手：造条目 / 消息 / 工具结果 ----

function entry(seq: number, event: AgentEvent, ts = 1_000): TraceEntry {
  return { seq, runId: "run_test", ts, event };
}

function user(text: string): AgentMessage {
  return { role: "user", content: [{ type: "text", text }], timestamp: 1 };
}

/** 宿主按 `/名字` 注入的技能正文（C8 T4）：也是 role="user"，但带 source 标记 */
function injectedUser(text: string, name = "code-review"): AgentMessage {
  return {
    role: "user",
    content: [{ type: "text", text }],
    timestamp: 3,
    source: { kind: "skill-invocation", name, baseDir: `/skills/${name}` },
  };
}

function assistant(text: string, totalTokens = 0): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    stopReason: "stop",
    usage: { input: 0, output: 0, totalTokens },
    timestamp: 2,
  };
}

function toolResult(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

function run(runIndex: number, entries: TraceEntry[]): TraceRun {
  return { runIndex, entries };
}

// ---- 一轮的最小骨架：turn_start → 指令 → 流式输出 → 收尾 ----

function oneTurn(): TraceEntry[] {
  return [
    entry(1, { type: "agent_start" }),
    entry(2, { type: "turn_start", turn: 1 }),
    entry(3, { type: "message_start", message: user("你好") }),
    entry(4, { type: "message_update", message: assistant("你"), delta: "你" }),
    entry(5, {
      type: "message_update",
      message: assistant("你好"),
      delta: "好",
    }),
    entry(6, { type: "message_end", message: assistant("你好", 42) }),
    entry(7, {
      type: "turn_end",
      turn: 1,
      message: assistant("你好", 42),
      toolResults: [],
    }),
  ];
}

describe("foldTrace：用户与模型记录", () => {
  it("用户消息进记录、流式增量累加成一条、message_end 补 token", () => {
    const { records, outline } = foldTrace([run(0, oneTurn())]);

    expect(records).toHaveLength(2); // agent_start / turn_end 不占记录行
    expect(records[0]).toMatchObject({
      id: "0:3",
      kind: "user",
      runIndex: 0,
      turn: 1,
      label: "指令",
      text: "你好",
      chars: 2,
    });
    // 五条 message_update 会生成五个 id，但只有第一条开出记录（后续共用它）
    expect(records[1]).toMatchObject({
      id: "0:4",
      kind: "model",
      runIndex: 0,
      turn: 1,
      label: "输出",
      text: "你好",
      chars: 2,
      tokens: 42,
    });
    expect(outline).toEqual({
      turns: [
        { turn: 1, runIndex: 0, id: "0:2", prompt: "你好", response: "你好" },
      ],
      steps: 2,
      errors: [],
    });
  });

  it("非流式模型没有 message_update 时，由 message_end 补出整条记录", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, { type: "turn_start", turn: 1 }),
        entry(2, { type: "message_start", message: user("问") }),
        entry(3, { type: "message_end", message: assistant("一次给全", 7) }),
      ]),
    ]);

    expect(records[1]).toMatchObject({
      id: "0:3",
      kind: "model",
      text: "一次给全",
      chars: 4,
      tokens: 7,
    });
  });

  it("记录记下起止墙钟时间：流式模型从首段到 message_end，用户只有同一刻", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, { type: "turn_start", turn: 1 }, 100),
        entry(2, { type: "message_start", message: user("问") }, 110),
        entry(
          3,
          { type: "message_update", message: assistant("一"), delta: "一" },
          120,
        ),
        entry(
          4,
          { type: "message_update", message: assistant("一二"), delta: "二" },
          140,
        ),
        entry(5, { type: "message_end", message: assistant("一二", 12) }, 160),
      ]),
    ]);

    expect(records[0]).toMatchObject({
      kind: "user",
      startedAt: 110,
      endedAt: 110,
    });
    expect(records[1]).toMatchObject({
      kind: "model",
      startedAt: 120,
      endedAt: 160,
    });
  });

  it("⭐ 用户消息早于第一条 turn_start：归入这一轮并补上大纲预览", () => {
    const { records, outline } = foldTrace([
      run(0, [
        entry(1, { type: "message_start", message: user("先到的指令") }, 1_000),
        entry(2, { type: "turn_start", turn: 1 }, 1_020),
        entry(3, { type: "message_end", message: assistant("回答", 3) }, 1_100),
      ]),
    ]);

    expect(records[0]).toMatchObject({ id: "0:1", kind: "user", turn: 1 });
    expect(outline.turns).toEqual([
      {
        turn: 1,
        runIndex: 0,
        id: "0:2",
        prompt: "先到的指令",
        response: "回答",
      },
    ]);
  });

  it("整份轨迹都没有 turn_start 时，记录保持 turn 0（不猜轮次）", () => {
    const { records, outline } = foldTrace([
      run(0, [entry(1, { type: "message_start", message: user("半截轨迹") })]),
    ]);

    expect(records[0]).toMatchObject({ turn: 0 });
    expect(outline.turns).toEqual([]);
  });

  it("助手 message_start 不算指令（只有人类消息进记录）", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, { type: "turn_start", turn: 1 }),
        entry(2, { type: "message_start", message: assistant("我先说") }),
      ]),
    ]);

    expect(records).toEqual([]);
  });

  it("⭐ 宿主注入的技能正文标成「技能注入」，且**不顶掉大纲预览**（C8 T4）", () => {
    // 真实顺序：用户先发 `/code-review …`，宿主紧接着追加一条带 source 的正文。
    // 两者 role 都是 "user" —— 只有 source 能把它俩分开。
    const { records, outline } = foldTrace([
      run(0, [
        entry(1, { type: "turn_start", turn: 1 }),
        entry(2, {
          type: "message_start",
          message: user("用 /code-review 评审"),
        }),
        entry(3, { type: "message_start", message: injectedUser("技能正文…") }),
      ]),
    ]);

    expect(records.map((record) => record.label)).toEqual(["指令", "技能注入"]);
    // 预览必须是用户自己那句话：技能正文动辄几千字，顶上去大纲就没法看了
    expect(outline.turns[0]?.prompt).toBe("用 /code-review 评审");
  });
});

describe("C21：更新事件带不带 message 折出同样的记录", () => {
  it("message_update / reasoning_update 没有 message 字段时结果不变", () => {
    const withMessage = oneTurn();
    const withoutMessage: TraceEntry[] = withMessage.map((item) =>
      item.event.type === "message_update"
        ? {
            ...item,
            event: { type: "message_update" as const, delta: item.event.delta },
          }
        : item,
    );

    expect(foldTrace([run(0, withoutMessage)])).toEqual(
      foldTrace([run(0, withMessage)]),
    );
  });
});

describe("foldTrace：工具配对", () => {
  it("用 toolCallId 把 end 配回 start，填出参与耗时", () => {
    const { records } = foldTrace([
      run(0, [
        entry(
          1,
          {
            type: "tool_execution_start",
            toolCallId: "t1",
            toolName: "read_file",
            args: { path: "a.ts" },
          },
          1_000,
        ),
        entry(
          2,
          {
            type: "tool_execution_end",
            toolCallId: "t1",
            toolName: "read_file",
            result: toolResult("内容"),
            isError: false,
          },
          1_250,
        ),
      ]),
    ]);

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: "0:1",
      kind: "tool",
      label: "read_file",
      argsText: '{"path":"a.ts"}',
      resultText: "内容",
      startedAt: 1_000,
      endedAt: 1_250,
      durationMs: 250,
    });
  });

  it("两个工具交错时各配各的耗时（按 start 顺序留在列表里）", () => {
    const start = (seq: number, id: string, ts: number): TraceEntry =>
      entry(
        seq,
        {
          type: "tool_execution_start",
          toolCallId: id,
          toolName: id,
          args: {},
        },
        ts,
      );
    const end = (seq: number, id: string, ts: number): TraceEntry =>
      entry(
        seq,
        {
          type: "tool_execution_end",
          toolCallId: id,
          toolName: id,
          result: toolResult(id),
          isError: false,
        },
        ts,
      );

    const { records } = foldTrace([
      run(0, [
        start(1, "a", 100),
        start(2, "b", 150),
        end(3, "b", 400),
        end(4, "a", 500),
      ]),
    ]);

    expect(records.map((r) => r.label)).toEqual(["a", "b"]);
    expect(records[0].durationMs).toBe(400);
    expect(records[1].durationMs).toBe(250);
  });

  it("孤儿 tool_execution_end 被忽略，不造半条记录", () => {
    const { records, outline } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_end",
          toolCallId: "ghost",
          toolName: "read_file",
          result: toolResult("谁在叫我"),
          isError: false,
        }),
      ]),
    ]);

    expect(records).toEqual([]);
    expect(outline.errors).toEqual([]);
  });

  it("isError 把工具记录改成 error，并把坐标按顺序记进 errors", () => {
    const { records, outline } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "t1",
          toolName: "bash",
          args: {},
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "t1",
          toolName: "bash",
          result: toolResult("boom"),
          isError: true,
        }),
        entry(3, {
          type: "tool_execution_start",
          toolCallId: "t2",
          toolName: "bash",
          args: {},
        }),
        entry(4, {
          type: "tool_execution_end",
          toolCallId: "t2",
          toolName: "bash",
          result: toolResult("boom again"),
          isError: true,
        }),
      ]),
    ]);

    expect(records.map((r) => r.kind)).toEqual(["error", "error"]);
    expect(records[0].resultText).toBe("boom");
    expect(outline.errors).toEqual(["0:1", "0:3"]);
  });
});

describe("foldTrace：跨 run 的会话级坐标", () => {
  it("run 内 seq 会重号，坐标加 runIndex 前缀后跨 run 唯一", () => {
    const { records } = foldTrace([
      run(0, [entry(1, { type: "message_start", message: user("第一跑") })]),
      run(1, [entry(1, { type: "message_start", message: user("第二跑") })]),
    ]);

    expect(records.map((r) => r.id)).toEqual(["0:1", "1:1"]);
    expect(records.map((r) => r.runIndex)).toEqual([0, 1]);
  });

  it("传入顺序不影响结果（按 runIndex 排序），轮次在每个 run 内重新计数", () => {
    const second = run(1, [
      entry(1, { type: "turn_start", turn: 1 }),
      entry(2, { type: "message_start", message: user("第二跑") }),
    ]);
    const first = run(0, [
      entry(1, { type: "turn_start", turn: 1 }),
      entry(2, { type: "message_start", message: user("第一跑") }),
    ]);

    const { records, outline } = foldTrace([second, first]);

    expect(records.map((r) => r.text)).toEqual(["第一跑", "第二跑"]);
    expect(outline.turns.map((t) => t.id)).toEqual(["0:1", "1:1"]);
  });
});

describe("foldTrace：轮次大纲", () => {
  it("prompt 只认该轮首条人类指令，response 取最后一条助手回复", () => {
    const { records, outline } = foldTrace([
      run(0, [
        entry(1, { type: "turn_start", turn: 1 }),
        entry(2, { type: "message_start", message: user("原始指令") }),
        entry(3, { type: "message_start", message: user("中途插话") }),
        entry(4, { type: "message_end", message: assistant("第一次回答", 1) }),
        entry(5, { type: "message_end", message: assistant("最终回答", 2) }),
      ]),
    ]);

    expect(outline.turns).toEqual([
      {
        turn: 1,
        runIndex: 0,
        id: "0:1",
        prompt: "原始指令",
        response: "最终回答",
      },
    ]);
    // 记录行 = 2 条人类消息 + 2 条助手输出：message_end 是「助手消息」边界，
    // 不是「轮次」边界——没有待封口的流式记录时，每条 message_end 各开一条。
    expect(records.map((r) => r.kind)).toEqual([
      "user",
      "user",
      "model",
      "model",
    ]);
    expect(outline.steps).toBe(4);
  });

  it("prompt 封顶 50、response 封顶 120，且换行被压成单行", () => {
    const longPrompt = `第一行\n\n${"甲".repeat(PROMPT_PREVIEW + 30)}`;
    const longResponse = "乙".repeat(RESPONSE_PREVIEW + 30);

    const { outline } = foldTrace([
      run(0, [
        entry(1, { type: "turn_start", turn: 1 }),
        entry(2, { type: "message_start", message: user(longPrompt) }),
        entry(3, { type: "message_end", message: assistant(longResponse, 1) }),
      ]),
    ]);

    const turn = outline.turns[0];
    expect(turn.prompt).toBe(`第一行 ${"甲".repeat(PROMPT_PREVIEW - 4)}…`);
    expect(turn.prompt).toHaveLength(PROMPT_PREVIEW + 1);
    expect(turn.response).toBe(`${"乙".repeat(RESPONSE_PREVIEW)}…`);
    expect(turn.response).toHaveLength(RESPONSE_PREVIEW + 1);
    // 记录行里是完整正文，封顶只发生在大纲（视图再决定折叠多少）
    expect(turn.response).not.toContain("乙".repeat(RESPONSE_PREVIEW + 1));
  });
});

describe("foldTrace：信号类记录", () => {
  it("审批 allow 不记（默认路径），block 与 rewrite 各记一条", () => {
    const permission = (
      seq: number,
      action: "allow" | "block" | "rewrite",
    ): TraceEntry =>
      entry(seq, {
        type: "tool_permission",
        toolCallId: `t${seq}`,
        toolName: "bash",
        action,
        reason: action === "allow" ? undefined : "命令越界",
        originalArgs: {},
        args: {},
      });

    const { records } = foldTrace([
      run(0, [
        permission(1, "allow"),
        permission(2, "block"),
        permission(3, "rewrite"),
      ]),
    ]);

    expect(records.map((r) => r.label)).toEqual(["审批拦截", "参数改写"]);
    expect(records.map((r) => r.kind)).toEqual(["signal", "signal"]);
    expect(records[0].text).toBe("bash · 命令越界");
  });

  it("compaction 记成 signal 并带上压缩前的 token 数", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "compaction",
          summary: "旧消息摘要",
          tokensBefore: 12_345,
          firstKeptEntryId: "e9",
        }),
      ]),
    ]);

    expect(records[0]).toMatchObject({
      kind: "signal",
      label: "上下文压缩",
      text: "12345 tokens",
    });
  });
});

describe("foldTrace：空输入", () => {
  it("没有任何 run 时返回空记录与空大纲", () => {
    expect(foldTrace([])).toEqual({
      records: [],
      outline: { turns: [], steps: 0, errors: [] },
    });
  });
});

describe("foldTrace：嵌套调用的父子关系（C69）", () => {
  it("子工具记录带 parentId 指向父记录，耗时仍按自己的 start/end 配对", () => {
    const { records, outline } = foldTrace([
      run(0, [
        entry(
          1,
          {
            type: "tool_execution_start",
            toolCallId: "call_a",
            toolName: "codemode",
            args: { code: "await tools.hidden_echo({})" },
          },
          1_000,
        ),
        entry(
          2,
          {
            type: "tool_execution_start",
            toolCallId: "call_a#1",
            toolName: "hidden_echo",
            args: { value: "x" },
            parentToolCallId: "call_a",
          },
          1_100,
        ),
        entry(
          3,
          {
            type: "tool_execution_end",
            toolCallId: "call_a#1",
            toolName: "hidden_echo",
            result: toolResult("ok"),
            isError: false,
            parentToolCallId: "call_a",
          },
          1_350,
        ),
        entry(
          4,
          {
            type: "tool_execution_end",
            toolCallId: "call_a",
            toolName: "codemode",
            result: toolResult("结果：ok"),
            isError: false,
          },
          1_500,
        ),
      ]),
    ]);

    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ label: "codemode", id: "0:1" });
    expect(records[0].parentId).toBeUndefined();
    expect(records[1]).toMatchObject({
      label: "hidden_echo",
      id: "0:2",
      parentId: "0:1",
      durationMs: 250,
    });
    expect(records[0].durationMs).toBe(500);
    expect(outline.errors).toEqual([]);
  });

  it("嵌套调用出错：错误坐标指向子记录；嵌套审批信号也挂在父记录下", () => {
    const { records, outline } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_a",
          toolName: "codemode",
          args: {},
        }),
        entry(2, {
          type: "tool_execution_start",
          toolCallId: "call_a#1",
          toolName: "danger",
          args: {},
          parentToolCallId: "call_a",
        }),
        entry(3, {
          type: "tool_permission",
          toolCallId: "call_a#1",
          toolName: "danger",
          action: "block",
          reason: "审批拦截",
          originalArgs: {},
          args: {},
          parentToolCallId: "call_a",
        }),
        entry(4, {
          type: "tool_execution_end",
          toolCallId: "call_a#1",
          toolName: "danger",
          result: toolResult("blocked"),
          isError: true,
          parentToolCallId: "call_a",
        }),
        entry(5, {
          type: "tool_execution_end",
          toolCallId: "call_a",
          toolName: "codemode",
          result: toolResult("fail"),
          isError: false,
        }),
      ]),
    ]);

    const child = records.find((record) => record.label === "danger");
    const permission = records.find((record) => record.label === "审批拦截");
    expect(child?.kind).toBe("error");
    expect(child?.parentId).toBe("0:1");
    expect(permission?.parentId).toBe("0:1");
    expect(outline.errors).toEqual([child?.id]);
    // 平铺 records 仍有全部三条；层级由 trace-layout 派生，不在这里丢顺序
    expect(records.map((record) => record.id)).toEqual(["0:1", "0:2", "0:3"]);
  });
});

describe("foldTrace：工具记录的 diff（C151）", () => {
  const editArgs = {
    path: "src/a.ts",
    oldText: "const a = 1;",
    newText: "const a = 2;",
  };

  it("顶层 edit_file：diff 由参数当场算出（mode edit，增删行数对得上）", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_e",
          toolName: "edit_file",
          args: editArgs,
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "call_e",
          toolName: "edit_file",
          result: toolResult("已改"),
          isError: false,
        }),
      ]),
    ]);

    expect(records).toHaveLength(1);
    expect(records[0].diff).toMatchObject({ path: "src/a.ts", mode: "edit" });
    expect(records[0].diff?.diff.added).toBe(1);
    expect(records[0].diff?.diff.removed).toBe(1);
  });

  it("嵌套 edit_file：diff 有值，parentId 仍指向父记录", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_a",
          toolName: "codemode",
          args: { code: "await tools.edit_file(...)" },
        }),
        entry(2, {
          type: "tool_execution_start",
          toolCallId: "call_a#1",
          toolName: "edit_file",
          args: editArgs,
          parentToolCallId: "call_a",
        }),
        entry(3, {
          type: "tool_execution_end",
          toolCallId: "call_a#1",
          toolName: "edit_file",
          result: toolResult("已改"),
          isError: false,
          parentToolCallId: "call_a",
        }),
        entry(4, {
          type: "tool_execution_end",
          toolCallId: "call_a",
          toolName: "codemode",
          result: toolResult("done"),
          isError: false,
        }),
      ]),
    ]);

    const child = records.find((record) => record.id === "0:2");
    expect(child?.parentId).toBe("0:1");
    expect(child?.diff).toMatchObject({ mode: "edit" });
    expect(records[0].diff).toBeUndefined();
  });

  it("edit_file 的参数不是字符串 → 不算 diff，也不抛", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_e",
          toolName: "edit_file",
          args: { path: "src/a.ts", oldText: 1, newText: "const a = 2;" },
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "call_e",
          toolName: "edit_file",
          result: toolResult("已改"),
          isError: false,
        }),
      ]),
    ]);

    expect(records[0].diff).toBeUndefined();
  });

  it("oldText 与 newText 相同 → 没有 diff 键（没改就不画）", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_e",
          toolName: "edit_file",
          args: { path: "src/a.ts", oldText: "同一行", newText: "同一行" },
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "call_e",
          toolName: "edit_file",
          result: toolResult("没改"),
          isError: false,
        }),
      ]),
    ]);

    expect(records[0].diff).toBeUndefined();
  });

  it("C153：嵌套 write_file 覆盖 → 用 details.diff 出 diff（mode edit）", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_a",
          toolName: "codemode",
          args: {},
        }),
        entry(2, {
          type: "tool_execution_start",
          toolCallId: "call_a#1",
          toolName: "write_file",
          args: { path: "notes.md", content: "新一行" },
          parentToolCallId: "call_a",
        }),
        entry(3, {
          type: "tool_execution_end",
          toolCallId: "call_a#1",
          toolName: "write_file",
          result: {
            ...toolResult("已写"),
            details: {
              path: "notes.md",
              created: false,
              diff: buildLineDiff("旧一行", "新一行"),
            },
          },
          isError: false,
          parentToolCallId: "call_a",
        }),
      ]),
    ]);

    const child = records.find((record) => record.id === "0:2");
    expect(child?.parentId).toBe("0:1");
    expect(child?.diff).toMatchObject({ path: "notes.md", mode: "edit" });
    expect(child?.diff?.diff.added).toBe(1);
    expect(child?.diff?.diff.removed).toBe(1);
  });

  it("C153：顶层 write_file 覆盖也出 diff", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_w",
          toolName: "write_file",
          args: { path: "notes.md", content: "新一行" },
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "call_w",
          toolName: "write_file",
          result: {
            ...toolResult("已写"),
            details: {
              path: "notes.md",
              created: false,
              diff: buildLineDiff("旧一行", "新一行"),
            },
          },
          isError: false,
        }),
      ]),
    ]);

    expect(records[0].diff).toMatchObject({ path: "notes.md", mode: "edit" });
  });

  it("C153：嵌套 delete_file → 整块红（mode delete）", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_a",
          toolName: "codemode",
          args: {},
        }),
        entry(2, {
          type: "tool_execution_start",
          toolCallId: "call_a#1",
          toolName: "delete_file",
          args: { path: "gone.txt" },
          parentToolCallId: "call_a",
        }),
        entry(3, {
          type: "tool_execution_end",
          toolCallId: "call_a#1",
          toolName: "delete_file",
          result: {
            ...toolResult("已删"),
            details: { path: "gone.txt", diff: buildLineDiff("旧内容\n", "") },
          },
          isError: false,
          parentToolCallId: "call_a",
        }),
      ]),
    ]);

    const child = records.find((record) => record.label === "delete_file");
    expect(child?.diff).toMatchObject({ path: "gone.txt", mode: "delete" });
    expect(child?.diff?.diff.added).toBe(0);
  });

  it("C153：write_note 覆盖 → mode edit，path 取 details.path", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_n",
          toolName: "write_note",
          args: { fileName: "n", content: "新" },
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "call_n",
          toolName: "write_note",
          result: {
            ...toolResult("已写"),
            details: {
              path: "notes/n.md",
              diff: buildLineDiff("旧\n", "新\n"),
            },
          },
          isError: false,
        }),
      ]),
    ]);

    expect(records[0].diff).toMatchObject({ path: "notes/n.md", mode: "edit" });
  });

  it("C153：write_file 新建（created === true，无 details.diff）→ create 分支照旧", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_w",
          toolName: "write_file",
          args: { path: "fresh.md", content: "第一行" },
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "call_w",
          toolName: "write_file",
          result: {
            ...toolResult("已写"),
            details: { path: "fresh.md", created: true },
          },
          isError: false,
        }),
      ]),
    ]);

    expect(records[0].diff).toMatchObject({ path: "fresh.md", mode: "create" });
  });

  it("C153：超预算 / 老数据（details 没有 diff）→ 不加 diff、不抛", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_w",
          toolName: "write_file",
          args: { path: "notes.md", content: "新一行" },
        }),
        entry(2, {
          type: "tool_execution_end",
          toolCallId: "call_w",
          toolName: "write_file",
          result: { ...toolResult("已写"), details: { path: "notes.md" } },
          isError: false,
        }),
        entry(3, {
          type: "tool_execution_start",
          toolCallId: "call_d",
          toolName: "delete_file",
          args: { path: "gone.txt" },
        }),
        entry(4, {
          type: "tool_execution_end",
          toolCallId: "call_d",
          toolName: "delete_file",
          result: toolResult("已删"),
          isError: false,
        }),
      ]),
    ]);

    expect(records.every((record) => record.diff === undefined)).toBe(true);
  });

  it("bash / 未知工具：不出 diff", () => {
    const { records } = foldTrace([
      run(0, [
        entry(1, {
          type: "tool_execution_start",
          toolCallId: "call_b",
          toolName: "bash",
          args: { command: "ls" },
        }),
        entry(2, {
          type: "tool_execution_start",
          toolCallId: "call_u",
          toolName: "some_tool",
          args: { oldText: "a", newText: "b", path: "x" },
        }),
      ]),
    ]);

    expect(records).toHaveLength(2);
    expect(records.every((record) => record.diff === undefined)).toBe(true);
  });
});

describe("mergeFolds：按 run 拆开折再拼 = 一次折全部（C96）", () => {
  it("多 run（含错误记录）合并结果与 foldTrace(runs) 深等", () => {
    const run0 = run(0, [
      ...oneTurn(),
      entry(8, { type: "turn_start", turn: 2 }),
      entry(9, {
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "ls" },
      }),
      entry(10, {
        type: "tool_execution_end",
        toolCallId: "c1",
        toolName: "bash",
        result: toolResult("EACCES"),
        isError: true,
      }),
    ]);
    const run1 = run(1, oneTurn());

    expect(mergeFolds([foldTrace([run0]), foldTrace([run1])])).toEqual(
      foldTrace([run0, run1]),
    );
  });

  it("空列表 → 空 fold；steps 等于合并后的记录数", () => {
    expect(mergeFolds([])).toEqual({
      records: [],
      outline: { turns: [], steps: 0, errors: [] },
    });
    const merged = mergeFolds([foldTrace([run(0, oneTurn())])]);
    expect(merged.outline.steps).toBe(merged.records.length);
  });
});
