// ============================================================
// lib/reload/index.test.ts —— 登记表与编排（全是纯逻辑，不起真进程）
// ============================================================
// 这里**不碰**真 MCP 配置：target 全部注入。真 MCP 那条路在
// `mcp/runtime` 的测试里验（它有临时配置 + 假连接）。
// ============================================================

import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runControllers } from "../runControl";
import {
  getOrCreateExtensionHost,
  resetExtensionHostsForTests,
} from "../extensions";
import { defaultReloadTargets, runReload, type ReloadTarget } from ".";

/** 造一个 target：`reset` 的行为由用例决定 */
function target(name: string, reset: () => Promise<string>): ReloadTarget {
  return { name, describe: `${name} 的说明`, reset };
}

afterEach(() => {
  // 别把"有对话在跑"这个状态漏给下一条用例
  runControllers.clear();
  resetExtensionHostsForTests();
});

describe("runReload —— 有对话在跑时拒绝（A2）", () => {
  it("拒绝执行，并给出 `force` 这条逃生门", async () => {
    // 真实状态：另一个标签页正在跑多轮对话。dispose 会把它手里的工具打成失效。
    runControllers.set("run-1", new AbortController());
    let called = false;

    const report = await runReload({
      targets: [
        target("X", async () => {
          called = true;
          return "好了";
        }),
      ],
    });

    expect(called).toBe(false);
    expect(report.ok).toBe(false);
    const text = report.lines.join("\n");
    expect(text).toMatch(/1 个对话正在跑/);
    expect(text).toMatch(/\/reload force/);
  });

  it("带 force ⇒ 照跑，但**明说**代价", async () => {
    runControllers.set("run-1", new AbortController());

    const report = await runReload({
      targets: [target("X", async () => "1 台")],
      force: true,
    });

    expect(report.ok).toBe(true);
    const text = report.lines.join("\n");
    expect(text).toMatch(/强制重载/);
    expect(text).toMatch(/✅ X：1 台/);
  });
});

describe("runReload —— 编排", () => {
  it("一项失败不连累其余（与「坏一台不连累别的」同一条纪律）", async () => {
    const report = await runReload({
      targets: [
        target("坏", async () => {
          throw new Error("文件读不了");
        }),
        target("好", async () => "1 台"),
      ],
    });

    expect(report.ok).toBe(false);
    const text = report.lines.join("\n");
    expect(text).toMatch(/❌ 坏：文件读不了/);
    expect(text).toMatch(/✅ 好：1 台/);
  });

  it("如实报告：说清哪些本来就热、哪些按设计不碰（不许假动作）", async () => {
    const report = await runReload({ targets: [] });
    const notes = report.notes.join("\n");
    expect(notes).toMatch(/本来就每次请求重新读/);
    expect(notes).toMatch(/按设计不碰/);
  });

  it("并发：上一次没跑完时挡住第二次（免得 dispose 两遍留孤儿进程）", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = target("慢", async () => {
      await gate;
      return "好了";
    });

    const first = runReload({ targets: [slow] });
    const second = await runReload({ targets: [slow] });
    expect(second.ok).toBe(false);
    expect(second.lines.join("\n")).toMatch(/还没跑完/);

    release?.();
    expect((await first).ok).toBe(true);
  });

  it("默认登记表里有 MCP 与扩展（两者都是读一次就缓存住的子系统）", () => {
    expect(defaultReloadTargets().map((item) => item.name)).toEqual([
      "MCP",
      "扩展",
    ]);
  });

  it("扩展 target 释放所有会话宿主，并报告释放了多少个", async () => {
    await getOrCreateExtensionHost({
      sessionId: "reload-extension-target",
      cwd: "E:/w",
      root: join(tmpdir(), "statve-reload-no-such-extensions"),
    });
    const extensionTarget = defaultReloadTargets().find(
      (item) => item.name === "扩展",
    );
    expect(extensionTarget?.describe).toContain("用户级扩展");
    await expect(extensionTarget?.reset()).resolves.toBe(
      "已释放 1 个会话上的扩展宿主；下一次用到重新加载",
    );
  });
});
