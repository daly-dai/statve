// ============================================================
// ui/switch/index.test.tsx —— 语义、状态与回调的机器判据（C114）
// ============================================================
// 为什么不用 jsdom：项目没有浏览器模拟环境，为一个小开关加依赖不划算。
// 这里用 renderToStaticMarkup 验真实的按钮标记（对话 / 读屏所依赖的语义），
// 再直接调用这个无 hook 组件的 render 结果里的 onClick 验回调值。
// 外观（圆钮、颜色、过渡）由用户在真实页面上人眼确认。

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Switch } from ".";

function htmlOf(input: {
  checked: boolean;
  disabled?: boolean;
  loading?: boolean;
  size?: "default" | "small";
}): string {
  return renderToStaticMarkup(
    <Switch
      checked={input.checked}
      onChange={() => {}}
      label="启用 weather"
      disabled={input.disabled}
      loading={input.loading}
      size={input.size}
    />,
  );
}

describe("ui/switch 的渲染语义", () => {
  it("默认是关的原生开关按钮：有名字、可被读屏认成 switch", () => {
    const html = htmlOf({ checked: false });
    expect(html).toContain("<button");
    expect(html).toContain('type="button"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('aria-label="启用 weather"');
    expect(html).toContain('data-size="default"');
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("aria-busy");
    expect(html).not.toContain("spinner");
  });

  it("checked 为 true 时 aria-checked 也是 true；开关没有可见文字", () => {
    const html = htmlOf({ checked: true });
    expect(html).toContain('aria-checked="true"');
    expect(html.replace(/<[^>]+>/g, "")).toBe("");
  });

  it("小号带 data-size=small", () => {
    expect(htmlOf({ checked: true, size: "small" })).toContain(
      'data-size="small"',
    );
  });

  it("disabled：按钮不可点，但不是加载中", () => {
    const html = htmlOf({ checked: true, disabled: true });
    expect(html).toContain('disabled=""');
    expect(html).not.toContain("aria-busy");
    expect(html).not.toContain("spinner");
  });

  it("loading：不可点、aria-busy=true，圆钮里多一个转圈", () => {
    const html = htmlOf({ checked: true, loading: true });
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/<span/g)?.length).toBe(2);
  });
});

describe("ui/switch 的拨动回调", () => {
  it("点一下传回翻转后的值：开 → 关，关 → 开", () => {
    const onChange = vi.fn();
    const on = Switch({ checked: true, onChange, label: "启用 weather" });
    const off = Switch({ checked: false, onChange, label: "启用 weather" });

    on.props.onClick();
    expect(onChange).toHaveBeenLastCalledWith(false);

    off.props.onClick();
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it("disabled 或 loading 时守卫住，不回调", () => {
    const onChange = vi.fn();
    const disabled = Switch({
      checked: false,
      onChange,
      label: "启用 weather",
      disabled: true,
    });
    const loading = Switch({
      checked: false,
      onChange,
      label: "启用 weather",
      loading: true,
    });

    disabled.props.onClick();
    loading.props.onClick();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("不传 disabled / loading 时默认是 false、size 默认 default", () => {
    const view = Switch({
      checked: false,
      onChange: () => {},
      label: "启用 weather",
    });
    expect(view.props.disabled).toBe(false);
    expect(view.props["aria-busy"]).toBeUndefined();
    expect(view.props["data-size"]).toBe("default");
  });
});
