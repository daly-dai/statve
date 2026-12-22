// ============================================================
// app/services/models —— 多模型配置 / 选择器的浏览器端调用（C25）
// ============================================================
import type {
  ListedModel,
  ModelRef,
  ModelSnapshot,
  ModelsConfigDto,
  ModelsPickerDto,
  ReasoningLevel,
  ReasoningState,
} from "./types";

async function json<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    cache: "no-store",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message =
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : `请求失败（HTTP ${response.status}）`;
    throw new Error(message);
  }
  return body as T;
}

export function getModelsConfig(): Promise<ModelsConfigDto> {
  return json<ModelsConfigDto>("/api/config/models");
}

export async function verifyProvider(input: {
  provider: string;
  apiKey?: string;
}): Promise<ListedModel[]> {
  const data = await json<{ models: ListedModel[] }>(
    "/api/config/models/verify",
    { method: "POST", body: JSON.stringify(input) },
  );
  return data.models;
}

export function saveBuiltin(input: {
  provider: string;
  apiKey?: string;
  modelIds: string[];
}): Promise<{ ok: true }> {
  return json("/api/config/models/builtin", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateBuiltinKey(input: {
  provider: string;
  apiKey: string;
}): Promise<{ ok: true }> {
  return json("/api/config/models/builtin/key", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function saveCustomProvider(input: {
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  models: ModelSnapshot[];
}): Promise<{ ok: true; id: string }> {
  return json("/api/config/models/custom", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteModelProvider(input: {
  provider: string;
}): Promise<{ ok: true }> {
  return json("/api/config/models/provider", {
    method: "DELETE",
    body: JSON.stringify(input),
  });
}

export function setDefaultModel(input: {
  ref: ModelRef | null;
}): Promise<{ ok: true }> {
  return json("/api/config/models/default", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function getModelsPicker(sessionId: string): Promise<ModelsPickerDto> {
  return json<ModelsPickerDto>(
    `/api/models?sessionId=${encodeURIComponent(sessionId)}`,
  );
}

export function setSessionModel(input: {
  sessionId: string;
  provider: string;
  model: string;
}): Promise<{
  ok: true;
  current: ModelsPickerDto["current"];
  reasoning: ReasoningState;
}> {
  return json("/api/chat/model", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function setSessionReasoning(input: {
  sessionId: string;
  level: ReasoningLevel;
}): Promise<{ ok: true; reasoning: ReasoningState }> {
  return json("/api/chat/reasoning", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
