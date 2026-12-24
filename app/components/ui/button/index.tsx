"use client";

// ============================================================
// ui/button —— antd 形态的通用按钮（C141）
// ============================================================
// 形（高度 / 圆角 / 边框 / 状态）按 antd 5.27.3 的 Button 取；
// 小号不沿用 antd 的圆角 4 / 字号 12，只保留 24 高度，圆角与字号同标准号
// （2026-12-24 用户定）。颜色用项目自己的墨色体系（方案 B · 项目墨）。
// 不引入 antd，也不引入 @ant-design/icons：图标继续用 app/components/ui/icons。
// 组件只画外观；点击做什么、是否禁用、何时提交中，全部由调用方决定。
// ============================================================

import type { ComponentPropsWithRef, ReactNode } from "react";
import styles from "./index.module.css";

export type ButtonVariant = "primary" | "default" | "text";
export type ButtonSize = "default" | "small";

export type ButtonProps = Omit<ComponentPropsWithRef<"button">, "disabled"> & {
  /** 主按钮 / 默认描边 / 无边框文字 */
  variant?: ButtonVariant;
  /** 标准（32px）或小号（24px） */
  size?: ButtonSize;
  /** 危险动作：实心错误红（主按钮）或错误红字与边框 */
  danger?: boolean;
  /** 提交中：不可点、转圈；调用方负责把 children 换成「保存中…」等文案 */
  loading?: boolean;
  disabled?: boolean;
  /** 文字前的图标；loading 时由转圈替代 */
  icon?: ReactNode;
};

export function Button({
  variant = "default",
  size = "default",
  danger = false,
  loading = false,
  disabled = false,
  icon,
  className,
  children,
  type = "button",
  onClick,
  ...rest
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <button
      {...rest}
      type={type}
      className={className ? `${styles.button} ${className}` : styles.button}
      data-variant={variant}
      data-size={size}
      data-danger={danger || undefined}
      disabled={inactive}
      aria-busy={loading || undefined}
      onClick={(event) => {
        if (inactive) return;
        onClick?.(event);
      }}
    >
      {loading ? <span className={styles.spinner} aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}
