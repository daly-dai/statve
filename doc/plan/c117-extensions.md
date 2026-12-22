# C117 自建扩展机制（原：pi 扩展兼容的改造成本调研）

> **2026-12-22 用户拍板**：「算了 没必要强行兼容pi的拓展了 改成搭建我们自己的拓展吧」 ⇒ 本项改为**搭建 statve 自己的扩展机制，不兼容 pi 的 Extension API**；ID 仍是 C117，原方向作废。**当前需求与下一步见第十四节。**
>
> ⚠️ **仍未定案**：④ 详细设计 / ⑤ 验收都还 ⛔。**下面的第一～十三节是 2026-12-21 的调研与反复澄清**（pi 扩展长什么样、兼容成本、公司内网基于 pi-web 二开等）——从此只作参考与历史，**不代表当前目标**。

## 一、需求（2026-12-21 的池子行原文 · 已被 2026-12-22 决定取代）

| C117 | **支持 pi 扩展**（extension：pi 的插件机制，一段 TypeScript 模块）：让 statve 能加载 / 运行按 pi 的扩展接口写的扩展 —— ⚠️ **v1 支持哪些能力还没定**（比如给模型加工具、在工具调用前拦一下、注册 `/命令`、存扩展自己的状态、弹窗） | 用户 2026-12-21 定为**最高优先级**；2026-12-10 说过「这两天要开始做扩展支持」（`doc/plan/c95-mcp-hardening.md` 5）；一手：pi 1.10 的 `docs/extensions.md`（3410 行）+ `src/core/extensions/types.ts`（89KB）；⚠️ **大概率动红线文件** `lib/agent/index.ts`（扩展要挂到循环的事件上 ⇒ 改前须先精读 pi → 对比 → 展示 → 用户拍板） | —（未定案：先精读 pi 扩展机制，再写详细设计 + 验收） |
|---|---|---|---|

## 二、依据

- 用户 2026-12-21 提问：「看一下 如果我们支持pi的拓展 改造成本如何」（本项同日被定为最高优先级）。
- pi 一手：本地检出 `E:\agents-read\pi`，`packages/coding-agent` version **1.10.0**。行号绑定本地这一份，版本变化后先核对。
- statve 一手：本文「现状」一列都来自本仓库代码，路径已写进表。
- ⚠️ 下面的数字是**粗估**：没做过原型（prototype：先写一小段真代码试一下能不能通）、没跑过 pi 扩展加载进 statve。误差可能很大，尤其「行数 / 提交数」只能当量级参考。

## 三、pi 扩展是什么（一手事实）

- **形态**：一段 TypeScript 模块（或 `package.json` 指到一组模块），默认导出一个工厂函数 `export default function (pi: ExtensionAPI) { … }`。pi 用 jiti（一个「直接加载 TypeScript，不用先编译」的加载器）运行它。事实：`packages/coding-agent/docs/extensions.md:186-213`（下称 `extensions.md`）。典型扩展在 `examples/extensions/`：70 个 `.ts/.js` 示例。
- **它有多能**：`extensions.md:11-19` 列的关键能力——注册模型能调的工具、拦 / 改工具调用、注入上下文、自定义压缩、用户交互、自定义界面、斜杠命令、往会话里持久化状态、自定义渲染、注册模型 provider 和 MCP server。
- **它拿到多少东西（`ExtensionAPI`）**：文档里 **30 多个方法**——`on`（订阅事件）· `registerTool` · `registerCommand` · `sendMessage` / `sendUserMessage` · `appendEntry`（往会话里追加自己的记录）· `setSessionName` · `exec` · `getActiveTools` / `setActiveTools` · `registerProvider` · `registerMcpServer` · `getSettings`……（`extensions.md:1567-2170`，类型见 `src/core/extensions/types.ts:1675` 起）。
- **事件面**：文档列了 **41 个事件名**（`extensions.md:427-1162`）——从会话开始 / 压缩 / 切分支，到一轮的开始 / 结束、每条消息的开始 / 增量 / 结束、工具调用前（可拦）/ 工具结果后（可改）、输入拦截、provider 请求前后……有些是「只看」（通知），有些能「改写」，有些能「拦下不让继续」（`extensions.md:412-427` 的 Handler Composition（处理器的组合方式）表）。
- **上下文（每个处理器收到的第二个参数 `ctx`）**：`ctx.cwd` · `ctx.ui`（终端里的一整套问答 / 状态栏 / 小组件 / 自定义界面）· `ctx.sessionManager`（读会话：`getEntries` / `getBranch` / `getTree`…）· `ctx.model` / `ctx.modelRegistry`（模型与厂商）· `ctx.signal` · `ctx.abort` · `ctx.compact` · `ctx.getContextUsage` …（`extensions.md:1163-1566`）。命令处理器还多一套：`newSession` / `fork` / `navigateTree` / `switchSession` / `reload`（`extensions.md:1320-1566`）。
- **安全边界**：文档自己写了两次——扩展跑在 pi 同一个进程里、**和你同一个系统权限**，能看提示词、工具调用、文件、凭据、会话历史；只加载信任的来源（`extensions.md:7`、`:125`）。换句话说，**装一个扩展 = 让一段任意代码能读写你机器上的东西**；pi 的目录级防护只有「项目本地的 `.pi/extensions` 要先信任这个项目才加载」（`:127`）。
- **pi 自己为它写了多少**：`src/core/extensions/` 里 loader.ts 936 行 / runner.ts 1,578 行 / types.ts 2,373 行 / index.ts 233 行 —— **仅核心四个文件约 5,120 行 TypeScript**（不含 TUI、模式层、provider 实现）。`src/` 下（排除 extensions 目录本身）有 **53 个文件**引用了扩展相关符号；单是 `core/agent-session.ts`（4,673 行）就有 75 行、82 处 `extensionRunner` 引用。这就是「原样兼容」的参考量级。
- **示例都靠什么**：70 个示例里 **54 个用了 `ctx.ui`**（占 77%，终端界面）、44 个 `pi.on`、31 个 `registerCommand`、15 个 `registerTool`、7 个 `appendEntry`、4 个 `sendMessage`（按源码子串粗数，同一文件可命中多个）。

## 四、statve 现状 → 要补什么（逐项）

| pi 扩展要的东西 | statve 现在有什么 | 要补什么 | 成本档 |
|---|---|---|---|
| 加载 TS 模块（jiti + 依赖解析 + 虚拟模块别名） | **没有插件加载器**；只有技能（`.md` 文件）。依赖里没有 jiti / typebox | 新的扩展发现 / 加载模块；`jiti`；`typebox`（pi 扩展写参数常用它）；还要给它一个 `@earendil-works/pi-coding-agent` 的兼容名义模块（很多扩展 `import type` 只在类型层，运行时被擦掉；用到运行期辅助函数才需要真实现） | 中 |
| 扩展实例的寿命（工厂只调一次，handler 靠闭包记状态） | **每个请求重新组装**工具与上下文（`app/api/chat/_pipeline/`），没有「活着的会话对象」；进程内只有 RunHub、审批模式 Map 等少量状态 | 一个会话级的扩展宿主（host）——存放在哪、什么时候初始化 / 销毁、刷新和 `/reload` 怎么算、并行两条会话互不干扰。也可以每请求重建，但那样很多有状态的扩展会每次「失忆」 | 中～高（设计坑比代码多） |
| `pi.registerTool` | 已有 `ToolRegistry`（`lib/tools/index.ts`），**支持运行期注册、下一轮生效**（C86 的 live view）；工具声明 `annotations` / `guidelines` | 把 pi 的工具形状（`parameters` 用 TypeBox、`execute(toolCallId, params, signal, onUpdate, ctx)`、`promptSnippet` / `promptGuidelines`）适配成我们的 `RegisteredTool`；重名、动态增删、和 `direct/deferred/codemode` 三档暴露怎么对；装配点 `prepareModelRequest`（`app/api/chat/_pipeline/request-view/index.ts`）与观察页 `GET /api/request` 要一致 | 中 |
| `pi.on("tool_call")`（可拦 / 可改参数） | 引擎已有 `beforeToolCall` 钩子（`lib/agent/index.ts:32`），能 allow / block / rewrite；审批流水线在 `app/api/chat/_pipeline/approval/` | 在 `beforeToolCall` 外包一层扩展分发；但要决定**它和我们自己的审批谁先谁后**（扩展 block 后还弹不弹窗？用户允许了但扩展拦了听谁的？扩展改了参数后按哪份判危险？）；嵌套的 codemode 调用要不要也触发（`lib/agent/tool-call/index.ts` 的 nested 路径也走同一个 `beforeToolCall`） | 中 |
| `pi.on("tool_result")`（可改结果） | 没有后置钩子；工具执行在 `lib/agent/tool-call/index.ts`，结果直接进消息 | 在工具外面包一层做结果改写（可以在 Registry 侧做，不改引擎）；要决定嵌套调用算不算、错误结果能不能改 | 中 |
| `context` / `message_end` / `turn_end` 等**改写** | 上下文 / 系统提示词在每请求开头**一次装配**（C87：`prepareModelRequest`）；引擎循环里除了 `beforeToolCall` 没有可插手的点 | 要让扩展**每一轮**都能改上下文 / 改消息，就得在 `lib/agent/index.ts` 里加钩子——**红线文件**；精读 pi → 对比 → 展示 → 用户拍板 → 独立 commit | 高（敏感） |
| 只「看」的事件（`agent_start/end`、`turn_start/end`、`message_*`、`tool_execution_*`…） | 引擎会发自己的 `AgentEvent`（`lib/types.ts:176-237`，12 种），pipeline 的 `onEvent` 能收到 | 做名字与载荷的翻译表（pi 的事件字段比我们多，比如 `message_update` 的 `assistantMessageEvent`）——只翻译我们有的；没有的不硬造 | 低～中 |
| `pi.registerCommand`（`/名字`） | 有斜杠命令体系（`lib/commands/`，`CommandSource` 只有 `"builtin" | "skill"`），有独立路由 `POST /api/chat/command` | 命令来源加一种；扩展命令的处理器要拿到 `ctx`（包括命令上下文那套会话语义）；命令面板 / 目录接口（`GET /api/chat/commands`）跟着变 | 中 |
| `pi.appendEntry` / `ctx.sessionManager` | 会话是**线性 JSONL**（没有树 / 分支，C18 砍了）；`SessionEntry` 只有 4 种（`session` / `message` / `compaction` / `todo`，`lib/types.ts:259-292`）；读取层在 `lib/session/read/` | 加「扩展自定义条目」类型 → 存储、分页读取、前端折叠、统计全都要能跳过 / 展示它；`getBranch` / `getTree` / `fork` / `navigateTree` 在今天的线性会话里**没有对应物**，要么不做、要么先做会话树（被砍掉的大项） | 中；树类没有对应 |
| `ctx.ui`（select / confirm / input / editor / notify / 状态栏 / widget / custom 组件） | **没有通用对话框通道**。现有两套专用机制：审批四档（approval）与 `ask_user_question`；它们各走各的 SSE 帧与组件。`ctx.ui.custom()` 是终端 TUI 组件（键盘输入、布局），浏览器里没有等价物 | 想支持「确认 / 选择 / 输入 / 提示」就得设计一条通用「扩展问用户」协议 + 前端组件 + 回答路由 + 取消 / 超时 / 刷新恢复；**按 AGENTS 11.8 先出静态 demo**。TUI 自定义组件不可能原样搬进 Web | 大；且是纯 UI 新功能 |
| `pi.registerProvider` / `setModel` / 思考档位 | 只有 `TeachingModel` 一个接口 + `lib/deepseekModel` 一家适配；多模型是 C25（未做）；没有模型注册表、没有厂商目录 | 要等 C25（多模型）那套；扩展注册 provider 的期望是 pi-ai 的 `Provider` 对象，我们接不上 | 大，且吃前置 |
| `pi.registerMcpServer` | 已有 MCP host / manager 与 `~/.statve/mcp.json`（C1） | 把它接到运行时动态加 / 删 MCP server；可后做 | 中 |
| `pi.exec`（扩展自己起命令） | 已有 bash 工具走审批；扩展是**直接**拿 `child_process` 级别的能力 | 实现不难（几行），但它**绕过审批**——是治理问题（见下） | 实现小；治理必须答 |
| 信任 / 安全 | 没有插件信任模型；C47（bash 继承父进程环境变量）未做、C2（沙箱）未做 | 装扩展 = 可执行任意代码。需要：扩展从哪加载（用户级 / 项目级？和 C80 的「配置页管扩展」、C79 的 `/reload` 怎么对上）、首次加载确认 / 信任存哪、未知工具默认要不要问审批 | 必须答，成本主要在设计与说明 |
| `pi.getSettings` / `registerFlag` / `registerShortcut` / `registerMessageRenderer` / `registerMarkdownTransformer` / `registerEntryRenderer` | 没有 CLI 参数 / 快捷键 / 渲染器注册体系；前端渲染是写死的组件 | 一个都不建议 v1 接；**要明确拒绝**（大声报「不支持」），不能静默当没看见 | 不做（要写清楚） |

### 一个重要的隐藏成本：扩展不是「一个工具」而是「会话里的一个活物」

pi 的扩展在**会话开始时**加载、工厂函数只调一次，闭包里的数组 / 连接 / 缓存活到这轮会话结束；`session_start` 和 `session_shutdown` 对称。statve 现在是**每个 HTTP 请求一条**：`runPipeline` 进来 → `createPipelineTools` → `prepareModelRequest` → `runAgentLoop` → 结束。所以不只「加几个钩子」，还要决定**扩展的状态住在哪**——会话级宿主 / 请求级重建 / 进程级缓存，三种都有代价：

- 每请求重建：实现简单；但 `let items = []` 这类扩展每次消息都从头开始，`session_start` 每次消息都触发一次——语义不对。
- 按会话缓存（`Map<sessionId, ExtensionHost>`）：语义接近 pi；但要处理服务器重启（状态全丢，是否从会话日志恢复）、删除会话时清理、热重载（`/reload`）、两个标签页同时看一条会话、RunHub 的「同一会话一条活跃 run」。
- 全局缓存：会话之间串状态，不能要。

这一块**不一定行数最多，但最容易在设计上返工**；建议在详细设计里单独一节，不要顺手定。

## 五、三档范围 × 成本（粗估）

> 三档不是现成方案，是拿来做取舍的尺子。**先定画到哪一档，才谈得上详细设计**。

| 档 | 范围（举例说明能跑什么） | 大概动多少 | 红线 / 前置 | 评价 |
|---|---|---|---|---|
| **S：能跑「加工具、拦工具」的一小类 pi 扩展** | 加载 `.ts` 扩展；`pi.registerTool`；`pi.on("tool_call")`；`pi.on("tool_result")`；若干只读事件（`agent_start/end`、`turn_start/end`、`tool_execution_*`、「消息开始 / 结束」的旁观）；`ctx` 只给 `cwd`、`hasUI:false`、`sessionManager` 的少量只读方法；**不做** `ctx.ui`、命令、状态条目、provider、MCP、渲染器 | 新模块 `lib/extensions`（加载 / 注册 / 分发 / 适配）+ 工具层与 pipeline 的接线 + 依赖 `jiti`、`typebox`。粗估 **15–25 个文件、约 1,500–3,000 行（含测试）、5–9 个提交**。**还没验证** | 设计得巧只走现成的 `beforeToolCall` / `onEvent` 封装，**可能不用改**引擎红线；但若要在「每轮改上下文」就必须改 | 风险最小、能验证「pi 扩展能不能在我们这儿活」；但**不是**「pi 扩展能直接用」——很多示例（用对话框的）跑不了。**建议拿它当第一版候选** |
| **M：在 S 上加「命令 + 状态 + 发消息 + 会话读取」** | 再加 `registerCommand`（`/名字` 出现在命令面板）、`appendEntry`（往会话里存自己的状态）、`sendMessage` / `sendUserMessage`（往对话里塞一条消息 / 排队）、`ctx.sessionManager` 的读取；**仍然没有通用对话框**（`hasUI:false`） | 在 S 上再动 `lib/commands`、`lib/session`（读 / 写 / 前端折叠）、RunHub（跑中途塞消息）、`GET /api/...` 等。粗估 **比 S 再多 10–20 个文件、+1,000–2,000 行、多 3–6 个提交** | 会话条目类型只加不改已有字段；**不改会话树**（pi 的 `getTree/fork` 继续不支持） | 这已经是一批中等偏大的工作了，而且仍然对 54/70 个用 `ctx.ui` 的示例说「不行」 |
| **L：让现成 pi 扩展原样跑** | 41 个事件里能对上的都要对，30 多个 API 方法按 pi 语义实现；UI（对话框 / 状态 / widget / 自定义组件）、provider 注册与模型目录、MCP 注册、会话树 / fork / 切换、flags / shortcuts、渲染器…… | 仅把 pi 的核心扩展层**搬过来**就是 5,100+ 行量级；还要补上我们**根本没有**的若干子系统（见第四节的「没有对应物」）——不是一个批次能收口的 | 先决：多模型（C25）、会话树（C18 砍掉的）、Web 端通用对话框、可能还有 TUI 替身 | **不建议当目标**。有些能力（终端 TUI 自定义组件、树 / fork）**没法**原样移植；先花大力气做出来也只能是「部分兼容」 |

**量级参照**（同一仓库的已发生数字，用来校准「1,500 行是什么概念」）：

- 最近一批 C27 + C115：73 个文件、+6,150 / −524 行、7 个提交（`git diff --stat 9c8e07f..400e344`）。
- C69 codemode（只给工具加一条「脚本编排」入口）按 `AGENTS.md` 的记录是 56 个文件、+4,753 / −425 行、17 个提交。
- 所以 S 档大致是「**半批到一批中等功能**」，M 档接近或超过上一批；这不是「半天加个钩子」。

## 六、影响面清单（公共路径）

一、**工具注册与可见性**（多个调用方共享的契约）：`lib/tools/types.ts` 的 `RegisteredTool` / `ToolAnnotations`、`lib/tools/index.ts` 的 `register` / `liveDefinitions` / `guidelines`；装配在 `app/api/chat/_pipeline/request-view/index.ts`（`prepareModelRequest`）与 `app/api/chat/_pipeline/tools.ts`（`createPipelineTools`）。要求：**真实请求、观察页 `GET /api/request`、`GET /api/tools`、`tool_search` 的激活、codemode 的 `api()` 目录**看到的是同一份东西（C86 的教训：快照和活视图不一致 → 模型「搜到了但调不通」）。

二、**工具调用与审批**：`lib/agent/tool-call/index.ts` 的 `runToolCall` 是所有工具调用（顶层 + codemode 嵌套）的唯一入口；`app/api/chat/_pipeline/approval/index.ts` 按 `annotations.destructiveHint` 决定问不问人（C83）；扩展工具没有 `annotations` 时按今天的规则是**不问**——这是一条必须先拍的安全政策。还要定「扩展拦截 vs 用户审批」的顺序与留痕（现在的 `tool_permission` 事件、轨迹、前端卡都按既有决策形状渲染）。

三、**引擎事件与循环**：`lib/agent/index.ts` 现在只有 `beforeToolCall` 一个外接点；`onEvent` 只是「往外推」不能改写。凡是「每轮改上下文 / 改消息 / 干预循环」的 pi 事件都要碰红线（改前必须先精读 pi 的 agent-core 对应实现、对比展示、用户拍板、独立 commit）。

四、**会话记录**：`lib/types.ts` 的 `SessionEntry` 四元联合 → 新增条目要过 `lib/session/store` 的写、`lib/session/read/*`（分页 / 游标 / 读数）、前端 `app/lib/run-fold` 一类的读取与渲染。注意：**给联合加一个成员，现有所有穷举它的地方都会报错**——这既是安全网，也是成本表。

五、**斜杠命令**：`lib/commands` 的 `CommandSource = "builtin" | "skill"`、`app/api/chat/commands`（目录）、`app/api/chat/command`（执行）以及前端的命令菜单。扩展命令要沿用同一条路，不能再造一条。

六、**前端 / 流协议**：`app/api/chat/_pipeline/frames.ts` 的 `StreamFrame`、`app/lib/run-store.ts`、`app/lib/run-fold/`；要新增 UI 交互（对话框）就必然动到这里 + 新的组件（AGENTS 11.8 先静态 demo）。

七、**依赖与构建**：`package.json` 要加 `jiti`（pi 用 2.7.0）和 `typebox`（pi 用 1.3.27）；还要验证 Next.js 的构建 / 产物里能正确加载用户目录下的 `.ts`（外部文件、`serverExternalPackages`、独立部署时的路径）。**没有做过任何验证**。

八、**配置 / 热更新**：C80（配置页管扩展）与 C79（`/reload` 重新加载扩展）都已在池子里点过「将来支持 pi 扩展」。它们是**外围**（能开关 / 能重载），不是加载运行本身；反过来，v1 的加载位置 / 目录如果不先定，C80 就没东西可管。**先有加载，再有管理页**。

## 七、红线判断

- **只做 S 的「加工具 + 拦工具 / 改结果 + 旁观事件」**：从接口看，可以全部挂在现有的 `beforeToolCall` 与 `onEvent` 外面完成 → **可能不碰 `lib/agent/index.ts`**。但这只是「看接口估计」，要在详细设计里逐条确认；并且一旦要 `context` / `message_end` 改写，就回到红线。
- **M / L** 想支持「每轮改上下文 / 改消息 / 让扩展决定下一轮」等，几乎一定要给 `runAgentLoop` 加钩子 → **走红线流程**（精读 pi → 对比 → 展示 → 用户拍板 → 独立 commit）。
- 无论哪档，这都不是「顺手小改」：至少有一个新子系统、两条公共流水线（工具、审批）要接线、以及一个必须拍板的信任边界。按 AGENTS 第 1.5 条，**先给影响面再谈开工**。

## 八、还没回答、需要拍板的（缺什么才能定案）

1. **目标档位**：S / M / L（还是只做 S 里更窄的一条）？我的建议是先按 **S** 估，因为它是唯一一个「一两批能做完、能验证价值」的；L 在我们产品形态上没法完全达成（终端 TUI、会话树）。
2. **扩展从哪加载、信不信**：用户级目录（`~/.statve/...`）？项目本地 `.pi/extensions` 或 `.statve/extensions`？是否自动加载？要不要「首次运行确认 / 信任」？和 C80（图形化配置）谁先谁后？
3. **v1 的事件表与 API 表**：哪些必须支持、哪些明确报错（不静默忽略）；`ctx.hasUI` 是 `false`（像 pi 的无界面模式）还是做一个最小确认 / 输入桥？
4. **工具审批**：扩展注册的工具默认要不要走人工确认？如果扩展的 `tool_call` 把调用拦了、我们自己的审批还用不用弹？两者次序？
5. **扩展状态寿命**：会话级宿主（内存）还是每请求重建？服务器重启、删会话、`/reload` 时怎么处理？
6. **「支持」的验收口径**：拿几个真实 pi 扩展（比如 `permission-gate.ts`、`protected-paths.ts`、一个用 TypeBox 的 `registerTool` 示例）逐个写「过 / 不过」，还是只认我们自己的测试扩展？——没定这个，就没法写验收。

**除此之外还缺两个验证**：① 小原型验证 `jiti` 在 Next.js 服务端能加载用户目录的 `.ts`（含 TypeBox）；② 若要动引擎，红线对照。**没有这两个，以上都只是纸上估算。**

## 九、能不能直接借用 pi 的内核？（2026-12-21 追加）

> 用户追问「可以借用 pi 的内核吗」。先给结论：**可以——许可是 MIT（一种宽松的开源许可证：允许使用 / 修改 / 再分发，保留版权声明即可）；技术上 pi 的循环、会话、扩展层都是可 import 的包。但「借内核」有三种借法，能拿到的东西完全不一样：只借循环 = 拿不到扩展；借高层会话 = 拿得到扩展，但要整机换底盘，而且 UI 对话框仍然要自己做。**

### 三层要分清

| 借哪一层 | 是什么（一手位置） | 借了能拿到 | 借了拿不到 | 对 statve 意味着什么 |
|---|---|---|---|---|
| ① 低层循环 `@earendil-works/pi-agent-core`（1.10.0） | 只有「调模型 → 解析工具调用 → 跑工具 → 再调模型」这套循环 + 事件 + `beforeToolCall` / `afterToolCall` 钩子；`agent-loop.ts` 30KB、`agent.ts` 20KB、`types.ts` 22KB；依赖 `pi-ai` / `pi-schema` | 一个成熟的流式循环；Agent 类有 `beforeToolCall` / `afterToolCall`（`packages/agent/src/agent.ts:209-218`） | **没有任何扩展机制**：`pi.on` / `pi.registerTool` / `ExtensionRunner` / 加载器都在 `packages/coding-agent/src/core/extensions/`，不在这个包里 | 换掉 `runAgentLoop`（红线）、把我们 `TeachingModel` 与消息 / 工具类型换成 pi-ai 和 pi-agent-core 的形状；测试大面积重写。**换完还是得自己做 C117 的扩展层** —— 对解决本项没帮助 |
| ② 高层会话 `@earendil-works/pi-coding-agent`（1.10.0）的 `createAgentSession` / `AgentSession` | 一个「活着的会话」：自带扩展加载 + `ExtensionRunner` + 41 个事件 + 30 多个 API 的运行时、内置工具、skills、压缩、MCP / codemode / tool_search 扩展、会话管理、模型注册……`core/sdk.ts:191` `createAgentSession`；`core/agent-session.ts` 4,673 行 | **pi 的扩展生态（运行时这一侧）**，不用自己从零写 `ExtensionRunner` / 事件分发 / 加载器 | 仍然不是「装上就能跑所有 pi 扩展」：uiContext（扩展的对话框 / 状态提示）**由宿主提供**——`session.bindExtensions({ uiContext, mode, commandContextActions, … })`（`agent-session.ts:3533`）要由一个模式层去调（RPC 模式自己写了 `createExtensionUIContext()`，整个 `modes/rpc/rpc-mode.ts` 837 行）。终端 TUI 的自定义组件（`ctx.ui.custom()`）在 Web 里仍然没有对应物 | **不是「接一下线」，而是换底盘**：看下面「借②要改什么」 |
| ③ 只搬扩展子系统（`coding-agent/src/core/extensions/` 的 loader / runner / types） | 自己把 pi 的 `ExtensionRunner` 搬进 statve，宿主由我们写 | 事件系统和 runner 的现成实现 | runner 的构造参数就是 pi 的 `SessionManager` 和 `ModelRegistry`（`runner.ts:365-420`）；`bindCore`（`:422`）要接近 20 个 action 回调；`ExtensionContext` 里的 `sessionManager.getBranch()` / `getSystemPrompt` 等依赖 pi 的会话模型；事件时序要和 pi 的 agent 一致才成立 | 要么把 pi 的会话 / 模型注册表也一起搬来，要么写一堆适配假对象；还得把我们的 loop 按 pi 的顺序发一遍事件（红线、接近重写）。**很可能比自己写 S 档的兼容子集更贵** |

### 借②（`AgentSession`）要改什么

`createAgentSession` 的入参长这样（`sdk.ts:48-106`，节选）：`cwd` / `agentDir` / `modelRuntime` / `model` / `tools` / `customTools` / `resourceLoader` / `sessionManager` / `settingsManager`；不传就默认读 pi 自己的 `~/.pi/agent`（`auth.json`、`models.json`、`settings.json`、pi 的会话目录），并默认装 `DefaultResourceLoader`（会去读 `.pi/` 下的 skills、prompts、主题等）。它需要 Node ≥ 22.19（本机 v22.22.0，够）。

真正跑起来要把它周围的一圈都接上：

- **引擎**：`lib/agent/index.ts`（我们的红线）不再是主循环，改成 `session.prompt()` + 订阅 `AgentSessionEvent`。这是引擎级改判，按红线流程要精读、对比、给你拍板。
- **会话存储**：pi 用 `SessionManager`（树形条目：branch / compaction / label / custom entry / model change…）。我们是线性 JSONL + 自己的条目（`lib/types.ts:259-292`）+ C115 的读取 / 分页层（`lib/session/read/`）。要嘛换成 pi 的格式（老会话要迁移 / 兼容，还要重写读取层与 C27 的尾页），要嘛自己写 `SessionManager` 适配 + 双写，两边不能各说各话。**这是整块大改，不是加字段。**
- **工具与审批**：我们现在 14 把工具是自建 `RegisteredTool` 形状，带路径围栏、`destructiveHint` 才问人（C83）、四档审批与 C27 的按会话审批模式、ask_user / todo 的 SSE 回调；pi 的内置工具没有我们这套审批（它的示例 `permission-gate.ts` 是「再写一个扩展」去拦）。走 `AgentSession` 后要么把我们的工具都包成 pi 的 `customTools` 并另做一个审批扩展，要么改用 pi 的内置工具（那路径围栏、审批、UX 都要重新对齐）。
- **MCP / codemode / tool_search**：我们已有 C1 / C69 / C86 自己的一套；pi 的 `coding-agent` 里也自带一套实现 —— 换过去会同时存在两套，得先决定留哪一套。换过去要重新对齐配置（`~/.statve/mcp.json` vs pi 的）与行为，C69 那一批的工作要么保留适配、要么作废。
- **事件 / 前端 / 轨迹**：我们的 `AgentEvent`（12 种，`lib/types.ts:176-237`）与 pi 的 `AgentSessionEvent`（`agent-session.ts:211-252`，还有 auto retry / queue / compaction 等 pi 自己的事件）**不是一套**。前端的 `run-store` / `run-fold` / `transcript` / `trace-*` / 观察页 / C27 的重连快照，全都按我们的形状写；换引擎要重接这整条链（或者写兼容事件翻译层，但两种事件语义要一条条对）。
- **模型配置**：pi-ai 有 DeepSeek 这一家（`packages/ai/src/providers/deepseek.ts`），所以模型不是死路；但要用 pi 的 `ModelRuntime` / `auth.json` / `models.json`，或自己构造 `ModelRuntime` 接我们 `lib/config` 的 key / baseUrl。
- **技能 / 命令 / 压缩**：pi 有自己的 skill 加载、斜杠命令、压缩；我们现在也有（C8 / C13 / B2）。换引擎就会撞上「两套都做同一件事」——要么替换，要么再适配一轮。

**成本结论**：借②拿到的是「pi 的扩展运行时」，但代价是**引擎级迁移**——上面七块都动，触碰本项目的红线，现有功能（C27 / C115 / C69 / C1 / C83…）要逐条回归、测试大面积重写。**目前给不出可信的提交数 / 行数**（没做迁移设计，硬给就是编）；能肯定的是它远大于 S 档，也不是一个 C117 批次能收口的。而且它仍然不能保证「原样跑所有 pi 扩展」：`ctx.ui` 的对话框、终端组件、会话树操作仍要有 Web 端的对应实现或明确拒绝。

### 那么怎么选

- 如果 C117 的目标还是「**先让 pi 扩展能在一个可控子集里跑起来**」：**不借内核、做 S 档的适配层**仍是成本最低、风险最小的路（`lib/agent/index.ts` 可能都不用动）；pi 文档和例子当规范看。
- 只有当我们想要的产品方向是「**statve 变成 pi 引擎的 Web 前端**」（整机换底盘、放弃自己的 loop / 会话格式 / 工具层，接受 pi 的配置与会话语义）：借②才划算——那应该**单独立项做迁移设计**（比如另开一个 ID），不要把它偷偷塞进 C117。
- 还有一条不是成本、但该明说的：这个项目的主线是「自己长出来的 agent」，`lib/agent/index.ts` 是教学核心。换成 pi 内核后这块就不再是我们的代码了——这是产品方向取舍，不是技术优劣。
- 建议先做的最小验证仍然一样：**S 档的 jiti 加载小原型**。如果它就跑不通，再讨论要不要换底盘。

## 十、公司内网背景：目标从「让几个示例扩展跑起来」变成「复现公司的 pi 插件生态」（2026-12-21 追记）

> 用户补充：**「我们公司内部高度集成了 pi 的相关插件，并依照他们开发了很多拦截器、埋点、权限管理和接口管理。我还想着能把我们的工具拿到内网环境使用呢。」**
> 这条信息推翻了前面「先按 S 档自研一个兼容层」的默认建议——**只有公司插件要被原样复用这一条成立，自研子集就大概率是错的方向。**

### 为什么结论变了

举个能直接对应上的场景：

- 公司的**权限插件**监听 `tool_call`（工具执行前），发现模型要跑的 bash 命令越权，就返回 `block` 或者弹 `ctx.ui.confirm` 叫人确认；
- 公司的**埋点插件**监听 `before_provider_request` / `message_end` 等事件，把调用上报到内网服务；
- 公司的**接口管理插件**可能注册/管理 MCP server、自定义 provider，或者用 `ctx.sessionManager` 读会话。

如果 statve 走「自研兼容子集」：

- 最好情况是插件**加载不了**——报错，能看见；
- 坏情况是**插件里某一条钩子挂上了，但我们事件表没覆盖它要的那个事件** —— 权限没查就放行了工具、埋点漏报也没人知道。**对权限类插件，半兼容比不兼容更危险。**
- 而且公司会继续按 pi 的接口开发新插件；我们自研的「子集」要永远追版本，兼容成本是无底洞。

所以：**如果公司插件是标准 pi 扩展（走 pi 的公开扩展接口），就不该自己再实现一个「像 pi 的扩展系统」。应该让 pi 自己做宿主 / 引擎。**

### pi 官方给「自定义界面 / 嵌入」留了两条门（一手）

- **RPC 模式**：`pi --mode rpc --no-session` 起一个长驻子进程，用 stdin/stdout 的 JSONL 收命令、吐事件。`docs/rpc.md:1-9` 原话：用于 language-independent integrations、**process isolation、IDEs、custom user interfaces**，并推荐 TypeScript 用导出的 `RpcClient`。
  - 公司插件**由 pi 自己**按原有方式加载 → 兼容性最接近今天。
  - **连扩展要弹的对话框都已有子协议**：`extension_ui_request` / `extension_ui_response` —— `select` / `confirm` / `input` / `editor` 会阻塞等客户端回答；`notify` / `setStatus` / `setWidget` 等只要客户端显示即可（`docs/rpc-extension-ui.md`）。
  - 代价：终端专属能力在 RPC 下被降级 / 空操作（`ctx.ui.custom()` 返回 `undefined`、主题 / 自定义编辑器 / 快捷键等不工作，`docs/rpc-extension-ui.md` 的 Limitations 列了完整清单）。如果公司插件依赖这些，就需要先逐项核对。`ctx.mode === "rpc"`、`ctx.hasUI === true`。
- **SDK**：`createAgentSession()` 把 pi 嵌进我们的 Node 进程（`docs/sdk.md`），能直接拿 `AgentSession`、订阅事件、调 `prompt()`；要自己调 `session.bindExtensions({ uiContext })` 把扩展的对话框接到 Web。文档原话：「For in-process TypeScript integration」。

→ **这才是「借 pi 内核」的正确用法**：不是只借底层 `agent-core` 循环（那拿不到扩展），而是用 pi 的会话运行时 / RPC 宿主，让公司插件跑在它们原本就适配的运行时里。

### 两条落地路线（比「自研子集」更可能成立）

| 路线 | 怎么做 | 最合适的情况 | 主要代价 |
|---|---|---|---|
| **甲：statve 当 Web 前端，pi 当引擎（RPC 子进程）** | 每个会话（或每个用户）起一个公司同版本的 `pi --mode rpc` 子进程；statve 通过 `RpcClient` 发 `prompt` / `abort` 等命令，接它的事件流，把 `extension_ui_request` 翻译成 Web 对话框 | 公司插件依赖 pi CLI 的加载方式 / 内置扩展 / 同版本 fork；想让插件**一行不改** | 我们自己的 `runAgentLoop`、会话 JSONL（C115 读取层）、`AgentEvent` 与其上所有前端/轨迹都变成「接 pi 的事件」；现有工具 / 审批 / MCP / codemode / 命令要不要保留、怎么并存，要逐个定 |
| **乙：把我们的工具做成 pi 扩展，装到公司现有 pi 里** | 不把 statve 整个搬进去；只把有价值的能力（比如 codemode / tool_search / MCP 客户端 / todo / ask_user / Web 无关的部分）按 pi 的扩展接口包成 extension，交给公司已经在用的 pi 宿主 | 如果「拿到内网使用」的要义只是**让内网的人用上我们做出来的能力**，而公司已有自己的 pi 前端 / 权限 / 埋点 | 放弃 statve 的 Web UI（或 Web UI 另说）；要按 pi 的扩展接口重写外包装（但**不用**重写 pi 兼容层） |

⚠️ 这两条不互斥，但现在必须**先分清「拿我们的工具去内网」是指哪一条**：是「statve 这个 Web 应用在内网部署、要带上公司插件」（→ 甲），还是「把我们的能力做成插件放进公司 pi」（→ 乙）。按用户原话，两种读法都说得通。

### 如果走甲，成本怎么估

- 上一节「借② AgentSession 要改什么」列的七块（引擎、会话存储、工具与审批、MCP / codemode / skills / 压缩、事件 / 前端 / 轨迹、模型配置、UI 宿主）**一块都不少**；RPC 只是把「自己接 SDK」换成「和子进程说 JSONL」，不减产品层改造。
- 但对比对象变了：它不再是「比 S 档 15–25 个文件贵」的备选，而是**面对公司真实插件生态时唯一说得通的路**。自研全量兼容（L 档）要永远追 pi + 公司插件，成本只会更高。
- **现在给不出可信的批次 / 行数**：需要先知道（见下）公司 pi 的版本 / 是否 fork、插件用了哪些接口 / 事件、有没有 `ctx.ui.custom()` 这类 RPC 不支持的能力，以及哪些 statve 现有功能必须保留。给一个不基于这些的数字就是编。
- **新的风险点**：
  1. **权限双轨**：公司权限插件已经在 `tool_call` 里管权限；statve 自己那套四档审批 / 按会话审批模式还要不要？两套同时弹会怎样？必须选一个「谁是权威」，不能各问各的。
  2. **会话 / 会话树**：pi 的会话格式是树形条目；我们的会话是线性 JSONL（C115 分页、C27 刷新重连都建在它上面）。走甲要迁移或另写适配，这块工作量不会小。
  3. **多用户 / 多会话**：statve 现在是单进程、每会话只允许一条活跃 run（RunHub）。RPC 子进程是按会话起、还是按用户 / 进程共享？内网若是多人同时用，子进程生命周期、资源上限、取消都要重新设计。
  4. **埋点 / 接口管理的出口**：公司的埋点可能上报到内网服务，statve 的部署环境要能访问这些服务；是否允许出网、是否要带公司 SSO，需要公司确认。
  5. **离线依赖**：内网通常不能访问 npm；pi 本身（几十个依赖，含 `@earendil-works/*`、`openai`、`anthropic` 等）要怎么带进去？需要确认允许把它的依赖整体 vendored（离线打包）——本地的 vendor 方法可参考 pi 的安装包，但这是一项部署工作。

### 下一步：先问清楚，再决定甲 / 乙（不改代码）

**要向公司 / 你确认的：**

1. **「把我们的工具拿到内网使用」是哪一种**：甲（statve 应用 + 公司插件）、乙（我们的能力做成插件）、还是两者都要？
2. **公司 pi 是哪一份运行时**：官方 `@earendil-works/pi-coding-agent` 的哪个版本（本地参考是 1.10.0）？有没有 fork / 私有补丁 / 私有 CLI 参数？`pi --mode rpc` 在公司这份上可用吗？
3. **公司插件是怎么加载、长什么样的**：`.pi/extensions` 目录？npm / git 包？内部 registry？能否给一两份**脱敏后的**插件 / 清单（或者只给「用了哪些 `pi.on(...)` 事件、哪些 `pi.*` 方法」的清单）？
4. **公司插件依赖什么**：有没有用 `ctx.ui.select/confirm`？有没有用 `ctx.ui.custom()`、主题、自定义编辑器（这些 RPC 不支持）？有没有 `registerProvider`、`registerMcpServer`、`appendEntry` / 会话树 / 自定义渲染器？
5. **部署形态**：内网是每人本机跑 statve，还是一台共享服务器多人访问？statve 现在假设单用户本地服务（工作空间、会话目录、审批模式都在本地内存）。
6. **哪些 statve 功能是必须保留的**：Web 会话 UI、轨迹、请求观察页、codemode / tool_search / MCP、审批模式……这决定了迁移的范围。
7. **内网合规**：能否把 pi 及其依赖、公司插件打到离线包里？是否允许把会话 / 埋点数据发到公司内部服务？statve 的开源依赖（MIT 等）公司是否允许引入？

**在拿到上面 2–4 之前，不要开始**「自己写 pi 扩展兼容层」；那很可能白做。**建议的最小验证**：找一台隔离机，用公司那份 pi + 1–2 个真实插件，确认 `pi --mode rpc` 能起来、插件能加载、权限拦截与埋点事件能到达客户端；再看 statve 能不能用 `RpcClient` 接上。这一步通了，再谈迁移设计（应该单独立项，不塞在 C117 的 S 档估算里）。

## 十一、公司是「基于 pi-web 二开」——路线再收窄（2026-12-21 再追问）

> 用户补充：**「我们内部是基于 pi-web 进行二开的。」**
> 这条把「公司 pi 是哪一份运行时」答了一半：**不是 pi CLI，也不是公司自研的桌面壳，而是 pi-web（一个 Next.js 写的 pi 浏览器外壳）的公司内部改版**。前面猜的「甲：RPC 子进程」要改——pi-web 自己走的是**进程内 pi SDK**，不是 RPC。

### pi-web 的底细（一手：本地参考 `E:\agents-read\pi-web`，0.22.2）

- **Next.js 应用**：package.json 里 `next 16.5.1`、`react 19`、pi 各包 `1.10.0`、`node-pty`（终端面板）、`web-push` 等；本地版本 **0.22.2**，MIT 许可（`LICENSE`: Copyright 2026 agegr）。它自己就宣称「**Local browser UI for the pi coding agent**」，和 pi 共用同一份本地配置与会话文件（README）。
- **它是 SDK 宿主，不是 CLI 包装器**：同一进程里 `import` pi 的包，用 `createAgentSessionFromServices()` 起会话（`lib/rpc-manager.ts:2`、`:1026`；`lib/subagent-runtime.ts:927` 也有）。没有 agent 子进程 / 没有 RPC 协议 —— 文件名 `rpc-manager.ts` 是历史遗留。
- **它已经把「扩展 → Web」这一层做完了**（不是小 glue）：
  - `lib/extension-ui-host.ts`（约 39KB，头部注释：为每个会话把 pi 的对话框 `select/confirm/input/editor`、自定义 UI、widgets、status、notices 接到网页上；还支持「web cards」）；
  - `lib/agent-session-wrapper.ts`（约 118KB）把 pi 的会话包成可订阅的 wrapper；`lib/custom-ui-terminal.ts`、`lib/web-plugins.ts`、`lib/extension-frame*` 等配套；
  - 它的 `docs/extensions.md` 标题就叫《Using pi Plugins in Pi Web》，第一句：**「pi plugins (pi calls them "extensions" or "packages") work in Pi Web as they are.」** 也就是大部分 pi 插件原样可用，差异表里列了不支持的：快捷键、启动 flags、接管终端 / 全屏、主题、插件自己的工具渲染样式、固定显示宽度。
  - 还会话、子智能体、MCP 宿主、会话树、终端、web push 等都有自己的实现（`lib/session-reader.ts` 42KB、`lib/session-tree.ts` 53KB、`lib/mcp-host.ts` 60KB、`lib/subagent-runtime.ts` 60KB……）。
- **规模**：本地这份 pi-web 的 `.ts/.tsx/.mjs`（不含测试）约 **751 个文件、7.9MB**。它就是一个已经做完的「Web 前端 + 进程内 pi SDK + 扩展 UI 桥」的大型产品。

### 这对我们意味着什么

1. **「在 statve 里重造扩展兼容层」变得更没有必要**：pi-web 已经把最难的一段（扩展 → Web 的桥）做出来并且是 MIT；而且公司正踩在这份代码上。我们自研 S 档只覆盖极小一部分，永远对不上公司的真实插件。
2. **「甲：RPC 子进程」不再对齐公司的现实**：pi-web 是 in-process SDK 宿主；若公司插件依赖 pi-web 的宿主行为（扩展 UI、`web cards`、`ctx.ui.custom()` 的 headless 渲染、会话 / 事件形状），换 RPC 反而会把一些能力降级。**要跟公司一致，就得走 pi-web 的路：`createAgentSessionFromServices` / `AgentSession` + 自己的 `ExtensionUIContext` 桥。**（官方 RPC 仍是一种选择，但不是公司现在的形态。）
3. **公司「二开」里有两类东西，不能混为一谈**：
   - 挂在 pi 扩展接口上的（`pi.on(...)` / `pi.registerTool` / `pi.registerCommand` / `pi.registerProvider` / `pi.registerMcpServer` …）—— 这类理论上能跟着 pi-web 宿主走；
   - 直接改 pi-web 源码的（新增 API 路由、改 `agent-session-wrapper` / `extension-ui-host` / 权限弹窗 / 埋点 / 会话存储 / 接口管理页面等）—— 这类**不是「支持 pi 扩展」能拿到的**，要移植 pi-web 分支的改动或重新开发。
   要看公司的拦截器 / 埋点 / 权限管理 / 接口管理各自是哪一类。**如果大部分是第二类，那么就算我们 100% 兼容 pi 扩展，公司那套也不会自动出现在 statve 里。**

### 三条现实路线（现在选择更清楚了）

| 路线 | 做法 | 适合 | 代价 / 风险 |
|---|---|---|---|
| **A：我们的能力做成 pi 扩展 / pi-web 插件，装进公司 pi-web** | 不改公司前端；把 statve 里有价值、又不依赖我们整套 UI 的能力（例如 codemode / tool_search / MCP 客户端 / 某些工具 / 自定义卡片）按 pi 扩展接口包好。pi-web 文档说大部分 pi 插件原样可用；富交互还可以做它的「web cards」 | 目标只是「让内网的人用上我们的某些能力」 | 放弃 statve 现有整套 Web UI；要按 pi 扩展接口重写外包装。**最便宜、最快到内网** |
| **B：把 statve 的差异化部分搬进公司 pi-web 二开分支** | 不动 pi 的引擎与扩展宿主，把我们的轨迹 / 请求观察 / 会话读取 / 审批 / UI 等其中真正有价值的模块移植到公司 pi-web fork | 公司愿意让我们改 pi-web 分支，且公司二开本身有需要被保留的资产 | 要看公司 fork 的代码与改动面（我们没有）；得对齐 pi-web 的会话 / 事件模型；可能和公司已有功能重叠 |
| **C：让 statve 自己变成 pi-web 式宿主** | statve 里 `import` pi SDK（`createAgentSessionFromServices` 或 `createAgentSession`），按 pi-web 的架构搬 / 写会话 wrapper、扩展 UI 桥、会话注册表等；引擎、会话、事件、工具、前端全部重接 | 想让 statve 保留自己的 Web 产品并替换公司 pi-web | **最贵**：等于在 statve 里把 pi-web 已做的（会话、扩展 UI 桥、生命周期、前端事件协议……）再做一遍，或大段移植；我们自己的 loop / 会话存储 / 审批 / 轨迹等原有资产要丢掉或重写。而且是 MIT 代码也要保留版权声明 |

> 我倾向先排除 C 作为「第一版」：它要动的是所有骨架，且公司 pi-web 已经证明了那套架构的工作量（751 文件、7.9MB 的规模）。**如果目标是把我们的能力带进内网，先看 A；如果目标是让 statve 的某些功能长在公司现有产品上，看 B；只有当公司决定用 statve 替代 pi-web 时，C 才值得立项。** 这需要你和公司定，不是技术单方面能定。

### 接下来需要你 / 公司确认的（比上一节更具体）

1. **目标到底是 A / B / C 哪一种？** 「把我们的工具拿到内网使用」= 给公司 pi-web 加能力（A/B），还是拿 statve 替换它（C）？
2. **公司二开分支的改动清单**：相对上游 pi-web 改了哪些文件 / 模块？其中「拦截器、埋点、权限管理、接口管理」分别在 pi 扩展里还是在 pi-web 源码里？能否给一份 diff / 目录清单（不用给业务代码）？
3. **公司的 pi-web 版本**：本地参考是 0.22.2（pi 1.10.0）。公司是哪个版本 / 什么时候拉的分支？pi 包版本是否一致？
4. **哪些平台功能是公司必须保留的**：例如 SSO、审计、接口白名单、数据脱敏、审批弹窗、埋点出口——它们是在哪一层实现的？
5. **能不能碰公司 fork**：若走 B，允许我们改 / 提 PR 给内部 pi-web 分支吗？若走 A，公司的 pi-web 支不支持普通 pi 扩展 + web cards（还是被裁掉了）？
6. **statve 里你认为真正值钱、必须带进内网的是哪几样？** 是 Web 会话体验、轨迹 / 请求观察页、会话分页与重连、审批模式、codemode / MCP，还是别的？——这决定 A / B 里要搬什么。

**在 A / B / C 和公司改动清单明确之前，C117「自己实现 pi 扩展兼容层」的 S 档不做**；如果最终是 A，那 C117 应该改成「把 X 做成 pi 扩展」，规模与验收都会完全不同。

## 十二、公司「直接修改 pi-web 源码」——二开不是插件，是 fork（2026-12-21 再补）

> ⚠️ **2026-12-21 更正：本节下面「公司的拦截器 / 埋点 / 权限 / 接口管理不在 pi 扩展里」是我误读了用户的话。用户随后澄清：公司内部 agent 确实基于 pi-web 二开，但这些能力走的是 pi 扩展。以下整节作废，以第十三节为准（保留作为纠正记录的上下文）。**

> 用户确认：**「我们内部是直接修改 pi-web 的源码。」**

### 这条话把「公司能力在哪」说死了

- 那么公司说的「拦截器、埋点、权限管理、接口管理」**不在 pi 扩展里，而是在公司自己的 pi-web 源码里**（至少主要是）。→ **「statve 支持 pi 扩展」拿不到这些**：它们不是 `pi.on(...)` 那种能被宿主自动加载的东西，而是 pi-web 源码里的改动。
- 这也回答了上一节的问题 2：想把这些带进 statve，要么拿到公司 fork 的源码 / diff 做移植，要么就在公司那份 pi-web 上做加法。**没有第三条「先把 pi 扩展兼容做好，公司功能就会自己出现」的路。**

### 两种目标，成本还是天差地别

| 目标 | 做法 | 成本 |
|---|---|---|
| **甲：往公司现有 pi-web 里加我们的能力**（推荐先看这个） | 公司那份 fork 继续当宿主；把我们能独立出来的能力以 **pi 扩展 / pi-web web card / 一小块页面功能** 的方式装进去。公司源码改动**原样留在那儿，不用搬** | 取决于要带哪几个能力；做一个插件 / 小面板的量级，远小于搬整个 statve。**仍是最便宜的内网落地方式** |
| **乙：把 statve 整个带到内网，还要带上公司的拦截器 / 埋点 / 权限 / 接口管理** | 合并两个大应用：一端是公司 pi-web fork（含公司源码改动、pi SDK、扩展宿主、会话树、终端、MCP、子智能体……），另一端是 statve（自己的 loop、线性会话、事件、审批、轨迹、前端） | **两个都要动、而且要以其中一方为底座。**合理方向是**以公司 pi-web fork 为底座，搬 statve 的差异化模块**（不是反过来把 pi-web 搬进 statve——那是在 statve 里重建 pi-web） |

### 为什么「合并」不能按小改估

- 两边都不是小脚本：statve `app/ + lib/ + scripts/` 不含测试约 **306 个文件、4.88 万行、1.77MB**；pi-web 单 `app/ + lib/ + components/ + hooks/ + public/` 不含测试约 **536 个源文件**（本地版本整仓含脚本约 751 个文件 / 7.9MB）。
- **技术栈相近**：两边都是 Next.js 16.5（statve 16.5.0 / pi-web 16.5.1）+ React 19 + TypeScript。这是好消息——至少语言 / 构建不是障碍。
- **但骨架不一样**：pi-web 是 **pi SDK 宿主**（pi 的 `AgentSession`、pi 的树形 `SessionManager`、`extension-ui-host`、会话注册表 / 租约 / 热驱逐……）；statve 是**自己写 loop + 自己的线性 JSONL 会话 + 自己的 `AgentEvent` + 自己的审批 / 轨迹**。
  - 「合并」= 要决定哪边的会话是权威、哪边的事件流接前端、哪边的审批 / 权限是权威（**公司权限 vs 我们的四档审批**，不能两套同时弹）、哪边的工具 / MCP / codemode 保留……
  - 公司改过的 pi-web 文件如果散在会话、登录鉴权、API 路由、UI 各处，逐个搬到 statve 的架构上，工作量与风险都不低；**我们没看到 fork，任何「大概几天 / 几周」都是编。**
- **建议的底座是公司 pi-web fork**：它已经带着公司必须保留的资产、也已经有 pi 扩展 / 权限 / 埋点那一整套宿主；我们把自己值得保留的功能往它上面长。反过来让 statve 当底座，就得在 statve 里重做 pi-web 已经做完的扩展桥 / 会话 / 事件，还要再移植公司改动——最贵、最不划算。

### 现在需要的东西（顺序也重要）

1. **你们内部 pi-web fork 的改动范围**：最好是能拿到仓库 / 一个可读的 diff（或至少「改了哪些文件 / 哪些模块、各自负责什么」的清单），以及它基于的上游版本（本地参考 0.22.2、pi 1.10.0）。**没有这个，乙（合并）的成本无法估，功能冲突也看不见。**
2. **目标选甲还是乙**：是「在公司 pi-web 上加我们的能力」，还是「让 statve 替换 / 并入公司 pi-web、把公司功能也带过来」？
3. **如果要带的是哪些 statve 能力**：把我们的价值按「与 pi-web 现有功能重复 / 独特」列一下——重复的（会话、终端、MCP 配置、设置页…）大概率不要搬；独特的（例如轨迹查看、请求观察、某些审批交互、会话分页与重连等）再看能否做成插件或移植成 pi-web 模块。
4. **公司许可**：内部 pi-web 源码和改动能否给我们看 / 改 / 提 PR？内网部署是否允许把 statve 的 MIT 代码 + pi 的依赖打进去？

**下一步建议**：先把公司 fork 的 diff / 改过的模块清单拿到；然后我按「哪些是 pi-web 源码改动、哪些是 pi 扩展、哪些是配置」分类，给出甲 / 乙两套影响面和分批方案。**在这之前不要动 C117 的「自己实现 pi 扩展兼容层」——在「直接改 pi-web 源码」的前提下，它既不能带来公司能力，也不是内网落地的最短路径。**

## 十三、更正：公司这些能力走的是 pi 扩展（2026-12-21 澄清）

> 用户原话：**「我是说 我们内部的agent是pi-web进行开发的 但是这些埋点、权限等等 走的是拓展 是我表达的不清楚」**

### 更正第十二节

正确的现状是：

- 公司内部 agent 是**基于 pi-web 二开**（一份 pi-web 的 fork）；
- 而**拦截器、埋点、权限管理、接口管理是做成了 pi 扩展**（不是直接改 pi-web 内核来实现这几类能力）。

所以第十二节里「它们不在 pi 扩展里 ⇒ statve 支持 pi 扩展也拿不到」的判断**作废**。是我把「基于 pi-web 源码二开」误读成「这些治理能力都写在 pi-web 源码里」了。保留第十二节只是为了看纠正记录，不要按它下结论。

没变的是：公司确实改过 pi-web 的源码（否则不算二开）；只是**改源码≠这四类能力在源码里**。

### 好消息，和一个要核实的点

- **好消息**：既然它们是 pi 扩展，原则上不绑死在 statve 的代码里；一个能当 pi 扩展宿主的 Web 前端就能加载它们。pi-web 自己的文档第一句就是「pi plugins (pi calls them "extensions" or "packages") work in Pi Web as they are」。
- **要核实的点**：pi-web 的扩展支持**不只是原版 pi 的 `ExtensionAPI`**。读 `E:\agents-read\pi-web\docs\integrations.md` 与 `lib/extension-ui-host.ts`：
  - pi-web 给扩展提供 **web cards**：扩展可以调 `pi.events.emit("pi-web/v1/tool-card", …)` / `pi-web/v1/claim-ui`，让工具或命令在网页里用一块自己写的界面来画（HTML/TS 模块，在受限 iframe 里跑）。**这是 pi-web 宿主专有的协议**，原版 pi CLI 会忽略它（同一份扩展在 CLI 退回终端自带的 `ctx.ui.custom()` 面板）。
  - pi-web 给扩展 `bindExtensions` 时的 `ctx.mode` 是 `"tui"`（不是 `"rpc"`），它用**无头终端渲染**来接住 `ctx.ui.custom()` 的 TUI 组件，再画回网页。
  - 所以「走的是扩展」还要再分一层：**① 纯 pi 扩展**（只用 pi 公开的 `ExtensionAPI`：`pi.on` / `pi.registerTool` / `ctx.ui.*` 等，不碰 `pi-web/*`）——这种换个兼容的 pi 宿主就能跑；**② 用了 pi-web 专有扩展协议**（`pi.events` 里的 `pi-web/v1/*`、web cards、依赖 `ctx.mode === "tui"` 走 headless custom UI）——这种 statve 除了 pi 运行时，还得把 pi-web 的「web plugins / web cards / headless UI」一层也实现出来。
- 另外，pi-web 的插件走它自己的 **Settings › Plugins** 管理（与 pi CLI 共用配置：`.pi/extensions`、npm/git 包、项目级信任、Chat only 等）。公司插件是怎么装进去的也要确认。

### 三条路在新事实下怎么看

| 路线 | 更新后的判断 | 成本 |
|---|---|---|
| **A：把我们的能力做成 pi 扩展，装进公司 pi-web fork** | 依然最便宜：公司已有的治理扩展原样保留，不用搬任何公司代码。若我们的能力需要画界面，可以用 pi-web 的 web cards（或只用它的普通工具卡片） | 看要带哪几个能力 |
| **B：把 statve 的差异化功能搬进公司 pi-web fork** | 依然合理：公司扩展、pi-web 的扩展宿主都在原地；只需要把我们的东西按 pi-web 的形状长上去 | 中；需要 fork / diff |
| **C：statve 自己当宿主、加载公司的 pi 扩展** | **这才是「支持 pi 扩展」最认真的版本**：必须完整承载 pi 的扩展运行时 + pi-web 的扩展 UI 桥（对话框 / custom UI / web cards）。上一轮说的「S 档自研子集」不够；只接一个 pi SDK 的 `AgentSession` 也不够——Web 端的 `ExtensionUIContext` 和 pi-web 专有协议都得补。等于在 statve 里重做 pi-web 已做的大部分。 | 最贵，且很多细节要按公司实际插件用到的接口逐项验证 |

**这也影响 C117 的定位**：

- 如果最终是 **A 或 B**：还是不需要做「statve 自己实现 pi 扩展兼容层」；C117 应改成「把 X 做成 pi 扩展 / 移植成 pi-web 功能」。
- 如果最终是 **C**（statve 保留自己的界面并当宿主，把公司插件直接加载进来）：那 C117 的「支持 pi 扩展」就是前提，而且是**完整宿主**级——要以「公司真实扩展能加载并跑通」为验收，不能用 S 档小兼容层交付。

### 还需要你给的信息（比之前少了很多）

1. **公司那些扩展是「纯 pi 扩展」还是用了 pi-web 的专有协议？** 最快办法：给一个**脱敏的代表性扩展示例**（or 一份清单：用了哪些 `pi.on(...)` 事件名、哪些 `pi.*` 方法、有没有 `pi.events.emit("pi-web/...`、有没有 `ctx.ui.custom()` / `ctx.ui.select`）。有没有这份信息，决定了 C 路线要补的到底是「pi 扩展宿主」还是「pi 扩展宿主 + pi-web 的 web 插件层」。
2. **公司 pi-web fork 基于哪个上游版本、改过哪些源码模块**（不一定是治理功能，也可能是 UI / 会话 / API 路由等）——它只影响 B / C：合并时要看改了什么；如果只是 A，未必需要。
3. **目标最终是 A / B / C 哪一种**，以及 statve 里哪些功能必须带进内网。

**建议下一步**：拿一份代表性扩展的接口清单（或脱敏源码）来。有了它，我可以把「要支持的事件 / API / UI 协议」列成表，再算 C 路线的真实成本——那才是公司场景下 C117 的可靠数字。

## 十四、2026-12-22 决定：不兼容 pi 扩展，自建 statve 的扩展机制（当前方向）

> 用户原话：**「算了 没必要强行兼容pi的拓展了 改成搭建我们自己的拓展吧 plan改掉」**

### 改了什么

- **C117 的题目从「支持 pi 扩展」改为「搭建 statve 自己的扩展机制」**：不要求加载 / 运行现有 pi 扩展，也不照抄 pi 的 `ExtensionAPI`（接口兼容）。
- 2026-12-21 的 A / B / C（往公司 pi-web 加能力 / 搬进公司 fork / statve 自己当 pi 宿主）以及 S / M / L 三档**都不是现在的计划**，只作历史参考。
- 已经写进 `PLAN.md` 的当前池子行（原文）：

| C117 | **搭建 statve 自己的扩展机制**（extension：让第三方 / 我们自己给 statve 加能力的插件机制；**不兼容 pi 的 Extension API**）：比如给模型加工具、在工具调用前拦一下、注册 `/命令`、存扩展自己的状态、弹窗 —— ⚠️ **v1 支持哪些能力还没定** | 用户 2026-12-22 定：「没必要强行兼容 pi 的拓展了，改成搭建我们自己的拓展」；2026-12-21 定为**最高优先级**；参考：pi 扩展机制的设计（只借设计、不做接口兼容）与 2026-12-21 的成本调研（原「兼容 pi 扩展」方向作废，调研存档在详案） | `doc/plan/c117-extensions.md`（材料已归位 · **自建扩展机制** · ⛔ 未定案：还没写详细设计 + 验收） |
|---|---|---|---|

- 文件名同步：`doc/plan/c117-pi-extensions.md` → `doc/plan/c117-extensions.md`（ID 不变；文件里的第一～十三节全部保留，当作历史调研）。

### 前 13 节里仍然有用的部分（只作参考，不是当前方案）

- **pi 的扩展是一套「宿主约定」**：加载一段用户写的模块 → 工厂拿到 `pi` 对象 → 用它注册工具 / 订阅事件 / 注册命令 / 存状态 / 弹界面。我们有兴趣的是这套**形态**，不是它那 41 个事件 / 30 多个 API 的接口。
- **它提醒我们公共路径有哪些**：工具注册与可见性（`ToolRegistry` 的 `definitions` / `liveDefinitions` / `guidelines`、`prepareModelRequest` 这一个装配点）、工具调用与审批（`runToolCall` 是顶层 + codemode 嵌套共用的唯一入口）、循环事件（`lib/agent/index.ts`，红线）、会话记录（`SessionEntry` 四元联合与 `lib/session/read/*`）、命令（`lib/commands` + `/api/chat/command`）、前端事件 / 状态（`run-store` / `run-fold`）、配置与信任。**做一个扩展机制都会碰到这些，不能按「只新增一个文件夹」估。**
- **pi 踩过的坑**：半兼容比不兼容危险（权限类钩子漏发）；扩展实例有「会话寿命」（工厂只调一次、闭包状态要活）；扩展是任意代码（同进程同权限，要信任与失败隔离）；不要顺手承诺 UI。**自建版本同样要回答这些，只是不必背着 pi 的历史包袱。**
- 原先那个「S 档约 15–25 文件、1.5–3k 行、5–9 提交」的数字是**为 pi 兼容子集做的估算，不能直接套到自建扩展上**；自建可简可繁，取决于下面还没定的边界。

### 还没回答、要拍板才能写详细设计（⛔ 未定案）

1. **给谁写、写什么**：v1 只想让我们自己（或公司同事）给 statve 加哪类能力？是「加一把工具」就够，还是要拦截模型 / 工具 / 审批、加斜杠命令、存扩展状态、画界面？**先列 2–3 个真实想要的扩展例子**，再反推接口。
2. **扩展是什么形态**：本地 TypeScript / JavaScript 文件（要一个加载器，像 pi 用 jiti）？只是应用里一处可注册的模块（内置扩展点）？还是外部进程说协议？三种成本、安全边界、可安装性完全不同。
3. **接入点要哪些（v1）**：工具注册 · `tool_call` 拦截（和我们四档审批、`destructiveHint` 谁先谁后）· `tool_result` 改写 · 上下文 / 提示词改写（**要碰红线 `lib/agent/index.ts`**）· 斜杠命令 · 状态持久化 · 用户界面（要不要对 Web UI 开放，会牵动前端与 demo 规则）——不可能一次全要，先选。
4. **钩子语义**：返回值、多条注册的先后、失败时怎么办（扩展抛错不能拖垮主流程，但权限类必须 fail closed）、取消信号怎么传、同一次 run 里动态注册的工具下一轮能否可见（C86 的教训在）。
5. **扩展寿命**：每请求重建？会话级宿主？进程级？`/reload`、重启、删会话时怎么处理。statve 现在是每请求组装工具与上下文（没有「活着的会话对象」）。
6. **信任与来源**：扩展从哪加载？谁可以装？装 = 可执行任意代码——要不要信任 / 白名单 / 用户确认？和 C80（配置页管理扩展）、C79（`/reload` 重新加载扩展）怎么接？
7. **和已有机制的边界**：和内置工具、MCP 工具（C1）、codemode 工具（C69）、skills（C8）有什么不同、会不会重复；不能出现第二个「模型可见清单」或第二条「审批入口」。

### 下一步

先答上面的 **1–3**（尤其是「真实的 2–3 个扩展例子」和「扩展是本地文件还是内置模块」），我据此写 **④ 详细设计 + ⑤ 验收**；两格齐了才把 C117 从 `7.3.2` 搬到 `7.3.1 当前在做` 开分支写代码。现在仍是 `7.3.2`、未定案，**还没有开始写实现**。

## 十五、2026-12-22 再定：能力面参照 pi 扩展，接口自己定

> 用户原话：**「具体可以参考 pi 的拓展 我们的内核和他很类似 拓展的作用可以完全参考他」**

### 这句回答了哪几个问题

- **「扩展能做什么」对齐 pi**：pi 文档 `packages/coding-agent/docs/extensions.md:11-19` 列的那张能力清单，就是我们自建扩展的参照目标——不是照抄 API，而是**扩展在整个产品里扮演的角色**照它来。
- **不要求接口兼容**：上一轮已定（不加载 pi 扩展文件、不实现 pi 的 `ExtensionAPI` 签名）。**扩展的「作用」对齐 ≠ API 兼容**：pi 的 `.ts` 插件不能因此原样加载进 statve。
- **为什么这套能套过来**：用户判断「我们的内核和他很类似」。确实我们是同一种骨架——`lib/agent/index.ts` 的循环、`ToolRegistry`、`AgentMessage`/`AgentEvent`/`SessionEntry`、`lib/commands`、`lib/skill`、`lib/mcp` 都有对应物；所以 pi 的「扩展插手点」能一一落到我们自己的接缝上（见下表）。

### pi 扩展的「作用」→ 我们这边大概落在哪（设计参考，不是定案）

| pi 扩展能做的事（`extensions.md` 的 Key capabilities） | statve 对应的现有接缝（候选落点） | 备注 |
|---|---|---|
| **给模型加工具**：`pi.registerTool(definition)` | `ToolRegistry.register`（`lib/tools/index.ts`）→ `liveDefinitions()` 活视图（C86：运行期注册下一轮就可见）；`prepareModelRequest` 是唯一装配点（`app/api/chat/_pipeline/request-view/index.ts`） | 要定我们的工具定义形状（参数 schema）、`annotations`（审批声明）、`guidelines`、与 MCP / codemode 工具的同列方式 |
| **拦截 / 改写工具调用**：`pi.on("tool_call")`（可 block / 改参数） | `beforeToolCall`（`lib/agent/index.ts` 给引擎的钩子）与 `lib/agent/tool-call/index.ts` 的 `runToolCall`——顶层调用与 codemode 嵌套共用这一个入口 | 要定和现有四档审批（`app/api/chat/_pipeline/approval/`）的**先后与权威**；嵌套调用是否也触发 |
| **改写工具结果**：`pi.on("tool_result")` | `runToolCall` / `executeApprovedTool` 的结果返回处；现在没有后置钩子 | 决定「包一层」还是在公共执行层加一步；哪些结果能改 |
| **上下文 / 提示词介入**：`context` / `before_agent_start` / `message_end` | 一次装配在 `prepareModelRequest`（`app/api/chat/_pipeline/request-view/index.ts`）；**循环内每轮改写要动 `lib/agent/index.ts`（红线）** | 先做「开始前改一次」还是也要「每轮改」——后者是红线流程 |
| **生命周期事件**：`session_start` / `turn_start` / `turn_end` / `message_*` / `tool_execution_*` / `agent_start` / `agent_end` 等 | 我们的 `AgentEvent`（`lib/types.ts:176-237`，12 种）与 pipeline 的 `onEvent` | 只借 pi 的「有这些观察点」；事件名字 / 载荷按我们的形状定；pi 有而我们没有的（provider 流、thinking level、树切换）不硬造 |
| **注册 `/命令`**：`pi.registerCommand(name, options)` | `lib/commands/`（`CommandSource` 现在只有 `"builtin" \| "skill"`）+ `app/api/chat/command`（执行）+ `app/api/chat/commands`（目录） | 要沿用同一条命令路，不另起一条 |
| **保存扩展自己的状态**：`pi.appendEntry(customType, data)` / 读会话 | 会话是线性 JSONL；`SessionEntry` 四元联合（`lib/types.ts:259-292`），读写/分页在 `lib/session/store`、`lib/session/read/*`、前端折叠 | 要新增一类「扩展条目」会牵动整条读取链；pi 的 `getTree` / `fork`（树 / 分支）在今天的线性会话里**没有对应物**（C18 砍了） |
| **用户交互**：`ctx.ui.select / confirm / input / editor / notify…` | 现有只有审批四档与 `ask_user_question` 两套专用机制，没有通用对话框协议 | 若要做：新 SSE 帧 + 前端组件 + 回答路由（AGENTS 11.8 先静态 demo）；`ctx.ui.custom()` 那种终端组件不搬 |
| **自定义渲染 / 主题** | 前端消息与工具卡的渲染在 `app/`（`run-store` / `run-fold` / `components`） | 可选；v1 可先不做（先沿用默认卡片） |
| **注册模型 provider**：`pi.registerProvider` / `setModel` | 只有 `TeachingModel` + `lib/deepseekModel`；多模型（C25）还没做 | 依赖 C25；不属于扩展第一版 |
| **注册 MCP server**：`pi.registerMcpServer` | 已有 `lib/mcp` host / manager 与 `~/.statve/mcp.json`（C1） | 可以作为后续接入点 |
| **扩展自己的事件总线**：`pi.events` | 无对应；需新做 | 可选 |
| **`exec` / flags / shortcuts** | 无对应（bash 工具走审批） | 不建议 v1 做；exec 还绕审批 |

- 上表的「落点」只说明**有这些接缝可以挂**，具体形状（接口名、参数、返回语义、生命周期）是 ④ 详细设计要写的。
- 这里列的 pi 能力**多于**之前说的 S 档。用户说的是「作用可以完全参考他」= **能力面的参照系是 pi 的扩展清单**，不等于「一个提交里把上表全做完」。**v1 先切哪几项、怎么分批，是接下来要定的**（尤其 UI、provider、MCP、会话树这些较重的）。
- **不变的红线**：凡是让扩展在「每轮循环里」介入上下文 / 消息 / 下一轮的，都会动 `lib/agent/index.ts` → 必须先精读 pi → 对比 → 展示 → 用户拍板 → 独立 commit。
- **不做的**：不追求兼容 pi 的 `ExtensionAPI` 类型、不承诺能运行 `.pi/extensions` 的现有文件、不搬 pi 的 41 个事件名 / 30 多个 API 签名。

### 仍待定（写详细设计前）

1. **v1 先切哪些**：从上面表里选——是把「加工具 + tool_call 拦截」先做出来（最小闭环），还是同时做命令 / 状态 / 观察事件 / 上下文介入 / UI？
2. **扩展的形态与加载**：本地 `.ts/.js` 文件目录（要加载器）？应用内可注册模块？外部进程？——「作用」定了，**形态还没定**。
3. **信任、寿命、`/reload` 与 C80**：仍是上一节第 5–7 条的问题，没有因为「参考 pi」而消失。
4. **接口命名与形状**：既然不兼容 pi，我们自己的 `defineExtension` / `ExtensionAPI` 长什么样，由详细设计定。

**下一步**：按上面这张表写 **④ 详细设计 + ⑤ 验收**（先定 v1 切哪几项、扩展是什么形态、挂哪几个接缝）；写完给用户 review。**现在仍是未定案，不开工。**

## 十六、后期打算：pi 插件 → 我们插件的转化脚本（2026-12-22 追记）

> 用户原话：**「后期我们会做 pi的插件 自动化改成我们的插件 可能会添加转化脚本」**

### 记在哪里

- 已作为 **C118** 入池（`7.3.4 工程优化待办（可选）`，不是现在就做）：`pi 插件 → statve 插件 的转化脚本（后期）`，前置是 C117 的自建扩展接口先定形。4 格齐全，详细设计 / 验收 `—`。
- 这一条**不改变 C117 已定的方向**：仍然不要求兼容 pi 的扩展文件 / `ExtensionAPI`；「转化」是以后把 pi 插件**改写成**我们的插件，不是让 statve 直接加载 pi 插件。

### 对 C117 接口设计的约束（现在就要考虑，但不用现在写脚本）

既然以后要做自动化转化，C117 定我们自己的扩展接口时，应把「**转化友好**」当作一条设计约束：

1. **留一张对照表**：pi 的每个能力 ↔ 我们的哪个 API / 事件。名字和语义**能对齐就对齐**（例如都叫 `on("tool_call")`、`registerTool`、`registerCommand`），不要为了「不一样」故意换名；只有我们的内核没有对应物时才另起（如会话树 / fork）。
2. **接口形状要规整、可枚举**：扩展入口仍是一段 TS 模块的默认导出函数、拿到一个 API 对象；能力都挂在明确的 `api.on(...)` / `api.registerTool(...)` 等入口上——机械改写（见下）最容易处理的形状。避免把能力藏在深层内部对象里。
3. **不支持的要能列出**：每个 pi 能力在我们这里有对应 / 完全不支持 / 语义不同——第三类要写清楚。将来转化脚本遇到它要**报出来 / 标 TODO**，不能静默改坏。
4. **转化测试素材**：pi 的 `examples/extensions/` 可当以后的样例库（70 个，54 个用 `ctx.ui`）；现在只需在心里记着，不用建测试。

> 这几条只是「让以后好转」，不要求 C117 把接口设计成 pi 的复制品；如果某个点为了转化方便而要牺牲我们自己的清晰度，应在详细设计里写明取舍。

### 「自动化改成我们的插件」可能长什么样（以后选，现在不写）

| 可能做法 | 是什么 | 代价 / 风险 |
|---|---|---|
| **源码改写脚本（codemod）** | 一个脚本读 pi 插件源码，把 import / 类型 / `pi.on(...)` 调用 / `registerTool` 的对象形状改写成我们的；输出是原生 statve 插件 | 要解析 TS / 处理动态用法；只能机械处理「有对应」的部分；改不全的要报清单 |
| **运行时适配层** | 提供一层「长得像 pi 的 API」去转调我们的扩展接口——插件几乎不用改源码 | 本质又回到做 pi 兼容层，且是「半兼容」（用户已经说不想强行兼容）；语义差一处就不安全。**不倾向**，只在「尽量少改公司旧插件」时才考虑 |
| **混合** | 脚本转常见部分，剩下人工处理 / 标不支持 | 比较现实；具体等脚本阶段再定 |

**现在不做**：不写转化脚本、不写 C118 的详细设计；只是让 C117 的详细设计里带一节「pi 对照 / 转化友好约束」。等到 C117 的接口定形、真要做转化时再展开。

## 十七、2026-12-22 开发成本评估（自建扩展）

> 用户问：**「帮我评估一下我们如果支持拓展的话 开发成本如何」**。
> 前提：按已定方向——**搭建 statve 自己的扩展机制，能力面参考 pi 的「作用」，接口自己定、不做 pi API 兼容**（也不加载 pi 插件文件）。
> ⚠️ 以下全部是**粗估**：没有原型、没有详细设计；只能当量级参考，不能当承诺。数字主要从「已有文件的规模 + 要碰的接缝数 + 和以往一批工作的对比」推出来。

### 先给结论

- **最小闭环**（能加载扩展 → 给模型加工具 → 在工具调用前拦一下）：粗估 **15–25 个文件、1,500–3,000 行（含测试）、5–9 个提交**。和之前估的「pi 兼容 S 档」同量级，约等于 C27 + C115 那批的 1/3（行数）。
- **pi 扩展的常见作用大部分都覆盖**（再加：改工具结果、观察生命周期、注册命令、存扩展状态、请求前注入）：累计约 **25–45 个文件、2,500–5,000 行、8–15 个提交**——一批中等偏大的工作，接近或超过 C27 + C115。
- **要把 pi 的作用面「完全对上」**（再加每轮改上下文 / 消息、Web 通用对话框、provider / MCP 注册、渲染器等）：**不是一个批次能完成的**，要拆成多个 plan；其中 provider 注册被 C25（多模型）挡着，UI 还按 AGENTS 11.8 得先出静态 demo。

**一句话**：不兼容 pi 省下的是「照它的类型 / 签名抄一遍 + 追它的版本」；**加载器、扩展宿主、生命周期、事件、审批接线、测试这些大头一样不少**。所以它仍是「一个子系统级的新功能」，不是顺手加个钩子。

### 量级参照（本仓库实际数字）

| 参照 | 规模 |
|---|---|
| C27 + C115（最近一批：刷新重连 + 长会话读取） | 73 个文件、+6,150 / −524 行、7 个提交 |
| C69 codemode（给工具加「脚本编排」一个入口） | 56 个文件、+4,753 / −425 行、17 个提交（`AGENTS.md` 记录） |
| pi 自己的扩展核心（loader + runner + types + index） | 约 5,120 行 TypeScript；整个 `coding-agent/src` 有 53 个文件引用扩展相关符号 |

### 三档拆解（这里的 A / B / C 是按「自建」能力面分的，和之前 pi 兼容的 S / M / L 不是同一套）

| 档 | 包含什么 | 粗估改动 | 粗估量级 |
|---|---|---|---|
| **A · 最小闭环**（建议 v1） | 自有扩展入口 + 加载（本地 TypeScript / JS 文件，`jiti` 或等价加载器）；扩展注册表 / 分发 / 失败隔离；**`registerTool`（加工具）**；**`tool_call`（拦下 / 改参数）**；扩展实例按会话存活；诊断（加载失败看得到）；一批单测 + 一个样例扩展 | `lib/extensions/` 新目录（约 6–10 个文件）+ `app/api/chat/_pipeline/{tools,request-view,index}.ts`、`route.ts`、`lib/tools` 等约 4–8 个接缝；合计 **15–25 个文件** | **约 1,500–3,000 行（含测试）、5–9 个提交** |
| **B · 常见作用大多覆盖** | A + `tool_result` 改工具结果；只读生命周期事件（`agent_start` / `agent_end` / `turn_start` / `turn_end` 等，从 `onEvent` 翻译）；**`registerCommand`**（扩展命令进 `/` 菜单、走同一条命令路由）；**扩展状态**（`appendEntry` 一类，新增 `SessionEntry` 类型 + 读取链跳过 / 展示）；**`before_agent_start` / 请求前注入**一次上下文或提示词 | 在 A 上再动 `lib/commands`（命令来源 + 路由 + 目录接口）、`lib/session`（条目 / 读取 / 前端折叠）、`app/api/chat/_pipeline/request-view`、前端命令 / 状态展示等：**再多 10–20 个文件** | **累计约 2,500–5,000 行、8–15 个提交**（一批中大的工作） |
| **C · 实现对 pi 作用面的全面覆盖** | B + **每轮的 `context` / `message_end` 改写**（要动 `lib/agent/index.ts` 红线——现在引擎只有 `beforeToolCall` 一个外接点）；**`ctx.ui` 的通用 Web 对话框**（select / confirm / input / editor / notify，新 SSE 帧 + 组件 + 回答路由 + 取消 / 刷新恢复）；`registerProvider` / `setModel`（**依赖 C25 多模型**，现在只有 `TeachingModel` + deepseek）；`registerMcpServer` 运行时注册；自定义渲染 / 主题等 | 要拆成**多个批次**：红线改造一批、UI 桥一批、provider / MCP / 渲染各一批（或明确不做） | **5,000 行以上、跨多个子系统**，不是一个 C117 批次能收口；不能按一个数字估 |

> 表里的「行数」把新代码 + 测试大致一起算；「文件数」含新建与修改。方差很大——尤其测试多少、以及接口形状定得多细。

### A 档的钱主要花在哪（知道可以省哪里）

1. **新扩展宿主本身**（新增 `lib/extensions/`）：我们自己的扩展类型（入口函数拿到一个 `api` 对象）、本地加载与目录发现、注册表、事件分发、错误隔离、诊断、单元测试——这是全新子系统，约 6–10 个文件、大几百到一千多行。
2. **工具接入（`registerTool`）**：把我们的扩展工具定义变成现有 `RegisteredTool`，接进唯一的装配点 `prepareModelRequest`（观察页 `GET /api/request` 也得看到同一份），并考虑 `guidelines`、审批声明（`annotations`）、与 MCP / codemode 工具同列——约 3–6 个文件的改动 + 测试。
3. **`tool_call` 拦截与审批接线**：挂在现有 `beforeToolCall` 外面，但要定清楚「扩展先还是审批先」「扩展 block 后还问不问人」「改参数后的危险判定按哪份」「codemode 嵌套调用要不要触发」——代码可能不多，**语义要想透**（这也是最容易返工的地方）。
4. **扩展实例的寿命**：statve 现在是**每请求重新组装**（没有活着的会话对象）。要让扩展工厂只调一次、闭包里的状态能活，需要会话级的扩展宿主（`Map<sessionId, …>` 之类）并处理重启 / 删会话 / `/reload`。估算假设按「会话级」算；若只做每请求重建，能省一点代码但扩展会每句话「失忆」——不建议。
5. **测试与验证**：扩展是给外部写作者的接口，边界用例多（加载失败、handler 抛错、重名工具、与审批冲突、取消…）。按这个仓库「先写单测」的节奏，这部分不可省。

**可以省的地方**：如果不做「用户自己写文件加载」而是只做**应用内可注册的内置模块**（不引入 `jiti`、不读用户目录、不处理信任），A 档能再少 3–5 个文件、几百行；但那就不是 pi 那种「插件」的形态了。**「加一个只读工具」的 demo 可以很小，但不代表扩展机制小。**

### B 档新增的每一块大概多少钱

| 新能力 | 要碰的地方 | 粗估 |
|---|---|---|
| `tool_result` 改结果 | `lib/agent/tool-call` 的结果返回处 / 包一层工具 | 小（1–3 文件、几十到上百行） |
| 只读生命周期事件 | pipeline 的 `onEvent` 翻译到扩展 handler；若要 **await / 保序** 可能要动引擎（红线） | 中；同步观察偏小，await 语义变红线 |
| `registerCommand` 扩展命令 | `lib/commands`（`CommandSource` 现在只有 builtin / skill）+ `app/api/chat/command` + `app/api/chat/commands` + 前端命令菜单 | 中（3–5 文件） |
| 扩展状态 `appendEntry` | `SessionEntry` 四元联合加一种 → 存储、读取 / 分页、前端折叠、统计全都要过一遍（`lib/types.ts:259-292`、`lib/session/read/*`） | 中偏大（5–8 文件） |
| 请求前上下文 / 提示词注入一次 | `prepareModelRequest`（C87 唯一装配点）+ `runAgentLoop` 用的是这份 context | 中（1–3 文件；不碰每轮循环） |
| 扩展实例寿命 / `/reload` | 见 A 第 4 点；C79 的 reload 登记表可加一项 | 中偏小 |

### C 档为什么不能按一个批次算

- **红线**：每轮改上下文 / 改消息，要往 `lib/agent/index.ts` 的循环里加钩子；按 AGENTS 要求先精读 pi → 对比 → 展示 → 用户拍板 → 独立 commit。不只是加代码，还有一次「内核改动」的评审。
- **UI 是另一个子系统**：通用对话框 = 新 SSE 帧 + 前端组件 + 回答路由 + 取消 / 超时 / 刷新恢复；现在只有审批四档与 `ask_user_question` 两套专用机制。按 11.8 先出静态 demo，本身就是一条独立工作线。
- **我们缺的前置**：provider 注册要等 C25（多模型）；pi 的会话树 / fork 对应能力我们没有（C18 砍了线性会话）；TUI 的 `ctx.ui.custom()` 在 Web 没对应物。
- **所以「作用完全参考 pi」在规划上应理解成：能力清单是参照，不是 v1 一次交付**。先切 A，再按价值挑 B 里的几块，C 的部分拆成独立 plan。

### 没算进去的

- C118（以后 pi 插件 → 我们插件的转化脚本）——没算；
- C80（配置页里管理扩展）和 C79（`/reload` 支持扩展）——已有自己的 plan，不算在本估算里（但 A 需要先把「扩展从哪加载」定下来）；
- 用户 UI 的静态 demo、真机验收；以及首次用 `jiti` 在 Next.js 生产构建里加载用户目录 `.ts` 的**未知数**（没验证过；若需换成别的加载方式，成本会变）；
- 依赖 `jiti`（pi 用 2.7.0）之类的 npm 包在离线内网的打包成本。

### 建议的下一步

**先按 A 档做第一批**：范围钉死为「本地扩展加载 + `registerTool` + `tool_call` 拦截 + 会话级实例 + 失败隔离 + 单测 + 一个样例扩展」，**不碰 `lib/agent/index.ts`**（走现有 `beforeToolCall`）。选 A 的原因：① 它是能验证「扩展这套写法在我们内核里成立」的最小闭环；② 不用一开始就进红线；③ 做出来后可拿一个真实扩展示例（如「只读的 code review 工具」或「保护某些路径的 tool_call 拦截器」）给用户人眼看。

在写详细设计之前还要定 3 件事：**① 扩展是什么形态 / 从哪加载（本地 TS 目录？配置在哪？）；② v1 的接入点就按 A 吗（还是把命令 / 状态也塞进第一批）；③ 信任与生命周期（谁能装、`/reload` 怎么办）**。这三件定了，我就能把 ④ 详细设计 + ⑤ 验收写成可执行的工单。

## 十八、「兼容了工作量差别也没那么大」——对一半（2026-12-22 追问）

> 用户问：**「也就是说 我们兼容了 其实工作量差别也没那么大」**

### 对的一半：在「最小闭环」这一档，差距确实很小

- 之前估的 **pi 兼容 S 档**（15–25 个文件、1,500–3,000 行、5–9 个提交）和现在估的 **自建 A 档**（同样的 15–25 个文件、1,500–3,000 行、5–9 个提交）——**同一个量级**。这不是巧合：钱主要花在**扩展宿主、加载器、生命周期、工具注册接线、审批顺序、测试**上，这些不管 API 叫 `pi.registerTool` 还是我们的名字，都得做。
- 所以「不兼容 pi」并没有把一个「大功能」变成「小改动」。省下的只是照抄它的类型 / 签名、以及追它版本的那部分。

### 不对的一半：「兼容」如果指「现成 pi 扩展原样能跑」，那是另一个数量级

- 最小闭环只覆盖「加工具 + `tool_call` 拦一下」；真实 pi 扩展还会用 `ctx.ui` 对话框、`ctx.sessionManager`、`ctx.ui.custom`、`registerCommand`、`appendEntry`、`registerProvider`、`registerMcpServer`、各种生命周期事件……要把这些全对上，才是之前写的 **L 档 / 现在写的 C 档**：41 个事件名、30 多个方法、`ctx` 的语义、模块别名（`@earendil-works/pi-coding-agent`、`typebox` 等）、事件先后顺序、UI 桥——**要动多个子系统，不是一个批次**。
- 其中有些我们根本没有对应物：`getTree` / `fork`（会话树 C18 砍了）、`registerProvider`（多模型 C25 没做）、TUI 的 `ctx.ui.custom()`（Web 没对应）；公司那种基于 pi-web 的扩展还可能用 `pi.events` 的 `pi-web/v1/*` 协议（见第十一节）。
- 「兼容」是**对外承诺**：一旦说出口，验收就变成「别人的 pi 插件不改也能用」，要追 pi 的升级、每个新插件都可能带新缺口；「自建」则是我们自己定能力面、自己划界。
- 还有一个便宜的中间点：**把我们的 API 按 pi 的风格设计**（名字、语义、事件名能对齐就对），但**不承诺能加载 pi 的 `.ts` 文件**。这样以后写 C118 转化脚本、或真需要时加兼容适配层，边际成本最低；因为「像 pi」不花钱，贵的是 pi 的全部语义和运行时。

### 结论

- 如果你说的是「我们按 pi 的样子做一套自己的扩展，第一批只做加工具 / 拦工具」——**对，和强行兼容基本同价**。
- 如果你说的是「让现成的 pi 扩展原样能用」——**不划算、也不只是代码量的问题**：要补 pi 的全部作用面 + 我们没有的前置 + 持续维护。
- 所以之前定的方向不必改；但设计 A 时**直接沿用 pi 的命名与语义**（`registerTool` / `tool_call` / `tool_result` …）是没坏处的，为 C118 留好路。
