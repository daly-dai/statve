// trace-display 的纯函数：入参摘要 / 参数展示 / 行元信息 / Markdown 判定。
// 夹具都按真实记录形状写；不碰 React，node 环境直接测。

import { describe, expect, it } from "vitest";
import type { TraceMeta } from "@/lib/trace";
import type { TraceRecord } from "../trace-steps";
import {
  argSnippetOf,
  isMarkdownText,
  paramsOf,
  rowMetaOf,
  summarizeChildren,
} from "./index";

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

const run: TraceMeta = {
  runId: "run_test",
  model: "deepseek-chat",
  sessionId: "s_test",
  startedAt: 900,
  completed: true,
  bytes: 100,
};

describe("argSnippetOf：工具行的入参摘要", () => {
  it("codemode 的 code 字段压成一行给列表让位", () => {
    const rec = record({
      id: "0:1",
      label: "codemode",
      argsText: JSON.stringify({
        code: 'const q = { days: 3 };\nreturn await api("weather");',
      }),
    });
    expect(argSnippetOf(rec)).toBe(
      'const q = { days: 3 }; return await api("weather");',
    );
  });

  it("天气工具优先显示 city_name / days / granularity / detail", () => {
    const rec = record({
      id: "0:2",
      label: "get_forecast",
      argsText: JSON.stringify({
        units: "metric",
        days: 2,
        city_name: "Seoul",
        granularity: "hourly",
      }),
    });
    expect(argSnippetOf(rec)).toBe(
      'city_name: "Seoul" · days: 2 · granularity: "hourly"',
    );
  });

  it("不合法 JSON 原样压成一行，不猜结构", () => {
    const rec = record({ id: "0:3", argsText: "{\n not json" });
    expect(argSnippetOf(rec)).toBe("{ not json");
  });
});

describe("paramsOf：参数 tab 的展示", () => {
  it("codemode 取 code 原文，保留换行（不展示 JSON 转义）", () => {
    const rec = record({
      id: "0:1",
      label: "codemode",
      argsText: JSON.stringify({ code: "const a = 1;\nreturn a;" }),
    });
    expect(paramsOf(rec)).toBe("const a = 1;\nreturn a;");
  });

  it("普通工具 JSON 2 空格缩进", () => {
    const rec = record({
      id: "0:2",
      label: "get_forecast",
      argsText: '{"days":3,"city_name":"Tokyo"}',
    });
    expect(paramsOf(rec)).toBe('{\n  "days": 3,\n  "city_name": "Tokyo"\n}');
  });

  it("非法 JSON 保持原文；空参数显示破折号", () => {
    expect(paramsOf(record({ id: "0:3", argsText: "{oops" }))).toBe("{oops");
    expect(paramsOf(record({ id: "0:4" }))).toBe("—");
  });
});

describe("rowMetaOf：开始偏移 + 已有读数，不编造耗时", () => {
  it("工具：有耗时带耗时，缺耗时按 run 是否结束显示运行中 / 中断", () => {
    const rec = record({ id: "0:1", durationMs: 250 });
    expect(rowMetaOf(rec, 900, run)).toBe("+0.10s · 250ms");
    const running = record({ id: "0:2" });
    expect(rowMetaOf(running, 900, run)).toBe("+0.10s · 运行中");
    expect(rowMetaOf(running, 900, { ...run, completed: false })).toBe(
      "+0.10s · 中断",
    );
  });

  it("用户 / 模型 / 信号沿用各自的读数", () => {
    expect(rowMetaOf(record({ id: "0:1", kind: "user", chars: 24 }), 990)).toBe(
      "+0.01s · 24 字",
    );
    expect(
      rowMetaOf(record({ id: "0:2", kind: "model", tokens: 7_119 }), 900),
    ).toBe("+0.10s · 7.1k tok");
    expect(rowMetaOf(record({ id: "0:3", kind: "signal" }), 900)).toBe(
      "+0.10s",
    );
  });
});

describe("summarizeChildren：内部调用计数", () => {
  it("只数工具/错误，递归多层；审批信号不算调用但错误算失败", () => {
    const summary = summarizeChildren([
      {
        record: record({ id: "0:2", kind: "signal" }),
        children: [],
      },
      {
        record: record({ id: "0:3", kind: "tool" }),
        children: [
          { record: record({ id: "0:4", kind: "error" }), children: [] },
        ],
      },
    ]);
    expect(summary).toEqual({ calls: 2, errors: 1 });
  });
});

describe("isMarkdownText：按内容识别，不按工具名", () => {
  it("真实天气 Markdown 与带表格的最终回答判为 Markdown", () => {
    expect(
      isMarkdownText("## 2026/12/17\n\n**Temperature:** 4°C\n\n- one\n- two"),
    ).toBe(true);
    expect(
      isMarkdownText("| 项目 | 首尔 |\n|---|---|\n| 气温 | **4°C** |"),
    ).toBe(true);
  });

  it("看起来像 JSON 的对象、纯文本都落回原文", () => {
    expect(isMarkdownText('{\n "Seoul": [\n "00:00 | 4°C"\n ]\n}')).toBe(false);
    expect(isMarkdownText("SEOUL\n接下来是纯文本")).toBe(false);
    expect(isMarkdownText("")).toBe(false);
  });
});
