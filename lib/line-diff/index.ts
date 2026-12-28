// ============================================================
// line-diff —— 行级 diff 的纯函数层（B4b v1 + B24 工具 diff 补全）
// ============================================================
// 职责一句话：**把「改前 / 改后」两段文本算成能直接画的那些行**，别的一概不管
// （不碰 DOM、不碰 React、不读消息、不落盘）。
//
// 为什么自己写、不引 `diff` 包（详案 §6.1 定的）：
//   · 仓库现在零 diff 依赖（package.json 里没有）；
//   · 这里只要「行级 + 3 行上下文 + 折叠」这一件事，行为已经由原型
//     `workspace/prototype-b4-transcript-diff.html` 定死，搬过来比接一个库更可控；
//   · 数据量有硬上限（> 400 行直接不算），不需要库那套大文件优化。
//
// ⚠️ 两条诚实的边界（详案 §7.7）：
//   ① diff 算的是**工具参数里的意图**（`oldText` / `newText`），不是落盘后的实况 ——
//      改失败时 diff 照样会画，失败原因同时显示在下面；
//   ② 行号是**片段内**的 1-based 行号（oldText 的第几行 / newText 的第几行），
//      不是文件里的行号（要文件行号得读盘定位 oldText）。
// ============================================================

/** 一行：上下文 / 删除 / 新增 / 「中间还有 N 行没改」 */
export type DiffRow =
  | { kind: "ctx"; oldNo: number; newNo: number; text: string }
  | { kind: "del"; oldNo: number; text: string }
  | { kind: "add"; newNo: number; text: string }
  | { kind: "gap"; count: number };

/** 没有 gap 的「真实行」（LCS 回溯出来的那些） */
type ChangeRow = Exclude<DiffRow, { kind: "gap" }>;

export type LineDiff = {
  rows: DiffRow[];
  /** 新增的行数（= add 行数） */
  added: number;
  /** 删掉的行数（= del 行数） */
  removed: number;
};

/**
 * 守卫：两侧行数合计超过这个数就**不算**（返回 null）。
 *
 * 为什么是 400：LCS 是 O(n·m) 的 DP 表，在前端主线程上跑。
 * 400 行合计 ⇒ 表最大 200×200 = 4 万格，一帧里算得完；
 * 再大就该退回老样式（key→value），而不是让转录卡一下。
 */
const MAX_LINES = 400;

/** 改动前后各带几行上下文（同 `git diff -U3` / 原型） */
const CONTEXT = 3;

/**
 * 文本 → 行数组。两条归一（详案 §7.4）：
 *   · `\r\n` → `\n`（同一份文本在不同系统上不算整份替换）；
 *   · **末尾换行不算一行**（`"a\n"` 与 `"a"` 是同一份）；空串 = 0 行。
 */
function toLines(input: string): string[] {
  const normalized = input.replace(/\r\n/g, "\n");
  if (normalized === "") return [];
  const lines = normalized.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * 行级 LCS（照搬原型 `diffLines()`）：自底向上填 DP 表，再从头回溯。
 *
 * 回溯时「删」优先于「加」（`dp[i+1][j] >= dp[i][j+1]`）—— 同原型，
 * 于是「改一行」永远读成「先删旧行、再加新行」，hunk 内的顺序是稳定的。
 */
function diffOps(
  oldLines: readonly string[],
  newLines: readonly string[],
): ChangeRow[] {
  const n = oldLines.length;
  const m = newLines.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] =
        oldLines[i] === newLines[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: ChangeRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ kind: "ctx", oldNo: i + 1, newNo: j + 1, text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "del", oldNo: i + 1, text: oldLines[i] });
      i += 1;
    } else {
      ops.push({ kind: "add", newNo: j + 1, text: newLines[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: "del", oldNo: i + 1, text: oldLines[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: "add", newNo: j + 1, text: newLines[j] });
    j += 1;
  }
  return ops;
}

/**
 * 只留「改动 ± 3 行」，被跳过的段合成一条 `gap`（首尾的 gap 也照画，同原型）。
 * 注意：**gap 只会吞掉 ctx 行** —— 改动行自己永远在保留区里（d = 0）。
 */
function withContext(ops: readonly ChangeRow[]): DiffRow[] {
  const keep = new Array<boolean>(ops.length).fill(false);
  for (let index = 0; index < ops.length; index += 1) {
    if (ops[index].kind === "ctx") continue;
    for (let d = -CONTEXT; d <= CONTEXT; d += 1) {
      const at = index + d;
      if (at >= 0 && at < ops.length) keep[at] = true;
    }
  }

  const rows: DiffRow[] = [];
  let skipped = 0;
  for (let index = 0; index < ops.length; index += 1) {
    if (!keep[index]) {
      skipped += 1;
      continue;
    }
    if (skipped > 0) {
      rows.push({ kind: "gap", count: skipped });
      skipped = 0;
    }
    rows.push(ops[index]);
  }
  if (skipped > 0) rows.push({ kind: "gap", count: skipped });
  return rows;
}

function countOf(ops: readonly ChangeRow[], kind: "add" | "del"): number {
  let count = 0;
  for (const op of ops) {
    if (op.kind === kind) count += 1;
  }
  return count;
}

/**
 * 行级 diff。**太大或没改动 → null**（调用方退回老样式，不编造）。
 */
export function buildLineDiff(
  oldText: string,
  newText: string,
): LineDiff | null {
  const oldLines = toLines(oldText);
  const newLines = toLines(newText);
  if (oldLines.length + newLines.length > MAX_LINES) return null;

  const ops = diffOps(oldLines, newLines);
  const added = countOf(ops, "add");
  const removed = countOf(ops, "del");
  if (added + removed === 0) return null;

  return { rows: withContext(ops), added, removed };
}

export type StepDiff = {
  path: string;
  /** create = 整块绿（新建文件，没有删除侧）；delete = 整块红（删除文件，没有新增侧） */
  mode: "edit" | "create" | "delete";
  diff: LineDiff;
};

/**
 * `details.diff` 的字符预算（B24）：rows 里所有 text 的字符合起来超过这个数 →
 * **整份不存**（`clipDiffForDetails` 返回 null），前端退回老样式。
 *
 * 为什么是 16,000：这是写进 JSONL 的每步额外体积。一条工具结果里 16KB 级别的
 * diff 已经是极端情况（400 行上限 + 3 行上下文本来就很少到这），再大就不值得为
 * 一个「看个大概」把会话文件撑起来。**不截断成半份**：半份 diff 会骗人。
 */
export const DETAILS_DIFF_MAX_CHARS = 16_000;

/** 把算好的 diff 过一遍字符预算；`null` 进 `null` 出；超预算 → `null` */
export function clipDiffForDetails(diff: LineDiff | null): LineDiff | null {
  if (diff === null) return null;
  let chars = 0;
  for (const row of diff.rows) {
    if (row.kind === "gap") continue;
    chars += row.text.length;
  }
  return chars > DETAILS_DIFF_MAX_CHARS ? null : diff;
}

/** 有限的数字（`details` 来自 JSONL，宁可一律验过） */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 一行的形状对不对（四种 kind 各验各的字段） */
function isDiffRow(value: unknown): value is DiffRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as {
    kind?: unknown;
    count?: unknown;
    oldNo?: unknown;
    newNo?: unknown;
    text?: unknown;
  };
  if (row.kind === "gap") return typeof row.count === "number";
  if (row.kind === "ctx") {
    return (
      isFiniteNumber(row.oldNo) &&
      isFiniteNumber(row.newNo) &&
      typeof row.text === "string"
    );
  }
  if (row.kind === "del") {
    return isFiniteNumber(row.oldNo) && typeof row.text === "string";
  }
  if (row.kind === "add") {
    return isFiniteNumber(row.newNo) && typeof row.text === "string";
  }
  return false;
}

/**
 * `details.diff` 是不是一份合法的 `LineDiff`（B24）。
 * **不信 details 里来的任何东西** —— 它来自 JSONL / 老数据，形状不对就退回老样式。
 */
export function isLineDiff(value: unknown): value is LineDiff {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as {
    rows?: unknown;
    added?: unknown;
    removed?: unknown;
  };
  if (!Array.isArray(candidate.rows)) return false;
  if (!isFiniteNumber(candidate.added) || !isFiniteNumber(candidate.removed)) {
    return false;
  }
  return candidate.rows.every(isDiffRow);
}

/** `details` 是对象且 `created === true` 才算新建 —— 缺字段 / false 一律不算 */
function isCreated(details: unknown): boolean {
  if (typeof details !== "object" || details === null) return false;
  return (details as { created?: unknown }).created === true;
}

/** `edit_file`：三个参数都在 ⇒ 直接从参数算（不需要读盘，也不看 details） */
function editDiffOf(args: Record<string, unknown>): StepDiff | null {
  const { path, oldText, newText } = args;
  if (
    typeof path !== "string" ||
    typeof oldText !== "string" ||
    typeof newText !== "string"
  ) {
    return null;
  }
  const diff = buildLineDiff(oldText, newText);
  return diff === null ? null : { path, mode: "edit", diff };
}

/**
 * `write_file` 新建（v1 / B24 不变）：`details.created === true` 才画整块绿。
 */
function createDiffOf(
  args: Record<string, unknown>,
  details: unknown,
): StepDiff | null {
  const { path, content } = args;
  if (typeof path !== "string" || typeof content !== "string") return null;
  if (!isCreated(details)) return null;
  const diff = buildLineDiff("", content);
  return diff === null ? null : { path, mode: "create", diff };
}

/** `details` 里服务端算好的 `details.diff`（已通过 isLineDiff）——没有就是老记录 */
function storedDiffOf(details: unknown): LineDiff | null {
  if (typeof details !== "object" || details === null) return null;
  const diff = (details as { diff?: unknown }).diff;
  return isLineDiff(diff) ? diff : null;
}

/** `details.path` 优先（write_note 的 fileName 不等于路径），没有就退 `args.path` */
function pathOf(
  args: Record<string, unknown>,
  details: unknown,
): string | null {
  if (typeof details === "object" && details !== null) {
    const detailPath = (details as { path?: unknown }).path;
    if (typeof detailPath === "string") return detailPath;
  }
  return typeof args.path === "string" ? args.path : null;
}

/**
 * B24：`write_file` 覆盖 / `delete_file` / `write_note` 覆盖 —— 旧文不在参数里，
 * diff 是服务端写盘 / 删除前读盘算好、塞进 `details.diff` 的那一份。
 */
function storedDiffFor(
  name: "write_file" | "delete_file" | "write_note",
  args: Record<string, unknown>,
  details: unknown,
): StepDiff | null {
  const diff = storedDiffOf(details);
  if (diff === null) return null;
  const path = pathOf(args, details);
  if (path === null) return null;
  return { path, mode: name === "delete_file" ? "delete" : "edit", diff };
}

/**
 * 从一步工具调用决定「能不能画 diff」；**不能 → null**（界面跟今天一模一样）。
 *
 * 判定顺序照详案 §13.7（自上而下，先中先得）：
 *   1/2 是 v1 的 `edit_file` 与 `write_file` 新建（从参数算）；
 *   3–5 是 B24 的三个「旧文在服务端」的工具（只认 `details.diff`，且验过形状）；
 *   6   其余一律 null（bash / MCP / 扩展 / 没 details.diff 的老记录）。
 */
export function stepDiffOf(input: {
  name: string;
  args: Record<string, unknown>;
  details?: unknown;
}): StepDiff | null {
  const { name, args, details } = input;
  if (name === "edit_file") return editDiffOf(args);
  if (name === "write_file") {
    const created = createDiffOf(args, details);
    return created ?? storedDiffFor("write_file", args, details);
  }
  if (name === "delete_file")
    return storedDiffFor("delete_file", args, details);
  if (name === "write_note") return storedDiffFor("write_note", args, details);
  return null;
}
