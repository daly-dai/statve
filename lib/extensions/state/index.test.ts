import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  extensionsStatePath,
  readExtensionsState,
  writeExtensionsState,
} from ".";

const homes: string[] = [];

async function tempHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "statve-ext-state-"));
  homes.push(home);
  return home;
}

afterEach(async () => {
  await Promise.all(
    homes.splice(0).map((home) => rm(home, { recursive: true, force: true })),
  );
});

describe("扩展状态文件 —— disabled 名单", () => {
  it("文件不存在 = 空名单（不自动创建文件）", async () => {
    const home = await tempHome();
    expect(readExtensionsState(home)).toEqual({ disabled: [] });
    await expect(readFile(extensionsStatePath(home), "utf8")).rejects.toThrow();
  });

  it("写进去的是去重、排过序的 disabled 名单，读回来一样", async () => {
    const home = await tempHome();
    writeExtensionsState(["hello.ts", "audit-log.ts", "hello.ts"], home);
    expect(readExtensionsState(home)).toEqual({
      disabled: ["audit-log.ts", "hello.ts"],
    });
    expect(await readFile(extensionsStatePath(home), "utf8")).toBe(
      '{\n  "disabled": [\n    "audit-log.ts",\n    "hello.ts"\n  ]\n}\n',
    );
  });

  it("坏 JSON / 形状不对都抛错，并且原文不动", async () => {
    const home = await tempHome();
    const file = extensionsStatePath(home);
    await writeFile(file, "{ not json", "utf8");
    expect(() => readExtensionsState(home)).toThrow(/不是合法 JSON/);
    expect(await readFile(file, "utf8")).toBe("{ not json");

    await writeFile(file, '{"disabled": "hello.ts"}', "utf8");
    expect(() => readExtensionsState(home)).toThrow(/形状不对/);
    expect(await readFile(file, "utf8")).toBe('{"disabled": "hello.ts"}');
  });
});
