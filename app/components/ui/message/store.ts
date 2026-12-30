// ============================================================
// ui/message/store.ts —— 轻提示的全局队列（C159）
// ============================================================
// 为什么是模块级状态：antd message 的核心用法是「任何地方都能 message.success(...)」，
// 不用把提示状态从页面一层层往下传。这里就是那个「任何地方」落点：调用方往队列里塞，
// <MessageHost />（见 index.tsx）从队列里读并画出来。
//
// 计时也放在这里而不是组件里：同一条提示可能被「同一个 key 更新」重启计时，
// 悬停暂停 / 移开继续要按剩余时间算 —— 队列自己拿着才不会被 React 重渲染打断。
// ============================================================

import type { CSSProperties, MouseEvent, ReactNode } from "react";

/** 提示类型（对齐 antd message） */
export type MessageType = "info" | "success" | "warning" | "error" | "loading";

/** 发起一条提示时可以给的东西（字段对齐 antd 的 ArgsProps） */
export type MessageArgs = {
  /** 显示的内容；可以是文字，也可以是任意 React 能渲染的东西 */
  content: ReactNode;
  /** 类型，默认 "info" */
  type?: MessageType;
  /** 显示多久（秒）；0 = 不自动关；不传 = 用 message.config 的 duration（默认 3） */
  duration?: number;
  /** 这条提示的「身份证」：同一个 key 再调一次是更新它，而不是新增一条 */
  key?: string | number;
  /** 自定义图标；传 null 表示不要图标 */
  icon?: ReactNode;
  /** 提示关闭（从画面上移除）时调用 */
  onClose?: () => void;
  /** 用户点这条提示时调用 */
  onClick?: (event: MouseEvent<HTMLDivElement>) => void;
  /** 追加到卡片上的类名 */
  className?: string;
  /** 追加到卡片上的行内样式 */
  style?: CSSProperties;
};

/** 全局配置（对齐 antd 的 ConfigOptions 里当前做得到的部分） */
export type MessageConfig = {
  /** 距视口顶部多远；数字按 px。默认 8 */
  top?: number | string;
  /** 每条提示默认显示多久（秒）。默认 3 */
  duration?: number;
  /** 同屏最多几条；超了先把最旧的挤出去。不设 = 不限制 */
  maxCount?: number;
};

/** 一条提示的渲染形状（给 <MessageHost /> 看的部分） */
export type MessageItem = {
  id: number;
  key?: string | number;
  type: MessageType;
  content: ReactNode;
  icon?: ReactNode;
  onClick?: (event: MouseEvent<HTMLDivElement>) => void;
  className?: string;
  style?: CSSProperties;
  /** 正在退场：画面上还在，但已经在播放退场动画 */
  leaving: boolean;
};

/**
 * message.success(...) 返回的东西：
 * 可以直接当函数调用来关掉这一条（`close()`），也可以 `await` 它（关闭时得到 true）。
 */
export type MessageHandle = (() => void) & PromiseLike<boolean>;

type StoreConfig = Required<Pick<MessageConfig, "top" | "duration">> & {
  maxCount?: number;
};

type InternalItem = MessageItem & {
  duration: number;
  remainingMs: number;
  startedAt: number;
  paused: boolean;
  autoTimer?: ReturnType<typeof setTimeout>;
  leaveTimer?: ReturnType<typeof setTimeout>;
  onCloses: Array<() => void>;
  resolvers: Array<(closed: boolean) => void>;
};

/** 退场动画时长（ms）；必须与 index.module.css 的 messageLeave 一致 */
const EXIT_MS = 200;

const EMPTY_ITEMS: readonly MessageItem[] = [];
const INITIAL_CONFIG: StoreConfig = { top: 8, duration: 3 };

let items: InternalItem[] = [];
let nextId = 0;
let config: StoreConfig = INITIAL_CONFIG;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function findItem(id: number): InternalItem | undefined {
  return items.find((item) => item.id === id);
}

function stopAutoTimer(item: InternalItem): void {
  if (item.autoTimer !== undefined) {
    clearTimeout(item.autoTimer);
    item.autoTimer = undefined;
  }
}

/** 起表。已经停着（duration 0 / 暂停中 / 已退场）就不动 */
function startAutoTimer(item: InternalItem): void {
  if (
    item.duration <= 0 ||
    item.leaving ||
    item.paused ||
    item.autoTimer !== undefined
  ) {
    return;
  }
  item.startedAt = Date.now();
  item.autoTimer = setTimeout(() => {
    item.autoTimer = undefined;
    closeMessage(item.id);
  }, item.remainingMs);
}

// ---------- 订阅（给 useSyncExternalStore 用） ----------

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSnapshot(): readonly MessageItem[] {
  return items;
}

export function getServerSnapshot(): readonly MessageItem[] {
  return EMPTY_ITEMS;
}

export function getConfigSnapshot(): StoreConfig {
  return config;
}

export function getServerConfigSnapshot(): StoreConfig {
  return INITIAL_CONFIG;
}

// ---------- 提示的生命周期 ----------

/** 进入退场：先播 200ms 动画，再从队列里真正移除 */
export function closeMessage(id: number): void {
  const item = findItem(id);
  if (!item || item.leaving) return;
  stopAutoTimer(item);
  item.leaving = true;
  items = [...items];
  notify();
  item.leaveTimer = setTimeout(() => {
    removeMessage(id);
  }, EXIT_MS);
}

function removeMessage(id: number): void {
  const item = findItem(id);
  if (!item) return;
  stopAutoTimer(item);
  if (item.leaveTimer !== undefined) {
    clearTimeout(item.leaveTimer);
    item.leaveTimer = undefined;
  }
  items = items.filter((entry) => entry.id !== id);
  notify();
  for (const onClose of item.onCloses) onClose();
  for (const resolve of item.resolvers) resolve(true);
  item.onCloses = [];
  item.resolvers = [];
}

/** 鼠标 / 键盘焦点落上来：把已经过去的时间从剩余里扣掉，停表 */
export function pauseMessage(id: number): void {
  const item = findItem(id);
  if (!item || item.paused || item.leaving) return;
  if (item.autoTimer !== undefined) {
    clearTimeout(item.autoTimer);
    item.autoTimer = undefined;
    item.remainingMs = Math.max(
      0,
      item.remainingMs - (Date.now() - item.startedAt),
    );
    item.startedAt = 0;
  }
  item.paused = true;
}

/** 移开 / 焦点离开：按剩余时间继续，不是重新给满时长 */
export function resumeMessage(id: number): void {
  const item = findItem(id);
  if (!item || !item.paused) return;
  item.paused = false;
  startAutoTimer(item);
}

/** 关掉一条（key 不传 = 全部关掉）；和 antd 一样按 key 或「全部」找目标 */
export function destroyMessages(key?: string | number): void {
  const targets =
    key === undefined ? items : items.filter((item) => item.key === key);
  for (const item of targets) closeMessage(item.id);
}

// ---------- 新开 / 更新一条 ----------

function normalizeDuration(duration: number): number {
  if (!Number.isFinite(duration) || duration < 0) return 0;
  return duration;
}

/** 超过 maxCount 时，把最旧的（不含正在退场的）先送去退场 */
function evictOverflow(): void {
  const limit = config.maxCount;
  if (limit === undefined || limit <= 0) return;
  const visible = items.filter((item) => !item.leaving);
  while (visible.length >= limit) {
    const oldest = visible.shift();
    if (!oldest) break;
    closeMessage(oldest.id);
  }
}

function openItem(input: {
  content: ReactNode;
  type: MessageType;
  duration: number;
  args: MessageArgs;
  settle: (closed: boolean) => void;
}): number {
  const { content, type, duration, args, settle } = input;
  const id = ++nextId;
  const item: InternalItem = {
    id,
    key: args.key,
    type,
    content,
    icon: args.icon,
    onClick: args.onClick,
    className: args.className,
    style: args.style,
    leaving: false,
    duration,
    remainingMs: normalizeDuration(duration) * 1000,
    startedAt: 0,
    paused: false,
    onCloses: args.onClose ? [args.onClose] : [],
    resolvers: [settle],
  };
  evictOverflow();
  items = [...items, item];
  notify();
  startAutoTimer(item);
  return id;
}

function updateItem(input: {
  item: InternalItem;
  content: ReactNode;
  type: MessageType;
  duration: number;
  args: MessageArgs;
  settle: (closed: boolean) => void;
}): number {
  const { item, content, type, duration, args, settle } = input;
  stopAutoTimer(item);
  if (item.leaveTimer !== undefined) {
    clearTimeout(item.leaveTimer);
    item.leaveTimer = undefined;
  }
  item.type = type;
  item.content = content;
  item.duration = duration;
  item.icon = args.icon;
  item.onClick = args.onClick;
  item.className = args.className;
  item.style = args.style;
  item.leaving = false;
  item.paused = false;
  item.remainingMs = normalizeDuration(duration) * 1000;
  if (args.onClose) item.onCloses.push(args.onClose);
  item.resolvers.push(settle);
  items = [...items];
  notify();
  startAutoTimer(item);
  return item.id;
}

/**
 * 往队列里放一条提示。
 * 没 key 或找不到同 key ⇒ 新增；找到同 key ⇒ 原地更新内容并重新计时（和 antd 一样不多出一条）。
 */
export function openMessage(args: MessageArgs): MessageHandle {
  let settle: (closed: boolean) => void = () => {};
  const closed = new Promise<boolean>((resolve) => {
    settle = resolve;
  });

  const type = args.type ?? "info";
  const duration = normalizeDuration(args.duration ?? config.duration);
  const existing =
    args.key === undefined
      ? undefined
      : items.find((item) => item.key === args.key);

  const id = existing
    ? updateItem({
        item: existing,
        content: args.content,
        type,
        duration,
        args,
        settle,
      })
    : openItem({ content: args.content, type, duration, args, settle });

  const handle = (() => closeMessage(id)) as MessageHandle;
  handle.then = closed.then.bind(closed) as MessageHandle["then"];
  return handle;
}

/** 改全局默认（top / duration / maxCount），只影响之后新开的提示 */
export function setMessageConfig(next: MessageConfig): void {
  config = {
    top: next.top ?? config.top,
    duration:
      next.duration === undefined
        ? config.duration
        : normalizeDuration(next.duration),
    maxCount: next.maxCount ?? config.maxCount,
  };
  notify();
}

/** 只给测试用：清空队列并恢复默认配置（不会触发各条的 onClose / Promise） */
export function resetMessageStore(): void {
  for (const item of items) {
    stopAutoTimer(item);
    if (item.leaveTimer !== undefined) clearTimeout(item.leaveTimer);
  }
  items = [];
  nextId = 0;
  config = INITIAL_CONFIG;
  notify();
}
