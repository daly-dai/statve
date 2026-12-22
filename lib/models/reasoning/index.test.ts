import { describe, expect, it } from "vitest";
import { createBuiltinModels } from "../catalog";
import type { Model } from "@earendil-works/pi-ai";
import {
  defaultReasoningLevel,
  reasoningForRequest,
  reasoningOptionsOf,
  reasoningStateOf,
} from ".";

const models = createBuiltinModels();

function modelOf(provider: string, id: string): Model<"openai-completions"> {
  const model = models.getModel(provider, id);
  if (!model) throw new Error(`missing ${provider}/${id}`);
  return model as Model<"openai-completions">;
}

describe("思考档位能力（来自 pi-ai 目录）", () => {
  it("DeepSeek Flash：off / low / high / max，默认不取最低档（high）", () => {
    const model = modelOf("deepseek", "deepseek-flash");
    expect(reasoningOptionsOf(model)).toEqual(["off", "low", "high", "max"]);
    expect(reasoningStateOf(model)).toMatchObject({ current: "high" });
    expect(reasoningStateOf(model, "low").current).toBe("low");
    expect(reasoningStateOf(model, "off").current).toBe("off");
    expect(reasoningStateOf(model, "not-a-level").current).toBe("high");
  });

  it("Qwen3.8 Max：有 medium 就用 medium；可用项按目录来", () => {
    const model = modelOf("qwen-token-plan-cn", "qwen3.8-max");
    expect(reasoningOptionsOf(model)).toEqual([
      "off",
      "low",
      "medium",
      "xhigh",
    ]);
    expect(reasoningStateOf(model).current).toBe("medium");
  });

  it("只认开关的 Qwen3.6 Plus 折叠为 off / on，默认 on，不拿五个内部名凑数", () => {
    const model = modelOf("qwen-token-plan-cn", "qwen3.6-plus");
    expect(reasoningOptionsOf(model)).toEqual(["off", "on"]);
    expect(reasoningStateOf(model).current).toBe("on");
    expect(reasoningStateOf(model, "off").current).toBe("off");
    expect(reasoningStateOf(model, "on").current).toBe("on");
  });

  it("没有思考能力的模型没有选项（界面就不出现入口）", () => {
    const model = modelOf("bailian", "qwen-max");
    expect(reasoningOptionsOf(model)).toEqual([]);
    expect(reasoningStateOf(model)).toEqual({ current: null, options: [] });
    expect(reasoningForRequest(model, null)).toBeUndefined();
  });

  it("不可关闭的模型没有 off；默认取非最低的可用档", () => {
    const model = modelOf("zai", "glm-5.3");
    expect(reasoningOptionsOf(model)).toEqual(["low", "high", "max"]);
    expect(reasoningStateOf(model).current).toBe("high");
  });

  it("默认偏好不用最低档：只有一个可用档时才落到它", () => {
    expect(defaultReasoningLevel(["off", "on"])).toBe("on");
    expect(defaultReasoningLevel(["low"])).toBe("low");
    expect(defaultReasoningLevel(["off", "minimal"])).toBe("minimal");
  });

  it("发请求：off 不发档位；细分组原样发；on 映射成受支持的非 off 档", () => {
    const flash = modelOf("deepseek", "deepseek-flash");
    expect(reasoningForRequest(flash, "off")).toBeUndefined();
    expect(reasoningForRequest(flash, "high")).toBe("high");
    expect(reasoningForRequest(flash, null)).toBeUndefined();
    const qwen = modelOf("qwen-token-plan-cn", "qwen3.6-plus");
    expect(reasoningForRequest(qwen, "on")).toBe("low");
    expect(reasoningForRequest(qwen, "off")).toBeUndefined();
    const alwaysOn = modelOf("moonshotai-cn", "kimi-k2.7-code");
    expect(reasoningOptionsOf(alwaysOn)).toEqual(["on"]);
    expect(reasoningForRequest(alwaysOn, "on")).toBe("low");
  });
});
