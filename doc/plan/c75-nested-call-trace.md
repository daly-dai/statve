# C75 编排型调用的轨迹可见性（预研与收口记录）

> 预研日期：2026-12-23（工作区快照 `d01102c`）。  
> **终态：✅ 已完成（随 C69 于 2026-12-17 交付）；2026-12-23 用户拍板“甲”并确认销账。** 本次预研未改功能代码，只核对既有交付并补齐记录、搬运池子状态。当前唯一生产者 Code Mode 的嵌套调用轨迹已在 C69 同批落地；以后 C3 / 新编排工具仍必须继承同一事件契约并重新验收，不能把这次收口理解为“任意深度以后自动可见”。

## 一、需求（池子行原话）

> 当工具**内部再调工具**时（codemode / 子智能体 / 未来的编排工具），那些嵌套调用要能在轨迹里看见。  
> 触发：做 codemode 或 C3（子智能体）时必须同一批做。轨迹视图要能折叠展示嵌套。

`PLAN.md` 的 C75 行仍写着“今天引擎只在模型直接调用时发事件”，但那是 2026-12-16 入池时的现状描述；2026-12-17 的 C69 已把这层补上。以下全部以当前源码、提交和测试为准。

## 二、已落地的实现

### 1. 事件：嵌套调用从黑箱变成可追踪的两条记录

- `lib/agent/index.ts:207-216`：每次顶层工具调用创建一个子调用处理器，传父 `toolCallId`、共享的 `beforeToolCall`、同一个 `emit`。
- `lib/agent/tool-call/index.ts:185-242`：`createNestedToolCallRunner`。
  - 子 id 为 `${父 id}#序号`（`:193-200`），序号是每个父调用自己的局部计数器。
  - 嵌套工具开始与结束分别发 `tool_execution_start` / `tool_execution_end`，都带 `parentToolCallId`（`:203-209`、`:232-239`）。
  - 嵌套审批发 `tool_permission`，同样带 `parentToolCallId`（`:217-228`）。
  - 执行仍走同一个 `runToolCall`（`:211-230`），因此审批、改写、隐藏工具闸门、错误包装没有第二套路径。
- `lib/types.ts:219-245`：三种工具事件都增加可选 `parentToolCallId`；顶层事件没有这个字段。
- `lib/agent/index.ts:255-261`：只有顶层工具的结果进入模型消息与上下文；嵌套调用结果回给脚本，不进消息历史。这是 C69 已拍的行为，不是漏记。

### 2. 折叠：失败定位与搜索都认识父子关系

- `app/lib/trace-steps/index.ts:358-369`：由事件的 `parentToolCallId` 找到父工具记录，把子记录挂上 `parentId`。
- 同文件 `:431-438`：`parentRecordId` 只查当前 run 正在打开的父工具；父工具还没结束时子调用先到，符合真实事件顺序。
- `app/lib/trace-layout/index.ts:204-223`：`buildForest` 把子记录挂到父记录下、不占顶层行；只认排在前面的父记录，坏数据里的环不会吃光整棵树。
- 同文件 `:227-240`：只看错误时保留出错记录的所有祖先；`:247-285`：搜索命中子调用时保留祖先和后代，不会凭空丢掉上下文。

### 3. 界面：默认展开，可折叠，带名字/参数/成败/耗时

- `app/components/trace-viewer/index.tsx:47`：`collapsedIds` 初始为空 ⇒ 默认展开；`:266-278` 在定位到子记录时展开所有祖先。
- `app/components/trace-list/index.tsx:136-176`：有子调用时显示折叠箭头，子层用缩进容器渲染。
- 同文件 `:188-205`：子工具按 `#1`、`#2` 编号；审批信号等非工具子记录用原类别名，不占工具序号。
- 检查器接收直接子记录，可具体查看子调用或审批信号（`trace-viewer/index.tsx:61-64`、`:222-227`）。

### 4. 落盘与读取：不是只在内存里看一眼

- `app/api/chat/_pipeline/index.ts:199-200`：引擎的每个事件直接交给 `recorder.record(event)` 落盘，嵌套事件也走同一条路。
- `app/api/traces/_lib/session-view/index.ts:64-73`：按 run 折叠后再合并，父子记录的关系不会因分批折叠丢失。
- 定向测试覆盖了从事件到记录、树、列表、检查器的各层。

## 三、验收核对（C69 验收第 19 条）

| C69 已拍要求 | 当前证据 | 结果 |
|---|---|---|
| 每次脚本内部工具调用都有对应 start / end 事件 | `tool-call/index.ts:203-239`；`lib/agent/index.test.ts` 嵌套用例 | ✅ |
| 子 id 形如 `父#序号`、事件带 `parentToolCallId` | `tool-call/index.ts:196-208`、`:232-239` | ✅ |
| 走同一审批 / 错误包装 / 重写拦截 | `tool-call/index.ts:211-230`；`lib/agent/index.test.ts` 拦截/改写嵌套用例 | ✅ |
| 审批挂起能按子 id 清理，信号也进轨迹 | C69 提交 `22a09be`、`3c655ca`；`trace-viewer/index.test.tsx` 的 `call_a#1` + 审批拦截用例 | ✅ |
| 轨迹按父子关系折叠展示，显示名字/成败/耗时 | `trace-steps`、`trace-layout`、`trace-list`；对应纯函数 + JSX 测试 | ✅ |
| 嵌套调用只发事件、不进消息历史 | `lib/agent/index.ts:255-261`；`lib/agent/index.test.ts` 的 `parentToolCallId` 事件过滤断言 | ✅ |

**实际跑过的验证**（2026-12-23，完整权限下的 Vitest，因为受限沙箱里 Vite 启动子进程会 EPERM）：

```text
node node_modules/vitest/vitest.mjs run \
  lib/agent/index.test.ts \
  lib/agent/tool-call/index.test.ts \
  app/lib/trace-steps/index.test.ts \
  app/lib/trace-layout/index.test.ts \
  app/components/trace-viewer/index.test.tsx \
  app/api/traces/_lib/session-view/index.test.ts \
  --pool=threads

6 files passed；80 tests passed
```

相关提交都在 2026-12-17：

- `22a09be` — 抽出公共工具调用流水线
- `3c655ca` — 轨迹记录记住嵌套父记录
- `8de62c6` — 轨迹布局按父子关系分组
- `325ffae` — 轨迹视图折叠展示嵌套调用

另有 [C69 的交付记录](c69-mcp-tool-overload.md) 里的真实 weather MCP 冒烟：两个并发嵌套调用各有 start / end，`call_weather#1`、`call_weather#2` 的 `parentToolCallId` 正确；用户当场确认“满足预期”。所以这不是“只有设计、没有真跑过”。

## 四、预研发现的边界（不是 C75 漏做的主需求）

### 1. 当前只支持一层，不递归

`tool-call/index.ts:211-230` 在嵌套调用里不再把 `nestedToolCall` 下传；`:49-52` 的注释也写明目的：避免无界递归。因此今天的树是 `顶层 codemode → 内部工具`，不是任意深度。原需求提到的“子智能体或未来编排工具”的生产者还没出现，不能把当前实现说成“以后自动都看得见”。

**要求留痕**：将来做 C3 或新的编排工具时，必须沿用这套事件契约（复用 start/end + permission + parentToolCallId），并重新验收嵌套层，不得因为 C75 已收口就默认新生产者自带可见性。

### 2. 嵌套“耗时”包含审批等待，顶层工具不包含

- 顶层：`runToolCall` 先问审批（`:81` 等），通过后才由 `onStart` 发 start（`:106`）；`lib/agent/index.ts:243-250` 发这个 onStart。所以顶层记录的耗时是**真正执行**的时间，不含人点审批。
- 嵌套：`createNestedToolCallRunner` 在调 `runToolCall` **之前**就发 start（`tool-call/index.ts:203-209`），end 在整个调用返回后才发（`:232-239`）。所以若审批弹窗等了两分钟，子调用的 `durationMs` 会包含这两分钟。

代码这样写有原因（`:182-183`）：嵌套即使被拦也要成对出现 start/end；顶层被拦只有 `tool_permission` 没有 start/end。这个语义差异**没有在 C69 的验收里明确写出口径**。

**这不是当前主线缺陷，但可能误导看界面的人**：两个看起来同类的工具，一个耗时含等审批、一个不含。要不要统一，是预研后真正的待拍板项；若你只关心“尝试到结束的墙钟时间”，现状可直接接受，只需在界面或文档明确标注口径。

### 3. 嵌套输出不支持流式（onChunk）

`tool-call/index.ts:49` 明说嵌套调用不传 `onChunk`，所以长跑嵌套 `bash` 中途的输出不会像顶层 bash 一样流式显示，只有最终 result 进记录。C75 原需求没有要求流式；它属于后续“实时观察”增强，不是本次未完成项。

### 4. C75 的旧描述里还留着“塞 details”的候选通路

那是入池时的备选；C69 已正式拍成“发独立事件，复用 start/end”，实现没有走 `details` 冒烟。今后读 C75 要以 C69 决策 ⑲ 和当前代码为准，不再按旧候选设计。

## 五、已拍板与收口

1. **C75 销账（2026-12-23 用户确认）**：移到 `7.3.7 已交付`。当前范围随 C69 交付（2026-12-17，`22a09be..325ffae`），不再另开分支重做。  
   **未来约束仍有效**：C3 / 未来编排工具出现时，必须沿用“start/end + tool_permission + parentToolCallId，子调用不进模型历史”的契约，并对新的生产者重新验收嵌套层。
2. **嵌套耗时口径（2026-12-23 用户选甲）**：**接受现状为墙钟耗时**——从嵌套调用发起到结束的时间，包含等待审批；顶层仍是审批后开始计的执行耗时。本次不做逻辑改动，也不把统一口径塞进 C75；若以后觉得界面“耗时”一词会误导，可另立小项只改文案或另加字段。
3. **明确不在本次范围**（非遗漏）：二层以上嵌套、嵌套流式输出（`onChunk`）、把嵌套审批信号从父记录下改挂到具体子调用。当前都不影响 C75 原验收，未开工也不另设空壳计划。

## 六、收口后的下一步

本次只补预研与交付记录，没有改功能代码。之前列出的真正代码候选仍是 **C47（bash 环境变量泄漏）与 C39（截断工具参数保护）**，或再挑 **C10 Goal**；它们都需要另走立项/设计流程。
