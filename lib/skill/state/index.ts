// ============================================================
// lib/skill/state —— **用户**关掉了哪些技能（我们自己的一本账）
// ============================================================
// 为什么需要它，而不是复用 `SKILL.md` 的 `disable-model-invocation`（2026-12-04 改判）：
//
//   那个键是**作者**写的意愿 ——「只许手动、不许模型自己喊」。
//   而用户在配置弹框里按的是一个**产品开关** ——「我不要这个技能了」。
//   两种意图不一样，共用一个键就必然两边都错：
//     · 作者写了键的技能（handoff / retro / teach …）被我们从面板藏掉
//       ⇒ 它们唯一的手动入口也没了（用户原话：「我想用这几个 skill 咋办 面板上也没有」）
//     · 用户关掉的技能又没法真正关死（那个键管不到手动触发）
//
// 所以：**用户开关记在这里**（`<数据根>/skill-state.json`），`SKILL.md` 的那个键
// 只归作者，我们只读不写。判据也就分成两条：
//   · `Skill.modelInvocable === false` ⇒ 模型不许自动用；**面板照列**（手动入口）
//   · `Skill.userDisabled === true`    ⇒ 四处全关：提示词 · 面板 · `skill` 工具 · 手打 `/名字`
//
// 为什么不放进 `mcp.json` 那种"状态住它自己的文件"：技能没有"自己的配置文件"，
// `SKILL.md` 是作者的地盘 —— 我们只在旁边的数据根里记一笔，谁的账谁记。
// ============================================================

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { config } from "../../config";
import { loadSkills, type LoadSkillsResult } from "..";

/** 状态文件的位置：`<数据根>/skill-state.json`（与 `mcp.json` 同一层） */
export function defaultSkillStatePath(): string {
  return join(config.paths.home, "skill-state.json");
}

type SkillState = {
  version: 1;
  /** 被用户关掉的技能名（全局技能按名字唯一，够用） */
  disabled: string[];
};

/**
 * 读"用户关掉了哪些"。
 *
 * 文件不存在 / JSON 坏 / 形状不对 ⇒ **当成一个都没关**（退回默认）
 * —— 这本账坏了最多是"关掉的又回来了"，不会把技能弄丢。
 */
export function readDisabledSkills(
  filePath = defaultSkillStatePath(),
): string[] {
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return [];
    const disabled = (parsed as { disabled?: unknown }).disabled;
    if (!Array.isArray(disabled)) return [];
    return disabled.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

/**
 * 关掉 / 打开一个技能。返回新的完整清单（调用方拿它回读用）。
 *
 * 写盘走"临时文件 + rename"：半截 JSON 会让下次读到 `EMPTY`，
 * 用户会看到"我关掉的全回来了"这种莫名其妙的状态。
 */
export function setSkillDisabled(input: {
  name: string;
  disabled: boolean;
  filePath?: string;
}): { ok: true; disabled: string[] } | { ok: false; message: string } {
  const filePath = input.filePath ?? defaultSkillStatePath();
  const current = new Set(readDisabledSkills(filePath));

  if (input.disabled) current.add(input.name);
  else current.delete(input.name);

  const next: SkillState = {
    version: 1,
    disabled: [...current].sort((left, right) => left.localeCompare(right)),
  };

  const temp = join(dirname(filePath), `.skill-state.json.tmp-${process.pid}`);
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    renameSync(temp, filePath);
    return { ok: true, disabled: next.disabled };
  } catch (error) {
    return {
      ok: false,
      message: `写 ${filePath} 失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * 扫技能根 + 合上"用户关掉了哪些"——**生产侧的统一入口**。
 *
 * 走它而不是裸 `loadSkills`：否则每个调用点都要自己读一次状态文件，
 * 迟早有一处忘了读，于是"关掉的技能在某条路上又出现"。
 */
export function loadSkillsWithState(
  roots: string[],
  options?: { statePath?: string },
): LoadSkillsResult {
  return loadSkills(roots, {
    disabledByUser: readDisabledSkills(options?.statePath),
  });
}
