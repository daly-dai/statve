// ============================================================
// ui/button/index.test.tsx —— 语义、状态与回调的机器判据（C141）
// ============================================================
// 和 ui/switch 一样不用 jsdom：renderToStaticMarkup 验真实的按钮标记，
// 再直接调用这个无 hook 组件返回元素的 onClick 验回调与守卫。
// 外观（颜色、圆角、悬停）由用户在真实页面上确认。

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from ".";

function htmlOf(input: {
  variant?: "primary" | "default" | "text";
  size?: "default" | "small";
  danger?: boolean;
  loading?: boolean;
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
  icon?: React.ReactNode;
}): string {
  return renderToStaticMarkup(
    <Button
      variant={input.variant}
      size={input.size}
      danger={input.danger}
      loading={input.loading}
      disabled={input.disabled}
      type={input.type}
      icon={input.icon}
    >
      保存
    </Button>,
  );
}

describe("ui/button 的渲染语义", () => {
  it("默认是 default / default 的原生 button，type 默认 button", () => {
    const html = htmlOf({});
    expect(html).toContain("<button");
    expect(html).toContain('type="button"');
    expect(html).toContain('data-variant="default"');
    expect(html).toContain('data-size="default"');
    expect(html).not.toContain("data-danger");
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("aria-busy");
    expect(html).toContain("保存");
  });

  it("variant / size / danger 落到 data 属性上，children 原样渲染", () => {
    const html = htmlOf({ variant: "primary", size: "small", danger: true });
    expect(html).toContain('data-variant="primary"');
    expect(html).toContain('data-size="small"');
    expect(html).toContain('data-danger="true"');
    expect(html).toContain("保存");
  });

  it("保存按钮可以显式成为提交按钮", () => {
    expect(htmlOf({ type: "submit", variant: "primary" })).toContain(
      'type="submit"',
    );
  });

  it("disabled 带原生 disabled，且没有 loading 的转圈标记", () => {
    const html = htmlOf({ disabled: true });
    expect(html).toContain('disabled=""');
    expect(html).not.toContain("aria-busy");
    expect(html).not.toContain("<span");
  });

  it("loading 时 disabled + aria-busy + 一个转圈，并且不显示 icon", () => {
    const html = htmlOf({
      loading: true,
      icon: <span data-icon="save">i</span>,
    });
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('data-icon="save"');
    expect(html.match(/<span/g)?.length).toBe(1);
    expect(html).toContain("保存");
  });

  it("平时显示传入的 icon", () => {
    expect(htmlOf({ icon: <span data-icon="save">i</span> })).toContain(
      'data-icon="save"',
    );
  });
});

describe("ui/button 的点击回调", () => {
  it("正常点击把事件交给调用方", () => {
    const onClick = vi.fn();
    const view = Button({ children: "保存", onClick, variant: "primary" });
    const event = { type: "click" };
    view.props.onClick(event);
    expect(onClick).toHaveBeenCalledWith(event);
  });

  it("disabled 或 loading 时守卫住，不回调", () => {
    const onClick = vi.fn();
    const disabled = Button({ children: "保存", onClick, disabled: true });
    const loading = Button({ children: "保存", onClick, loading: true });
    disabled.props.onClick({});
    loading.props.onClick({});
    expect(onClick).not.toHaveBeenCalled();
  });

  it("data 属性与禁用 / 加载状态在无 hook 直接调用时也成立", () => {
    const view = Button({
      children: "保存",
      variant: "text",
      size: "small",
      danger: true,
      loading: true,
    });
    expect(view.props.disabled).toBe(true);
    expect(view.props["aria-busy"]).toBe(true);
    expect(view.props["data-variant"]).toBe("text");
    expect(view.props["data-size"]).toBe("small");
    expect(view.props["data-danger"]).toBe(true);
  });
});
