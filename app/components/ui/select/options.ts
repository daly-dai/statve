// ============================================================
// ui/select/options.ts —— 选项的扁平化 / 分组 / 搜索过滤（纯函数，C160）
// ============================================================
// 这些规则同时被「画下拉」和「键盘当前位置」使用：搜索过滤后 index 必须一一对应，
// 所以过滤结果只从这里出，不在组件里再算一遍。测试通过组件行为覆盖它们。
// ============================================================

import type { ReactNode } from "react";
import type {
  SelectFilterOption,
  SelectOption,
  SelectOptionGroup,
  SelectOptionInput,
  SelectValue,
} from "./types";

/** 一组渲染用的选项：平铺项也包成「无标题的一组」，画的时候统一处理 */
export type SelectSection = {
  key: number;
  label?: ReactNode;
  searchText?: string;
  isGroup: boolean;
  options: SelectOption[];
};

export type FilteredOptions = {
  sections: SelectSection[];
  flat: SelectOption[];
};

/** 渲染用：给每个可见选项编上「键盘 index」，并带上它所在的分组信息 */
export type PositionedSection = {
  key: number;
  isGroup: boolean;
  label?: ReactNode;
  entries: Array<{ option: SelectOption; index: number }>;
};

export function isOptionGroup(
  entry: SelectOptionInput,
): entry is SelectOptionGroup {
  return "options" in entry;
}

/** 把 ReactNode 里能读成文字的部分拼起来；React 元素 / 图标不会被读出文字 */
function plainText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainText).join("");
  return "";
}

/** 这个选项在搜索时代表的文字：优先 searchText，其次 label（能读成文字时），最后 value */
export function optionSearchText(option: SelectOption): string {
  if (option.searchText !== undefined) return option.searchText;
  const labelText = plainText(option.label);
  return labelText || String(option.value);
}

function groupSearchText(section: SelectSection): string {
  if (section.searchText !== undefined) return section.searchText;
  return plainText(section.label);
}

/** 对外层 options 做一次分组归一化：平铺项各自成一组（无标题） */
export function toSections(options: SelectOptionInput[]): SelectSection[] {
  return options.map((entry, index) => {
    if (isOptionGroup(entry)) {
      return {
        key: index,
        label: entry.label,
        searchText: entry.searchText,
        isGroup: true,
        options: entry.options,
      };
    }
    return { key: index, isGroup: false, options: [entry] };
  });
}

/** 组里所有选项，保持顺序；用来找选中项、算所有可选项 */
export function flattenSections(sections: SelectSection[]): SelectOption[] {
  return sections.flatMap((section) => section.options);
}

/** 把过滤后的分组摊成渲染结构：index 按「可见选项」连续编号（键盘 / 读屏都用它） */
export function sectionsWithIndex(
  sections: SelectSection[],
): PositionedSection[] {
  let running = 0;
  return sections.map((section) => ({
    key: section.key,
    isGroup: section.isGroup,
    label: section.label,
    entries: section.options.map((option) => {
      const index = running;
      running += 1;
      return { option, index };
    }),
  }));
}

function keepMatching(
  section: SelectSection,
  search: string,
  filterOption: SelectFilterOption | undefined,
): SelectOption[] {
  if (typeof filterOption === "function") {
    return section.options.filter((option) => filterOption(search, option));
  }
  const needle = search.trim().toLowerCase();
  if (!needle) return section.options;
  const groupMatches =
    section.isGroup && groupSearchText(section).toLowerCase().includes(needle);
  if (groupMatches) return section.options;
  return section.options.filter((option) =>
    optionSearchText(option).toLowerCase().includes(needle),
  );
}

/**
 * 按搜索词和 filterOption 过滤。
 * 默认：选项文字（label / searchText，读不出文字时退回 value）包含搜索词；
 * 分组标题命中也算整组命中（对齐 antd 的分组过滤口径）。
 */
export function filterSections(input: {
  sections: SelectSection[];
  search: string;
  filterOption?: SelectFilterOption;
}): FilteredOptions {
  const { sections, search, filterOption } = input;
  const untouched =
    !search.trim() || filterOption === false
      ? sections
      : sections
          .map((section) => ({
            ...section,
            options: keepMatching(section, search, filterOption),
          }))
          .filter((section) => section.options.length > 0);
  return { sections: untouched, flat: flattenSections(untouched) };
}

/** 打开时的默认高亮：已选项还在（且没禁用）就高亮它，否则第一个可用项 */
export function defaultActiveIndex(
  flat: SelectOption[],
  value: SelectValue | undefined,
): number {
  if (value !== undefined) {
    const selected = flat.findIndex(
      (option) => Object.is(option.value, value) && !option.disabled,
    );
    if (selected >= 0) return selected;
  }
  return flat.findIndex((option) => !option.disabled);
}

/**
 * 从 current 往上 / 往下找下一个可用项，绕回开头；全禁用或为空时返回 -1。
 * direction = 1 向下，-1 向上；current = -1 表示「还没有高亮」。
 */
export function nextEnabledIndex(
  flat: SelectOption[],
  current: number,
  direction: 1 | -1,
): number {
  const length = flat.length;
  if (length === 0) return -1;
  let index = current;
  for (let step = 0; step < length; step += 1) {
    if (direction === 1) {
      index = index < 0 ? 0 : (index + 1) % length;
    } else {
      index = index <= 0 ? length - 1 : index - 1;
    }
    if (!flat[index].disabled) return index;
  }
  return -1;
}
