import { describe, expect, it } from "vitest";
import {
  isSpringSettled,
  motionAllowed,
  scrollBehaviorOf,
  stepSpring,
} from "./index";

// 输入只有两种真实来源：
//   dataMotion —— app/layout.tsx 写进 <html> 的值：关掉时是 "off"，默认不写（undefined）
//   prefersReduced —— 浏览器的 prefers-reduced-motion 媒体查询，只可能是 true / false
const CONFIG_OFF_ENV = { dataMotion: "off", prefersReduced: false };
const SYSTEM_REDUCE_ENV = { dataMotion: undefined, prefersReduced: true };
const BOTH_OFF_ENV = { dataMotion: "off", prefersReduced: true };
const DEFAULT_ENV = { dataMotion: undefined, prefersReduced: false };

describe("motionAllowed —— 配置与系统偏好任一为关就不允许动效", () => {
  it("默认（没配置、系统也没要求）允许动效", () => {
    expect(motionAllowed(DEFAULT_ENV)).toBe(true);
  });

  it("配置 STATVE_ANIMATIONS=off 关掉动效", () => {
    expect(motionAllowed(CONFIG_OFF_ENV)).toBe(false);
  });

  it("系统 prefers-reduced-motion 关掉动效", () => {
    expect(motionAllowed(SYSTEM_REDUCE_ENV)).toBe(false);
  });

  it("两边都关 = 仍然关掉（不互相抵消）", () => {
    expect(motionAllowed(BOTH_OFF_ENV)).toBe(false);
  });
});

describe("scrollBehaviorOf —— 平滑滚动跟随同一个结论", () => {
  it("允许动效时用 smooth", () => {
    expect(scrollBehaviorOf(DEFAULT_ENV)).toBe("smooth");
  });

  it("不允许动效时退回 auto", () => {
    expect(scrollBehaviorOf(CONFIG_OFF_ENV)).toBe("auto");
    expect(scrollBehaviorOf(SYSTEM_REDUCE_ENV)).toBe("auto");
  });
});

// 真实使用的两组参数：发送钮（damping 0.6，要回弹）与侧栏选中滑块（damping 1.0，不回弹）。
const PRESS_SPRING = { response: 0.3, damping: 0.6 };
const SLIDE_SPRING = { response: 0.3, damping: 1 };

/** 用 1/120 秒一步模拟到指定时长；返回最高点与最终状态（夹具参数就是生产里的参数） */
function simulateSpring({
  config,
  seconds,
}: {
  config: { response: number; damping: number };
  seconds: number;
}) {
  const dt = 1 / 120;
  let state = { value: 0, velocity: 0 };
  let peak = 0;
  for (let i = 0; i < seconds * 120; i += 1) {
    state = stepSpring({ state, target: 1, config, dt });
    peak = Math.max(peak, state.value);
  }
  return { state, peak };
}

describe("stepSpring —— 真实弹簧的纯物理步进", () => {
  it("临界阻尼（damping 1.0）收敛到目标且不过冲", () => {
    const { state, peak } = simulateSpring({
      config: SLIDE_SPRING,
      seconds: 2,
    });
    expect(Math.abs(state.value - 1)).toBeLessThan(0.001);
    expect(peak).toBeLessThanOrEqual(1.0001);
  });

  it("欠阻尼（damping 0.6）会明显过冲 —— 发送钮松手那一下回弹", () => {
    const { state, peak } = simulateSpring({
      config: PRESS_SPRING,
      seconds: 1,
    });
    expect(peak).toBeGreaterThan(1.05);
    expect(state.value).toBeCloseTo(1, 1);
  });

  it("isSpringSettled：收敛后为 true，还在动时为 false", () => {
    const settled = simulateSpring({ config: SLIDE_SPRING, seconds: 2 });
    expect(isSpringSettled(settled.state, 1)).toBe(true);
    expect(isSpringSettled({ value: 0.02, velocity: 0.5 }, 1)).toBe(false);
  });
});
