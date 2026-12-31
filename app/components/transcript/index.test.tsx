// @vitest-environment jsdom
// ============================================================
// transcript/index.test.tsx —— 过程组头的展开 / 收起（2026-12-31 运行中也可折）
// ============================================================
// 为什么是 jsdom：这是渲染层的交互（按钮是否可点、点击后 aria-expanded 变不变），
// 数据层推不出来；用真挂载确认「运行中也能手动收起」。
// ============================================================

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TranscriptTurn } from "@/app/lib/transcript";
import { Transcript } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// 真实形态：模型调了 bash、结果还没回来 —— 转录折叠给的就是 status "pending"、
// result 空串（app/lib/transcript/index.ts 的 toolCall → ProcessStep 分支）。
const runningTurn: TranscriptTurn = {
  index: 0,
  prompt: "帮我跑一下测试",
  at: 1,
  steps: [
    {
      kind: "tool",
      id: "call-1",
      name: "bash",
      category: "command",
      args: { command: "npm test" },
      status: "pending",
      result: "",
    },
  ],
  answer: "",
  status: "ok",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(turn: TranscriptTurn, streaming: boolean): void {
  act(() => {
    root.render(
      <Transcript
        turns={[turn]}
        streaming={streaming}
        toolOutputs={undefined}
        liveSince={undefined}
      />,
    );
  });
}

function head(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>("[aria-expanded]");
  if (button === null) throw new Error("找不到过程组头");
  return button;
}

describe("过程组头的展开 / 收起", () => {
  it("运行中有步骤：头可点，默认展开，点一下收起、再点展开", () => {
    render(runningTurn, true);
    expect(head().disabled).toBe(false);
    expect(head().getAttribute("aria-expanded")).toBe("true");
    expect(head().textContent).toContain("正在执行 bash…");
    // 行首箭头 16px（2026-12-31 二改：视觉对齐，见 4.16）
    expect(head().querySelector("svg")?.getAttribute("width")).toBe("16");

    act(() => head().click());
    expect(head().getAttribute("aria-expanded")).toBe("false");

    act(() => head().click());
    expect(head().getAttribute("aria-expanded")).toBe("true");
  });

  it("运行中手动收起后跑完：保持收起，不被默认规则弹回", () => {
    render(runningTurn, true);
    act(() => head().click());
    expect(head().getAttribute("aria-expanded")).toBe("false");

    render(runningTurn, false);
    expect(head().getAttribute("aria-expanded")).toBe("false");
  });

  it("运行中没点过、跑完：自动收起（老规则不变）", () => {
    render(runningTurn, true);
    expect(head().getAttribute("aria-expanded")).toBe("true");

    render(runningTurn, false);
    expect(head().getAttribute("aria-expanded")).toBe("false");
  });

  it("还没有步骤：头不可点、没有 aria-expanded", () => {
    // prompt 留空：不渲染用户气泡下的「复制」按钮，页面上只剩过程组头这一颗按钮
    render({ ...runningTurn, prompt: "", steps: [] }, true);
    const button = container.querySelector<HTMLButtonElement>("button");
    expect(button?.disabled).toBe(true);
    expect(container.querySelector("[aria-expanded]")).toBeNull();
  });
});

function rowButton(text: string): HTMLButtonElement {
  const button = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button"),
  ).find((candidate) => (candidate.textContent ?? "").includes(text));
  if (button === undefined) throw new Error(`找不到包含「${text}」的按钮`);
  return button;
}

describe("过程行的行首图标（2026-12-31：同一格两态）", () => {
  // 行首那一格的「悬停 / 展开换箭头」由 CSS 开关（jsdom 不算样式），
  // 这里守住结构前提：**两枚图标都在同一格里**，且点击仍能展开 / 收起。
  it("工具行：行首同一格内有类别图标 + 折叠箭头，点击可展开", () => {
    render(
      {
        ...runningTurn,
        prompt: "",
        steps: [
          {
            kind: "tool",
            id: "call-1",
            name: "bash",
            category: "command",
            args: { command: "pnpm lint" },
            status: "ok",
            result: "ok",
          },
        ],
      },
      true,
    );
    const row = rowButton("bash");
    const icons = row.querySelectorAll("svg");
    expect(icons).toHaveLength(2);
    // 尺寸（2026-12-31 二改「视觉对齐」）：类别图标 14px、箭头 16px
    expect(icons[0].getAttribute("width")).toBe("14");
    expect(icons[1].getAttribute("width")).toBe("16");
    expect(row.getAttribute("aria-expanded")).toBe("false");

    act(() => row.click());
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("原始 JSON");
  });

  it("思考行：灯泡与箭头同在一格（两个 svg），点击展开", () => {
    render(
      {
        ...runningTurn,
        prompt: "",
        steps: [{ kind: "reasoning", text: "先把行首统一成一格。" }],
      },
      true,
    );
    const row = rowButton("思考");
    const icons = row.querySelectorAll("svg");
    expect(icons).toHaveLength(2);
    expect(icons[0].getAttribute("width")).toBe("14");
    expect(icons[1].getAttribute("width")).toBe("16");
    expect(row.getAttribute("aria-expanded")).toBe("false");

    act(() => row.click());
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("先把行首统一成一格。");
  });

  it("技能注入行：同样带类别图标 + 折叠箭头", () => {
    render(
      {
        ...runningTurn,
        prompt: "",
        steps: [
          {
            kind: "note",
            note: "skill",
            label: "上下文注入",
            name: "code-review",
            text: "---\nname: code-review\n---",
          },
        ],
      },
      true,
    );
    const icons = rowButton("/code-review").querySelectorAll("svg");
    expect(icons).toHaveLength(2);
    expect(icons[0].getAttribute("width")).toBe("14");
    expect(icons[1].getAttribute("width")).toBe("16");
  });
});
