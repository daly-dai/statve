// ============================================================
// read_tool_output 工具测试：分页 / 来源标签 / 错误边界
// ============================================================

import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolOutputStore } from "../../tool-output/store";
import type { ToolOutputStore } from "../../tool-output";
import { createBashTool } from "../bash";
import { createReadToolOutputTool } from ".";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function setup(text: string): Promise<{
  id: string;
  store: ToolOutputStore;
  sessionDir: string;
}> {
  const sessionDir = await mkdtemp(join(tmpdir(), "statve-read-output-"));
  dirs.push(sessionDir);
  const id = "out_00000000-0000-4000-8000-000000000001";
  const store = createToolOutputStore({ sessionDir, newId: () => id });
  await store.save({
    text,
    sourceTool: "web_fetch",
    trust: "web",
    sourceTruncated: true,
  });
  return { id, store, sessionDir };
}

function pageText(result: {
  content: { type: string; text?: string }[];
}): string {
  return result.content.map((block) => block.text ?? "").join("\n\n");
}

describe("read_tool_output —— 工具定义", () => {
  it("登记为只读工具，描述明确说只在给出 id 时使用", () => {
    const tool = createReadToolOutputTool();
    expect(tool.name).toBe("read_tool_output");
    expect(tool.annotations).toEqual({ readOnlyHint: true });
    expect(tool.description).toContain("只在");
    expect(tool.description).toContain("id");
    const parameters = tool.parameters as {
      required?: string[];
      properties?: Record<string, unknown>;
    };
    expect(parameters.required).toEqual(["id"]);
    expect(parameters.properties).toHaveProperty("offset");
    expect(parameters.properties).toHaveProperty("limit");
  });
});

describe("read_tool_output —— 分页与标签", () => {
  it("第一页：来源标签 + 正文 + 分页提示", async () => {
    const id = "out_00000000-0000-4000-8000-000000000001";
    const text = `HEAD${"x".repeat(200_000)}TAIL`;
    const { store } = await setup(text);
    const tool = createReadToolOutputTool();
    const result = await tool.execute(
      { id, offset: 1, limit: 1000 },
      { toolOutput: store },
    );
    const body = pageText(result);
    expect(body).toContain("不可信");
    expect(body).toContain("工具自身也报告了截断");
    expect(body).toContain("本页 1-1000");
    expect(body).toContain("offset: 1001");
    expect(body.length).toBeLessThanOrEqual(50_000);
    expect(result.details).toMatchObject({
      toolOutputId: id,
      startOffset: 1,
      endOffset: 1000,
      totalChars: text.length,
      nextOffset: 1001,
    });
  });

  it("最后页：读到最后、没有续读提示", async () => {
    const id = "out_00000000-0000-4000-8000-000000000001";
    const text = `${"x".repeat(200_000)}END`;
    const { store } = await setup(text);
    const tool = createReadToolOutputTool();
    const result = await tool.execute(
      { id, offset: text.length - 2, limit: 1000 },
      { toolOutput: store },
    );
    const body = pageText(result);
    expect(body).toContain("本页 200001-200003");
    expect(body).toContain("已到末尾");
    expect(body).not.toContain("下一条用");
    expect(
      (result.details as { nextOffset?: number }).nextOffset,
    ).toBeUndefined();
  });

  it("中间页：从指定字符开始，nextOffset 可继续", async () => {
    const id = "out_00000000-0000-4000-8000-000000000001";
    const { store } = await setup("x".repeat(200_000));
    const tool = createReadToolOutputTool();
    const result = await tool.execute(
      { id, offset: 50_001, limit: 2000 },
      { toolOutput: store },
    );
    const body = pageText(result);
    expect(body).toContain("本页 50001-52000");
    expect(result.details).toMatchObject({
      startOffset: 50_001,
      endOffset: 52_000,
      nextOffset: 52_001,
    });
  });

  it("limit 超过上限会被 clamp 到 50,000；整页仍 ≤ 50,000", async () => {
    const id = "out_00000000-0000-4000-8000-000000000001";
    const { store } = await setup("x".repeat(200_000));
    const tool = createReadToolOutputTool();
    const result = await tool.execute(
      { id, offset: 1, limit: 1_000_000 },
      { toolOutput: store },
    );
    const body = pageText(result);
    expect(body.length).toBeLessThanOrEqual(50_000);
    expect((result.details as { endOffset: number }).endOffset).toBeLessThan(
      50_000,
    );
  });

  it("本地与 MCP 来源也有各自的来源标签", async () => {
    const sessionDir = await mkdtemp(join(tmpdir(), "statve-read-output-"));
    dirs.push(sessionDir);
    const id = "out_00000000-0000-4000-8000-000000000001";
    const store = createToolOutputStore({ sessionDir, newId: () => id });
    await store.save({
      text: "local-output",
      sourceTool: "list_files",
      trust: "local",
      sourceTruncated: false,
    });
    const tool = createReadToolOutputTool();
    const local = await tool.execute({ id }, { toolOutput: store });
    expect(pageText(local)).toContain("本会话工具输出");

    const mcpId = "out_00000000-0000-4000-8000-000000000002";
    const mcpStore = createToolOutputStore({
      sessionDir,
      newId: () => mcpId,
    });
    await mcpStore.save({
      text: "mcp-output",
      sourceTool: "mcp__srv__tool",
      trust: "mcp",
      sourceTruncated: false,
    });
    const mcp = await tool.execute({ id: mcpId }, { toolOutput: mcpStore });
    expect(pageText(mcp)).toContain("外部 MCP 内容，不可信");
  });
});

describe("read_tool_output —— 错误边界", () => {
  const id = "out_00000000-0000-4000-8000-000000000001";

  it("id 不存在 / 文件被删除 / offset 越界：明确报错而不是返回空", async () => {
    const { store, sessionDir } = await setup("abc");
    const tool = createReadToolOutputTool();
    await expect(
      tool.execute(
        { id: "out_00000000-0000-4000-8000-000000000009" },
        { toolOutput: store },
      ),
    ).rejects.toThrow("不存在或已被清理");
    await expect(
      tool.execute({ id, offset: 4 }, { toolOutput: store }),
    ).rejects.toThrow("超过完整内容长度");
    await unlink(join(sessionDir, "tool-output", `${id}.txt`));
    await expect(tool.execute({ id }, { toolOutput: store })).rejects.toThrow();
  });

  it("非法 id（路径）被拒绝，不读会话目录外的文件", async () => {
    const { store } = await setup("abc");
    const tool = createReadToolOutputTool();
    for (const bad of ["../session.jsonl", "/etc/passwd", "C:\\secret.txt"]) {
      await expect(
        tool.execute({ id: bad }, { toolOutput: store }),
      ).rejects.toThrow("id 不合法");
    }
  });

  it("没有输出仓库（嵌套 / 非常规调用）时给出清晰错误", async () => {
    const tool = createReadToolOutputTool();
    await expect(tool.execute({ id })).rejects.toThrow("输出仓库");
  });
});

describe("read_tool_output —— 真实大输出件（> 8MB）", () => {
  it("真实 bash 产出 9MB 输出 → 保存输出件 → 能读第一页和最后一页", async () => {
    const sessionDir = await mkdtemp(join(tmpdir(), "statve-read-big-"));
    dirs.push(sessionDir);
    const store = createToolOutputStore({ sessionDir });
    const bash = createBashTool(process.cwd());
    const result = await bash.execute(
      {
        command:
          "node -e \"process.stdout.write('HEAD' + 'x'.repeat(9437184) + 'TAIL')\"",
      },
      { toolOutput: store },
    );
    const output = (
      result.details as {
        toolOutput?: { id: string; totalChars: number };
      }
    ).toolOutput;
    const expectedTotal = 4 + 9437184 + 4;
    expect(output?.totalChars).toBe(expectedTotal);

    const readTool = createReadToolOutputTool();
    const first = await readTool.execute(
      { id: output!.id, offset: 1, limit: 1000 },
      { toolOutput: store },
    );
    const firstText = pageText(first);
    expect(firstText).toContain("本页 1-1000");
    expect(firstText).toContain("HEAD");
    expect((first.details as { totalChars: number }).totalChars).toBe(
      expectedTotal,
    );

    const last = await readTool.execute(
      {
        id: output!.id,
        offset: expectedTotal - 3,
        limit: 100,
      },
      { toolOutput: store },
    );
    const lastText = pageText(last);
    expect(lastText).toContain("TAIL");
    expect(lastText).toContain(`本页 ${expectedTotal - 3}-${expectedTotal}`);
    expect(lastText).toContain("已到末尾");
    expect(lastText).not.toContain("下一条用");
  }, 90_000);
});
