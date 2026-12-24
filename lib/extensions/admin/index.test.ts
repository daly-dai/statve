import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkExtension,
  ExtensionAdminError,
  listExtensionsConfig,
  removeExtension,
  setExtensionEnabled,
} from ".";
import { readExtensionsState, writeExtensionsState } from "../state";

const dirs: string[] = [];
const OTHER_RUNS_KEY = "__statveExtAdminOtherRuns";

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function setup(files: Record<string, string> = {}): Promise<{
  root: string;
  home: string;
}> {
  const root = await tempDir("statve-ext-admin-root-");
  const home = await tempDir("statve-ext-admin-home-");
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(root, name), content, "utf8");
  }
  return { root, home };
}

const GOOD = `export default function (api) {
  api.registerTool({
    name: "good_tool",
    description: "测试用扩展工具",
    parameters: { type: "object" },
    execute: () => "ok",
  });
}`;

const OTHER = `export default function (api) {
  globalThis.${OTHER_RUNS_KEY} = (globalThis.${OTHER_RUNS_KEY} || 0) + 1;
  api.registerTool({
    name: "other_tool",
    description: "另一个扩展工具",
    parameters: { type: "object" },
    execute: () => "other",
  });
}`;

afterEach(async () => {
  delete (globalThis as Record<string, unknown>)[OTHER_RUNS_KEY];
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("扩展管理 —— 列表、开关、卸载", () => {
  it("按文件列出 id / file / enabled；从未写过状态时不会创建文件", async () => {
    const { root, home } = await setup({
      "hello.ts": GOOD,
      "hello-command.mjs": "export default function () {}",
    });

    const data = await listExtensionsConfig({ root, home });
    expect(data).toEqual({
      root,
      items: [
        { id: "hello-command", file: "hello-command.mjs", enabled: true },
        { id: "hello", file: "hello.ts", enabled: true },
      ],
    });
    await expect(
      readFile(join(home, "extensions.json"), "utf8"),
    ).rejects.toThrow();
  });

  it("GET 时自动清掉 disabled 里已不存在的文件名，保留有效项", async () => {
    const { root, home } = await setup({
      "hello.ts": GOOD,
      "audit-log.ts": "export default function () {}",
    });
    writeExtensionsState(["ghost.ts", "audit-log.ts"], home);

    const data = await listExtensionsConfig({ root, home });
    expect(
      data.items.find((item) => item.file === "audit-log.ts")?.enabled,
    ).toBe(false);
    expect(data.items.find((item) => item.file === "hello.ts")?.enabled).toBe(
      true,
    );
    expect(readExtensionsState(home)).toEqual({ disabled: ["audit-log.ts"] });
  });

  it("停用 / 启用只改 disabled 名单，不动源文件；重复设置 changed=false", async () => {
    const { root, home } = await setup({ "hello.ts": GOOD });
    const original = await readFile(join(root, "hello.ts"), "utf8");

    await expect(
      setExtensionEnabled({ root, home, file: "hello.ts", enabled: false }),
    ).resolves.toEqual({ changed: true });
    expect(readExtensionsState(home)).toEqual({ disabled: ["hello.ts"] });
    expect(await readFile(join(root, "hello.ts"), "utf8")).toBe(original);

    await expect(
      setExtensionEnabled({ root, home, file: "hello.ts", enabled: false }),
    ).resolves.toEqual({ changed: false });

    await expect(
      setExtensionEnabled({ root, home, file: "hello.ts", enabled: true }),
    ).resolves.toEqual({ changed: true });
    expect(readExtensionsState(home)).toEqual({ disabled: [] });
    expect(await readFile(join(root, "hello.ts"), "utf8")).toBe(original);
  });

  it("卸载只删入口文件，辅助文件保留；同时把名字从 disabled 清掉", async () => {
    const { root, home } = await setup({
      "hello.ts": GOOD,
      "_hello-helper.ts": "export const helper = 1;",
    });
    writeExtensionsState(["hello.ts"], home);

    await expect(
      removeExtension({ root, home, file: "hello.ts" }),
    ).resolves.toEqual({ removed: true });
    await expect(readFile(join(root, "hello.ts"), "utf8")).rejects.toThrow();
    expect(await readFile(join(root, "_hello-helper.ts"), "utf8")).toBe(
      "export const helper = 1;",
    );
    expect(readExtensionsState(home)).toEqual({ disabled: [] });
  });

  it("名字必须来自当前扫描结果：传不存在的名字 / 路径都是 404", async () => {
    const { root, home } = await setup({ "hello.ts": GOOD });
    const error = await setExtensionEnabled({
      root,
      home,
      file: "ghost.ts",
      enabled: false,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ExtensionAdminError);

    for (const file of ["ghost.ts", "../hello.ts", "sub/hello.ts"]) {
      await expect(
        setExtensionEnabled({ root, home, file, enabled: false }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(removeExtension({ root, home, file })).rejects.toMatchObject(
        {
          status: 404,
        },
      );
      await expect(checkExtension({ root, home, file })).rejects.toMatchObject({
        status: 404,
      });
    }
  });
});

describe("扩展管理 —— 手动检查只加载选中的那一个", () => {
  it("只跑选中文件，不跑另一个扩展；返回工具 / 命令 / 钩子数", async () => {
    const { root, home } = await setup({
      "good.ts": GOOD,
      "other.ts": OTHER,
    });

    const result = await checkExtension({ root, home, file: "good.ts" });
    expect(result).toMatchObject({
      file: "good.ts",
      status: "active",
      tools: ["good_tool"],
      commands: [],
      toolCallHandlers: 0,
    });
    expect(result.error).toBeUndefined();
    expect(
      (globalThis as Record<string, unknown>)[OTHER_RUNS_KEY],
    ).toBeUndefined();
  });

  it("工厂抛错变成 failed + error，不把整个检查打崩", async () => {
    const { root, home } = await setup({
      "bad.ts": 'export default function () { throw new Error("boom"); }',
    });

    const result = await checkExtension({ root, home, file: "bad.ts" });
    expect(result.status).toBe("failed");
    expect(result.error).toContain("boom");
  });

  it("已停用的扩展也能检查，且检查不改 enabled / 不写状态", async () => {
    const { root, home } = await setup({ "good.ts": GOOD });
    await setExtensionEnabled({ root, home, file: "good.ts", enabled: false });

    const result = await checkExtension({ root, home, file: "good.ts" });
    expect(result.status).toBe("active");
    expect(readExtensionsState(home)).toEqual({ disabled: ["good.ts"] });
  });
});
