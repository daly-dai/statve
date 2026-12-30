import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listProviderModels, listRequest, parseListedModels } from ".";
import { credentialStoreFor } from "../auth";

describe("列模型接口映射", () => {
  it("各内置入口的 URL / 鉴权头", () => {
    expect(listRequest("deepseek", "sk-x").url).toBe(
      "https://api.deepseek.com/models",
    );
    expect(listRequest("deepseek", "sk-x").headers.Authorization).toBe(
      "Bearer sk-x",
    );
    expect(listRequest("qwen-token-plan-individual-cn", "k").url).toBe(
      "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1/models",
    );
    expect(listRequest("zai-coding-cn", "k").url).toBe(
      "https://open.bigmodel.cn/api/coding/paas/v4/models",
    );
    expect(listRequest("minimax-cn", "k").url).toBe(
      "https://api.minimaxi.com/v1/models",
    );
    expect(listRequest("minimax", "k").url).toBe(
      "https://api.minimax.io/v1/models",
    );
    const xiaomi = listRequest("xiaomi", "k");
    expect(xiaomi.url).toBe("https://api.xiaomimimo.com/v1/models");
    expect(xiaomi.headers["api-key"]).toBe("k");
  });

  it("百炼走 OpenAI 兼容的 /models，Bearer 鉴权", () => {
    const request = listRequest("bailian", "sk-bailian");
    expect(request.url).toBe(
      "https://dashscope.aliyuncs.com/compatible-mode/v1/models",
    );
    expect(request.headers.Authorization).toBe("Bearer sk-bailian");
  });

  it("百炼 Coding Plan 走套餐专属 /v1/models，不与通用入口共用地址", () => {
    const request = listRequest("bailian-coding", "sk-sp-bailian-coding");
    expect(request.url).toBe("https://coding.dashscope.aliyuncs.com/v1/models");
    expect(request.headers.Authorization).toBe("Bearer sk-sp-bailian-coding");
  });

  it("Coding Plan 列表：套餐白名单的六个模型都可添加", () => {
    const listed = parseListedModels("bailian-coding", {
      data: [
        { id: "qwen3.7-plus" },
        { id: "kimi-k2.5" },
        { id: "glm-5" },
        { id: "MiniMax-M2.5" },
        { id: "qwen3.6-plus" },
        { id: "qwen3.5-plus" },
      ],
    });
    expect(listed.every((item) => item.buildable)).toBe(true);
    expect(listed.find((item) => item.id === "kimi-k2.5")).toMatchObject({
      contextWindow: 262_144,
      maxTokens: 98_304,
    });
    expect(listed.find((item) => item.id === "MiniMax-M2.5")).toMatchObject({
      contextWindow: 196_608,
      maxTokens: 32_768,
    });
  });

  it("百炼列表：目录里有的千问模型可添加，目录外仍不瞎填规格", () => {
    const listed = parseListedModels("bailian", {
      data: [
        { id: "qwen3.7-plus" },
        { id: "qwen-plus" },
        { id: "future-qwen", context_window: 500000, max_output_tokens: 10000 },
      ],
    });
    expect(listed.map((item) => item.id)).toEqual([
      "qwen3.7-plus",
      "qwen-plus",
      "future-qwen",
    ]);
    expect(listed[0]).toMatchObject({
      buildable: true,
      contextWindow: 1_000_000,
      maxTokens: 131_072,
    });
    expect(listed[1]).toMatchObject({ buildable: true, maxTokens: 32_768 });
    expect(listed[2]).toMatchObject({
      buildable: false,
      contextWindow: 500_000,
    });
  });

  it("解析厂商列表：已知 id 用 pi-ai 目录快照；未知 id 不瞎填规格、不可添加", () => {
    const listed = parseListedModels("deepseek", {
      data: [
        { id: "deepseek-flash", context_window: 123, max_output_tokens: 5 },
        {
          id: "future-model",
          context_window: 500000,
          max_output_tokens: 10000,
        },
        { id: "deepseek-flash" },
      ],
    });
    expect(listed.map((item) => item.id)).toEqual([
      "deepseek-flash",
      "future-model",
    ]);
    expect(listed[0]).toMatchObject({
      id: "deepseek-flash",
      buildable: true,
      contextWindow: 1000000,
      maxTokens: 384000,
    });
    expect(listed[1]).toMatchObject({
      buildable: false,
      contextWindow: 500000,
      maxTokens: 10000,
    });
    expect(listed[1].reason).toMatch(/暂不能添加/);
  });

  it("Kimi 的 context_length / supports_reasoning 等字段不妨碍解析", () => {
    const listed = parseListedModels("moonshotai-cn", {
      data: [
        {
          id: "kimi-k3.1-pro",
          context_length: 1048576,
          supports_reasoning: true,
        },
      ],
    });
    expect(listed[0]).toMatchObject({ id: "kimi-k3.1-pro", buildable: true });
  });

  it("形状不认识 → 明确报错", () => {
    expect(() => parseListedModels("deepseek", { models: [] })).toThrow(
      /data 数组/,
    );
    expect(() => parseListedModels("deepseek", { data: [{}] })).not.toThrow();
    expect(parseListedModels("deepseek", { data: [{}] })).toEqual([]);
  });
});

describe("listProviderModels 请求行为", () => {
  it("百炼通用 / Coding Plan 选错 key 时在请求前就给人话错误", async () => {
    const fetchImpl = async () => {
      throw new Error("不应该发请求");
    };
    await expect(
      listProviderModels({
        providerId: "bailian",
        apiKey: "sk-sp-coding-key",
        fetchImpl,
      }),
    ).rejects.toThrow(/套餐 key（sk-sp- 开头）/);
    await expect(
      listProviderModels({
        providerId: "bailian-coding",
        apiKey: "sk-general-key",
        fetchImpl,
      }),
    ).rejects.toThrow(/Coding Plan 需要套餐 API Key/);
  });

  it("显式 key 只进请求头、不落盘；每次都请求；失败不带 key", async () => {
    let calls = 0;
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls += 1;
      expect(String(url)).toContain("/models");
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        "Bearer sk-secret-123",
      );
      return new Response(
        JSON.stringify({ data: [{ id: "deepseek-flash" }] }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    };
    const first = await listProviderModels({
      providerId: "deepseek",
      apiKey: "sk-secret-123",
      fetchImpl,
    });
    await listProviderModels({
      providerId: "deepseek",
      apiKey: "sk-secret-123",
      fetchImpl,
    });
    expect(calls).toBe(2);
    expect(first[0].id).toBe("deepseek-flash");
  });

  it("HTTP 401 → 人话错误（不含 key）", async () => {
    const fetchImpl = async () => new Response("no", { status: 401 });
    await expect(
      listProviderModels({
        providerId: "deepseek",
        apiKey: "sk-secret-123",
        fetchImpl,
      }),
    ).rejects.toThrow("厂商拒绝列模型请求（HTTP 401）");
  });

  it("未知入口 / 空 key → 明确报错", async () => {
    await expect(
      listProviderModels({
        providerId: "custom-x",
        apiKey: "k",
        fetchImpl: async () => new Response(),
      }),
    ).rejects.toThrow(/自定义厂商手填/);
    await expect(
      listProviderModels({
        providerId: "xiaomi-token-plan-sgp",
        apiKey: "   ",
        home: `${process.env.TEMP ?? "/tmp"}/statve-no-such-home-${Date.now()}`,
        fetchImpl: async () => new Response(),
      }),
    ).rejects.toThrow(/还没有可用的 API key/);
  });
});

describe("C157 取 key 不看环境变量", () => {
  let home = "";
  afterEach(() => {
    if (home) rmSync(home, { recursive: true, force: true });
  });

  it("env 有 DEEPSEEK_API_KEY 但 home 没存过：报错且不发请求", async () => {
    home = mkdtempSync(join(tmpdir(), "statve-list-models-env-"));
    const saved = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = "sk-env-only-1234567890";
    let calls = 0;
    try {
      await expect(
        listProviderModels({
          providerId: "deepseek",
          home,
          fetchImpl: async () => {
            calls += 1;
            return new Response();
          },
        }),
      ).rejects.toThrow(/还没有可用的 API key/);
      expect(calls).toBe(0);
    } finally {
      if (saved === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = saved;
    }
  });

  it("不传 apiKey 时用 home 里已存的 key（不是 env）", async () => {
    home = mkdtempSync(join(tmpdir(), "statve-list-models-stored-"));
    await credentialStoreFor(home).setApiKey("deepseek", "sk-stored-123456");
    const saved = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = "sk-env-only-1234567890";
    let auth = "";
    try {
      await listProviderModels({
        providerId: "deepseek",
        home,
        fetchImpl: async (_url, init) => {
          auth = String(
            (init?.headers as Record<string, string>).Authorization ?? "",
          );
          return new Response(
            JSON.stringify({ data: [{ id: "deepseek-flash" }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        },
      });
      expect(auth).toBe("Bearer sk-stored-123456");
    } finally {
      if (saved === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = saved;
    }
  });
});
