#!/usr/bin/env node
/**
 * 池子一致性检查。
 *
 * 为什么要有它：手写的状态列**必然漂**（2026-09-14 实测 10 处不一致）——
 * 这个脚本把「记得同步」换成「跑一下就报」。（需求池的 C28）
 *
 * 用法：
 *   node scripts/check-plan.mjs          检查；漂了 → 退出码 1
 *   node scripts/check-plan.mjs --list   顺便打印池子现状
 *
 * ⚠️ **2026-12-10：迭代退役**（`doc/iteration/i<n>.md` 不再新建）。
 *   理由不是"觉得麻烦"，是实测出来的：i1 = 4 项、i2 = 6 项（那才叫"一批"），
 *   而 i3–i9 连续 **7 个迭代各只有 1 项**、38–54 行 —— 与详案的「施工顺序 / seam /
 *   终态表」三处复述，重看一遍 i9 就抓出 **3 处与详案对不上**（终态值域少一个值 /
 *   推进节奏与详案不一致 / 把"读代码复核"记成了"红用例已跑完"）。
 *   现在：**「在做什么」= 池子里状态 `进行中` 的那几行**；**销号住详案**。
 *   历史批次仍可查：`doc/iteration-archive/`（不参与下面任何检查）。
 *
 * 约定（改文档时要跟着改的地方）：
 *   1. 池子行形如 `| C39 | … | 未开始 |` —— **格子数必须是 6**
 *      （ID / 做什么 / 依据 / 详细设计 / 验收 / 状态）
 *   2. **状态值域只有四个**（2026-09-18 定；2026-12-10 去掉 `已纳入 I<n>`）：
 *      `未开始` · `进行中`（已开工、还没交付）· `已交付` · `已纳入 <另一项>`（`已纳入 C24`）
 *   3. `doc/iteration/` **必须不存在**（退役后整目录搬去 `doc/iteration-archive/`）
 *   4. 新建的 `doc/plan/<名>.md` **必须在 `PLAN.md` 里被提到**
 *      （池子行 /「横切文档」表 /「地基」小节都算）—— 没有入口的文件就是空壳，
 *      要么挂入口，要么搬 `doc/plan-archive/`（归档区不参与这条检查）
 *   5. `已纳入 <另一项>` 的**容器必须是活的** —— 不能指向 `已交付`（收工的容器 =
 *      死指针），也不能指向另一个 `已纳入`（指针套指针）。2026-09-21 加。
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const POOL_CELL_COUNT = 6;
/** 状态值域（`PLAN.md` 需求池顶部那份口径就是它）。**没有例外** —— 全池子每一行都在这四个值里。 */
const STATUS_RE = /^(未开始|进行中|已交付|已纳入\s+[A-Z]+\d+)$/;

/** 取表格行最后一格的内容。行内的 `|` 不影响结果——从行尾往前找。 */
function lastCell(line) {
  const trimmed = line.trimEnd();
  if (!trimmed.endsWith("|")) return "";
  const cellEnd = trimmed.length - 1;
  const cellStart = trimmed.lastIndexOf("|", cellEnd - 1);
  return trimmed.slice(cellStart + 1, cellEnd).trim();
}

/** 池子 = `PLAN.md` 里所有 `| <ID> |` 开头的行。锚点是行首 ID（稳定引用符）。 */
function readPool() {
  const text = readFileSync(join(ROOT, "PLAN.md"), "utf8");
  const rows = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const id = line.match(/^\| ([A-Z]+\d+) \|/);
    if (!id) return;
    const cells = line
      .trimEnd()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
    rows.push({
      id: id[1],
      cellCount: cells.length,
      detail: cells[3] ?? "", // 第 4 格 =「详细设计」（导航：文件在哪）
      acceptance: cells[4] ?? "", // 第 5 格 =「验收」—— **定案的门禁就是这一格**
      status: lastCell(line), // 第 6 格 =「状态」（值域只有四个）
      // 行内引用的详案文件 —— 用来查悬空引用
      planRefs: [...line.matchAll(/doc\/plan\/[A-Za-z0-9._-]+\.md/g)].map(
        (m) => m[0],
      ),
      line: index + 1,
    });
  });
  return rows;
}

/** 状态 → 它吸收的那一项 ID（`已纳入 C24` → `C24`；别的都返回 null）。 */
function statusAbsorbedBy(status) {
  const m = status.match(/^已纳入\s+([A-Z]+\d+)$/);
  return m ? m[1] : null;
}

/**
 * 状态必须在值域里（四个值）。**没有例外**。
 * 单列一条 `已纳入 I<n>` 的提示：它曾经合法，退役后最容易被照旧写出来 ——
 * 报一句"该写 进行中"比报"不在值域里"更能让人照着改。
 */
function checkStatusDomain(pool) {
  const problems = [];
  for (const row of pool) {
    if (/^已纳入\s+I\d+$/.test(row.status)) {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）状态是「${row.status}」，但迭代已于 2026-12-10 退役` +
          ` —— 改成「进行中」（开工）或「已交付」`,
      );
      continue;
    }
    if (!STATUS_RE.test(row.status)) {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）状态是「${row.status}」，不在值域里` +
          `（未开始 / 进行中 / 已交付 / 已纳入 <另一项>）`,
      );
    }
  }
  return problems;
}

/**
 * 池子行的形状：必须 6 格。
 * 为什么值得单列一条：多出来的那格是**旧状态位没删**（`⏳ 排队` 后面又追一个 `已交付`）——
 * 它不影响 `lastCell` 取到正确状态，但**同一行里躺着两个状态**，正是底部那句
 * 「每个值只在一次动作里变一次 —— 所以它不会漂」要防的东西。
 * （2026-09-18 手工体检抓出 C36 / C24 两行，才补上这条检查。）
 */
function checkRowShape(pool) {
  const problems = [];
  for (const row of pool) {
    if (row.cellCount !== POOL_CELL_COUNT) {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）有 ${row.cellCount} 格，应为 ${POOL_CELL_COUNT} 格` +
          `（ID / 做什么 / 依据 / 详细设计 / 验收 / 状态）—— 多出来的通常是没删干净的旧状态`,
      );
    }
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
 * 「已纳入 <另一项>」的**容器必须是活的**（2026-09-21 加）。
 *
 * 这条指针的语义是"**进度看被并入的那一项**"（`PLAN.md` 顶部那份口径）——
 * 所以容器若已经**交付**，指针就指着一个不会再动的东西（想跟也跟不动）；
 * 若它自己也写着「已纳入 Y」，那是指针套指针、中间那层谁都不落到实地。
 *
 * 为什么值得单列一条：前面几条只查"目标**存在**" —— 2026-09-21 实测，
 * C22 / C23 一直写着「已纳入 C24」，而 C24 已经是 `已交付`，脚本照样报 ✅。
 * **「一个事实几份」的漂移，正是从这种"被引用那一端没人管"里漏出来的。**
 * （合法容器：`未开始` / `进行中` —— "还有活要干"。迭代退役后不再有 `已纳入 I<n>` 这一档。）
 */
function checkAbsorbedTargetAlive(pool) {
  const problems = [];
  const byId = new Map(pool.map((row) => [row.id, row]));
  for (const row of pool) {
    const absorbed = statusAbsorbedBy(row.status);
    if (!absorbed) continue;
    const target = byId.get(absorbed);
    if (!target) {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）写「${row.status}」，但池子里没有 ${absorbed} 这一项`,
      );
      continue;
    }
    const chained = statusAbsorbedBy(target.status);
    if (target.status === "已交付") {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）写「${row.status}」，但 ${absorbed} 已经是「已交付」` +
          ` —— 指针指向一个收工的容器：跟着它一起处置（已交付 / 未开始），或改指还在跑的项`,
      );
    } else if (chained) {
      problems.push(
        `需求池 ${row.id}（PLAN.md:${row.line}）写「${row.status}」，而 ${absorbed} 自己也写「${target.status}」` +
          ` —— 指针套指针，拉直成「已纳入 ${chained}」`,
      );
    }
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
      "（新一批不再建迭代文件：状态改 `进行中` 就是「在做什么」）",
  ];
}

/**
 * 「有文件」≠「能开工」：**已开工**的项，**验收格非 `—`** 才算定案。
 * 现在只当提示；等模型稳定后升为失败。
 * 为什么不查文件里的小标题：C33 的详案是 `c8-skills.md` 的 11.2 节，标题里没有「详细设计」四个字 ⇒ 猜就会误报。
 */
function planReadinessHints(pool) {
  const hints = [];
  for (const row of pool) {
    if (row.status !== "进行中") continue;
    if (row.acceptance === "—" || row.acceptance === "") {
      hints.push(`${row.id} 的「验收」格还是空的 ⇒ 没定案，不许开工`);
    }
  }
  return hints;
}

/**
 * 「现在在做哪些」—— **由池子推导，不落成字段**（落了就会漂，C28 的老毛病）。
 * 判据：状态 = `进行中`。一行都没有 ⇒ 如实说"没有在做的东西"，并给出**开工**的三步
 * （免得下个会话面对"入口是空的"发愣）。派生出来的读数不会漂，因为它没有第二份。
 */
function reportInFlight(pool) {
  const inFlight = pool.filter((row) => row.status === "进行中");
  if (inFlight.length === 0) {
    console.log(
      "当前没有在做的东西 —— 开工：从池子挑一行**三格齐**的（依据 / 详细设计 / 验收 非 —）" +
        " → 那格状态改「进行中」→ 拉分支 `feat/<池子ID>-<短语>`（`AGENTS.md` 9.5）",
    );
    return;
  }
  console.log(
    `当前在做：${inFlight.map((row) => `${row.id}（PLAN.md:${row.line}）`).join(" · ")}`,
  );
}

function main() {
  const pool = readPool();
  const problems = [
    ...checkPlanFileRefs(pool),
    ...checkOrphanPlanFiles(),
    ...checkRowShape(pool),
    ...checkStatusDomain(pool),
    ...checkAbsorbedTargetAlive(pool),
    ...checkNoIterationDir(),
  ];
  const hints = planReadinessHints(pool);
  const count = (re) => pool.filter((row) => re.test(row.status)).length;

  if (process.argv.includes("--list")) {
    const absorbed = pool.filter((row) => statusAbsorbedBy(row.status)).length;
    console.log(
      `池子 ${pool.length} 行：未开始 ${count(/^未开始$/)} / 进行中 ${count(/^进行中$/)}` +
        ` / 已交付 ${count(/^已交付$/)} / 已纳入另一项 ${absorbed}`,
    );
    for (const row of pool) {
      console.log(`  ${row.id}  ${row.status}`);
    }
  }

  reportInFlight(pool);

  if (hints.length > 0) {
    console.log(`提示：${hints.length} 项已开工但还没定案 ——`);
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
