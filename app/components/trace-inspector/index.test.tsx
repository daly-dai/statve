// TraceInspector 的内容渲染：参数 / 结果 / 正文 / 计时。
// 用 renderToStaticMarkup 验真实 JSX（含复用 app/markdown 的输出），不点交互。

import { describe, expect, it } from "vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TraceRunWindow } from "@/app/lib/trace-layout";
import type { TraceRecord } from "@/app/lib/trace-steps";
import { stepDiffOf } from "@/lib/line-diff";
import {
  TraceInspector,
  defaultInspectorTab,
  type InspectorTab,
} from "./index";

function record(partial: Partial<TraceRecord> & { id: string }): TraceRecord {
  return {
    kind: "tool",
    runIndex: 0,
    turn: 2,
    label: "codemode",
    startedAt: 1_100,
    endedAt: 1_600,
    ...partial,
  };
}

const window: TraceRunWindow = {
  runIndex: 0,
  startedAt: 1_000,
  endedAt: 1_700,
  durationMs: 700,
};

function render(
  target: TraceRecord,
  tab: InspectorTab,
  extra: Partial<ComponentProps<typeof TraceInspector>> = {},
) {
  return renderToStaticMarkup(
    <TraceInspector
      record={target}
      runWindow={window}
      activeTab={tab}
      onTabChange={() => {}}
      onGoto={() => {}}
      onClose={() => {}}
      {...extra}
    />,
  );
}

describe("TraceInspector —— 参数", () => {
  it("codemode 的 code 字段按脚本原文显示，不带 JSON 转义", () => {
    const html = render(
      record({
        id: "0:10",
        argsText: JSON.stringify({ code: "const a = 1;\nreturn a;" }),
      }),
      "params",
    );
    expect(html).toContain("const a = 1;\nreturn a;");
    expect(html).not.toContain("\\nreturn a;");
    expect(html).toContain("完整入参");
  });

  it("普通工具参数 JSON 缩进；结果非 Markdown 时仍是原文 pre", () => {
    const jsonHtml = render(
      record({
        id: "0:11",
        label: "get_forecast",
        argsText: '{"days":3,"city_name":"Tokyo"}',
      }),
      "params",
    );
    expect(jsonHtml).toContain("&quot;days&quot;: 3");

    const rawHtml = render(
      record({
        id: "0:12",
        resultText: '{\n "Seoul": [\n "00:00 | 4°C"\n ]\n}',
        durationMs: 500,
      }),
      "result",
    );
    expect(rawHtml).toContain("<pre");
    expect(rawHtml).not.toContain("<table>");
    expect(rawHtml).toContain("完整出参");
    expect(rawHtml).not.toContain("Markdown 已渲染");
  });
});

describe("TraceInspector —— Markdown", () => {
  it("结果里的 Markdown 由现有渲染器变成标题 / 表格", () => {
    const html = render(
      record({
        id: "0:13",
        resultText:
          "## Weather\n\n**Location:** Seoul\n\n| a | b |\n|---|---|\n| 1 | 2 |",
        durationMs: 500,
      }),
      "result",
    );
    expect(html).toContain("<h2>Weather</h2>");
    expect(html).toContain("<strong>Location:</strong>");
    expect(html).toContain("<table>");
    expect(html).toContain("Markdown 已渲染");
  });

  it("模型正文默认走 Markdown；tokens 读数仍来自记录", () => {
    const html = render(
      record({
        id: "0:14",
        kind: "model",
        label: "输出",
        text: "## 结论\n\n**冷**",
        chars: 4,
        tokens: 12_345,
      }),
      "text",
    );
    expect(html).toContain("<h2>结论</h2>");
    expect(html).toContain("<strong>冷</strong>");
    expect(html).toContain("12,345 tokens");
  });
});

describe("TraceInspector —— 改动 tab（C151）", () => {
  /** 走真管道算一份 diff（和 foldTrace 里用的是同一个 stepDiffOf） */
  function editDiff() {
    const diff = stepDiffOf({
      name: "edit_file",
      args: {
        path: "src/a.ts",
        oldText: "const a = 1;",
        newText: "const a = 2;",
      },
    });
    if (!diff) throw new Error("夹具应能算出 diff");
    return diff;
  }

  it("带 diff 的记录：多一个「改动」tab，且排在「参数」前面", () => {
    const html = render(record({ id: "0:20", diff: editDiff() }), "diff");

    expect(html).toContain(">改动</button>");
    expect(html.indexOf(">改动</button>")).toBeLessThan(
      html.indexOf(">参数</button>"),
    );
  });

  it("默认 tab：带 diff → 改动；没有 diff 的工具记录 → 参数", () => {
    expect(defaultInspectorTab(record({ id: "0:21", diff: editDiff() }))).toBe(
      "diff",
    );
    expect(defaultInspectorTab(record({ id: "0:22" }))).toBe("params");
  });

  it("改动 tab 复用 DiffBlock：能看到路径、+A −R 与增删行", () => {
    const html = render(record({ id: "0:23", diff: editDiff() }), "diff");

    expect(html).toContain("src/a.ts");
    expect(html).toContain("+1");
    expect(html).toContain("−1");
    expect(html).toContain("const a = 2;");
    expect(html).toContain("const a = 1;");
  });

  it("没有 diff 的记录：tab 条和以前一样，没有「改动」", () => {
    const html = render(record({ id: "0:24" }), "params");

    expect(html).not.toContain("改动");
    expect(html).toContain("参数");
    expect(html).toContain("结果");
    expect(html).toContain("计时");
  });

  it("头部有 × 关闭按钮（aria-label=关闭详情）", () => {
    const html = render(record({ id: "0:25" }), "params");

    expect(html).toContain('aria-label="关闭详情"');
  });
});

describe("TraceInspector —— 计时", () => {
  it("真实耗时给百分比 + 时间条；缺耗时明确写未记录", () => {
    const html = render(
      record({ id: "0:15", durationMs: 500, endedAt: 1_600 }),
      "timing",
      {
        childRecords: [
          record({
            id: "0:16",
            label: "read_file",
            startedAt: 1_200,
            endedAt: 1_300,
            durationMs: 100,
          }),
        ],
      },
    );
    expect(html).toContain("+0.10s");
    expect(html).toContain("500ms");
    expect(html).toContain("71.4%");
    expect(html).toContain("内部调用");
    expect(html).toContain("#1");
    expect(html).toContain("100ms");

    const missing = render(
      record({ id: "0:17", durationMs: undefined }),
      "timing",
    );
    expect(missing).toContain("未记录");
    expect(missing).toContain("没有编造耗时");
  });
});
