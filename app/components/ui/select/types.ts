// ============================================================
// ui/select/types.ts —— 下拉选择框的对外类型（C160）
// ============================================================

import type { CSSProperties, ReactNode } from "react";

/** 一个选项的值：字符串或数字（和原生 select 一样，不用对象） */
export type SelectValue = string | number;

/** 一个选项 */
export type SelectOption = {
  /** 画在下拉里、也画在选中框里的内容 */
  label: ReactNode;
  /** 提交给调用方的值；全组必须唯一 */
  value: SelectValue;
  /** 禁用：能看到，不能选 */
  disabled?: boolean;
  /**
   * 搜索时用来匹配的文字。不传时：label 是文字就用 label，否则退回 value。
   * label 是自定义元素（图标 + 文案）时建议填它，否则用户搜不到这个选项。
   */
  searchText?: string;
};

/** 一组选项（下拉里会先画一行小号浅灰标题） */
export type SelectOptionGroup = {
  label: ReactNode;
  options: SelectOption[];
  /** 搜索时用来匹配这组标题的文字；不传时 label 是文字就用 label */
  searchText?: string;
};

/** options 数组里可以混着放「一项」或「一组」 */
export type SelectOptionInput = SelectOption | SelectOptionGroup;

/** 选中项在触发框里怎么画（不传就直接画 option.label） */
export type SelectLabelRender = (props: {
  label: ReactNode;
  value: SelectValue;
}) => ReactNode;

/** 下拉里的选项怎么画（不传就直接画 option.label） */
export type SelectOptionRender = (
  option: SelectOption,
  info: { index: number },
) => ReactNode;

export type SelectFilterOption =
  boolean | ((input: string, option: SelectOption) => boolean);

export type SelectProps = {
  /** 选项；可以平铺，也可以按组写；给空数组时显示空态 */
  options: SelectOptionInput[];
  /** 当前选中值（受控）；null 或 undefined 表示没选 */
  value?: SelectValue | null;
  /** 初始选中值（非受控） */
  defaultValue?: SelectValue;
  /** 选中 / 清空时回调；清空时 value 与 option 都是 undefined */
  onChange?: (
    value: SelectValue | undefined,
    option: SelectOption | undefined,
  ) => void;
  /** 没选时显示的文字 */
  placeholder?: string;
  /** 禁用：不可打开、不可改值 */
  disabled?: boolean;
  /** 有值时悬停 / 聚焦 / 打开显示圆形 ✕；点击清空 */
  allowClear?: boolean;
  /** 加载中：右侧箭头换成转圈（选项照常可选） */
  loading?: boolean;
  /** 打开后可以在触发框里直接输入文字过滤 */
  showSearch?: boolean;
  /** 搜索变化时回调（用于远程搜索等） */
  onSearch?: (search: string) => void;
  /**
   * 搜索过滤方式：不传 / true = 按选项文字（label 或 searchText）包含；
   * false = 不过滤；函数 = 自己判断（输入原文、选项）。
   */
  filterOption?: SelectFilterOption;
  /** 选中项的自定义画法 */
  labelRender?: SelectLabelRender;
  /** 下拉选项的自定义画法 */
  optionRender?: SelectOptionRender;
  /** 没有可显示选项时的文案；不传时：加载中「加载中…」/ 有搜索词「没有匹配的选项」/ 否则「暂无选项」 */
  notFoundContent?: ReactNode;
  /** default = 34px 高 / 12.5px 字；small = 30px 高 / 12px 字（对齐项目里的小号下拉） */
  size?: "default" | "small";
  /** 给触发框里的输入框一个 id（方便外部 <label htmlFor> 关联） */
  id?: string;
  /** 给读屏软件的名字（触发框没有外部 <label> 时传它） */
  "aria-label"?: string;
  className?: string;
  style?: CSSProperties;
};
