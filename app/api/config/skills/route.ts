// ============================================================
// PATCH /api/config/skills —— 关掉 / 打开一个技能（写**我们自己的账**）
// ============================================================
// ⚠️ 2026-12-04 改判：这里**不再改 `SKILL.md`**，只写
// `<数据根>/skill-state.json` 的 `disabled` 名单。
//
// 为什么改：`SKILL.md` 里的 `disable-model-invocation` 是**作者**的意愿
// （"只许手动、不许模型自己喊"）；用户按的开关是另一件事（"我不要它了"）。
// 两种意图共用一个键，结果两边都错（用户原话：「我们要过滤的是**我们自己
// 禁用的** skill」）。所以：作者的键我们只读，用户的开关记在我们自己的账上。
//
// 判据（三处一致，改一处就要三处一起看）：
//   · 提示词目录（`buildSkillCatalog`）—— 两种都滤
//   · `/` 面板（`commandCatalog`）      —— **只滤用户关的**（作者那种要留手动入口）
//   · `skill` 工具与手打 `/名字`         —— 两种都拒
//
// 入参按**名字**（不是路径）：账本里存的就是名字，而全局技能名唯一。
// 名字必须真的在用户级技能根里 —— 否则这条接口就成了"随便往账本里塞名字"的入口。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { homedir } from "node:os";
import { join } from "node:path";
import { config } from "@/lib/config";
import { loadSkillsWithState, setSkillDisabled } from "@/lib/skill/state";

export const runtime = "nodejs";

function globalSkillRoots(): string[] {
  return [
    join(config.paths.home, "skills"),
    join(homedir(), ".agents", "skills"),
  ];
}

export async function PATCH(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体要是 JSON" }, { status: 400 });
  }

  const { name, enabled } = (body ?? {}) as {
    name?: unknown;
    enabled?: unknown;
  };
  if (typeof name !== "string" || name === "") {
    return NextResponse.json(
      { error: "缺 name（技能名，就是它的目录名）" },
      { status: 400 },
    );
  }
  if (typeof enabled !== "boolean") {
    return NextResponse.json(
      { error: "enabled 要是 true / false" },
      { status: 400 },
    );
  }

  // 名字必须真的在**用户级**技能根里（这一页只管全局，项目级不归它）
  const known = loadSkillsWithState(globalSkillRoots()).skills.some(
    (skill) => skill.name === name,
  );
  if (!known) {
    return NextResponse.json(
      { error: `用户级技能里没有叫「${name}」的（可能已被删掉或改名）` },
      { status: 404 },
    );
  }

  const result = setSkillDisabled({ name, disabled: !enabled });
  if (!result.ok) {
    return NextResponse.json({ error: result.message }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    name,
    enabled,
    disabled: result.disabled,
  });
}
