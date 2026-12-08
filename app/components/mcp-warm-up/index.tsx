"use client";

import { useEffect } from "react";
import { warmUpMcp } from "@/app/services/mcp";

// 挂在根布局里 —— **整个应用只跑一次**，页面一加载就开始连 MCP（2026-12-08 · D16）。
//
// 为什么是应用级、不是某一页：MCP 宿主本来就是进程级的单例（`lib/mcp/runtime` 挂在
// `globalThis` 上），跟"哪个页面"无关。以前要等用户发出第一条聊天消息才开始连，
// 于是整段连接时间都落在人身上（真机：第一条消息白等 20.06 秒）。
//
// 为什么不塞进 `app/page.tsx`：那一页已经顶到 500 行的 ESLint 上限（AGENTS 11.9），
// 再塞一个 effect 要么超限、要么得顺手拆页面。而预热本来就该住在这里。
//
// 为什么渲染 `null`：它不产出任何界面；失败也不该弹东西 —— 真正的失败会在读数
// 和提示词那一节（「还没连上的 MCP server」）里如实出现。
export function McpWarmUp() {
  useEffect(() => {
    warmUpMcp();
  }, []);

  return null;
}
