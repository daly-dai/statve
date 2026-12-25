// ============================================================
// write.test.ts —— write_file（fs 工具层）
// ============================================================

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile, stat } from "node:fs/promises";
import type * as fsPromises from "node:fs/promises";
import { join } from "node:path";
import { createWriteTool } from "../write";
import {
  createFixtureWorkspace,
  destroyFixtureWorkspace,
} from "../test-fixtures";

// 「stat 报非 ENOENT 时照常抛」（§八 第 14 条的后半）要一个**不是** ENOENT 的失败，
// 真 fs 上凑不出稳定的一种（Windows 下 `a.txt/child.txt` 也只是 ENOENT），
// 所以只对 `denied.txt` 这一个路径让 stat 抛 EACCES，其余调用照旧走真 fs。
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>();
  const statMock = (
    path: Parameters<typeof actual.stat>[0],
    options?: Parameters<typeof actual.stat>[1],
  ) => {
    if (String(path).endsWith("denied.txt")) {
      const denied = new Error("EACCES: permission denied") as Error & {
        code?: string;
      };
      denied.code = "EACCES";
      return Promise.reject(denied);
    }
    return options === undefined
      ? actual.stat(path)
      : actual.stat(path, options);
  };
  return { ...actual, stat: statMock };
});

let root: string;
let tool: ReturnType<typeof createWriteTool>;

beforeAll(async () => {
  root = await createFixtureWorkspace();
  tool = createWriteTool(root);
});

afterAll(async () => {
  await destroyFixtureWorkspace(root);
});

describe("write_file", () => {
  it("写新文件（自动建父目录）", async () => {
    const result = await tool.execute({
      path: "new-dir/fresh.txt",
      content: "fresh",
    });
    expect(result.details).toMatchObject({
      path: join("new-dir", "fresh.txt"),
    });
    expect(await readFile(join(root, "new-dir", "fresh.txt"), "utf8")).toBe(
      "fresh",
    );
  });

  it("覆盖已存在文件", async () => {
    await tool.execute({ path: "a.txt", content: "overwritten" });
    expect(await readFile(join(root, "a.txt"), "utf8")).toBe("overwritten");
  });

  it("目标是已存在目录时报错", async () => {
    await expect(tool.execute({ path: "sub", content: "x" })).rejects.toThrow(
      /是一个目录/,
    );
  });

  it("越界路径抛错", async () => {
    await expect(
      tool.execute({ path: "../escape.txt", content: "x" }),
    ).rejects.toThrow(/路径越界/);
  });

  it("写成功后文件确实存在", async () => {
    await tool.execute({ path: "exists.txt", content: "ok" });
    const info = await stat(join(root, "exists.txt"));
    expect(info.isFile()).toBe(true);
  });
});

// B4b v1（§7.2）：`created` 是转录里「画整块绿」的唯一凭据 ——
// 猜错一次就会把「覆盖」画成「新建」，所以这里把三种走向都钉住。
describe("write_file：details.created", () => {
  it("文件本来不存在 ⇒ created 是 true", async () => {
    const result = await tool.execute({
      path: "b4b/fresh.txt",
      content: "fresh",
    });
    expect(result.details).toMatchObject({
      path: join("b4b", "fresh.txt"),
      created: true,
    });
  });

  it("覆盖已存在文件 ⇒ created 是 false", async () => {
    const result = await tool.execute({
      path: "notes/b.md",
      content: "overwritten",
    });
    expect(result.details).toMatchObject({ created: false });
  });

  it("同一个路径写两次：先 true 后 false（判断发生在写盘之前）", async () => {
    const first = await tool.execute({ path: "twice.txt", content: "1" });
    const second = await tool.execute({ path: "twice.txt", content: "2" });
    expect(first.details).toMatchObject({ created: true });
    expect(second.details).toMatchObject({ created: false });
  });

  it("stat 报非 ENOENT ⇒ 照常抛，不算成新建（也不落盘）", async () => {
    await expect(
      tool.execute({ path: "denied.txt", content: "x" }),
    ).rejects.toMatchObject({ code: "EACCES" });
    // 文件没被写出来（readFile 没被 mock，报的就是真缺文件）
    await expect(readFile(join(root, "denied.txt"), "utf8")).rejects.toThrow();
  });
});
