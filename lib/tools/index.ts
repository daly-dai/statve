// ============================================================
// 工具系统 —— Agent 的"手脚"（组装层）
// ============================================================
// 每个工具一个文件（lib/tools/ 下的工厂函数），这里负责：
//   1. ToolRegistry：注册表（说明书 + 执行函数）
//   2. createToolRegistry：把各工具工厂组装成一个注册表
//
// 对外接口不变：route.ts 仍 `import { createToolRegistry } from "@/lib/tools"`，
// 目录 + index 解析会自动指向本文件。
// ============================================================

import type { ToolDefinition, ToolResult } from "../types";
import type {
  RegisteredTool,
  ToolAnnotations,
  ToolExecutorOptions,
  ToolHooks,
} from "./types";
import type { EscapePermits } from "../permission/tool-escape";
import { createListTool } from "./list";
import { createReadTool } from "./read";
import { createReadToolOutputTool } from "./read-tool-output";
import { createWriteNoteTool } from "./write-note";
import { createWriteTool } from "./write";
import { createEditTool } from "./edit";
import { createDeleteTool } from "./delete";
import { createGrepTool } from "./grep";
import { createFindTool } from "./find";
import { createBashTool } from "./bash";
import { createTodoTool } from "./todo";
import { createAskUserTool } from "./ask-user";
import { createWebFetchTool } from "./web-fetch";
import { createWebSearchTool } from "./web-search";
import { createSkillTool } from "./skill";

/** `register` 的可选行为：默认可见；`visible: false` = 进可调用表但不进模型清单。 */
export type ToolRegisterOptions = {
  visible?: boolean;
};

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  /**
   * 给模型看的定义数组 —— **保持同一个实例**，`register` 时原地更新（C86）。
   *
   * ⚠️ 这条约定是"运行期注册的工具下一轮就能被模型看见"的**唯一原因**：
   * 引擎每一轮都读 `options.tools` 这个引用（`_pipeline` 传的是 `liveDefinitions()`）。
   * 谁把它换成"每次新数组"、或者把引用提到循环外，这个能力就**静默失效** ——
   * 症状是"搜到了、调不通"（2026-12-03 真机就这么坏过一次）。
   */
  private readonly view: ToolDefinition[] = [];

  /**
   * 登记一把工具。默认会进 `view`（模型可见清单）；传 `{ visible: false }`
   * 只进可调用表 —— codemode 档的工具要让脚本能调、又不给模型看（C69）。
   */
  register(tool: RegisteredTool, options: ToolRegisterOptions = {}): void {
    this.tools.set(tool.name, tool);
    const definition = {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    };
    const at = this.view.findIndex((item) => item.name === tool.name);
    if (options.visible === false) {
      // 同名工具从可见转为隐藏时要移出 view；`tools` 表里的执行函数已经更新
      if (at >= 0) this.view.splice(at, 1);
      return;
    }
    // 同名覆盖：重复注册不该在模型那儿出现两份定义
    if (at >= 0) this.view[at] = definition;
    else this.view.push(definition);
  }

  /**
   * 查一把工具的**自我声明**（审批层用，见 `lib/tools/types.ts` 的 `ToolAnnotations`）。
   * 返回 `undefined` = 这个工具不在注册表里 / 没声明 ⇒ **审批层不问**
   * （C83 4.3：只有明确声明破坏性才问；不在注册表的工具执行时会 `Tool not found`）。
   *
   * ⚠️ 为什么审批不在这里做：引擎只收 `beforeToolCall` 的决策结果（见
   * `_pipeline/approval`），注册表只管"回答这把工具声明了什么"——
   * 决策留在一处，才不会被两个地方各判一次。
   */
  annotationsOf(name: string): ToolAnnotations | undefined {
    return this.tools.get(name)?.annotations;
  }

  /** 一份**快照**（日志 / 只读接口用；改它不影响注册表） */
  definitions(): ToolDefinition[] {
    return this.view.map((item) => ({ ...item }));
  }

  /**
   * 所有已注册工具（**含隐藏**）的只读快照，按名字排好序。
   *
   * 给 codemode 的脚本目录用：脚本能调用的集合 = 注册表里除 `codemode` 自身外的
   * 全部工具（C69 决策 ②）—— 所以不能只读 `definitions()`（那份只有模型可见的）。
   * 顺序固定，避免 `api()` / `searchTools()` 的结果随注册顺序抖动。
   */
  allTools(): RegisteredTool[] {
    return [...this.tools.values()].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }

  /**
   * **活视图**：同一个数组实例，运行期 `register` 之后下一轮就能看见。
   *
   * 只给"每轮都会重新读它"的消费者（引擎）。别拿它当快照存起来 —— 见 `view` 的注释。
   */
  liveDefinitions(): ToolDefinition[] {
    return this.view;
  }

  /**
   * 收集所有工具的「专属规矩」，供系统提示词渲染（C34，2026-09-16）。
   *
   * ⚠️ **规矩文本住在各工具文件里，不住提示词文件里** —— 见 `RegisteredTool.guidelines`。
   * 这里只做"收集"，不做"内容判断"：哪条规矩该不该出现，由工具自己负责。
   *
   * 注意这里**顺带给了工具名**：渲染成 `- <工具名>：<规矩>`，让模型知道这条规矩管谁。
   * （pi 渲染成不带名字的裸条目 —— 我们保留点名，因为提示词里本来就是这个形状。）
   */
  guidelines(): Array<{ name: string; text: string }> {
    const collected: Array<{ name: string; text: string }> = [];
    const visibleNames = new Set(this.view.map((item) => item.name));

    for (const tool of this.tools.values()) {
      // 隐藏工具的规矩也不能漏进提示词（否则工具名/规矩会抢先出现在系统提示词里）
      if (!visibleNames.has(tool.name)) continue;
      for (const text of tool.guidelines ?? []) {
        collected.push({ name: tool.name, text });
      }
    }
    return collected;
  }

  async execute(
    name: string,
    args: Record<string, unknown>,
    options?: ToolExecutorOptions, // signal（取消）+ onChunk（bash 流式）
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Tool not found: ${name}`);
    }
    return tool.execute(args, options);
  }
}

/**
 * 工具层需要的「**这次请求的环境**」。
 *
 * ⚠️ **只放「每次请求可能不同」的值**：
 *   - 会不同的（工作区根、技能根、将来的"当前项目技能根"…）→ **必须由请求装配处传**，
 *     工具不能自己去读静态 config（多工作区 / 多技能根那天，静态值表达不了"这一次"）
 *   - 不会不同的（模型名、输出上限、超时…）→ 进 `config`，谁用谁读，**不进这里**
 *   （同源判据见 `lib/config/index.ts`：provider 段 = "跟谁说 / 在哪"，web 段 = "我们允许它做多少"）
 *
 * ⚠️ **绑定时机的前提（2026-09-16 与用户确认，别当它是永久的）**：这些值在**注册表组装时**
 * 被工厂闭包焊进工具 ⇒ **依赖"注册表每请求重建"**（`app/api/chat/_pipeline/tools.ts` 在
 * `runPipeline` 里每请求调一次；最早 route.ts 顶部那个模块级单例正是为此拆掉的）。
 * **若将来注册表变成会话级 / 进程级长驻**，这些值必须改走 `execute` 的**运行时参数**
 * （pi 的长驻形态就是这么做的：`execute(toolCallId, params, onUpdate, toolContext, …)`）
 * —— ⚠️ **那会碰红线文件 `lib/agent/index.ts`**，届时按红线流程走（精读 pi → 对比 → 展示 → 用户拍板）。
 * 见 `PLAN.md` 排期表的「条件触发」表。
 */
export type ToolContext = {
  /** 文件工具的围栏根：所有文件工具都关在它里面（`resolveInsideWorkspace`） */
  workspaceRoot: string;
  /**
   * 一次性通行证（C55）：人批准某次越界后，围栏放行**那一个目标一次**。
   * **每请求一份**（`_pipeline/context` 创建）—— 换一条消息就作废，
   * 所以"批准过"不会被下一条消息继承（详案 4.6 ③）。
   */
  permits?: EscapePermits;
  /**
   * 技能根**列表**，按优先级（见 `lib/resources` 的四层）：
   * 在**工作区之外**，只有 `skill` 工具读它（见 `lib/tools/skill/index.ts` 头部）。
   */
  skillsRoots: string[];
};

/**
 * 创建预装文件系统工具的 ToolRegistry（每请求组装，贴 pi create-harness）。
 * - 文件工具 + bash：闭包捕获 `context.workspaceRoot`，不需要 hooks，工厂签名不变。
 * - todo/ask-user：接收 hooks（业务回调）并闭包烙进 execute——引擎无感。
 * hooks 由使用端（route.ts）每次请求组装时传入，捕获当次的 store/send。
 *
 * 形状是「**一个对象 + hooks**」而不是一串位置参数（2026-09-16 用户提的，依据见
 * `doc/plan/c8-skills.md` §11.1）：① 位置参数每加一项就要改整条调用链，对象是**加字段**；
 * ② 原来的 `(workspaceRoot, hooks, skillsRoot)` 里**两个相邻的 `string`**，顺序写反
 * **编译不报错、运行时静默错位**（技能根当工作区用）—— 具名对象从形状上消掉这个坑。
 */
export function createToolRegistry(
  context: ToolContext,
  hooks: ToolHooks,
): ToolRegistry {
  const registry = new ToolRegistry();

  for (const tool of [
    createListTool(context.workspaceRoot, context.permits),
    createReadTool(context.workspaceRoot, context.permits),
    createReadToolOutputTool(),
    createWriteNoteTool(context.workspaceRoot, context.permits),
    createWriteTool(context.workspaceRoot, context.permits),
    createEditTool(context.workspaceRoot, context.permits),
    createDeleteTool(context.workspaceRoot, context.permits),
    createGrepTool(context.workspaceRoot, context.permits),
    createFindTool(context.workspaceRoot, context.permits),
    createBashTool(context.workspaceRoot),
  ]) {
    registry.register(tool);
  }

  // todo_write / ask_user_question 不绑定工作区（改会话内状态/提问），
  // 但需要业务 hooks——工厂参数接收并闭包烙（贴 pi：context 烙进工具）
  registry.register(createTodoTool(hooks));
  registry.register(createAskUserTool(hooks));

  // web_fetch / web_search：不绑工作区、不需要 hooks，也不进
  // TOOLS_NEEDING_CONFIRM（只读放行）。
  //   - web_fetch 自己会拦 loopback——因为放行档下没人把关，详见
  //     lib/tools/web-fetch/index.ts 头部说明。
  //   - web_search 每次调用要花一次模型调用的钱（走服务端搜索），
  //     靠系统提示词约束"只在需要最新信息时才用"。
  registry.register(createWebFetchTool());
  registry.register(createWebSearchTool());

  // skill（C8）：不绑工作区**也不绑 hooks** —— 它只读技能根下的 SKILL.md。
  // 自动放行（不进 TOOLS_NEEDING_CONFIRM）：要防的是"动手"，不是"读"。
  // 认下的信任边界：技能正文是外部指令，会不经批准影响模型行为；兜底是
  // 正文若要模型动手，bash / 写文件**仍然弹框**。
  registry.register(createSkillTool(context.skillsRoots));

  return registry;
}
