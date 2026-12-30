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

export type ModelUsageSession = { id: string; title?: string };

export type ModelUsageResult = {
  running: ModelUsageSession[];
  idle: ModelUsageSession[];
  defaultModelChange: { from: ModelRef; to: ModelRef | null } | null;
};

/** 服务端拒绝删除时带来的结构化信息（409：运行中 / 历史会话 / 最后一个模型） */
export class ModelsRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly sessions?: ModelUsageSession[];

  constructor(input: {
    message: string;
    status: number;
    code?: string;
    sessions?: ModelUsageSession[];
  }) {
    super(input.message);
    this.name = "ModelsRequestError";
    this.status = input.status;
    this.code = input.code;
    this.sessions = input.sessions;
  }
}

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
    throw requestErrorOf(response.status, body);
  }
  return body as T;
}

function requestErrorOf(status: number, body: unknown): ModelsRequestError {
  const record =
    body && typeof body === "object"
      ? (body as { error?: unknown; code?: unknown; sessions?: unknown })
      : undefined;
  return new ModelsRequestError({
    message:
      typeof record?.error === "string"
        ? record.error
        : `请求失败（HTTP ${status}）`,
    status,
    ...(typeof record?.code === "string" ? { code: record.code } : {}),
    ...(Array.isArray(record?.sessions)
      ? { sessions: record.sessions as ModelUsageSession[] }
      : {}),
  });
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

export function saveBuiltinEdit(input: {
  provider: string;
  apiKey?: string;
  /** 一次只允许删一个模型（C158） */
  removeModelId?: string;
  confirmed?: boolean;
}): Promise<{ ok: true }> {
  return json("/api/config/models/builtin", {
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
  confirmed?: boolean;
}): Promise<{ ok: true; id: string }> {
  return json("/api/config/models/custom", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteModelProvider(input: {
  provider: string;
  confirmed?: boolean;
}): Promise<{ ok: true }> {
  return json("/api/config/models/provider", {
    method: "DELETE",
    body: JSON.stringify(input),
  });
}

export function deleteModel(input: {
  provider: string;
  modelId: string;
  confirmed?: boolean;
}): Promise<{ ok: true }> {
  return json("/api/config/models/model", {
    method: "DELETE",
    body: JSON.stringify(input),
  });
}

/** 删除前预检：谁在用、默认模型会怎么迁移。只读。 */
export function getModelUsage(input: {
  provider: string;
  models?: readonly string[];
}): Promise<ModelUsageResult> {
  const params = new URLSearchParams({ provider: input.provider });
  for (const model of input.models ?? []) params.append("model", model);
  return json<ModelUsageResult>(
    `/api/config/models/usage?${params.toString()}`,
  );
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
