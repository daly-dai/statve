// ============================================================
// 文件型输出件仓库测试：保存 / 分页读 / 草稿 / 失败边界
// ============================================================

import { afterEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolOutputStore } from ".";
import { isValidToolOutputId } from "..";

const fixedId = "out_00000000-0000-4000-8000-000000000001";
const dirs: string[] = [];

function makeSessionDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "statve-tool-output-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("输出件保存与元数据", () => {
  it("保存后能按 id 分页读回，元数据字段正确", async () => {
    const sessionDir = makeSessionDir();
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    const text = `HEAD${"x".repeat(200_000)}TAIL`;
    const handle = await store.save({
      text,
      sourceTool: "web_fetch",
      trust: "web",
      sourceTruncated: true,
      toolCallId: "call-1",
    });
    expect(handle).toEqual({
      id: fixedId,
      totalChars: text.length,
      sourceTruncated: true,
    });
    expect(isValidToolOutputId(handle.id)).toBe(true);

    const first = await store.read({ id: fixedId, offset: 1, limit: 1000 });
    expect(first.text).toBe(text.slice(0, 1000));
    expect(first.totalChars).toBe(text.length);
    expect(first.startOffset).toBe(1);
    expect(first.endOffset).toBe(1000);
    expect(first.nextOffset).toBe(1001);
    expect(first.sourceTool).toBe("web_fetch");
    expect(first.trust).toBe("web");
    expect(first.sourceTruncated).toBe(true);

    const last = await store.read({
      id: fixedId,
      offset: text.length - 3,
      limit: 1000,
    });
    expect(last.text).toBe("TAIL");
    expect(last.nextOffset).toBeUndefined();

    const meta = JSON.parse(
      readFileSync(join(sessionDir, "tool-output", `${fixedId}.json`), "utf8"),
    ) as Record<string, unknown>;
    expect(meta.id).toBe(fixedId);
    expect(meta.sourceTool).toBe("web_fetch");
    expect(meta.totalChars).toBe(text.length);
    expect(meta.sourceTruncated).toBe(true);
    expect(meta.trust).toBe("web");
    expect(meta.toolCallId).toBe("call-1");
    expect(typeof meta.createdAt).toBe("string");

    // 新实例（相当于下一次 run）仍能读同一会话里的旧 id
    const reopened = createToolOutputStore({ sessionDir });
    const again = await reopened.read({ id: fixedId, offset: 1, limit: 10 });
    expect(again.text).toBe(text.slice(0, 10));
  });

  it("能读超过 read_file 8MB 上限的输出件（流式分页）", async () => {
    const sessionDir = makeSessionDir();
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    const size = 8 * 1024 * 1024 + 4096;
    const text = "a".repeat(size - 3) + "END";
    await store.save({
      text,
      sourceTool: "bash",
      trust: "local",
      sourceTruncated: false,
    });
    const page = await store.read({
      id: fixedId,
      offset: size - 2,
      limit: 100,
    });
    expect(page.totalChars).toBe(size);
    expect(page.text).toBe("END");
    expect(page.nextOffset).toBeUndefined();
  });

  it("offset 超过总长 / id 不存在 / 非法 id：明确报错", async () => {
    const sessionDir = makeSessionDir();
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    await store.save({
      text: "abc",
      sourceTool: "list_files",
      trust: "local",
      sourceTruncated: false,
    });
    await expect(
      store.read({ id: fixedId, offset: 4, limit: 10 }),
    ).rejects.toThrow("超过完整内容长度");
    await expect(
      store.read({
        id: "out_00000000-0000-4000-8000-000000000002",
        offset: 1,
        limit: 10,
      }),
    ).rejects.toThrow("不存在或已被清理");
    for (const bad of ["../secret.txt", "out_../x", "C:\\x"]) {
      await expect(
        store.read({ id: bad, offset: 1, limit: 10 }),
      ).rejects.toThrow("id 不合法");
    }
  });

  it("分页边界落在代理对中间时返回完整 emoji", async () => {
    const sessionDir = makeSessionDir();
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    const text = "a😀b";
    await store.save({
      text,
      sourceTool: "bash",
      trust: "local",
      sourceTruncated: false,
    });
    // 1 起始：1='a'，2=高代理，3=低代理，4='b'
    const middle = await store.read({ id: fixedId, offset: 3, limit: 1 });
    expect(middle.text).toBe("😀");
    expect(middle.startOffset).toBe(2);
    expect(middle.endOffset).toBe(3);
    expect(middle.nextOffset).toBe(4);

    const next = await store.read({ id: fixedId, offset: 4, limit: 10 });
    expect(next.text).toBe("b");
    expect(next.nextOffset).toBeUndefined();
  });
});

describe("失败边界", () => {
  it("保存失败（输出目录不可建）时抛出保存错误", async () => {
    const sessionDir = makeSessionDir();
    writeFileSync(join(sessionDir, "tool-output"), "not a directory");
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    await expect(
      store.save({
        text: "x",
        sourceTool: "bash",
        trust: "local",
        sourceTruncated: false,
      }),
    ).rejects.toThrow("保存输出件失败");
  });

  it("元数据写失败时删掉正文，不留下看似可用的 id", async () => {
    const sessionDir = makeSessionDir();
    const outputDir = join(sessionDir, "tool-output");
    mkdirSync(outputDir, { recursive: true });
    mkdirSync(join(outputDir, `${fixedId}.json`));
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    await expect(
      store.save({
        text: "x",
        sourceTool: "bash",
        trust: "local",
        sourceTruncated: false,
      }),
    ).rejects.toThrow("元数据");
    expect(existsSync(join(outputDir, `${fixedId}.txt`))).toBe(false);
  });

  it("草稿：追加后 commit 可读；discard 不留文件", async () => {
    const sessionDir = makeSessionDir();
    const store = createToolOutputStore({ sessionDir, newId: () => fixedId });
    const draft = await store.openDraft!({
      sourceTool: "bash",
      trust: "local",
      sourceTruncated: false,
    });
    draft.append("hello ");
    draft.append("world");
    expect(draft.totalChars).toBe(11);
    const handle = await draft.commit();
    expect(handle.id).toBe(fixedId);
    expect(handle.totalChars).toBe(11);
    const page = await store.read({ id: fixedId, offset: 1, limit: 100 });
    expect(page.text).toBe("hello world");

    const second = createToolOutputStore({
      sessionDir,
      newId: () => "out_00000000-0000-4000-8000-000000000002",
    });
    const discarded = await second.openDraft!({
      sourceTool: "bash",
      trust: "local",
      sourceTruncated: false,
    });
    discarded.append("never committed");
    await discarded.discard();
    expect(
      readdirSync(join(sessionDir, "tool-output")).some((name) =>
        name.startsWith("out_00000000-0000-4000-8000-000000000002"),
      ),
    ).toBe(false);
  });
});
