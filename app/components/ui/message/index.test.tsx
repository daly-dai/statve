// @vitest-environment jsdom
// ============================================================
// ui/message/index.test.tsx —— 轻提示的计时 / 暂停 / 关闭语义（C159）
// ============================================================
// 为什么是 jsdom：antd message 的契约有一半是「时间 + 悬停」——
// 自动消失、暂停后按剩余时间继续、返回的关闭函数、同 key 更新，都要真的跑钟和事件。
// 这里用假时钟（vi.useFakeTimers）+ React 自带 act，不引 @testing-library。
// 视觉（颜色 / 阴影 / 动画观感）由原型确认、用户看页面拍板。
// ============================================================

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { message, MessageHost, type MessageHandle } from ".";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

async function run(action: () => void): Promise<void> {
  await act(async () => {
    action();
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

function notices(): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-type]"));
}

function onlyNotice(): HTMLElement {
  const all = notices();
  expect(all).toHaveLength(1);
  return all[0];
}

beforeEach(async () => {
  vi.useFakeTimers();
  const { resetMessageStore } = await import("./store");
  resetMessageStore();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<MessageHost />);
  });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
  const { resetMessageStore } = await import("./store");
  resetMessageStore();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("MessageHost 的常驻出口", () => {
  it("空队列时也挂着 aria-live 区域；默认距顶 8px，config 后跟着变", async () => {
    const layer = container.querySelector<HTMLElement>('[aria-live="polite"]');
    expect(layer).not.toBeNull();
    expect(layer?.style.top).toBe("8px");
    expect(notices()).toHaveLength(0);

    await run(() => {
      message.config({ top: 24 });
    });
    expect(
      container.querySelector<HTMLElement>('[aria-live="polite"]')?.style.top,
    ).toBe("24px");
  });
});

describe("message.success —— 默认行为（对齐 antd）", () => {
  it("画出白卡片：类型 / 文本 / 图标 / 角色都对，3 秒后先退场再移除", async () => {
    await run(() => {
      message.success("模型配置已保存");
    });
    const item = onlyNotice();
    expect(item.textContent).toBe("模型配置已保存");
    expect(item.dataset.type).toBe("success");
    expect(item.getAttribute("role")).toBe("status");
    const icon = item.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("stroke-width")).toBe("1.75");

    await advance(2999);
    expect(notices()).toHaveLength(1);
    expect(onlyNotice().dataset.leaving).toBeUndefined();

    await advance(1);
    expect(onlyNotice().dataset.leaving).toBe("true");

    await advance(199);
    expect(notices()).toHaveLength(1);
    await advance(1);
    expect(notices()).toHaveLength(0);
  });

  it("第二个参数是秒数；失败是 alert；onClose 在真正移除时调用一次", async () => {
    const onClose = vi.fn();
    await run(() => {
      message.error("保存失败：deepseek-chat 的密钥无效", 5, onClose);
    });
    expect(onlyNotice().getAttribute("role")).toBe("alert");
    expect(onlyNotice().dataset.type).toBe("error");

    await advance(5000);
    expect(onlyNotice().dataset.leaving).toBe("true");
    expect(onClose).not.toHaveBeenCalled();

    await advance(200);
    expect(notices()).toHaveLength(0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("五种类型各自带图标；warning / error 是 alert，其余是 status", async () => {
    const cases = [
      ["info", "status"],
      ["success", "status"],
      ["warning", "alert"],
      ["error", "alert"],
      ["loading", "status"],
    ] as const;
    for (const [type] of cases) {
      await run(() => {
        message.open({ type, content: type, duration: 0 });
      });
    }
    const all = notices();
    expect(all).toHaveLength(5);
    for (let index = 0; index < cases.length; index += 1) {
      expect(all[index].dataset.type).toBe(cases[index][0]);
      expect(all[index].getAttribute("role")).toBe(cases[index][1]);
      expect(all[index].querySelector("svg")).not.toBeNull();
    }
  });
});

describe("duration 0 与手动关闭", () => {
  it("loading(…, 0) 不会自己消失；调用返回的函数才关（先退场 200ms）", async () => {
    let close: MessageHandle | undefined;
    await run(() => {
      close = message.loading("正在测试「weather」连接…", 0);
    });
    await advance(60_000);
    expect(notices()).toHaveLength(1);
    expect(onlyNotice().dataset.leaving).toBeUndefined();

    await run(() => {
      close?.();
    });
    expect(onlyNotice().dataset.leaving).toBe("true");
    await advance(200);
    expect(notices()).toHaveLength(0);
  });

  it("返回值可以 await：关闭后得到 true", async () => {
    let handle: MessageHandle | undefined;
    await run(() => {
      handle = message.info("处理完成", 0);
    });
    let resolved: boolean | undefined;
    void handle?.then((value) => {
      resolved = value;
    });
    await run(() => {
      handle?.();
    });
    await advance(200);
    await act(async () => {
      await Promise.resolve();
    });
    expect(resolved).toBe(true);
  });

  it("duration 省略时用 message.config({ duration })", async () => {
    await run(() => {
      message.config({ duration: 1 });
      message.info("一秒后就走");
    });
    await advance(1000);
    expect(onlyNotice().dataset.leaving).toBe("true");
    await advance(200);
    expect(notices()).toHaveLength(0);
  });
});

describe("悬停 / 焦点暂停计时", () => {
  it("鼠标停上去暂停；移开后按剩余时间继续，不是重新给满", async () => {
    await run(() => {
      message.success("别走，我还没看完", 3);
    });
    const item = onlyNotice();
    await advance(1000);

    await run(() => {
      item.dispatchEvent(
        new MouseEvent("mouseover", {
          bubbles: true,
          relatedTarget: document.body,
        }),
      );
    });
    await advance(5000);
    expect(notices()).toHaveLength(1);
    expect(onlyNotice().dataset.leaving).toBeUndefined();

    await run(() => {
      item.dispatchEvent(
        new MouseEvent("mouseout", {
          bubbles: true,
          relatedTarget: document.body,
        }),
      );
    });
    await advance(1999);
    expect(notices()).toHaveLength(1);
    expect(onlyNotice().dataset.leaving).toBeUndefined();

    await advance(1);
    expect(onlyNotice().dataset.leaving).toBe("true");
    await advance(200);
    expect(notices()).toHaveLength(0);
  });

  it("焦点落在提示里的可聚焦内容上也算在读：暂停 / 离开后继续", async () => {
    await run(() => {
      message.open({
        content: (
          <button type="button" data-retry>
            重试连接
          </button>
        ),
        type: "error",
        duration: 3,
      });
    });
    const retry = container.querySelector<HTMLButtonElement>("[data-retry]");
    expect(retry).not.toBeNull();
    await advance(1000);

    await run(() => {
      retry?.focus();
    });
    await advance(5000);
    expect(notices()).toHaveLength(1);

    await run(() => {
      retry?.blur();
    });
    await advance(2000);
    expect(onlyNotice().dataset.leaving).toBe("true");
    await advance(200);
    expect(notices()).toHaveLength(0);
  });
});

describe("同 key 更新 / destroy / maxCount", () => {
  it("同一个 key 再调一次是原地更新（不多出一条）并重新计时", async () => {
    await run(() => {
      message.open({
        key: "save-model",
        type: "loading",
        content: "正在保存…",
        duration: 0,
      });
      message.open({
        key: "save-model",
        type: "success",
        content: "模型配置已保存",
        duration: 3,
      });
    });
    const item = onlyNotice();
    expect(item.textContent).toBe("模型配置已保存");
    expect(item.dataset.type).toBe("success");

    await advance(3000);
    expect(onlyNotice().dataset.leaving).toBe("true");
    await advance(200);
    expect(notices()).toHaveLength(0);
  });

  it("destroy(key) 只关那一条；destroy() 全关", async () => {
    await run(() => {
      message.open({ key: "a", content: "A", duration: 0 });
      message.open({ key: "b", content: "B", duration: 0 });
      message.destroy("a");
    });
    await advance(200);
    expect(notices().map((item) => item.textContent)).toEqual(["B"]);

    await run(() => {
      message.destroy();
    });
    await advance(200);
    expect(notices()).toHaveLength(0);
  });

  it("maxCount 超了先把最旧的挤出去，同屏保持不超过上限", async () => {
    await run(() => {
      message.config({ maxCount: 2 });
      message.open({ content: "第一条", duration: 0 });
      message.open({ content: "第二条", duration: 0 });
      message.open({ content: "第三条", duration: 0 });
    });
    expect(notices().map((item) => item.textContent)).toEqual([
      "第一条",
      "第二条",
      "第三条",
    ]);
    expect(notices()[0].dataset.leaving).toBe("true");

    await advance(200);
    expect(notices().map((item) => item.textContent)).toEqual([
      "第二条",
      "第三条",
    ]);
  });
});

describe("icon / 对象写法", () => {
  it("icon: null 不画图标；自定义 icon 原样渲染", async () => {
    await run(() => {
      message.open({ content: "不要图标", icon: null, duration: 0 });
      message.open({
        content: "自定义图标",
        icon: <b data-custom-icon>!</b>,
        duration: 0,
      });
    });
    const [plain, custom] = notices();
    expect(plain.querySelector("svg")).toBeNull();
    expect(custom.querySelector("[data-custom-icon]")).not.toBeNull();
  });

  it("message.warning({ content, duration }) 的对象写法可用", async () => {
    await run(() => {
      message.warning({ content: "还有 2 个运行中的会话", duration: 4 });
    });
    const item = onlyNotice();
    expect(item.dataset.type).toBe("warning");
    expect(item.textContent).toBe("还有 2 个运行中的会话");
    await advance(4000);
    expect(onlyNotice().dataset.leaving).toBe("true");
    await advance(200);
    expect(notices()).toHaveLength(0);
  });
});
