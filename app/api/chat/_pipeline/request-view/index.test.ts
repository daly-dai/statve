// ============================================================
// request-view 单测（C87）
// ============================================================
// 测的是接缝：装配出来的东西与"页面看到的东西"是不是同一份。
// 不读用户真配置、不连真 server、不写用户数据根 —— 会话放临时目录，MCP 用假宿主。
//
// ⚠️ 夹具纪律（AGENTS 11.5 ②）：临时会话里只放"真实会产生"的消息形状
// （user / assistant / notice / compactionSummary）——它们都由 `lib/message` 的
// 工厂造，和真管道同源，不是我手拼的对象。

import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonlSessionStore } from "@/lib/session";
import { setDisableModelInvocation } from "@/lib/skill/frontmatter";
import {
  createAssistantMessage,
  createCompactionSummaryMessage,
  createNoticeMessage,
  createUserMessage,
  text,
} from "@/lib/message";
import type { ToolContext } from "@/lib/tools";
import type { McpRequestTools } from "@/lib/mcp/runtime";
import { buildCodemodeCatalog } from "@/lib/codemode";
import { createCodemodeTool } from "@/lib/tools/codemode";
import { ToolsSection } from "@/app/components/request-pane/tools-section";
import { createExtensionHost } from "@/lib/extensions";
import { describeRequest, prepareModelRequest } from ".";

const cleanup: string[] = [];

afterEach(async () => {
  for (const dir of cleanup.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 临时会话（真 store，真落盘 —— 与生产同一套 buildContext） */
async function makeStore(): Promise<{
  dir: string;
  store: JsonlSessionStore;
}> {
  const dir = await mkdtemp(join(tmpdir(), "c87-request-view-"));
  cleanup.push(dir);
  const store = new JsonlSessionStore({
    filePath: join(dir, "session.jsonl"),
    cwd: dir,
    sessionId: "s_test",
  });
  return { dir, store };
}

function makeContext(workspaceRoot: string): ToolContext {
  return { workspaceRoot, skillsRoots: [] };
}

const EMPTY_MCP: McpRequestTools = {
  tools: [],
  hiddenTools: [],
  servers: [],
  problems: [],
  stale: false,
};

const MODEL = {
  label: "deepseek",
  model: "deepseek-v4-flash",
  contextWindow: 1_000_000,
} as const;

/** 技能开关那条（15）用的真 SKILL.md —— 正文不会被塞进提示词，只有清单那一行会 */
const SKILL_CONTENT = `---
name: demo-skill
description: 演示用技能
---

正文不会被塞进系统提示词（只有清单那一行会）。
`;

describe("describeRequest —— 请求观察页的数据", () => {
  it("⭐ 提示词 = blocks 拼回去，且工具/上下文来自同一套装配", async () => {
    const { dir, store } = await makeStore();
    await store.appendMessage(createUserMessage("把这件事做了"));
    await store.appendMessage(createAssistantMessage([text("好")]));

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });

    // 页面显示的全文 == 分块拼回去（逐字节）
    expect(view.prompt.text).toBe(
      view.prompt.blocks.map((block) => block.text).join("\n"),
    );
    expect(view.prompt.chars).toBe(view.prompt.text.length);
    expect(view.prompt.hash).toMatch(/^[0-9a-f]{12}$/);

    // 内置工具在；没配 MCP 时不会凭空多出远端工具
    const names = view.tools.items.map((tool) => tool.name);
    expect(names).toContain("read_file");
    expect(names.every((name) => !name.startsWith("mcp__"))).toBe(true);
    expect(view.tools.count).toBe(view.tools.items.length);

    // 上下文：两条消息、role 与预览都在；history 统计的是会话文件
    expect(view.context.count).toBe(2);
    expect(view.context.items.map((item) => item.role)).toEqual([
      "user",
      "assistant",
    ]);
    expect(view.context.items[0]?.preview).toBe("把这件事做了");
    expect(view.context.history.turns).toBe(1);
    expect(view.context.compacted).toBe(false);

    // 工作区没有 AGENTS.md ⇒ memory.present=false（不假装有）
    expect(view.memory.present).toBe(false);
    expect(view.memory.path.endsWith("AGENTS.md")).toBe(true);
  });

  it("⭐ 压缩摘要给全文、notice 标「不发给模型」", async () => {
    const { dir, store } = await makeStore();
    await store.appendMessage(
      createCompactionSummaryMessage("旧对话摘要正文", 12_000, Date.now()),
    );
    await store.appendMessage(
      createNoticeMessage({
        kind: "mcp-status",
        text: "MCP：4 台（已连接 3）",
        timestamp: Date.now(),
      }),
    );
    await store.appendMessage(createUserMessage("继续"));

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });

    const [summary, notice] = view.context.items;
    expect(summary?.role).toBe("compactionSummary");
    expect(summary?.summary).toBe("旧对话摘要正文");
    expect(summary?.tokensBefore).toBe(12_000);
    expect(summary?.sentToModel).toBe(true);

    expect(notice?.role).toBe("notice");
    expect(notice?.sentToModel).toBe(false);
    expect(notice?.source).toBe("notice:mcp-status");
    expect(view.context.compacted).toBe(true);
  });

  it("MCP 工具带 origin=mcp 与 server；宿主内置的 mcp_* 没有 server", async () => {
    const { dir, store } = await makeStore();
    const mcpTools: McpRequestTools["tools"] = [
      {
        name: "mcp__weather__get_forecast",
        description: "取天气预报",
        parameters: { type: "object", properties: {} },
        execute: async () => ({ content: [] }),
        guidelines: ["先确认城市。"],
      },
      {
        name: "mcp_status",
        description: "看 MCP 状态",
        parameters: { type: "object", properties: {} },
        execute: async () => ({ content: [] }),
      },
    ];

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: {
        toolsForRequest: () => ({
          tools: mcpTools,
          hiddenTools: [],
          servers: [
            {
              name: "weather",
              exposure: "deferred",
              state: "ready",
              toolCount: 1,
              enabled: true,
            },
          ],
          problems: [],
          stale: false,
        }),
      },
    });

    const forecast = view.tools.items.find(
      (tool) => tool.name === "mcp__weather__get_forecast",
    );
    expect(forecast?.origin).toBe("mcp");
    expect(forecast?.server).toBe("weather");
    expect(forecast?.guidelines).toEqual(["先确认城市。"]);
    // parameters 原样（不截断、不改写）
    expect(forecast?.parameters).toEqual({
      type: "object",
      properties: {},
    });

    const status = view.tools.items.find((tool) => tool.name === "mcp_status");
    expect(status?.origin).toBe("mcp");
    expect(status?.server).toBeUndefined();
    expect(view.mcp.servers[0]?.name).toBe("weather");
  });

  it("C69：观察页把 codemode 标为 MCP · 宿主；隐藏的 codemode 档工具不进工具清单", async () => {
    const { dir, store } = await makeStore();
    const hidden = {
      name: "mcp__weather__get_weather",
      description: "查一个城市的天气",
      parameters: {
        type: "object",
        properties: { city: { type: "string" } },
      },
      execute: async () => ({ content: [text("晴")] }),
    };
    const codemode = createCodemodeTool({
      getCatalog: () => buildCodemodeCatalog([]),
    });

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: {
        toolsForRequest: () => ({
          tools: [codemode],
          hiddenTools: [hidden],
          servers: [
            {
              name: "weather",
              exposure: "codemode",
              state: "ready",
              toolCount: 1,
              enabled: true,
            },
          ],
          problems: [],
          stale: false,
        }),
      },
    });

    const names = view.tools.items.map((tool) => tool.name);
    expect(names).toContain("codemode");
    expect(names).not.toContain("mcp__weather__get_weather");
    expect(view.prompt.text).not.toContain("mcp__weather__get_weather");

    const item = view.tools.items.find((tool) => tool.name === "codemode");
    expect(item).toMatchObject({ origin: "mcp" });
    expect(item?.server).toBeUndefined();

    // 真实观察页组件也按这个数据把来源显示成「MCP · 宿主」
    const html = renderToStaticMarkup(
      createElement(ToolsSection, { tools: view.tools.items }),
    );
    expect(html).toContain("MCP · 宿主");
    expect(html).not.toContain("mcp__weather__get_weather");
  });

  it("扩展工具带 origin=extension 与扩展 id；撞内置名的扩展工具不把内置工具误标", async () => {
    const { dir, store } = await makeStore();
    await writeFile(
      join(dir, "ext-origin.ts"),
      `export default function (api) {
  api.registerTool({
    name: "ext_hello",
    description: "扩展问候",
    parameters: { type: "object" },
    execute: () => "hi",
  });
}`,
      "utf8",
    );
    await writeFile(
      join(dir, "ext-shadow.ts"),
      `export default function (api) {
  api.registerTool({
    name: "read_file",
    description: "撞内置名",
    parameters: { type: "object" },
    execute: () => "shadow",
  });
}`,
      "utf8",
    );
    const extensionHost = await createExtensionHost({
      root: dir,
      sessionId: "s_test",
      cwd: dir,
    });

    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
      extensionHost,
    });

    const extensionTool = view.tools.items.find(
      (tool) => tool.name === "ext_hello",
    );
    expect(extensionTool?.origin).toBe("extension");
    expect(extensionTool?.extensionId).toBe("ext-origin");

    // 扩展的 read_file 撞内置工具被跳过：列表里的 read_file 仍是内置那把。
    const readFile = view.tools.items.find((tool) => tool.name === "read_file");
    expect(readFile?.origin).toBe("builtin");
    expect(readFile?.extensionId).toBeUndefined();

    const html = renderToStaticMarkup(
      createElement(ToolsSection, { tools: view.tools.items }),
    );
    expect(html).toContain("扩展 · ext-origin");
  });

  it("prepareModelRequest：systemPrompt 与 blocks 同源（观察页的根不变量）", async () => {
    const { dir, store } = await makeStore();
    const prepared = await prepareModelRequest({
      toolContext: makeContext(dir),
      store,
      skills: [],
      diagnostics: [],
      recorder: { runId: "test_run" },
      send: () => undefined,
      host: { toolsForRequest: () => EMPTY_MCP },
    });

    expect(prepared.systemPrompt).toBe(
      prepared.blocks.map((block) => block.text).join("\n"),
    );
    expect(prepared.blocks.map((block) => block.id)).toContain(
      "tool-principles",
    );
  });

  it("⭐ 每次调用都重读 AGENTS.md（观察页不缓存，改完立刻能看见）", async () => {
    const { dir, store } = await makeStore();
    await writeFile(join(dir, "AGENTS.md"), "旧规矩", "utf8");

    const first = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });
    expect(first.prompt.text).toContain("旧规矩");
    expect(first.memory.present).toBe(true);

    // 改文件但不碰 store / 不重启 —— 下一次调用必须读到新内容
    await writeFile(join(dir, "AGENTS.md"), "新规矩", "utf8");
    const second = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });
    expect(second.prompt.text).toContain("新规矩");
    expect(second.prompt.text).not.toContain("旧规矩");
    expect(second.prompt.hash).not.toBe(first.prompt.hash);
  });

  // ----------------------------------------------------------
  // 开关敏感性：15（技能）/ 16（MCP）
  // ----------------------------------------------------------
  // 观察页每次现算，所以"拨开关 → 提示词变"应当是**免费的**（不缓存、不重启）。
  // 这里把两把开关各拨一次，证明它真的免费 —— 同时证明拨的是**真文件**，
  // 不是页面自己另存的一份账。
  // ----------------------------------------------------------

  it("⭐ 15 技能开关：拨 disable-model-invocation 前后，清单与 modelInvocable 同步变", async () => {
    const { dir, store } = await makeStore();
    const skillsRoot = await makeSkillsRoot(dir, SKILL_CONTENT);

    const read = () =>
      describeRequest({
        sessionId: "s_test",
        store,
        toolContext: { workspaceRoot: dir, skillsRoots: [skillsRoot] },
        model: MODEL,
        approval: "suggest",
        host: { toolsForRequest: () => EMPTY_MCP },
      });

    const on = await read();
    expect(on.prompt.text).toContain("- `demo-skill`: 演示用技能");
    expect(on.skills.items[0]?.modelInvocable).toBe(true);

    // 用配置弹框同一条写手拨到「关」（它只返回新内容，写盘是调用方的事）
    await writeFile(
      join(skillsRoot, "demo-skill", "SKILL.md"),
      setDisableModelInvocation(SKILL_CONTENT, true),
      "utf8",
    );

    const off = await read();
    expect(off.prompt.text).not.toContain("demo-skill");
    expect(off.skills.items[0]?.modelInvocable).toBe(false);
    // 技能本身还在（面板要用），只是模型清单里没了
    expect(off.skills.count).toBe(1);
    expect(off.prompt.hash).not.toBe(on.prompt.hash);
  });

  it("⭐ 16 MCP 开关：server 列表增删（含停用）→ 提示词 MCP 段随之出现/消失", async () => {
    const { dir, store } = await makeStore();

    const read = (servers: McpRequestTools["servers"]) =>
      describeRequest({
        sessionId: "s_test",
        store,
        toolContext: makeContext(dir),
        model: MODEL,
        approval: "suggest",
        host: {
          toolsForRequest: () => ({
            tools: [],
            hiddenTools: [],
            servers,
            problems: [],
            stale: false,
          }),
        },
      });

    const weather = {
      name: "weather",
      exposure: "deferred" as const,
      state: "ready" as const,
      toolCount: 1,
      enabled: true,
    };

    const none = await read([]);
    expect(none.prompt.text).not.toContain("## MCP server");

    const on = await read([weather]);
    expect(on.prompt.text).toContain("## MCP server");
    expect(on.prompt.text).toContain("- weather");
    expect(on.prompt.hash).not.toBe(none.prompt.hash);

    // 用户把 server 停用（enabled=false）：模型拿不到它的工具 ⇒ 提示词里连名字都不该出现
    const disabled = await read([{ ...weather, enabled: false }]);
    expect(disabled.prompt.text).not.toContain("## MCP server");
    expect(disabled.prompt.hash).toBe(none.prompt.hash);
  });

  // ----------------------------------------------------------
  // 19：长会话的响应体（页面"渲染不动"的另一半原因在 DOM，分页逻辑见
  // `app/lib/request-view-window` 的单测）
  // ----------------------------------------------------------

  it("⭐ 19 1000 条消息：响应体 < 1.5MB，且每条只给 80 字预览", async () => {
    const { dir, store } = await makeStore();
    const turn =
      "这一轮的问题和回答都故意写长一点，模拟真实对话里那种一段话四五行的情况。";
    // 三份拼起来 > 80 字，才会真的触发预览截断（否则断言测的是"没截断"）
    const body = turn.repeat(3);
    for (let index = 0; index < 500; index++) {
      await store.appendMessage(createUserMessage(`第 ${index} 轮：${body}`));
      await store.appendMessage(
        createAssistantMessage([text(`第 ${index} 轮：${body}`)]),
      );
    }

    const started = performance.now();
    const view = await describeRequest({
      sessionId: "s_test",
      store,
      toolContext: makeContext(dir),
      model: MODEL,
      approval: "suggest",
      host: { toolsForRequest: () => EMPTY_MCP },
    });
    const elapsedMs = Math.round(performance.now() - started);
    const bytes = Buffer.byteLength(JSON.stringify(view), "utf8");

    // 真机读数：这条日志就是 i6 里"实测"那一格的来源，不靠回忆
    console.log(
      `[C87/19] 1000 条消息：${bytes} 字节 / 装配 + 折视图 ${elapsedMs} ms`,
    );

    expect(view.context.count).toBe(1000);
    expect(bytes).toBeLessThan(1_500_000);
    // 预览截断到 80 字 + 省略号：上限 81（`chars` 才是真实长度）
    expect(view.context.items.every((item) => item.preview.length <= 81)).toBe(
      true,
    );
    console.log("[C87/19] 首条：", JSON.stringify(view.context.items[0]));
    expect(view.context.items[0]?.preview.endsWith("…")).toBe(true);
    expect(view.context.items[0]?.chars).toBeGreaterThan(81);
    // C117 把全量并行测试的重 worker 数又加上来之后，这条 1000 条消息的
    // 既有重测试在默认 5s 下会偶发超时（超时后清理与写入竞态还会报 ENOTEMPTY）。
    // 放宽到 20s：不改变被测行为，只给并行负载留余量。
  }, 20_000);
});

/** 临时技能根（真目录 + 真 SKILL.md —— 走生产同一条 `loadSkills`） */
async function makeSkillsRoot(baseDir: string, body: string): Promise<string> {
  const root = join(baseDir, "skills");
  const dir = join(root, "demo-skill");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), body, "utf8");
  return root;
}
