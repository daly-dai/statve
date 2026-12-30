// ============================================================
// session-bar/index.test.tsx —— 右栏第一行只显示标题（2026-12-30）
// ============================================================
// 为什么在渲染层测：这条 bug 的根因是「顶部栏拿什么当显隐判据」——
// 模型选择器取回的默认模型是异步的，顶部若跟着它从 0 撑到 40px，居中的
// 输入台就会跳一下。现在顶部只接收标题、不再接收模型名，这里钉住：
// 没标题（新会话）整行收起；有标题时渲染的文本只有标题本身。

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionBar } from ".";

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

describe("SessionBar 只显示会话标题", () => {
  it("新会话（标签为空）整行收起，不渲染任何文字", () => {
    const html = renderToStaticMarkup(<SessionBar label="" />);
    expect(html).toContain("data-empty");
    expect(textOf(html)).toBe("");
  });

  it("默认标题「新会话」也收起", () => {
    const html = renderToStaticMarkup(<SessionBar label="新会话" />);
    expect(html).toContain("data-empty");
    expect(textOf(html)).toBe("");
  });

  it("有标题时只渲染标题本身，没有别的文字", () => {
    const html = renderToStaticMarkup(<SessionBar label="修复新建会话抖动" />);
    expect(html).not.toContain("data-empty");
    expect(html).toContain("<h1");
    expect(textOf(html)).toBe("修复新建会话抖动");
  });
});
