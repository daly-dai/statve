// ============================================================
// request-view-window —— 上下文列表的「首 2 + 尾 3 + 每次一页」
// ============================================================
// 为什么是纯函数、住 `app/lib`：长会话（300~400 轮）的页面成本在 **DOM** ——
// 1500 条消息一次挂上就是上万节点。这是个纯数据变换，不该绑在 React 状态上
// （AGENTS 11.9「hook 管状态，纯函数管变换」），也就能在 node 里直接测。
//
// ⚠️ 边界是最容易错的地方（`<= 5` 时不需要折叠、`extra` 超过中间段时不能重复取），
// 所以它有自己的单测；组件只负责持有 `extra` 这个数字。

import type { RequestContextItem } from "@/app/lib/request-view";

export type WindowedContext = {
  visible: RequestContextItem[];
  hidden: number;
};

/** 首 2 条 + 尾 3 条；`extra` 从中间往上多取（调用方每次给一页） */
export function contextWindow(
  items: readonly RequestContextItem[],
  extra: number,
): WindowedContext {
  if (items.length <= 5) return { visible: [...items], hidden: 0 };

  const middle = items.slice(2, items.length - 3);
  const take = Math.min(Math.max(extra, 0), middle.length);
  return {
    visible: [
      ...items.slice(0, 2),
      ...middle.slice(0, take),
      ...items.slice(-3),
    ],
    hidden: middle.length - take,
  };
}
