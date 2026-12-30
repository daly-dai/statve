// ============================================================
// tool-output 纯函数测试：上限 / 预览 / 分页 / 来源标签
// ============================================================

import { describe, expect, it } from "vitest";
import {
  MAX_MODEL_TOOL_OUTPUT_CHARS,
  OUTPUT_NOTICE_RESERVE,
  buildHeadTailPreview,
  buildOutputNotice,
  buildOutputPage,
  buildSourceTag,
  fitPreviewWithNotice,
  isValidToolOutputId,
  sliceHead,
  sliceTail,
  trustOfTool,
} from "./index";

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe("工具输出上限与预览", () => {
  it("上限是 50,000，提示预算小于上限", () => {
    expect(MAX_MODEL_TOOL_OUTPUT_CHARS).toBe(50_000);
    expect(OUTPUT_NOTICE_RESERVE).toBeLessThan(MAX_MODEL_TOOL_OUTPUT_CHARS);
  });

  it("不超过上限的文本原样返回，没有省略", () => {
    const preview = buildHeadTailPreview("hello", 50_000);
    expect(preview.text).toBe("hello");
    expect(preview.omittedChars).toBe(0);
    expect(preview.shownChars).toBe(5);
  });

  it("20 万字符：头尾都保留，总长含省略标记不超过预算", () => {
    const text = `HEAD${"x".repeat(200_000)}TAIL`;
    const preview = buildHeadTailPreview(text, 49_000);
    expect(preview.text.length).toBeLessThanOrEqual(49_000);
    expect(preview.headChars).toBeGreaterThan(0);
    expect(preview.tailChars).toBeGreaterThan(0);
    expect(preview.text.startsWith("HEAD")).toBe(true);
    expect(preview.text.endsWith("TAIL")).toBe(true);
    expect(preview.shownChars + preview.omittedChars).toBe(text.length);
  });

  it("截断不会切开 emoji 的 UTF-16 代理对", () => {
    const text = "😀".repeat(200);
    for (const max of [1, 2, 3, 5, 10, 49, 50]) {
      const preview = buildHeadTailPreview(text, max);
      expect(preview.text.length).toBeLessThanOrEqual(max);
      expect(hasLoneSurrogate(preview.text)).toBe(false);
    }
    expect(hasLoneSurrogate(sliceHead(text, 3))).toBe(false);
    expect(hasLoneSurrogate(sliceTail(text, 3))).toBe(false);
  });
});

describe("截断提示", () => {
  it("保存成功时给出 id 与下一句可执行命令", () => {
    const notice = buildOutputNotice({
      id: "out_00000000-0000-4000-8000-000000000001",
      totalChars: 200_000,
      shownChars: 49_000,
      shownLabel: "开头与结尾",
      sourceTruncated: false,
      saveFailed: false,
    });
    expect(notice).toContain("200000");
    expect(notice).toContain("49000");
    expect(notice).toContain("read_tool_output");
    expect(notice).toContain("out_00000000-0000-4000-8000-000000000001");
    expect(notice).not.toContain("工具自身也报告了截断");
  });

  it("源头也截断时才出现那句提醒", () => {
    const base = {
      id: "out_00000000-0000-4000-8000-000000000001",
      totalChars: 200_000,
      shownChars: 49_000,
      shownLabel: "开头与结尾",
      saveFailed: false,
    };
    expect(buildOutputNotice({ ...base, sourceTruncated: true })).toContain(
      "工具自身也报告了截断",
    );
    expect(
      buildOutputNotice({ ...base, sourceTruncated: false }),
    ).not.toContain("工具自身也报告了截断");
  });

  it("保存失败明确说无法继续读取，且没有可用的 id", () => {
    const notice = buildOutputNotice({
      totalChars: 100_000,
      shownChars: 49_000,
      shownLabel: "开头与结尾",
      sourceTruncated: false,
      saveFailed: true,
    });
    expect(notice).toContain("完整内容未能保存");
    expect(notice).toContain("无法继续读取");
    expect(notice).not.toContain("read_tool_output");
  });
});

describe("来源标签与 id 校验", () => {
  it("trust 按工具名归类：web / mcp / 内置 / 未知", () => {
    expect(trustOfTool("web_fetch")).toBe("web");
    expect(trustOfTool("web_search")).toBe("web");
    expect(trustOfTool("mcp__filesystem__read_file")).toBe("mcp");
    expect(trustOfTool("list_files")).toBe("local");
    expect(trustOfTool("my-custom-tool")).toBe("unknown");
  });

  it("外部来源每页带不可信标签", () => {
    expect(
      buildSourceTag({
        sourceTool: "web_fetch",
        trust: "web",
        sourceTruncated: false,
      }),
    ).toContain("不可信");
    expect(
      buildSourceTag({
        sourceTool: "mcp__x__y",
        trust: "mcp",
        sourceTruncated: false,
      }),
    ).toContain("不可信");
    expect(
      buildSourceTag({
        sourceTool: "list_files",
        trust: "local",
        sourceTruncated: false,
      }),
    ).toContain("本会话工具输出");
  });

  it("只接受自家生成的 id 形态，拒绝路径与任意字符串", () => {
    expect(
      isValidToolOutputId("out_00000000-0000-4000-8000-000000000001"),
    ).toBe(true);
    for (const bad of [
      "../x",
      "out_../x",
      "/etc/passwd",
      "C:\\x",
      "out_123",
      "",
    ]) {
      expect(isValidToolOutputId(bad)).toBe(false);
    }
  });
});

describe("预览与提示拼装", () => {
  it("head 模式保开头、tail 模式保结尾，提示不被挤出上限", () => {
    const body = `HEAD${"x".repeat(100_000)}TAIL`;
    const head = fitPreviewWithNotice({
      previewBody: body,
      suffix: "[共 100000 条]",
      side: "head",
      buildNotice: (shown) =>
        buildOutputNotice({
          id: "out_00000000-0000-4000-8000-000000000001",
          totalChars: body.length,
          shownChars: shown,
          shownLabel: "开头",
          sourceTruncated: false,
          saveFailed: false,
        }),
    });
    expect(head.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(head.startsWith("HEAD")).toBe(true);
    expect(head).toContain("read_tool_output");

    const tail = fitPreviewWithNotice({
      previewBody: body,
      suffix: "",
      side: "tail",
      buildNotice: (shown) =>
        buildOutputNotice({
          id: "out_00000000-0000-4000-8000-000000000001",
          totalChars: body.length,
          shownChars: shown,
          shownLabel: "末尾",
          sourceTruncated: false,
          saveFailed: false,
        }),
    });
    expect(tail.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(tail).toContain("TAIL");
    expect(tail.indexOf("TAIL")).toBeLessThan(tail.indexOf("read_tool_output"));
    expect(tail).toContain("read_tool_output");
  });

  it("codemode 的 20k 上限也能用（不是硬编码 50k）", () => {
    const text = "x".repeat(200_000);
    const textOut = fitPreviewWithNotice({
      previewBody: text,
      suffix: "",
      side: "head",
      maxChars: 20_000,
      buildNotice: (shown) =>
        buildOutputNotice({
          id: "out_00000000-0000-4000-8000-000000000001",
          totalChars: text.length,
          shownChars: shown,
          shownLabel: "开头",
          sourceTruncated: false,
          saveFailed: false,
        }),
    });
    expect(textOut.length).toBeLessThanOrEqual(20_000);
    expect(textOut).toContain("read_tool_output");
  });
});

describe("read_tool_output 的页面拼装", () => {
  const id = "out_00000000-0000-4000-8000-000000000001";

  it("第一页：来源标签 + 正文 + 分页提示，总长 ≤ 50,000", () => {
    const page = buildOutputPage({
      id,
      sourceTool: "web_fetch",
      trust: "web",
      sourceTruncated: true,
      text: "x".repeat(50_000),
      startOffset: 1,
      totalChars: 200_000,
      requestedLimit: 50_000,
    });
    expect(page.text.length).toBeLessThanOrEqual(MAX_MODEL_TOOL_OUTPUT_CHARS);
    expect(page.text).toContain("不可信");
    expect(page.text).toContain("工具自身也报告了截断");
    expect(page.text).toContain("本页 1-");
    expect(page.text).toContain("offset:");
    expect(page.nextOffset).toBeGreaterThan(1);
  });

  it("最后一页：没有续读提示", () => {
    const page = buildOutputPage({
      id,
      sourceTool: "list_files",
      trust: "local",
      sourceTruncated: false,
      text: "tail",
      startOffset: 99_997,
      totalChars: 100_000,
      requestedLimit: 50_000,
    });
    expect(page.text).toContain("本页 99997-100000");
    expect(page.text).toContain("已到末尾");
    expect(page.nextOffset).toBeUndefined();
    expect(page.text).not.toContain("下一条用");
  });
});
