import { describe, expect, it } from "vitest";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type Models,
  type Usage as PiUsage,
} from "@earendil-works/pi-ai";
import { transformMessages } from "@earendil-works/pi-ai/api/transform-messages";
import { createUserMessage } from "@/lib/message";
import type { ModelInfo } from "../types";
import {
  MODEL_MAX_RETRIES,
  MODEL_RETRY_MAX_DELAY_MS,
  MODEL_TIMEOUT_MS,
} from "@/lib/model-retry";
import { PiAiModel, fromPiUsage, toPiContext, toPiMessage } from ".";

const info: ModelInfo = {
  provider: "faux",
  model: "faux-model",
  providerName: "Faux",
  modelName: "Faux Model",
  label: "Faux / Faux Model",
  kind: "custom",
  contextWindow: 1000,
  maxTokens: 100,
};

function usage(partial: Partial<PiUsage>): PiUsage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    ...partial,
  };
}

describe("PiAiModel 适配器", () => {
  it("在 vitest 服务端跑通 faux 流：文本/思考增量与最终消息", async () => {
    const faux = fauxProvider({ provider: "faux" });
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses([
      fauxAssistantMessage([fauxThinking("先想一下"), fauxText("你好")]),
    ]);
    const model = faux.getModel();
    if (!model) throw new Error("faux model missing");
    const adapter = new PiAiModel({ models, model, info });
    const text: string[] = [];
    const thinking: string[] = [];
    const result = await adapter.complete({
      systemPrompt: "你是助手",
      messages: [createUserMessage("hi")],
      tools: [],
      onDelta: (delta) => text.push(delta),
      onReasoningDelta: (delta) => thinking.push(delta),
    });
    expect(result.stopReason).toBe("stop");
    expect(thinking.join("")).toContain("先想一下");
    expect(text.join("")).toBe("你好");
    expect(result.content.some((block) => block.type === "reasoning")).toBe(
      true,
    );
    expect(result.origin).toMatchObject({
      provider: "faux",
      api: model.api,
      model: model.id,
    });
  });

  it("工具调用最终消息与 usage 语义", async () => {
    const faux = fauxProvider({ provider: "faux" });
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("echo", { text: "x" })], {
        stopReason: "toolUse",
      }),
    ]);
    const model = faux.getModel();
    if (!model) throw new Error("faux model missing");
    const adapter = new PiAiModel({ models, model, info });
    const result = await adapter.complete({
      systemPrompt: "",
      messages: [createUserMessage("hi")],
      tools: [],
    });
    expect(result.stopReason).toBe("toolUse");
    expect(result.content[0]).toMatchObject({
      type: "toolCall",
      name: "echo",
      arguments: { text: "x" },
    });
  });

  it("思考档位经 streamSimple 传下去；没档位时不传 reasoning", async () => {
    const faux = fauxProvider({ provider: "faux-reasoning" });
    const model = faux.getModel();
    if (!model) throw new Error("faux model missing");
    const calls: Array<{ reasoning?: unknown } | undefined> = [];
    const models = {
      streamSimple: (
        _model: unknown,
        _context: unknown,
        options?: { reasoning?: unknown },
      ) => {
        calls.push(options);
        return (async function* () {
          yield {
            type: "done" as const,
            reason: "stop" as const,
            message: fauxAssistantMessage([fauxText("ok")]),
          };
        })();
      },
    } as unknown as Models;

    await new PiAiModel({
      models,
      model,
      info,
      reasoning: "high",
    }).complete({
      systemPrompt: "",
      messages: [createUserMessage("hi")],
      tools: [],
    });
    expect(calls[0]).toMatchObject({ reasoning: "high" });

    await new PiAiModel({ models, model, info }).complete({
      systemPrompt: "",
      messages: [createUserMessage("hi again")],
      tools: [],
    });
    expect(calls[1]).not.toHaveProperty("reasoning");
  });

  it("B9：重试与超时上限经 streamSimple 传给 pi-ai（SDK 默认 maxRetries=0）", async () => {
    const faux = fauxProvider({ provider: "faux-retry-options" });
    const model = faux.getModel();
    if (!model) throw new Error("faux model missing");
    const calls: Array<Record<string, unknown> | undefined> = [];
    const models = {
      streamSimple: (
        _model: unknown,
        _context: unknown,
        options?: Record<string, unknown>,
      ) => {
        calls.push(options);
        return (async function* () {
          yield {
            type: "done" as const,
            reason: "stop" as const,
            message: fauxAssistantMessage([fauxText("ok")]),
          };
        })();
      },
    } as unknown as Models;

    await new PiAiModel({ models, model, info }).complete({
      systemPrompt: "",
      messages: [createUserMessage("hi")],
      tools: [],
    });
    expect(calls[0]).toMatchObject({
      maxRetries: MODEL_MAX_RETRIES,
      maxRetryDelayMs: MODEL_RETRY_MAX_DELAY_MS,
      timeoutMs: MODEL_TIMEOUT_MS,
    });
  });

  it("usage：input 含缓存，未确认厂商的 0 缓存不写成 cachedInput", () => {
    const reported = fromPiUsage(
      usage({
        input: 60,
        output: 10,
        cacheRead: 40,
        totalTokens: 110,
      }),
      "zai",
      "stop",
    );
    expect(reported).toEqual({
      input: 100,
      output: 10,
      totalTokens: 110,
      cachedInput: 40,
    });

    const missingCache = fromPiUsage(
      usage({ input: 60, output: 10, totalTokens: 70 }),
      "zai",
      "stop",
    );
    expect("cachedInput" in missingCache).toBe(false);

    const deepseekZero = fromPiUsage(
      usage({ input: 60, output: 10, totalTokens: 70 }),
      "deepseek",
      "stop",
    );
    expect(deepseekZero.cachedInput).toBe(0);
  });

  it("旧消息（无 origin）作为外来消息转给 pi；notice 跳过，摘要变 user 文本", () => {
    expect(
      toPiMessage({
        role: "notice",
        kind: "mcp-status",
        text: "x",
        timestamp: 1,
      }),
    ).toBeUndefined();
    const summary = toPiMessage({
      role: "compactionSummary",
      summary: "旧摘要",
      tokensBefore: 10,
      timestamp: 2,
    });
    expect(summary).toMatchObject({ role: "user" });
    const legacy = toPiMessage({
      role: "assistant",
      content: [
        { type: "reasoning", text: "旧思考" },
        { type: "text", text: "旧回答" },
      ],
      stopReason: "stop",
      usage: { input: 10, output: 5, totalTokens: 15 },
      timestamp: 3,
    });
    expect(legacy).toMatchObject({ role: "assistant", provider: "legacy" });
    expect(
      toPiContext({
        systemPrompt: "s",
        messages: [createUserMessage("hi")],
        tools: [],
      }).messages,
    ).toHaveLength(1);
  });

  it("回放元数据：同源保留思考，换模型丢思考但保留正文（交给 pi-ai transformMessages）", async () => {
    const faux = fauxProvider({ provider: "faux" });
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses([
      fauxAssistantMessage([
        fauxThinking("旧模型的思考"),
        fauxText("正文还在"),
      ]),
    ]);
    const model = faux.getModel();
    if (!model) throw new Error("faux model missing");
    const result = await new PiAiModel({ models, model, info }).complete({
      systemPrompt: "",
      messages: [createUserMessage("hi")],
      tools: [],
    });
    expect(result.replay).toBeDefined();
    const roundTrip = toPiMessage(result);
    if (!roundTrip || roundTrip.role !== "assistant")
      throw new Error("round trip missing");

    const same = transformMessages([roundTrip], model);
    expect(
      same[0]?.role === "assistant" &&
        same[0].content.some((b) => b.type === "thinking"),
    ).toBe(true);

    const other = fauxProvider({ provider: "faux-other" });
    const otherModel = other.getModel();
    if (!otherModel) throw new Error("other model missing");
    const changed = transformMessages([roundTrip], otherModel);
    expect(changed[0]?.role).toBe("assistant");
    if (changed[0]?.role !== "assistant") return;
    expect(changed[0].content.some((b) => b.type === "thinking")).toBe(false);
    expect(
      changed[0].content.some(
        (b) => b.type === "text" && b.text === "正文还在",
      ),
    ).toBe(true);
  });
});
