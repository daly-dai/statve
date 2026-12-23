"use client";

// ============================================================
// ApprovalModeMenu —— 权限模式：一个下拉 + 完全权限的风险确认（C120）
// ============================================================
// 2026-12-23 起用户可见文案统一叫「权限模式」：触发器是「盾牌图标 + 当前档名」，
// 不再显示「审批」两字（读屏 / 悬停仍是「权限模式：建议」）。
//
// 完全权限是「解开一切束缚」的一档：从其它档选中它时先弹风险确认框
// （文案 / 行为与 DSH 当前会话版一致，见 doc/plan/c120-full-permission.md 2.8）；
// 勾选「我已了解风险，并愿意继续」之前不能点「启用完全权限」。取消 / 关闭不改模式。
//
// 运行中禁止切换（C116：POST 返回 409 session_busy）—— Composer 传 disabled。
// ============================================================

import { useRef, useState } from "react";
import { Modal } from "../ui/modal";
import { Menu } from "../ui/menu";
import { AlertTriangleIcon, ChevronDownIcon, ShieldIcon } from "../ui/icons";
import type { ApprovalMode } from "../../services/chat/types";
import { APPROVAL_MODES } from "@/app/lib/approval-modes";
import styles from "./approval-mode-menu.module.css";

type ApprovalModeMenuProps = {
  mode: ApprovalMode;
  onChange: (mode: ApprovalMode) => void;
  /** 运行中 / 输入台不可用（C116：运行中不能切换权限模式） */
  disabled?: boolean;
};

export function ApprovalModeMenu({
  mode,
  onChange,
  disabled = false,
}: ApprovalModeMenuProps) {
  const [confirming, setConfirming] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const ackRef = useRef<HTMLInputElement>(null);

  const current =
    APPROVAL_MODES.find((item) => item.value === mode) ?? APPROVAL_MODES[0];

  function choose(next: ApprovalMode): void {
    if (disabled || next === mode) return;
    if (next === "full") {
      // 必须经过风险确认框；在确认之前绝不改模式。
      setAcknowledged(false);
      setConfirming(true);
      return;
    }
    onChange(next);
  }

  function closeConfirm(): void {
    setConfirming(false);
    setAcknowledged(false);
  }

  function enableFull(): void {
    if (!acknowledged) return;
    setConfirming(false);
    setAcknowledged(false);
    onChange("full");
  }

  return (
    <>
      <Menu
        label={`权限模式：${current.label}`}
        triggerTitle={`权限模式：${current.label}`}
        // 输入台贴着屏幕底，面板只能往上开
        placement="up"
        // 从 N 个里选一个：项用 menuitemradio，选中项右侧 ✓
        selection="single"
        triggerClassName={styles.trigger}
        panelClassName={styles.panel}
        disabled={disabled}
        items={APPROVAL_MODES.map((item) => ({
          label: item.label,
          description: item.description,
          checked: item.value === mode,
          onSelect: () => choose(item.value),
        }))}
      >
        <ShieldIcon size={14} className={styles.permissionIcon} />
        <span className={styles.value}>{current.label}</span>
        <ChevronDownIcon size={10} className={styles.caret} />
      </Menu>

      <Modal
        open={confirming}
        onClose={closeConfirm}
        size="confirm"
        initialFocusRef={ackRef}
        title={
          <span className={styles.confirmTitle}>
            <AlertTriangleIcon size={18} className={styles.confirmIcon} />
            确认启用完全权限？
          </span>
        }
        footer={
          <div className={styles.confirmFooter}>
            <button
              type="button"
              className={styles.confirmCancel}
              onClick={closeConfirm}
            >
              取消
            </button>
            <button
              type="button"
              className={styles.confirmEnable}
              disabled={!acknowledged}
              onClick={enableFull}
            >
              启用完全权限
            </button>
          </div>
        }
      >
        <p className={styles.confirmDescription}>
          启用完全权限后，智能体将减少确认步骤，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任当前任务时使用。
        </p>
        <label className={styles.acknowledge}>
          <input
            ref={ackRef}
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          <span>我已了解风险，并愿意继续</span>
        </label>
      </Modal>
    </>
  );
}
