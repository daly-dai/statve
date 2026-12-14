// ============================================================
// 会话分组（C49）—— 纯函数用例
// ============================================================
// 这一层的"会错且不报错"的形状有三种，用例就盯这三件事：
//   ① 归属判错（会话落到错的工作空间）
//   ② 顺序错（组的顺序 / 组内顺序 —— 用户看到的"最近在哪"直接错）
//   ③ 空组消失（刚建的空工作空间看不见，用户以为没建成）

import { describe, expect, it } from "vitest";
import type { Workspace } from "@/lib/workspace";
import {
  INITIAL_VISIBLE_SESSIONS,
  foldGroup,
  groupSessions,
  nextVisibleCount,
  type GroupableSession,
} from "./index";

function workspace(
  overrides: Partial<Workspace> & { path: string },
): Workspace {
  return {
    id: `id-${overrides.path}`,
    title: overrides.path.split(/[\\/]/).pop() ?? overrides.path,
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
    ...overrides,
  };
}

function session(
  cwd: string,
  updatedAt: number,
  id = `s-${cwd}-${updatedAt}`,
): GroupableSession {
  return { id, cwd, updatedAt };
}

const projA = workspace({
  path: "E:\\proj-a",
  updatedAt: "2026-11-11T01:00:00.000Z",
});
const projB = workspace({
  path: "D:\\proj-b",
  updatedAt: "2026-11-11T02:00:00.000Z",
});
const emptyWs = workspace({
  path: "E:\\empty",
  updatedAt: "2026-11-11T03:00:00.000Z",
});

describe("groupSessions —— 归属", () => {
  it("cwd 与记录 path 相同 → 归到那个组，标题用记录的显示名", () => {
    const groups = groupSessions([session("E:\\proj-a", 100)], [projA]);

    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe("E:\\proj-a");
    expect(groups[0].title).toBe("proj-a");
    expect(groups[0].workspaceId).toBe(projA.id);
  });

  it("匹配不到的 cwd（含空串）→ **不进任何组**（所有会话必须有工作空间）", () => {
    // 这条守的是用户 2026-11-11 定的规则：不再有"未登记的工作空间"这种分组。
    // 服务端每次列工作空间都会 bootstrap 补登记，所以这种输入正常不会出现；
    // 真出现（注册表被手改坏）也不该显示成一个"看起来设计如此"的组。
    const groups = groupSessions(
      [session("E:\\proj-a", 100), session("E:\\gone", 900), session("", 800)],
      [projA],
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].sessions.map((item) => item.cwd)).toEqual(["E:\\proj-a"]);
  });

  it("没有工作空间、只有会话 → 一个组都没有（不造无主组）", () => {
    expect(groupSessions([session("E:\\x", 1)], [])).toEqual([]);
  });

  it("什么都没有 → 空列表（不造一个空组出来）", () => {
    expect(groupSessions([], [])).toEqual([]);
  });
});

describe("groupSessions —— 顺序与空组", () => {
  it("组按工作空间 updatedAt 倒序", () => {
    const groups = groupSessions(
      [
        session("E:\\proj-a", 100),
        session("D:\\proj-b", 100),
        session("E:\\gone", 999), // 无主会话：不进任何组，也不影响组顺序
      ],
      [projA, projB, emptyWs],
    );

    expect(groups.map((group) => group.title)).toEqual([
      "empty",
      "proj-b",
      "proj-a",
    ]);
  });

  it("组内按会话 updatedAt 倒序", () => {
    const groups = groupSessions(
      [
        session("E:\\proj-a", 100, "old"),
        session("E:\\proj-a", 300, "new"),
        session("E:\\proj-a", 200, "mid"),
      ],
      [projA],
    );

    expect(groups[0].sessions.map((item) => item.id)).toEqual([
      "new",
      "mid",
      "old",
    ]);
  });

  it("空工作空间仍然出现（0 条会话）——先建空间的人必须看得见", () => {
    const groups = groupSessions([], [emptyWs]);

    expect(groups).toHaveLength(1);
    expect(groups[0].sessions).toEqual([]);
  });
});

describe("groupSessions —— 不丢原对象", () => {
  it("会话对象原样带出去（title / preview 等字段不受影响）", () => {
    const rich = {
      id: "s1",
      cwd: "E:\\proj-a",
      updatedAt: 100,
      title: "我的会话",
      preview: "第一句",
    };
    const groups = groupSessions([rich], [projA]);

    expect(groups[0].sessions[0]).toBe(rich);
    expect(groups[0].sessions[0].title).toBe("我的会话");
  });

  it("不打乱传进来的数组", () => {
    const input = [session("E:\\proj-a", 100), session("E:\\proj-a", 300)];
    const snapshot = input.map((item) => item.id);

    groupSessions(input, [projA]);

    expect(input.map((item) => item.id)).toEqual(snapshot);
  });
});

// C104：从「展开 / 不展开」两态改成"露到第几条"的数字档。
// 这组的判据只有两件事：① 档位越界要夹住 ② 默认档永远 ≥ 5 条。
describe("foldGroup —— 每组先 5 条", () => {
  const make = (count: number) =>
    Array.from({ length: count }, (_, index) => session("E:\\proj-a", index));

  it("不超过 5 条：全展示，没有「展开」这一行（≤5 两个按钮都不出现的依据）", () => {
    for (const count of [5, 3]) {
      const sessions = make(count);
      expect(foldGroup(sessions, INITIAL_VISIBLE_SESSIONS)).toEqual({
        visible: sessions,
        hiddenCount: 0,
      });
    }
  });

  it("超过 5 条且默认档：只给前 5 条 + 其余数量", () => {
    const folded = foldGroup(make(8), INITIAL_VISIBLE_SESSIONS);

    expect(folded.visible).toHaveLength(INITIAL_VISIBLE_SESSIONS);
    expect(folded.hiddenCount).toBe(3);
  });

  it("档位超过总数：夹到总数（删掉会话之后会撞到）", () => {
    const sessions = make(8);

    expect(foldGroup(sessions, 20)).toEqual({
      visible: sessions,
      hiddenCount: 0,
    });
  });

  it("档位小于默认值：按 5 条算（界面不该能传更小）", () => {
    expect(foldGroup(make(8), 3).visible).toHaveLength(
      INITIAL_VISIBLE_SESSIONS,
    );
  });
});

describe("nextVisibleCount —— 每次 +10，封顶总数", () => {
  it("26 条那组：5 → 15 → 25 → 26", () => {
    expect(nextVisibleCount(5, 26)).toBe(15);
    expect(nextVisibleCount(15, 26)).toBe(25);
    expect(nextVisibleCount(25, 26)).toBe(26);
  });

  it("总数不足一档：一次露完（6 / 8 条）", () => {
    expect(nextVisibleCount(5, 6)).toBe(6);
    expect(nextVisibleCount(5, 8)).toBe(8);
  });

  it("总数等于一档（15 条）：一次露完", () => {
    expect(nextVisibleCount(5, 15)).toBe(15);
  });

  it("已经是全部：原样返回（幂等）", () => {
    expect(nextVisibleCount(26, 26)).toBe(26);
  });
});
