// ============================================================
// app/lib/mcp-events/index.test.ts
// ============================================================
// 夹具形状取自 `lib/mcp/manager` 四处 emit 的真实内容（detail 就是那些字符串）。
// ============================================================

import { describe, expect, it } from "vitest";
import { formatEventTime, newestFirst, toEventViews } from ".";

/** 一个固定时刻：2026-12-10 10:02:51（本地时区）—— 断言时间戳格式化时要用 */
const AT = new Date(2026, 11, 10, 10, 2, 51).getTime();

describe("toEventViews", () => {
  it("四个已知 kind 各有中文标签与色调（账页上的点形靠它区分）", () => {
    const views = toEventViews([
      { ts: AT, kind: "connected", server: "weather", detail: "6 把工具" },
      {
        ts: AT + 1,
        kind: "tools-changed",
        server: "weather",
        detail: "6 → 5 把工具",
      },
      { ts: AT + 2, kind: "disconnected", server: "weather" },
      {
        ts: AT + 3,
        kind: "failed",
        server: "stall",
        detail: "60s 内没有完成握手",
      },
    ]);

    expect(views.map((view) => view.label)).toEqual([
      "已连上",
      "工具变了",
      "掉线",
      "失败",
    ]);
    expect(views.map((view) => view.tone)).toEqual([
      "connected",
      "changed",
      "disconnected",
      "failed",
    ]);
    expect(views[0].detail).toBe("6 把工具");
  });

  it("未知 kind 原样显示 —— 不吃行（排障时最该看见的往往就是没见过的那条）", () => {
    const [view] = toEventViews([
      { ts: AT, kind: "retrying", server: "weather" },
    ]);

    expect(view.label).toBe("retrying");
    expect(view.tone).toBe("unknown");
  });

  it("顺序保持文件里的时间序；`newestFirst` 才是界面序", () => {
    const views = toEventViews([
      { ts: AT, kind: "connected", server: "a" },
      { ts: AT + 1000, kind: "failed", server: "b" },
    ]);

    expect(views.map((view) => view.server)).toEqual(["a", "b"]);
    expect(newestFirst(views).map((view) => view.server)).toEqual(["b", "a"]);
  });

  it("没有 detail 的条目不带这个键（渲染时好判空，不做假值）", () => {
    const [view] = toEventViews([{ ts: AT, kind: "connected", server: "a" }]);
    expect("detail" in view).toBe(false);
  });
});

describe("formatEventTime", () => {
  it("HH:MM:SS，补零", () => {
    expect(formatEventTime(new Date(2026, 11, 10, 9, 5, 3).getTime())).toBe(
      "09:05:03",
    );
  });
});
