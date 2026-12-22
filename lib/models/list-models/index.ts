// ============================================================
// lib/models/list-models —— 「验证并获取模型」（C25）
// ============================================================
// 只在用户点按钮时调用：GET 各厂商的列模型接口，解析成界面要的形状。
// 不缓存、不落盘；key 只进请求头，不进错误消息。
// 各接口文档已核对但尚无全量真机 key，响应形状以防卫式解析为准。
// ============================================================

import { config } from "@/lib/config";
import { BUILTIN_BY_ID, snapshotsOfBuiltin } from "../catalog";
import { credentialStoreFor } from "../auth";
import { createBuiltinModels } from "../catalog";
import type { ListedModel } from "../types";

const LIST_TIMEOUT_MS = 15_000;

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export async function listProviderModels(params: {
  providerId: string;
  /** 本次手输的 key（未保存也能验证）；空/缺省用存储或环境变量 */
  apiKey?: string;
  home?: string;
  fetchImpl?: FetchLike;
}): Promise<ListedModel[]> {
  const { providerId, home = config.paths.home, fetchImpl = fetch } = params;
  if (!BUILTIN_BY_ID.has(providerId)) {
    throw new Error("这个入口不支持自动获取模型，请用自定义厂商手填。");
  }
  const key = await resolveKey({ providerId, apiKey: params.apiKey, home });
  if (!key) {
    throw new Error(
      "还没有可用的 API key：先填 key（或配置对应环境变量）再验证。",
    );
  }
  assertProviderKeyShape(providerId, key);
  const request = listRequest(providerId, key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: "GET",
      headers: request.headers,
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        `访问厂商列模型接口超时（${LIST_TIMEOUT_MS / 1000} 秒）。`,
      );
    }
    throw new Error(`访问厂商列模型接口失败：${messageWithoutKey(error, key)}`);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new Error(
      `厂商拒绝列模型请求（HTTP ${response.status}）。请核对 API key 与入口地区。`,
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("厂商列模型接口返回的不是合法 JSON。");
  }
  return parseListedModels(providerId, body);
}

/**
 * 百炼通用与 Coding Plan 是两套互不相通的 key / 地址。
 * 官方写明 Coding Plan key 以 sk-sp- 开头；先挡掉最常见的选错入口，
 * 不让 Coding Plan key 被送到通用地址吃 401，也不让通用 key 误走套餐。
 */
export function assertProviderKeyShape(providerId: string, key: string): void {
  if (providerId === "bailian" && key.startsWith("sk-sp-")) {
    throw new Error(
      "这个 key 是套餐 key（sk-sp- 开头），不能用于百炼通用按量计费入口。" +
        "请按购买的具体套餐改选「通义千问 Token Plan」或「阿里云百炼 → Coding Plan」。",
    );
  }
  if (providerId === "bailian-coding" && !key.startsWith("sk-sp-")) {
    throw new Error(
      "Coding Plan 需要套餐 API Key（sk-sp- 开头）；百炼通用 key（sk-）不能用于这个入口。" +
        "请改用「阿里云百炼 → 通用（按量计费）」。",
    );
  }
}

/** 解析各厂商都是 OpenAI 风格的 `{ data: [...] }`；其余形状明确报错。 */
export function parseListedModels(
  providerId: string,
  body: unknown,
): ListedModel[] {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    throw new Error("厂商列模型接口的响应形状不认识（缺少 data 数组）。");
  }
  const catalog = new Map(
    snapshotsOfBuiltin(providerId).map((model) => [model.id, model]),
  );
  const seen = new Set<string>();
  const result: ListedModel[] = [];
  for (const item of body.data) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      item.id.trim() === ""
    ) {
      continue;
    }
    const id = item.id.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    const known = catalog.get(id);
    const name =
      firstString(item.name, item.display_name, item.displayName) ??
      known?.name ??
      id;
    if (known) {
      // 保存时用的是 pi-ai 目录里的快照；这里也展示同一份名字/规格，避免「验证看到的名字」和「保存后」不一致
      result.push({ ...known, buildable: true });
      continue;
    }
    const contextWindow = firstPositive(
      item.context_window,
      item.context_length,
      item.contextWindow,
    );
    const maxTokens = firstPositive(
      item.max_output_tokens,
      item.max_tokens,
      item.maxTokens,
    );
    result.push({
      id,
      name,
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxTokens ? { maxTokens } : {}),
      buildable: false,
      reason: "pi-ai 目录还没有这个模型，缺少可核实的规格，暂不能添加。",
    });
  }
  return result;
}

/** 为一次列模型请求解析 key：显式 > 存储 > 环境变量（走 pi-ai 的 getAuth）。 */
async function resolveKey(params: {
  providerId: string;
  apiKey?: string;
  home: string;
}): Promise<string | undefined> {
  const explicit = params.apiKey?.trim();
  if (explicit) return explicit;
  const credentials = credentialStoreFor(params.home);
  const stored = await credentials.read(params.providerId);
  if (stored?.type === "api_key" && stored.key) return stored.key;
  const models = createBuiltinModels(credentials);
  const auth = await models.getAuth(params.providerId);
  return auth?.auth.apiKey;
}

export function listRequest(
  providerId: string,
  key: string,
): { url: string; headers: Record<string, string> } {
  const def = BUILTIN_BY_ID.get(providerId);
  if (!def) throw new Error(`未知内置厂商：${providerId}`);
  const provider = def.factory();
  const baseUrl = (provider.baseUrl ?? "").replace(/\/+$/, "");
  let url: string;
  if (providerId === "minimax-cn") {
    url = "https://api.minimaxi.com/v1/models";
  } else if (providerId === "minimax") {
    url = "https://api.minimax.io/v1/models";
  } else if (!baseUrl) {
    throw new Error(`内置入口 ${providerId} 没有可用 Base URL。`);
  } else {
    url = `${baseUrl}/models`;
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
  };
  if (providerId.startsWith("xiaomi")) headers["api-key"] = key;
  return { url, headers };
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function firstPositive(...values: unknown[]): number | undefined {
  for (const value of values) {
    let n = NaN;
    if (typeof value === "number") n = value;
    else if (typeof value === "string" && value.trim()) n = Number(value);
    if (Number.isFinite(n) && n > 0) return Math.trunc(n);
  }
  return undefined;
}

function messageWithoutKey(error: unknown, key: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  return key ? raw.split(key).join("***") : raw;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
