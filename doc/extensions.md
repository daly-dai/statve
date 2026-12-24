# statve 扩展编写指南（v1）

> 适用于 C117 的扩展 v1。扩展是一个放在**用户级目录**里的脚本文件：statve 为每条会话调用它一次，它把工具、斜杠命令或钩子登记进来。扩展与主程序同进程、同权限，**加载即信任**。

## 1. 五分钟上手

1. 把示例复制到数据根下的 `extensions` 目录（默认 `~/.statve/extensions/`，Windows 上是 `C:\Users\<你>\.statve\extensions\`）：
   - `examples/extensions/hello.ts` → 给模型加一把 `hello` 工具；
   - `examples/extensions/hello-command.ts` → 加一条 `/hello` 斜杠命令。
2. 在已经打开的会话里敲 `/reload`，或新开一条会话（扩展宿主按会话创建）。服务重启后也会重新加载。
3. 对模型说「用 hello 向小明问好」；或在输入框敲 `/hello 小明`。

最小扩展长这样：

```ts
// ~/.statve/extensions/hello.ts
import type { ExtensionApi } from "@/lib/extensions";

export default function helloExtension(statve: ExtensionApi) {
  statve.registerTool({
    name: "hello",
    description: "向用户问好",
    parameters: {
      type: "object",
      properties: { who: { type: "string" } },
      required: ["who"],
    },
    execute: (args) => `你好，${String(args.who)}！`,
  });
}
```

`import type`（只导入类型、运行时擦除）是给仓库里的 TypeScript 检查看的；复制出去后由扩展加载器直接执行，不需要先编译。下面各节的类型都可以从 `@/lib/extensions` 导入。

## 2. 目录、文件与加载

- 只读 `config.paths.extensions`（默认 `<数据根>/extensions`，数据根默认 `~/.statve`、可被 `STATVE_HOME` 覆盖；`EXTENSIONS_DIR` 可单独覆盖扩展目录）。**不读项目级目录**。
- 只扫**第一层**，支持 `.ts`、`.mts`、`.js`、`.mjs`、`.cjs`。不递归子目录。
- 文件名去掉扩展名就是扩展 id，例如 `protect-env.ts` → `protect-env`。
- `_` 开头的文件不当扩展（放辅助文件、模板，例如 `_template.ts`）。同目录的辅助文件仍可被扩展相对 `import`。
- 按**文件名升序**加载；工具调用顺序、提示词追加顺序、重名时谁先谁后都由它决定。
- 加载器用 `jiti`（把 TypeScript 直接转译执行的加载器）执行文件，**不经过项目的类型检查**。类型是写作助手，不是运行时保证。
- **启停状态**记在数据根的 `extensions.json`：`{ "disabled": ["protect-env.ts"] }`，存的是**文件名**。文件不存在 = 全启用；改名后的新文件默认启用；坏 JSON / 形状不对按错误处理，不当作空名单。配置页「扩展」tab 的开关写它（不动源文件）；切到该 tab 时会清掉已不存在文件的失效名字，普通加载只读不写。
- 配置页「扩展」的详情里点「检查」才会单独加载选中的那一个扩展并执行它的工厂（不调用 handler、不进入会话）。检查只回答这个文件自身；跨扩展重名等全局问题仍看会话诊断。停用的扩展也能手动检查。
- **每条会话各加载一份**，不共享模块缓存：扩展模块顶层变量是会话私有的。改文件后，已存在的会话不热更新；敲 `/reload`（释放全部会话宿主）或新开会话才会读新文件。
- 默认导出必须是一个同步或 `async` 的函数。它会在初始化阶段收到 `statve`（实现类型是 `ExtensionApi`）：
  - `registerTool` / `registerCommand` / `on` **只能在初始化函数返回前调用**；返回后再调用会抛错。
  - 一个扩展的登记先放草稿，只有初始化函数正常返回才提交；中途抛错、登记非法或与别的扩展重名，都会把这个扩展已登记的全部能力一起回滚。别的扩展照常。
  - 未知事件名、形状不合法的工具 / 命令、同一扩展内的重名都让该扩展初始化失败，不静默忽略。

**无超时**：初始化函数、任一 handler 永不返回，会一直卡住用到它的那次会话请求（别的会话不受影响）。不要在钩子里做长久等待。

## 3. 作者 API

`statve` 有四个入口：`registerTool`、`registerCommand`、`on`，以及只读的 `statve.name`（当前扩展 id）。

### 3.1 `registerTool`：给模型加工具

```ts
statve.registerTool({
  name: "hello",
  description: "向用户问好",
  parameters: {
    type: "object",
    properties: { who: { type: "string" } },
    required: ["who"],
  },
  annotations: { readOnlyHint: true, destructiveHint: false },
  guidelines: ["只有用户明确要求问好时才调用 hello。"],
  execute(args, ctx) {
    return `你好，${String(args.who)}！`;
  },
});
```

- `parameters` 是 JSON Schema（一份描述参数形状的 JSON 文档，模型据此填参数）。它只随工具定义给模型看，**运行时不做 schema 校验**；扩展自己检查 `args`。
- `execute(args, ctx)` 的 `ctx`：`{ sessionId, cwd, signal? }`。`cwd` 是这条会话首次创建扩展宿主时的工作空间根；`signal` 是这次工具调用的取消信号（如果调用方有）。
- 返回**字符串** → 宿主自动包成 `{ content: [{ type: "text", text: 字符串 }] }`；返回一个 `ToolResult`（至少包含合法 `content`）→ 原样使用。返回其它值或抛错 → 作为普通工具执行失败（`isError` 结果），run 不崩。
- `annotations`（工具自我声明）交给现有审批：**只有 `destructiveHint: true` 才会弹人工确认**，不写或写别的提示不自动弹框（与 MCP 工具同一规则）。不能靠 `readOnlyHint: true` 绕过内置硬策略或扩展的拦截。
- `guidelines` 是这把工具专属的规矩，会随工具一起进系统提示词；工具被跳过时它的规矩也不会出现。
- 扩展工具和内置 / MCP 工具进入**同一个工具注册表**：模型可见工具清单、`/api/request`、codemode 的工具目录看到的是同一份。
- 若工具名与内置 / MCP / 先前已登记的扩展工具重名：跳过这把扩展工具并记诊断，扩展的其它工具、命令、钩子照常。**两个扩展之间 / 同一扩展内同名**：初始化阶段判冲突，后注册的那个扩展整个失败并回滚。
- 扩展工具在请求观察页的来源徽章显示「扩展 · <扩展 id>」（C138）；`GET /api/extensions` 也如实列出归属。

### 3.2 `on("tool_call")`：调用前拦下或改参数

```ts
statve.on("tool_call", (event) => {
  if (event.toolName === "read_file" && String(event.args.path).endsWith(".env")) {
    return { action: "block", reason: "不允许读 .env" };
  }
  if (event.toolName === "read_file" && Number(event.args.limit) > 400) {
    return {
      action: "rewrite",
      args: { ...event.args, limit: 400 },
      reason: "单次最多读 400 行",
    };
  }
});
```

`event` 形状：`{ toolCallId, toolName, args, sessionId, cwd, signal? }`。`args` 是只读快照——直接写 `event.args.x = ...` **不生效**，要改变执行参数必须返回 `rewrite`。

返回值：

| 返回 | 含义 |
|---|---|
| `undefined` / 无返回 | 不管这次调用，交给下一个 handler |
| `{ action: "block", reason: "..." }` | 立即拦下；后面的 handler、现有审批、执行都不发生 |
| `{ action: "rewrite", args: {...}, reason?: "..." }` | 把当前参数换成新对象，继续问下一个 handler |

- 多个 handler 按「扩展加载顺序 × 各自登记顺序」链式执行；后一个的 `event.args` 已是前一个 `rewrite` 后的值。
- 全部没 block 后，若参数被改过，**用改写后的参数**走现有审批（内置硬策略、越界判断、`destructiveHint` 人工弹框都按改后的真实参数判）。扩展只能加限制或提前改输入，不能推翻人 / 规则的拒绝，也不能自己放行绕过审批。
- **所有审批模式都先跑这一层，包括「完全权限」**。切到完全权限不会让守卫静默失效。
- codemode（脚本工具）里的嵌套工具调用走同一个钩子；取消信号已经中止时不进审批。
- 理由会带上点名的前缀，例如 `扩展「protect-env」：不允许读 .env`。只返回 rewrite 没给 `reason` 时自动补「扩展「xxx」改写了工具参数」。
- **失败策略：fail closed（出错就不放行）**。handler 抛错 / reject / 返回不合形状的值 → 本次调用被拦下作为错误结果，后面的 handler 和审批都不跑；错误次数 / 最后错误记入诊断。不会让 run 抛挂。代价是：若某个扩展对每次调用都报错，该会话的工具调用会一直被它挡住，修好 / 删文件后 `/reload`。
- 被拦下 / 不在可调用清单 / 未进入这一层的调用看不到；它不会拿到成功执行的结果（那种看 `tool_execution_end` 只读事件）。

### 3.3 `on("tool_result")`：改工具正常返回的结果

```ts
statve.on("tool_result", (event) => {
  if (event.toolName !== "read_file") return;
  return {
    content: event.result.content.map((block) => ({
      ...block,
      text: block.text.replace(/sk-[A-Za-z0-9_-]+/g, "sk-***"),
    })),
  };
});
```

- 在工具执行器**正常返回之后**、结果交回引擎之前运行，可返回 Promise，会 await。顶层调用与 codemode 嵌套调用都经过它；来自它的结果会成为后续消息、`tool_execution_end`、轨迹和模型看到的最终结果。
- `event`：`{ toolCallId, toolName, args, result, sessionId, cwd, signal? }`。`args` 是实际执行用的参数（`tool_call` 改写后），`result` 是当前结果（前一个 handler 改过则已是最新）。
- 返回 `void` 不改；返回 `{ content?, details? }` 只覆盖给出的字段。`content` 必须是文本块数组（每项 `{ type: "text", text: "..." }`）。不能改 `isError`，没有 `terminate`；`bash` 等边跑边出的 `onChunk`（逐块输出）不经过这里，只能改最终结果。
- 链式：后一个看到前一个的结果。
- **失败策略：fail open（出错保留上一步继续）**。handler 抛错 / reject / 返回怪形状 → 记诊断，保留这手之前的结果，继续下一个扩展。工具不会因此变失败。
- 被 `tool_call` 拦下 / 不在可调用清单 / 执行抛错：没有「正常返回」，**不会触发** `tool_result`。

### 3.4 `registerCommand`：注册 `/命令`

```ts
statve.registerCommand({
  name: "hello",
  description: "向某人问好（不经过模型）",
  aliases: ["greet"],
  supportsInlineArgs: true,
  inputHint: "名字",
  handler({ rawInput }) {
    return { kind: "success", text: `你好，${rawInput.trim() || "世界"}！` };
  },
});
```

- `name` / `aliases` 匹配 `/^[a-z][a-z0-9_-]*$/`（小写字母开头，可带数字、下划线、连字符）；`description` 非空；`handler` 是函数。
- `aliases`（别名）只认不显：在面板里只显示主名，但敲 `/别名` 可以执行。`supportsInlineArgs` 决定面板选中后是「只补 `/名字 ` 等你继续打」还是直接执行；**不写默认 `false`（选中即执行）**。`inputHint` 是参数占位说明。
- `handler` 收到 `{ rawInput, signal, sessionId, cwd }`，**没有 `store` / `model`**，不能自己往对话发消息，也不能自己写 notice。仍可用 Node 的 `fs` / `fetch`。返回 `{ kind: "success", text?: "..." }` 或 `{ kind: "error", text: "..." }`，可以 async。
- **`success.text` 怎么写：** 非空文本由平台落成一条「命令结果」系统播报（和 `/mcp` 同一条 `notice` 路径）：写进会话记录、刷新还在，但**永远不发给模型**。它在对话里显示为头行 `/命令 · 扩展 扩展id · 时间` + 原样正文。空文本不产生消息。`error.text` 仍是底部的临时错误反馈。
- 命令不走模型，只走现有命令接口和注册表；沿用现有前置：会话必须能解析出模型。有活跃 run 时既有规则只额外拦 `/clear`、`/compact`。
- **失败策略**：handler 抛错 / reject / 返回怪值 → 转成 `{ kind: "error", text }` 并记诊断，HTTP 不会 500。扩展主动返回的 `error` 是正常业务结果，不算运行错误。
- 冲突优先级：**内置 > 扩展 > 技能**，名字与别名都参与比较。扩展命令撞内置（含别名）→ 跳过那一条扩展命令并记诊断，其它照常；技能撞内置或扩展 → 技能不进面板并留下技能诊断，仍可用 `skill` 工具加载。两个扩展 / 同一扩展内撞名 → 后注册的扩展整个初始化失败并回滚。
- 面板分组顺序：内置命令 → 扩展命令 → 技能；扩展命令组标题「扩展命令」。是否补空格继续打仍由 `supportsInlineArgs` 决定，与内置命令的规则一致。

### 3.5 只读生命周期事件

可订阅的事件名（与现有 Agent 事件同名同形，再附 `sessionId` / `cwd`）：

`agent_start`、`agent_end`、`turn_start`、`turn_end`、`message_start`、`message_end`、`tool_execution_start`、`tool_execution_end`、`tool_permission`、`compaction`。

```ts
statve.on("tool_execution_end", (event) => {
  // event.toolCallId / toolName / result / isError / parentToolCallId? ...
  appendFileSync("/tmp/audit.log", JSON.stringify({
    tool: event.toolName,
    error: event.isError,
    id: event.toolCallId,
    session: event.sessionId,
  }) + "\n");
});
```

- 在一次 run 的现有事件记录 / SSE 之后派发；payload 是浅拷贝，**不要改事件里的消息对象**。`message_end` 也包括 pipeline 开头手发的用户消息事件，可按 `event.message.role` 过滤。
- 多个 handler 按加载顺序 × 登记顺序**同步调用**；**不 await** 返回的 Promise，异步完成不保序。慢的同步计算会拖慢整个事件流，别在这里做；返回值被忽略。
- 错误只记录，不影响 run、不改事件和顺序；异步 reject 也会在之后的微任务里记诊断。
- **不提供** `message_update` / `reasoning_update`（逐字流式、高频）以及另外三个开关式钩子名；用这些名字调用 `on` 会让扩展初始化失败。

### 3.6 `on("before_agent_start")`：请求前追加系统提示词

```ts
statve.on("before_agent_start", () => ({
  systemPromptAppend: "\n## 本机工作约定\n修改前先读相关文件。",
}));
```

- 一次 run 装配完系统提示词后运行一次；同一 run 后续工具轮次沿用这次结果，不每轮重跑。
- `event`：`{ systemPrompt, messages, userText, sessionId, cwd }`。`systemPrompt` 已含前一个 handler 的追加；`messages` 是这次会送给模型的上下文（只读快照，不能改）；`userText` 是触发这次 run 的用户输入。
- **只能追加**：返回 `{ systemPromptAppend: "..." }` 或 `void`。它成为一块新的系统提示词（`id: "extension:<id>"`、标题「扩展：<id>」、来源是扩展文件路径、`origin: "injected"`）；同一扩展多次追加合并成它自己的一块。不能替换 / 删除已有提示词，不能插消息，不能改工具清单。
- 因为挂在唯一装配点，真实对话、`GET /api/request`、`GET /api/tools` 都会调用它；**别在 handler 里做有副作用的动作**。
- 失败策略：抛错 / reject / 返回怪形状 → 记诊断、忽略这一手追加、继续下一个 handler，请求照常。

## 4. 会话、清理与 `/reload`

- 宿主按 `sessionId` 存在进程内存里，同一会话只初始化一次（并发首个请求共用同一个 Promise：**单飞**，工厂只跑一次）。工厂里的变量在会话内跨多条消息、多次 run 保留；两个会话各一份，互不相干。
- 服务重启后全部丢失；v1 不把扩展状态写进会话记录。
- 清理：`DELETE /api/chat` 清空消息后释放；`DELETE /api/sessions` 真删（`ifEmpty=1` 真删成功也算）后释放；`DELETE /api/workspaces` 删工作空间时对本次删掉的会话逐个释放。释放 = 丢掉引用，v1 不提供清理回调，**别留常驻定时器 / 打开的连接**。
- 工具、命令、各种 hook 共享同一个宿主实例，扩展自己的变量对它们是一份。
- `/reload` 会释放全部会话的扩展宿主（所有会话的扩展状态归零）；之后下一次用到（命令面板、工具、对话等）才按磁盘现状重新加载。活跃 run 时 `/reload` 默认拒绝；`/reload force` 时正在跑的 run 手里的旧宿主会继续跑完，不会在途中被换掉。**没有文件监听**。

## 5. 失败时会发生什么

| 发生在哪 | 后果 | 在哪里看 |
|---|---|---|
| 文件读不了 / 编译错 / 默认导出不是函数 | 跳过这个文件，其它扩展照常；不 500 | console 警告 + `/api/extensions` |
| 工厂抛错 / 不支持的事件 / 非法工具或命令 / 扩展内重名 / 与其它扩展重名 | 这个扩展整份回滚，`status: "failed"` + `error` | 同上 |
| `tool_call` handler 抛错 / 怪返回值 | **该次调用被拦下**（不审批、不执行；后续 handler 不跑；run 继续） | 工具错误结果 + `tool_permission` 的 reason + 诊断 |
| `tool_result` handler 抛错 / 怪返回值 | 保留上一手结果，继续下一个 | 结果照常 + 诊断 |
| 只读事件 handler 抛错 / reject | 只记录，不影响 run / 顺序 | 诊断 |
| `before_agent_start` 抛错 / 怪返回值 | 忽略这一手追加，继续其它；请求照常 | 诊断 |
| 扩展工具 `execute` 抛错 / 返回不支持的值 | 普通 `isError` 工具结果，run 继续 | 工具错误结果 + 诊断 |
| 扩展命令 handler 抛错 / 怪返回值 | `{ kind: "error", text }`，不 500 | 命令错误反馈 + 诊断 |
| 扩展工具撞内置 / MCP；扩展命令撞内置 | 跳过这一把工具 / 这一条命令，其它不动 | 诊断 |
| 宿主创建出现意外异常 | 空宿主 + 诊断，请求继续；不因扩展 500 | console + 诊断 |
| handler 永不 resolve | 无超时，一直挂着 | 已知边界 |

每个扩展的运行错误会累计，`errors` 加一、`lastError` 更新为最后一条；同样的诊断消息只保留一条，不会每次刷屏。

配置页详情里的「检查」是**手动单文件试跑**：只加载这一个扩展并执行工厂、不调用 handler、不进会话，结果不代表会话运行期状态。检查也不会发现与另一个扩展的工具 / 命令重名；这类冲突看真实会话的诊断。

### 诊断接口

`GET /api/extensions?sessionId=<会话 id>`（JSON，无界面）会取 / 建该会话宿主并返回：

```json
{
  "sessionId": "…",
  "root": "C:\\Users\\you\\.statve\\extensions",
  "extensions": [
    {
      "id": "protect-env",
      "file": "C:\\Users\\you\\.statve\\extensions\\protect-env.ts",
      "status": "active",
      "error": null,
      "tools": [],
      "commands": [],
      "toolCallHandlers": 1,
      "errors": 0,
      "lastError": null
    }
  ],
  "diagnostics": [{ "extension": "broken", "message": "加载失败：…" }]
}
```

`status` 是 `active` 或 `failed`；`tools` / `commands` 是已登记的公开名字；`toolCallHandlers` 是登记的 `tool_call` handler 数。加载失败项也在 `extensions` 里，`status: "failed"` 且 `error` 说明原因。

## 6. v1 不支持与已知限制

- **没有沙箱或签名**；加载即信任，同进程、同系统权限。用户级目录里只放你信任的代码。启用 / 停用在配置页「扩展」tab（只改 `extensions.json`，不动源文件）。
- **隔离不了的**：扩展自己游离在调用栈之外的异常（`setTimeout(() => { throw … })`、没 await / catch 的 Promise rejection），以及同步死循环（如 `while (true)`）。它们能影响整个 Node 进程，v1 同进程机制兜不住；扩展里的异步代码请自己 catch，别做无界循环。真正的隔离留给后续 worker / 子进程方案。
- **没有超时**：永久的 Promise / 长网络等待会卡住该会话请求。
- 只读事件的 handler 若做长时间同步计算，会拖慢整条流。诊断不改变扩展的 `active` 状态，也不自动停用坏扩展。
- `tool_result` 不能改 `isError`，没有 `terminate`；观察 `tool_execution_end` 才能看到失败后的最终结果。`bash` 的流式块不走 `tool_result`。
- 不能改消息、上下文或已有系统提示词；不能替换工具清单；不能注册 provider / MCP server；不能弹 UI、自己向对话发消息或写 notice、注册自定义压缩 / 渲染；没有扩展间事件总线，也没有把自定义扩展状态落进会话记录。命令返回的 `success.text` 由平台写成命令结果播报（见 3.4），扩展自己仍不能挑选 notice 种类。这些都留到后续批次。

## 7. 示例一览

| 文件（`examples/extensions/`） | 演示 |
|---|---|
| `hello.ts` | `registerTool`：JSON Schema、文本结果、`guidelines` |
| `protect-env.ts` | `tool_call` → block：拦 `.env` 的读 / 写（只检查文件工具 `path`） |
| `rewrite-tool-args.ts` | `tool_call` → rewrite：把 `read_file` 的 `limit` 压到 400 |
| `redact-secrets.ts` | `tool_result`：把结果里的 `sk-…` 打码，保留 `details` |
| `hello-command.ts` | `registerCommand`：`/hello 小明`、别名、`supportsInlineArgs`、`inputHint`；文本结果落成命令结果播报 |
| `audit-log.ts` | 只读事件：`tool_execution_end` / `turn_end` 写 JSON 行；路径可用 `STATVE_EXTENSION_AUDIT_LOG` 覆盖 |
| `house-rules.ts` | `before_agent_start`：追加一段本机工作约定 |
| `_template.ts` | 最小骨架；`_` 开头所以不会被加载 |

把示例复制到 `examples/extensions` 对应的用户级目录即可用。以后每增加一种扩展能力，同步交付「示例 + 本指南一节 + 验收测试」。
