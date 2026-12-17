// trace-viewer 的层级渲染：用 renderToStaticMarkup（node 环境）验真实 JSX 输出，
// 不需要 jsdom —— 折叠交互交给原生 <details>，这里只守"父子是否按树渲染"。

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

describe("TraceViewer —— 嵌套调用按父子树渲染", () => {
  it("父行带内部调用计数；子行带 #序号、审批信号与耗时", () => {
    const html = renderToStaticMarkup(
      <TraceViewer fold={makeFold()} runs={[run]} loading={false} />,
    );

    expect(html).toContain("内部调用 2 次");
    expect(html).toContain("1 失败");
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
  });
});
