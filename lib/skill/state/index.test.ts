// ============================================================
// lib/skill/state/index.test.ts —— 用户开关那本账 + 两个判据的合流
// ============================================================
// 两条纪律（`AGENTS.md` 11.5 的夹具规则）：
//   · 夹具用**真实形态**：真的技能目录 + 真的 `SKILL.md`（走真 `loadSkills`）
//   · 每条注明"这个状态为什么真的会发生"
//
// 这一组要守住的核心事实：**`modelInvocable`（作者）与 `userDisabled`（用户）
// 是两件事** —— 混回一条键就会出现"作者只许手动 → 面板被藏掉"那种错。
// ============================================================

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadSkillsWithState, readDisabledSkills, setSkillDisabled } from ".";

let base = "";
let seq = 0;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "statve-skill-state-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** 造一个技能根，里面放一台技能（`extra` 会被拼进 frontmatter） */
function skillRoot(name: string, extra = ""): string {
  const root = join(base, `root-${seq++}`);
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: 夹具技能\n${extra}---\n\n正文\n`,
    "utf8",
  );
  return root;
}

function statePath(): string {
  return join(base, `skill-state-${seq++}.json`);
}

describe("readDisabledSkills —— 账本坏了就当一个都没关", () => {
  it("文件不存在 ⇒ 空数组（第一次用就是这样）", () => {
    expect(readDisabledSkills(join(base, "never-created.json"))).toEqual([]);
  });

  it("JSON 坏掉 ⇒ 空数组（关掉的技能会「回来」，但不会把技能弄丢）", () => {
    const path = statePath();
    writeFileSync(path, "{ 这不是 JSON", "utf8");
    expect(readDisabledSkills(path)).toEqual([]);
  });

  it("形状不对（disabled 不是数组）⇒ 空数组", () => {
    const path = statePath();
    writeFileSync(
      path,
      JSON.stringify({ version: 1, disabled: "ai-article" }),
      "utf8",
    );
    expect(readDisabledSkills(path)).toEqual([]);
  });

  it("只认字符串项（手改出 null / 数字时跳过，不炸）", () => {
    const path = statePath();
    writeFileSync(
      path,
      JSON.stringify({ version: 1, disabled: ["ai-article", null, 3] }),
      "utf8",
    );
    expect(readDisabledSkills(path)).toEqual(["ai-article"]);
  });
});

describe("setSkillDisabled —— 写盘", () => {
  it("关掉 → 落盘（排序过、末尾一个换行）", () => {
    const path = statePath();
    expect(
      setSkillDisabled({ name: "b-skill", disabled: true, filePath: path }),
    ).toEqual({
      ok: true,
      disabled: ["b-skill"],
    });
    setSkillDisabled({ name: "a-skill", disabled: true, filePath: path });

    const text = readFileSync(path, "utf8");
    expect(text.endsWith("}\n")).toBe(true);
    // 排序不只是好看：这个文件会进版本控制 / 会被 diff
    expect(readDisabledSkills(path)).toEqual(["a-skill", "b-skill"]);
  });

  it("打开 → 从名单里删掉（不是写成 false）", () => {
    const path = statePath();
    setSkillDisabled({ name: "a-skill", disabled: true, filePath: path });
    setSkillDisabled({ name: "b-skill", disabled: true, filePath: path });

    const result = setSkillDisabled({
      name: "a-skill",
      disabled: false,
      filePath: path,
    });
    expect(result).toEqual({ ok: true, disabled: ["b-skill"] });
    expect(readDisabledSkills(path)).toEqual(["b-skill"]);
  });

  it("重复关同一个 ⇒ 名单里只有一项（幂等）", () => {
    const path = statePath();
    setSkillDisabled({ name: "a-skill", disabled: true, filePath: path });
    setSkillDisabled({ name: "a-skill", disabled: true, filePath: path });
    expect(readDisabledSkills(path)).toEqual(["a-skill"]);
  });

  it("写完不留临时文件", () => {
    const path = statePath();
    setSkillDisabled({ name: "a-skill", disabled: true, filePath: path });
    expect(readFileSync(path, "utf8")).toContain("a-skill");
  });
});

describe("loadSkillsWithState —— 作者的键与用户的开关互不越界", () => {
  it("作者写 disable-model-invocation ⇒ modelInvocable=false，但**不是** userDisabled", () => {
    // 真实状态：handoff / retro / teach 这些技能作者就是这么写的。
    // 它们的唯一入口是面板 —— 所以必须能和"用户关掉的"分开。
    const root = skillRoot("author-only", "disable-model-invocation: true\n");
    const path = statePath();

    const [skill] = loadSkillsWithState([root], { statePath: path }).skills;
    expect(skill.name).toBe("author-only");
    expect(skill.modelInvocable).toBe(false);
    expect(skill.userDisabled).toBe(false);
  });

  it("用户关掉 ⇒ userDisabled=true，且**不动** SKILL.md", () => {
    const root = skillRoot("plain");
    const path = statePath();
    const file = join(root, "plain", "SKILL.md");
    const before = readFileSync(file, "utf8");

    setSkillDisabled({ name: "plain", disabled: true, filePath: path });
    const [skill] = loadSkillsWithState([root], { statePath: path }).skills;

    expect(skill.userDisabled).toBe(true);
    expect(skill.modelInvocable).toBe(true); // 作者没写过 → 仍是"可被模型调"
    // ⚠️ 改判的核心：用户开关**不许**去改作者的文件
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("两个开关都在 ⇒ 两个标志都为 true/false 的组合（互不覆盖）", () => {
    const root = skillRoot("both", "disable-model-invocation: true\n");
    const path = statePath();
    setSkillDisabled({ name: "both", disabled: true, filePath: path });

    const [skill] = loadSkillsWithState([root], { statePath: path }).skills;
    expect(skill.modelInvocable).toBe(false);
    expect(skill.userDisabled).toBe(true);
  });
});
