import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileCredentialStore, credentialStoreFor, maskApiKey } from ".";
import { authFilePath } from "../config";

let home = "";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "statve-model-auth-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("maskApiKey", () => {
  it("足够长的 key 只露末 4 位", () => {
    expect(maskApiKey("sk-1234567890abcd")).toBe("••••••••abcd");
    expect(maskApiKey("  sk-1234567890abcd  ")).toBe("••••••••abcd");
  });

  it("短 key 全部遮住，空串也不崩", () => {
    expect(maskApiKey("short")).toBe("••••••••");
    expect(maskApiKey("")).toBe("••••••••");
    expect(maskApiKey("12345678")).toBe("••••••••5678");
  });
});

describe("FileCredentialStore.storedApiKey", () => {
  it("只读文件里存过的 api key", async () => {
    const store = new FileCredentialStore(authFilePath(home));
    await store.setApiKey("deepseek", "sk-1234567890abcd");
    expect(await store.storedApiKey("deepseek")).toBe("sk-1234567890abcd");
    expect(await store.hasStoredKey("deepseek")).toBe(true);
    expect(await store.storedApiKey("other")).toBeUndefined();
  });

  it("不读环境变量：文件里没有就返回 undefined", async () => {
    const saved = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = "env-only-key-123456";
    try {
      const store = credentialStoreFor(home);
      expect(await store.storedApiKey("deepseek")).toBeUndefined();
      expect(await store.hasStoredKey("deepseek")).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = saved;
    }
  });

  it("oauth 条目不当作 api key", async () => {
    writeFileSync(
      authFilePath(home),
      JSON.stringify({ deepseek: { type: "oauth", access: "token" } }),
    );
    const store = credentialStoreFor(home);
    expect(await store.storedApiKey("deepseek")).toBeUndefined();
    expect(await store.hasStoredKey("deepseek")).toBe(false);
  });
});
