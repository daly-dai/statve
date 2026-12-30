"use client";

// ============================================================
// ui/message —— antd message 形态的轻提示（C159）
// ============================================================
// 用法对齐 antd 5.22.4（源码：antd/es/message）：
//   message.success("模型配置已保存") / message.error(…, 5) / message.loading(…, 0)
//   message.open({ type, content, duration, key, icon, onClose, onClick, className, style })
//   message.destroy(key?) / message.config({ top, duration, maxCount })
//
// 外观来自原型 workspace/prototype-message.html（2026-12-30 用户确认）：
//   · 顶部居中、距顶 8px；白卡片 + 8px 圆角 + 三层阴影 + 9px 12px 内边距 + 14px 正文
//   · 五种类型：success / error / warning / info / loading；默认 3 秒自动消失
//   · duration 0 不自动关；悬停 / 焦点暂停计时，移开按剩余时间继续；默认无关闭按钮
//   · 颜色用项目语义 token（--pen-*），图标用项目唯一图标体系（lucide 描边 1.75）
//
// 这一版只做「静态方法」这一组。antd 的 useMessage / ConfigProvider 主题需要
// antd 的上下文，本项目没有，暂不做。任何客户端组件里都能直接 import { message } 用；
// 但调用前要保证 <MessageHost /> 已挂在页面里（它才是真正把队列画出来的出口）。
// ============================================================

import { isValidElement, useSyncExternalStore, type ReactNode } from "react";
import {
  AlertTriangleIcon,
  CircleCheckIcon,
  CircleXIcon,
  InfoIcon,
  LoaderCircleIcon,
} from "@/app/components/ui/icons";
import {
  destroyMessages,
  getConfigSnapshot,
  getServerConfigSnapshot,
  getServerSnapshot,
  getSnapshot,
  openMessage,
  pauseMessage,
  resumeMessage,
  setMessageConfig,
  subscribe,
  type MessageArgs,
  type MessageConfig,
  type MessageHandle,
  type MessageItem,
  type MessageType,
} from "./store";
import styles from "./index.module.css";

export type {
  MessageArgs,
  MessageConfig,
  MessageHandle,
  MessageItem,
  MessageType,
};

/** 五种快捷方法共用的签名：内容可以是一段 ReactNode，也可以是完整的参数对象 */
export type TypeOpen = (
  content: ReactNode | MessageArgs,
  duration?: number | (() => void),
  onClose?: () => void,
) => MessageHandle;

/** message 这个对象上的全部方法（对齐 antd 的静态方法，除了 useMessage） */
export type MessageApi = {
  open: (args: MessageArgs) => MessageHandle;
  info: TypeOpen;
  success: TypeOpen;
  warning: TypeOpen;
  error: TypeOpen;
  loading: TypeOpen;
  destroy: (key?: string | number) => void;
  config: (next: MessageConfig) => void;
};

function useMessages(): readonly MessageItem[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

function useMessageConfig() {
  return useSyncExternalStore(
    subscribe,
    getConfigSnapshot,
    getServerConfigSnapshot,
  );
}

function defaultIcon(type: MessageType): ReactNode {
  switch (type) {
    case "success":
      return <CircleCheckIcon size={16} />;
    case "error":
      return <CircleXIcon size={16} />;
    case "warning":
      return <AlertTriangleIcon size={16} />;
    case "loading":
      return <LoaderCircleIcon size={16} className={styles.spin} />;
    case "info":
    default:
      return <InfoIcon size={16} />;
  }
}

function MessageNotice({ item }: { item: MessageItem }) {
  const className = item.className
    ? `${styles.message} ${item.className}`
    : styles.message;
  const hasIcon = item.icon !== null;

  return (
    <div
      className={className}
      style={item.style}
      data-type={item.type}
      data-leaving={item.leaving || undefined}
      role={
        item.type === "error" || item.type === "warning" ? "alert" : "status"
      }
      onClick={item.onClick}
      onMouseEnter={() => pauseMessage(item.id)}
      onMouseLeave={() => resumeMessage(item.id)}
      onFocus={() => pauseMessage(item.id)}
      onBlur={() => resumeMessage(item.id)}
    >
      {hasIcon ? (
        <span className={styles.icon} aria-hidden="true">
          {item.icon === undefined ? defaultIcon(item.type) : item.icon}
        </span>
      ) : null}
      <span className={styles.content}>{item.content}</span>
    </div>
  );
}

/**
 * 轻提示的出口：把 store 里的提示一条条画成 antd message 的卡片。
 * 挂一次即可（通常放根布局）；它本身不渲染任何可见内容，直到有人调用 message.*。
 */
export function MessageHost() {
  const items = useMessages();
  const currentConfig = useMessageConfig();

  return (
    <div
      className={styles.layer}
      style={{ top: currentConfig.top }}
      aria-live="polite"
      aria-atomic="false"
    >
      {items.map((item) => (
        <MessageNotice key={item.id} item={item} />
      ))}
    </div>
  );
}

function isMessageArgs(value: ReactNode | MessageArgs): value is MessageArgs {
  return (
    typeof value === "object" &&
    value !== null &&
    !isValidElement(value) &&
    "content" in value
  );
}

function toMessageArgs(
  content: ReactNode | MessageArgs,
  type: MessageType,
): MessageArgs {
  if (isMessageArgs(content)) return { ...content, type };
  return { content, type };
}

function typedOpen(type: MessageType): TypeOpen {
  return (content, duration, onClose) => {
    const base = toMessageArgs(content, type);
    if (typeof duration === "function") {
      return openMessage({ ...base, onClose: base.onClose ?? duration });
    }
    return openMessage({
      ...base,
      duration: base.duration ?? duration,
      onClose: base.onClose ?? onClose,
    });
  };
}

/**
 * 静态 API（和 antd 一样用）：
 *   message.success("已保存")、message.error("失败", 5)、message.loading("…", 0)
 * 方法返回的函数可以直接调用关闭这一条；也可以 await 它（关闭后得到 true）。
 */
export const message: MessageApi = {
  open: (args) => openMessage(args),
  info: typedOpen("info"),
  success: typedOpen("success"),
  warning: typedOpen("warning"),
  error: typedOpen("error"),
  loading: typedOpen("loading"),
  destroy: (key) => destroyMessages(key),
  config: (next) => setMessageConfig(next),
};
