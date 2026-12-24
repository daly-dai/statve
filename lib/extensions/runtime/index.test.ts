import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  disposeAllExtensionHosts,
  disposeExtensionHost,
  getOrCreateExtensionHost,
  resetExtensionHostsForTests,
} from ".";

const roots: string[] = [];
const RUNS_KEY = "__statveRuntimeFactoryRuns";

async function rootWithCounter(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "statve-ext-runtime-"));
  roots.push(root);
  await writeFile(
    join(root, "counter.ts"),
    `let count = 0;
export default function (api) {
  globalThis.${RUNS_KEY} = (globalThis.${RUNS_KEY} || 0) + 1;
  api.registerTool({
    name: "counter",
    description: "计数器",
    parameters: { type: "object" },
    execute: () => String(++count),
  });
}`,
    "utf8",
  );
  return root;
}

function factoryRuns(): number {
  return ((globalThis as Record<string, unknown>)[RUNS_KEY] as number) || 0;
}

afterEach(async () => {
  resetExtensionHostsForTests();
  delete (globalThis as Record<string, unknown>)[RUNS_KEY];
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("扩展运行时 —— 单飞、按会话隔离、清理", () => {
  it("同一会话并发首次进入共用同一个宿主，工厂只跑一次；状态跨多次请求延续", async () => {
    const root = await rootWithCounter();
    const [first, second] = await Promise.all([
      getOrCreateExtensionHost({
        sessionId: "runtime-same",
        cwd: "E:/w",
        root,
      }),
      getOrCreateExtensionHost({
        sessionId: "runtime-same",
        cwd: "E:/w",
        root,
      }),
    ]);
    expect(first).toBe(second);
    expect(factoryRuns()).toBe(1);
    const entry = first.extensionTools()[0];
    expect(entry).toBeDefined();
    const context = { sessionId: "runtime-same", cwd: "E:/w" };
    expect(await entry?.tool.execute({}, context)).toBe("1");
    expect(await entry?.tool.execute({}, context)).toBe("2");

    const again = await getOrCreateExtensionHost({
      sessionId: "runtime-same",
      cwd: "E:/w",
      root,
    });
    expect(again).toBe(first);
    expect(factoryRuns()).toBe(1);
    expect(await again.extensionTools()[0]?.tool.execute({}, context)).toBe(
      "3",
    );
  });

  it("两个会话各一份宿主，变量互不相干", async () => {
    const root = await rootWithCounter();
    const one = await getOrCreateExtensionHost({
      sessionId: "runtime-one",
      cwd: "E:/w",
      root,
    });
    const two = await getOrCreateExtensionHost({
      sessionId: "runtime-two",
      cwd: "E:/w",
      root,
    });
    expect(one).not.toBe(two);
    expect(factoryRuns()).toBe(2);
    const entryOne = one.extensionTools()[0];
    const entryTwo = two.extensionTools()[0];
    const oneContext = { sessionId: "runtime-one", cwd: "E:/w" };
    const twoContext = { sessionId: "runtime-two", cwd: "E:/w" };
    expect(await entryOne?.tool.execute({}, oneContext)).toBe("1");
    expect(await entryOne?.tool.execute({}, oneContext)).toBe("2");
    expect(await entryTwo?.tool.execute({}, twoContext)).toBe("1");
  });

  it("释放单个会话 / 全部会话后下一次重建；工厂重跑、状态归零", async () => {
    const root = await rootWithCounter();
    const one = await getOrCreateExtensionHost({
      sessionId: "runtime-release",
      cwd: "E:/w",
      root,
    });
    const entry = one.extensionTools()[0];
    const context = { sessionId: "runtime-release", cwd: "E:/w" };
    expect(await entry?.tool.execute({}, context)).toBe("1");
    expect(disposeExtensionHost("runtime-release")).toBe(true);
    expect(disposeExtensionHost("runtime-release")).toBe(false);

    const rebuilt = await getOrCreateExtensionHost({
      sessionId: "runtime-release",
      cwd: "E:/w",
      root,
    });
    expect(rebuilt).not.toBe(one);
    expect(factoryRuns()).toBe(2);
    expect(await rebuilt.extensionTools()[0]?.tool.execute({}, context)).toBe(
      "1",
    );

    await getOrCreateExtensionHost({ sessionId: "other-a", cwd: "E:/w", root });
    await getOrCreateExtensionHost({ sessionId: "other-b", cwd: "E:/w", root });
    expect(disposeAllExtensionHosts()).toBe(3);
    expect(disposeAllExtensionHosts()).toBe(0);

    await getOrCreateExtensionHost({
      sessionId: "runtime-release",
      cwd: "E:/w",
      root,
    });
    expect(factoryRuns()).toBe(5);
  });

  it("数据根 extensions.json 的 disabled 名单会让对应扩展不加载", async () => {
    const root = await rootWithCounter();
    const home = await mkdtemp(join(tmpdir(), "statve-ext-runtime-home-"));
    roots.push(home);
    await writeFile(
      join(home, "extensions.json"),
      '{ "disabled": ["counter.ts"] }',
      "utf8",
    );

    const host = await getOrCreateExtensionHost({
      sessionId: "runtime-disabled",
      cwd: "E:/w",
      root,
      home,
    });
    expect(host.extensionTools()).toEqual([]);
    expect(factoryRuns()).toBe(0);
  });

  it("状态文件坏了不当成空名单：不加载扩展，只留诊断", async () => {
    const root = await rootWithCounter();
    const home = await mkdtemp(join(tmpdir(), "statve-ext-runtime-home-"));
    roots.push(home);
    await writeFile(join(home, "extensions.json"), "{ broken", "utf8");

    const host = await getOrCreateExtensionHost({
      sessionId: "runtime-bad-state",
      cwd: "E:/w",
      root,
      home,
    });
    expect(host.extensionTools()).toEqual([]);
    expect(host.snapshot().diagnostics[0]?.message).toContain("不是合法 JSON");
  });
});
