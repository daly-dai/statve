#!/usr/bin/env node
/**
 * 池子「搬行」工具：把某一项**原子地**从它现在住的小节搬到另一个小节。
 *
 * 为什么要有它（C42 的实测）：池子 130 行 / 45,689 字符，手剪一次就出过两种事故 ——
 *   ① 写完 C42 才把自己搬进 `7.3.7`，正文那句「已收口的 69 项」当场就错了；
 *   ② 迁移时把夹在两张表之间的「地基（Phase 0–5）」整块丢了。
 * 而 `check-plan.mjs` 只能**事后**发现"搬了一半"——搬之前/搬之后那一小段窗口，
 * 还是人的手。这个脚本把那段窗口压成一次原子写：**定位 → 原文照搬 → 立刻自检**。
 *
 * 它**只搬不改**：格子里一个字都不动（尤其不代写"交付证据 / 已并入 X"——
 * 那是内容，得人写）。搬完立刻跑一遍 `check-plan.mjs`，红了就**回滚**。
 *
 * 用法：
 *   node scripts/plan-move.mjs C96 --to doing              干跑：只打印「改前 → 改后」
 *   node scripts/plan-move.mjs C96 --to doing --write      真搬（搬完自检）
 *   node scripts/plan-move.mjs C42 --to done --write       搬到 7.3.7 已交付
 *   node scripts/plan-move.mjs C96 --to todo --section 7.3.4 --write   搬回四类之一
 *
 * 退出码：0 = 干跑通过 / 搬完自检绿；1 = 有任何问题（此时**不落盘**）。
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PLAN = join(ROOT, "PLAN.md");

const SECTIONS = {
  "7.3.1": { kind: "doing", label: "当前在做（进行中）" },
  "7.3.2": { kind: "todo", label: "功能待办 · 大功能" },
  "7.3.3": { kind: "todo", label: "功能待办 · 小功能" },
  "7.3.4": { kind: "todo", label: "工程优化待办" },
  "7.3.5": { kind: "todo", label: "项目级事项" },
  "7.3.7": { kind: "done", label: "已交付" },
};

const ROW_RE = /^\|\s*([A-Z]+\d+(?:\.\d+)?)\s*\|/;

function fail(message, hint) {
  console.error(`✗ ${message}`);
  if (hint) console.error(`  ${hint}`);
  process.exitCode = 1;
  return null;
}

/** 解析命令行：位置参数是 ID，其余是 `--to <doing|todo|done>` / `--section 7.3.x` / `--write`。 */
function parseArgs(argv) {
  const args = { id: null, to: null, section: null, write: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--write") args.write = true;
    else if (arg === "--to") args.to = argv[++i] ?? null;
    else if (arg === "--section") args.section = argv[++i] ?? null;
    else if (arg.startsWith("--")) throw new Error(`不认识的参数：${arg}`);
    else if (!args.id) args.id = arg;
    else throw new Error(`多出来一个位置参数：${arg}`);
  }
  return args;
}

/**
 * 扫一遍池子：每行记下「它在哪个小节」。
 * 只认 `#### 7.3.x` 底下、行首是 `| <ID> |` 的行 —— 与 `check-plan.mjs` 同一套认法。
 */
function scan(lines) {
  const rows = [];
  let section = null;
  lines.forEach((line, index) => {
    const heading = line.match(/^####\s+(7\.3\.\d+)\b/);
    if (heading) {
      section = SECTIONS[heading[1]] ? heading[1] : null;
      return;
    }
    if (!section) return;
    const id = line.match(ROW_RE);
    if (!id) return;
    rows.push({ id: id[1], section, line: index });
  });
  return rows;
}

/** 目标小节：`--to` 给档位；`todo` 有四类，必须再点一个 `--section`。 */
function resolveTarget(args) {
  if (!args.to) return fail("缺 `--to`（doing / todo / done）");
  if (args.to === "doing") {
    if (args.section)
      return fail("`--to doing` 不接受 `--section`（只有一类）");
    return "7.3.1";
  }
  if (args.to === "done") {
    if (args.section) return fail("`--to done` 不接受 `--section`（只有一类）");
    return "7.3.7";
  }
  if (args.to === "todo") {
    const allowed = ["7.3.2", "7.3.3", "7.3.4", "7.3.5"];
    if (!args.section) {
      return fail(
        "`--to todo` 要再点一类：`--section 7.3.2`（大功能）/ 7.3.3（小功能）/ 7.3.4（工程优化）/ 7.3.5（项目级）",
      );
    }
    if (!allowed.includes(args.section)) {
      return fail(
        `--section ${args.section} 不是未开始那四类之一（${allowed.join(" / ")}）`,
      );
    }
    return args.section;
  }
  return fail(`不认识的 --to ${args.to}（doing / todo / done）`);
}

/** 把一行插到 `section` 的**最后一行池子行之后**（空小节就插在标题下面）。 */
function insertIntoSection(lines, row, section) {
  const heading = lines.findIndex((l) => l.startsWith(`#### ${section}`));
  if (heading < 0) throw new Error(`找不到小节 ${section}`);
  let insertAt = heading + 1;
  for (let i = heading + 1; i < lines.length; i++) {
    if (lines[i].startsWith("#### ")) break;
    if (ROW_RE.test(lines[i])) insertAt = i + 1;
  }
  lines.splice(insertAt, 0, row);
}

function runChecker() {
  try {
    const out = execFileSync(
      process.execPath,
      [join(ROOT, "scripts/check-plan.mjs")],
      {
        encoding: "utf8",
      },
    );
    return { ok: true, out };
  } catch (error) {
    return { ok: false, out: String(error.stdout ?? "") };
  }
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    fail(error.message);
    return;
  }
  if (!args.id) {
    fail("缺 ID", "例：node scripts/plan-move.mjs C96 --to doing");
    return;
  }

  const target = resolveTarget(args);
  if (!target) return;

  const original = readFileSync(PLAN, "utf8");
  const lines = original.split("\n");
  const hits = scan(lines).filter((row) => row.id === args.id);

  if (hits.length === 0) {
    fail(
      `${args.id} 不在任何池子小节里（7.3.1–7.3.5 / 7.3.7）`,
      "先跑 node scripts/check-plan.mjs —— 它会把「行掉到小节外」这类问题一并报出来",
    );
    return;
  }
  if (hits.length > 1) {
    const where = hits
      .map((h) => `PLAN.md:${h.line + 1}（${SECTIONS[h.section].label}）`)
      .join(" / ");
    fail(
      `${args.id} 出现了 ${hits.length} 次：${where}`,
      "先手工删掉多余的，再搬",
    );
    return;
  }

  const [hit] = hits;
  if (hit.section === target) {
    console.log(`✓ ${args.id} 已经住在 ${SECTIONS[target].label} 里，不用搬。`);
    return;
  }

  const row = lines[hit.line];
  const cellCount = row
    .trimEnd()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|").length;
  if (cellCount !== 4) {
    fail(
      `${args.id} 这一行有 ${cellCount} 格（应为 4 格），先修好再搬`,
      "多出来的那格通常是没删干净的旧「状态」",
    );
    return;
  }

  lines.splice(hit.line, 1);
  insertIntoSection(lines, row, target);

  console.log(
    `${args.id}：${SECTIONS[hit.section].label}（PLAN.md:${hit.line + 1}）→ ${SECTIONS[target].label}`,
  );
  console.log(`  第 4 格原样搬走（${row.length} 字符，**一个字都没改**）`);
  if (target === "7.3.7") {
    console.log(
      "  提醒：若这一项是**被别项吸收**的，在第 4 格开头补一句「已并入 C44（跟它，不跟本项）」；" +
        "交付证据也在这里补 —— 那是内容，脚本不代写。",
    );
  }
  if (SECTIONS[target].kind === "todo") {
    console.log(
      "  注意：落点是这一类**末尾**（脚本不认识「它原来排第几个」）—— 顺序有优先级含义时，手工挪一次。",
    );
  }

  if (!args.write) {
    console.log(
      "\n（干跑：没写盘。加 --write 才真搬，搬完自动跑 check-plan 自检）",
    );
    return;
  }

  writeFileSync(PLAN, lines.join("\n"), "utf8");
  const result = runChecker();
  if (!result.ok) {
    writeFileSync(PLAN, original, "utf8");
    console.error("\n✗ 搬完自检没通过，**已回滚**：");
    console.error(result.out.trim());
    process.exitCode = 1;
    return;
  }
  console.log("\n✓ 已搬并落盘；check-plan 自检绿。");
}
main();
