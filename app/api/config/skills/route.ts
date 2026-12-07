// ============================================================
// PATCH /api/config/skills —— 开 / 关一个技能（写 **SKILL.md 的那一行**）
// ============================================================
// 语义（2026-12-07 第 3 次改判，来龙去脉见 `c77-c80-config-dialog.md` ⑨）：
//   · 关掉 = 在 `SKILL.md` 写 `disable-model-invocation: true` ⇒ **AI 不许自己读**
//   · 打开 = 删掉那一行 ⇒ AI 可以自己选
//   · 两种情况下 `/` 菜单里它都还在、手打 `/名称` 都照常能用 —— 那是**你自己**叫它
//
// 为什么改作者的文件、而不是另存一本账：这个键的语义恰好就是用户要的那件事
// （「只要 ai 别乱读取就好了」），而且别家 harness（DSH / pi / Claude Code）都认它。
// 依据 pi-web 的 `app/api/skills/route.ts:56`。代价（技能更新会覆盖开关）记在详案 9.12。
//
// 入参按**名字**（不是路径）：名字必须真的在用户级技能根里 —— 否则这条接口就成了
// "随便给个名字就往文件里写"的入口。**所以我们不要路径白名单**（pi-web 要，是因为
// 它收 `filePath`；我们只收名字，路径从自己的扫描结果里拿，外部塞不进来）。
//
// 三道闸，任何一道不过都**不碰文件**：
//   ① 名字必须来自 `loadSkills` 的结果（否则 404）
//   ② `parseFrontmatter` 必须能读（否则 400：坏文件）
//   ③ 写完必须能用**同一把尺**读回来（否则 500：编辑器与加载器分叉了）
// ============================================================

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { config } from "@/lib/config";
import { loadSkills, parseFrontmatter, SKILL_FILE } from "@/lib/skill";
import { setDisableModelInvocation } from "@/lib/skill/frontmatter";

export const runtime = "nodejs";

const DISABLE_KEY = "disable-model-invocation";

function globalSkillRoots(): string[] {
  return [
    join(config.paths.home, "skills"),
    join(homedir(), ".agents", "skills"),
  ];
}

/**
 * 文件里的状态是不是我们要的。
 *
 * 判据与加载器**同一把尺**（`parseFrontmatter` + `=== "true"`）—— 自检若自己再写
 * 一套正则，就成了"两个尺子互相证明"，等于没测。
 */
function matchesState(content: string, enabled: boolean): boolean {
  const parsed = parseFrontmatter(content);
  if (!parsed) return false;
  return (parsed.fields.get(DISABLE_KEY) === "true") === !enabled;
}

/**
 * 同目录原子写。
 *
 * ⚠️ 临时文件必须落在**同一目录**：跨盘 rename 会失败（EXDEV）。失败时要把临时文件
 * 删干净 —— 留一个 `.123.skill-md.tmp` 在技能目录里会被 `collectFiles` 当成资源列给模型。
 */
function writeAtomically(filePath: string, content: string): void {
  const temp = join(dirname(filePath), `.${process.pid}.skill-md.tmp`);
  try {
    writeFileSync(temp, content, "utf8");
    renameSync(temp, filePath);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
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

  // 闸 ①：名字必须真的在**用户级**技能根里（这一页只管全局，项目级不归它）
  const skill = loadSkills(globalSkillRoots()).skills.find(
    (item) => item.name === name,
  );
  if (!skill) {
    return NextResponse.json(
      { error: `用户级技能里没有叫「${name}」的（可能已被删掉或改名）` },
      { status: 404 },
    );
  }

  const filePath = join(skill.baseDir, SKILL_FILE);

  // 闸 ②：读得到 + frontmatter 合法 —— 坏文件交给用户自己修，我们不猜
  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch (error) {
    return NextResponse.json(
      { error: `读 ${filePath} 失败：${errorMessage(error)}` },
      { status: 500 },
    );
  }
  if (!parseFrontmatter(content)) {
    return NextResponse.json(
      {
        error: `${filePath} 的 frontmatter 不合法（应以 --- 开始、以 --- 结束），先去修文件再拨`,
      },
      { status: 400 },
    );
  }

  // 算：失败一律是"不敢改"（换行不统一 / 键名带引号 / 没闭合），不是"改了一半"
  let next: string;
  try {
    next = setDisableModelInvocation(content, !enabled);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }

  // 已经是要的状态 ⇒ 不写盘（mtime 不动，避免无意义的重载）
  if (next === content) {
    return NextResponse.json({ ok: true, name, enabled, changed: false });
  }

  try {
    writeAtomically(filePath, next);
  } catch (error) {
    return NextResponse.json(
      { error: `写 ${filePath} 失败：${errorMessage(error)}` },
      { status: 500 },
    );
  }

  // 闸 ③：写后自检
  if (!matchesState(readFileSync(filePath, "utf8"), enabled)) {
    return NextResponse.json(
      {
        error: `写 ${filePath} 之后读回来对不上（编辑器与加载器分叉），请把文件改回去并报这个 bug`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, name, enabled, changed: true });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
