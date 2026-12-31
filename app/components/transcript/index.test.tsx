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
