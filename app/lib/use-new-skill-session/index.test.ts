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
import type { Workspace } from "@/lib/workspace";
import { groupSessions, type GroupableSession } from "../session-groups";
import { skillCreationWorkspaceId, skillCreatorPrefill } from "./index";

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

// ------------------------------------------------------------
// skillCreationWorkspaceId —— 新会话挂哪个工作空间
// ------------------------------------------------------------
// 夹具走真管道：groupSessions（页面用的就是它）产出的 groups 原样喂进来。
// 两个工作空间都用真实记录形状；B 的 updatedAt 更新 ⇒ 按既有规则它在侧栏排第一。

const wsA: Workspace = {
  id: "ws-a",
  path: "E:\\ws-a",
  title: "A",
  createdAt: "2026-11-11T00:00:00.000Z",
  updatedAt: "2026-11-11T01:00:00.000Z",
};
const wsB: Workspace = {
  id: "ws-b",
  path: "D:\\ws-b",
  title: "B",
  createdAt: "2026-11-11T00:00:00.000Z",
  updatedAt: "2026-11-11T02:00:00.000Z",
};
const sessionInA: GroupableSession = {
  id: "s-a",
  cwd: wsA.path,
  updatedAt: 100,
};
const sessionInB: GroupableSession = {
  id: "s-b",
  cwd: wsB.path,
  updatedAt: 200,
};
const groups = groupSessions([sessionInA, sessionInB], [wsA, wsB]);

describe("skillCreationWorkspaceId —— 新会话挂哪个工作空间", () => {
  it("选中 A 里的会话、侧栏第一组却是 B → 仍然挂在 A（2026-12-24 用户报的 bug）", () => {
    // 前提属实：groups[0] 是 B（侧栏排第一），不是用户正在看的 A
    expect(groups[0].workspaceId).toBe("ws-b");

    expect(skillCreationWorkspaceId(groups, sessionInA.id)).toBe("ws-a");
  });

  it("选中的会话本来就在第一组 → 挂在第一组", () => {
    expect(skillCreationWorkspaceId(groups, sessionInB.id)).toBe("ws-b");
  });

  it("没有当前会话可归属（空 id）→ 才回退到第一组", () => {
    expect(skillCreationWorkspaceId(groups, "")).toBe("ws-b");
  });

  it("当前 id 不在任何组里（列表还没回来）→ 回退到第一组，不返回空串", () => {
    // 否则按钮会瞬间变禁用，用户看到"点不动"
    expect(skillCreationWorkspaceId(groups, "s-ghost")).toBe("ws-b");
  });

  it("一个工作空间都没有 → 空串（hook 据此返回 undefined ⇒ 按钮禁用）", () => {
    expect(skillCreationWorkspaceId([], "s-a")).toBe("");
  });
});
