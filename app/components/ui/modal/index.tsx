"use client";

// ============================================================
// ui/modal —— 共用弹框壳（C25）
// ============================================================
// 只管「遮罩 + 居中 + 定高 + 标题/正文/底栏 + 交互纪律」。
// 表单、请求、按钮的状态都留在调用方。只做本项目实际用到的三档尺寸，
// 不搬 Antd 的 confirm / 拖拽等能力（接缝由需求逼出来）。
// 嵌套时只允许最上层响应 Esc / Tab 圈定，遮罩层高由 zIndex 指定。
// ============================================================

import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import styles from "./modal.module.css";

export type ModalSize = "wide" | "form" | "picker" | "confirm";

type ModalProps = {
  open?: boolean;
  onClose: () => void;
  size: ModalSize;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  /** 默认 true：正文滚动、带内边距；false = 调用方自己管布局（如配置的两栏） */
  scroll?: boolean;
  bodyClassName?: string;
  zIndex?: number;
  /** 打开时优先聚焦这个元素（例如路径输入框） */
  initialFocusRef?: RefObject<HTMLElement | null>;
};

const modalStack: string[] = [];
let savedBodyOverflow: string | null = null;

export function Modal({
  open = true,
  onClose,
  size,
  title,
  description,
  footer,
  children,
  scroll = true,
  bodyClassName = "",
  zIndex = 40,
  initialFocusRef,
}: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const id = titleId;
    const previousFocus =
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    modalStack.push(id);
    if (modalStack.length === 1 && typeof document !== "undefined") {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    const focusTimer = setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target = initialFocusRef?.current ?? focusableIn(panel)[0] ?? panel;
      target.focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent): void => {
      if (modalStack[modalStack.length - 1] !== id) return;
      const panel = panelRef.current;
      if (!panel) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusableIn(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      const index = modalStack.lastIndexOf(id);
      if (index >= 0) modalStack.splice(index, 1);
      if (modalStack.length === 0 && typeof document !== "undefined") {
        document.body.style.overflow = savedBodyOverflow ?? "";
        savedBodyOverflow = null;
      }
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open, titleId, initialFocusRef]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      className={styles.layer}
      style={{ zIndex }}
      onMouseDown={(event) => {
        // 只有按下的起点就在遮罩上才关：从弹框里拖选文字、松在遮罩上不算
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`${styles.panel} ${styles[size]}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className={styles.head}>
          <div className={styles.headCopy}>
            <h2 className={styles.title} id={titleId}>
              {title}
            </h2>
            {description ? (
              <div className={styles.description}>{description}</div>
            ) : null}
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="关闭"
          >
            ✕
          </button>
        </header>
        <div
          className={`${scroll ? styles.body : styles.bodyFlush} ${bodyClassName}`}
        >
          {children}
        </div>
        {footer ? <footer className={styles.footer}>{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

function focusableIn(root: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "textarea:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (element) =>
      !element.hasAttribute("hidden") &&
      element.getAttribute("aria-hidden") !== "true" &&
      element.tabIndex !== -1,
  );
}
