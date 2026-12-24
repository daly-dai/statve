import { describe, expect, it } from "vitest";
import { formatSessionAge } from ".";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000_000;

describe("formatSessionAge —— 侧栏相对时间（C144）", () => {
  it.each([
    [0, "刚刚"],
    [30 * 60_000, "刚刚"],
    [HOUR, "1小时"],
    [2 * HOUR, "2小时"],
    [2 * HOUR + 59 * 60_000, "2小时"],
    [15 * HOUR, "15小时"],
    [23 * HOUR + 59 * 60_000, "23小时"],
    [DAY, "1天"],
    [3 * DAY, "3天"],
    [3 * DAY + 23 * HOUR, "3天"],
    [10 * DAY, "10天"],
  ])("相差 %i ms → %s", (diff, expected) => {
    expect(formatSessionAge(NOW - diff, NOW)).toBe(expected);
  });

  it("未来时间（时钟偏差）→ 刚刚，不显示负数", () => {
    expect(formatSessionAge(NOW + HOUR, NOW)).toBe("刚刚");
  });

  it("无效数字 → 空串（不把 NaN 画到侧栏）", () => {
    expect(formatSessionAge(Number.NaN, NOW)).toBe("");
    expect(formatSessionAge(NOW, Number.NaN)).toBe("");
  });
});
