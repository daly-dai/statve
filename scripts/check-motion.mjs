#!/usr/bin/env node
/**
 * 动效路线检查（C106 / AGENTS.md 11.11）。
 *
 * 为什么要有它：全局关闭动效只覆盖 CSS（app/globals.css 的 !important 规则）。
 * JS 驱动的动效（rAF / WAAPI / 平滑滚动 / View Transitions）CSS 管不到，
 * 必须走 app/lib/motion 的唯一出口；否则以后页面变多，随手一处
 * `scrollIntoView({ behavior: "smooth" })` 就绕过了开关。
 * 判据从「记得写判断」换成「跑一下就报」（与 check-icons.mjs 同一条路线）。
 *
 * 用法：
 *   node scripts/check-motion.mjs     检查；出现违规 → 退出码 1
 *
 * 判据：`app/**` 里出现下列 API 的文件，必须在对应规则的**例外清单**里。
 * 例外必须按文件名列死（AGENTS.md 11.11 的要求：不许口头豁免）。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * 每个 API 单独一张例外表（不按文件一把全免 —— 同一个文件里换个 API 也不能混过去）。
 * 加例外要改这里，并在理由里写清楚「为什么它不是动画 / 为什么必须绕过唯一出口」。
 */
/** 唯一 JS 动效出口：这个目录下的文件（hook / 弹簧 / 未来 WAAPI）都允许直接用运动 API */
const MOTION_FOLDER = "app/lib/motion/";

const RULES = [
  {
    name: "requestAnimationFrame",
    pattern: /requestAnimationFrame\s*\(/g,
    allowed: new Set([
      // 量弹出面板的位置，不是动画（AGENTS 11.11 目前唯一例外）
      "app/lib/use-input-trigger.ts",
    ]),
    hint: "JS 动效走 app/lib/motion；确属「量位置」的例外先去 AGENTS 11.11 说明，再改本文件",
  },
  {
    name: "element.animate()",
    pattern: /\.animate\s*\(/g,
    allowed: new Set(),
    hint: "Web Animations API 只能在 app/lib/motion 里用；业务组件走唯一出口",
  },
  {
    name: "startViewTransition()",
    pattern: /startViewTransition\s*\(/g,
    allowed: new Set(),
    hint: "View Transitions 只能在 app/lib/motion 里用；业务组件走唯一出口",
  },
  {
    name: 'behavior: "smooth"',
    pattern: /behavior:\s*["']smooth["']/g,
    allowed: new Set(),
    hint: "平滑滚动用 scrollBehaviorOf(readMotionEnv())，别自己判断",
  },
];

/** 递归收 `app/` 下的 ts / tsx */
function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
      continue;
    }
    if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))
      out.push(full);
  }
  return out;
}

function posixPath(file) {
  return relative(ROOT, file).split(sep).join("/");
}

const offenders = [];

for (const file of collectFiles(join(ROOT, "app"))) {
  const rel = posixPath(file);
  const text = readFileSync(file, "utf8");
  for (const rule of RULES) {
    if (rel.startsWith(MOTION_FOLDER) || rule.allowed.has(rel)) continue;
    rule.pattern.lastIndex = 0;
    let match;
    while ((match = rule.pattern.exec(text)) !== null) {
      const line = text.slice(0, match.index).split("\n").length;
      offenders.push({ file: rel, line, rule: rule.name, hint: rule.hint });
    }
  }
}

if (offenders.length === 0) {
  const exceptions = RULES.flatMap((rule) =>
    [...rule.allowed].map((file) => `${rule.name} @ ${file}`),
  );
  console.log(
    `动效路线 ✅（唯一出口 ${MOTION_FOLDER}；额外例外：${exceptions.join(" / ")}）`,
  );
  process.exit(0);
}

console.error(
  "动效路线 ❌ —— 这些位置直接用了 JS 动效 API，但它们不在例外清单里：",
);
for (const o of offenders) {
  console.error(`  · ${o.file}:${o.line}  ${o.rule}`);
  console.error(`      ${o.hint}`);
}
console.error(
  [
    "",
    "怎么办（AGENTS.md 11.11）：",
    "  1. CSS 能做到的（animation / transition / scroll-behavior）就别写 JS 动效",
    "  2. 确实需要 JS 动效 → 走 app/lib/motion（motionAllowed / scrollBehaviorOf）",
    "  3. 真的是「不该跟动效开关绑定」的东西 → 先改 AGENTS.md 11.11 的例外清单，再改本文件",
  ].join("\n"),
);
process.exit(1);
