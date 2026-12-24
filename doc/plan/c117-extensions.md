# C117 自建扩展机制 · v1 实施方案

> 状态：**v1 已实施并收尾（2026-12-23）**；同日晚追加：扩展命令的文本结果改走「命令结果」系统播报（方案 A，见 §17）。实施结果、与方案的实测差异、A1–A17 逐条终态见本文末尾「实施结果」。
> 本文只留现行方案。早先「兼容 pi 扩展 / 公司 pi-web 二开」的调研已放弃（2026-12-22 拍板：自建 statve 的扩展机制，**不兼容 pi API、不加载 pi 的插件文件，只参考它的能力和命名**），不再堆在本文里。
> 规模是粗估（尚未做原型）：**约 30–45 个文件、3,000–5,500 行（含测试）、9–17 个提交**（含 7 个示例扩展、作者指南与故障注入测试）。

## 1. 一页看懂

**扩展（extension）= 放在用户级目录里的一个 `.ts` / `.js` 文件，默认导出一个函数。** statve 为每条会话调用它一次，它用参数 `statve` 注册能力：

| 能力 | 写法 | 例子 |
|---|---|---|
| 给模型加工具 | `statve.registerTool(...)` | 加一把 `hello`（或查公司接口）的工具 |
| 工具调用前拦下 / 改参数 | `statve.on("tool_call", ...)` | 禁止读 `.env`；拦掉某条 `bash` |
| 改工具的返回结果 | `statve.on("tool_result", ...)` | `read_file` 的结果把 API key 打码 |
| 注册 `/命令` | `statve.registerCommand(...)` | 输入 `/hello 小明` 直接执行扩展的代码 |
| 只读观察生命周期事件 | `statve.on("工具执行结束" 等事件名, ...)` | 每次工具调用写一行审计日志 / 埋点 |
| 请求前追加一次提示词 | `statve.on("before_agent_start", ...)` | 给这一轮追加一段「公司接口规范」 |

宿主自带：**按会话存活的扩展状态**、失败隔离、诊断接口 `GET /api/extensions`、`/reload` 重载扩展。

**v1 不做**：扩展状态写进会话记录（`appendEntry`）、Web 弹窗（`ctx.ui`）、往对话里发消息（`sendMessage`）、注册模型厂商（`registerProvider`）/ MCP server、自定义压缩、自定义渲染、每轮改上下文 / 消息、扩展间事件总线（`api.events`）。命令不能自己写 notice（系统播报）或往对话发消息，命令 handler 不拿 `store` / `model`；**2026-12-23 方案 A 追加**：命令的非空 `success.text` 由平台落成「命令结果」播报，见 §17。

## 2. 已定前提

- **来源**：只读用户级目录 `config.paths.extensions`（默认 `~/.statve/extensions/`，随 `STATVE_HOME` 变）。**不读项目级** `.statve/extensions`（以后可另议）。
- **信任**：加载即信任。扩展与主程序**同进程、同一系统权限**（能读写文件和环境变量）——和本人运行一个 Node 脚本一样；不签名、不沙箱、v1 没有启用开关。C2 沙箱与扩展管理页（C137）不在本批。
- **红线**：**不改 `lib/agent/index.ts`**（引擎主循环）。实施时若发现非改不可：停手，按 AGENTS 走「精读 pi → 对比 → 展示 → 你拍板 → 独立 commit」。
- **命名**：能力与事件名尽量对齐 pi，为以后的转化脚本（C118）留路；但**不承诺语义 100% 一样**（例如我们的 `tool_call` 返回 `{action:"block"}` 而不是修改 `event.input`）。

## 3. 扩展作者看到的 API

### 3.1 文件与导出

```ts
// ~/.statve/extensions/protect-env.ts
export default function (statve) {
  statve.registerTool({
    name: "hello",
    description: "跟用户打个招呼",
    parameters: {
      type: "object",
      properties: { who: { type: "string" } },
      required: ["who"],
    },
    annotations: { readOnlyHint: true },
    async execute(args) {
      return `你好，${String(args.who)}！`;
    },
  });

  statve.on("tool_call", (event) => {
    if (event.toolName === "read_file" && /(^|\/)\.env(\.|$)/.test(String(event.args.path))) {
      return { action: "block", reason: "不允许读取 .env" };
    }
  });
}
```

- 文件名去掉扩展名 = 扩展 id（例如 `protect-env`）。
- 默认导出必须是一个函数；可以是 `async`（会等它完成）。
- **注册只能在这个函数里、完成之前做**；之后封口（再调 `registerTool` / `registerCommand` / `on` 会抛错）。
- 扩展文件由 `jiti` 转译执行，**不经过项目的类型检查**；下面的类型只是文档契约。

### 3.2 契约（真类型住 `lib/extensions/types.ts`）

```ts
export type ExtensionContext = {
  sessionId: string;
  cwd: string;                 // 这条会话的工作空间根
  signal?: AbortSignal;        // run 级取消信号
};

export type ExtensionApi = {
  readonly name: string;       // = 文件名去掉扩展名
  registerTool(tool: ExtensionTool): void;
  registerCommand(command: ExtensionCommand): void;
  on(event: "tool_call", handler: ToolCallHandler): void;
  on(event: "tool_result", handler: ToolResultHandler): void;
  on(event: "before_agent_start", handler: BeforeAgentStartHandler): void;
  on(event: ObservationEventName, handler: (event: ObservationEvent) => void | Promise<void>): void;
};

export type ExtensionTool = {
  name: string;                        // 模型看到的名字
  description: string;
  parameters: Record<string, unknown>; // JSON Schema；运行时不做 schema 校验（与内置工具一致）
  annotations?: ToolAnnotations;       // 审批声明：只有 destructiveHint:true 才弹框（C83）
  guidelines?: string[];               // 工具专属规矩，进系统提示词（C34）
  execute(
    args: Record<string, unknown>,
    ctx: ExtensionContext,
  ): string | ToolResult | Promise<string | ToolResult>;
};

export type ToolCallEvent = {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;       // 只读快照：改它不生效
} & ExtensionContext;

export type ToolCallResult =
  | void
  | { action: "block"; reason: string }
  | { action: "rewrite"; args: Record<string, unknown>; reason?: string };

export type ToolCallHandler = (
  event: ToolCallEvent,
) => ToolCallResult | Promise<ToolCallResult>;

export type ToolResultEvent = {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;       // 实际执行用的参数（tool_call 改写之后）
  result: ToolResult;                  // 当前结果（前一个 handler 改过则是最新的）
} & ExtensionContext;

export type ToolResultPatch = {
  content?: ToolResult["content"];
  details?: unknown;
};

export type ToolResultHandler = (
  event: ToolResultEvent,
) => ToolResultPatch | void | Promise<ToolResultPatch | void>;

export type ExtensionCommand = {
  name: string;                        // /^[a-z][a-z0-9_-]*$/
  description: string;                 // 非空
  aliases?: string[];
  supportsInlineArgs?: boolean;        // true：面板选中只补 `/name `；默认 false：选中即执行
  inputHint?: string;
  handler(
    ctx: { rawInput: string } & ExtensionContext,
  ): ExtensionCommandResult | Promise<ExtensionCommandResult>;
};

export type ExtensionCommandResult =
  | { kind: "success"; text?: string }
  | { kind: "error"; text: string };

export type BeforeAgentStartEvent = {
  systemPrompt: string;      // 当前已拼好的系统提示词（含前一个扩展追加过的）
  messages: AgentMessage[];  // 这次会送给模型的上下文（只读快照，别改）
  userText: string;          // 触发这次 run 的用户输入
  sessionId: string;
  cwd: string;
};

export type BeforeAgentStartResult = void | { systemPromptAppend?: string };
export type BeforeAgentStartHandler = (
  event: BeforeAgentStartEvent,
) => BeforeAgentStartResult | Promise<BeforeAgentStartResult>;

export type ObservationEventName =
  | "agent_start" | "agent_end"
  | "turn_start" | "turn_end"
  | "message_start" | "message_end"
  | "tool_execution_start" | "tool_execution_end"
  | "tool_permission" | "compaction";

// 就是现有 AgentEvent 里同名的那条事件对象，再附 sessionId / cwd
export type ObservationEvent = Extract<AgentEvent, { type: ObservationEventName }> & {
  sessionId: string;
  cwd: string;
};
```

### 3.3 几条通用规则

- `on` 只认上面列出的名字。**不支持的事件 / 非法的工具或命令定义 / 同一扩展里重名 → 该扩展初始化失败（整体回滚）+ 诊断**，不静默忽略。
- 工具 `execute` 返回**字符串** → 自动包成文本工具结果；返回 `ToolResult` → 原样用；返回其它 → 当工具执行失败。**不按 JSON Schema 校验参数**（只在说明书里给模型看；扩展自己检查）。
- 工具 / 命令 / 状态的**权限与信任**就是扩展文件本身：装了 = 信。
- 没有初始化 / handler 超时：永不返回的工厂或 handler 会卡住该会话的请求（已知边界；别在钩子里做长网络等待）。

## 4. 加载与宿主

### 4.1 加载（loader）

- **扫描**：`config.paths.extensions` 第一层的 `*.ts` / `*.js`（含 `.mts` / `.mjs` / `.cjs`）；`_` 开头的文件不当扩展（放辅助文件用 `_helper.ts`，扩展里可相对 import）；不递归子目录。文件名升序 → 顺序固定（诊断、handler 顺序、重名谁先谁后都靠它）。
- **用 `jiti`** 直接加载 / 转译 TypeScript（免预编译）。**每建一个会话宿主就从磁盘加载一遍**，不共享进程级模块缓存 → 模块顶层状态也按会话隔离。
- **校验**：默认导出必须是函数；`on` 的事件名、工具形状、命令名字 / 描述 / handler 都在初始化时校验。
- **原子初始化**：一个扩展的 `registerTool` / `on` / `registerCommand` 先放它的暂存区；工厂正常返回才提交进宿主。工厂抛错 / reject → **该扩展已登记的全部工具、handler、命令一起作废** + 一条诊断；**其它扩展照常**。
- 扫描 / 读取 / 编译 / 初始化里的任何异常都转成诊断，**不因扩展文件坏了让对话请求 500**。

### 4.2 会话宿主（ExtensionHost）

- 进程内 `Map<sessionId, Promise<ExtensionHost>>`，**同一会话只初始化一次**；并发的首个请求共用同一个 Promise（**单飞**，工厂只跑一次）。`sessionId` 取 `store.getSessionId()`；`cwd` 取首次创建时的 `toolContext.workspaceRoot`。
- **什么时候建**：第一次需要它时 —— `prepareModelRequest`（真实对话、`GET /api/tools`、`GET /api/request` 都走它）或命令接口（`GET /api/chat/commands`、`POST /api/chat/command`）。所以打开观察页 / 命令面板也可能触发初始化。
- **活多久**：存在进程内存里；一条会话跨多条消息、多次 run 共用同一个宿主 → 工厂里的变量（计数器、缓存）在会话内保留；**两个会话互不相干**；**服务重启后全丢**（v1 不往会话记录里落扩展状态）。
- **什么时候清**：
  - `DELETE /api/chat`（清空消息，会话还在）→ 释放宿主，下一条消息重建；
  - `DELETE /api/sessions` 真删（含 `ifEmpty=1` 删成功）→ 释放；
  - `DELETE /api/workspaces` 连带删会话 → 对这次删的会话 id 逐个释放；
  - `/reload` → 释放**全部**会话宿主（见第 8 节）。
  释放 = 丢掉引用；v1 不提供清理回调（扩展别留常驻定时器）。
- 工具 / 命令 / 各种 hook **共享同一个宿主实例**（扩展自己的状态对它们是一份）。
- **文件改了怎么办**：已存在宿主的会话不热重载；**敲 `/reload`** 会清掉全部宿主，下一次用到时按磁盘现状重读；新会话也会读新文件。没有文件监听。

## 5. 工具系统

### 5.1 `registerTool`：注册、可见性、审批声明

- **唯一清单仍是 `ToolRegistry`**。`prepareModelRequest` 在原有「内置 → MCP → tool_search/codemode」都注册完之后，调 `registerExtensionTools(toolRegistry, host)` 把宿主的扩展工具转成 `RegisteredTool` 登记进去 → 真实发给模型的 `tools`（`liveDefinitions()`）、`GET /api/tools`、`GET /api/request`、codemode 的目录（`allTools()` 执行时现读）**自动是同一份**。不另建第二份清单。
- **默认直接可见**（进模型的 `tools`）；不走 `tool_search` 的延迟激活，v1 不给 exposure 配置。
- **原样转交**字段：`name` / `description` / `parameters`；`annotations` 交给现有审批读取（`registry.annotationsOf(name)`）→ `destructiveHint: true` 才弹框，**没写 = 不问**（C83，和 MCP 工具同一规则）；`guidelines` 由 `registry.guidelines()` 收进系统提示词。
- **执行包装**：`RegisteredTool.execute(args, options)` → 扩展的 `execute(args, { sessionId, cwd, signal })`；字符串 / `ToolResult` 做规范化（3.3）。`onChunk` / `nestedToolCall` 不传给扩展。
- **重名冲突**：
  - 与**内置 / MCP 同名** → 跳过这把扩展工具，已有工具原样保留，记一条诊断；扩展的其它工具 / handler / 命令照常。用 `toolRegistry.allTools()`（含隐藏工具）查。
  - **两个扩展之间 / 同一扩展内重复** → 宿主初始化时判：后注册的那个扩展**初始化失败并整体回滚** + 诊断（按文件名的固定顺序，先来后到可预测）。
- **观察页来源徽章**：`RequestToolView.origin` 今天只有 `"builtin" | "mcp"`。v1 不改观察页 UI → 扩展工具在该页暂时显示成「内置」（已知显示瑕疵；工具描述 / schema / 列表是准的），另立 C138 处理。`/api/extensions` 会如实说明哪个工具属于哪个扩展。

### 5.2 `tool_call` 与现有审批的先后

接线点：`runPipeline` 传给 `runAgentLoop` 的 `beforeToolCall`（引擎每次调工具都会先问它；codemode 嵌套调用走同一个回调）。**扩展只在这个回调最前面加一层**，不改 `lib/agent/index.ts`。

1. `runToolCall` 照旧先判「这把工具在不在这次可调用清单里」；不在 / 未知工具不会进 `beforeToolCall`，扩展看不到。
2. **扩展 handler** 按扩展加载顺序 × 各自登记顺序依次调用，每次拿到**当前参数**（前一个 `rewrite` 之后的新对象）的只读快照：
   - 返回 `block` → 立刻停（后面的 handler 不看、**不进现有审批**），把理由回给模型；
   - 返回 `rewrite` → 把当前参数换成它给的 `args`，继续问下一个 handler；
   - 全部没有 `block` → 进第 3 步。
3. 若改过参数 → 用**改写后的 call** 调现有 `beforeToolCall`（`handleToolApproval` → `decideToolCall` + 人工弹框）。内置硬策略（secret 写、越界）、`annotations.destructiveHint`、用户看到的审批卡**全部按改完的真实参数**判定。
4. 两边合成一个 `ToolDecision` 给 `runToolCall`：

| 扩展 | 现有审批的结果 | 最终返回给引擎的 |
|---|---|---|
| 没拦没改 | 原样 | 原样（**没装扩展时行为与今天一致**） |
| 改过参数 | `allow` | `{ action: "rewrite", args: 新参数, reason }` → 用新参数执行 |
| 改过参数 | `rewrite`（如 `list_files` 补默认值） | 审批的 `rewrite`（最终参数以审批为准，它基于已改写参数算的） |
| 改过参数 | `block` | `block`（**人 / 规则的拒绝赢**） |
| `block` | 不会被调用 | `block`（**扩展赢，不弹审批**） |

- **权威边界**：扩展只能「加限制」或「在审批前改输入」；**不能推翻**内置硬策略或人的拒绝，也不能自己不返回就「放行」绕过审批。
- **审批模式**：扩展的 `tool_call` handler **在所有模式下都运行，包括「完全权限」**（否则用户装的守卫会在切完全权限时静默失效 —— 这是默认口径，见第 13 节）。
- **嵌套 codemode 调用**也过这层：`runAgentLoop` 把同一个 `beforeToolCall` 交给嵌套 runner，不用另接线。
- **取消**：处理期间 run 被取消 → 不再进审批；由 `runToolCall` 既有取消分支返回 aborted 失败结果。
- **留痕**：`runToolCall` 本来就对非 `allow` 决策发 `tool_permission` 事件；扩展的 block / rewrite 走它，不新增事件类型。理由带前缀点名扩展：`扩展「protect-env」：不允许读取 .env`；rewrite 没给理由时补一句「扩展「xxx」改写了工具参数」。
- **handler 抛错 / 返回怪值 → 该次调用被拦下**（fail closed：出错就不放行；不弹审批、不执行；后面的 handler 不跑；run 不崩）。

### 5.3 `tool_result`：改工具返回的结果

```ts
statve.on("tool_result", (event) => {
  if (event.toolName !== "read_file") return;
  return {
    content: event.result.content.map((b) => ({
      ...b,
      text: b.text.replace(/sk-[A-Za-z0-9_-]+/g, "sk-***"),
    })),
  };
});
```

- **什么时候跑**：工具执行器**正常返回**之后、结果交回 `runToolCall` 之前（之后的消息、`tool_execution_end`、轨迹、模型都是改完的）。handler 可 async，**会 await 它完成**。
- **链式**：按扩展 / 登记顺序；后一个的 `event.result` 是前一个改完的；返回 `undefined` 不改；返回对象只覆盖给出的字段（`content` / `details`）。
- **覆盖**：顶层调用 + codemode 嵌套调用（两边都经过传给 `runAgentLoop` 的同一个 `ToolRegistry` → 在它外面包一层 `execute` 即可）。codemode 自己的外层结果也会被看到 / 可改。
- **不覆盖**：被 `tool_call` 拦下 / 不在可调用清单 / `execute` 抛错 —— 没有「正常返回」的结果，不跑 `tool_result`；要看失败的最终结果用 `tool_execution_end` 只读事件。
- **失败策略**：后处理不是闸门 → handler 抛错 / reject / 返回怪形状：记诊断，**保留这一手之前的结果**，继续下一个（fail-open）。不把工具变失败、不影响 run。
- **不能改 `isError`**（patch 只有 `content` / `details`）；**没有 `terminate`**（引擎今天不消费它）；**bash 等的 `onChunk` 逐块流不走这个钩子**（只改最终结果）。
- **透传一个字段**：为让事件带上 `toolCallId`，`ToolExecutorOptions`（`lib/tools/types.ts`）加 `toolCallId?: string`，`lib/agent/tool-call/index.ts` 的 execute 调用处填 `executableToolCall.id` —— 1–2 行，**不改决策 / 事件 / `lib/agent/index.ts`**。

**落点**：`app/api/chat/_pipeline/extensions/index.ts` 的 `withToolResultExtensions(registry, host)` 返回一个 `ToolRegistry` 同形代理（只覆写 `execute`，其余转发）；`runPipeline` 把传给 `runAgentLoop` 的 `toolRegistry` 换成它（`tools` / `beforeToolCall` 仍用原注册表）。`ToolRegistry` 类不改；nested runner 读的也是这个 `toolRegistry`，嵌套自动覆盖。

## 6. 自定义 `/命令`

```ts
statve.registerCommand({
  name: "hello",
  description: "向某人问好",
  supportsInlineArgs: true,     // 选中后先补 `/hello `；默认 false = 选中立刻执行
  inputHint: "名字",
  handler: ({ rawInput }) => ({ kind: "success", text: `你好，${rawInput.trim() || "世界"}！` }),
});
```

- **不走模型**：handler 直接执行；`success.text` 走现有命令反馈（底部提示）；`error.text` 当错误反馈。**不支持 notice / 往对话发消息**；handler 只拿 `{ rawInput, signal, sessionId, cwd }`，**不给 `store` / `model`**。仍可用 Node 的 `fs` / `fetch`。（2026-12-23 方案 A 改为：非空 `success.text` 由平台落成命令结果播报，见 §17。）
- **校验**：name / aliases 合 `/^[a-z][a-z0-9_-]*$/`；description 非空；handler 是函数；同一扩展内重名 → 初始化失败 + 诊断。**handler 抛错 / reject / 返回怪形状 → 转成 `{kind:"error", text}`，不 500**（和内置命令抛错变 500 不同：扩展失败要隔离），并记诊断。
- **发现**：`CommandSource` 加 `"extension"`；`commandCatalog` 加入该会话宿主登记的命令（`source:"extension"` 的 descriptor：name / description / aliases / supportsInlineArgs / inputHint）。路由本来就有 `sessionId` 并已 `locate` 到 `cwd`。
- **重名优先：内置 > 扩展 > 技能**。
  - 扩展命令撞内置命令（含别名）→ 跳过这条扩展命令 + 诊断，内置照常；扩展的其它能力照常。
  - 技能撞内置或扩展（含别名）→ 沿用今天「技能不进面板 + 诊断」的规则（文案改成「与内置 / 扩展命令重名」）；技能仍可用 `skill` 工具加载。
  - 两个扩展之间 / 同一扩展内撞名 → 后注册的扩展初始化失败（整扩展回滚）。
- **排序 / 分组**：内置按名 → 扩展按名 → 技能（现有排序）；面板按 source 分组。
- **前端改动（可见 UI → 必须先 demo）**：
  - `app/lib/command-panel/index.ts` 的 `GROUP_ORDER` → `["builtin", "extension", "skill"]`；
  - `app/lib/trigger-items/index.ts` 的 `COMMAND_TITLE` 加 `extension`（建议组名「扩展命令」）；`kind` 映射：只有 `skill` 是 `"skill"`（补空格继续打），`builtin` 与 `extension` 都是 `"command"`（选中即执行）。`use-command-menu` 里 `source === "skill"` 的既有分支已让 extension 走执行，补测试守住即可。组件 / CSS 不用改。
  - **按 AGENTS 11.8**：动 `app/` 前先 `skill(frontend-design)` + 写 `workspace/prototype-extensions-commands.html` 静态 demo（改前 vs 改后并排、真实命令文案：`/mcp`、`/gold-price`、`/hello`）→ **你明确说可以** 才改 `app/`。
- **执行**：`POST /api/chat/command` 的 `sessionId` 已有；`sessionManager.locate` 拿 `cwd` 取宿主。`createCommands` 除内置外，把宿主命令按上面的冲突规则（先注册内置）适配进同一个 `CommandRegistry`，**不另起命令路由**。路由沿用现有 `resolveSessionModel`（C81 未做）→ 没有可用模型时扩展命令也会被挡。有活跃 run 时既有 `busyCommandResponse` 只拦 `/clear`、`/compact`，扩展命令和 `/mcp`、`/reload` 一样**不额外拦**。
- `/api/extensions` 的每项再列出该扩展的 `commands: string[]`。

## 7. 只读生命周期事件（观察 / 埋点）

```ts
statve.on("tool_execution_end", (event) => {
  appendFileSync(auditFile, JSON.stringify({
    tool: event.toolName, isError: event.isError, id: event.toolCallId,
  }) + "\n");
});
```

支持的事件名（与现有 `AgentEvent.type` 同名、同形）：

`agent_start` · `agent_end` · `turn_start` · `turn_end` · `message_start` · `message_end` · `tool_execution_start` · `tool_execution_end` · `tool_permission` · `compaction`

- **不含** `message_update` / `reasoning_update`（逐字流式、高频）；也不含 `tool_call` / `tool_result` / `before_agent_start`（它们是开关式钩子）。
- 事件对象 = 现有 `AgentEvent` 那条事件 + `sessionId`、`cwd`。`tool_execution_start/end` 等已有 `parentToolCallId`。`message_end` 也包括 pipeline 开头手发的用户消息事件，订阅时按 `event.message.role` 过滤。
- **怎么发**：挂 pipeline 现有 `onEvent`；在 `recorder.record` 与 SSE `send` 之后调 handler；**不 await（fire-and-forget）**；返回值被忽略；抛错 / 异步 reject → 记诊断 / console.warn，**不影响 run、不改事件、不改变顺序**。
- 多个扩展按加载顺序、各自登记顺序调用；异步不保序。**只读**：给的是浅拷贝（深层 message 对象共享，别改）；引擎 / 轨迹 / SSE 已先消费完。
- 别在 handler 里做长时间同步计算（会拖慢整个流）；没有超时；纯观察。

**落点**：host 的事件分发表（只含上面名单，其它名字按「不支持的 on 名」初始化失败）；pipeline `onEvent` 里之后调 `host.emit(event)`（内部 try/catch，异步错误 `.catch`）。不改引擎。

## 8. 请求前追加提示词（`before_agent_start`）与 `/reload`

### 8.1 `before_agent_start`

```ts
statve.on("before_agent_start", () => ({
  systemPromptAppend: "\n## 公司接口规范\n所有内部接口走 api.internal，必须带 trace id。",
}));
```

- **什么时候跑**：一次用户消息的 run 开始前、系统提示词装配完成之后 —— 挂在唯一的装配点 `prepareModelRequest`（真实对话、`/api/request`、`/api/tools` 都走它 → 观察页看到的与模型拿到的一致）。同一 run 后续轮次沿用这次拼好的 systemPrompt，**不会每轮重跑**。
- **只能追加**：返回 `{ systemPromptAppend: string }` → 作为**新的一块系统提示词**接在基础块之后。块字段：`origin: "injected"`、`title: "扩展：<扩展 id>"`、`source: 扩展文件路径`、`id: "extension:<扩展 id>"`；`systemPrompt` 重新由 blocks 拼出来（**blocks 拼回去 === systemPrompt 的不变量继续成立**，观察页看得出是谁加的）。同一扩展的多次追加合并为它自己那块。
- **不能**改 / 删已有提示词，不能往 `messages` 插消息，不能改工具清单 / 工具描述；不支持整份替换。
- **链式**：按加载顺序，后一个的 `event.systemPrompt` 已含前一个追加。**失败**：抛错 / reject / 返回怪形状 → 记诊断、忽略这手追加、继续下一个，请求照常。
- **观察页的副作用**：因为挂在 `prepareModelRequest`，`GET /api/request`、`/api/tools` 也会**调用** handler（应尽量纯；别放有副作用的事）。
- **落点**：`prepareModelRequest` 在 base blocks / systemPrompt 算完后调 `host.runBeforeAgentStart({ systemPrompt, messages: context, userText })`；返回的追加变 PromptBlock、重拼 systemPrompt，`PreparedModelRequest` 的 blocks / systemPrompt 两处同步更新。不改引擎。

### 8.2 `/reload` 重载扩展

- 现有 `/reload`（C79）已有一张「可重载子系统」登记表（今天只有 MCP）。加一项：`name: "扩展"`；`describe: "用户级扩展（会话宿主）"`；`reset()` 调 `disposeAllExtensionHosts()`（清掉所有会话宿主，返回释放的数量），返回一行「已释放 N 个会话上的扩展宿主；下一次用到重新加载」。
- **清掉之后**：下一次 `/api/chat/commands`（前端在 `/reload` 成功后本来就会刷新命令面板）、`/api/tools`、`/api/request` 或对话请求，按**磁盘现状**重新加载扩展文件 → 新增 / 修改 / 删除的扩展、命令都生效。**不用重启**。
- **正在跑的 run**：`/reload` 既有规则会拒绝活跃 run（除非 `force`）；即使 `force`，清掉的只是注册表里的引用 —— 正在跑的 run 手里的宿主对象照旧跑完（不热替换运行中的代码）。
- 更新 `lib/reload` 的 note：「技能 / 内置斜杠命令 / 工作区记忆：本来就每次请求重新读，无需重载」。
- 不是文件监听；重读时每宿主重新从磁盘加载（若 jiti 自己按路径缓存，要禁用 / 每 host 新实例 —— 实现时验证）。

## 9. 异常扩展的隔离与诊断

> 参考 pi 的 Error Handling：扩展报错要记录、agent 继续；`tool_call` 报错 → 拦住该次工具调用（fail-safe）。我们按「错误发生在哪儿」决定后果，并把影响范围限死。

### 9.1 隔离原则

- **每个扩展调用都包在错误边界里**：加载、初始化、每一个 `tool_call` / `tool_result` / 只读事件 / `before_agent_start` / 命令 handler / 扩展工具 `execute` —— 同步 throw 与异步 reject 都在边界里被捕获（Promise 一定 await 或 `.catch`）。**异常不抛给 pipeline / 引擎**、不让请求 500（工具 / 命令按语义变成 `isError` / error 文本）。
- **按扩展划界**：A 扩展加载失败 / 抛错，**不会卸载或禁用 B 扩展** —— B 的工具、命令、其它回调照常。链式里的 A 抛错只终止**当次**处理（`tool_call` 直接拦下；`tool_result` 跳过 A 的补丁、B 继续拿上一手结果）。
- **失败只落在出错点**：不会清空会话、不会停掉 run、不会污染其它会话（宿主按会话隔离）。**唯一的连带是 5.2 的 fail-closed**：`tool_call` handler 报错时，这次调用会被拦下；若一个扩展每次被问都报错，该会话的工具调用会一直被它挡住（直到修好 / 删文件 + `/reload`）——这是安全取舍，不是进程被拖挂。
- **初始化是原子的**（4.1）：失败的那个扩展的全部登记回滚，其它扩展照常。
- **错误看得见，但不刷屏**：每个扩展的错误次数 / 最后错误进 `/api/extensions`；console.warn 只记必要信息（同一错误去重）。
- **没有全局降级**：不采用「一个扩展坏 → 全部扩展停用」这种策略。

**v1 隔离不了的（明说，不假装）**：

- 扩展自己**游离在调用栈之外**的异常：`setTimeout(() => { throw … })`、没被 await / catch 的 `Promise.reject`。它们会变成 Node 的 uncaughtException / unhandledRejection，同进程里的任何代码都拦不住，**可能让整个进程退出**。v1 约定扩展里的异步代码自己 catch（作者指南写明）；要彻底兜住需要 worker / 进程隔离（第 15 节后续规划）。
- **同步死循环**（如 handler 里 `while (true)`）会卡住事件循环，超时也打断不了；只能靠 worker / 进程隔离。
- **挂起不返回**（async 永不 resolve）：没有超时 → 该会话的请求一直等（其它会话不受影响）。
- 这些是「同进程加载 = 完全信任」的代价；v1 不做沙箱（C2 仍缓）。

### 9.2 失败矩阵

| 场景 | 行为 | 怎么看见 |
|---|---|---|
| 扩展目录不存在 / 空 | 0 个扩展，行为与今天相同 | `/api/extensions` 的 `extensions: []` |
| 文件读不了 / 编译失败 / 无默认导出函数 | 跳过它；其它照常；不 500 | console.warn + `GET /api/extensions` |
| 工厂抛错 / reject / 不支持的事件名 / 非法工具或命令定义 / 扩展内重名 | 该扩展**整体回滚**并跳过；诊断点名与原因；其它照常 | 同上（`status: "failed"` + error） |
| `tool_call` handler 抛错 / 返回怪值 | **该次调用被拦下**（fail closed；不弹审批、不执行；后面的 handler 不跑；run 不崩；之后仍如此） | 工具结果 + `tool_permission`（block，带扩展名）+ 诊断 |
| `tool_result` handler 抛错 / 返回怪值 | **保留这一手之前的结果**并继续（fail-open）；记诊断 | 诊断 + 工具结果 |
| 只读事件 handler 抛错 / reject | 记录，不影响 run | console / 诊断 |
| `before_agent_start` 抛错 / 返回怪值 | 忽略这手追加，继续其它；请求照常 | 诊断 |
| 扩展工具 `execute` 抛错 / 返回不支持的值 | 普通 `isError` 工具结果（`executeApprovedTool` 的 catch 路径）；run 继续 | 现有工具错误展示 |
| 扩展命令 handler 抛错 / 返回怪值 | `{kind:"error", text}`（底部错误反馈），**不 500**；诊断 | 命令反馈 |
| 与内置 / MCP 工具重名；扩展命令撞内置 | 跳过扩展那一把工具 / 那条命令，已有不动 + 诊断 | 诊断（去重） |
| 宿主创建出了意料之外的异常（代码 bug） | 捕获为诊断，回空宿主继续；不因扩展让请求 500 | console + 诊断 |
| handler 永不 resolve | 无超时 → 一直挂着 | 已知边界 |

### 9.3 诊断接口

`GET /api/extensions?sessionId=<id>`（JSON，无 UI）：

```json
{
  "sessionId": "…",
  "root": "<config.paths.extensions>",
  "extensions": [
    { "id": "protect-env", "file": "…", "status": "active", "error": null,
      "tools": ["hello"], "commands": ["hello"], "toolCallHandlers": 1,
      "errors": 0, "lastError": null }
  ],
  "diagnostics": [ { "extension": "broken", "message": "…" } ]
}
```

创建 / 取该会话宿主（同 `/api/tools` 的口径）→ 给人看「装了谁、哪个失败了、为什么、运行中出过多少次错」。加载失败项 `status: "failed"` + `error`；运行期错误累加 `errors` 并更新 `lastError`。

## 10. 文件落点与不变量

### 10.1 本次的「扩展编写」交付（作者指南 + 每能力一个示例）

**这是本次迭代的交付，不是最后顺手补的文档**：

| 文件（`examples/extensions/`） | 演示的能力 | 它做什么 |
|---|---|---|
| `hello.ts` | `registerTool` | 注册 `hello` 工具（JSON Schema 参数、文本结果、guidelines） |
| `protect-env.ts` | `tool_call` → `block` | 拦截对 `.env` 的读取 / 写入 |
| `rewrite-tool-args.ts` | `tool_call` → `rewrite` | 把 `read_file` 的 `limit` 限制在上限内（演示改参数） |
| `redact-secrets.ts` | `tool_result` | 工具结果里的 `sk-...` 打码 |
| `hello-command.ts` | `registerCommand` | `/hello 小明`（带 `supportsInlineArgs`、`inputHint`） |
| `audit-log.ts` | 只读生命周期事件 | 订阅 `tool_execution_end` / `turn_end`，往自己的日志追加 JSON 行 |
| `house-rules.ts` | `before_agent_start` | 请求前追加一段规则到系统提示词 |
| `_template.ts` | 模板 | 最小骨架 + 注释（`_` 开头不会被当成扩展加载） |

- `doc/extensions.md` —— **扩展作者指南**：5 分钟上手、目录 / 文件约定、每个 API / 事件 / 返回值、错误会怎样、`/reload`、`/api/extensions` 看诊断、限制与「不要做什么」（游离异步、同步死循环等）。写给我们自己、也写给以后要写扩展的人。
- **示例不能过期**：一条自动测试把上面 7 个示例复制到临时扩展目录 → 全部加载成功（没有 `failed` 诊断）→ 逐个触发关键行为（hello 返回文本、protect-env 拦下、rewrite 改参数、redact 打码、命令执行、audit 日志、house-rules 追加）。
- **以后每加一种能力都照此交付**：同一步里出「该能力的示例扩展 + 作者指南一段 + 至少一条验收测试」。不做「只做功能不备例子」。
- 示例只用 Node 内置能力和公开 API；不访问外网。`audit-log` 的日志路径可配置（默认写在 `~/.statve/logs/extensions-audit.log`）。

### 10.2 代码落点

**新增**

| 路径 | 职责 |
|---|---|
| `lib/extensions/types.ts` | 全部作者契约 + 诊断 / 摘要类型 |
| `lib/extensions/loader/index.ts` + `index.test.ts` | 扫目录 → jiti 加载 → 校验默认导出；临时目录单测 |
| `lib/extensions/host/index.ts` + `index.test.ts` | 会话宿主：原子跑工厂、实现 `api`、校验 / 封口、`tool_call`/`tool_result` 链、只读事件派发、before_agent_start 追加、转 `RegisteredTool` 与命令包装、`snapshot()` |
| `lib/extensions/runtime/index.ts` + `index.test.ts` | `Map<sessionId, Promise<Host>>`：`getOrCreateExtensionHost` 单飞、`disposeExtensionHost`、`disposeAllExtensionHosts`、测试重置 / 根目录注入 |
| `lib/extensions/index.ts` | 公共导出（外部只从 `@/lib/extensions` 引） |
| `app/api/chat/_pipeline/extensions/index.ts` + `index.test.ts` | 装配胶水：`registerExtensionTools`、`beforeToolCallWithExtensions`、`withToolResultExtensions`、只读事件派发、`before_agent_start` 追加 |
| `app/api/extensions/route.ts` | `GET /api/extensions?sessionId=` 诊断 JSON |
| `examples/extensions/*.ts`（见 10.1） | 7 个可运行示例（每个 v1 能力一个）+ `_template.ts` 模板 |
| `doc/extensions.md` | 扩展作者指南（见 10.1） |

**修改**

| 路径 | 改什么 |
|---|---|
| `lib/config/index.ts` | 加 `paths.extensions = join(home, "extensions")` |
| `app/api/chat/_pipeline/request-view/index.ts` | 取 / 建宿主（测试可注入空宿主）；MCP 后注册工具；`before_agent_start` 追加 PromptBlock；返回宿主 / 诊断 |
| `app/api/chat/_pipeline/index.ts` | `beforeToolCall` 包扩展；传 wrapped `toolRegistry`；`onEvent` 调只读事件；接 `before_agent_start` 追加 |
| `lib/tools/types.ts` | `ToolExecutorOptions` 加 `toolCallId?: string` |
| `lib/agent/tool-call/index.ts` | execute 调用处透传 `toolCallId`（不改决策） |
| `lib/commands/types.ts`、`lib/commands/index.ts` | `CommandSource` / `SOURCES` 加 `"extension"` |
| `app/api/chat/_pipeline/commands/index.ts` | `commandCatalog` 加入宿主命令（含冲突 / 诊断）；`createCommands` 适配注册扩展命令 |
| `app/api/chat/commands/route.ts` | 取宿主交给 `commandCatalog` |
| `app/api/chat/command/route.ts` | 取宿主交给 `createCommands`；扩展命令报错不 500 |
| `app/lib/command-panel/index.ts`、`app/lib/trigger-items/index.ts` | 新来源 `"extension"` 的分组顺序 / 组标题 / kind 映射（可见 UI → 先 demo） |
| `lib/reload/index.ts`（+ 测试） | 登记表加「扩展」target；更新 note |
| `app/api/chat/route.ts`（DELETE 清空） | 清空成功后释放该会话宿主 |
| `app/api/sessions/route.ts`（DELETE） | 真删成功后释放（`ifEmpty` 删成功也算） |
| `app/api/workspaces/route.ts`（DELETE） | 对本次 `doomed` 的会话 id 逐个释放 |
| `next.config.ts` | 若原型确认需要：`serverExternalPackages: ["jiti"]` |
| `package.json` / `pnpm-lock.yaml` | 加运行时依赖 `jiti`（版本实施时定；不加 `typebox`） |

**明确不改**：`lib/agent/index.ts`（红线）、`lib/tools/index.ts`、`app/components/**` 的组件 / CSS。`lib/agent/tool-call/index.ts` 只按 5.3 透传一个字段（不改决策逻辑）。若实现中发现任何「非改不可」→ 停下来重新评估并告诉你，不顺手带过。

**不变量**

1. 工具可见清单只有一份：`ToolRegistry`（扩展经同一注册表登记）。
2. 审批入口只有一条：现有 `beforeToolCall`（扩展在它之前，不自己弹框、不自己放行）。
3. 一个会话一个宿主、工厂一次；跨会话不共享状态。
4. 扩展自身的任何失败都不把主流程抛挂；`tool_call` 出错 fail closed，`tool_result` 出错 fail-open，只读事件出错只记录。
5. `lib/agent/index.ts` 不出现在 diff。
6. 命令只有一条执行路：`POST /api/chat/command` + 现有 `CommandRegistry`；发现与执行用同一份冲突规则 / 同一个宿主。

## 11. 实施步骤与完成判据（每步 `tsc --noEmit` 可运行、相关单测绿）

> 原则：小步可运行；每步做完就对上一组验收项；**每个能力做完当场补示例扩展 + 作者指南，不留到最后**。提交仍然：先展示 → 你确认 → 才 commit；UI 先 demo；红线先对照。

| 步 | 做什么 | 完成判据（对应第 12 节） |
|---|---|---|
| 0 | **jiti 原型**：Next.js 服务端（`next dev` 与 `next build` + `next start`）加载**仓库外** `~/.statve/extensions` 的 `.ts`（含 `serverExternalPackages` 等） | 原型能加载并跑一个最小扩展；结论写回本文。**过不了就停下改方案，不硬写** |
| 1 | 依赖（`jiti`）、`config.paths.extensions`、`types.ts`、`loader` | loader 单测（扫描 / 忽略 `_` / 校验 / 排序 / 诊断）；tsc 绿 |
| 2 | `host` + `runtime`：API、原子提交、封口、单飞、清理、错误边界、各种 handler 链 | host / runtime 单测（校验、回滚、单飞、清理、异常） |
| 3 | `registerExtensionTools` 接入 `prepareModelRequest` | A2 三处清单一致、重名跳过；A4 声明 / guidelines |
| 4 | `beforeToolCallWithExtensions` 接入 `runPipeline` | A5 `tool_call` 三结果 + 链式；A6 与审批先后（嵌套 / 完全权限 / 取消） |
| 5 | `tool_result`：`withToolResultExtensions` + `toolCallId` 透传 | A7 |
| 6 | 只读事件：host 派发 + `onEvent` | A8 |
| 7 | `before_agent_start`：PromptBlock 追加 | A9（blocks 拼回 === systemPrompt） |
| 8 | 命令后端：`CommandSource`、`commandCatalog`、`createCommands`、两条路由 | A10；A11 的冲突规则 |
| 9 | 命令面板 UI：`skill(frontend-design)` → `workspace/prototype-extensions-commands.html` 静态 demo → **你确认** → 才改 `app/lib/*` | A11 面板数据 + demo 过了你确认 |
| 10 | `/reload`：`disposeAllExtensionHosts` + `lib/reload` 登记项 | A14 |
| 11 | 生命周期清理（清空 / 删除 / 删工作空间）+ `GET /api/extensions`（含 errors / lastError） | A12；诊断接口用例 |
| 12 | **扩展编写**：`doc/extensions.md` + `examples/extensions/`（7 个示例 + 模板）+ 示例加载测试 | A16：示例全部加载、行为逐个触发；文档过你 review |
| 13 | **故障注入回归**：同步 throw / async reject / 非法返回 / 初始化失败 / 跨扩展互不影响等矩阵 | A13、A17 全过 |
| 14 | 收口：全量门禁 + 手动验收 + 详案补记（每条终态）→ 池子行搬 `7.3.7` → 展示等你确认后提交 | A15 |

提交由你确认后才做；提交前列出改了哪些文件 / 关键代码。示例与文档也是本批的提交内容之一（与实现同批，不另拖一批）。

## 12. 验收方案

每个「自动」项都落成一条单测 / 集成测试（用临时扩展目录 + stub 模型，不碰真实用户目录）；「手工」项按步骤做并记录。

**加载、工具、模型能看到**

- **A1 · 扩展被发现**：临时用户级目录放 `.ts` 扩展（注册 `hello` 工具 + `/hello` 命令）→ `GET /api/extensions?sessionId=` 显示 active、tools / commands / handler 数；缺省根 = `config.paths.extensions`；项目级目录不会被读。
- **A2 · 三处清单一致**：`prepareModelRequest().toolRegistry.definitions()` 含 `hello`，`description` / `parameters` 与扩展给的一致；`GET /api/tools`、`GET /api/request` 的清单与它一致；codemode 的 `allTools()` 也含它。
- **A3 · 模型真能调到**：stub 模型先发 `hello` 工具调用、拿结果再回答 → 模型收到扩展工具的结果文本，`tool_execution_start/end` 与 `toolResult` 消息都在；`execute` 抛错 → `isError` 结果、run 不崩。
- **A4 · 工具声明**：扩展工具 `annotations.destructiveHint: true` 会按现有规则要审批；不写不弹；`guidelines` 进 `registry.guidelines()` 与系统提示词；parameters 原样进 `tools`。

**调用链与审批**

- **A5 · `tool_call` 三种结果**：`block` → 工具执行函数没被调用、模型收到带理由的 `isError`、`tool_permission` 是 block（理由带扩展名）；`rewrite` → 执行函数收到新参数、`tool_permission.originalArgs` 是旧值 `.args` 是新值；不返回 → 与没装扩展一致。多个 handler 按序看到上一手改写；第一个 block 后后面的不再调。
- **A6 · 与审批的正确先后**：用 5.2 的表逐行测 —— 扩展 block 时现有 `beforeToolCall` 不被调用；扩展改写后越界 / 改成 destructive 工具 → 现有判定按改写后参数给 `request` / danger；人拒绝或规则 block → 最终 block；人允许 / 审批 rewrite → 按对应结果执行。扩展在「完全权限」下仍能 block；嵌套 codemode 调用也触发；取消不弹审批。
- **A7 · `tool_result`**：打码例生效 → 模型收到的 `toolResult`、`tool_execution_end`、轨迹都是改后；执行器原返回不变。链式 / void / 只给 `content` 时 `details` 保留。顶层 + 嵌套都触发；被 block 的 / execute 抛错的不触发（后者 `tool_execution_end` 仍发、`isError: true`）。handler 抛错 → 保留之前结果继续 + 诊断。`toolCallId` 对得上。
- **A8 · 只读事件**：订阅 `tool_execution_start/end`、`turn_start/end`、`agent_start/end`、`message_end` 等在一次 run 里按真实顺序被调；payload 与 `AgentEvent` 一致并带 `sessionId` / `cwd`；嵌套调用有 `parentToolCallId`。返回值被忽略；抛错 / reject 不影响 run；不 await（异步慢 handler 不拖下一步，用 deferred 证）；`message_update` / `reasoning_update` 订阅被当未知事件拒。
- **A9 · `before_agent_start`**：返回 `systemPromptAppend` → 真实 systemPrompt 末尾含它；blocks 有对应块（`origin:"injected"`、标题、`source`）；**blocks 拼回 === systemPrompt**；`/api/request` 同样看到。多扩展链式；同一个扩展多次登记合并到它自己的块。抛错 / 怪值 → 忽略该追加、诊断、run 照常；无追加时行为不变；只跑一次（stub 计数 = 1，多轮工具循环不增加）。
- **A10 · 自定义 `/命令`**：`registerCommand` 出现在 `GET /api/chat/commands?sessionId=`，`source: "extension"`，描述 / 别名 / supportsInlineArgs / inputHint 保留；`POST /api/chat/command` 输入 `/hello 小明` → handler 拿到 `rawInput = "小明"`、signal / sessionId / cwd 正确；返回 success 走命令反馈；**不调模型**（stub 计数 0）；别名同样命中。error / 抛错 / 怪值 → `{kind:"error"}`、HTTP 不 500、诊断。
- **A11 · 命令冲突与面板数据**：扩展命令撞内置（含别名）→ 扩展命令被跳过 + 诊断、内置照常；技能撞扩展 → 技能不进面板 + 诊断、扩展命令可用；两个扩展撞名 → 后者初始化失败并回滚。`groupCommands` 产出 `builtin → extension → skill`；`COMMAND_TITLE.extension` 有值；extension 的 `kind` = `"command"`（不是 skill）；`supportsInlineArgs:true` 仍走「只补 `/名字 `」。`/api/extensions` 列出每个扩展的命令。

**宿主、失败、重载、门禁**

- **A12 · 会话寿命 / 清理**：同会话两次请求工厂只跑一次、计数器延续；两会话各一份互不影响；同一时刻并发首次进入只建一份（单飞）；清空 / 删除会话 / 删工作空间后释放、下次重新初始化；重启后状态丢失（手验）。
- **A13 · 失败隔离**：坏文件（读不了 / 编译错 / 无默认导出）→ 其它照常、诊断可见；工厂抛错 → 先前登记的工具 / handler / 命令全部不生效（回滚）；`tool_call`、`tool_result`、只读事件、`before_agent_start`、命令 handler 各自的错误行为符合第 9 节；没有扩展目录 → 现有行为与全部既有测试不变。
- **A14 · `/reload`**：改 / 加 / 删一个扩展文件后执行 `/reload` → 报告出现「扩展」一项；随后 `GET /api/chat/commands` / 下一条对话按新文件重新加载（新命令出现、旧 handler 不再被调），不用重启；`disposeAllExtensionHosts()` 返回数量，之后工厂重新跑（计数器归零）；活跃 run 拒绝逻辑不变；`force` 下在跑的 run 不被中途换掉宿主；note 文案已更新。
- **A15 · 门禁 / 流程**：`git diff --name-only <base>..HEAD` **不含 `lib/agent/index.ts`**（`lib/agent/tool-call/index.ts` 只允许 5.3 的透传）；`node node_modules/typescript/bin/tsc --noEmit`、`pnpm lint`、全量 `pnpm test`、`node scripts/check-plan.mjs` 都通过（记录 passed 数）。UI：命令面板 demo 必须**先给你看并明确确认**才改 `app/`；真机界面由你人眼看（AI 默认不截图）。手动验收含：模型调 `hello`、读 `.env` 被拦、输入 `/hello 小明`、改扩展文件后 `/reload` 生效。
- **A16 · 扩展编写交付（示例 + 指南）**：`examples/extensions/` 的 7 个示例 + `_template.ts` 存在且与 10.1 表一致；自动测试把它们复制到临时目录 → 全部加载成功（无 failed 诊断）→ 逐个触发关键行为：`hello` 返回文本、`protect-env` 拦下、`rewrite-tool-args` 改了 `limit`、`redact-secrets` 打码、`hello-command` 执行成功、`audit-log` 写出事件日志、`house-rules` 追加进系统提示词；`doc/extensions.md` 覆盖 5 分钟上手、文件约定、每个 API / 事件 / 返回值、错误会怎样、`/reload`、`/api/extensions` 诊断、限制（游离异步 / 同步死循环）；作者指南经你 review。
- **A17 · 异常扩展互不影响（故障注入）**：临时目录放「坏扩展 + 正常扩展」做矩阵测试：
  - 坏扩展加载/工厂抛错 → 正常扩展的工具 / 命令 / 回调照常；坏扩展 `status: "failed"` + 诊断；
  - 坏扩展 `tool_call` 只在某种调用上抛 → 该次调用被拦（fail closed、理由带坏扩展名），其它调用 / 正常扩展照常；
  - 坏扩展 `tool_result` 抛 → 正常扩展的改写仍生效，结果保留上一手（fail-open），run 完成；
  - 坏扩展只读事件抛 / async reject → run 结果、事件顺序、正常扩展的事件回调都不受影响；
  - 坏扩展 `before_agent_start` 抛 → 正常扩展的追加仍在，请求照常；
  - 坏扩展命令 handler 抛 → `{kind:"error"}` 反馈、HTTP 不 500；正常扩展的命令仍可执行；
  - `/api/extensions` 里坏扩展 `errors` 递增、`lastError` 有内容，正常扩展 `errors` 仍为 0；
  - 同一坏扩展在会话 A 的异常不影响会话 B 的宿主状态 / 计数。

## 13. 仍需你确认的默认口径（没意见就按此执行）

1. **完全权限也过 `tool_call` 钩子**：扩展只能加限制，不能绕过内置审批 / 人的拒绝；切完全权限不会让用户装的守卫失效。
2. **错误策略**：`tool_call` 出错 → 拦下该次调用（fail closed）；`tool_result` 出错 → 保留旧结果继续（fail-open）；只读事件出错只记录；命令出错给 error 反馈不 500。
3. **`before_agent_start` 只能追加系统提示词**（不能改删已有提示词 / 不能插消息），且 `/api/request`、`/api/tools` 也会调用它。
4. **观察页来源徽章**：本批不动 `/api/request` 观察页的 `origin` 显示（扩展工具暂标「内置」）；命令面板的新分组要先把静态 demo 给你确认后才改 `app/`。
5. **`/reload` 清空所有会话的扩展宿主**（所有会话的扩展变量状态归零），在跑的 run 保留旧宿主；活跃 run 时 `/reload` 默认拒绝。
6. **信任与限制**：用户级目录加载即信任、同进程同权限、无签名 / 沙箱 / 启用开关；所有 handler 都**无超时**；命令 = 只走现有 `/api/chat/command`，不给 `store` / `model`、不能发消息 / 写 notice，且沿用「会话要能解析出模型」的现有前置（C81 未做）。
7. **范围锁定**：第 1 节的清单之外不做（状态持久化、UI 弹窗、sendMessage、provider / MCP 注册、自定义渲染 / 压缩、每轮改上下文、api.events 都留后）。
8. **「扩展编写」是交付的一部分**：每个 v1 能力都要有可运行的示例扩展（10.1）+ 作者指南；示例过期 / 缺一个不算完成（A16）。后续每加一种能力也照此。

## 14. 风险与未验证

- **最大未知（已验）**：`jiti` 加载 Next.js 生产构建里仓库外 `.ts`（第 11 节第 1 步先验）。纯 `.ts` 原型通过；**带 `node:fs` 等运行时依赖的扩展**在生产构建里暴露了 jiti 被打包后的动态 require 问题，已按预案在 `next.config.ts` 加 `serverExternalPackages: ["jiti"]` 并重新通过生产冒烟（详见末尾「实施结果」）。文件数 / 行数 / 提交数仍是粗估。
- 无超时：扩展的初始化 / handler 挂死会卡住该会话的请求。
- 观察页显示瑕疵（`origin` 仍标 builtin）另立 C138（`RequestToolView.origin` 增加 extension）。
- `before_agent_start` 会随观察页调用而触发 —— 扩展作者别在里面做副作用。
- jiti 的模块缓存 / 重读语义要验证（`/reload` 后要真正读新文件）。
- **v1 隔离不了的**：游离异步异常（`setTimeout` 里 throw、未 catch 的 promise）与同步死循环（见 9.1）—— 同进程没法兜底，作者指南写明，真正的隔离靠后续 worker / 进程（第 15 节）。
- 实施前的记录：当时没有原型、没有写实现代码；**实施结果见末尾第 16 节**。

## 15. 后续规划（v1 之后：慢慢长，每项仍按同一套纪律）

> v1 是 MVP：先把「加载 → 工具 / 拦截 / 改结果 / 命令 / 只读事件 / 提示词追加 / 重载」的骨架跑通，并配上示例与作者指南。下面的**批次顺序是建议、不是版本号承诺**；每批开工前另写该批的详细设计 + 验收。
>
> **所有后续批次继承本次的标准**：每种新能力 → 至少一个可运行示例扩展 + 作者指南的一段 + 验收测试；UI 改动先静态 demo；碰红线先对照 pi；没有示例不算做完。

**2026-12-23 已按此表入池**（`PLAN.md` 需求池，四格行）：C121 状态持久化 · C122 更多生命周期事件 · C123 `ctx.ui` · C124 `sendMessage` / `sendUserMessage` · C125 扩展设置 · C126 `registerProvider` / `setModel` · C127 `registerMcpServer` · C128 自定义压缩 · C129 每轮改上下文 / 消息（红线）· C130 自定义渲染 / 主题 / 工具卡 · C131 `api.events` · C132 扩展隔离（worker / 子进程）。原写的 C80 已交付（只做 MCP + 技能），扩展管理 2026-12-24 另立 C137；观察页来源徽章另立 C138。C118（转化脚本）已在池子里。

| 批次 | 能力 | 具体是什么 | 前置 / 主要代价 |
|---|---|---|---|
| **近期 · 先解决真实痛点** | 扩展管理与信任（C137） | 配置页列出扩展、启用 / 禁用 / 卸载、看加载状态 / 诊断 | 纯 UI + 启用状态存哪；先 demo |
| 近期 | **扩展状态持久化** | `appendEntry` / 读回：扩展自己的条目进会话记录、跨重启还在 | 动 `SessionEntry` 联合类型、读取链 / 分页、前端折叠；中偏大 |
| 近期 | **更多生命周期事件** | `message_update`（逐字）、`session_start` / `session_end`、工具执行中 update 等 | 小到中；高频事件的性能要评估 |
| **交互** | **`ctx.ui`** | 扩展能问用户：confirm / select / input / notify | 新 SSE 帧 + 前端组件 + 回答路由；先 demo；大 |
| 交互 | **向对话发消息** | `sendMessage` / `sendUserMessage`（插消息 / 追问 / 排队） | 接 RunHub 队列、落盘、前端刷新；中偏大 |
| 交互 | **扩展设置** | `getSettings`、每扩展配置 | 依赖 C137 |
| **接入** | **注册模型 provider** | `registerProvider` / `setModel` | C25 多模型已落地、前置不再是问题；接模型目录 / key / 选择器，中偏大 |
| 接入 | **注册 MCP server** | `registerMcpServer`（运行时加一台） | 接现有进程级 host + 配置文件；中 |
| 接入 | **自定义压缩** | 自定义摘要（`session_before_compact` 一类） | 动压缩 / 摘要链；中偏大 |
| **深度拦截（红线）** | 每轮改上下文 / 消息 | `context` / `message_end` 改写（每轮调模型前改历史 / 提示词） | **动 `lib/agent/index.ts`** → 先精读 pi / 对比 / 你拍板 / 独立 commit |
| 深度拦截 | 自定义渲染 / 主题 / 工具卡 | 自定义消息 / 工具卡显示 | 前端大工程；先 demo |
| 深度拦截 | `api.events` | 扩展间事件总线 | 小；未选进 v1，可随交互一批加 |
| **后期** | **C118 转化脚本** | pi 插件 → statve 插件的自动改写 + 报不支持清单 | 等 v1 接口有真实用户、稳定后 |
| **后期** | **扩展隔离（沙箱 / worker）** | 把扩展放 worker / 子进程，带超时 / 资源上限 / 权限 | 重；能补上 v1 无法隔离的游离异步 / 同步死循环问题（与 C2 沙箱方向一致） |
| — | 不做 / 无对应 | TUI 组件、终端快捷键 / flags、会话树 / fork | 我们 Web / 线性会话，没有对应物 |

**建议的先后**：v1 先用一阵 → ① 扩展管理（C137）+ 观察页来源徽章（C138）与状态持久化；② 交互（`ctx.ui` / 发消息）与扩展设置；③ 模型 provider / MCP / 自定义压缩；④ 再决定要不要动红线做每轮上下文改写 / 渲染；⑤ C118 转化与 worker 隔离更晚（等接口稳定、真有需要）。

## 16. 实施结果（2026-12-23 收尾）

### 16.1 实现与实测差异

- **jiti 原型（步骤 0）**：jiti **2.7.0**。纯 `.ts` 的仓库外探针在 `next dev` 与 `next build` + `next start` 都能加载并执行；当时不需要 `serverExternalPackages`。
- **生产冒烟抓到的新坑**：把 `examples/extensions/` 复制到临时 `STATVE_HOME/extensions` 后，纯类型 / 内置工具扩展都能加载，但 `audit-log.ts`（`import { appendFileSync } from "node:fs"`）在生产构建里失败：`加载失败：Cannot find module as expression is too dynamic`。原因是 Next 把 jiti 打进 bundle 后，jiti 运行时给扩展做的动态 `require` 被编译成永远 `MODULE_NOT_FOUND` 的桩；vitest / dev 下不明显。
- **修法**：`next.config.ts` 加 `serverExternalPackages: ["jiti"]`（让 jiti 留在服务端 `node_modules`、按扩展文件路径自己 require）。重建后生产冒烟通过：7 个示例都 `active`、`POST /api/chat/command` 执行 `/hello 小明` 返回 `{kind:"success",text:"你好，小明！"}`。**后续若有人删掉这项配置，带 Node 内置依赖的扩展会在生产构建里坏掉。**
- 依赖：运行时依赖加 `jiti` `^2.7.0`（lockfile 随之更新）；未加 typebox。
- `config.paths.extensions` 加到 `lib/config/index.ts`，默认 `join(home, "extensions")`；额外支持 `EXTENSIONS_DIR` 单独覆盖（原方案只写默认值，这是实现补充，不影响默认）。
- 新增：`lib/extensions/{types,loader,host,runtime,index}` 及其单测、`app/api/chat/_pipeline/extensions/index.ts` 及其单测、`GET /api/extensions`、7 个示例 + `_template.ts`、`doc/extensions.md`。
- 修改：请求装配（工具注册 / 提示词钩子）、流水线（beforeToolCall / tool_result 代理 / onEvent）、命令来源与面板数据、命令与诊断两条路由、`/reload` 登记表、清空 / 删会话 / 删工作空间的宿主释放、`ToolExecutorOptions.toolCallId` 透传。
- **红线**：`lib/agent/index.ts` 未改。`lib/agent/tool-call/index.ts` 只在 execute 调用处透传 `toolCallId`，未改决策 / 事件。
- 类型补充：观察事件的 `on` 改成按事件名字面量收窄的泛型（`ObservationEventOf<E>`），否则作者写 `on("tool_execution_end", e => e.toolName)` 时 `e` 只能是全部观察事件的联合类型、无法通过类型检查；运行时形状不变。
- 测试基建：新增一批测试后，全量并行下既有 `request-view` 的「1000 条消息」重测试偶发超过默认 5s（超时清理还会撞 ENOTEMPTY）；给这条**既有**测试单独放宽到 20s，不改被测行为，仅给 129 worker 的并行负载留余量。
- 观察页来源徽章未动：扩展工具仍显示成「内置」。`doc/extensions.md` 里已明确写这条已知瑕疵。
- **交付提交**：`cc08902`（扩展内核 / 示例 / 作者指南）→ `0354078`（接入工具、命令、钩子与命令结果播报）→ `c9a5aae`（斜杠面板修复；详见 `doc/plan/c14-file-mention.md` 7.6）→ 本 docs 收尾提交。分支 `feat/extensions-core`，未 push。

### 16.2 验收项终态

- **A1 完成**：用户级目录扫描 / 忽略 `_` / 不递归 / 按文件名排序 / 每种扩展文件后缀都有 loader 单测；`ExtensionHost.snapshot()` 的 `id/file/status/error/tools/commands/toolCallHandlers` 字段由 host 单测覆盖；路由 `GET /api/extensions` 已接入同一宿主（开发 + 生产冒烟返回 `root` / `extensions` / `diagnostics`）。不读项目级目录（实现只读 `config.paths.extensions`）。
- **A2 完成**：`registerExtensionTools` 只往现有 `ToolRegistry` 登记；`prepareModelRequest` 装配测试确认 `definitions()` / `liveDefinitions()` / `allTools()` 含扩展工具、参数原样；开发服务器的 `/api/extensions`、`/api/tools`、`/api/request` 冒烟过。生产冒烟确认 `/api/tools` 与 `/api/request` 都能看到示例 `hello`。
- **A3 完成**：`runAgentLoop` + `FakeModel` 集成测试：模型先发 `hello` 工具调用、下一轮看到 `你好，小明！` 的 `toolResult`；`tool_execution_end` 结果一致；扩展工具 `execute` 抛错由 `runToolCall` 走 `isError`（wrapper 单测覆盖抛错记录）。
- **A4 完成**：扩展的 `annotations`、`guidelines`、`parameters` 登记与读取测试覆盖；失败工具被跳过时其 guidelines 不进提示词（同一注册表路径）。
- **A5 完成**：`tool_call` 的 block / rewrite / void、链式看到上一手改写、直接改快照无效、第一个 block 后不继续——host 单测。理由带扩展名前缀。
- **A6 完成**：决策表逐行覆盖（rewrite + allow → rewrite；审批的 block / rewrite 赢；扩展 block 不进审批）；取消时不审批、`runToolCall` 返回 aborted；嵌套 `createNestedToolCallRunner` 走同一个 `beforeToolCallWithExtensions`，嵌套调用同样会被扩展拦下；包装层不读审批模式，所以完全权限也会先跑。
- **A7 完成**：`withToolResultExtensions` 同形代理只覆写 `execute`；`runToolCall` / 嵌套 runner 均触发；`toolCallId` 对得上；block / execute 抛错不触发；handler 抛错 / 怪形状 fail-open 且后面的扩展继续；`details` 保留、仅给 `content` 时另一字段不动。原注册表返回不受影响。
- **A8 完成**：host 单测覆盖事件顺序、payload 的 `sessionId/cwd`、同步 throw / 异步 reject 隔离、fire-and-forget 不拖住后续 handler；`runAgentLoop` 集成测试里 `emitExtensionObservation` 在事件记录后触发；`message_update` 订阅在初始化时被拒（host 单测）。`runPipeline` 的 `onEvent` 已在 `recorder.record` / `send` 之后接上。
- **A9 完成**：`applyBeforeAgentStart` 用真实 `buildSystemPromptBlocks` 测试：每扩展一块、标题 / `origin:"injected"` / `source` 正确、同一扩展多次追加合并、`blocks.map(text).join("\n") === systemPrompt`；抛错 / 怪值只忽略该手；`prepareModelRequest` 的装配测试确认追加进真实 systemPrompt；`runPipeline` 每次 run 只调用一次 prepare。
- **A10 完成**：命令来源 `extension`、描述 / 别名 / `supportsInlineArgs` / `inputHint` 保留；`rawInput` / `signal` / `sessionId` / `cwd` 正确；别名命中；handler 抛错 / 怪值转 `{kind:"error"}` 且 `errors` 累加；扩展自己返回的 error 不计数。开发 + 生产冒烟实际执行 `/hello 小明` 成功；未调模型（命令接口不经过 `resolveSessionModel` 之外的模型调用）。
- **A11 完成**：内置 > 扩展 > 技能冲突（含别名）、跳过后诊断、后注册扩展撞名整体回滚、技能撞扩展不进面板——命令测试覆盖；`groupCommands` 三组顺序、`COMMAND_TITLE.extension = "扩展命令"`、`kind` 映射（只有 skill 是 skill）、`supportsInlineArgs:true` 的命令面板数据保留——UI 纯函数测试覆盖。用户已看并批准静态 demo（含后来更正：`/hello` 示例设了 `supportsInlineArgs:true`，选中只补名字）。
- **A12 完成**：runtime 单测覆盖同一会话单飞（并发共享同一宿主、工厂只跑一次）、两会话隔离、`disposeExtensionHost` / `disposeAllExtensionHosts` 计数、释放后工厂重跑 / 计数归零；清空 / 删会话 / 删工作空间三条路由在成功后调用释放。重启后状态丢失是内存宿主的设计，无持久化。
- **A13 完成**：loader 单测（编译错 / 默认导出不是函数 / 不可读目录诊断）、host 单测（工厂抛错整份回滚、非法定义 / 未知事件 / 重名、各 hook 的 fail-closed / fail-open）、runtime 创建意外兜底空宿主；既有测试与无扩展目录行为一致（全量通过）。
- **A14 完成**：`defaultReloadTargets()` 含「扩展」，reset 调 `disposeAllExtensionHosts()` 并返回数量；reload 单测覆盖；loader 单测确认每次 load 重新求值（改文件可见、改内容读新值），runtime 释放后工厂重跑；活跃 run 的拒绝逻辑复用既有 `runReload`。`RELOAD_NOTES` 已改为「技能 / 内置斜杠命令 / 工作区记忆」。
- **A15 完成（自动 + 接口冒烟）**：`node node_modules/typescript/bin/tsc --noEmit` 通过；`pnpm lint` 通过；`node node_modules/vitest/vitest.mjs run` **128 个测试文件 passed、1 skipped；1717 个测试 passed、2 skipped**；`node scripts/check-plan.mjs` 通过。`git diff --name-only main...HEAD` 不含 `lib/agent/index.ts`（只改 `lib/agent/tool-call/index.ts` 的 `toolCallId` 透传）。生产构建 + 临时 `STATVE_HOME` 冒烟通过（见 16.1）；浏览器 / 真模型界面验收按“默认不截图”的约定留给你人眼看。
- **A16 完成（指南待你阅读确认）**：`examples/extensions/` 7 个示例 + `_template.ts` 与 10.1 表一致；`lib/extensions/index.test.ts` 把整个目录复制到临时用户级目录，走真实 loader + host，7 个 active、0 条诊断，逐个触发 hello 文本 / protect-env 拦 / rewrite 改 limit / redact 打码 / hello-command 执行 / audit-log 写 JSONL / house-rules 追加；`doc/extensions.md` 覆盖 5 分钟上手、文件约定、每个 API / 事件 / 返回值、失败行为、`/reload`、`/api/extensions`、隔离限制、已知不支持项。
- **A17 完成**：host 测试的「坏扩展 + 正常扩展」矩阵覆盖工厂抛错、tool_call 抛错只拦该次并 fail closed、tool_result 抛错后正常扩展仍生效、只读事件 sync throw / async reject 不影响顺序与其它回调、before_agent_start 抛错后正常追加仍在、命令抛错成 error 反馈且正常扩展可执行；`errors` 只在出错的扩展上累加，`lastError` 更新；runtime 会话隔离测试确保会话 A 出错的宿主状态不流到 B。

### 16.3 明确不做（v1 范围锁定，已获用户批准）

状态持久化（`appendEntry` / 跨重启读回）、更多事件（`message_update` / `reasoning_update` 等高频事件）、`ctx.ui` 弹窗、`sendMessage` / `sendUserMessage`、扩展设置、`registerProvider` / `setModel`、注册 MCP server、自定义压缩、每轮改上下文 / 消息、自定义渲染 / 主题 / 工具卡、`api.events` 事件总线、worker / 子进程隔离（C132）、pi 插件转化脚本（C118）。理由：都是第 1 节「v1 不做」与第 15 节已入池的后续项，本批范围为加载 + 工具 / 拦截 / 改结果 / 命令 / 只读事件 / 提示词追加 / 重载 / 失败隔离 / 作者交付。

v1 明知保留的限制：扩展与主程序同进程（游离异常 / 同步死循环无法隔离）、所有 handler 无超时、命令不给 `store` / `model` 且不能发消息、扩展状态不跨重启、观察页来源徽章仍把扩展工具显示成「内置」、扩展工具在重启 / `/reload` 后需要会话重新请求才加载（下一次使用）。

## 17. 追加：扩展命令的结果改走系统播报（2026-12-23 · 方案 A）

**为什么改**：人工验证 `/hello 小明` 时，用户看到的是底部一句「你好，小明！」——既不是用户消息也不是 AI 消息，刷新就没了，也没有来源。它是 C117 沿用 C85 的「命令反馈」临时横幅（`commandFeedback`）；对 `/clear` 之类操作回执合适，对扩展命令的任意文本结果不合适。

**对照 pi / pi-web（实测 + 读码）**：

- `ctx.ui.notify` → pi-web 的 `NoticeShelf`：5 秒 toast，不落盘、不发模型。
- `pi.sendMessage({ display: true })` → `custom_message`：持久卡片，**会进模型上下文**。
- `pi.appendEntry` + `registerEntryRenderer` → 持久 `custom` 条目、不发模型，但 pi-web 的 `entryToUiMessage` 不处理 `custom`（只有终端 TUI 能看到），所以在 pi-web 里 `/hello-entry` 是空白。
- 结论：pi 把输出通道交给扩展选；我们要的「持久、进对话、模型看不到」接近第三条，但渲染得 Web 自己补——statve 已有的 `notice` 正好是这个位置。

**拍板（2026-12-23）**：用户选方案 A。原型：`workspace/prototype-command-result.html`（忽略文件，用完不留）。沿用 `/mcp` 的视觉（不画边框、不做卡片）；头行 `/hello · 扩展 hello-command · 时间`，正文原样。扩展命令的非空 `success.text` 默认转成 `{ kind: "notice", noticeKind: "command-result" }`；`error.text` 仍是底部错误反馈；内置命令的底部反馈不变。

**实现**：

- `NoticeMessage` 的 `kind` 加 `"command-result"`，带可选 `command` / `extensionId`；老数据（`mcp-status`、没有这两个字段）照常读。
- `CommandResult` 的 notice 分支带同样的可选字段；`createNoticeMessage` 多一个可选的元数据参数。
- `app/api/chat/_pipeline/commands/index.ts` 的扩展命令适配器：非空 `success.text` → notice（命令用主名、来源是扩展 id）；空文本不产生消息；错误分支不变。
- 命令路由把 `command-result` 的元数据写进 notice 后落进会话；模型侧仍按 `role: "notice"` 跳过（没有改模型适配）。
- `NoticeCard`：`command-result` 头行是「/命令 · 扩展 … · 时间」，正文用新的 `.commandBody`（13.5px / 1.55，原样保留换行），**不套用 `/mcp` 的缩进解析**。`/mcp` 的表现不变。
- `buildTranscript` 的 notice 带上 `command` / `extensionId`；旧 notice 没有字段时输出形状不变。
- 测试：commands 测试断言扩展结果变成 notice、别名仍用主名、元数据正确；transcript 测试断言 `command-result` 保留命令 / 扩展；原 /mcp notice 测试不变。
- 文档：`doc/extensions.md` 的 3.4 与限制段同步更新；示例 `hello-command.ts` 的注释同步。

**不改**：扩展 API 的返回值形状（仍 `success` / `error`）、内置命令的结果通道、notice 不进模型的既有规则、`lib/agent/index.ts`。

**未做 / 已知边界**：暂不提供 pi 那种「瞬时 / 持久 / 发给模型」三种显式 API，也不允许扩展自选 notice 种类；只把扩展的文本返回接到一条「命令结果」播报。头行的 `command` / `extensionId` 缺失时只有保底显示，正常写入路径总会带齐。

**门禁与冒烟（2026-12-23）**：`tsc --noEmit`、`pnpm lint`、`node scripts/check-plan.mjs` 通过；全量测试 **128 个文件通过 / 1 skipped；1718 项通过 / 2 skipped**。开发服务器冒烟：临时会话 POST `/api/chat/command` 执行 `/hello 小明` → 返回 `{ kind: "notice", noticeKind: "command-result", text: "你好，小明！", command: "hello", extensionId: "hello-command" }`；GET `/api/chat` 回读为一条 `role: "notice"`、带同样 `command` / `extensionId` 的消息；临时会话已删。
