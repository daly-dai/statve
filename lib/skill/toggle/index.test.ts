// ============================================================
// lib/skill/toggle/index.test.ts —— 打开 / 关掉一个技能
// ============================================================
// 两条纪律（`AGENTS.md` 11.5 的夹具规则）：
//   · 技能文件用**真实形态**的夹具：`article-writer` 的 `description` 就是块标量
//     （`|`），`find-skills` 的 frontmatter 里本来就有 `disable-model-invocation`
//   · 改完**走真管道回读**：`loadSkills(临时根)` 说 `modelInvocable` 变了，
//     才算这个开关真的生效 —— 只断言文件文本等于"我以为的样子"是不够的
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
import { setModelInvocable } from ".";
import { loadSkills } from "..";

let base = "";
let seq = 0;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "statve-skill-toggle-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** 造一个技能目录（`<root>/<名字>/SKILL.md`），返回 SKILL.md 路径 */
function skill(content: string, name = "demo"): { root: string; file: string } {
  const root = join(base, `root-${seq++}`);
  const dir = join(root, name);
  const file = join(dir, "SKILL.md");
  mkdirp(dir);
  writeFileSync(file, content, "utf8");
  return { root, file };
}

function mkdirp(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

/** 真管道回读：这个技能现在在模型眼里能不能调 */
function modelInvocableOf(root: string): boolean | undefined {
  return loadSkills([root]).skills[0]?.modelInvocable;
}

/** 一份**真实形态**的 SKILL.md：块标量 description + 正文里还提到 + 一个章节标题 */
const BLOCK_SCALAR_SKILL = `---
name: article-writer
description: |
  多风格文章写作。
  支持 5 种风格：深度分析 / 实用指南 / 故事 / 观点 / 简报。
---

# article-writer

正文里**也会提到** \`disable-model-invocation\` 这个词 —— 但它不在 frontmatter 里，
写手不许碰它。
`;

describe("关掉一个技能（invocable = false）", () => {
  it("写进 `disable-model-invocation: true`，**块标量 description 一字不变**，正文也不动", () => {
    // 真实状态：`article-writer` 就长这样（块标量 `|`）。整份重排 YAML 会把它
    // 压成一行 —— 那个坑我们在 lib/skill 的解析里刚踩过。
    const { root, file } = skill(BLOCK_SCALAR_SKILL);
    expect(setModelInvocable({ skillFile: file, invocable: false })).toEqual({
      ok: true,
      changed: true,
    });

    const after = readFileSync(file, "utf8");
    expect(after).toContain("disable-model-invocation: true");
    expect(after).toContain("description: |");
    expect(after).toContain("  支持 5 种风格");
    // 正文里那一句还在（我们只动 frontmatter 块）
    expect(after).toContain("正文里**也会提到**");

    // 真管道回读：模型现在不能自己调它了
    expect(modelInvocableOf(root)).toBe(false);
  });

  it("已经有这个键但值是 `false` ⇒ 原地改成 true（不新增重复键）", () => {
    // 真实状态：作者写过 `disable-model-invocation: false`（明确表态"允许"），
    // 现在用户要关。再插一行同样的键会让 YAML 变成重复键。
    const { root, file } = skill(`---
name: demo
description: 演示
disable-model-invocation: false
---
正文
`);
    expect(setModelInvocable({ skillFile: file, invocable: false }).ok).toBe(
      true,
    );

    const after = readFileSync(file, "utf8");
    expect(after.match(/disable-model-invocation/g)).toHaveLength(1);
    expect(after).toContain("disable-model-invocation: true");
    expect(modelInvocableOf(root)).toBe(false);
  });

  it("没有 frontmatter ⇒ **拒绝**（它本来就不是能加载的技能，写成「已关闭」是假话）", () => {
    // 真实状态：手写的草稿 / 放错目录的说明文档。它连 `loadSkills` 都进不了
    // （缺 description），界面上根本列不出来 —— 所以这条路径只可能来自误调。
    // 新建一段只写这个键也不行：仍然缺 description、仍然加载不了。
    const { root, file } = skill("就是一个说明文档，没有 frontmatter。\n");
    const before = readFileSync(file, "utf8");
    const result = setModelInvocable({ skillFile: file, invocable: false });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe(
      "unsupported-frontmatter",
    );
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(loadSkills([root]).skills).toEqual([]);
  });

  it("CRLF 文件 ⇒ 写进去的也是 CRLF（不把整份文件改成 LF）", () => {
    // 真实状态：Windows 上手写的技能基本都是 CRLF。
    const crlf = "---\r\nname: demo\r\ndescription: 演示\r\n---\r\n正文\r\n";
    const { file } = skill(crlf);
    expect(setModelInvocable({ skillFile: file, invocable: false }).ok).toBe(
      true,
    );

    const after = readFileSync(file, "utf8");
    expect(after).toContain("disable-model-invocation: true\r\n");
    expect(after).not.toContain("\n---\r\n\n");
    // 没有裸 LF（除了 CRLF 里那个）
    expect(after.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("BOM 文件 ⇒ BOM 保住（否则第一行 `---` 认不出来，技能直接加载失败）", () => {
    const { root, file } = skill(
      "\uFEFF---\nname: demo\ndescription: 演示\n---\n正文\n",
    );
    expect(setModelInvocable({ skillFile: file, invocable: false }).ok).toBe(
      true,
    );

    const after = readFileSync(file, "utf8");
    expect(after.startsWith("\uFEFF---")).toBe(true);
    expect(modelInvocableOf(root)).toBe(false);
  });
});

describe("打开一个技能（invocable = true）", () => {
  it("把那一行**整行删掉**（不是改成 false），回读变成可调用", () => {
    // 真实状态：`find-skills` 就是作者自己关的；用户想打开。
    const { root, file } = skill(`---
name: find-skills
description: 发现并安装技能
disable-model-invocation: true
---
正文
`);
    expect(setModelInvocable({ skillFile: file, invocable: true })).toEqual({
      ok: true,
      changed: true,
    });

    const after = readFileSync(file, "utf8");
    expect(after).not.toContain("disable-model-invocation");
    // 其它键与正文都在
    expect(after).toContain("name: find-skills");
    expect(after).toContain("正文");
    expect(modelInvocableOf(root)).toBe(true);
  });

  it("本来就没有这个键 ⇒ 不写盘（changed=false，mtime 不动）", () => {
    const { file } = skill(`---
name: demo
description: 演示
---
正文
`);
    const before = readFileSync(file, "utf8");
    expect(setModelInvocable({ skillFile: file, invocable: true })).toEqual({
      ok: true,
      changed: false,
    });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("没有 frontmatter ⇒ 同样不写（没有键可删 = 已经是开着的）", () => {
    const { file } = skill("只有正文。\n");
    const before = readFileSync(file, "utf8");
    expect(setModelInvocable({ skillFile: file, invocable: true })).toEqual({
      ok: true,
      changed: false,
    });
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

describe("拒绝改的形态（读不懂就不写）", () => {
  it("键带缩进（嵌套在别的键下面）⇒ 拒绝，文件不变", () => {
    // 真实状态：有人把所有键缩进了一层（`metadata:` 那类写法抄来的）。
    // 我们只认顶格键；改一行缩进的键却不知道该缩多少 —— 猜着写就是改坏文件。
    const exotic = `---
  name: demo
  description: 演示
  disable-model-invocation: true
---
正文
`;
    const { file } = skill(exotic);
    const result = setModelInvocable({ skillFile: file, invocable: true });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe(
      "unsupported-frontmatter",
    );
    expect(readFileSync(file, "utf8")).toBe(exotic);
  });

  it("键被引号包着 ⇒ 同样拒绝（那是另一种写法，我们读不到）", () => {
    const exotic = `---
name: demo
description: 演示
"disable-model-invocation": true
---
正文
`;
    const { file } = skill(exotic);
    const result = setModelInvocable({ skillFile: file, invocable: true });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe(
      "unsupported-frontmatter",
    );
  });

  it("文件不存在 ⇒ missing-file（技能刚被删掉 / 换了根）", () => {
    const result = setModelInvocable({
      skillFile: join(base, "never", "SKILL.md"),
      invocable: false,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("missing-file");
  });
});
