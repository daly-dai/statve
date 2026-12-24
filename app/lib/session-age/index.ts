// ============================================================
// session-age —— 侧栏会话行「距现在多久」的纯格式化（C144）
// ============================================================
// 用户 2026-12-24 定：不展示具体时刻；一天以内用小时（1小时 / 2小时 / 15小时），
// 超过一天用天（1天 / 3天 / 10天）。向下取整（2h30m = 2小时）。
// 不足 1 小时显示「刚刚」—— 否则会出现「0小时」，既不准也不好看。
// 纯函数：`now` 从参数进来，测试传固定值，不在函数里读时钟。
// ============================================================

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export function formatSessionAge(updatedAt: number, now: number): string {
  if (!Number.isFinite(updatedAt) || !Number.isFinite(now)) return "";
  const diff = now - updatedAt;
  if (diff < HOUR_MS) return "刚刚";
  const hours = Math.floor(diff / HOUR_MS);
  if (hours < 24) return `${hours}小时`;
  return `${Math.floor(diff / DAY_MS)}天`;
}
