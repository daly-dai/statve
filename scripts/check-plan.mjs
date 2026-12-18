#!/usr/bin/env node
/**
 * 池子一致性检查。
 *
 * 为什么要有它：手写的状态列**必然漂**（2026-09-14 实测 10 处不一致）——
 * 这个脚本把「记得同步」换成「跑一下就报」。（需求池的 C28）
 *
 * 用法：
 *   node scripts/check-plan.mjs          检查；漂了 → 退出码 1
 *   node scripts/check-plan.mjs --list   顺便打印池子现状（分节列）
 *
 * ⚠️ **2026-12-10：迭代退役**（`doc/iteration/i<n>.md` 不再新建）。
 *   理由不是"觉得麻烦"，是实测出来的：i1 = 4 项、i2 = 6 项（那才叫"一批"），
 *   而 i3–i9 连续 **7 个迭代各只有 1 项**、38–54 行 —— 与详案的「施工顺序 / seam /
 *   终态表」三处复述，重看一遍 i9 就抓出 **3 处与详案对不上**。
 *   现在：**「在做什么」= 住在 `7.3.1` 的那几行**；**销号住详案**。
 *
 * ⭐ **2026-12-14（C42）：状态格没了 —— 状态 = 这一行住在哪一节。**
 *   用户原话：「每次做完 plan 之后都需要迁移到已交付区域，固定成脚本」。
 *   于是「改状态」这个动作不存在了，只剩「**搬那一行**」：
 *     `7.3.1 当前在做`（进行中）· `7.3.2–7.3.5`（未开始，按四类分）· `7.3.7 已交付`
 *   为什么这样更不容易漂：**改了不搬 / 搬了不删**，都会让同一个 ID 在两处出现 ——
 *   而"一个 ID 只能出现一次"是**一眼可查、可脚本查**的不变量（对齐 `AGENTS.md` 6.5 的做法：
 *   不靠记性，靠一个能查的数）。所以本脚本的头号检查就是它。
 *
 * 约定（改文档时要跟着改的地方）：
 *   1. 池子行形如 `| C39 | … | … | … |` —— **格子数必须是 4**
 *      （# / 做什么 / 依据 / 详细设计·验收）
 *   2. **状态不占格子**：`7.3.1` = 进行中，`7.3.2–7.3.5` = 未开始，`7.3.7` = 已交付。
 *      同一个 ID **在全文件只能出现在一节里**（这条是「搬运」的机器兜底）。
 *   3. 未交付的那几节里，**不许再出现状态词**（`已交付` / 开头 `✅` `⏳` `💡`）——
 *      出现就是"改值没搬行"，照着报错把它搬去 `7.3.7`。
 *   4. **长得像池子行却不在任何池子小节里的，也报**（`checkRowsOutsidePool`）——
 *      2026-12-14 变异检验抓出来的缝隙：插到小节标题**上面**的行会被 `readPool` 静默忽略。
 *   5. `doc/iteration/` **必须不存在**（退役后整目录搬去 `doc/iteration-archive/`）
 *   6. 新建的 `doc/plan/<名>.md` **必须在 `PLAN.md` 里被提到**
 *      （池子行 /「横切文档」表 /「地基」小节都算）—— 没有入口的文件就是空壳。
 *   7. `已纳入 C44` 这种去处写进了 `7.3.7` 那一行的「收口记录」里（搬进来时保留原始措辞），
 *      所以 2026-09-21 那条「容器必须活着」的检查**随状态格一起退休** —— 指针和它的容器
 *      现在住在同一节，一行文字就看得到，不会再出现"跟着一个收工的容器跑"。
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const POOL_CELL_COUNT = 4;

/** 池子的三档（= 三个小节）。键是 `#### 7.3.x` 的编号。 */
const SECTIONS = {
  "7.3.1": { kind: "doing", label: "当前在做（进行中）" },
  "7.3.2": { kind: "todo", label: "功能待办 · 大功能" },
  "7.3.3": { kind: "todo", label: "功能待办 · 小功能" },
  "7.3.4": { kind: "todo", label: "工程优化待办" },
  "7.3.5": { kind: "todo", label: "项目级事项" },
  "7.3.7": { kind: "done", label: "已交付" },
};

/** 未交付的节里不该出现的状态词（出现 = 改了值没搬行）。 */
const STALE_STATUS_RE = /^(已交付|✅|⏳|💡)/;

/** 池子行 = 行首 `| <ID> |`。锚点是行首 ID（稳定引用符）。 */
const ROW_RE = /^\|\s*([A-Z]+\d+(?:\.\d+)?)\s*\|/;

/**
 * 读池子：**先认小节，再认行**。
 * 只收 `#### 7.3.<SECTIONS 的键>` 里的行 —— 别处（条件触发表、§五 的"不做"表）不算池子。
 */
function readPool() {
  const text = readFileSync(join(ROOT, "PLAN.md"), "utf8");
  const rows = [];
  let section = null;
  text.split(/\r?\n/).forEach((line, index) => {
    const heading = line.match(/^####\s+(7\.3\.\d+)\b/);
    if (heading) {
      section = SECTIONS[heading[1]] ? heading[1] : null;
      return;
    }
    if (!section) return;
    const id = line.match(ROW_RE);
    if (!id) return;
    const cells = line
      .trimEnd()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
    rows.push({
      id: id[1],
      section,
      kind: SECTIONS[section].kind,
      cellCount: cells.length,
      design: cells[3] ?? "", // 第 4 格 =「详细设计 · 验收」
      lastCell: cells[cells.length - 1] ?? "",
      // 行内引用的详案文件 —— 用来查悬空引用
      planRefs: [...line.matchAll(/doc\/plan\/[A-Za-z0-9._-]+\.md/g)].map(
        (m) => m[0],
      ),
      line: index + 1,
    });
  });
  return rows;
}

/**
 * 反向的一条：**长得像池子行、却不在任何池子小节里**的，也要报。
 * 为什么要有它（2026-12-14 变异检验抓出来的）：搬行时如果把行插到小节标题**上面**
 * （或插进「地基」那种没有标题的前言里），`readPool` 认不到它 —— 于是它**静默消失**：
 * 唯一性检查、悬空引用检查全都看不见它，脚本照样绿。这正是"搬了一半"最隐蔽的形态。
 */
function checkRowsOutsidePool(pool) {
  const inPool = new Set(pool.map((row) => row.line));
  const problems = [];
  readFileSync(join(ROOT, "PLAN.md"), "utf8")
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (!ROW_RE.test(line)) return;
      if (inPool.has(index + 1)) return;
      problems.push(
        `PLAN.md:${index + 1} 这行长得像池子行（行首 \`| <ID> |\`），却不在任何池子小节里` +
          `（7.3.1–7.3.5 / 7.3.7）—— 搬行时插错位置了：搬回对应小节，或它根本不该长成这样`,
      );
    });
  return problems;
}

/** 池子行的形状：必须 4 格。多出来的那格通常是没删干净的旧「状态」。 */
function checkRowShape(pool) {
  const problems = [];
  for (const row of pool) {
    if (row.cellCount !== POOL_CELL_COUNT) {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）有 ${row.cellCount} 格，应为 ${POOL_CELL_COUNT} 格` +
          `（# / 做什么 / 依据 / 详细设计·验收）—— 多出来的通常是没删干净的旧「状态」格`,
      );
    }
  }
  return problems;
}

/**
 * ⭐ 头号检查：**一个 ID 只能出现一次**。
 * 这是「交付 = 把那一行搬到 7.3.7」这条规则的机器兜底 ——
 * 改了值没搬、搬了没删，都会变成"同一个 ID 在两节里各有一行"。
 */
function checkUniqueId(pool) {
  const seen = new Map();
  for (const row of pool) {
    const hits = seen.get(row.id) ?? [];
    hits.push(row);
    seen.set(row.id, hits);
  }
  const problems = [];
  for (const [id, hits] of seen) {
    if (hits.length < 2) continue;
    const where = hits
      .map((h) => `${SECTIONS[h.section].label}（PLAN.md:${h.line}）`)
      .join(" / ");
    problems.push(
      `需求池 ${id} 同时出现在 ${where} —— 交付是「**搬**」，不是复制：` +
        `把旧的删掉、只留 7.3.7 那一行`,
    );
  }
  return problems;
}

/** 未交付的节里不该再有状态词（`已交付` / 打勾 / 排队 / 讨论中）。 */
function checkStaleStatus(pool) {
  const problems = [];
  for (const row of pool) {
    if (row.kind === "done") continue;
    if (!STALE_STATUS_RE.test(row.lastCell)) continue;
    problems.push(
      `需求池 ${row.id}（PLAN.md:${row.line}）还在「${SECTIONS[row.section].label}」里，` +
        `却写着「${row.lastCell}」—— 状态现在靠**小节**表达：把它搬去 7.3.7 已交付`,
    );
  }
  return problems;
}

/** 池子行指向的详案文件必须真实存在 —— 「一个错的索引比没有索引更糟」。 */
function checkPlanFileRefs(pool) {
  const problems = [];
  for (const row of pool) {
    for (const ref of row.planRefs) {
      if (!existsSync(join(ROOT, ref))) {
        problems.push(
          `需求池 ${row.id}（PLAN.md:${row.line}）指向 ${ref}，但那个文件不存在`,
        );
      }
    }
  }
  return problems;
}

/**
 * 反方向的那一条：盘上每个 `doc/plan/*.md`，**必须在 `PLAN.md` 里被提到**
 * （池子行 /「横切文档」表 /「地基」小节都算 —— 判据是"PLAN.md 是唯一入口"）。
 * 为什么要有它：规则写着「空壳文件数应当永远是 0」「建新文件前先找现成的」——
 * 但**没人指向的文件，人不会去打开它**，所以只能机器查。
 * `doc/plan-archive/` 不参与：那是归档区，"没有入口"正是搬进去的理由。
 */
function checkOrphanPlanFiles() {
  const problems = [];
  const planText = readFileSync(join(ROOT, "PLAN.md"), "utf8");
  for (const name of readdirSync(join(ROOT, "doc", "plan")).filter((f) =>
    f.endsWith(".md"),
  )) {
    if (planText.includes(name)) continue;
    problems.push(
      `doc/plan/${name} 在 PLAN.md 里没有任何地方提到它 —— ` +
        `要么给它挂个入口（需求池行 /「横切文档」表 /「地基」小节），要么搬去 doc/plan-archive/`,
    );
  }
  return problems;
}

/**
 * 迭代退役的**机器兜底**：`doc/iteration/` 目录不该再存在。
 * 为什么要有它：规则写着"退役"，而下个会话/下个我只会看到 `AGENTS.md` 的一段话 ——
 * 目录还在，就会有人接着往里加文件，等于退役失败。这条一跑就报，不靠记性。
 */
function checkNoIterationDir() {
  if (!existsSync(join(ROOT, "doc", "iteration"))) return [];
  return [
    "doc/iteration/ 仍然存在 —— 迭代已于 2026-12-10 退役，整目录应搬到 doc/iteration-archive/" +
      "（新一批不再建迭代文件：把那一行搬进 `7.3.1 当前在做` 就是「在做什么」）",
  ];
}

/**
 * `7.3.1` 里的行 = 正在开工的项，**不许没定案就搬上来**（对齐「有文件 ≠ 能开工」）。
 * 只对 `7.3.1` 报错；`未开始` 的行没定案是正常的。
 */
function checkDoingHasContract(pool) {
  const problems = [];
  for (const row of pool) {
    if (row.kind !== "doing") continue;
    if (row.design === "—" || row.design === "") {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）住在「当前在做」里，但「详细设计 · 验收」是空的` +
          ` —— 没定案不许开工：先在 doc/plan/ 里写出「详细设计」+「验收」，再把它搬上来`,
      );
    }
  }
  return problems;
}

/**
 * 提示（**不判失败**）：未开始的项，详案里还标着 `⛔`（= 缺材料 / 没定案）。
 * 为什么值得列：`AGENTS.md` 要求「三格齐才能开工」，但"有文件"经常被当成"能开工" ——
 * 这条把「哪些项其实还差点火候」直接摆出来，省得每次自己翻文件。
 */
function readinessHints(pool) {
  const hints = [];
  for (const row of pool) {
    if (row.kind === "done") continue;
    const undecided = row.planRefs.filter((ref) => {
      const path = join(ROOT, ref);
      if (!existsSync(path)) return false;
      return readFileSync(path, "utf8").includes("⛔");
    });
    if (undecided.length > 0) {
      hints.push(
        `${row.id} 的详案还标着 ⛔（未定案）：${undecided.join(" / ")}`,
      );
    }
  }
  return hints;
}

/** 「现在在做哪些」—— 由 `7.3.1` 推导，不落成字段（落了就会漂，C28 的老毛病）。 */
function reportInFlight(pool) {
  const doing = pool.filter((row) => row.kind === "doing");
  if (doing.length === 0) {
    console.log(
      "当前没有在做的东西 —— 开工：从 7.3.2–7.3.5 挑一行**两格齐**的（依据 · 详细设计·验收 不是 —）" +
        " → 一批工作从 `main` 拉一条分支 `feat/<短语>`（一批可含一个或多个 plan）→ 把行**搬到 `7.3.1 当前在做`**（`AGENTS.md` 9.5）",
    );
    return;
  }
  console.log(
    `当前在做：${doing.map((row) => `${row.id}（PLAN.md:${row.line}）`).join(" · ")}`,
  );
}

function main() {
  const pool = readPool();
  const problems = [
    ...checkRowShape(pool),
    ...checkUniqueId(pool),
    ...checkStaleStatus(pool),
    ...checkDoingHasContract(pool),
    ...checkRowsOutsidePool(pool),
    ...checkPlanFileRefs(pool),
    ...checkOrphanPlanFiles(),
    ...checkNoIterationDir(),
  ];
  const hints = readinessHints(pool);

  const count = (kind) => pool.filter((row) => row.kind === kind).length;

  if (process.argv.includes("--list")) {
    console.log(
      `池子 ${pool.length} 行：进行中 ${count("doing")} / 未开始 ${count("todo")}` +
        ` / 已交付 ${count("done")}`,
    );
    for (const [section, meta] of Object.entries(SECTIONS)) {
      const rows = pool.filter((row) => row.section === section);
      if (rows.length === 0) continue;
      console.log(
        `  §${section} ${meta.label}：${rows.map((r) => r.id).join(" ")}`,
      );
    }
  }

  reportInFlight(pool);

  if (hints.length > 0) {
    console.log(`提示：${hints.length} 项还差点火候（详案标着 ⛔）——`);
    for (const hint of hints) console.log(`  · ${hint}`);
  }

  if (problems.length === 0) {
    console.log("池子：一致 ✅");
    return;
  }
  console.log(`池子：${problems.length} 处不一致 ❌`);
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exitCode = 1;
}

main();
