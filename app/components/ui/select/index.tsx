"use client";

// ============================================================
// ui/select —— antd Select 形态的下拉选择框（C160）
// ============================================================
// 这次只做：单选 + 输入搜索（showSearch）+ options 分组。
// 外观来自 2026-12-30 用户确认的原型 workspace/prototype-select.html：
//   · 触发框跟项目输入框：34px 高 / 12.5px 字 / 6px 圆角 / --line 细边 / 墨色聚焦外框
//   · 浮层照 antd：白底、8px 圆角、4px 内边距、最多 256px 高后滚动、空间不够翻到上方
//   · 选中项：浅墨底 + 500 字重（不改文字色）；悬停浅底；禁用灰且不可点
//   · showSearch：在触发框里直接输入（不是浮层里多一个搜索框）；打开时箭头换放大镜
//   · allowClear：有值时悬停 / 打开 / 聚焦显示圆形 ✕；loading：箭头换转圈
//   · 键盘：↑ ↓ 移动、回车选中、Esc 关闭、Tab 离开关闭；中文输入法组合期间回车不选中
// 不引入 antd：图标走 app/components/ui/icons，动效只用 CSS。浮层 createPortal 到 body，
// 放进弹框 / 抽屉里不会被 overflow 裁掉。
// 不做：多选、tags、虚拟滚动、children 写法、表单校验态、labelInValue。
//
// 文件分工：types（对外类型）· options（分组 / 过滤 / index）· derive（算显示什么）·
// keyboard（键位）· use-dropdown-position（浮层坐标）· dropdown（浮层画法）。
// ============================================================

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronDownIcon,
  CircleXIcon,
  LoaderCircleIcon,
  SearchIcon,
} from "@/app/components/ui/icons";
import {
  findSelectedOption,
  resolveActiveIndex,
  resolveClearable,
  resolveDisplay,
  resolveDisplayTitle,
  resolveEmptyContent,
  resolveMergedValue,
} from "./derive";
import { SelectDropdown } from "./dropdown";
import {
  handleSelectKeyDown,
  handleSelectRootKeyDown,
  type SelectKeyActions,
  type SelectKeyState,
} from "./keyboard";
import {
  defaultActiveIndex,
  filterSections,
  flattenSections,
  sectionsWithIndex,
  toSections,
} from "./options";
import type { SelectOption, SelectProps, SelectValue } from "./types";
import { useDropdownPosition } from "./use-dropdown-position";
import styles from "./index.module.css";

export type {
  SelectFilterOption,
  SelectLabelRender,
  SelectOption,
  SelectOptionGroup,
  SelectOptionInput,
  SelectOptionRender,
  SelectProps,
  SelectValue,
} from "./types";

/** 右侧的图标：加载中转圈 > 打开搜索时放大镜 > 平时向下箭头 */
function SelectSuffixIcon(input: {
  loading: boolean;
  open: boolean;
  showSearch: boolean;
}) {
  if (input.loading) {
    return <LoaderCircleIcon size={12} className={styles.spin} />;
  }
  if (input.open && input.showSearch) return <SearchIcon size={12} />;
  return <ChevronDownIcon size={12} />;
}

export function Select({
  options,
  value,
  defaultValue,
  onChange,
  placeholder = "请选择",
  disabled = false,
  allowClear = false,
  loading = false,
  showSearch = false,
  onSearch,
  filterOption,
  labelRender,
  optionRender,
  notFoundContent,
  size = "default",
  id,
  "aria-label": ariaLabel,
  className,
  style,
}: SelectProps) {
  const baseId = useId();
  const inputId = id ?? `${baseId}-input`;
  const listboxId = `${baseId}-listbox`;
  const [innerValue, setInnerValue] = useState<SelectValue | undefined>(
    defaultValue,
  );
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);

  const mergedValue = resolveMergedValue({ value, innerValue });
  const sections = useMemo(() => toSections(options), [options]);
  const allOptions = useMemo(() => flattenSections(sections), [sections]);
  const filtered = useMemo(
    () => filterSections({ sections, search, filterOption }),
    [sections, search, filterOption],
  );
  const positioned = useMemo(
    () => sectionsWithIndex(filtered.sections),
    [filtered.sections],
  );
  const selectedOption = findSelectedOption(allOptions, mergedValue);
  const hasValue = mergedValue !== undefined;
  const clearable = resolveClearable({ allowClear, disabled, hasValue });
  const defaultActive = defaultActiveIndex(filtered.flat, mergedValue);
  const active = resolveActiveIndex({
    open,
    activeIndex,
    flat: filtered.flat,
    value: mergedValue,
  });
  const activeOption = active >= 0 ? filtered.flat[active] : undefined;
  const position = useDropdownPosition({ open, anchorRef: rootRef });
  const hasSearchText = search.trim().length > 0;

  function focusInput(): void {
    inputRef.current?.focus();
  }

  function openDropdown(nextActive: number): void {
    if (disabled) return;
    setOpen(true);
    setActiveIndex(nextActive);
  }

  function closeDropdown(): void {
    setOpen(false);
    setSearch("");
    setActiveIndex(-1);
  }

  function chooseOption(option: SelectOption): void {
    if (option.disabled) return;
    // 无论受控与否都把内部镜像到最新值：父组件用 useState<string>() 从有值清回
    // undefined（常见的「清空后变回未选」写法）时，合并值才能正确落到 placeholder。
    setInnerValue(option.value);
    onChange?.(option.value, option);
    closeDropdown();
    focusInput();
  }

  function clearSelection(): void {
    if (disabled || !hasValue) return;
    setInnerValue(undefined);
    onChange?.(undefined, undefined);
    focusInput();
  }

  function handleControlClick(event: MouseEvent<HTMLDivElement>): void {
    if (disabled) return;
    if (event.target === inputRef.current && open) {
      // 打开时点搜索框是「要去输入文字」，不是收起
      focusInput();
      return;
    }
    focusInput();
    if (open) closeDropdown();
    else openDropdown(defaultActive);
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>): void {
    const nextSearch = event.target.value;
    setSearch(nextSearch);
    onSearch?.(nextSearch);
    const nextFiltered = filterSections({
      sections,
      search: nextSearch,
      filterOption,
    });
    setActiveIndex(defaultActiveIndex(nextFiltered.flat, mergedValue));
    if (!open) setOpen(true);
  }

  // 浮层在 body 里，点外面关闭（面板不在 rootRef 的 DOM 子树内，要单独判断）
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
      setSearch("");
      setActiveIndex(-1);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  // 禁用时把已经打开的浮层收起来（否则禁用后它还会悬在页面上）
  useEffect(() => {
    if (!disabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 禁用是外部状态变化，浮层必须跟着收起
    setOpen(false);
    setSearch("");
    setActiveIndex(-1);
  }, [disabled]);

  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    handleSelectRootKeyDown(event, open, closeDropdown);
  }

  const keyState: SelectKeyState = {
    open,
    disabled,
    showSearch,
    composingRef,
    active,
    activeOption,
    flat: filtered.flat,
    defaultActive,
  };
  const keyActions: SelectKeyActions = {
    openAt: openDropdown,
    moveTo: setActiveIndex,
    pick: chooseOption,
    close: closeDropdown,
  };

  const display = resolveDisplay({ selectedOption, labelRender, placeholder });
  const displayTitle = resolveDisplayTitle(selectedOption);
  const emptyContent = resolveEmptyContent({
    notFoundContent,
    loading,
    hasSearchText,
  });
  const rootClassName = className
    ? `${styles.select} ${className}`
    : styles.select;
  const dropdownStyle: CSSProperties | undefined = position
    ? {
        left: position.left,
        width: position.width,
        top: position.top,
        bottom: position.bottom,
        maxHeight: position.maxHeight,
      }
    : undefined;

  return (
    <div
      ref={rootRef}
      className={rootClassName}
      style={style}
      data-size={size}
      data-open={open}
      data-disabled={disabled}
      data-clearable={clearable}
      onKeyDown={handleRootKeyDown}
    >
      <div className={styles.control} onClick={handleControlClick}>
        <span
          className={styles.value}
          data-placeholder={!selectedOption}
          data-hidden={open && showSearch && hasSearchText}
          title={displayTitle}
        >
          {display}
        </span>
        <input
          ref={inputRef}
          id={inputId}
          className={styles.search}
          type="text"
          role="combobox"
          value={search}
          placeholder=""
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          readOnly={!showSearch}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-autocomplete={showSearch ? "list" : undefined}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={
            open && active >= 0 ? `${baseId}-option-${active}` : undefined
          }
          onChange={handleInputChange}
          onKeyDown={(event) =>
            handleSelectKeyDown(event, keyState, keyActions)
          }
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
        />
        <span className={styles.suffix}>
          {clearable ? (
            <button
              type="button"
              className={styles.clear}
              aria-label="清除选择"
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={(event) => {
                event.stopPropagation();
                clearSelection();
              }}
            >
              <CircleXIcon size={14} />
            </button>
          ) : null}
          <span className={styles.arrow}>
            <SelectSuffixIcon
              loading={loading}
              open={open}
              showSearch={showSearch}
            />
          </span>
        </span>
      </div>
      {open && position
        ? createPortal(
            <SelectDropdown
              baseId={baseId}
              ariaLabel={ariaLabel}
              panelRef={panelRef}
              sections={positioned}
              activeIndex={active}
              selectedValue={mergedValue}
              optionRender={optionRender}
              emptyContent={emptyContent}
              isEmpty={filtered.flat.length === 0}
              style={dropdownStyle}
              placement={position.placement}
              onPick={(option) => chooseOption(option)}
              onHover={setActiveIndex}
            />,
            document.body,
          )
        : null}
    </div>
  );
}
