// ============================================================
// PATCH /api/config/skills —— 打开 / 关掉一个技能（写 `SKILL.md` 的 frontmatter）
// ============================================================
// 落点同样是**文件本身**：`disable-model-invocation: true`（2026-12-04 用户拍板）。
// pi-web 做的是同一件事（`lib/skill-frontmatter.ts:54`），而且这个键**别家客户端也认**
// —— 写在 `SKILL.md` 里才是"大家都看得懂的位置"，另开一份状态文件只有我们自己认。
//
// ⚠️ 这个路由是**能写用户家目录的入口**，所以护栏先于功能：
//   1. 只认用户级技能根（`~/.statve/skills` 与 `~/.agents/skills`）底下的文件
//      —— 项目级技能不在本页管理（用户 2026-12-04 定：先只做全局）
//   2. 文件名必须是 `SKILL.md`
//   3. 判定走 `isInside`（会跟软链、按真实位置判）—— 技能根里常有符号链接，
//      字面路径在根里、真实位置在根外的情况是**正常**的（全局技能就是这么装的），
//      所以这里额外允许"字面路径在根内"那一种，但绝不接受"两边都在根外"。
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { config } from "@/lib/config";
import { isInside } from "@/lib/permission/tool-escape";
import { setModelInvocable } from "@/lib/skill/toggle";

export const runtime = "nodejs";

function globalSkillRoots(): string[] {
  return [
    join(config.paths.home, "skills"),
    join(homedir(), ".agents", "skills"),
  ];
}

/** 这个文件在不在允许写的那几个根里 */
function isAllowedSkillFile(skillFile: string): boolean {
  if (basename(skillFile).toLowerCase() !== "skill.md") return false;
  const absolute = resolve(skillFile);
  return globalSkillRoots().some(
    (root) => isInside(root, absolute) || isInside(root, skillFile),
  );
}

export async function PATCH(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体要是 JSON" }, { status: 400 });
  }

  const { skillFile, invocable } = (body ?? {}) as {
    skillFile?: unknown;
    invocable?: unknown;
  };
  if (typeof skillFile !== "string" || skillFile === "") {
    return NextResponse.json(
      { error: "缺 skillFile（那个 SKILL.md 的路径）" },
      { status: 400 },
    );
  }
  if (typeof invocable !== "boolean") {
    return NextResponse.json(
      { error: "invocable 要是 true / false" },
      { status: 400 },
    );
  }
  if (!isAllowedSkillFile(skillFile)) {
    return NextResponse.json(
      {
        error:
          "只能改用户级技能（~/.statve/skills 或 ~/.agents/skills 下的 SKILL.md）",
      },
      { status: 403 },
    );
  }

  const result = setModelInvocable({ skillFile, invocable });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, reason: result.reason },
      { status: result.reason === "write-failed" ? 500 : 409 },
    );
  }

  return NextResponse.json({ ok: true, skillFile, invocable });
}
