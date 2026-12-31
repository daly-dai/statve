"use client";

// ============================================================
// ClearSessionConfirm —— 清空会话（/clear）的二次确认弹框（C167）
// ============================================================
// /clear 会清空当前会话的全部历史消息，且不可恢复；它以前一按回车就直接执行。
// 这里只负责确认这一步，清空本身仍由命令面板的 runCommand 执行 —— 确认与执行
// 分开，取消时不会动草稿，也不会动消息。
// ============================================================

import { useRef } from "react";
import { Button } from "../ui/button";
import { Modal } from "../ui/modal";
import styles from "./index.module.css";

type ClearSessionConfirmProps = {
  open: boolean;
  /** 会话标题（用于“清空会话「标题」？”）；为空时回退「新会话」 */
  sessionTitle?: string;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ClearSessionConfirm({
  open,
  sessionTitle,
  onCancel,
  onConfirm,
}: ClearSessionConfirmProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="confirm"
      initialFocusRef={cancelRef}
      title={`清空会话「${sessionTitle?.trim() || "新会话"}」？`}
      footer={
        <div className={styles.footer}>
          <Button ref={cancelRef} variant="default" onClick={onCancel}>
            取消
          </Button>
          <Button variant="primary" danger onClick={onConfirm}>
            清空
          </Button>
        </div>
      }
    >
      <p className={styles.copy}>全部历史消息会被清空，不可恢复。</p>
    </Modal>
  );
}
