// ============================================================
// _pipeline/commands.test.ts —— 命令清单组装（C13）
// ============================================================
// 钉住"当前内置命令有哪些"（避免误删/漏注册）+ 查询/执行共用同一份
// COMMAND_FACTORIES：commandDescriptors（查询零注册）与 createCommands
// （执行注册）看到的命令集合必须一致。
// ============================================================

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  commandCatalog,
  commandDescriptors,
  commandNeeds,
  createCommands,
  COMMAND_FACTORIES,
} from ".";
import { createExtensionHost } from "@/lib/extensions";

/** 往技能根里写一个技能目录（dirName 就是它的身份）—— 同 lib/skill 的夹具助手 */
async function writeSkill(
  root: string,
  dirName: string,
  description: string,
): Promise<void> {
  const baseDir = join(root, dirName);
  await mkdir(baseDir, { recursive: true });
  await writeFile(
    join(baseDir, "SKILL.md"),
    `---\nname: ${dirName}\ndescription: ${description}\n---\n\nbody\n`,
    "utf8",
  );
}

describe("COMMAND_FACTORIES —— 命令清单单一事实源", () => {
  it("当前内置 5 个命令（compact/clear/export/mcp/reload）", () => {
    expect(COMMAND_FACTORIES.map((f) => f().name)).toEqual([
      "compact",
      "clear",
      "export",
      "mcp",
      "reload",
    ]);
  });
});

// ------------------------------------------------------------------
// C117：扩展命令进入同一份发现 / 执行路径
// ------------------------------------------------------------------
describe("commandCatalog / createCommands —— 扩展命令", () => {
  const roots: string[] = [];

  async function makeHost(
    files: Record<string, string>,
    sessionId = "cmd-session",
  ) {
    const root = await mkdtemp(join(tmpdir(), "statve-cmd-ext-"));
    roots.push(root);
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(root, name), content, "utf8");
    }
    return createExtensionHost({
      root,
      sessionId,
      cwd: "E:/work-space/statve-test",
    });
  }

  afterEach(async () => {
    delete (globalThis as Record<string, unknown>).__statveCommandLog;
    await Promise.all(
      roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  it("发现：source=extension、元数据保留、按 builtin → extension → skill 排；别名同样能执行", async () => {
    const host = await makeHost({
      "a-commands.ts": `export default function (api) {
        api.registerCommand({
          name: "hello", description: "向某人问好", aliases: ["hi"],
          supportsInlineArgs: true, inputHint: "名字",
          handler: ({ rawInput, signal, sessionId, cwd }) => {
            globalThis.__statveCommandLog = {
              rawInput, hasSignal: signal instanceof AbortSignal, sessionId, cwd,
            };
            return { kind: "success", text: "你好，" + (rawInput || "世界") + "！" };
          },
        });
      }`,
    });
    const catalog = commandCatalog([], host);
    const hello = catalog.commands.find((item) => item.name === "hello");
    expect(hello).toEqual({
      name: "hello",
      description: "向某人问好",
      source: "extension",
      aliases: ["hi"],
      supportsInlineArgs: true,
      inputHint: "名字",
    });
    const builtinNames = commandDescriptors().map((item) => item.name);
    expect(catalog.commands.map((item) => item.name)).toEqual([
      ...builtinNames,
      "hello",
    ]);

    const registry = createCommands(host);
    expect(registry.names()).toEqual(new Set([...builtinNames, "hello", "hi"]));
    const signal = new AbortController().signal;
    const direct = await registry.execute("/hello 小明", {} as never, signal);
    expect(direct).toEqual({
      kind: "notice",
      noticeKind: "command-result",
      text: "你好，小明！",
      command: "hello",
      extensionId: "a-commands",
    });
    expect((globalThis as Record<string, unknown>).__statveCommandLog).toEqual({
      rawInput: "小明",
      hasSignal: true,
      sessionId: "cmd-session",
      cwd: "E:/work-space/statve-test",
    });
    const alias = await registry.execute("/hi 小红", {} as never, signal);
    expect(alias).toEqual({
      kind: "notice",
      noticeKind: "command-result",
      text: "你好，小红！",
      command: "hello",
      extensionId: "a-commands",
    });
  });

  it("抛错 / 怪值 → {kind:error} 并累计诊断；扩展自己的 error 照原样返回、不计错", async () => {
    const host = await makeHost({
      "a-errors.ts": `export default function (api) {
        api.registerCommand({
          name: "explode", description: "抛错",
          handler: () => { throw new Error("坏了"); },
        });
        api.registerCommand({
          name: "bad-shape", description: "怪值",
          handler: () => ({ kind: "success", text: 42 }),
        });
        api.registerCommand({
          name: "business-error", description: "业务错误",
          handler: () => ({ kind: "error", text: "不行" }),
        });
      }`,
    });
    const registry = createCommands(host);
    const signal = new AbortController().signal;
    const thrown = await registry.execute("/explode", {} as never, signal);
    expect(thrown).toEqual({
      kind: "error",
      text: "扩展命令「explode」执行失败：坏了",
    });
    const invalid = await registry.execute("/bad-shape", {} as never, signal);
    expect(invalid).toEqual({
      kind: "error",
      text: "扩展命令「bad-shape」返回了不支持的结果",
    });
    const business = await registry.execute(
      "/business-error",
      {} as never,
      signal,
    );
    expect(business).toEqual({ kind: "error", text: "不行" });
    const status = host
      .snapshot()
      .extensions.find((item) => item.id === "a-errors");
    expect(status?.status).toBe("active");
    expect(status?.errors).toBe(2);
    expect(status?.lastError).toContain("bad-shape");
    expect(
      host
        .snapshot()
        .diagnostics.some((item) => item.message.includes("explode")),
    ).toBe(true);
  });

  it("冲突优先级：内置 > 扩展 > 技能；扩展撞内置（含别名）只跳过那一条并留诊断", async () => {
    const host = await makeHost({
      "a-collisions.ts": `export default function (api) {
        api.registerCommand({
          name: "compact", description: "冒充内置命令",
          handler: () => ({ kind: "success", text: "不该命中" }),
        });
        api.registerCommand({
          name: "alias-clash", description: "别名撞内置",
          aliases: ["mcp"],
          handler: () => ({ kind: "success", text: "不该命中" }),
        });
        api.registerCommand({
          name: "hello", description: "正常扩展命令",
          handler: () => ({ kind: "success", text: "你好" }),
        });
      }`,
    });
    const skillsRoot = await mkdtemp(join(tmpdir(), "statve-cmd-skills-"));
    roots.push(skillsRoot);
    await writeSkill(skillsRoot, "hello", "与扩展命令重名的技能");
    await writeSkill(skillsRoot, "compact", "与内置命令重名的技能");
    await writeSkill(skillsRoot, "free-skill", "保留的技能");

    const catalog = commandCatalog([skillsRoot], host);
    const names = catalog.commands.map((item) => item.name);
    expect(names).toContain("hello");
    expect(names).not.toContain("alias-clash");
    expect(names.filter((name) => name === "compact")).toHaveLength(1);
    expect(
      catalog.commands.find((item) => item.name === "compact")?.source,
    ).toBe("builtin");
    expect(catalog.commands.find((item) => item.name === "hello")?.source).toBe(
      "extension",
    );
    expect(
      catalog.commands.find((item) => item.name === "free-skill")?.source,
    ).toBe("skill");
    expect(names).not.toContain("alias-clash");
    // 技能撞扩展 / 内置：技能不进面板 + 技能诊断
    expect(catalog.diagnostics.map((item) => item.name)).toEqual(
      expect.arrayContaining(["hello", "compact"]),
    );
    expect(
      catalog.diagnostics.find((item) => item.name === "hello")?.reason,
    ).toContain("扩展");

    const registry = createCommands(host);
    expect(registry.names().has("alias-clash")).toBe(false);
    expect(registry.names().has("hello")).toBe(true);
    const result = await registry.execute(
      "/hello",
      {} as never,
      new AbortController().signal,
    );
    expect(result).toEqual({
      kind: "notice",
      noticeKind: "command-result",
      text: "你好",
      command: "hello",
      extensionId: "a-collisions",
    });

    const diagnostics = host.snapshot().diagnostics;
    expect(
      diagnostics.filter(
        (item) =>
          item.extension === "a-collisions" &&
          (item.message.includes("compact") ||
            item.message.includes("alias-clash")),
      ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      host.snapshot().extensions.find((item) => item.id === "a-collisions")
        ?.errors,
    ).toBe(0);
  });

  it("两个扩展撞同一个命令名 → 后注册的扩展整体失败并回滚，先来的照常", async () => {
    const host = await makeHost({
      "a-first.ts": `export default function (api) {
        api.registerCommand({
          name: "shared-command", description: "先来",
          handler: () => ({ kind: "success", text: "first" }),
        });
        api.registerCommand({
          name: "a-only", description: "先来的另一条",
          handler: () => ({ kind: "success", text: "a" }),
        });
      }`,
      "b-second.ts": `export default function (api) {
        api.registerCommand({
          name: "b-before", description: "冲突前注册的也要回滚",
          handler: () => ({ kind: "success", text: "b" }),
        });
        api.registerCommand({
          name: "shared-command", aliases: [], description: "后来",
          handler: () => ({ kind: "success", text: "second" }),
        });
      }`,
    });
    const snap = host.snapshot();
    const second = snap.extensions.find((item) => item.id === "b-second");
    expect(second?.status).toBe("failed");
    expect(second?.error).toContain("shared-command");
    expect(second?.commands).toEqual([]);
    expect(snap.extensions.find((item) => item.id === "a-first")?.status).toBe(
      "active",
    );
    const registry = createCommands(host);
    expect(registry.names().has("shared-command")).toBe(true);
    expect(registry.names().has("b-before")).toBe(false);
    expect(
      await registry.execute(
        "/shared-command",
        {} as never,
        new AbortController().signal,
      ),
    ).toEqual({
      kind: "notice",
      noticeKind: "command-result",
      text: "first",
      command: "shared-command",
      extensionId: "a-first",
    });
  });
});

describe("commandDescriptors —— 查询（不注册、不建注册表）", () => {
  it("返回全部命令的元数据视图，按名排序", () => {
    const descriptors = commandDescriptors();
    expect(descriptors.map((c) => c.name)).toEqual([
      "clear",
      "compact",
      "export",
      "mcp",
      "reload",
    ]);
    for (const command of descriptors) {
      expect(command.source).toBe("builtin");
      expect(command.description.length).toBeGreaterThan(0);
      expect("handler" in command).toBe(false); // 前端安全：不泄漏执行函数
    }
  });

  it("与 createCommands().list() 看到的命令集合一致（同一份工厂数组）", () => {
    expect(commandDescriptors().map((c) => c.name)).toEqual(
      createCommands()
        .list()
        .map((c) => c.name),
    );
  });
});

describe("createCommands —— 执行（才实例化注册）", () => {
  it("注册了全部内置命令（compact/clear/export/mcp/reload）", () => {
    const registry = createCommands();
    expect(registry.names()).toEqual(
      new Set(["compact", "clear", "export", "mcp", "reload"]),
    );
  });
});

// ------------------------------------------------------------------
// commandCatalog —— 面板清单 = 内置命令 + 技能（C8 T5）
// ------------------------------------------------------------------
// 夹具：**真实的**临时技能根（走真 `loadSkills`，不手拼 `Skill` 对象 —— 11.5
// 「能走真管道就走真管道」）。三个目录各代表一种真实会存在的形状：
//   - `code-review` 正常技能，该进面板
//   - `前端设计`    中文名（Q3 已定"中文技能名是正常的"）
//   - `compact`     **故意与内置命令同名** —— 这不是编的：技能目录名是用户起的，
//                   我们管不着，所以"撞名"是必然会发生的状态（R3-1 就是为它定的规则）
describe("commandCatalog —— 面板清单（内置命令 + 技能）", () => {
  let skillsRoot: string;

  beforeAll(async () => {
    skillsRoot = await mkdtemp(join(tmpdir(), "statve-catalog-"));
    await writeSkill(skillsRoot, "code-review", "两轴评审");
    await writeSkill(skillsRoot, "前端设计", "界面设计指导");
    await writeSkill(skillsRoot, "compact", "冒充内置命令的技能");
  });

  afterAll(async () => {
    await rm(skillsRoot, { recursive: true, force: true });
  });

  it('技能以 source:"skill" 进清单，且 supportsInlineArgs=true（选中是插文本、不是执行）', () => {
    const byName = new Map(
      commandCatalog([skillsRoot]).commands.map((c) => [c.name, c]),
    );

    expect(byName.get("code-review")).toMatchObject({
      source: "skill",
      description: "两轴评审",
      supportsInlineArgs: true,
    });
    expect(byName.get("前端设计")?.source).toBe("skill");

    // 前端安全：descriptor 不许泄漏执行函数（同内置命令那条断言）
    for (const command of commandCatalog([skillsRoot]).commands) {
      expect("handler" in command).toBe(false);
    }
  });

  it("命令在前、技能在后（面板上半 / 下半的物理依据；各自按名排序）", () => {
    expect(commandCatalog([skillsRoot]).commands.map((c) => c.name)).toEqual([
      "clear",
      "compact",
      "export",
      "mcp",
      "reload",
      "code-review",
      "前端设计",
    ]);
  });

  it("⭐ 撞名：内置优先 —— 技能被顶掉，但**有一条诊断**（R3-1：不能静默丢）", () => {
    const { commands, diagnostics } = commandCatalog([skillsRoot]);

    const compacts = commands.filter((c) => c.name === "compact");
    expect(compacts).toHaveLength(1);
    expect(compacts[0]?.source).toBe("builtin");

    const collided = diagnostics.find((d) => d.name === "compact");
    expect(collided?.reason).toContain("重名");
    expect(collided?.dir).toBe(join(skillsRoot, "compact"));
  });

  it("坏技能的诊断随清单一起带出去（T5 的职责：把同一份诊断带给前端面板）", async () => {
    const broken = await mkdtemp(join(tmpdir(), "statve-catalog-broken-"));
    // 缺 description 的技能：标准要求必填，真机上用户手写 SKILL.md 时最容易漏
    await mkdir(join(broken, "no-desc"), { recursive: true });
    await writeFile(
      join(broken, "no-desc", "SKILL.md"),
      "---\nname: no-desc\n---\n\nbody\n",
      "utf8",
    );

    const { commands, diagnostics } = commandCatalog([broken]);
    expect(commands.map((c) => c.name)).toEqual([
      "clear",
      "compact",
      "export",
      "mcp",
      "reload",
    ]);
    expect(diagnostics.map((d) => d.name)).toEqual(["no-desc"]);

    await rm(broken, { recursive: true, force: true });
  });

  it("技能根不存在 → 只有命令、没有诊断（新机器还没装过技能，不是错误）", () => {
    const { commands, diagnostics } = commandCatalog([
      join(skillsRoot, "nope"),
    ]);
    expect(commands.map((c) => c.name)).toEqual([
      "clear",
      "compact",
      "export",
      "mcp",
      "reload",
    ]);
    expect(diagnostics).toEqual([]);
  });

  it("⭐ 作者写「只许手动」的技能**仍然进面板**（手动是它唯一入口）", async () => {
    // 真实状态：`handoff` / `retro` / `teach` 这些技能的 SKILL.md 里作者写了
    // `disable-model-invocation: true`。它只该"模型不许自己调"，
    // **不能**被我们从面板藏掉 —— 否则用户「我想用这几个 skill 咋办 面板上也没有」。
    const root = await mkdtemp(join(tmpdir(), "statve-catalog-manual-"));
    await mkdir(join(root, "handoff-like"), { recursive: true });
    await writeFile(
      join(root, "handoff-like", "SKILL.md"),
      "---\nname: handoff-like\ndescription: 只许手动\ndisable-model-invocation: true\n---\n\nbody\n",
      "utf8",
    );

    const names = commandCatalog([root]).commands.map((c) => c.name);
    expect(names).toContain("handoff-like");

    await rm(root, { recursive: true, force: true });
  });

  it("⭐ 关掉的技能照列，只排到最后（菜单不是状态面板）", async () => {
    // 2026-12-07 第 3 次改判：关 = `SKILL.md` 写了 `disable-model-invocation: true`，
    // 语义是「AI 别自己读」，**不是**"从用户眼前藏起来"。
    // 依据 pi-web 的 `lib/composer-slash-commands.ts:144-149`：不隐藏、只排序。
    // 名字故意反着来（关掉的那个字母序更前）：不排序的话它会排前面，测不出顺序。
    const root = await mkdtemp(join(tmpdir(), "statve-catalog-off-"));
    await mkdir(join(root, "aaa-closed"), { recursive: true });
    await writeFile(
      join(root, "aaa-closed", "SKILL.md"),
      "---\nname: aaa-closed\ndescription: 关掉的\ndisable-model-invocation: true\n---\n\nbody\n",
      "utf8",
    );
    await mkdir(join(root, "zzz-open"), { recursive: true });
    await writeFile(
      join(root, "zzz-open", "SKILL.md"),
      "---\nname: zzz-open\ndescription: 开着的\n---\n\nbody\n",
      "utf8",
    );

    const { commands, diagnostics } = commandCatalog([root]);
    const names = commands.map((c) => c.name);
    // ① 还在（只是"AI 别自己读"，不是消失）
    expect(names).toContain("aaa-closed");
    // ② 排在开着的后面
    expect(names.indexOf("zzz-open")).toBeLessThan(names.indexOf("aaa-closed"));
    // ③ 关掉是有意的，不是"坏技能" ⇒ 不产生诊断噪音
    expect(diagnostics.map((d) => d.name)).not.toContain("aaa-closed");

    await rm(root, { recursive: true, force: true });
  });
});

describe("commandNeeds —— 路由照命令自己的声明取前置条件（C81）", () => {
  it("五条内置命令的 requires 与详案 §3.2 表一致", () => {
    const byName = new Map(COMMAND_FACTORIES.map((f) => [f().name, f()]));
    expect(byName.get("compact")?.requires).toEqual({
      session: true,
      model: true,
    });
    expect(byName.get("clear")?.requires).toEqual({ session: true });
    expect(byName.get("export")?.requires).toEqual({ session: true });
    expect(byName.get("mcp")?.requires).toEqual({ session: false });
    expect(byName.get("reload")?.requires).toEqual({ session: false });
  });

  it("commandNeeds 按名字查到展开后的需求（含别名）", () => {
    expect(commandNeeds("reload")).toEqual({ session: false, model: false });
    expect(commandNeeds("mcp")).toEqual({ session: false, model: false });
    expect(commandNeeds("clear")).toEqual({ session: true, model: false });
    expect(commandNeeds("compact")).toEqual({ session: true, model: true });
  });

  it("不存在的名字（拼错 / 扩展 / 技能）→ 缺省仍要会话", () => {
    expect(commandNeeds("不存在的名字")).toEqual({
      session: true,
      model: false,
    });
    // 扩展命令没有 requires 字段：查表拿不到它的声明 ⇒ 走缺省，仍要会话（老行为）
    expect(commandNeeds("some-extension-command")).toEqual({
      session: true,
      model: false,
    });
  });

  it("真实扩展宿主的命令名同样走缺省（它不带 requires）", async () => {
    const root = await mkdtemp(join(tmpdir(), "statve-c81-ext-"));
    try {
      await writeFile(
        join(root, "a-commands.ts"),
        `export default function (api) {
          api.registerCommand({
            name: "hello", description: "向某人问好",
            handler: () => ({ kind: "success", text: "hi" }),
          });
        }`,
        "utf8",
      );
      const host = await createExtensionHost({
        root,
        sessionId: "c81-test",
        cwd: "E:/work-space/statve-test",
      });
      const names = host.extensionCommands().map((entry) => entry.command.name);
      expect(names).toContain("hello");
      for (const name of names) {
        expect(commandNeeds(name)).toEqual({ session: true, model: false });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
