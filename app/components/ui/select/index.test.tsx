// @vitest-environment jsdom
// ============================================================
// ui/select/index.test.tsx —— 下拉框的选择 / 搜索 / 分组 / 键盘语义（C160）
// ============================================================
// 为什么是 jsdom：Select 的契约大半是交互 —— 点开、点外面关、↑↓ 跳禁用项、
// 回车选中、输入过滤、清除、受控 / 非受控。这些必须真的跑 DOM 事件和焦点。
// 这里用 React 自带 act + jsdom，不引 @testing-library。
// 视觉（边框 / 圆角 / 阴影 / 动画观感）由原型确认、用户看页面拍板。
// ============================================================

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Select, type SelectOptionInput } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const flat: SelectOptionInput[] = [
  { value: "a", label: "选项 A" },
  { value: "b", label: "选项 B" },
  { value: "c", label: "选项 C" },
];

const withDisabled: SelectOptionInput[] = [
  { value: "a", label: "选项 A" },
  { value: "b", label: "选项 B", disabled: true },
  { value: "c", label: "选项 C" },
  { value: "d", label: "选项 D" },
];

const grouped: SelectOptionInput[] = [
  {
    label: "DeepSeek",
    options: [
      { value: "deepseek-chat", label: "DeepSeek / deepseek-chat" },
      { value: "deepseek-reasoner", label: "DeepSeek / deepseek-reasoner" },
    ],
  },
  {
    label: "通义千问",
    options: [
      { value: "qwen-max", label: "通义千问 / qwen-max" },
      { value: "qwen-plus", label: "通义千问 / qwen-plus" },
      { value: "qwen-turbo", label: "通义千问 / qwen-turbo" },
    ],
  },
];

let container: HTMLDivElement;
let root: Root | null = null;

async function render(ui: ReactElement): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root?.render(ui);
  });
}

async function rerender(ui: ReactElement): Promise<void> {
  await act(async () => {
    root?.render(ui);
  });
}

function combobox(): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('[role="combobox"]');
  if (!input) throw new Error("找不到 combobox");
  return input;
}

function control(): HTMLElement {
  const parent = combobox().parentElement;
  if (!parent) throw new Error("找不到触发框");
  return parent;
}

function listbox(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="listbox"]');
}

function options(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function press(
  element: Element,
  key: string,
  init: KeyboardEventInit = {},
): Promise<void> {
  await act(async () => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}

/** 像用户敲字一样改 React 受控输入框：走原生 setter，React 才会收到 onChange */
async function typeText(input: HTMLInputElement, text: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
});

describe("基础渲染与打开", () => {
  it("默认是 combobox：有 placeholder、aria-expanded=false、没有浮层", async () => {
    await render(<Select options={flat} placeholder="选择模型" />);
    const input = combobox();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-haspopup")).toBe("listbox");
    expect(container.textContent).toContain("选择模型");
    expect(listbox()).toBeNull();

    await click(control());
    expect(input.getAttribute("aria-expanded")).toBe("true");
    const list = listbox();
    expect(list).not.toBeNull();
    expect(input.getAttribute("aria-controls")).toBe(list?.id);
    expect(options().map((item) => item.textContent)).toEqual([
      "选项 A",
      "选项 B",
      "选项 C",
    ]);

    // 再点一次触发框（箭头 / 空白处）收起；点搜索框本身是保持打开，见「点外面」那条
    await click(control());
    expect(listbox()).toBeNull();
  });

  it("浮层挂在 body 上（不在组件容器里）；空间不够时翻到触发框上方", async () => {
    await render(<Select options={flat} />);
    const rootElement = container.firstElementChild as HTMLElement;
    rootElement.getBoundingClientRect = () =>
      ({
        x: 40,
        y: 700,
        top: 700,
        left: 40,
        bottom: 734,
        right: 340,
        width: 300,
        height: 34,
        toJSON: () => ({}),
      }) as DOMRect;

    await click(control());
    const list = listbox();
    expect(list).not.toBeNull();
    expect(container.contains(list)).toBe(false);
    expect(document.body.contains(list)).toBe(true);
    expect(list?.dataset.placement).toBe("top");
    expect(list?.style.left).toBe("40px");
    expect(list?.style.width).toBe("300px");
    expect(list?.style.bottom).toBe(`${window.innerHeight - 700 + 4}px`);
  });

  it("id / aria-label 落在输入框上；同名分组有 role=group 与可读标题", async () => {
    await render(
      <Select
        id="model-entry"
        aria-label="默认模型"
        options={grouped}
        placeholder="选择默认模型"
      />,
    );
    const input = combobox();
    expect(input.id).toBe("model-entry");
    expect(input.getAttribute("aria-label")).toBe("默认模型");

    await click(control());
    const groups = Array.from(
      document.querySelectorAll<HTMLElement>('[role="group"]'),
    );
    expect(groups).toHaveLength(2);
    expect(groups[0].getAttribute("aria-labelledby")).toBeTruthy();
    const title = document.getElementById(
      groups[0].getAttribute("aria-labelledby") ?? "",
    );
    expect(title?.textContent).toBe("DeepSeek");
    expect(options()).toHaveLength(5);
  });
});

describe("键盘与选中", () => {
  it("↑↓ 打开 / 移动（跳过禁用项），回车选中；onChange 带上值和选项", async () => {
    const onChange = vi.fn();
    await render(
      <Select options={withDisabled} defaultValue="a" onChange={onChange} />,
    );
    const input = combobox();

    await press(input, "ArrowDown");
    expect(listbox()).not.toBeNull();
    expect(input.getAttribute("aria-activedescendant")).toBe(options()[0].id);

    await press(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe(options()[2].id);

    await press(input, "ArrowUp");
    expect(input.getAttribute("aria-activedescendant")).toBe(options()[0].id);

    await press(input, "ArrowDown");
    await press(input, "Enter");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toBe("c");
    expect(onChange.mock.calls[0][1]).toMatchObject({
      value: "c",
      label: "选项 C",
    });
    expect(listbox()).toBeNull();
    expect(container.textContent).toContain("选项 C");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("进入时默认高亮已选项；空选项时回车不选中", async () => {
    const onChange = vi.fn();
    await render(
      <Select options={withDisabled} defaultValue="c" onChange={onChange} />,
    );
    const input = combobox();
    await press(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe(options()[2].id);
    expect(options()[2].getAttribute("aria-selected")).toBe("true");

    await rerender(
      <Select options={[]} defaultValue="c" onChange={onChange} />,
    );
    await press(input, "Enter");
    expect(onChange).not.toHaveBeenCalled();
    expect(listbox()).not.toBeNull();
  });

  it("Esc 关闭并拦住事件（不把弹框一起关掉）；Tab 离开关闭", async () => {
    const docKeyDown = vi.fn();
    document.addEventListener("keydown", docKeyDown);
    await render(<Select options={flat} showSearch />);
    const input = combobox();
    await click(control());
    await press(input, "Escape");
    expect(listbox()).toBeNull();
    expect(docKeyDown).not.toHaveBeenCalled();

    await click(control());
    await press(input, "Tab");
    expect(listbox()).toBeNull();
    document.removeEventListener("keydown", docKeyDown);
  });

  it("中文输入法组合期间按回车不误选；组合结束后才生效", async () => {
    const onChange = vi.fn();
    await render(<Select options={grouped} showSearch onChange={onChange} />);
    const input = combobox();
    await click(control());
    await act(async () => {
      input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    });
    await typeText(input, "deep");
    await press(input, "Enter");
    expect(onChange).not.toHaveBeenCalled();
    expect(listbox()).not.toBeNull();

    await act(async () => {
      input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    await press(input, "Enter");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toBe("deepseek-chat");
  });
});

describe("搜索、分组与空态", () => {
  it("showSearch：关闭时直接打字也会打开并按文字过滤；无匹配显示空态", async () => {
    const onSearch = vi.fn();
    await render(<Select options={grouped} showSearch onSearch={onSearch} />);
    const input = combobox();
    await typeText(input, "qwen");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(onSearch).toHaveBeenCalledWith("qwen");
    expect(options().map((item) => item.textContent)).toEqual([
      "通义千问 / qwen-max",
      "通义千问 / qwen-plus",
      "通义千问 / qwen-turbo",
    ]);

    await typeText(input, "zzzz");
    expect(options()).toHaveLength(0);
    expect(listbox()?.textContent).toContain("没有匹配的选项");
  });

  it("loading 换成转圈；空态文案按 loading / 无选项 / 自定义的顺序取", async () => {
    await render(<Select options={[]} loading />);
    const arrowPath = control().querySelector("svg path");
    expect(arrowPath?.getAttribute("d")).toContain("8.56");

    await click(control());
    expect(listbox()?.textContent).toContain("加载中…");

    await rerender(<Select options={[]} />);
    expect(listbox()?.textContent).toContain("暂无选项");

    await rerender(<Select options={[]} notFoundContent="没有可选项" />);
    expect(listbox()?.textContent).toContain("没有可选项");
  });

  it("filterOption=false 不过滤，但仍然回调 onSearch", async () => {
    const onSearch = vi.fn();
    await render(
      <Select
        options={flat}
        showSearch
        filterOption={false}
        onSearch={onSearch}
      />,
    );
    const input = combobox();
    await typeText(input, "zzz");
    expect(options()).toHaveLength(3);
    expect(onSearch).toHaveBeenCalledWith("zzz");
  });

  it("函数型 filterOption：拿着原始输入与整个选项判断", async () => {
    const filterOption = vi.fn(
      (input: string, option: { value: string | number }) =>
        String(option.value).startsWith(input),
    );
    await render(
      <Select options={flat} showSearch filterOption={filterOption} />,
    );
    await typeText(combobox(), "b");
    expect(filterOption).toHaveBeenCalledWith(
      "b",
      expect.objectContaining({ value: "b" }),
    );
    expect(options().map((item) => item.textContent)).toEqual(["选项 B"]);
  });

  it("searchText 可被搜到；optionRender / labelRender 自定义内容生效", async () => {
    const custom: SelectOptionInput[] = [
      { value: "x", label: <span>原始文字</span>, searchText: "alpha" },
      { value: "y", label: "别的选项" },
    ];
    await render(
      <Select
        options={custom}
        defaultValue="x"
        showSearch
        labelRender={({ label }) => <em data-labeled>{label}</em>}
        optionRender={(option) => (
          <strong data-rendered>{option.searchText}</strong>
        )}
      />,
    );
    expect(container.querySelector("[data-labeled]")).not.toBeNull();

    const input = combobox();
    await typeText(input, "alpha");
    expect(options()).toHaveLength(1);
    expect(options()[0].querySelector("[data-rendered]")?.textContent).toBe(
      "alpha",
    );
  });
});

describe("清除、受控与禁用", () => {
  it("allowClear：有值时出现清除按钮，点了回调 undefined 并回到 placeholder", async () => {
    const onChange = vi.fn();
    await render(
      <Select options={flat} defaultValue="b" allowClear onChange={onChange} />,
    );
    expect(container.textContent).toContain("选项 B");
    const clear = container.querySelector<HTMLButtonElement>(
      'button[aria-label="清除选择"]',
    );
    expect(clear).not.toBeNull();
    await click(clear as HTMLButtonElement);
    expect(onChange).toHaveBeenCalledWith(undefined, undefined);
    expect(container.textContent).toContain("请选择");
    expect(listbox()).toBeNull();
  });

  it("受控：点了只回调，value 没变显示不变；改 value 才跟着变；null = 没选", async () => {
    const onChange = vi.fn();
    await render(<Select options={flat} value="a" onChange={onChange} />);
    expect(container.textContent).toContain("选项 A");

    await click(control());
    await click(options()[1]);
    expect(onChange).toHaveBeenCalledWith(
      "b",
      expect.objectContaining({ value: "b" }),
    );
    expect(container.textContent).toContain("选项 A");

    await rerender(<Select options={flat} value="b" onChange={onChange} />);
    expect(container.textContent).toContain("选项 B");

    await rerender(<Select options={flat} value={null} onChange={onChange} />);
    expect(container.textContent).toContain("请选择");
  });

  it("受控的常见写法：value 由父状态提供，先选再清也能回到 placeholder", async () => {
    function Host() {
      const [value, setValue] = useState<string | undefined>(undefined);
      return (
        <Select
          options={flat}
          value={value}
          allowClear
          onChange={(next) => setValue(next as string | undefined)}
        />
      );
    }
    await render(<Host />);
    await click(control());
    await click(options()[1]);
    expect(container.textContent).toContain("选项 B");

    const clear = container.querySelector<HTMLButtonElement>(
      'button[aria-label="清除选择"]',
    );
    await click(clear as HTMLButtonElement);
    expect(container.textContent).toContain("请选择");
  });

  it("disabled：输入框禁用、点击不开、没有清除按钮", async () => {
    await render(
      <Select options={flat} disabled defaultValue="a" allowClear />,
    );
    const input = combobox();
    expect(input.disabled).toBe(true);
    expect(container.querySelector('button[aria-label="清除选择"]')).toBeNull();
    await click(control());
    expect(listbox()).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("点外面 / 点输入框", () => {
  it("点外面关闭；打开时点搜索框保持打开（是要输入，不是收起）", async () => {
    await render(<Select options={flat} showSearch />);
    const input = combobox();
    await click(control());
    expect(listbox()).not.toBeNull();

    await click(input);
    expect(listbox()).not.toBeNull();

    await act(async () => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true }),
      );
    });
    expect(listbox()).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });
});
