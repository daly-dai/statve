// ============================================================
// trigger-items —— 面板条目：命令 / 技能 / 文件 → 扁平项 + 分组（C14）
// ============================================================
// 为什么单独一层：面板（TriggerMenu）只认「组 + 扁平下标」，不认命令也不认文件；
// 把两种候选映射成同一种形状，是纯数据变换（AGENTS 11.9）⇒ 住 app/lib/、可单测。
//
// 组顺序 = 命令 → 技能 → 文件（沿用今天「命令在上、技能在下」的既有形态，文件排最后）。
// 扁平下标就是键盘 ↑↓ 的唯一依据（命令面板的老约定：跨组一路移动，不按组内下标）。
// ============================================================

import type { CommandDescriptor, CommandSource } from "@/lib/commands";
import { filterCommands, groupCommands } from "@/app/lib/command-panel";
import type { FileEntry } from "@/app/lib/file-search";

export type TriggerItemKind = "command" | "skill" | "file" | "dir";

export type TriggerItem = {
  /** 稳定身份：命令 `"/name"`；文件/目录 `"path"` / `"path/"` */
  id: string;
  /** 主文本（命令带前导 /；目录带尾 /） */
  label: string;
  /** 次要文本：命令描述 / 父目录（根目录条目不显示） */
  hint?: string;
  kind: TriggerItemKind;
  /** 命令名（不含 /）或文件的工作区相对路径 */
  payload: string;
  /** 只对技能有意义：`disable-model-invocation` ⇒ 名字淡一档（不显示文字） */
  dormant?: boolean;
};

export type TriggerGroup = {
  key: string;
  title: string;
  items: TriggerItem[];
};

const COMMAND_TITLE: Record<CommandSource, string> = {
  builtin: "命令",
  extension: "扩展命令",
  skill: "技能",
};
const FILE_GROUP_TITLE = "文件";

/** 命令源：沿用 command-panel 的过滤 + 分组（别名只认不显、空组不出标题） */
export function buildCommandGroups(
  commands: readonly CommandDescriptor[],
  query: string,
): TriggerGroup[] {
  return groupCommands(filterCommands([...commands], query)).map((group) => ({
    key: group.source,
    title: COMMAND_TITLE[group.source],
    items: group.items.map((command) => ({
      id: `/${command.name}`,
      label: `/${command.name}`,
      hint: command.description,
      // 只有技能是「插入 `/名字 ` 继续打」；内置与扩展命令都是选中即执行。
      kind: command.source === "skill" ? "skill" : "command",
      payload: command.name,
      dormant: command.dormant === true,
    })),
  }));
}

/** 文件源：一个组；目录 label 带尾 `/`，父目录作为 hint */
export function buildFileGroups(matches: readonly FileEntry[]): TriggerGroup[] {
  if (matches.length === 0) return [];
  return [
    {
      key: "files",
      title: FILE_GROUP_TITLE,
      items: matches.map(fileItem),
    },
  ];
}

/** 键盘高亮用的扁平顺序：组的顺序 + 组内顺序 */
export function flattenGroups(groups: readonly TriggerGroup[]): TriggerItem[] {
  return groups.flatMap((group) => group.items);
}

function fileItem(entry: FileEntry): TriggerItem {
  const slash = entry.path.lastIndexOf("/");
  const name = slash === -1 ? entry.path : entry.path.slice(slash + 1);
  return {
    id: entry.isDir ? `${entry.path}/` : entry.path,
    label: entry.isDir ? `${name}/` : name,
    hint: parentDir(entry.path),
    kind: entry.isDir ? "dir" : "file",
    payload: entry.path,
  };
}

function parentDir(path: string): string | undefined {
  const slash = path.lastIndexOf("/");
  return slash <= 0 ? undefined : path.slice(0, slash);
}
