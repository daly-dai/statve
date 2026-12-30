// ============================================================
// ui/select/keyboard.ts —— 键盘键位（C160）
// ============================================================
// 从组件里抽出来是为了让「按键 → 动作」这条规则单独可读、单独守住复杂度：
//   ↑ ↓：打开（默认高亮已选项 / 第一项）或上下移动（跳过禁用、绕回）
//   回车：打开；已打开就选中当前高亮项
//   空格：只在非搜索模式下等同于回车（搜索模式下空格是输入文字）
//   Esc：关闭浮层并拦住事件（别把外层弹框也一起关了）；Tab：关闭并让焦点正常走开
// 中文输入法组合期间（isComposing / compositionstart 之后）回车不选中。
// ============================================================

import type { KeyboardEvent } from "react";
import { nextEnabledIndex } from "./options";
import type { SelectOption } from "./types";

export type SelectKeyState = {
  open: boolean;
  disabled: boolean;
  showSearch: boolean;
  /** 用 ref 而不是 state：组合输入期间不触发重渲染，但按键时一定要读到最新值 */
  composingRef: { current: boolean };
  active: number;
  activeOption: SelectOption | undefined;
  flat: SelectOption[];
  defaultActive: number;
};

export type SelectKeyActions = {
  openAt: (index: number) => void;
  moveTo: (index: number) => void;
  pick: (option: SelectOption) => void;
  close: () => void;
};

type KeyContext = {
  event: KeyboardEvent<HTMLInputElement>;
  state: SelectKeyState;
  actions: SelectKeyActions;
};

function handleArrowKey({ event, state, actions }: KeyContext): void {
  event.preventDefault();
  if (state.disabled) return;
  if (!state.open) {
    actions.openAt(state.defaultActive);
    return;
  }
  const next = nextEnabledIndex(
    state.flat,
    state.active,
    event.key === "ArrowDown" ? 1 : -1,
  );
  if (next >= 0) actions.moveTo(next);
}

function handleActivationKey({ event, state, actions }: KeyContext): void {
  if (event.nativeEvent.isComposing || state.composingRef.current) return;
  event.preventDefault();
  if (state.disabled) return;
  if (!state.open) {
    actions.openAt(state.defaultActive);
    return;
  }
  if (state.activeOption) actions.pick(state.activeOption);
}

export function handleSelectKeyDown(
  event: KeyboardEvent<HTMLInputElement>,
  state: SelectKeyState,
  actions: SelectKeyActions,
): void {
  const { key } = event;
  if (key === "ArrowDown" || key === "ArrowUp") {
    handleArrowKey({ event, state, actions });
    return;
  }
  if (key === "Enter") {
    handleActivationKey({ event, state, actions });
    return;
  }
  if (key === " " && !state.showSearch) {
    handleActivationKey({ event, state, actions });
  }
}

/** 根节点上的兜底：焦点在清除按钮上时 Esc / Tab 也要能收起浮层 */
export function handleSelectRootKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  open: boolean,
  close: () => void,
): void {
  if (!open) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  if (event.key === "Tab") close();
}
