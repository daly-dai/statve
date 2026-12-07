# C86 · `tool_search` 激活不生效：三方案对比

> 一句话：**`tool_search` 说"下一轮就能调用"，但同一次对话的下一轮逐把调用全是 `Tool not found`。**
> 结果 = MCP 连上了、工具搜到了、却一次都用不上 —— 模型只能退回抓网页。

## ① 需求

> 池子行原文：
>
> | C86 | **`tool_search` 的激活在「同一次 run 内」不生效**：搜到工具后逐把调用全是 `Tool not found`，模型只能退回抓网页 | 2026-12-03 真机（会话 `s_2026-12-03T08-49-15-191Z_qmcbpg`） | `doc/plan/c86-tool-search-activation.md` | 见 ⑤ | 未开始 |

一句话：**渐进披露（deferred 档）必须做到"搜到就能当场用"，否则这个档位等于不可用。**

## ② 依据

### 2.1 真机证据（一手 · 2026-12-03，会话 `s_2026-12-03T08-49-15-191Z_qmcbpg`）

| 消息 | 事件 | 结果 |
|---|---|---|
| #1 | 用户：「周六去东京，天气怎么样，穿什么」 | — |
| #2-3 | 模型调 `tool_search` | ✅ 返回 weather 的 6 把工具，正文写着「都能直接调用，**从下一轮开始**出现在工具列表里」 |
| #4-5 | 调 `mcp__weather__search_location` / `get_forecast` | ❌ **`Tool not found`** |
| #6-7 | 再试 `get_current_conditions` | ❌ `Tool not found` |
| #8-9 | 调 `mcp_status` 自查 | ✅「weather 已连上 · 6 把工具」 |
| #10-11 | 再试 `get_weather_summary` | ❌ `Tool not found` → 退回 `web_fetch` 抓 wttr.in |
| #12-13 | 抓日本气象厅 JMA 官方 JSON | 用**网页数据**作答 |

⇒ **数据是对的，MCP 一次都没真用上。** 用户原话：「现在的 mcp 明显是有问题的 用都用不了」。

### 2.2 为什么"同一轮内"不通（代码路径，已核）

```
HTTP 请求进来
  ├─ 建 ToolRegistry（内部 Map）
  ├─ 注册内置工具 + 这一代 MCP 工具（direct + 从 messages 重放的已激活）
  └─ toolRegistry.definitions()      → 生成【新数组快照】交给引擎
        │
        └─ 引擎每一轮：
             model.complete({ tools: options.tools })   ← 同一个快照（死）
             toolRegistry.execute(name, args)           ← 查活 Map（活）
```

- `app/api/chat/_pipeline/index.ts:190`：`tools: toolRegistry.definitions()` —— **只算一次**；
- `lib/tools/index.ts:54`：`definitions()` 每次**新造数组**；
- 引擎 `lib/agent/index.ts:219` 每轮读 `options.tools`，但读到的还是那个快照；
- 执行走 `options.toolRegistry.execute(...)` —— 查的是**活的 Map**。

`tool_search` 的激活只做了一件事：往结果文本里写 `[activated: a, b, c]`，**等下一次请求**由 `toolsForRequest(messages)` 重放。所以：

- **跨请求**：有效（再发一条消息就能调）；
- **同一次 run 内**：无效 ⇒ 真机上的表现。

### 2.3 为什么单测没抓到

单测的封口（seam）是 `toolsForRequest(messages)` / `tool-search` 的文本 —— 两者都在**跨请求**这一侧。
"同一次 run 内 tool_search 之后的下一轮"落在**引擎的循环里**，不属于任何一个已有单测的接缝。

⚠️ 这是同一个坑的第三次：**测了函数，没测"它在真实时序里的位置"。**

### 2.4 pi 怎么做（一手源码）

`pi-coding-agent/dist/extensions/tool-search/tool.js` 文件头：

> `tool_search` searches tools that are not declared to the model (`codemode` and `deferred` exposure) and **loads the matches, so they are declared for the next model call**. Loading goes through **the active tool set**, so it is recorded in the transcript like any other tool change and survives `/tree`, resume, and fork on that branch.

⇒ pi 的引擎持有一个**活跃工具集（active tool set）**，`tool_search` 往里面加东西，**下一次模型调用就能看到**，并且这个变化**进 transcript**（所以 resume / fork 之后还在）。

### 2.5 三档事实（别混淆）

`pi-coding-agent/dist/extensions/mcp/index.js`：`exposureOf()` = `entry.config.exposure ?? "codemode"`。

| 档 | 模型看到 | 我们的现状 |
|---|---|---|
| `direct` | 工具直接平铺 | ✅ 已实现 |
| `deferred` | 只看到 `tool_search`，搜到才给 | ✅ 已实现（**本项的 bug 在它身上**） |
| `codemode` | 只看到一把"跑脚本"的工具，脚本里 `searchTools()` 拿工具再调 | ❌ 未实现（会明确报"没实现"） |

⇒ **pi 的默认档是 codemode，但它保留 deferred**（工具少时用脚本反而绕）。所以"pi 都 codemode 了"**不等于** deferred 可以不管。

## ③ 原状态格存档

新项（2026-12-03 由 C1 的 deferred 档真机暴露出来），无旧状态位。

## ④ 详细设计（三方案）

### 4.1 方案 A1 —— 闭包 + 活视图（**不碰引擎**）

**思路**：`tool_search` 命中时，把**真工具**通过一个闭包回调交出去，当场注册进这一代的注册表；同时让注册表对外提供一份**同一个数组实例**的定义视图，于是引擎下一轮读到的就是"变长后的"那份。

> 术语：**闭包**（closure）= 工厂函数把它需要的依赖（这里是一个 `register` 回调）关在自己的作用域里，调用方不必知道注册表是哪个类的实例。
> **活视图**（live view）= 同一个数组对象，往里面 push 之后所有持有这个引用的人都看得见。

改动点：

| 文件 | 改什么 | 为什么 |
|---|---|---|
| `lib/tools/index.ts` | 注册表内维护 `view: ToolDefinition[]`（`register` 时原地 push / 同名替换）；新增 `liveDefinitions(): ToolDefinition[]`；`definitions()` 保留为**快照**（`view` 的浅拷贝） | 引擎要看到"涨了"；接口/日志要冻结的快照 |
| `lib/tools/tool-search/index.ts` | `ToolSearchOptions` 加 `activate?: (names) => void` 与 `parametersOf?: (name) => schema`；命中时调用前者，正文里补一行「参数：…」 | ① 当场注册 ② 模型不用猜参数名 |
| `lib/mcp/runtime/index.ts` | `toolsForRequest(messages, { onActivate })`；把真 `deferredTools` 的 `parameters` 做成 Map 交给 tool_search | 它以前只拿到索引（name/description/server），**没有真身** |
| `app/api/chat/_pipeline/index.ts` | 传 `onActivate: (tool) => toolRegistry.register(tool)`；`definitions()` → `liveDefinitions()` | 把注册表接进去；把活视图交给引擎 |
| 测试 | ① 同一 run 内"搜完就能调" ② `liveDefinitions` 是同一实例 ③ `activate` 只在命中时调 ④ 参数行只出现在按关键词检索里 | 补上 2.3 说的那个空白接缝 |

数据流：

```
tool_search.execute()
   ├─ 命中 N 把 → activate(names)
   │     └─ runtime 找到真工具 → onActivate(tool) → registry.register(tool)
   │           └─ view.push(definition)     ← 同一个数组，原地变长
   └─ 正文带上「名字 · 描述 · 参数」
下一轮 model.complete({ tools: options.tools })  ← 还是那个引用，现在包含新工具
下一轮 tool 调用 → registry.execute(name) ✓
```

**代价（必须写进代码注释）**：这依赖一个**隐式契约** —— 引擎每一轮都读 `options.tools` 这个引用。
谁把引用提到循环外、或让 `liveDefinitions()` 每次返回新数组，这个能力就**静默失效**（症状又是"搜到了、调不通"，而且不报错）。
缓解：在 `lib/tools/index.ts` 的 `view` 和 `_pipeline` 的传参处各写一句"别改成快照"。

**已知边界**：运行期注册的工具，它的 `guidelines`（工具专属规矩）**进不了当次系统提示词**（`guidelines()` 是请求开始收集的）。
今天**无害** —— MCP 工具不声明 `guidelines`（`lib/mcp/tools/index.ts` 的 `buildTool` 不设这个字段）。但将来有人给 MCP 工具加规矩，就会得到"看起来正常、规矩没生效"的谜，所以这条要写在注释里。

### 4.2 方案 B —— 引擎持"活跃工具集"（对齐 pi，**碰红线**）

**思路**：把"每轮要发给模型的工具"从**数组**改成**取数函数**，引擎每轮现算。

| 文件 | 改什么 |
|---|---|
| `lib/agent/index.ts` ⚠️**红线** | `RunAgentLoopOptions.tools: ToolDefinition[]` → `getTools: () => ToolDefinition[]`（或直接传 registry），循环里 `tools: options.getTools()` |
| `app/api/chat/_pipeline/index.ts` | 传 `getTools: () => toolRegistry.definitions()` |
| `lib/agent/index.test.ts` | 7 处调用点改形状 |

**收益**：契约**写明**了 —— 谁都看得出"每轮要重算"，不存在隐式依赖。
**代价**：`lib/agent/index.ts` 是引擎红线（`AGENTS.md` 第 0 条），必须走"精读 pi → 对比 → 展示结论 → 用户拍板"，并且**独立一个 commit**。
**与 pi 的差异**：pi 连"工具集变了"这件事都写进 transcript（resume/fork 之后还在）；我们即便改成 B，也只有内存里的活视图，靠 `[activated: …]` 重放补足跨请求 —— 这一点今天已经成立，不算缺口。

### 4.3 方案 C —— 直接换 `codemode`（**不推荐这次做**）

**思路**：把默认档换成 pi 的默认档 —— 模型只看到一把"跑脚本"的工具，脚本里 `searchTools()` 拿到工具再调用。

**为什么不这次做**：是个**大件**（沙箱里跑 JS + 工具在脚本内调用 + 结果回落 + 错误传播），规模比 A1 大一个数量级；而且**它替代不了本项** —— `deferred` 仍是可配档（pi 保留它），这个 bug 依然存在。

⇒ 建议单独立项，**不进这一批**。

### 4.4 对比与推荐

| | A1 | B | C |
|---|---|---|---|
| 模型下一轮能看到新工具 | ✅ | ✅ | 不适用 |
| 碰红线（`lib/agent`） | ❌ 不碰 | ⚠️ 碰 | ❌ |
| 契约是否写明 | ❌ 隐式（靠注释守） | ✅ 显式 | — |
| 工作量 | ~4 文件 / ~60 行 + 测试 | 同上 + 红线流程（pi 对照） | 一个数量级 |
| 修完之后 deferred 档可用 | ✅ | ✅ | 需先修 deferred 或换默认 |

**推荐 A1**：收益与 B 相同，代价是"一句注释守一个隐式契约"；把 B 记为独立项（"引擎的活跃工具集"），等下次真要动内核（比如做 codemode）时顺手做。

### 4.5 明确不做

- 不改提示词（工具定义不在提示词里，`C34` 定的）。
- 不改审批链（`C86` 与"要不要问人"无关）。
- 不给 `tool_search` 加"分页 / 按类别过滤"等新能力（先修 bug）。

### 4.6 风险与缓解

| 风险 | 缓解 |
|---|---|
| 活视图被改成快照 ⇒ 静默失效 | 注释 + 单测（"同一实例 + 原地变长"） |
| 参数行让 `tool_search` 结果变长 | 只在**按关键词检索**（≤8 条）时给；按 server 列举（可能 200 条）不给 —— 沿用 2.1 里的算术 |
| provider 不接受"调用未在 tools 里的工具" | 今天已证伪：模型调了 6 次未声明的名字，provider 没拒绝，是我们引擎拒的。若将来换模型出现拒绝，A1 的活视图正好补上（下一轮就在 tools 里） |

## ⑤ 验收

### 单测

1. `ToolRegistry.liveDefinitions()`：**同一实例**，`register` 之后原地变长；`definitions()` 拿到的快照不受影响
2. 同名重复注册是**替换**（不出现两份定义）
3. `tool_search` 命中 ⇒ `activate` 收到命中名字；**落空时不调用**
4. 按 server 列举同样会 `activate`
5. 给了 `parametersOf` ⇒ 结果含「参数：name: type（必填）· …」；按 server 列举**不含**参数行
6. `runtime.toolsForRequest(messages, { onActivate })` ⇒ 执行 `tool_search` 后 `onActivate` 收到**真工具**（含 `execute`）

### 真机（一条会话走完，不靠第二条消息补救）

1. **新建**会话（`messages` 里没有 `[activated: …]`）问：「周六去东京天气怎么样」
2. 轨迹里应出现：`tool_search` → `mcp__weather__get_forecast`（**成功返回**）→ 回答基于 MCP 数据
3. **不允许**出现 `Tool not found`；也不应该退回 `web_fetch` 抓网页
4. 同一会话再问一次 ⇒ 仍然正常（不是"只能第一次"）
5. 数据根恢复原样、无残留子进程

### 回归

- 全部既有测试绿、`tsc` 0、`eslint` 0
- `direct` 档行为不变（那 6 把不该因此变成"每次都在列表里"）

## ⑥ ⚠️ 缺什么才能定案

**已定案（2026-12-04 用户拍）**：**A1** —— 闭包 + 活视图，不碰引擎。
两条硬约束同时生效：① `lib/tools/index.ts` 的 `view` 上写明"这是活视图，别改成快照"；② 一条单测钉住"同一实例 + 原地变长"（契约破了下一次跑测试就红）。

**B 已转入池子**（独立项「引擎持活跃工具集」），等下次真要动内核（做 codemode 或需要运行期增删工具）时顺手做；A1 的注释与测试就是那次的迁移说明。
**C（codemode）** 已由用户拍板要做，详案见 `doc/plan/c69-mcp-tool-overload.md`（④ 骨架 + ⑤ 验收已写，沙箱选型待拍）。

不受本项影响的已知遗留（列出来避免混进来）：C83（删批准门）、C84（AI 写配置）、C85（命令结果区块）、C87（请求观察页面）。

## ⑦ 实测结果（2026-12-07 收口）

### 7.1 一条要诚实记的事：代码 12-04 就进来了，池子没同步

`8a4b0ad`（2026-12-04，提交信息写的是「让 MCP 真的能用 —— `mcp_status` 工具（C82）+ `tool_search` **命中即注册**（C86）」）
已经把 4.1 的四处改动**全部落到 main 上**，连 ⑥ 那两条硬约束也满足：

- `lib/tools/index.ts` 有 `view` + 那段"别改成快照"的注释；
- `lib/tools/index.test.ts` 有那条「⭐ `liveDefinitions()` 是**同一个数组实例**，register 之后原地变长」。

**但当时只交了代码，没交验收**：⑤ 的真机一条没跑，池子那格还写着 `未开始`。
⇒ 教训（记在这里，免得再犯）：**代码 commit ≠ 交付**，中间还差"真机 + 实测结果"这一段，
而这一段没有任何检查器能替我校验 —— `check-plan.mjs` 查的是形状 / 值域 / 引用，
**查不了"这一行说的是不是真的"**。（这也是为什么 11.5 把收尾单列成 ⑧。）

### 7.2 ⭐ 补上的那道缝：**run 级**测试（2.3 说的空白）

`lib/agent/index.test.ts` 新增 3 条（原来 13 条 → 16 条）：

| 用例 | 断言的是「**模型那一轮收到了什么**」 |
|---|---|
| ⭐ 命中的工具 → 下一轮看得见，也当场调得通 | 第 1 轮 `tools` = 只有 `tool_search`；第 2 轮**含**被激活的工具；且它真的执行了（`isError` 两条都是 `false`） |
| 反证①：只报「能调」却不注册（C86 之前的形状） | 下一轮调用是 `Tool not found` —— **真机 2026-12-03 的原样复现** |
| 反证②：交给引擎的是 `definitions()` 快照 | 下一轮模型**看不见**新工具（但执行仍然通 —— "看不见" ≠ "调不通"，这正是只测执行拦不住它的原因） |

**一个当场踩到的坑（写进用例注释了）**：`input.tools` 是**同一个活数组**。
如果跑完之后再去读 `model.calls[0].tools`，看到的是"**后来长出来的**"工具 ——
断言会**假绿**。所以三条用例都是**每轮当场**把名字抄一份。

**变异检验**（做法同 C43）：把 `liveDefinitions()` 临时改成 `return this.view.map(…)`（返回拷贝），
正面用例当场红在 `expected [ 'tool_search' ] to include 'mcp__fs__read_file'` ⇒ 这条测试真的钉得住契约，不是摆设。改回后重新全绿。

### 7.3 真机（⑤ 的 1–4，一条新会话走完）

环境：dev server `:3000`（用户先前起的）· 真模型 `deepseek-v4-flash` · `~/.statve/mcp.json` 里的 `weather`
（`exposure` 缺省 = `deferred`，正好是本项出问题的那一档）· 审批模式临时切 `bypass`（跑完还原 `suggest`）。

| 步 | 观察 | 结果 |
|---|---|---|
| 1 | 新建会话（`messages` 里没有 `[activated: …]`），问「周六去东京天气怎么样，穿什么？用 weather 的工具查，不要 web_fetch」 | ✅ |
| 2 | `tool_search` 返回 6 把 + `[activated: …]` | ✅ |
| 2b | 紧接着**同一轮**调 `mcp__weather__get_forecast` → 再调 `get_current_conditions` → 又一次 `get_forecast`（逐小时） | ✅ 三次全**成功返回**真预报数据 |
| 3 | 全程 `Tool not found` 出现 **0 次**；`web_fetch` **没有执行**（它的 4 次出现全在"用户消息原文"和"工具定义清单"里） | ✅ |
| 4 | 同一会话再问「那周日呢？」⇒ 直接调 `mcp__weather__get_forecast`（**不用再搜**，激活从 `messages` 重放），0 次 `Tool not found` | ✅ |
| 5 | 会话已删、审批模式已还原；**没动过任何 MCP 配置**，所以没有"测试专用进程"可残留。⚠️ 进程枚举这一条**没核成**：沙箱拒绝 `tasklist` / `Get-CimInstance`（Access denied）⇒ 不写成"已确认无残留" | ⚠️ 部分 |

最终回答是基于 MCP 数据的（周六 12/12 的逐日预报 + 穿什么），不是网页抓的。

### 7.4 回归

`tsc --noEmit` 0 · 全量单测 **86 文件 / 1223 条通过**（2 skipped）· `git diff` 只有 `lib/agent/index.test.ts`
（未碰红线 `lib/agent/index.ts`）· `direct` 档的开关没动，行为不变（`lib/mcp/runtime/index.test.ts` 覆盖）。
