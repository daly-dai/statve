// @vitest-environment jsdom
// ============================================================
// transcript-pane/index.test.tsx —— 顶部「已到开头」什么时候才该出现
// ============================================================
// 为什么是 jsdom：这一条是渲染条件（TranscriptPane 里的 atHistoryStart），
// 数据层推不出来；用真挂载确认「新会话第一条消息」不会出现这句提示。
// ============================================================

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TranscriptTurn } from "@/app/lib/transcript";
import { TranscriptPane } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const turn: TranscriptTurn = {
  index: 0,
  prompt: "你好",
  at: 1,
  steps: [],
  answer: "你好",
  status: "ok",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // jsdom 没有实现 scrollTo；TranscriptPane 的吸底 useLayoutEffect 会调用它
  HTMLElement.prototype.scrollTo = () => {};
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(input: {
  olderCursor: string | null;
  olderLoadedSeq: number;
  loadingOlder?: boolean;
}): void {
  act(() => {
    root.render(
      <TranscriptPane
        turns={[turn]}
        streaming={false}
        toolOutputs={undefined}
        liveSince={undefined}
        compacting={false}
        olderCursor={input.olderCursor}
        loadingOlder={input.loadingOlder ?? false}
        olderError=""
        historyLoading={false}
        historyError=""
        olderLoadedSeq={input.olderLoadedSeq}
        onLoadOlder={() => {}}
        onRetryHistory={() => {}}
        command={{ running: false, feedback: "" }}
      />,
    );
  });
}

function historyNoteText(): string {
  return (
    container.querySelector('[data-role="history-note"]')?.textContent ?? ""
  );
}

describe("转录稿顶部「已到开头」", () => {
  it("新会话发第一条消息：还没翻过更早的页，不显示「已到开头」", () => {
    render({ olderCursor: null, olderLoadedSeq: 0 });
    expect(historyNoteText()).not.toContain("已到开头");
  });

  it("真的往前翻过页并且到了开头：才显示「已到开头」", () => {
    render({ olderCursor: null, olderLoadedSeq: 1 });
    expect(historyNoteText()).toContain("已到开头");
  });

  it("还有更早的页 / 正在取更早一页：不显示「已到开头」", () => {
    render({ olderCursor: "cursor-1", olderLoadedSeq: 1 });
    expect(historyNoteText()).not.toContain("已到开头");
    render({ olderCursor: null, olderLoadedSeq: 1, loadingOlder: true });
    expect(historyNoteText()).not.toContain("已到开头");
  });
});
