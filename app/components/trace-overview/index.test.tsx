// TraceOverview 的几何与语义编码：按真实 startedAt / durationMs 定位，
// 子调用不进泳道，错误 / 信号仍由 tone 区分。

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TraceRunWindow } from "@/app/lib/trace-layout";
import type { TraceRecord } from "@/app/lib/trace-steps";
import { TraceOverview } from "./index";

function record(partial: Partial<TraceRecord> & { id: string }): TraceRecord {
  return {
    kind: "tool",
    runIndex: 0,
    turn: 1,
    label: "tool",
    startedAt: 1_000,
    endedAt: 1_000,
    ...partial,
  };
}

const window: TraceRunWindow = {
  runIndex: 0,
  startedAt: 1_000,
  endedAt: 2_000,
  durationMs: 1_000,
};

describe("TraceOverview", () => {
  it("三条泳道 + 顶层节点；工具条宽度 = 实际耗时，子节点不进泳道", () => {
    const records = [
      record({
        id: "0:1",
        kind: "user",
        label: "指令",
        startedAt: 1_000,
        endedAt: 1_000,
      }),
      record({
        id: "0:2",
        kind: "model",
        label: "输出",
        startedAt: 1_100,
        endedAt: 1_200,
      }),
      record({
        id: "0:3",
        label: "get_forecast",
        startedAt: 1_200,
        endedAt: 1_500,
        durationMs: 300,
      }),
      record({
        id: "0:4",
        label: "child_only",
        parentId: "0:3",
        startedAt: 1_250,
        endedAt: 1_300,
        durationMs: 50,
      }),
    ];
    const html = renderToStaticMarkup(
      <TraceOverview
        records={records}
        runWindow={window}
        selectedId="0:3"
        onPick={() => {}}
      />,
    );

    expect(html).toContain('aria-label="时间泳道总览"');
    expect(html).toContain("第 1 次运行");
    expect(html).toContain("点色块定位");
    expect(html).toContain(">指令</span>");
    expect(html).toContain(">输出</span>");
    expect(html).toContain(">工具</span>");
    expect(html).toContain("left:20%;width:30%");
    expect(html).toContain(">get_forecast<");
    expect(html).not.toContain("child_only");
    expect(html).toContain('data-tone="user"');
    expect(html).toContain('data-tone="model"');
    expect(html).toContain('data-tone="tool"');
  });

  it("错误 / 信号的颜色语义不因落在工具泳道而丢；选中位置画 needle", () => {
    const records = [
      record({
        id: "0:1",
        label: "ok",
        startedAt: 1_000,
        endedAt: 1_100,
        durationMs: 100,
      }),
      record({
        id: "0:2",
        kind: "error",
        label: "bash",
        startedAt: 1_300,
        endedAt: 1_500,
        durationMs: 200,
      }),
      record({
        id: "0:3",
        kind: "signal",
        label: "审批拦截",
        startedAt: 1_600,
        endedAt: 1_600,
      }),
    ];
    const html = renderToStaticMarkup(
      <TraceOverview
        records={records}
        runWindow={window}
        selectedId="0:2"
        onPick={() => {}}
      />,
    );

    expect(html).toContain('data-tone="error"');
    expect(html).toContain('data-tone="signal"');
    expect(html.match(/data-tone=/g)?.length).toBe(3);
    expect(html).toContain("left:30%");
  });
});
