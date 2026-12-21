// ============================================================
// approval-modes —— 审批模式的三项文案（B1-②，2026-12-09 抽出）
// ============================================================
// 以前这三项写死在 `app/components/approval-mode-menu/index.tsx` 里。
// C87 的「请求」观察页也要显示当前模式的中文名 —— 复制一份文案就会漂
// （改了菜单、观察页还写着旧词），所以收在这里，两处共用。
//
// ⚠️ `description` 是**给人看的一句人话**：菜单里只有「建议 / YOLO / 禁止」
// 三个词等于黑话，第一次看到的人得猜（原注释的判据，保持不变）。
// ============================================================

import type { ApprovalMode } from "@/lib/approval-mode";

export type ApprovalModeItem = {
  value: ApprovalMode;
  label: string;
  description: string;
};

/** 顺序即菜单里的展示顺序 */
export const APPROVAL_MODES: readonly ApprovalModeItem[] = [
  {
    value: "suggest",
    label: "建议",
    description: "写操作和 bash 都问你，只放行这一次",
  },
  {
    value: "bypass",
    label: "YOLO",
    description: "全部放行（越界除外），调试用，重启恢复",
  },
  {
    value: "never",
    label: "禁止",
    description: "需人工确认的工具直接拒绝",
  },
];

/** 当前模式的短名（菜单 / 观察页共用） */
export function approvalModeLabel(mode: ApprovalMode): string {
  return APPROVAL_MODES.find((item) => item.value === mode)?.label ?? mode;
}
