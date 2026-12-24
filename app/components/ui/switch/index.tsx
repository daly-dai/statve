"use client";

// ============================================================
// ui/switch —— antd 形态的开关组件（C114）
// ============================================================
// 外观按 antd 5.27.3 的 Switch 与已确认原型
// (workspace/prototype-antd-switch.html) 复刻，但不引入 antd 依赖。
// 组件只画「一个受控开关」：开/关由 checked 决定，拨动只回调 onChange；
// 不记业务状态、不读写配置。禁用、提交中、给读屏的名字都在这里统一处理。
// ============================================================

import styles from "./index.module.css";

export type SwitchSize = "default" | "small";

export type SwitchProps = {
  /** 现在是开（true）还是关（false）；由调用方持有 */
  checked: boolean;
  /** 用户拨动后告诉调用方「拨完应该是开还是关」 */
  onChange: (checked: boolean) => void;
  /** 给读屏软件的名字（aria-label）；开关本身不显示可见文字 */
  label: string;
  disabled?: boolean;
  /** 提交中：不可拨，圆钮里转圈 */
  loading?: boolean;
  size?: SwitchSize;
};

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
  loading = false,
  size = "default",
}: SwitchProps) {
  const locked = disabled || loading;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={loading || undefined}
      className={styles.switch}
      data-size={size}
      disabled={locked}
      onClick={() => {
        if (locked) return;
        onChange(!checked);
      }}
    >
      <span className={styles.knob} aria-hidden="true">
        {loading ? <span className={styles.spinner} /> : null}
      </span>
    </button>
  );
}
