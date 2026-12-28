// ============================================================
// line-diff.test.ts —— 行级 diff 与「哪一步能画 diff」（B4b v1）
// ============================================================
// 编号照详案 §8.1 的 1–13（断言只打 `buildLineDiff` / `stepDiffOf` 这两个 seam）。
// ============================================================

import { describe, expect, it } from "vitest";
import {
  DETAILS_DIFF_MAX_CHARS,
  buildLineDiff,
  clipDiffForDetails,
  isLineDiff,
  stepDiffOf,
  type LineDiff,
} from "./index";

/** 一定算得出来的那种调用（算不出来时直接崩，别让断言去猜 null） */
function mustDiff(oldText: string, newText: string): LineDiff {
  const diff = buildLineDiff(oldText, newText);
  if (diff === null) throw new Error("期望能算出 diff，实际是 null");
  return diff;
}

describe("buildLineDiff", () => {
  it("① 改一行 ⇒ 1 条 del + 1 条 add，行号是片段内的 1-based", () => {
    const diff = mustDiff("a\nb\nc", "a\nB\nc");

    expect(diff.added).toBe(1);
    expect(diff.removed).toBe(1);
    expect(diff.rows).toEqual([
      { kind: "ctx", oldNo: 1, newNo: 1, text: "a" },
      { kind: "del", oldNo: 2, text: "b" },
      { kind: "add", newNo: 2, text: "B" },
      { kind: "ctx", oldNo: 3, newNo: 3, text: "c" },
    ]);
  });

  it("② 上下文只给 3 行：远处未改的行收成 gap，count 对得上", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `l${i + 1}`);
    const oldText = lines.join("\n");
    const newText = lines.map((line, i) => (i === 9 ? "L10" : line)).join("\n");

    const diff = mustDiff(oldText, newText);

    // 改动在第 10 行 ⇒ 上面留 l7–l9（3 行），下面留 l11–l13（3 行），
    // 剩下的收成两条 gap：前面 6 行、后面 7 行。
    expect(diff.rows[0]).toEqual({ kind: "gap", count: 6 });
    expect(diff.rows[1]).toEqual({
      kind: "ctx",
      oldNo: 7,
      newNo: 7,
      text: "l7",
    });
    expect(diff.rows[diff.rows.length - 1]).toEqual({
      kind: "gap",
      count: 7,
    });
    expect(diff.rows.filter((row) => row.kind === "ctx")).toHaveLength(6);
  });

  it("③ 文本一样 ⇒ null（没改动就不画）", () => {
    expect(buildLineDiff("a\nb\nc", "a\nb\nc")).toBeNull();
  });

  it("④ 两侧行数合计 > 400 ⇒ null（守卫生效）；正好 400 照算", () => {
    // 400 + 1 = 401 → 不算（前端主线程上不给大 DP 机会）
    expect(buildLineDiff("x\n".repeat(400), "y")).toBeNull();

    // 200 + 200 = 400 ⇒ 还在上限内（边界不是「≥」，是「>」）
    const oldLines = Array.from({ length: 200 }, (_, i) => `l${i + 1}`);
    const newLines = oldLines.map((line, i) => (i === 0 ? "L1" : line));
    expect(
      buildLineDiff(oldLines.join("\n"), newLines.join("\n")),
    ).not.toBeNull();
  });

  it("⑤ 一边 CRLF 一边 LF（同一份文本）⇒ 不算整份替换", () => {
    expect(buildLineDiff("a\r\nb\r\nc", "a\nb\nc")).toBeNull();
  });

  it("⑥ 末尾有换行 vs 没有 ⇒ 不算多一行", () => {
    expect(buildLineDiff("a\nb", "a\nb\n")).toBeNull();
    expect(buildLineDiff("a\nb\n", "a\nb")).toBeNull();
  });

  it("⑦ oldText 为空 ⇒ 全是 add（新建那条路径）", () => {
    const diff = mustDiff("", "one\ntwo");

    expect(diff.removed).toBe(0);
    expect(diff.added).toBe(2);
    expect(diff.rows).toEqual([
      { kind: "add", newNo: 1, text: "one" },
      { kind: "add", newNo: 2, text: "two" },
    ]);
  });
});

describe("stepDiffOf", () => {
  it("⑧ edit_file 三个字段齐、没有 details ⇒ mode 是 edit", () => {
    const step = stepDiffOf({
      name: "edit_file",
      args: { path: "src/a.ts", oldText: "a\nb", newText: "a\nc" },
    });

    expect(step).toMatchObject({ path: "src/a.ts", mode: "edit" });
    expect(step?.diff.added).toBe(1);
    expect(step?.diff.removed).toBe(1);
  });

  it("⑨ edit_file 的 oldText 不是字符串 ⇒ null（不猜）", () => {
    expect(
      stepDiffOf({
        name: "edit_file",
        args: { path: "src/a.ts", oldText: 42, newText: "c" },
      }),
    ).toBeNull();
  });

  it("⑩ write_file + details.created === true ⇒ mode 是 create、全是 add", () => {
    const step = stepDiffOf({
      name: "write_file",
      args: { path: "notes/new.md", content: "第一行\n第二行\n" },
      details: { path: "notes/new.md", created: true },
    });

    expect(step).toMatchObject({ path: "notes/new.md", mode: "create" });
    expect(step?.diff.removed).toBe(0);
    expect(step?.diff.added).toBe(2);
    expect(step?.diff.rows.every((row) => row.kind === "add")).toBe(true);
  });

  it("⑪ write_file + details.created === false ⇒ null（覆盖画不了）", () => {
    expect(
      stepDiffOf({
        name: "write_file",
        args: { path: "notes/b.md", content: "新内容" },
        details: { path: "notes/b.md", created: false },
      }),
    ).toBeNull();
  });

  it("⑫ write_file + 没有 details（老记录）⇒ null，不许猜成新建", () => {
    expect(
      stepDiffOf({
        name: "write_file",
        args: { path: "notes/b.md", content: "新内容" },
      }),
    ).toBeNull();
  });

  it("⑬ delete_file / bash / 没见过的扩展工具名 ⇒ 一律 null", () => {
    expect(
      stepDiffOf({ name: "delete_file", args: { path: "a.txt" } }),
    ).toBeNull();
    expect(
      stepDiffOf({ name: "bash", args: { command: "rm a.txt" } }),
    ).toBeNull();
    expect(
      stepDiffOf({
        name: "write_note",
        args: { fileName: "n.md", content: "x" },
      }),
    ).toBeNull();
    expect(
      stepDiffOf({ name: "some_ext_tool", args: { anything: "x" } }),
    ).toBeNull();
  });
});

// ---------- B24（§14.1 第 1–8 条）：服务端存好的 details.diff ----------

/** 一份小 diff（改一行）——details.diff 的单测夹具 */
const smallDiff = () => buildLineDiff("a\nb", "a\nB")!;

describe("B24 · clipDiffForDetails / isLineDiff", () => {
  it("① 预算内原样返回；超 16,000 字符 → null；null 进 null 出", () => {
    const diff = smallDiff();
    expect(clipDiffForDetails(diff)).toBe(diff);
    expect(clipDiffForDetails(null)).toBeNull();

    // 一条超长行就顶穿预算（文本字符按 rows 里 text 的 length 合计算）
    const huge = buildLineDiff("", "x".repeat(DETAILS_DIFF_MAX_CHARS + 1))!;
    expect(clipDiffForDetails(huge)).toBeNull();
  });

  it("② isLineDiff：合法 → true；null / {} / 坏形状 → false", () => {
    expect(isLineDiff(smallDiff())).toBe(true);
    expect(isLineDiff(null)).toBe(false);
    expect(isLineDiff({})).toBe(false);
    expect(isLineDiff({ rows: [{ kind: "x" }], added: 1, removed: 0 })).toBe(
      false,
    );
    expect(isLineDiff({ rows: [], added: "1", removed: 0 })).toBe(false);
    // gap 的 count 也得是数字
    expect(
      isLineDiff({ rows: [{ kind: "gap", count: "3" }], added: 0, removed: 0 }),
    ).toBe(false);
  });
});

describe("B24 · stepDiffOf（details.diff 判定表 3–6 行）", () => {
  it("③ write_file 覆盖（created:false + details.diff）→ mode edit，diff 就是那份", () => {
    const diff = smallDiff();
    const result = stepDiffOf({
      name: "write_file",
      args: { path: "src/a.ts", content: "a\nB" },
      details: { path: "src\\a.ts", created: false, diff },
    });
    expect(result).toEqual({ path: "src\\a.ts", mode: "edit", diff });
  });

  it("④ write_file 新建（created:true、没有 diff）→ 仍走 mode create（v1 不回退）", () => {
    const result = stepDiffOf({
      name: "write_file",
      args: { path: "new.ts", content: "x\ny" },
      details: { path: "new.ts", created: true },
    });
    expect(result?.mode).toBe("create");
    expect(result?.diff.added).toBe(2);
    expect(result?.diff.removed).toBe(0);
  });

  it("⑤ delete_file + details.diff → mode delete、added === 0", () => {
    const diff = buildLineDiff("a\nb", "")!;
    const result = stepDiffOf({
      name: "delete_file",
      args: { path: "a.txt" },
      details: { path: "a.txt", diff },
    });
    expect(result?.mode).toBe("delete");
    expect(result?.diff.added).toBe(0);
    expect(result?.diff.removed).toBe(2);
    expect(result?.path).toBe("a.txt");
  });

  it("⑥ write_note + details.diff → mode edit，path 取 details.path（不是 fileName）", () => {
    const diff = smallDiff();
    const result = stepDiffOf({
      name: "write_note",
      args: { fileName: "n.md", content: "a\nB" },
      details: { path: "notes/n.md", diff },
    });
    expect(result?.mode).toBe("edit");
    expect(result?.path).toBe("notes/n.md");
    expect(result?.diff).toBe(diff);
  });

  it("⑦ 没有 details.diff 的老记录（覆盖 / 删除 / 笔记）→ 一律 null（退老样式）", () => {
    expect(
      stepDiffOf({
        name: "write_file",
        args: { path: "a.ts", content: "x" },
        details: { path: "a.ts", created: false },
      }),
    ).toBeNull();
    expect(
      stepDiffOf({ name: "delete_file", args: { path: "a.txt" } }),
    ).toBeNull();
    expect(
      stepDiffOf({
        name: "write_note",
        args: { fileName: "n.md", content: "x" },
        details: { path: "notes/n.md" },
      }),
    ).toBeNull();
  });

  it('⑧ details.diff 非法（{ rows: "x" }）→ null，不抛', () => {
    expect(
      stepDiffOf({
        name: "delete_file",
        args: { path: "a.txt" },
        details: { path: "a.txt", diff: { rows: "x" } },
      }),
    ).toBeNull();
    expect(
      stepDiffOf({
        name: "write_file",
        args: { path: "a.ts", content: "x" },
        details: { path: "a.ts", created: false, diff: null },
      }),
    ).toBeNull();
  });
});
