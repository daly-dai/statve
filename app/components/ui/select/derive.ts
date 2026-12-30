// ============================================================
// ui/select/derive.ts —— 从 props / 队列状态算「要画什么」的纯函数（C160）
// ============================================================
// 这里只做一次性的取值 / 判断，不含 React 状态；组件本体因此能保持「组装 + 事件」两件事。
// ============================================================

import type { ReactNode } from "react";
import { defaultActiveIndex } from "./options";
import type { SelectLabelRender, SelectOption, SelectValue } from "./types";

/** 受控 value 优先；value 没传时用内部状态；null 表示「明确没选」 */
export function resolveMergedValue(input: {
  value: SelectValue | null | undefined;
  innerValue: SelectValue | undefined;
}): SelectValue | undefined {
  if (input.value === undefined) return input.innerValue;
  if (input.value === null) return undefined;
  return input.value;
}

/** 选中项：按值在全部选项里找（找不到就当作没选，显示 placeholder） */
export function findSelectedOption(
  options: SelectOption[],
  value: SelectValue | undefined,
): SelectOption | undefined {
  if (value === undefined) return undefined;
  return options.find((option) => Object.is(option.value, value));
}

/** 当前高亮第几项：用户的 activeIndex 还可用就保留它，否则退回「已选项 / 第一个可用项」 */
export function resolveActiveIndex(input: {
  open: boolean;
  activeIndex: number;
  flat: SelectOption[];
  value: SelectValue | undefined;
}): number {
  if (!input.open) return -1;
  const current = input.flat[input.activeIndex];
  if (input.activeIndex >= 0 && current && !current.disabled) {
    return input.activeIndex;
  }
  return defaultActiveIndex(input.flat, input.value);
}

/** 触发框里显示什么：选中项的 labelRender / label，或 placeholder */
export function resolveDisplay(input: {
  selectedOption: SelectOption | undefined;
  labelRender: SelectLabelRender | undefined;
  placeholder: string;
}): ReactNode {
  const { selectedOption, labelRender, placeholder } = input;
  if (!selectedOption) return placeholder;
  if (!labelRender) return selectedOption.label;
  return labelRender({
    label: selectedOption.label,
    value: selectedOption.value,
  });
}

/** 长文字悬停时的 title（只对纯文字 label 有意义） */
export function resolveDisplayTitle(
  selectedOption: SelectOption | undefined,
): string | undefined {
  if (!selectedOption) return undefined;
  return typeof selectedOption.label === "string"
    ? selectedOption.label
    : undefined;
}

/** 空态文案：自定义优先；否则 loading / 有搜索词 / 普通空态 */
export function resolveEmptyContent(input: {
  notFoundContent: ReactNode | undefined;
  loading: boolean;
  hasSearchText: boolean;
}): ReactNode {
  if (input.notFoundContent !== undefined) return input.notFoundContent;
  if (input.loading) return "加载中…";
  if (input.hasSearchText) return "没有匹配的选项";
  return "暂无选项";
}

/** 什么时候显示清除按钮 */
export function resolveClearable(input: {
  allowClear: boolean;
  disabled: boolean;
  hasValue: boolean;
}): boolean {
  return input.allowClear && !input.disabled && input.hasValue;
}
