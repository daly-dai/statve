import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadExtensions } from ".";

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "statve-ext-loader-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("loadExtensions —— 扫目录与失败隔离", () => {
  it("目录不存在 = 没装扩展，不是错误", async () => {
    const result = await loadExtensions(join(tmpdir(), "statve-no-such-dir"));
    expect(result).toMatchObject({ candidates: [], diagnostics: [] });
  });

  it("只扫第一层、忽略 _ 与不支持后缀，并按文件名升序", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "b.ts"), "export default function () {}");
    await writeFile(join(root, "a.mjs"), "export default function () {}");
    await writeFile(join(root, "_helper.ts"), "export const hidden = 1;");
    await writeFile(join(root, "notes.md"), "not an extension");
    await mkdir(join(root, "nested"));
    await writeFile(
      join(root, "nested", "c.ts"),
      "export default function () {}",
    );

    const result = await loadExtensions(root);
    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      "a",
      "b",
    ]);
    expect(result.diagnostics).toEqual([]);
    expect(result.candidates.every((candidate) => candidate.factory)).toBe(
      true,
    );
  });

  it("默认导出不是函数 / 编译失败都变成该文件的诊断，其它照常", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "bad-export.ts"), "export default 42;");
    await writeFile(join(root, "bad-syntax.ts"), "export default function (");
    await writeFile(join(root, "good.ts"), "export default function () {}");

    const result = await loadExtensions(root);
    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      "bad-export",
      "bad-syntax",
      "good",
    ]);
    expect(result.candidates[0]?.error).toContain("默认导出");
    expect(result.candidates[1]?.error).toContain("加载失败");
    expect(result.candidates[2]?.factory).toBeTypeOf("function");
    expect(
      result.diagnostics.map((diagnostic) => diagnostic.extension),
    ).toEqual(["bad-export", "bad-syntax"]);
  });

  it("每次 load 都从磁盘重新求值（改文件 / 顶层状态不跨加载共享）", async () => {
    const root = await tempRoot();
    const file = join(root, "counter.ts");
    await writeFile(
      file,
      "let count = 0; export default function () { count += 1; return count; }",
    );
    const first = await loadExtensions(root);
    const firstFactory = first.candidates[0]
      ?.factory as unknown as () => number;
    expect(firstFactory()).toBe(1);

    await writeFile(
      file,
      "let count = 0; export default function () { count += 1; return count + 9; }",
    );
    const second = await loadExtensions(root);
    const secondFactory = second.candidates[0]
      ?.factory as unknown as () => number;
    expect(secondFactory()).toBe(10);
  });

  it("扩展可以相对 import _ 开头的辅助文件", async () => {
    const root = await tempRoot();
    await writeFile(
      join(root, "_helper.ts"),
      "export const answer: number = 42;",
    );
    await writeFile(
      join(root, "uses-helper.ts"),
      'import { answer } from "./_helper"; export default function () { return answer; }',
    );
    const result = await loadExtensions(root);
    const factory = result.candidates[0]?.factory as unknown as () => number;
    expect(factory()).toBe(42);
  });

  it("disabled 名单里的文件名不加载，其余照常", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "disabled.ts"), "export default function () {}");
    await writeFile(join(root, "kept.ts"), "export default function () {}");

    const result = await loadExtensions(root, { disabled: ["disabled.ts"] });
    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      "kept",
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("only 只加载指定的一个文件（手动检查的路径）", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "first.ts"), "export default function () {}");
    await writeFile(join(root, "second.ts"), "export default function () {}");

    const result = await loadExtensions(root, { only: ["second.ts"] });
    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      "second",
    ]);
  });
});
