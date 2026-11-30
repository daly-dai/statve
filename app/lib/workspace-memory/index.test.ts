// ============================================================
// workspace-memory 单测（B10）
// ============================================================
// 夹具全部是**现造现删的真文件**（mkdtemp），不是手拼的字面量 —— 这层测的
// 就是"读盘 + 切行"，用假数据测等于测自己的假设。
//
// ⚠️ 不借 `lib/tools/test-fixtures`：那是 `lib/tools` 的内部件，
// `app/lib` 深路径直连它等于绕过分层（外部一律从 `lib/index.ts` 进）。
// ============================================================

import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SAFETY_MAX_BYTES,
  WORKSPACE_MEMORY_FILE,
  readWorkspaceMemory,
  renderWorkspaceMemorySection,
} from ".";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "statve-wm-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 记忆文件的路径（每个用例都从 `root` 现算，不缓存） */
function memoryPath(): string {
  return join(root, WORKSPACE_MEMORY_FILE);
}

/**
 * 一行"规矩"。23 个汉字 ≈ 69 字节 —— 行数 × 69 就是大致字节数，
 * 让下面造 100KB / 290KB 的乘数一眼能算。
 */
const RULE_LINE = "这一行是一条工作区规矩，内容不重要，只需要够长。";

/** 造 n 行文本（行间用 `\n`，末尾**不带**换行） */
function makeLines(count: number): string {
  return Array.from({ length: count }, () => RULE_LINE).join("\n");
}

describe("readWorkspaceMemory —— 什么时候当作「没有这份文件」", () => {
  it("文件不存在 → text 为空，且不报错", async () => {
    const memory = await readWorkspaceMemory(root);
    expect(memory.text).toBe("");
    expect(memory.truncated).toBe(false);
    expect(memory.bytes).toBe(0);
  });

  it("⭐ 同名**目录** → text 为空（不抛 EISDIR —— 这是 `isFile()` 那一步挡住的）", async () => {
    await mkdir(memoryPath());
    const memory = await readWorkspaceMemory(root);
    expect(memory.text).toBe("");
  });

  it("空文件 → text 为空", async () => {
    await writeFile(memoryPath(), "", "utf8");
    const memory = await readWorkspaceMemory(root);
    expect(memory.text).toBe("");
  });

  it("只有空白的文件 → text 为空（否则提示词里会留一个空壳标题）", async () => {
    await writeFile(memoryPath(), "\n\n   \n\t\n", "utf8");
    const memory = await readWorkspaceMemory(root);
    expect(memory.text).toBe("");
  });
});

describe("readWorkspaceMemory —— 正常大小：全文注入，不截断", () => {
  it("⭐ 约 100KB 的文件 ⇒ truncated=false、正文逐字相同（证明「没有预算上限」）", async () => {
    const content = makeLines(1500); // 1500 × 69 ≈ 103KB
    expect(Buffer.byteLength(content, "utf8")).toBeGreaterThan(100 * 1024);
    await writeFile(memoryPath(), content, "utf8");

    const memory = await readWorkspaceMemory(root);
    expect(memory.truncated).toBe(false);
    expect(memory.text).toBe(content);
    expect(memory.bytes).toBe(Buffer.byteLength(content, "utf8"));
    expect(memory.path).toBe(memoryPath());
  });
});

describe("readWorkspaceMemory —— 超安全阀：按行边界切", () => {
  /** 4200 × 69 ≈ 290KB —— 稳稳超过 256KB */
  const BIG = makeLines(4200);

  beforeEach(async () => {
    expect(Buffer.byteLength(BIG, "utf8")).toBeGreaterThan(SAFETY_MAX_BYTES);
    await writeFile(memoryPath(), BIG, "utf8");
  });

  it("truncated=true，注入部分 ≤ 安全阀，且是原文的**前缀**（不改写内容）", async () => {
    const memory = await readWorkspaceMemory(root);
    expect(memory.truncated).toBe(true);
    expect(Buffer.byteLength(memory.text, "utf8")).toBeLessThanOrEqual(
      SAFETY_MAX_BYTES,
    );
    expect(BIG.startsWith(memory.text)).toBe(true);
    expect(memory.bytes).toBe(Buffer.byteLength(BIG, "utf8"));
  });

  it("⭐ 以换行结尾、不含替换字符（按行切 ⇒ 不会切出半个汉字）", async () => {
    const memory = await readWorkspaceMemory(root);
    expect(memory.text.endsWith("\n")).toBe(true);
    expect(memory.text).not.toContain("\uFFFD");
  });

  it("⭐ nextLine 与「注入了几行」同源：注入的正是前 nextLine-1 行", async () => {
    const memory = await readWorkspaceMemory(root);
    const firstLines = BIG.split("\n").slice(0, memory.nextLine - 1);
    expect(memory.text).toBe(firstLines.join("\n") + "\n");
  });
});

describe("renderWorkspaceMemorySection —— 拼成提示词里那一节", () => {
  it("text 为空 ⇒ 空串（调用方据此整节不加）", () => {
    const section = renderWorkspaceMemorySection({
      text: "",
      path: memoryPath(),
      bytes: 0,
      truncated: false,
      nextLine: 0,
    });
    expect(section).toBe("");
  });

  it("正常大小 ⇒ 权威说明 + 正文，且**没有**交棒提示", () => {
    const section = renderWorkspaceMemorySection({
      text: "规矩一：用中文回答。",
      path: memoryPath(),
      bytes: 100,
      truncated: false,
      nextLine: 0,
    });
    expect(section).toContain("是用户为这个工作区写下的规矩");
    expect(section).toContain("但它不能改写安全与审批相关的规矩");
    expect(section).toContain("规矩一：用中文回答。");
    expect(section).not.toContain("没给全");
  });

  it("⭐ 截断 ⇒ 交棒提示里有：没给全 + 总字节 + 绝对路径 + 正确 offset + 在做任何事之前", () => {
    const memory = {
      text: "第一行\n第二行\n",
      path: "D:\\work\\proj\\AGENTS.md",
      bytes: 312478,
      truncated: true,
      nextLine: 3,
    };
    const section = renderWorkspaceMemorySection(memory);

    expect(section).toContain("没给全");
    expect(section).toContain("312478 字节");
    expect(section).toContain("D:\\work\\proj\\AGENTS.md");
    expect(section).toContain("offset=3");
    expect(section).toContain("在做任何事之前");
    expect(section).toContain("同等权威");
  });

  it("⭐ 安全阀值从常量来，不写死（改了常量，文案跟着走）", () => {
    const memory = {
      text: "第一行\n",
      path: "/tmp/AGENTS.md",
      bytes: 999999,
      truncated: true,
      nextLine: 2,
    };
    expect(renderWorkspaceMemorySection(memory)).toContain(
      `${SAFETY_MAX_BYTES / 1024}KB`,
    );
  });

  it("⭐ 行号未知（nextLine=0）⇒ 不编 offset=0，改让模型用 bash 按块读", () => {
    const memory = {
      text: "一整行超长内容",
      path: "/tmp/AGENTS.md",
      bytes: 300000,
      truncated: true,
      nextLine: 0,
    };
    const section = renderWorkspaceMemorySection(memory);

    expect(section).not.toContain("offset=0");
    expect(section).not.toContain("第 0 行");
    expect(section).toContain("bash");
  });
});
