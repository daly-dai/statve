// @vitest-environment jsdom
// trace-viewer 的首屏渲染 + C152 的详情面板开 / 关。
// 首屏结构用 renderToStaticMarkup 验真实 JSX 输出；点击 / Esc / 新记录到达
// 这类「会动」的行为用 jsdom + createRoot 真挂载（C152 详案 §4.1）。
// 默认态：检查器**不渲染**（C152 改掉了原来「默认跟着最后一条」的兜底），
// 子调用默认展开。

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

/** 基础夹具的条目（一轮：codemode 里两次 hidden_echo，一次被审批拦下） */
function baseEntries(): TraceEntry[] {
  return [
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
  ];
}

/** 再后来的另一条工具调用（用于「新记录到达」） */
function bashEntryPair(): TraceEntry[] {
  return [
    entry(11, 1_800, {
      type: "tool_execution_start",
      toolCallId: "call_b",
      toolName: "bash",
      args: { command: "ls" },
    }),
    entry(12, 1_900, {
      type: "tool_execution_end",
      toolCallId: "call_b",
      toolName: "bash",
      result: result("ok"),
      isError: false,
    }),
  ];
}

function makeFold(extra: TraceEntry[] = []) {
  return foldTrace([{ runIndex: 0, entries: [...baseEntries(), ...extra] }]);
}

/** 追加一条顶层 edit_file（C151 的 diff 来源）—— 只加不替换基础夹具 */
function editEntryPair(): TraceEntry[] {
  return [
    entry(9, 1_700, {
      type: "tool_execution_start",
      toolCallId: "call_edit",
      toolName: "edit_file",
      args: {
        path: "src/a.ts",
        oldText: "const a = 1;",
        newText: "const a = 2;",
      },
    }),
    entry(10, 1_760, {
      type: "tool_execution_end",
      toolCallId: "call_edit",
      toolName: "edit_file",
      result: result("已改"),
      isError: false,
    }),
  ];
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
  it("密列表 + 泳道同时出现；父子树默认展开；详情面板默认不渲染（C152）", () => {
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

    // C152：默认没有详情面板（原来「跟着最后一条记录」的兜底去掉了）
    expect(html).not.toContain('aria-label="记录检查器"');
    expect(html).not.toContain("完整入参");

    // 箭头热区是按钮（32×24 这个尺寸由 CSS 模块守），默认展开
    expect(html).toContain('aria-label="展开或折叠内部调用"');
    expect(html).toContain('aria-expanded="true"');
  });
});

// ---- C152：真挂载（jsdom）—— 点击 / Esc / 新记录到达 ----

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 没实现这两个滚动 API（吸附跟随 effect 与「下一个错误」会调到）
  HTMLElement.prototype.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  // 禁掉底部 ServiceActivity 的取数（它 async setState 会冒出 act 警告；本文件不测它）
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function renderViewer(fold = makeFold()): void {
  act(() => {
    root.render(<TraceViewer fold={fold} runs={[run]} loading={false} />);
  });
}

function inspector(): HTMLElement | null {
  return container.querySelector<HTMLElement>('[aria-label="记录检查器"]');
}

function row(id: string): HTMLElement {
  const hit = container.querySelector<HTMLElement>(`[data-trace-id="${id}"]`);
  if (!hit) throw new Error(`找不到记录行 ${id}`);
  return hit;
}

function click(el: Element): void {
  act(() => {
    (el as HTMLElement).click();
  });
}

function buttonByText(text: string): HTMLButtonElement {
  const hit = Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(text),
  );
  if (!hit) throw new Error(`找不到按钮：${text}`);
  return hit;
}

/** 检查器当前选中的 tab 文案（aria-selected="true" 的那个） */
function activeTabLabel(): string | null {
  return (
    inspector()?.querySelector('[aria-selected="true"]')?.textContent ?? null
  );
}

describe("TraceViewer —— C152 详情面板开 / 关", () => {
  it("首屏：不渲染检查器，泳道总览还在，没有「当前位置」虚线", () => {
    renderViewer();

    expect(inspector()).toBeNull();
    const overview = container.querySelector('[aria-label="时间泳道总览"]');
    expect(overview).not.toBeNull();
    // 泳道里唯一的 <i> 就是 needle（当前位置虚线）
    expect(overview?.querySelector("i")).toBeNull();
  });

  it("点一条记录 → 检查器出现；点头部 × → 消失", () => {
    renderViewer();
    click(row("0:2"));

    expect(inspector()?.textContent).toContain("codemode");
    expect(activeTabLabel()).toBe("参数");

    const close = inspector()?.querySelector('[aria-label="关闭详情"]');
    expect(close).not.toBeNull();
    click(close!);
    expect(inspector()).toBeNull();
  });

  it("开着时点另一条 → 切换内容仍开着；再点已选中的同一行 → 收起", () => {
    renderViewer();
    click(row("0:2"));
    click(row("0:4"));

    expect(inspector()).not.toBeNull();
    expect(inspector()?.textContent).toContain("审批拦截");

    click(row("0:4"));
    expect(inspector()).toBeNull();
  });

  it("Esc 收起；焦点在输入框里按 Esc 不关", () => {
    renderViewer();
    click(row("0:2"));
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(inspector()).toBeNull();

    click(row("0:2"));
    const search = container.querySelector<HTMLInputElement>(
      'input[aria-label="筛选轨迹记录"]',
    );
    expect(search).not.toBeNull();
    act(() => {
      search!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(inspector()).not.toBeNull();
  });

  it("「下一个错误」即使目标是已选中的那条，也打开（不是 toggle）", () => {
    renderViewer();
    click(row("0:3"));
    expect(inspector()?.textContent).toContain("hidden_echo");

    click(buttonByText("下一个错误"));
    expect(inspector()).not.toBeNull();
    expect(inspector()?.textContent).toContain("hidden_echo");
  });

  it("泳道点同一个色块（onPick）也总是打开，不会 toggle 掉", () => {
    renderViewer();
    const ticks = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '[aria-label="时间泳道总览"] button',
      ),
    );
    const tick = ticks.find((item) =>
      item.getAttribute("aria-label")?.includes("tools.hidden_echo"),
    );
    expect(tick).toBeDefined();

    click(tick!);
    expect(inspector()).not.toBeNull();
    click(tick!);
    expect(inspector()).not.toBeNull();
  });

  it("新记录到达：面板关着 → 不自动弹开", () => {
    renderViewer(makeFold());
    expect(inspector()).toBeNull();

    renderViewer(makeFold(editEntryPair()));
    expect(inspector()).toBeNull();
  });

  it("新记录到达：面板开着（选中旧 edit_file）→ 还停在原那条，tab 不变", () => {
    renderViewer(makeFold(editEntryPair()));
    click(row("0:9")); // 顶层 edit_file：diff 默认 tab = 改动（C151）
    expect(activeTabLabel()).toBe("改动");

    renderViewer(makeFold([...editEntryPair(), ...bashEntryPair()]));
    expect(inspector()).not.toBeNull();
    expect(inspector()?.textContent).toContain("src/a.ts");
    expect(activeTabLabel()).toBe("改动");
  });
});
