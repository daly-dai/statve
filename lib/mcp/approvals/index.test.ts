// ============================================================
// lib/mcp/approvals/index.test.ts —— 批准记档
// ============================================================
// 重点测两件容易做错的事：
//   ① 指纹要**真的绑住命令**（改一个参数就得重新批准，否则同意框白做）
//   ② 坏文件要往"没批准"的方向倒（宁可多问，不可少问）
// ============================================================

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { McpServerConfig } from "../config";
import {
  isApproved,
  loadApprovals,
  saveApproval,
  serverFingerprint,
  writeApprovals,
} from ".";

let base = "";
let seq = 0;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "statve-mcp-approvals-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function tempFile(): string {
  return join(base, `approvals-${seq++}.json`);
}

/** 一台最小配置；很多用例只改一处，好看出"哪一处让它重新批准" */
function server(overrides: Partial<McpServerConfig> = {}): McpServerConfig {
  return {
    name: "fs",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "C:/work"],
    env: { TOKEN: "abc" },
    exposure: "deferred",
    ...overrides,
  };
}

describe("serverFingerprint —— 绑住命令", () => {
  it("同一份配置 ⇒ 同一个指纹（确定性）", () => {
    expect(serverFingerprint(server())).toBe(serverFingerprint(server()));
  });

  it("env 的顺序不影响指纹（对象键序不该左右「批准过没有」）", () => {
    const left = server({ env: { A: "1", B: "2" } });
    const right = server({ env: { B: "2", A: "1" } });
    expect(serverFingerprint(left)).toBe(serverFingerprint(right));
  });

  it.each([
    ["command", { command: "node" }],
    ["args", { args: ["-y", "别的包"] }],
    ["env", { env: { TOKEN: "换了" } }],
    ["cwd", { cwd: "C:/elsewhere" }],
  ])("改 %s ⇒ 指纹变（⇒ 会重新问人）", (_label, patch) => {
    // 这条是安全性的核心：不绑指纹的话，批准过一次之后把 command 改成别的
    // 就绕过了同意框 —— 那个框等于白做。
    expect(serverFingerprint(server(patch))).not.toBe(
      serverFingerprint(server()),
    );
  });

  it("别名不进指纹（改名不算改命令，但会走新别名的记录）", () => {
    expect(serverFingerprint(server({ name: "other" }))).toBe(
      serverFingerprint(server()),
    );
  });
});

describe("isApproved —— 只有指纹对得上才算", () => {
  it("记档里没有 ⇒ 没批准", () => {
    expect(isApproved({}, server())).toBe(false);
  });

  it("记档指纹与当前配置一致 ⇒ 批准过", () => {
    const approvals = {
      fs: { fingerprint: serverFingerprint(server()), approvedAt: "" },
    };
    expect(isApproved(approvals, server())).toBe(true);
  });

  it("配置改了 ⇒ 同一份记档不再算批准过", () => {
    const approvals = {
      fs: { fingerprint: serverFingerprint(server()), approvedAt: "" },
    };
    expect(isApproved(approvals, server({ command: "node" }))).toBe(false);
  });
});

describe("loadApprovals / saveApproval —— 落盘", () => {
  it("文件不存在 ⇒ 空记档（第一次用就是这样）", () => {
    expect(loadApprovals(join(base, "nope.json"))).toEqual({});
  });

  it("坏 JSON ⇒ 空记档（往「没批准」的方向倒，宁可多问）", () => {
    const filePath = tempFile();
    writeFileSync(filePath, "{ 这不是 JSON", "utf8");
    expect(loadApprovals(filePath)).toEqual({});
  });

  it("形状不对的条目被洗掉，剩下的保留", () => {
    const filePath = tempFile();
    writeFileSync(
      filePath,
      JSON.stringify({
        good: { fingerprint: "abc", approvedAt: "2026-12-01" },
        bad: { approvedAt: "2026-12-01" },
        worse: "字符串",
      }),
      "utf8",
    );
    expect(loadApprovals(filePath)).toEqual({
      good: { fingerprint: "abc", approvedAt: "2026-12-01" },
    });
  });

  it("批准一台 ⇒ 落盘、可读回、能判", () => {
    const filePath = tempFile();
    const configured = [server(), server({ name: "github" })];
    const approvals = saveApproval({
      filePath,
      approvals: {},
      server: server(),
      configured,
    });

    expect(loadApprovals(filePath)).toEqual(approvals);
    expect(isApproved(loadApprovals(filePath), server())).toBe(true);
    // 顺手验一下文件是真 JSON（人可能要打开看）
    expect(() => JSON.parse(readFileSync(filePath, "utf8"))).not.toThrow();
  });

  it("保存时剪掉配置里已经没有的别名（删了再加 = 重新批准）", () => {
    const filePath = tempFile();
    const stale = {
      gone: { fingerprint: "old", approvedAt: "" },
    };
    writeApprovals(filePath, stale);

    const approvals = saveApproval({
      filePath,
      approvals: stale,
      server: server(),
      configured: [server()],
    });
    expect(Object.keys(approvals)).toEqual(["fs"]);
    expect(loadApprovals(filePath)).toEqual(approvals);
  });
});
