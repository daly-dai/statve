// ============================================================
// lib/mcp/naming/index.test.ts —— 公开名生成（纯函数，沙箱里能跑）
// ============================================================
// 每条夹具都注明了「这个状态为什么真的会发生」—— 名字里有 `.` / 超长
// 都不是我编出来为难实现的，是远端 server 真的会发的东西（见各条注释）。
// ============================================================

import { describe, expect, it } from "vitest";
import { createToolRegistry } from "../../tools";
import {
  MAX_PUBLIC_NAME_LENGTH,
  MCP_TOOL_PREFIX,
  isMcpToolName,
  isValidServerName,
  publicToolName,
} from "./index";

/** 我们要求的不变量：模型侧只认这一种形状 */
const LEGAL_PUBLIC_NAME = /^[A-Za-z0-9_-]+$/;

/** 造一个 51/52… 位的原始名（用连续字母，便于一眼数长度） */
function rawNameOfLength(length: number): string {
  return "x".repeat(length);
}

describe("publicToolName —— 合法的原始名（绝大多数情况）", () => {
  it("直接拼成 mcp__<别名>__<原始名>，不加 hash", () => {
    // 真实状态：官方 server 的工具名本来就是 `[a-z_]`（github 的
    // `create_issue`、filesystem 的 `read_file`），所以这条是主路径。
    expect(publicToolName("github", "create_issue")).toBe(
      "mcp__github__create_issue",
    );
  });

  it("名字里已经出现 `__` 也不做特殊处理（不反解，见文件头）", () => {
    // 真实状态：DSH / opencode 这类"一个 server 多把工具"的实现里，
    // 原始名自带双下划线很常见（`mcp__server__tool` 这种形态它们也在用）。
    expect(publicToolName("srv", "a__b")).toBe("mcp__srv__a__b");
  });
});

describe("publicToolName —— 需要改写的原始名", () => {
  it("`.` 换成 `_`，并追加 12 位 hash", () => {
    // 真实状态：OpenManus issue #1143 里 server 把启动路径拼进工具名
    // （含 `/` 和 `.`）⇒ 模型侧 400。`.` 是最常见的"看着像名字合法字符"。
    const name = publicToolName("srv", "search.web");
    expect(name).toMatch(/^mcp__srv__search_web_[0-9a-f]{12}$/);
    expect(name).toMatch(LEGAL_PUBLIC_NAME);
  });

  it("改写后与另一把工具撞名时，靠 hash 区分开", () => {
    // 真实状态：`search.web`（点号命名）与 `search_web`（下划线命名）在
    // 同一个 server 里同时存在，洗字符后完全一样 —— 不加 hash 就是
    // 两把工具抢一个名字（Map.set 静默覆盖 = 一把工具凭空消失）。
    const dotted = publicToolName("srv", "search.web");
    const underscored = publicToolName("srv", "search_web");
    expect(dotted).not.toBe(underscored);
  });

  it("hash 只取决于 (别名, 原始名)：重复调用结果一致，换别名就变", () => {
    // 真实状态：每请求都要重新组装工具清单 ⇒ 同一个 server 的名字若在
    // 两次请求之间抖动，提示词里的工具定义就变了、前缀缓存整段失效。
    const first = publicToolName("srv", "search.web");
    const second = publicToolName("srv", "search.web");
    expect(second).toBe(first);
    expect(publicToolName("other", "search.web")).not.toBe(first);
  });
});

describe("publicToolName —— 长度", () => {
  // `mcp__` + `github` + `__` = 13 位 ⇒ 原始名 51 位时整好 64。
  it("整好 64 位：不加 hash（没改写、没截断就不该加）", () => {
    const name = publicToolName("github", rawNameOfLength(51));
    expect(name).toHaveLength(MAX_PUBLIC_NAME_LENGTH);
    expect(name).toBe(`mcp__github__${rawNameOfLength(51)}`);
  });

  it("65 位：截断到 64，末尾是 `_` + 12 位 hash", () => {
    // 真实状态：有些 server 把「命名空间 + 动作 + 参数形态」全写进名字，
    // 上百字符的见过（codex 的 128 上限就是这个原因）。
    const name = publicToolName("github", rawNameOfLength(52));
    expect(name).toHaveLength(MAX_PUBLIC_NAME_LENGTH);
    expect(name).toMatch(/_[0-9a-f]{12}$/);
    expect(name).toMatch(LEGAL_PUBLIC_NAME);
  });

  it("别名用满 32 位时，原始名仍能占 12 位以上（截断点算错会只剩空壳）", () => {
    // 真实状态：别名是我们自己配置里写的，有人会写成
    // `my-organization-internal-registry`（32 位以内）。这时留给原始名的
    // 空间只有 64 - (5+32+2) - 13 = 12 位 —— 必须还有可读前缀。
    const name = publicToolName("a".repeat(32), "create_pull_request_comment");
    expect(name).toHaveLength(MAX_PUBLIC_NAME_LENGTH);
    expect(
      name.startsWith(`${MCP_TOOL_PREFIX}${"a".repeat(32)}__create_`),
    ).toBe(true);
  });
});

describe("publicToolName —— 非法别名", () => {
  it("抛错，而不是产出一个非法公开名", () => {
    // 真实状态：别名来自我们自己的配置，写错了（带点、带空格）在加载时
    // 就该报；抛在这里是为了"最坏情况下也不会把非法名字发给模型"。
    expect(() => publicToolName("bad.name", "tool")).toThrow(/别名/);
    expect(() => publicToolName("", "tool")).toThrow(/别名/);
  });
});

describe("isValidServerName —— 配置层的第一道闸", () => {
  it.each(["github", "my-srv_2", "a"])("`%s` 合法", (name) => {
    expect(isValidServerName(name)).toBe(true);
  });

  it.each(["", "a".repeat(33), "bad.name", "bad name", "带中文"])(
    "`%s` 非法",
    (name) => {
      expect(isValidServerName(name)).toBe(false);
    },
  );
});

describe("isMcpToolName —— 审批层认前缀", () => {
  it("只认前缀，不猜内容", () => {
    expect(isMcpToolName("mcp__srv__tool")).toBe(true);
    expect(isMcpToolName("read_file")).toBe(false);
    // 内置工具里没有以 mcp__ 开头的（刻意如此），这条钉住这个前提
    expect(isMcpToolName("mcp_x")).toBe(false);
  });

  it("A6：**每一个**内置工具名都不是 MCP 名（不是抽查一个）", () => {
    // 为什么逐个断言：审批层靠这条区分"内置放行"和"MCP 必弹框"。
    // 只验一个 `read_file` 的话，将来新增的内置工具若叫 `mcp_xxx`，
    // 它会**悄悄**走 MCP 的审批分支 —— 而这里没有任何东西会红。
    const registry = createToolRegistry(
      { workspaceRoot: process.cwd(), skillsRoots: [process.cwd()] },
      {},
    );
    const builtinNames = registry.definitions().map((def) => def.name);
    expect(builtinNames.length).toBeGreaterThanOrEqual(14);
    for (const name of builtinNames) {
      expect(isMcpToolName(name), `${name} 被当成了 MCP 工具`).toBe(false);
    }
  });
});
