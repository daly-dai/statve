#!/usr/bin/env node
/**
 * 图标路线检查（C63 / AGENTS.md 11.10）。
 *
 * 为什么要有它：2026-11-18 实测 `app/` 下有 13 个内联 `<svg>` 散在 8 个文件、
 * **6 种网格 × 9 种线宽** —— 收编一次不难，难的是**它不会再长回来**。
 * 所以判据从"记得别写"换成"跑一下就报"（与 `scripts/check-plan.mjs` 同一条路线）。
 *
 * 用法：
 *   node scripts/check-icons.mjs     检查；出现违规 → 退出码 1
 *
 * 判据只有一条：`app/**` 里出现 `<svg` 的文件，必须在下面的**例外清单**里。
 * 例外必须**按文件名列死**（AGENTS.md 11.10 的要求：不许口头豁免）。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * 允许出现 `<svg>` 的文件 —— 只有这三个，加第四个要改 AGENTS.md 11.10。
 * 用 POSIX 风格写（Windows 上跑也一致）。
 */
const ALLOWED = new Set([
  // 新家：11 个图标组件 + 规格都在这
  "app/components/ui/icons/index.tsx",
  // 数据可视化圆环：它不是图标（strokeDasharray 按百分比画）
  "app/components/context-meter/index.tsx",
  // 品牌标记 PenMark：属"身份"不属"操作符"
  "app/components/nameplate/index.tsx",
]);

/** 递归收 `app/` 下的 tsx（图标只可能写在 JSX 里；ts 里出现 `<svg` 也是违规） */
function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
      continue;
    }
    if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts"))
      out.push(full);
  }
  return out;
}

function posixPath(file) {
  return relative(ROOT, file).split(sep).join("/");
}

const offenders = [];
for (const file of collectFiles(join(ROOT, "app"))) {
  const text = readFileSync(file, "utf8");
  if (!text.includes("<svg")) continue;
  if (ALLOWED.has(posixPath(file))) continue;
  offenders.push(posixPath(file));
}

if (offenders.length === 0) {
  console.log(
    `图标路线 ✅（例外 ${ALLOWED.size} 处：${[...ALLOWED].join(" / ")}）`,
  );
  process.exit(0);
}

console.error(
  "图标路线 ❌ —— 这些文件里写了内联 <svg>，但它们不在例外清单里：",
);
for (const file of offenders) console.error(`  · ${file}`);
console.error(
  [
    "",
    "怎么办（AGENTS.md 11.10）：",
    "  1. 从 lucide 抄路径（`npm pack lucide-static@<版本>` 解包，照包内实际文件名）",
    "  2. 加进 `app/components/ui/icons/index.tsx`，导出 <XxxIcon size>",
    "  3. 业务组件改成 import，删掉原来那段内联 svg",
    "  4. 真的是「不该跟图标规格绑定」的东西 → 先改 AGENTS.md 11.10 的例外清单，再改本文件",
  ].join("\n"),
);
process.exit(1);
