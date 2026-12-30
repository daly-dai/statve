// ============================================================
// lib/models/auth —— model-auth.json 的凭据存储（C25）
// ============================================================
// 实现 pi-ai 的 CredentialStore：一份文件、一个 provider 一条凭证。
// 秘密只在服务端；读 API 只返回 hasKey / 掩码，绝不读回完整 key 给前端。
// ============================================================

import { existsSync, readFileSync } from "node:fs";
import type {
  ApiKeyCredential,
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";
import { config } from "@/lib/config";
import { authFilePath, isRecord, writeJsonAtomic } from "../config";

type AuthFile = Record<string, Credential>;

/** 同一文件的 modify 串行（进程内）；写入仍用原子 rename。 */
const fileLocks = new Map<string, Promise<unknown>>();

export class FileCredentialStore implements CredentialStore {
  constructor(private readonly path: string = authFilePath()) {}

  /** 只读「本文件里存过的」key：不读环境变量，也不经过 pi-ai 的认证解析。 */
  async storedApiKey(providerId: string): Promise<string | undefined> {
    const credential = this.readAll()[providerId];
    if (credential?.type !== "api_key") return undefined;
    const key = credential.key;
    return typeof key === "string" && key.length > 0 ? key : undefined;
  }

  async read(
    providerId: string,
    _options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return this.readAll()[providerId];
  }

  async list(
    _options?: AuthOperationOptions,
  ): Promise<readonly CredentialInfo[]> {
    return Object.entries(this.readAll()).map(([providerId, credential]) => ({
      providerId,
      type: credential.type,
    }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    _options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return this.withLock(async () => {
      const all = this.readAll();
      const next = await fn(all[providerId]);
      if (next === undefined) return all[providerId];
      all[providerId] = next;
      this.writeAll(all);
      return next;
    });
  }

  async delete(
    providerId: string,
    _options?: AuthOperationOptions,
  ): Promise<void> {
    await this.withLock(async () => {
      const all = this.readAll();
      if (!(providerId in all)) return;
      delete all[providerId];
      this.writeAll(all);
    });
  }

  /** 给配置 API 用的只读事实：有没有存过 key（不暴露值）。 */
  async hasStoredKey(providerId: string): Promise<boolean> {
    return Boolean(await this.storedApiKey(providerId));
  }

  async setApiKey(
    providerId: string,
    key: string,
    options?: AuthOperationOptions,
  ): Promise<void> {
    const credential: ApiKeyCredential = { type: "api_key", key };
    await this.modify(providerId, async () => credential, options);
  }

  async deleteKey(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<void> {
    await this.delete(providerId, options);
  }

  private readAll(): AuthFile {
    if (!existsSync(this.path)) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.path, "utf8"));
    } catch {
      throw new Error(`模型密钥文件不是合法 JSON：${this.path}`);
    }
    if (!isRecord(parsed)) {
      throw new Error(`模型密钥文件顶层必须是对象：${this.path}`);
    }
    const result: AuthFile = {};
    for (const [providerId, value] of Object.entries(parsed)) {
      if (!isRecord(value) || typeof value.type !== "string") {
        throw new Error(`模型密钥文件条目形状不对：${providerId}`);
      }
      if (value.type === "api_key") {
        if (value.key !== undefined && typeof value.key !== "string") {
          throw new Error(`模型密钥文件条目 key 必须是字符串：${providerId}`);
        }
        result[providerId] = {
          type: "api_key",
          ...(value.key !== undefined ? { key: value.key } : {}),
          ...(value.env !== undefined
            ? { env: value.env as ApiKeyCredential["env"] }
            : {}),
        };
      } else if (value.type === "oauth") {
        // 本批不做 OAuth；文件里若有人手工放 OAuth，保留但不解释。
        result[providerId] = value as Credential;
      } else {
        throw new Error(`模型密钥文件里有不认识的 type：${providerId}`);
      }
    }
    return result;
  }

  private writeAll(all: AuthFile): void {
    writeJsonAtomic(this.path, all);
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = fileLocks.get(this.path) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    fileLocks.set(this.path, run);
    try {
      return await run;
    } finally {
      if (fileLocks.get(this.path) === run) fileLocks.delete(this.path);
    }
  }
}

export function credentialStoreFor(
  home = config.paths.home,
): FileCredentialStore {
  return new FileCredentialStore(authFilePath(home));
}

/**
 * 给界面回显用的掩码：只露末 4 位，长度不足 8 位就全遮。
 * 完整 key 永远留在服务端；这里的返回值会被放进 API 响应，所以多一位都不给。
 */
export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length < 8) return "••••••••";
  return `••••••••${trimmed.slice(-4)}`;
}
