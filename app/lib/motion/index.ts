// ============================================================
// app/lib/motion —— 动效开关的唯一 JS 出口（C106，2026-12-14）
// ============================================================
// 为什么要有它：全局关闭动效有两条路 —— 配置 STATVE_ANIMATIONS=off
// （app/layout.tsx 在 <html> 上写 data-motion="off"）与系统偏好
// prefers-reduced-motion。CSS 动效由 app/globals.css 的规则自动兜底；
// JS 动效（平滑滚动 / rAF / WAAPI / View Transitions）CSS 管不到，
// 必须走这个模块，否则会绕过开关（AGENTS 11.11）。
//
// 纯函数（motionAllowed / scrollBehaviorOf）在 node 可测；
// readMotionEnv 是浏览器读取，只在事件处理 / effect 里调用，不在渲染期。
// ============================================================

export type MotionEnv = {
  /** <html data-motion> 的值（未设置 = 默认开） */
  dataMotion: string | undefined;
  /** 系统偏好 prefers-reduced-motion: reduce */
  prefersReduced: boolean;
};

/** 弹簧参数：response = 响应时间（秒，越小越快），damping = 阻尼比（1 = 临界阻尼，不回弹） */
export type SpringConfig = {
  response: number;
  damping: number;
};

export type SpringState = {
  value: number;
  velocity: number;
};

export type SpringStepInput = {
  state: SpringState;
  target: number;
  config: SpringConfig;
  dt: number;
};

/** 动效是否允许：配置关掉 或 系统要求减少动效 ⇒ false */
export function motionAllowed(env: MotionEnv): boolean {
  return env.dataMotion !== "off" && !env.prefersReduced;
}

/** 平滑滚动该用哪种 behavior：不允许动效时退回 "auto" */
export function scrollBehaviorOf(env: MotionEnv): ScrollBehavior {
  return motionAllowed(env) ? "smooth" : "auto";
}

/** 浏览器里读当前偏好；只在事件处理 / effect 里调用，不在渲染期 */
export function readMotionEnv(): MotionEnv {
  if (typeof document === "undefined") {
    return { dataMotion: undefined, prefersReduced: false };
  }
  return {
    dataMotion: document.documentElement.dataset.motion,
    prefersReduced: window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches,
  };
}

/**
 * 一步弹簧积分（半隐式欧拉）。调用方把 dt 夹到 ≤ 1/30 秒。
 * 每次改目标都从「当前位置 + 当前速度」继续 ⇒ 可随时打断 / 反转，
 * 不是从目标值重新开始（apple-design 的 velocity handoff）。
 */
export function stepSpring({
  state,
  target,
  config,
  dt,
}: SpringStepInput): SpringState {
  const omega = (2 * Math.PI) / config.response;
  const stiffness = omega * omega;
  const dampingCoefficient = 2 * config.damping * omega;
  const acceleration =
    -stiffness * (state.value - target) - dampingCoefficient * state.velocity;
  const velocity = state.velocity + acceleration * dt;
  return { value: state.value + velocity * dt, velocity };
}

/** 到位判断：位置误差 < 0.001 且速度 < 0.01（用来停 rAF 循环） */
export function isSpringSettled(state: SpringState, target: number): boolean {
  return (
    Math.abs(state.value - target) < 0.001 && Math.abs(state.velocity) < 0.01
  );
}
