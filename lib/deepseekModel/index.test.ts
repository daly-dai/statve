// ============================================================
// deepseekModel.test.ts —— 真实模型适配器单测（B16）
// ============================================================
// 思路（对齐 pi ai 包测试）：不 mock 网络——stub 全局 fetch 返回固定
// Response（JSON 或 SSE 流），断言「进模型前转换」与「出模型后转换」。
//
// 覆盖：
//   协议转换（进模型前）：
//     - toolResult → role:"tool" 且 tool_call_id 与 assistant.tool_calls[].id 配对
//     - compactionSummary → 伪装成 user 指令（模型无感）
//   响应转换（出模型后，非流式）：
//     - finish_reason=tool_calls → stopReason=toolUse
//     - 空内容 → FALLBACK_TEXT；坏 arguments JSON → {_parseError}
//   流式（SSE）：
//     - 坏 JSON 行被跳过（断流/网络抖动不崩）
//     - tool_call 参数分片累积 → 完整对象
//     - include_usage 的 usage chunk → message.usage
//   错误策略（两条路径共用）：
//     - HTTP 错误 / fetch 抛错 → 受控 stopReason="error"（不抛异常）
//     - signal 已中止 → stopReason="aborted"
// ============================================================

import { afterEach, describe, expect, it, vi } from "vitest";
import { DeepSeekModel } from "./index";
import {
  createAssistantMessage,
  createCompactionSummaryMessage,
  createNoticeMessage,
  createUserMessage,
  messageText,
  text,
} from "../message";
import type { AgentMessage, ToolCallContent } from "../types";

// ---------- fetch stub 辅助 ----------

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 替换全局 fetch：捕获请求（url + init），返回固定 Response */
function stubFetch(
  responder: (url: string, init: RequestInit) => Response | Promise<Response>,
): { url: string; init: RequestInit; called: number } {
  const capture = { url: "", init: {} as RequestInit, called: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      capture.called += 1;
      capture.url = url;
      capture.init = init;
      return responder(url, init);
    }),
  );
  return capture;
}

/** 非流式 JSON 响应 */
function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** SSE 流式响应：chunks 按原样进流（测试自己控制 \n 边界） */
function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

/** 从捕获的请求体里取 messages（OpenAI 格式） */
function capturedBody(capture: { init: RequestInit }): {
  model: string;
  messages: Array<Record<string, unknown>>;
} {
  return JSON.parse(capture.init.body as string);
}

function makeModel(): DeepSeekModel {
  // B9 之后失败会退避重试：默认让等待变成空操作，免得既有错误用例真的等
  return new DeepSeekModel({ apiKey: "test-key", sleep: async () => {} });
}

// ---------- 协议转换（进模型前） ----------

describe("toOpenAiMessages —— 进模型前转换", () => {
  it("toolResult 转 role:tool 且 tool_call_id 与 assistant 的 tool_calls 配对", async () => {
    const capture = stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: "ok" },
            finish_reason: "stop",
          },
        ],
      }),
    );

    const messages: AgentMessage[] = [
      createUserMessage("帮我查文件"),
      createAssistantMessage(
        [
          {
            type: "toolCall",
            id: "call_1",
            name: "read_file",
            arguments: { path: "a.txt" },
          },
        ],
        "toolUse",
      ),
      {
        role: "toolResult",
        toolCallId: "call_1",
        toolName: "read_file",
        content: [text("hello")],
        details: {},
        isError: false,
        timestamp: 0,
      },
    ];

    await makeModel().complete({ systemPrompt: "sp", messages, tools: [] });

    const { messages: sent } = capturedBody(capture);
    // 配对：tool 消息的 tool_call_id === assistant tool_calls[0].id
    const assistantMsg = sent.find((m) => m.role === "assistant");
    const toolMsg = sent.find((m) => m.role === "tool");
    expect(assistantMsg).toBeDefined();
    expect(toolMsg).toBeDefined();
    expect((assistantMsg!.tool_calls as Array<{ id: string }>)[0].id).toBe(
      "call_1",
    );
    expect(toolMsg!.tool_call_id).toBe("call_1");
    // 工具结果的文本也带上了
    expect(toolMsg!.content).toBe("hello");
  });

  it("compactionSummary 伪装成 user 指令（模型无感，前端仍能认出压缩卡片）", async () => {
    const capture = stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: "ok" },
            finish_reason: "stop",
          },
        ],
      }),
    );

    const messages: AgentMessage[] = [
      createCompactionSummaryMessage("## Goal\n写排序算法", 500, Date.now()),
      createUserMessage("继续"),
    ];

    await makeModel().complete({ systemPrompt: "sp", messages, tools: [] });

    const { messages: sent } = capturedBody(capture);
    const summaryMsg = sent[1];
    expect(summaryMsg!.role).toBe("user");
    expect(String(summaryMsg!.content)).toContain("以下是旧上下文摘要");
    expect(String(summaryMsg!.content)).toContain("写排序算法");
  });

  it("⭐ notice **完全不发模型**（C85：状态给人看，模型自己会调 mcp_status）", async () => {
    // 这是 notice 这条通道存在的全部意义：它进历史、进界面，但**永远不过网络**。
    // 漏了这一处的后果不是报错，而是模型看到"自己没说过的话"，还会照着它答。
    const capture = stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: "ok" },
            finish_reason: "stop",
          },
        ],
      }),
    );

    const messages: AgentMessage[] = [
      createNoticeMessage({
        kind: "mcp-status",
        text: "MCP：4 台（已连接 3）",
        timestamp: Date.now(),
      }),
      createUserMessage("继续"),
    ];

    await makeModel().complete({ systemPrompt: "sp", messages, tools: [] });

    const { messages: sent } = capturedBody(capture);
    // 只剩 system + user；播报一个字都没进请求体
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toContain("MCP：4 台");
  });

  it("请求头带 Bearer 与 Content-Type，body 带 model", async () => {
    const capture = stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: "ok" },
            finish_reason: "stop",
          },
        ],
      }),
    );

    await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(capture.init.headers).toMatchObject({
      Authorization: "Bearer test-key",
      "Content-Type": "application/json",
    });
    expect(capturedBody(capture).model).toBeTruthy();
  });
});

// ---------- 非流式响应转换 ----------

describe("非流式响应 → AssistantMessage", () => {
  it("finish_reason=tool_calls → stopReason=toolUse，工具调用参数解析", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "c1",
                  type: "function",
                  function: { name: "echo", arguments: '{"value":"x"}' },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.stopReason).toBe("toolUse");
    const toolCall = msg.content.find(
      (b): b is ToolCallContent => b.type === "toolCall",
    );
    expect(toolCall?.name).toBe("echo");
    expect(toolCall?.arguments).toEqual({ value: "x" });
  });

  it("响应无内容 → 回退占位文本（不发出空消息）", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: null },
            finish_reason: "stop",
          },
        ],
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(messageText(msg)).toBe("（模型未返回内容）");
  });

  it("工具参数坏 JSON → arguments 含 _parseError（保留原文供轨迹排查）", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "c1",
                  type: "function",
                  function: { name: "echo", arguments: "not-json" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    const toolCall = msg.content.find(
      (b): b is ToolCallContent => b.type === "toolCall",
    );
    expect(toolCall?.arguments).toEqual({ _parseError: "not-json" });
  });
});

// ---------- 流式（SSE） ----------

describe("流式 —— 逐 token 读取", () => {
  it("坏 JSON 行被跳过，正常 chunk 不受影响（断流不崩）", async () => {
    stubFetch(() =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
        "data: {bad json\n\n", // 坏 JSON：整行 parse 失败 → 跳过
        'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    const deltas: string[] = [];
    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      onDelta: (delta) => deltas.push(delta),
    });

    // 好 chunk 正常消费，坏行没影响
    expect(deltas).toEqual(["你", "好"]);
    expect(messageText(msg)).toBe("你好");
    expect(msg.stopReason).toBe("stop");
  });

  it("tool_call 参数分片累积 → 拼成完整对象（index 排序）", async () => {
    stubFetch(() =>
      sseResponse([
        // 第一个 chunk：id + name + arguments 前半段
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"echo","arguments":"{\\"value\\":"}}]}}]}\n\n',
        // 第二个 chunk：arguments 后半段
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"x\\"}"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      // 关键：传 onDelta 才走流式路径（complete 用它的存在性分流）
      onDelta: () => {},
    });

    const toolCall = msg.content.find(
      (b): b is ToolCallContent => b.type === "toolCall",
    );
    expect(toolCall?.id).toBe("call_1");
    expect(toolCall?.name).toBe("echo");
    expect(toolCall?.arguments).toEqual({ value: "x" });
    expect(msg.stopReason).toBe("toolUse");
  });

  it("include_usage：流尾 usage chunk → message.usage", async () => {
    stubFetch(() =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"结果"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: {"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      // 关键：传 onDelta 才走流式路径（否则 response.json() 解析 SSE 文本会崩）
      onDelta: () => {},
    });

    expect(msg.usage).toEqual({ input: 10, output: 5, totalTokens: 15 });
  });
});

// ---------- 缓存命中（C68） ----------
// 两种 provider 形状 + "没报就不写键"这条口径。真实字段名见
// DeepSeek 官方（prompt_cache_hit_tokens）与 OpenAI 风格（details.cached_tokens）。

describe("缓存命中 → Usage.cachedInput", () => {
  /** 跑一次流式请求，只关心 usage 那段 */
  async function streamUsage(usageJson: string) {
    stubFetch(() =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
        `data: {"usage":${usageJson}}\n\n`,
        "data: [DONE]\n\n",
      ]),
    );
    return makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      onDelta: () => {},
    });
  }

  it("DeepSeek 形状：prompt_cache_hit_tokens → cachedInput", async () => {
    const msg = await streamUsage(
      '{"prompt_tokens":8000,"completion_tokens":20,"total_tokens":8020,' +
        '"prompt_cache_hit_tokens":7000,"prompt_cache_miss_tokens":1000}',
    );

    expect(msg.usage).toEqual({
      input: 8000,
      output: 20,
      totalTokens: 8020,
      cachedInput: 7000,
    });
  });

  it("OpenAI 形状：prompt_tokens_details.cached_tokens → cachedInput", async () => {
    const msg = await streamUsage(
      '{"prompt_tokens":8000,"completion_tokens":20,"total_tokens":8020,' +
        '"prompt_tokens_details":{"cached_tokens":6000}}',
    );

    expect(msg.usage.cachedInput).toBe(6000);
  });

  it("两种都没报 ⇒ Usage 里**没有** cachedInput 这个键（不是 0）", async () => {
    const msg = await streamUsage(
      '{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}',
    );

    // 断言"键不存在"，而不是"值为 undefined"：写 0 或写 undefined 都是
    // 把"不知道"说成"零命中"，而且 `toEqual` 会当场把多余键揪出来。
    expect("cachedInput" in msg.usage).toBe(false);
    expect(msg.usage).toEqual({ input: 10, output: 5, totalTokens: 15 });
  });

  it("非流式走同一个 toUsage（C68 把两处映射收成一处）", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: "好" },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 8000,
          completion_tokens: 20,
          total_tokens: 8020,
          prompt_cache_hit_tokens: 6000,
        },
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.usage.cachedInput).toBe(6000);
  });
});

// ---------- 错误策略（两条路径共用） ----------

describe("错误策略 —— 不抛异常，转受控消息", () => {
  it("B9：前两次 429、第三次 200 → 照常返回，fetch 调 3 次", async () => {
    let calls = 0;
    const capture = stubFetch(() => {
      calls += 1;
      if (calls <= 2) {
        return new Response("slow down", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { "retry-after": "0" },
        });
      }
      return jsonResponse({
        choices: [{ message: { role: "assistant", content: "好了" } }],
      });
    });

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.stopReason).not.toBe("error");
    expect(messageText(msg)).toContain("好了");
    expect(capture.called).toBe(3);
  });

  it("B9：429 带 Retry-After → 按响应头要求的值等待", async () => {
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      if (calls === 1) {
        return new Response("slow down", {
          status: 429,
          headers: { "retry-after": "2" },
        });
      }
      return jsonResponse({
        choices: [{ message: { role: "assistant", content: "ok" } }],
      });
    });
    const sleeps: number[] = [];
    const model = new DeepSeekModel({
      apiKey: "test-key",
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    await model.complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(sleeps).toEqual([2000]);
  });

  it("B9：401 是永久错 → 只调 1 次，立即失败（不重试）", async () => {
    const capture = stubFetch(
      () =>
        new Response("bad key", { status: 401, statusText: "Unauthorized" }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.stopReason).toBe("error");
    expect(msg.errorMessage).toContain("401");
    expect(capture.called).toBe(1);
  });

  it("B9：退避中途 abort → stopReason=aborted，不再重试", async () => {
    const controller = new AbortController();
    const capture = stubFetch(
      () =>
        new Response("slow down", {
          status: 429,
          headers: { "retry-after": "0" },
        }),
    );
    const model = new DeepSeekModel({
      apiKey: "test-key",
      sleep: (_ms, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
          // 模拟「退避等待时用户点了停止」
          controller.abort();
        }),
    });

    const msg = await model.complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      signal: controller.signal,
    });

    expect(msg.stopReason).toBe("aborted");
    expect(capture.called).toBe(1);
  });

  it("HTTP 500 → stopReason=error，errorMessage 含状态码", async () => {
    stubFetch(
      () =>
        new Response("boom", {
          status: 500,
          statusText: "Internal Server Error",
        }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.stopReason).toBe("error");
    expect(msg.errorMessage).toContain("500");
    expect(messageText(msg)).toContain("[模型错误]");
  });

  it("fetch 抛错（网络失败）→ stopReason=error，不抛异常", async () => {
    stubFetch(() => {
      throw new Error("network down");
    });

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.stopReason).toBe("error");
    expect(msg.errorMessage).toContain("network down");
  });

  it("signal 已中止 → stopReason=aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    stubFetch(() => {
      throw new Error("This operation was aborted");
    });

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      signal: controller.signal,
    });

    expect(msg.stopReason).toBe("aborted");
  });

  it("流式读中断（非中止）→ stopReason=error（stream 错误码）", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"半截"}}]}\n\n',
          ),
        );
        controller.error(new Error("stream broken"));
      },
    });
    stubFetch(() => new Response(body, { status: 200 }));

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      // 关键：传 onDelta 才走流式路径（断流发生在流式读取中）
      onDelta: () => {},
    });

    expect(msg.stopReason).toBe("error");
    expect(msg.errorMessage).toContain("stream broken");
  });
});

// ---------- 思考（C58 P1） ----------

/** 造一条带产地的助手消息（回传规则的夹具） */
function assistantWithReasoning(
  origin?: { baseUrl: string; model: string },
  reasoning = "先想一下",
): AgentMessage {
  return {
    role: "assistant",
    content: [{ type: "reasoning", text: reasoning }, text("答案")],
    stopReason: "stop",
    usage: { input: 1, output: 1, totalTokens: 2 },
    timestamp: 1,
    ...(origin === undefined ? {} : { origin }),
  };
}

/** 固定在指定端点/模型上的适配器（产地断言要可复现） */
function modelOn(baseUrl: string, model: string): DeepSeekModel {
  return new DeepSeekModel({ apiKey: "test-key", baseUrl, model });
}

describe("思考 —— 解析与组装（C58 P1）", () => {
  it("流式：reasoning_content 累积成块，且排在正文之前", async () => {
    stubFetch(() =>
      sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"先"}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"想"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"答"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      onDelta: () => {},
    });

    expect(msg.content.map((b) => b.type)).toEqual(["reasoning", "text"]);
    expect(msg.content[0]).toMatchObject({ type: "reasoning", text: "先想" });
    // 思考不进正文：正文只有"答"
    expect(messageText(msg)).toBe("答");
  });

  it("流式：onReasoningDelta 收到逐段思考（contentIndex 恒 0）", async () => {
    stubFetch(() =>
      sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"先"}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"想"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"答"}}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    const pieces: Array<[string, number]> = [];
    await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      onDelta: () => {},
      onReasoningDelta: (delta, contentIndex) => {
        pieces.push([delta, contentIndex]);
      },
    });

    expect(pieces).toEqual([
      ["先", 0],
      ["想", 0],
    ]);
  });

  it("非流式：message.reasoning_content 也变成块", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: "答案",
              reasoning_content: "想过了",
            },
            finish_reason: "stop",
          },
        ],
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.content[0]).toMatchObject({ type: "reasoning", text: "想过了" });
    expect(messageText(msg)).toBe("答案");
  });

  it("纯空白的思考不产出块（避免空气泡）", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: "答案",
              reasoning_content: " ",
            },
            finish_reason: "stop",
          },
        ],
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.content.some((b) => b.type === "reasoning")).toBe(false);
  });

  it("产地盖章：origin = { baseUrl, model }", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: "好" },
            finish_reason: "stop",
          },
        ],
      }),
    );

    const msg = await modelOn("https://example.test/v1", "m1").complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.origin).toEqual({
      baseUrl: "https://example.test/v1",
      model: "m1",
    });
  });

  it("中止时保留已收到的思考（不是只保留正文）", async () => {
    const encoder = new TextEncoder();
    const controller = new AbortController();

    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"reasoning_content":"想到一半"}}]}\n\n',
          ),
        );
      },
      pull(c) {
        // 先让 signal 变成 aborted，再让流报错 —— 复现"用户按了停止"
        controller.abort();
        c.error(new Error("aborted by user"));
      },
    });
    stubFetch(() => new Response(body, { status: 200 }));

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      onDelta: () => {},
      signal: controller.signal,
    });

    expect(msg.stopReason).toBe("aborted");
    expect(msg.content[0]).toMatchObject({
      type: "reasoning",
      text: "想到一半",
    });
  });
});

describe("思考 —— 回传规则（C58 P1）", () => {
  const BASE = "https://example.test/v1";

  /** 发一条请求，返回请求体里的 messages（assistant 那条） */
  async function replayAssistant(
    messages: AgentMessage[],
    model: string,
  ): Promise<Record<string, unknown> | undefined> {
    const capture = stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: { role: "assistant", content: "ok" },
            finish_reason: "stop",
          },
        ],
      }),
    );

    await modelOn(BASE, model).complete({
      systemPrompt: "sp",
      messages,
      tools: [],
    });

    return capturedBody(capture).messages.find(
      (m) => m.role === "assistant",
    ) as Record<string, unknown> | undefined;
  }

  it("同一产地（baseUrl + model 都对得上）→ 回传 reasoning_content", async () => {
    const sent = await replayAssistant(
      [
        createUserMessage("问"),
        assistantWithReasoning({ baseUrl: BASE, model: "m1" }),
      ],
      "m1",
    );

    expect(sent?.reasoning_content).toBe("先想一下");
    // 思考**不能**混进 content（混进去模型会当成自己说过的话）
    expect(sent?.content).toBe("答案");
  });

  it("换了模型 → 不回传", async () => {
    const sent = await replayAssistant(
      [
        createUserMessage("问"),
        assistantWithReasoning({ baseUrl: BASE, model: "m1" }),
      ],
      "m2",
    );

    expect(sent?.reasoning_content).toBeUndefined();
  });

  it("换了端点（同一 model id）→ 不回传", async () => {
    const sent = await replayAssistant(
      [
        createUserMessage("问"),
        assistantWithReasoning({
          baseUrl: "https://gateway.test/v1",
          model: "m1",
        }),
      ],
      "m1",
    );

    expect(sent?.reasoning_content).toBeUndefined();
  });

  it("没有产地（老消息）→ 不回传", async () => {
    const sent = await replayAssistant(
      [createUserMessage("问"), assistantWithReasoning(undefined)],
      "m1",
    );

    expect(sent?.reasoning_content).toBeUndefined();
  });
});

// ---------- C39：被长度截断的回复不再伪装成 toolUse ----------

describe("C39 —— finish_reason=length 保留为 stopReason=length", () => {
  it("流式：length + 半截 arguments → stopReason=length，参数仍是 _parseError 记号", async () => {
    stubFetch(() =>
      sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"echo","arguments":"{\\"value\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
      onDelta: () => {},
    });

    const toolCall = msg.content.find(
      (b): b is ToolCallContent => b.type === "toolCall",
    );
    expect(msg.stopReason).toBe("length");
    expect(toolCall?.arguments).toEqual({ _parseError: '{"value":' });
  });

  it("非流式：length + 坏 arguments → stopReason=length", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "c1",
                  type: "function",
                  function: { name: "echo", arguments: '{"value":' },
                },
              ],
            },
            finish_reason: "length",
          },
        ],
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    expect(msg.stopReason).toBe("length");
  });

  it("length 但 arguments 完整 → 仍是可执行的 toolCall，stopReason=length", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "c1",
                  type: "function",
                  function: { name: "echo", arguments: '{"value":"x"}' },
                },
              ],
            },
            finish_reason: "length",
          },
        ],
      }),
    );

    const msg = await makeModel().complete({
      systemPrompt: "sp",
      messages: [createUserMessage("hi")],
      tools: [],
    });

    const toolCall = msg.content.find(
      (b): b is ToolCallContent => b.type === "toolCall",
    );
    expect(msg.stopReason).toBe("length");
    expect(toolCall?.arguments).toEqual({ value: "x" });
  });
});
