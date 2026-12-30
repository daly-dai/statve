"use client";

// ============================================================
// ui/select/dropdown.tsx —— 下拉浮层（C160）
// ============================================================
// 只画：分组标题 + 选项 + 空态。位置、宽高由 Select 算好传进来（挂 body 的 fixed 浮层）。
// aria：listbox > option（分组用 group + aria-labelledby），选中 / 禁用 / 当前高亮都落到属性上，
// 键盘移动时输入框的 aria-activedescendant 指向这里的 option id。
// ============================================================

import type { CSSProperties, ReactNode, RefObject } from "react";
import type { PositionedSection } from "./options";
import type { SelectOption, SelectOptionRender, SelectValue } from "./types";
import styles from "./index.module.css";

type SelectDropdownProps = {
  /** 用来生成 listbox / option / group 的 id 前缀（useId 的结果） */
  baseId: string;
  ariaLabel?: string;
  panelRef: RefObject<HTMLDivElement | null>;
  sections: PositionedSection[];
  activeIndex: number;
  selectedValue: SelectValue | undefined;
  optionRender?: SelectOptionRender;
  emptyContent: ReactNode;
  isEmpty: boolean;
  style?: CSSProperties;
  placement: "top" | "bottom";
  onPick: (option: SelectOption) => void;
  onHover: (index: number) => void;
};

export function SelectDropdown({
  baseId,
  ariaLabel,
  panelRef,
  sections,
  activeIndex,
  selectedValue,
  optionRender,
  emptyContent,
  isEmpty,
  style,
  placement,
  onPick,
  onHover,
}: SelectDropdownProps) {
  function renderOption(option: SelectOption, index: number): ReactNode {
    const selected = Object.is(option.value, selectedValue);
    return (
      <div
        key={`${index}-${String(option.value)}`}
        id={`${baseId}-option-${index}`}
        role="option"
        aria-selected={selected}
        aria-disabled={option.disabled || undefined}
        className={styles.option}
        data-active={index === activeIndex ? "true" : undefined}
        data-selected={selected ? "true" : undefined}
        data-disabled={option.disabled ? "true" : undefined}
        onMouseEnter={() => {
          if (!option.disabled) onHover(index);
        }}
        onMouseDown={(event) => {
          // 保持焦点在输入框里；否则点一下选项，搜索框先失焦，键盘就断了
          event.preventDefault();
        }}
        onClick={() => onPick(option)}
      >
        <span className={styles.optionLabel}>
          {optionRender ? optionRender(option, { index }) : option.label}
        </span>
      </div>
    );
  }

  return (
    <div
      ref={panelRef}
      id={`${baseId}-listbox`}
      role="listbox"
      className={styles.dropdown}
      data-placement={placement}
      style={style}
      aria-label={ariaLabel}
    >
      {sections.map((section) =>
        section.isGroup ? (
          <div
            key={section.key}
            role="group"
            aria-labelledby={`${baseId}-group-${section.key}`}
          >
            <div
              id={`${baseId}-group-${section.key}`}
              className={styles.groupLabel}
            >
              {section.label}
            </div>
            {section.entries.map(({ option, index }) =>
              renderOption(option, index),
            )}
          </div>
        ) : (
          section.entries.map(({ option, index }) =>
            renderOption(option, index),
          )
        ),
      )}
      {isEmpty ? <div className={styles.empty}>{emptyContent}</div> : null}
    </div>
  );
}
