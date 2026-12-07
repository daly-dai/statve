// ============================================================
// use-new-skill-session/index.test.ts —— 只测那个**纯函数**（预填文本）
// ============================================================
// hook 本身（四步副作用）没有可测的 seam：它调的全是 React 状态与网络，
// 断言它们要么要 jsdom + 一堆 mock（测的是我写的 mock），要么就是在测 React。
// 真机覆盖那条写在详案 ⑩ 10.5。
//
// 但 `skillCreatorPrefill` 值得测：它是**用户和模型之间唯一那句话**，
// 三个细节（尾空格 / 路径带分隔符 / 反向指路）任何一个丢了，链路都会静默走歪。
// ============================================================

import { describe, expect, it } from "vitest";
import { skillCreatorPrefill } from "./index";

// 真实形状：本机数据根下的技能根（Windows 绝对路径，反斜杠）
const ROOT = "C:\\Users\\25082\\.statve\\skills";

describe("skillCreatorPrefill —— 预填给模型的那句话", () => {
  it("以 `/skill-creator ` 开头，且命令后面有空格", () => {
    const text = skillCreatorPrefill(ROOT);
    expect(text.startsWith("/skill-creator ")).toBe(true);
    // 没有这个空格，后面那句会被粘成技能名的一部分（名字边界靠空白切）
    expect(text.charAt("/skill-creator".length)).toBe(" ");
  });

  it("带上技能根，并以分隔符结尾（模型往下拼名字不会粘）", () => {
    expect(skillCreatorPrefill(ROOT)).toContain(`${ROOT}\\`);
  });

  it("明确说「不要写到当前工作空间里」—— 否则它会退回围栏内写", () => {
    expect(skillCreatorPrefill(ROOT)).toContain("不要写到当前工作空间");
  });

  it("数据根换了，那句话跟着换（不硬编码本机路径）", () => {
    expect(skillCreatorPrefill("D:\\statve-home\\skills")).toContain(
      "D:\\statve-home\\skills\\",
    );
  });
});
