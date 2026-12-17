// trace-viewer 的首屏渲染：用 renderToStaticMarkup（node 环境）验真实 JSX 输出。
// 选中 / 搜索 / 折叠交互由纯函数测试 + 浏览器手工验收守住；这里守结构、
// 默认态（最后一条记录选中、子调用展开）和静态文案。

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentEvent } from "@/lib/types";
import type { TraceEntry, TraceMeta } from "@/lib/trace";
import { foldTrace } from "@/app/lib/trace-steps";
import { TraceViewer } from "./index";

function entry(seq: number, ts: number, event: AgentEvent): TraceEntry {
  return { seq, runId: "run_test", ts, event };
}

function result(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

function makeFold() {
  return foldTrace([
    {
      runIndex: 0,
      entries: [
        entry(1, 1_000, { type: "turn_start", turn: 1 }),
        entry(2, 1_010, {
          type: "tool_execution_start",
          toolCallId: "call_a",
          toolName: "codemode",
          args: { code: 'await tools.hidden_echo({ value: "x" })' },
        }),
        entry(3, 1_060, {
          type: "tool_execution_start",
          toolCallId: "call_a#1",
          toolName: "hidden_echo",
          args: { value: "x" },
          parentToolCallId: "call_a",
        }),
        entry(4, 1_100, {
          type: "tool_permission",
          toolCallId: "call_a#1",
          toolName: "hidden_echo",
          action: "block",
          reason: "脚本里也不能绕过审批",
          originalArgs: { value: "x" },
          args: { value: "x" },
          parentToolCallId: "call_a",
        }),
        entry(5, 1_220, {
          type: "tool_execution_end",
          toolCallId: "call_a#1",
          toolName: "hidden_echo",
          result: result("blocked"),
          isError: true,
          parentToolCallId: "call_a",
        }),
        entry(6, 1_300, {
          type: "tool_execution_start",
          toolCallId: "call_a#2",
          toolName: "hidden_echo",
          args: { value: "y" },
          parentToolCallId: "call_a",
        }),
        entry(7, 1_500, {
          type: "tool_execution_end",
          toolCallId: "call_a#2",
          toolName: "hidden_echo",
          result: result("ok"),
          isError: false,
          parentToolCallId: "call_a",
        }),
        entry(8, 1_600, {
          type: "tool_execution_end",
          toolCallId: "call_a",
          toolName: "codemode",
          result: result("done"),
          isError: false,
        }),
      ],
    },
  ]);
}

const run: TraceMeta = {
  runId: "run_test",
  model: "deepseek-chat",
  sessionId: "s_test",
  startedAt: 1_000,
  completed: true,
  bytes: 100,
};

describe("TraceViewer —— C20 首屏", () => {
  it("密列表 + 泳道 + 检查器同时出现；父子树默认展开", () => {
    const html = renderToStaticMarkup(
      <TraceViewer fold={makeFold()} runs={[run]} loading={false} />,
    );

    expect(html).toContain("↳ 2 次 · 1 失败");
    expect(html).toContain("#1");
    expect(html).toContain("#2");
    expect(html).toContain("hidden_echo");
    expect(html).toContain("脚本里也不能绕过审批");
    expect(html).toContain("160ms");
    expect(html).toContain("200ms");

    // 父子记录都渲染出来；层级本身由 trace-layout 测试守，这里守住真实 JSX 没有漏渲染
    const parentStart = html.indexOf('data-trace-id="0:2"');
    const childStart = html.indexOf('data-trace-id="0:3"');
    expect(parentStart).toBeGreaterThanOrEqual(0);
    expect(childStart).toBeGreaterThan(parentStart);

    // 顶部是泳道，不是旧的竖轴大卡片
    expect(html).toContain('aria-label="时间泳道总览"');
    expect(html).toContain('data-tone="tool"');
    expect(html).toContain("点色块定位");

    // 工具栏：搜索 + 两个按钮，旧读数「步」已改成「条记录」
    expect(html).toContain('aria-label="筛选轨迹记录"');
    expect(html).toContain("只看错误");
    expect(html).toContain("下一个错误");
    expect(html).toContain("4</b> 条记录");

    // 检查器默认跟着最后一条记录；工具 tab 是 参数 / 结果 / 计时
    expect(html).toContain("参数");
    expect(html).toContain("结果");
    expect(html).toContain("计时");
    expect(html).toContain("完整入参");

    // 箭头热区是按钮（32×24 这个尺寸由 CSS 模块守），默认展开
    expect(html).toContain('aria-label="展开或折叠内部调用"');
    expect(html).toContain('aria-expanded="true"');
  });
});
