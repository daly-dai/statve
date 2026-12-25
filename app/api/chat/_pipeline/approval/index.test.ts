// ============================================================
// approval —— 工具审批决策纯函数单测（E2 步骤 2 / C55 补记 14）
// ============================================================
// 从 route.ts handleToolApproval 提炼的纯决策函数 decideToolCall。
// 外部依赖（审批模式 / 工作空间根）全部注入 ctx，函数本身纯：
// 同输入必同输出，node 环境直接测。
//
// ⭐ 2026-11-17 的两处收紧，各有一组用例守着：
//   ① **bash 不再看命令内容**：以前"只读命令"自动放行，现在一律弹框。
//   ② **审批不再有记忆**：ctx 里已经没有 isSessionApproved / isPersistApproved，
//      所以"点过一次就一直放行"这个洞在类型上就不存在了。

import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvalOutcomeOf, decideToolCall, type ApprovalContext } from ".";

// 工具调用构造器（最小化）
function call(name: string, args: Record<string, unknown> = {}) {
  return { type: "toolCall" as const, id: "call_1", name, arguments: args };
}

// ⚠️ 为什么工作空间根要用**真目录**（mkdtemp）而不是 "/work/proj-a"：
// 判定现在是 realpath 驱动的（C55 补记 14），假路径上 realpath 一律走
// "最近的已存在祖先"回退 —— 那测的是回退分支，不是真实判定。
let base = "";
let WORKSPACE = "";
let OUTSIDE = "";

// 默认 ctx：suggest 模式
function ctx(overrides: Partial<ApprovalContext> = {}): ApprovalContext {
  return {
    workspaceRoot: WORKSPACE,
    getApprovalMode: () => "suggest",
    ...overrides,
  };
}

// ⭐ 2026-12-07（C83 4.3）之后，涉及内置工具的用例**必须显式给注解**：
// 判据只看"工具自己说了什么"，不给注解 = 在测一个"什么都没声明的工具"，
// 而不再是内置工具（真实注册表里 `write` / `edit` / `bash` 都带 `destructiveHint`）。
const DESTRUCTIVE = { destructiveHint: true } as const;
const READ_ONLY = { readOnlyHint: true } as const;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "statve-approval-"));
  WORKSPACE = join(base, "ws");
  OUTSIDE = join(base, "outside");
  mkdirSync(WORKSPACE);
  mkdirSync(OUTSIDE);
  // 工作空间里的一条 junction，指向根外（用来测 linked 分支）
  symlinkSync(OUTSIDE, join(WORKSPACE, "link"), "junction");
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("decideToolCall —— secret/秘密 硬拦截", () => {
  it("write_file 含 secret 文件名 → block（不弹框）", () => {
    const r = decideToolCall(
      call("write_file", { path: "secret-key.txt" }),
      ctx(),
    );
    expect(r.action).toBe("block");
  });

  it("write_note 含 秘密 文件名 → block", () => {
    const r = decideToolCall(
      call("write_note", { fileName: "秘密笔记.md" }),
      ctx(),
    );
    expect(r.action).toBe("block");
  });

  it("write_file 普通文件名 → 不拦截（走后续判定 → request）", () => {
    // 收紧：断言精确到 request（需要弹框），而不是"不是 block"——
    // not.toBe("block") 会把误 allow 也放行，测不出"走了后续判定"
    const r = decideToolCall(
      call("write_file", { path: "notes.md" }),
      ctx({ annotations: DESTRUCTIVE }),
    );
    expect(r.action).toBe("request");
  });
});

describe("decideToolCall —— 分级模式", () => {
  it("bypass 模式：除硬拦截外全部放行（不弹框）", () => {
    const c = ctx({ getApprovalMode: () => "bypass" });
    expect(decideToolCall(call("write_file", { path: "x.ts" }), c).action).toBe(
      "allow",
    );
  });

  it("never 模式 + 需确认工具 → block", () => {
    const r = decideToolCall(
      call("write_file", { path: "x.ts" }),
      ctx({ getApprovalMode: () => "never", annotations: DESTRUCTIVE }),
    );
    expect(r.action).toBe("block");
  });

  it("never 模式 + 只读工具 → allow（声明只读就不在确认之列）", () => {
    const r = decideToolCall(
      call("read_file", { path: "x.ts" }),
      ctx({
        getApprovalMode: () => "never",
        annotations: READ_ONLY,
      }),
    );
    expect(r.action).toBe("allow");
  });
});

// ============================================================
// bash：一律弹框（2026-11-17 删掉"只读命令自动放行"）
// ============================================================
describe("decideToolCall —— bash 不再做静态分析", () => {
  it.each([
    "Get-Content a.txt", // 看起来只读
    "git status", // 看起来只读
    "Set-Content a.txt hello", // 明显写
    "Get-Content $env:USERPROFILE\\.ssh\\id_rsa", // 只读，但路径在根外（旧实现的洞）
    "cat ../secrets.txt", // 只读，但越界
  ])("suggest 模式下一律 request：%s", (command) => {
    expect(
      decideToolCall(
        call("bash", { command }),
        ctx({ annotations: DESTRUCTIVE }),
      ).action,
    ).toBe("request");
  });

  it("对照：bypass 下 bash 仍然放行（模式是唯一的「别再问」开关）", () => {
    expect(
      decideToolCall(
        call("bash", { command: "Get-Content a.txt" }),
        ctx({ getApprovalMode: () => "bypass" }),
      ).action,
    ).toBe("allow");
  });

  it("对照：never 下 bash 直接拒绝", () => {
    expect(
      decideToolCall(
        call("bash", { command: "git status" }),
        ctx({ getApprovalMode: () => "never", annotations: DESTRUCTIVE }),
      ).action,
    ).toBe("block");
  });
});

// ============================================================
// 工具自我声明（E5 · 2026-12-03）：审批不再看名字，只看工具自己说了什么
// ============================================================
// 判据的**两次**变化，别混淆：
//   · 2026-12-03（E5）：从"名字白名单 + `mcp__` 前缀补丁"换成"工具自己的注解"。
//     当时定的是 **缺注解 ⇒ 问** —— 宁可多弹一次框，也不许动态来源的工具滑到兜底放行。
//   · 2026-12-07（C83 后半，4.3）：**反转成「只有明确声明破坏性才问」**。
//     理由：MCP 工具绝大多数不声明注解，每把都问等于"接一台 server 就弹到怀疑人生"；
//     用户拍板「只在危险动作上弹框」。代价是没声明注解的**远端**工具静默执行（4.7 认这个取舍）。
//   ⇒ 内置工具**不受影响**：14 把都声明了自己是什么（`lib/tools/index.test.ts` 有笼子守着）。
describe("decideToolCall —— 工具声明（annotations）决定要不要问", () => {
  // ⑧-5 的四条组合，一条用例一列，改动时一眼能看出规则被谁破了
  it("⑧-5 四种组合：只读不问 / 明确破坏问 / 缺注解不问 / 自相矛盾问", () => {
    const combos = [
      { annotations: { readOnlyHint: true }, expected: "allow" },
      { annotations: { destructiveHint: true }, expected: "request" },
      { annotations: undefined, expected: "allow" },
      {
        annotations: { readOnlyHint: true, destructiveHint: true },
        expected: "request",
      },
    ] as const;

    for (const combo of combos) {
      const c = ctx(
        combo.annotations ? { annotations: combo.annotations } : {},
      );
      expect(
        decideToolCall(call("mcp__x__do"), c).action,
        JSON.stringify(combo.annotations),
      ).toBe(combo.expected);
    }
  });

  it("缺注解 ⇒ allow（C83 4.3 的取舍：MCP server 没声明时就是这种）", () => {
    // 2026-12-03 的旧契约是"缺注解就问"（怕 12-01 那个洞）。现在它是**有意的放宽**：
    // 那类工具在今天的生态里是绝大多数，全问等于把 deferred 档的便利吃掉。
    // 缓解不在审批层，在可见性：`/mcp` 要标出"该 server 没声明任何注解"（C83 4.7）。
    expect(
      decideToolCall(call("mcp__github__create_issue"), ctx()).action,
    ).toBe("allow");
  });

  it("⭐ 远端声明「只读」 ⇒ allow（E5 起就有的能力）", () => {
    const c = ctx({ annotations: { readOnlyHint: true } });
    expect(decideToolCall(call("mcp__fs__read_file"), c).action).toBe("allow");
  });

  it("声明「可能破坏」 ⇒ request（哪怕同时说只读，也按最坏算）", () => {
    const c = ctx({
      annotations: { readOnlyHint: true, destructiveHint: true },
    });
    expect(decideToolCall(call("mcp__github__delete_repo"), c).action).toBe(
      "request",
    );
  });

  it("声明了「不破坏」但没说只读 ⇒ allow（判据只看 destructiveHint）", () => {
    // 旧契约下这条是 request（"没声明只读"也算不知道）。C83 4.3 之后，
    // "不知道它是不是只读"不再是问人的理由 —— 只有"它说它会破坏"才是。
    const c = ctx({ annotations: { destructiveHint: false } });
    expect(decideToolCall(call("mcp__x__do"), c).action).toBe("allow");
  });

  it("只声明 readOnlyHint: false（单独出现）⇒ allow（同上的字面推导）", () => {
    // 4.3 的表只列了四行，没有这一行。按"只有明确破坏才问"的字面推导 ⇒ 不问。
    // ⚠️ 将来想让它问，先改 4.3 的表，别只改代码。
    const c = ctx({ annotations: { readOnlyHint: false } });
    expect(decideToolCall(call("mcp__x__write"), c).action).toBe("allow");
  });

  it("never 模式 + 缺注解 ⇒ allow（它本来就不需要确认，never 只拒「需确认的」）", () => {
    // ⚠️ 这是 C83 4.3 的连带后果，专门留一条：never 的意思从来是
    // "需要问的一律拒绝"，不是"拒绝一切"。缺注解 ⇒ 不需要问 ⇒ 照常执行。
    expect(
      decideToolCall(
        call("mcp__github__create_issue"),
        ctx({ getApprovalMode: () => "never" }),
      ).action,
    ).toBe("allow");
  });

  it("bypass（YOLO）+ 缺注解 ⇒ allow（模式是唯一的「别再问」开关）", () => {
    expect(
      decideToolCall(
        call("mcp__github__create_issue"),
        ctx({ getApprovalMode: () => "bypass" }),
      ).action,
    ).toBe("allow");
  });

  it("注册表里没有的工具名 ⇒ allow（执行侧会 Tool not found，落不到副作用）", () => {
    // 旧契约下这里是 request（"动态来源不许兜底放行"）。现在 allow 是安全的：
    // 工具不在注册表 ⇒ `toolRegistry.execute` 抛错 ⇒ 模型收到 isError，什么也没发生。
    expect(decideToolCall(call("create_issue"), ctx()).action).toBe("allow");
  });
});

describe("decideToolCall —— list_files 补默认参数", () => {
  it("list_files 无 path → rewrite 补 '.'", () => {
    const c = ctx({ annotations: { readOnlyHint: true } });
    const r = decideToolCall(call("list_files", {}), c);
    expect(r.action).toBe("rewrite");
    if (r.action === "rewrite") {
      expect(r.args).toEqual({ path: "." });
    }
  });

  it("list_files 有 path → 不动", () => {
    const c = ctx({ annotations: { readOnlyHint: true } });
    expect(decideToolCall(call("list_files", { path: "src" }), c).action).toBe(
      "allow",
    );
  });
});

describe("decideToolCall —— 只读工具默认放行", () => {
  it("read_file / grep / find（声明只读）→ allow", () => {
    const c = ctx({ annotations: { readOnlyHint: true } });
    for (const name of ["read_file", "grep", "find"]) {
      expect(decideToolCall(call(name), c).action).toBe("allow");
    }
  });
});

describe("decideToolCall —— A5 的两个 web 工具不弹框", () => {
  it("web_fetch / web_search → allow（声明只读 + 开放世界）", () => {
    // ⭐ 这不是"顺带断言"，它钉的是一条**设计决策**（A5 详案）：
    // web_fetch 之所以要拦 loopback，正是因为它是**放行档、没人把关**。
    // 哪天有人把它们改成"要确认"（删掉 readOnlyHint），那条决策的前提就变了——
    // 这条用例会红，提醒去重读 A5 详案。
    const c = ctx({ annotations: { readOnlyHint: true, openWorldHint: true } });
    for (const name of ["web_fetch", "web_search"]) {
      expect(decideToolCall(call(name), c).action).toBe("allow");
    }
  });

  it("对照：bash（声明破坏性）→ request（证明上面的 allow 不是恒真）", () => {
    // 没有这条对照，上面那条在"所有工具都放行"的实现下也会绿——等于没测。
    const c = ctx({
      annotations: { destructiveHint: true, openWorldHint: true },
    });
    expect(decideToolCall(call("bash", { command: "ls" }), c).action).toBe(
      "request",
    );
  });
});

// ============================================================
// 越界（C55）：不是"放行"，是"升级成更危险的弹框"
// ============================================================
// 判据来自详案 4.6：bypass/never 直接拒；suggest 弹框并带 danger。
describe("decideToolCall —— 越界（人写在外面的路径）", () => {
  const outsidePath = () => join(OUTSIDE, "outside.md");

  it("suggest：越界写 → request + danger（带绝对路径）", () => {
    const decision = decideToolCall(
      call("write_file", { path: outsidePath() }),
      ctx(),
    );

    expect(decision.action).toBe("request");
    if (decision.action !== "request") return;
    expect(decision.danger?.kind).toBe("outside-workspace");
    expect(decision.danger?.targets).toHaveLength(1);
    expect(decision.danger?.targets[0]).toMatch(/outside\.md$/);
  });

  it("越界对**只读工具**同样生效（read_file 平时不弹框）", () => {
    expect(
      decideToolCall(call("read_file", { path: outsidePath() }), ctx()).action,
    ).toBe("request");
  });

  it("界内不受影响：写工作区内的文件仍走普通确认（无 danger）", () => {
    const decision = decideToolCall(
      call("write_file", { path: "notes/a.md" }),
      ctx({ annotations: DESTRUCTIVE }),
    );
    expect(decision.action).toBe("request");
    if (decision.action !== "request") return;
    expect(decision.danger).toBeUndefined();
  });

  it("⭐ bypass（YOLO）下越界 = **block**，不是 allow（否则 YOLO 把围栏也关了）", () => {
    const decision = decideToolCall(
      call("write_file", { path: outsidePath() }),
      ctx({ getApprovalMode: () => "bypass" }),
    );
    expect(decision.action).toBe("block");
  });

  it("never 下越界 = block", () => {
    expect(
      decideToolCall(
        call("write_file", { path: outsidePath() }),
        ctx({ getApprovalMode: () => "never" }),
      ).action,
    ).toBe("block");
  });

  it("⭐ secret 判定**先于**越界：写 .env 直接拦，不给「问人」的机会", () => {
    const decision = decideToolCall(
      call("write_file", { path: join(OUTSIDE, "secret.md") }),
      ctx(),
    );
    expect(decision.action).toBe("block");
  });
});

// ============================================================
// 软链出去（C55 补记 14）：**不问，直接拒**
// ============================================================
// 与上面的 `outside` 分开：`outside` 是人自己写下的路径（弹框里显示的就是它，
// 人看得懂自己在批什么）；`linked` 是"看起来在根内、落点在根外"，工作空间的
// 内容不能自己扩大允许的根 ⇒ 不给"问人"这条路，也就没有"点一次记住"可谈。
describe("decideToolCall —— 软链出去 = block（不弹 danger 框）", () => {
  it("read_file 穿链 → block，且理由说清是软链", () => {
    const r = decideToolCall(call("read_file", { path: "link/x.txt" }), ctx());
    expect(r.action).toBe("block");
    if (r.action !== "block") return;
    expect(r.reason).toMatch(/软链|junction/);
  });

  it("write_file 穿链 → block（写和读一个待遇）", () => {
    expect(
      decideToolCall(call("write_file", { path: "link/x.txt" }), ctx()).action,
    ).toBe("block");
  });

  it("对照：**不穿链**的同一个目标（绝对路径）→ request（证明上面的 block 不是恒真）", () => {
    const decision = decideToolCall(
      call("read_file", { path: join(OUTSIDE, "x.txt") }),
      ctx(),
    );
    expect(decision.action).toBe("request");
  });
});

// ============================================================
// C120：完全权限 = 解开一切束缚（secret / 越界 / 软链 / 破坏性都放行）
// ============================================================
describe("decideToolCall —— 完全权限（full）", () => {
  const full = () => ctx({ getApprovalMode: () => "full" });

  it("secret 文件名也放行（工作空间内 / 外）", () => {
    for (const path of ["secret-key.txt", join(OUTSIDE, "secret.md")]) {
      expect(decideToolCall(call("write_file", { path }), full()).action).toBe(
        "allow",
      );
    }
  });

  it("工作空间外的读写都直接 allow（不需要弹危险框）", () => {
    const outside = join(OUTSIDE, "a.txt");
    expect(
      decideToolCall(call("write_file", { path: outside }), full()).action,
    ).toBe("allow");
    expect(
      decideToolCall(call("read_file", { path: outside }), full()).action,
    ).toBe("allow");
  });

  it("软链 / junction 也放行", () => {
    expect(
      decideToolCall(call("write_file", { path: "link/x.txt" }), full()).action,
    ).toBe("allow");
    expect(
      decideToolCall(call("read_file", { path: "link/x.txt" }), full()).action,
    ).toBe("allow");
  });

  it("声明破坏性的 bash 也放行、不弹框", () => {
    expect(
      decideToolCall(
        call("bash", { command: "Set-Content a.txt hi" }),
        ctx({ getApprovalMode: () => "full", annotations: DESTRUCTIVE }),
      ).action,
    ).toBe("allow");
  });

  it("list_files 缺 path 仍补默认目录（只是等价 rewrite，不是拦截）", () => {
    const result = decideToolCall(call("list_files", {}), full());
    expect(result.action).toBe("rewrite");
    if (result.action === "rewrite") expect(result.args).toEqual({ path: "." });
  });

  it("对照：旧三档保持不变 —— bypass 仍拦越界 / secret", () => {
    expect(
      decideToolCall(
        call("write_file", { path: join(OUTSIDE, "x.txt") }),
        ctx({ getApprovalMode: () => "bypass" }),
      ).action,
    ).toBe("block");
    expect(
      decideToolCall(
        call("write_file", { path: "secret-key.txt" }),
        ctx({ getApprovalMode: () => "bypass" }),
      ).action,
    ).toBe("block");
  });
});

// ============================================================
// C146：本次会话允许（allowedTools 名单）
// ============================================================
describe("decideToolCall —— 本次会话允许的工具名单", () => {
  it("suggest + 需确认 + 名单含该工具 → allow；不含 → request", () => {
    const allowed = ctx({
      annotations: DESTRUCTIVE,
      allowedTools: new Set(["bash"]),
    });
    expect(
      decideToolCall(call("bash", { command: "npm test" }), allowed).action,
    ).toBe("allow");
    expect(
      decideToolCall(call("write_file", { path: "x.ts" }), allowed).action,
    ).toBe("request");
  });

  it("名单按**工具名**，不看参数：换个命令 / 换个路径仍免问", () => {
    const allowed = ctx({
      annotations: DESTRUCTIVE,
      allowedTools: new Set(["bash", "write_file"]),
    });
    expect(
      decideToolCall(call("bash", { command: "whoami" }), allowed).action,
    ).toBe("allow");
    expect(
      decideToolCall(call("write_file", { path: "other/path.ts" }), allowed)
        .action,
    ).toBe("allow");
  });

  it("never 仍优先：名单里有也 block", () => {
    const c = ctx({
      annotations: DESTRUCTIVE,
      getApprovalMode: () => "never",
      allowedTools: new Set(["bash"]),
    });
    expect(decideToolCall(call("bash", { command: "x" }), c).action).toBe(
      "block",
    );
  });

  it("越界 danger 仍 request(danger)（名单只在 decideEscape 之后才走不到）", () => {
    const c = ctx({
      allowedTools: new Set(["write_file"]),
    });
    const decision = decideToolCall(
      call("write_file", { path: join(OUTSIDE, "x.txt") }),
      c,
    );
    expect(decision.action).toBe("request");
    if (decision.action === "request") {
      expect(decision.danger?.kind).toBe("outside-workspace");
    }
  });

  it("secret 硬拦仍在名单之前：名单里有 write_file 也 block", () => {
    const c = ctx({ allowedTools: new Set(["write_file"]) });
    expect(
      decideToolCall(call("write_file", { path: "secret-key.txt" }), c).action,
    ).toBe("block");
  });

  it("只读工具 / 空名单 / bypass / full 回归", () => {
    expect(
      decideToolCall(
        call("read_file", { path: "a.md" }),
        ctx({ annotations: READ_ONLY, allowedTools: new Set() }),
      ).action,
    ).toBe("allow");
    expect(
      decideToolCall(
        call("bash", { command: "x" }),
        ctx({ annotations: DESTRUCTIVE, allowedTools: new Set() }),
      ).action,
    ).toBe("request");
    expect(
      decideToolCall(
        call("bash", { command: "x" }),
        ctx({
          annotations: DESTRUCTIVE,
          getApprovalMode: () => "bypass",
          allowedTools: new Set(),
        }),
      ).action,
    ).toBe("allow");
    expect(
      decideToolCall(
        call("bash", { command: "x" }),
        ctx({
          annotations: DESTRUCTIVE,
          getApprovalMode: () => "full",
          allowedTools: new Set(),
        }),
      ).action,
    ).toBe("allow");
  });
});

describe("approvalOutcomeOf —— 审批卡三档 → 服务端结果", () => {
  const base = {
    allow: true,
    allowForSession: false,
    canAllowForSession: true,
  };

  it("拒绝 → denied（不管有没有 allowForSession）", () => {
    expect(
      approvalOutcomeOf({
        ...base,
        allow: false,
        allowForSession: true,
      }),
    ).toBe("denied");
  });

  it("Y：只放行这一次 → approved", () => {
    expect(approvalOutcomeOf(base)).toBe("approved");
  });

  it("A + 这张卡提供会话级允许 → approved-for-session", () => {
    expect(approvalOutcomeOf({ ...base, allowForSession: true })).toBe(
      "approved-for-session",
    );
  });

  it("danger 卡（canAllowForSession=false）伪造 allowForSession 也只 approved", () => {
    expect(
      approvalOutcomeOf({
        ...base,
        allowForSession: true,
        canAllowForSession: false,
      }),
    ).toBe("approved");
  });
});
