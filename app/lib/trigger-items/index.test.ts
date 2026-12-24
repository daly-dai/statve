// ============================================================
// trigger-items/index.test.ts —— 面板条目映射（C14）
// ============================================================
// 夹具说明（AGENTS 11.5）：
//   · compact / clear 是真实内置命令形状；code-review、frontend-design 是真实技能名
//     （`/` 面板里就是这样两组的，见 command-panel/index.test.ts 的同款夹具）。
//   · 文件路径取自本仓库；`dormant: true` 是真实存在的状态（技能写了
//     `disable-model-invocation`，C80 第五次改判后仍只影响排序与颜色）。
// ============================================================

import { describe, expect, it } from "vitest";
import type { CommandDescriptor } from "@/lib/commands";
import { buildCommandGroups, buildFileGroups, flattenGroups } from ".";
import type { FileEntry } from "@/app/lib/file-search";

function command(
  name: string,
  source: "builtin" | "extension" | "skill",
  overrides: Partial<CommandDescriptor> = {},
): CommandDescriptor {
  return {
    name,
    description: `${name} 的说明`,
    source,
    ...overrides,
  };
}

const CLEAR = command("clear", "builtin", { aliases: ["reset"] });
const COMPACT = command("compact", "builtin");
const CODE_REVIEW = command("code-review", "skill");
const FRONTEND = command("frontend-design", "skill", { dormant: true });
const HELLO = command("hello", "extension", {
  supportsInlineArgs: true,
  inputHint: "名字",
});
const COMMANDS = [CLEAR, COMPACT, CODE_REVIEW, FRONTEND];

describe("buildCommandGroups —— 命令/技能分组", () => {
  it("空查询：命令在上、技能在下，组标题与面板一致", () => {
    const groups = buildCommandGroups(COMMANDS, "");
    expect(groups.map((group) => group.title)).toEqual(["命令", "技能"]);
    expect(groups[0]?.items.map((item) => item.label)).toEqual([
      "/clear",
      "/compact",
    ]);
    expect(groups[1]?.items.map((item) => item.label)).toEqual([
      "/code-review",
      "/frontend-design",
    ]);
  });

  it("过滤后空组不出标题（打 review 只剩技能组）", () => {
    const groups = buildCommandGroups(COMMANDS, "review");
    expect(groups.map((group) => group.title)).toEqual(["技能"]);
  });

  it("别名只认不显：打 reset 命中 /clear，但标签仍是 /clear", () => {
    const groups = buildCommandGroups(COMMANDS, "reset");
    const labels = flattenGroups(groups).map((item) => item.label);
    expect(labels).toEqual(["/clear"]);
  });

  it("技能的 dormant 状态被带进条目（UI 只拿它变淡，不显示文字）", () => {
    const items = flattenGroups(buildCommandGroups(COMMANDS, "frontend"));
    expect(items[0]?.dormant).toBe(true);
  });

  it("命令条目的 payload 是不含 / 的命令名", () => {
    const items = flattenGroups(buildCommandGroups(COMMANDS, "compact"));
    expect(items[0]).toMatchObject({ kind: "command", payload: "compact" });
  });

  it("C117：扩展命令在命令与技能之间，标题「扩展命令」；只有技能 kind 是 skill", () => {
    const groups = buildCommandGroups([CLEAR, HELLO, CODE_REVIEW], "");
    expect(groups.map((group) => group.title)).toEqual([
      "命令",
      "扩展命令",
      "技能",
    ]);
    const flat = flattenGroups(groups);
    expect(flat.find((item) => item.label === "/hello")).toMatchObject({
      kind: "command",
      payload: "hello",
    });
    expect(flat.find((item) => item.label === "/clear")?.kind).toBe("command");
    expect(flat.find((item) => item.label === "/code-review")?.kind).toBe(
      "skill",
    );
  });
});

describe("buildFileGroups —— 文件/目录条目", () => {
  const file: FileEntry = {
    path: "app/components/composer/index.tsx",
    isDir: false,
  };
  const dir: FileEntry = {
    path: "app/components/composer",
    isDir: true,
  };
  const rootFile: FileEntry = { path: "package.json", isDir: false };

  it("目录 label 只放名字 + 尾 /；父目录进 hint（根目录条目没有 hint）", () => {
    const groups = buildFileGroups([file, dir, rootFile]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.title).toBe("文件");
    expect(groups[0]?.items).toEqual([
      {
        id: "app/components/composer/index.tsx",
        label: "index.tsx",
        hint: "app/components/composer",
        kind: "file",
        payload: "app/components/composer/index.tsx",
      },
      {
        id: "app/components/composer/",
        label: "composer/",
        hint: "app/components",
        kind: "dir",
        payload: "app/components/composer",
      },
      {
        id: "package.json",
        label: "package.json",
        hint: undefined,
        kind: "file",
        payload: "package.json",
      },
    ]);
  });

  it("没有候选就整组不返回（面板不该留一个空标题）", () => {
    expect(buildFileGroups([])).toEqual([]);
  });
});

describe("flattenGroups —— 高亮下标依据", () => {
  it("先命令、再技能、最后文件；扁平顺序 = 组的顺序 + 组内顺序", () => {
    const commandGroups = buildCommandGroups(COMMANDS, "");
    const fileGroups = buildFileGroups([
      { path: "package.json", isDir: false },
    ]);
    const flat = flattenGroups([...commandGroups, ...fileGroups]);
    expect(flat.map((item) => item.label)).toEqual([
      "/clear",
      "/compact",
      "/code-review",
      "/frontend-design",
      "package.json",
    ]);
  });
});
