# doc/plan/observability —— 可观测性与轨迹（Trace）

> 来源：PLAN.md 第四章（2026-08-26 PLAN 拆解时移入 doc/plan/）。**横切地基**——不是某个阶段的功能，而是贯穿全程的设计；L2 已实现（`lib/trace.ts`），L3 Trace Viewer 排队（A3）。

## 为什么把"轨迹"当作一等公民

这个项目的核心会越来越依赖 AI 生成，失控是迟早的。失控时的第一反应不应该是"猜"，而是"读轨迹"。所以可观测性不是某个阶段的功能，而是贯穿全程的横切地基——**Event Timeline 是实时仪表盘，轨迹（Trace）是黑匣子**。

能不能"追责"到具体一步，取决于三件事：

1. 每个事件有**稳定序号 `seq`** 和**归属 `runId`**，顺序和归属不会被多会话、并发、重试搞乱。
2. 每个关键步骤有**快照 snapshot**（上下文 token、leafId、模型名、工具 I/O、错误堆栈）。
3. 轨迹**持久化且可回放**——离线也能重绘出同样的时间线，把"哪一步开始错"钉死。

## 三层视图（对应三个成熟度）

| 层 | 名字 | 时机 | 内容 | 现状 |
| --- | --- | --- | --- | --- |
| L1 | 实时事件流（Event Timeline） | run 进行中 | 边跑边推的 `AgentEvent` | ✅ 已有 |
| L2 | 持久轨迹（Trace / 黑匣子） | 每次 run 落盘 | `事件 + 快照`，JSONL 追加 | ✅ 已有（`lib/trace.ts`） |
| L3 | 可视化回放（Trace Viewer） | 事后调试/展示 | 按 turn 分泳道、工具调用↔结果配对、token 用量、step 前进 | ⏳ **A3 进行中**（方案已定，见文末补记） |

关键设计：**不动 `types.ts` 里现有的 `AgentEvent`**。轨迹是"事件 + 快照"的一层包装，引擎和前端不用大改，轨迹作为横切层叠加在现有五层之上。这符合"内核稳定、能力外挂"。

## TraceEntry 数据模型（示意）

```ts
// 轨迹条目：包装 AgentEvent，额外带定位和快照信息
type TraceEntry = {
  seq: number;         // 全局递增，决定顺序
  runId: string;       // 本次 run 唯一 id（多会话/并发/重试不串）
  ts: number;          // 墙钟时间
  turn?: number;       // 属于第几轮
  event?: AgentEvent;  // 原有事件（复用 types.ts，不改）
  snapshot?: {         // 每步快照，用于回放/诊断
    contextTokens?: number;
    leafId?: string;
    model?: string;
    toolInput?: unknown;   // 工具入参快照
    toolOutput?: unknown;  // 工具输出快照
    errorStack?: string;
  };
};
```

## 轨迹要回答的调试问题

| 调试问题 | 轨迹里的答案 |
| --- | --- |
| 模型为什么调了这个工具？ | 该 turn 的 assistant 消息 + 工具入参快照 |
| 工具结果为什么是错的？ | 工具 I/O 快照 + 错误堆栈 |
| 上下文为什么爆了？ | 每步 `contextTokens` 快照 + 压缩事件 |
| 哪一步开始偏离预期？ | `seq` 定位 + 回放到该步 |
| 这次和上次有什么不同？ | 两个 `runId` 的轨迹 diff |

## 轨迹落在路线图的哪里

- **Phase 0**：给事件流补 `seq`/`runId`/`ts`，先落盘成最简 JSONL 轨迹（L2 打地基）。✅ 已做
- **Phase 1**：session store 本身就是轨迹的一部分（`id`/`parentId`/`leafId`），此时把"消息轨迹"和"事件轨迹"统一，实现回放。✅ 已做
- **Phase 6**：做 L3 Trace Viewer（参考 pi 的 `export-html`），把轨迹渲染成可读的调试视图。⏳ A3

参考源码：

- pi 事件/遥测：`pi/packages/agent/src/harness/events.ts`、`telemetry.ts`
- pi 会话 JSONL：`pi/packages/agent/src/harness/session/jsonl/{codec,storage,repo}.ts`
- pi 可视化导出：`pi/packages/coding-agent/src/core/export-html/{index,ansi-to-html,tool-renderer}.ts`

## "失控防线"（针对 AI 开发核心会漂移）

| 防线 | 做法 |
| --- | --- |
| 协议即真相 | `types.ts` 是唯一事实源；改协议先改这里并全量 typecheck |
| 轨迹即黑匣子 | 出问题先读轨迹，不靠猜；能回放到"哪一步开始错" |
| 阶段提交 + 测试 | 每个 phase 一次 `git commit`；loop/sessionStore/tools 补单测 |
| 小内核 + 清晰边界 | 内核尽量不改，新能力加在适配层/产品层 |
| 每次 run 独立 runId | 多会话、并发、重试都不串轨迹 |

---

# A3 实现前补记（2026-09-14 定案）

> **参考源**：DSH `packages/client/ui-trajectory`（**我上轮漏找过——"trajectory" 不含 "trace"，正则没命中**）。本文的形态决策基本照抄它，差异单列。

## 0. 需求（用户拍板，2026-09-14）

| # | 决策 |
|---|---|
| a | tab 放**对话列顶部**（与 `nameplate` 一排） |
| b | 切到轨迹 tab，**输入框仍在**（浮层常驻——复用 B17④ 的模式） |
| c | 轨迹**实时跟随尾部**，**向上滚动则暂停**跟随 |
| d | **`trace-rail` 保留组件代码、但页面上不再渲染**（2026-09-14 定：只留回滚能力，不要视觉冗余）；新功能稳定后整体删除代码 |
| e | 当前会话的**多次 run 拼成一条连续时间线**，run 之间加分隔标记 |
| f | **暂不做跨会话**（不做全局 `/traces` 页） |

## 1. 参考：DSH ui-trajectory 是什么

- **位置**：对话视图环（`conversation.view`）里的一个 tab，与 Chat **平级切换** ← 与需求 a 同构
- **形态**：**按轮次组织的事件记录表 + 固定在表上方的交互式时间概览**；每条记录可打开**检查器**（token 用量 / 耗时 / **输入 / 输出** / 图片 / 附件）
- **分组**：user / assistant / tool / 嵌套子工具 / **compaction**，标示轮次与步骤边界
- **长历史的四个处理**（都抄）：
  1. 打开时**定位到尾部**，向上**按需分页**加载更早
  2. **只渲染可见行**（虚拟滚动；初始只从尾部 50 个 Node 派生）
  3. 流式**跟随尾部**，向上滚动则暂停
  4. **进行中的记录只显示开始标记，不虚构耗时** ← 杜绝假数据
- **纯投影**：从共享会话窗口组装记录，**不读也不改** Chat 的快照

### 我们与 DSH 的硬差异（决定实现）

| | DSH | 我们 |
|---|---|---|
| 会话数据 | **一条连续日志** | **一个 run 一个 trace 文件** |
| 事件来源 | `session-projection`（增量折叠 + 持久缓存） | `readTrace()` 逐行读文件 |
| 后果 | Trajectory 直接投影即可 | **必须跨文件聚合 + 造会话级坐标** |

## 2. 抄什么 / 不抄什么

| ✅ 抄 | ❌ 不抄（为什么） |
|---|---|
| tab 形态（与 Chat 平级切换） | cordis DI seam + 提供方二件套（我们没 50 个包） |
| `turn_start.seq` 当**跳转锚点**（session-turn-outline） | SQLite 全文索引（用不上） |
| **有界窗口读取**（`readEvent{seq, before, after}`） | wire 整值推送 + `session-projection-cache`（我们按需读文件） |
| 预览**封顶**（prompt 50 / response 120 字符） | 嵌套子工具（我们没 subagent） |
| **虚拟行**（只渲染可见） | 时间概览的 TTFT/解码时间细分（太细，二期） |
| 跟随尾部 + 滚动暂停 | 会话谱系 lineage（我们没 fork） |
| 进行中不虚构耗时 | session-telemetry-otel（那是 C5） |
| **surface 三态**（current / shadowed / log-only） | |

## 3. 我们的设计

### 3.1 数据层（三处改动）

**① 轨迹文件按会话归属（本方案的地基，2026-09-14 用户拍板）**

现状：`.traces/run_<时间戳>_<随机>.jsonl`——**一个 run 一个文件，而且文件里没有任何字段说明它属于哪个会话**（实测现有 154 个文件的 `trace_start` 只有 `runId` / `model` / `ts`）。所以"打开某个会话的轨迹"今天**不是慢，是不存在**：没有任何索引能回答"这个 run 是谁的"。

**形状 = 方案 C：`.traces/<sessionId>.<runId>.jsonl`**

- 沿用项目**既有约定**：同一会话的兄弟文件用**文件名**表达，不是目录。先例就在隔壁——`.sessions/<sessionId>.jsonl` + `.sessions/<sessionId>.approval.jsonl`（B1 审批日志）
- **列某会话的轨迹 = `readdir` + 前缀过滤 → 0 次文件内容读取**（.traces 现在 154 文件 / 25MB / 单个最大 1.15MB，逐个读头是不可接受的）
- `isValidSessionId` = `/^[a-zA-Z0-9_-]+$/` **不含 `.`**，所以"首个 `.` 之前"就是会话 id，解析无歧义
- **一个 run 一个文件 → 单文件不会无界增长**（上限就是单次 run 的量级），验收标准里"打开 877KB 不卡"才是按正确上限估的

**为什么不选方案 B（`.traces/<sessionId>/<runId>.jsonl`）**：给 trace 引入一个**会话层自己都没有的目录层级**（`.sessions/` 平铺、53 个文件、0 个子目录），会让"同会话文件族"出现两种心智模型。

**为什么不选方案 D（`.traces/<sessionId>.jsonl`，一个会话一个文件）**：它跟 `.sessions/<sessionId>.jsonl` 完全同名同构、最"对称"（DSH 正是这个形状——它的"轨迹"就是会话日志本身，所以根本不需要"run 属于谁"这个绑定），但它把 `.sessions/` 那个**正在被 C18 诊断为待修**的形状（单文件只追加、无界增长）又复制一层到 trace 上。**在准备修的病的形状上再盖一层，不合适。**

**⭐ 不在 `trace_start` 里加 `sessionId` 字段（有意为之）**：文件名已经是唯一真相，再加一个字段就是**第二个真相**，两者可能漂移——这个项目已经栽过两次同类跟头（`header.version` 从不被读、`TraceSnapshot` 无人传），教训是"**结构不会忘，字段会忘**"。归属用**文件名**（结构）表达，runId 仍在 `trace_start` 里（本来就有）——这样 `readdir` 拿会话、读首行拿 runId，两边各有一份真相、互不重复。

**⚠️ 与"按工作目录分组"的关系（2026-09-14 用户指出："会话也没分组，你现在开始 trace 分组了"）**：分组是**路径**问题、C18 是**文件内容**问题，**两者正交**，不会因为 C18 改了格式而白做；分组所需的 `cwd` **现成写在会话文件头里**（`{"type":"session","version":1,"id":...,"cwd":"E:\\..."}`），老会话也迁移得动。**分组迟早要做（用户定），但排在 A3 之后、并进 C18 的 A 档**（理由：C18 A 档本来就是"`list()` 只读文件头"，跟分组要"列目录 + 读头拿 cwd"是同一段代码，改两次不如改一次）。分组落地后本层形状变成 `.traces/<project>/<sessionId>.<runId>.jsonl`。

**⭐ A3 与路径布局的耦合面：只有一处**。把 A3 的每层过一遍——折叠层收 `TraceRun[]`、`TraceRecorder` 的目录由调用方传入、视图收 `TraceFold`、tab 接线只是切显示，**全都与布局无关**；唯一受影响的是"给定 sessionId 找到它的轨迹文件"。所以先做完 A3 不会白做，**但那个函数要单独放成 `lib/trace-files.ts`**——这不是为分组预挖参数（那是"预挖空壳"），而是它本身就是一个内聚单元（会话 → 轨迹文件），分组时只改它的内部实现、签名不变。

**①-b 调用点**：`TraceRecorder.create(dir, model)` 的 `dir` 由 `_pipeline/context.ts:63` 传入，改成传**文件基底名**（或把 sessionId 一起传进去拼文件名）。`sessionId` 在 `createRequestContext(params)` 里已经在手，**一行透传**。不碰红线（红线是 `lib/agent/index.ts`）。

**② 两层读取（性能关键）**

| 函数 | 读什么 | 用途 |
|---|---|---|
| `readTraceMeta(filePath)`（新） | **首行 + 尾行**（首行：runId / model / ts；尾行：是否是 `trace_end`） | 列表与聚合，**不解析全部** |
| `readTrace(filePath)`（已有，不动） | 全部条目 | 详情回放 |
| `readTraceWindow(filePath, fromSeq, count)`（新，可选） | 某 seq 窗口 | 按需加载某一轮 |

> ⚠️ **`readTrace()` 会跳过 `trace_start` / `trace_end` 两行元信息**（`lib/trace.ts:121` 的过滤条件）——所以"这个 run 是正常结束还是中途崩了"这个信息**只有读末行才知道**，`readTrace` 给不了。这正是 `readTraceMeta` 存在的理由：**尾行是不是 `trace_end`，就是 run 完整性的判据**（服务崩掉的文件尾部没有 `trace_end`，界面上该标出来而不是假装正常）。
>
> 实现注意：**"只读首末行"不等于 `readFile` 后 `split("\n")[0]`**——那还是把 1MB 全读进来了。要真的只读首末：首行读文件头一小段（~1KB），尾行走 `fstat` 拿 size 再从末尾读一小段。

**③ 会话级坐标（解决多 run seq 重复）**

每个 run 的 `seq` 都从 1 开始 → 拼接后重复。**会话级坐标 = `runIndex:seq`**（或按时间戳排序后编 `globalSeq`），跳转/选中都用它。

### 3.2 视图层

```
对话列顶部：[ 对话 | 轨迹 ]   ← 新增 tab 状态
├─ 对话 tab → 现有转录稿 + 输入框
└─ 轨迹 tab → 记录表（按轮次分组）+ 顶部时间概览
              └─ 输入框仍在（B17④ 浮层模式）
```

- 记录表：**按 turn 分组**，每组内是记录行（user / assistant / tool / compaction）
- 每条记录可展开看**输入 / 输出原文**
- **只渲染可见行**（虚拟滚动）
- 实时跟随尾部；向上滚动暂停
- surface 标记：`current`（在模型上下文里）/ `shadowed`（被压缩替换）/ `log-only`

### 3.3 新代码 / 删除清单

| 动作 | 路径 |
|---|---|
| **新增** | `lib/trace.ts` 扩展（sessionId + meta + window） |
| **新增** | `lib/trace-files.ts`（**会话 → 轨迹文件的唯一耦合点**：`readdir` + 前缀过滤列出某会话的轨迹；分组落地时只改它的内部实现） |
| **新增** | `app/api/traces/route.ts`（按 sessionId 列 run 的 meta） |
| **新增** | `app/api/traces/[runId]/route.ts`（读一个 run 的 entries/window） |
| **新增** | `app/lib/trace-steps/`（纯函数：`TraceEntry[]` → 记录 + 大纲 + 会话级坐标）**← 单测挂这里**（`index.ts` + `index.test.ts`，AGENTS.md 6.5 硬规则） |
| **新增** | `app/components/trace-viewer/`（记录表 + 时间概览 + 检查器） |
| **删除（阶段 1 就做）** | `TraceSnapshot` 死类型（`lib/trace.ts`）+ 详案里的对应段落 |
| **保留代码 / 断开接线（阶段 1）** | `app/components/trace-rail/`（整目录）+ `app/lib/trace-fold.ts` **文件留在仓库**，但从 `page.tsx` **移除渲染与它专属的接线**（`import` / `<TraceRail>` / `rows` useMemo / `traceRef` / 吸附滚动）——留作**回滚能力**，不占页面 |
| **整体删除（阶段 2：新功能稳定后）** | 上面两个文件一起删，**不拆散** |
| **修改** | `lib/trace.ts`（文件名带会话前缀）、`_pipeline/context.ts`（透传 sessionId 拼文件名）、`app/page.tsx`（tab 状态 + 换组件）、`globals.css`（注释） |

> **为什么删 `TraceSnapshot`**：事件协议里**早就有** `tool_execution_start.args` / `tool_execution_end.result` / `tool_permission.*` / `message.usage` / `compaction.*`——快照字段是**过度设计**（提前设计了，结果没人用）。这是个教学点。

## 4. "能定位"要做成一等功能（对应掌握度考核）

课程表的考核是"**拿一个 `.traces/*.jsonl`，不看代码说出哪一步开始错**"。所以：

1. 出错记录（`isError` / 审批拦截）**标红**
2. **「跳到下一个错误」**（同编译器的"下一个错误"）
3. 每条记录展开看**输入 / 输出原文**（这是找出"入参就已经错了"的唯一途径——对话界面看不到工具参数）
4. 抄 `session-query` 的 **`traceEvent` 事件关系**：`replacedBy` / `replacementChain` → **压缩的替换链**（旧消息被摘要替换，能追出来）
5. **run 级失败也要落盘**（2026-09-14 施工中发现并接上）：`app/api/chat/route.ts` 的 `catch` 原来**只把错误发给 SSE、不记轨迹**；而 `finally` 无论如何都会执行 → 仍然写 `trace_end` → **崩掉的 run 和跑成功的 run 在轨迹文件里长得一模一样**，而 `runPipeline` 自己没有 try/catch（`_pipeline/` 只 `recorder.record(AgentEvent)`），所以抛异常型失败在轨迹里**零痕迹**。修法 3 行：`let runError` → catch 里记下 → `recorder.end({ messages, error: runError })`（`JSON.stringify` 丢掉 `undefined` 的键，正常收尾不会多出字段）。
   - **⚠️ 两个语义必须分开**：`completed` = **文件写完了**（末行是不是 `trace_end`）；`summary.error` = **这次运行跑得怎么样**。崩掉的 run 是 "**`completed: true` + `error: "..."`**"——文件的完整性没问题，是这次运行失败了。不要把它们混成一个"状态"。
   - 顺带：这 3 行让 `TraceMeta.summary.error` 从"**预留字段**"变成有使用路径的字段——否则本次提交就等于又造了一个 `header.version` / `TraceSnapshot`（同类病：写了、没人保证它对）。

## 5. 验收标准

| # | 验收 |
|---|---|
| 1 | 顶部两个 tab 可来回切换；轨迹 tab 下输入框仍在且可发消息 |
| 2 | 轨迹只显示当前会话；多次 run **按时间连成一条**且 run 之间有分隔 |
| 3 | ~~能按 turn 前进/后退~~；工具调用与结果**配对**展示（`toolCallId`，合成一条记录）**——2026-09-14 用户定：去掉"按 turn 前进/后退"**。理由：**已确认的原型里只有「只看错误 / 下一个错误」，从没有过轮次跳转控件**，补它是 AI 发明用户没要过的东西；轮次靠 `T1/T2` 刻度标记 + 滚动已经够用（v2 的密列表 + 泳道总览才是轮次导航的正解，见 C20） |
| 4 | 每条记录可见 **token / 耗时 / 输入 / 输出** |
| 5 | **打开 877KB 轨迹不卡**（2026-09-14 实测改为：**不是渲染问题**——最大那条 1149KB / 3222 entry 折叠后**只有 11 行**、`readTrace` 12ms。虚拟化不需要，见 §6） |
| 6 | 跑动中切到轨迹 tab 能实时跟随；向上滚动即暂停 |
| 7 | 错误记录标红 + 可跳到下一个错误 |
| 8 | `TraceSnapshot` 已删除；**页面上不再出现 `trace-rail`**（文件仍在仓库）；接线清理干净、无残留未使用变量 |

**回归**：`tsc --noEmit` + `pnpm test`（沙箱内 vitest 不可用，需本地跑）。

## 6. 风险 / 待定

- ~~**会话级坐标的具体形式**~~ ✅ **已定并落地**：`runIndex:seq`（`app/lib/trace-steps/index.ts`，12 用例覆盖跨 run 唯一 + 排序）；`globalSeq` 重编号方案不采用——它需要先把所有 run 读全才能编号，与"列表不读内容"直接冲突
- **⚠️ 归属不写进字段、只写进文件名**（2026-09-14 定）：代价是**文件被单独拷走就丢了会话归属**。接受——调试黑盒本来就是"要拷就带着 runId（首行有）回去找原文件"；换来的是不出现"文件名与字段两个真相"。**若将来改主意，这是唯一要翻的决策点**
- **⚠️ `readTraceMeta` 的"只读首末行"必须真的只读首末行**：`readFile` + `split("\n")[0]` 是最容易写出的假实现（1MB 还是全读进来了）。首行走文件头 ~1KB、尾行走 `fstat` + 从末尾读——这两步要单独测
- **老 154 个 trace 文件归不到会话**（`trace_start` 里没有 sessionId，且**补不回来**）：不迁移、不删，读取时"文件名解析不出合法 sessionId 就跳过"。**不是选型变量**（A/B/C/D 四种方案下都一样）
  - **⚠️ 实测过"考古"可行性，并决定不做（2026-09-14 用户定）**：轨迹里没写会话 id，但有**用户原话**（`message_start` 与会话文件里存的是同一段文字），所以可以拿首条用户指令前 16 字去比对会话文件。实测 154 条：**可唯一归属 46 / 命中多个（歧义）22 / 找不到 86**（对应会话文件已删或被 `/clear` 清过）。**决定不做**，三个理由：① 收益低——这批轨迹对应的是**当时的代码状态**（8 月中 ~ 09-02），拿来调试当下的问题价值有限 ② **风险不对称**——22 条有歧义，**错误的归属比没有归属更糟**（沿用"缺失就不猜"的原则，同 `durationMs` 缺失时不显示耗时）③ 后患——推断出的文件混进同一套命名后**再也分不清哪些是真实记录、哪些是猜的**，除非再加 inferred 标记，那是给一次性动作引入永久复杂度。
  - **这个缺口会自然过期**：任何会话只要在新代码下再跑一次就有轨迹；老会话（8 月中 ~ 09-02）永远空。所以"有没有轨迹"取决于它最后一次跑发生在新代码之前还是之后，**不是永久性问题**。
- **时间概览（Overview）一期做不做**：DSH 的是一条可拖选/缩放的时间轴。建议**一期先不做**，先出"记录表 + 检查器"，概览二期
- **`trace-rail` 的回滚路径**（2026-09-14 用户定"代码保留、页面不展示"）：文件留在仓库，恢复 = 重接 `page.tsx` 那几行（组件 API 未变，git 历史里有原接线）。**代价**：仓库里会有一段时间的"未使用组件"——靠**阶段 2 整体删除**收口，别忘了
- **沙箱限制**：vitest 跑不了（vite 8 spawn 触发命名管道 EPERM），单测写完需本地跑
- **⭐ 实测：轨迹文件大 ≠ 记录多（2026-09-14，影响虚拟化决策）**：`readTrace` 读 `.traces/` 最大的三条并折算记录数——
  | 文件 | 字节 | entries | **折叠后记录** | readTrace |
  |---|---|---|---|---|
  | 最大 | 1149KB | 3222 | **11** | 12ms |
  | 次大 | 857KB | 1217 | 22 | 6ms |
  | 第三 | 856KB | 1774 | 26 | 7ms |
  真实数据下记录数是**几十行**量级 → **虚拟滚动不需要**（离它的场景差两个数量级）。**验收第 5 条"打开 877KB 不卡"因此可判 ✅**——瓶颈不在渲染（11 行），在读文件 + 解析（12ms）。
- **⭐ 顺带发现：轨迹文件的体积被 `message_update` 的重复负载撑大（未处理）**：每条 `message_update` 都带**完整的累积消息对象**（不是只带增量），而**我们的折叠只用 `event.delta`**——`message_update.message` 在整个折叠链路里没有任何人读。于是 3266 条 entry 累积成 1.1MB，却只折叠出 11 条记录（长度 × 条数 ≈ 平方级）。
  - **同族病第 4 例**：`header.version` 从不被读 / `TraceSnapshot` 无人传 / `end()` 的 `error` 曾从不被传（A3 已接上）。区别是**这一例还吃磁盘与传输**。
  - **要处理得动 `lib/trace` 的记录层**（只在 update 里存增量，或干脆不存 `message`），属于 trace **格式**的事——**不塞进 A3 收尾**，记在这里待排。

---

## 从 `PLAN.md` 需求池搬入（2026-09-18）—— **C20**

> 把 `PLAN.md` 池子行里属于**内容**的部分原文搬进来（`AGENTS.md` 第 10 条 ②：只搬事实、不发明方案）。上面 `---` 之前是文件原有内容。

**C20 · 需求（做什么）**：**轨迹视图 v2：密列表 + 记录检查器**（2026-09-14 用户看过 DSH `ui-trajectory` 后提；**A3 v1 形态保留可用，这是优化项不是返工**）：把 v1 的「竖轴 + 每条记录占两三行」换成**一行一条的密列表**（信息密度大得多），**点某一行 → 该记录的检查器**（概述 / 参数 / 结果 / **Schema** / 计时），顶部再加**泳道时间总览**（输入 / 模型 / 工具 三条色块，可点选定位到行）。**我们已经有、不用重做的**：尾部跟随（上滚暂停）、进行中不虚构耗时、run→会话归属、会话级坐标、错误/信号在轴上的形状编码。**v2 才要新做的**：密列表行高压缩 + 检查器面板（含**工具 Schema 展示**、开始时间 / 时长）+ 泳道总览 + 搜索。**⚠️ 虚拟化降级为条件触发（2026-09-14 实测后改）**：原写"按需加载更早 + 只渲染可见行，和验收里 877KB 不卡是同一件事"——**实测证明不是**。最大那条轨迹（1149KB / 3222 条 entry）**折叠后只有 11 行记录**（857KB→22 行、856KB→26 行），`readTrace` 12ms。真实数据下记录数是**几十行**量级，离虚拟化的场景差两个数量级 → **现在不做，等 v2 真把行数做多了（如每 block 一行、嵌套 subtool 展开）再拿出来**。**现场要定的分歧**：DSH 的记录类型是 User / Assistant / Tool / **nested Subtool** / compaction，**没有独立的"错误"类型**（错误是工具的一种状态）；v1 把 error 单列一类（轴上换方形）。v2 要不要跟着合并，取决于那时错误还需不需要在轴上"一眼跳"

**C20 · 依据**：DSH `packages/client/ui-trajectory`：`TrajectoryTable.tsx`（记录表 + **本地**检查器）/ `TrajectoryTimeline.tsx` + `.lanes`（泳道总览）/ `locales.ts`（文案表：概述/参数/结果/Schema/计时）/ `layout.ts` + `trajectory-snapshot-builder.ts`（快照与布局）/ README（**长历史从尾部打开、按需加载更早、只渲染可见行**）

**C20 · 状态格原文（整格照搬）**：⏳ 排队（方向已定、方案未设计——按规则 10，开工时再讨论再写详案）

---

## 从 `PLAN.md` 需求池搬入（2026-09-18）—— **C21**

> 把 `PLAN.md` 池子行里属于**内容**的部分原文搬进来（`AGENTS.md` 第 10 条 ②：只搬事实、不发明方案）。上面 `---` 之前是文件原有内容。

**C21 · 需求（做什么）**：**轨迹文件瘦身：`message_update` 不重复存整份累积消息**（2026-09-14 实测发现）：每条 `message_update` 都带**完整的累积消息对象**（不是只带增量），而**折叠只用 `event.delta`** → `message_update.message` **无人读**，却让 3266 条 entry 撑成 **1.1MB**（长度 × 条数 ≈ 平方级）。实测最大那条轨迹折叠后只有 **11 条记录**——**文件大小与信息量严重脱钩**。做法（开工时定）：① 只在 update 里存 `delta`（读取端本来就只认 delta，旧文件不需迁移）② 或记录层按事件类型裁剪负载 ③ 或上压缩（DSH 生成 `.jsonl.zstd` 那一路）。**代价与风险**：轨迹是"调试黑匣子"，裁剪会降低保真度 → 要么留开关、要么只裁**已被证明无人读**的那个字段

**C21 · 依据**：DSH `session-persistence-jsonl`（按类型裁剪 + 可选 zstd 压缩 + 分代文件 `session.vN.jsonl`）

**C21 · 状态格原文（整格照搬）**：⏳ 排队（实测已有，方案未定） ← 与 C20 一起

---

## C20 详细设计（2026-12-17 定案）

> 依据：用户看过并认可 v2.5 静态原型（`workspace/prototype-trace-v2.html`，真实会话
> `s_2026-12-17T07-35-47-739Z_4ksp64`，1 次运行 / 5 轮 / 16 条记录 / 31.4s）。
> 实现必须按这份形态还原；A3 v1 的轨迹 tab 接线保留，只替换轨迹面内部。

### 形态与交互

1. **两栏**：左侧是密列表（滚动），右侧是检查器（独立滚动）；顶部从上到下是
   工具栏、三条泳道总览、两栏主体。
2. **密列表**：一条记录一行（24px 行高）；轮次头约 20px；每条行尾带开始偏移
   （`+2.88s`）与已有的时长 / 字数 / token；工具行显示工具名、入参摘要、内部
   调用计数。嵌套子调用默认展开，行高同样 24px；折叠箭头只放在 32×24px 的
   按钮热区里，行其他位置仍然是「选中并看检查器」。
3. **检查器**：工具 / 错误三 tab（参数 / 结果 / 计时）；其余两 tab（正文 / 计时）。
   - 参数：普通 JSON 合法时 2 空格缩进；`codemode` 的 `code` 字段直接按脚本
     原文显示（不把 `\n` 当 JSON 转义展示）。
   - 结果：Markdown 结果直接调用现有 `app/markdown.tsx`（react-markdown + GFM）
     渲染；不是 Markdown 的结果保留 `<pre>` 原文。判定按内容，不按工具名。
   - 正文：模型正文直接走同一个 Markdown 渲染器；用户/信号正文保持纯文本换行。
   - 计时：开始偏移、耗时、结束偏移、占本次运行百分比；耗时缺失时不编造；
     顶部有相对本次运行的定位条；下方列直接子调用，点击跳转。
4. **泳道总览**：当前检查记录所属的那次运行（没有选中时取最新有记录的一次），
   三条泳道「指令 / 输出 / 工具」；顶层节点按真实时间定位。工具条长度 = 实际
   耗时，用户 / 模型用固定细条；开始时间缺失时不画。点击色块会选中记录、
   清掉搜索与「只看错误」并展开祖先、滚动到行。错误 / 信号沿用颜色与形状
   编码。多条 run 不会挤进同一张泳道。
5. **筛选**：工具栏搜索框按 label / 正文 / 入参 / 出参匹配；命中的记录保留
   祖先，并连带显示其后代，缺父记录的孤儿回退顶层。`只看错误` 保留出错
   记录 + 祖先；`下一个错误` 按 outline 的顺序循环并定位。
6. **主题**：轨迹面使用 DeepSeek Chat 浅色主题（品牌蓝 `#3964FE`，蓝阶
   500 / 400 / 600 用于指令 / 输出 / 工具，错误红 `#EC1313`、信号琥珀
   `#F59E0B`），蓝灰中性色与边框一并取自线上主题；只在 `.viewer` 作用域
   覆盖，不改应用其他区域。工具条用实色蓝 + 白字，行内正文用 `#353638`。
7. **沿用**：原有「对话 / 轨迹 / 请求」tab、常驻输入框、尾部跟随（上滚暂停）、
   运行中不虚构耗时、run 分隔、中断 / 完整状态、服务活动流水都保留。

### 数据层（公共路径）

- `TraceRecord` 增加 `startedAt`（该记录第一条 trace entry 的墙钟毫秒）与
  `endedAt`（最后一条相关 entry；模型流式收口时更新）。它们只给视图算泳道
  位置；耗时仍只认 `durationMs`，缺失时继续不显示耗时。
- `foldTrace` 在第一条 `turn_start` 出现时，把本 run 中还没分轮的记录归入
  这一轮（解决真实 trace 的用户消息在 turn_start 之前落进空 T0）；整份轨迹
  都没有 `turn_start` 的记录仍保持 turn 0。
- 轨迹视图仍只消费 `TraceFold` + `runs`；不新增接口，不改 agent 内核，
  不碰 `lib/agent/index.ts`。请求 / 工具路径无改动。
- 新增错误：无；工具 Schema 快照仍不在此项范围。

### 验收

1. 真实会话的列表显示 1 次运行 / 5 轮 / 16 条记录；首条用户消息归 T1，无空 T0。
2. 每行 24px、有开始偏移；子调用默认展开，折叠加减号按钮命中区 32×24px。
3. 检查器：codemode 参数是脚本原文；普通 JSON 参数缩进；模型正文和 Markdown
   出参用现有 `Markdown` 渲染（标题 / 列表 / 表格 / 引用）；非 Markdown 出参
   仍为原文。计时读数来自真实字段，缺失时显示「未记录」。
4. 泳道只画当前记录所属 run 的顶层节点；工具条长度按真实耗时，点击可定位。
5. 搜索、只看错误、下一个错误、展开祖先、滚动定位均可用；筛选不改变工具栏
   的总量读数。
6. 现有嵌套调用测试更新后通过；新增开始/结束时间与 T0 合并、搜索与泳道定位的
   纯函数测试。
7. `tsc --noEmit`、相关 vitest、`pnpm lint`、`check-plan` 通过。
8. 明确不做：工具 Schema 检查器（轨迹没有保存定义）、虚拟滚动、跨会话轨迹
   全局页；也不把 codemode 脚本交给 Prettier（显示源码本身，不做重排）。

### 实施记录（2026-12-17，代码提交 `ef30b39`）

- **组件落位**：`trace-viewer` 负责状态与编排；`trace-overview`（泳道）、
  `trace-list`（密列表）、`trace-inspector`（检查器）各自独立目录；
  `trace-display` 放纯展示变换。每个新组件文件都低于 500 行。
- **沿用现成件**：Markdown 直接 import `app/markdown.tsx`；JSON 缩进用
  `JSON.parse/stringify`；没有新增依赖，`app/lib/motion` 的滚动行为也沿用。
- **真数据冒烟**：真实 weather 会话折出 16 条 / 5 轮 / 1 次运行（31.44s）；
  用户消息归 T1、T1 prompt 有值、无 T0；列表与泳道位置相对 `trace_start`
  偏移，工具条长度按 `durationMs`；真实 Markdown（1142 字、含表格）经
  `TraceViewer` 服务端渲染后含 `<table>`。

**逐条终态**

1. ✅ 完成 — 真实会话 1 次运行 / 5 轮 / 16 条记录；首条用户消息归 T1，无空 T0。
2. ✅ 完成 — 行高 24px、开始偏移；子调用默认展开；箭头按钮 32×24px。
3. ✅ 完成 — codemode 参数显示脚本原文，普通 JSON 缩进；模型正文 / Markdown
   出参走 `Markdown`；非 Markdown 出参为 `<pre>`；缺失耗时显示「未记录」。
4. ✅ 完成 — 泳道只画当前记录所属 run 的顶层节点；工具条按真实耗时；点击定位。
5. ✅ 完成 — 搜索 / 只看错误 / 下一个错误 / 展开祖先 / 滚动定位；读数不随筛选变。
6. ✅ 完成 — 组件测试 + 纯函数测试共 62 条通过；全量 1531 通过 / 2 跳过。
7. ✅ 完成 — `tsc --noEmit`、ESLint（全库）、Prettier、`next build`、
   `check-plan`、`check-icons`、`check-motion` 通过。`check-feedback-tokens`
   还剩 `config-dialog` 的 2 处既有问题（不是本项引入）；本项两处空心环已按
   形状编码写了 `c35-allow` 理由。
8. ✅ 按范围未做 — 工具 Schema 检查器、虚拟滚动、跨会话轨迹页、Prettier 重排脚本。

**用户验收**：用户看过实际页面后确认「没啥问题」。分支
`feat/c20-trace-view-v2`；未 push。

---

# C21 / C96 联合功能预研（2026-12-17）

> 用户原话：「C96 C21 一起做吧 这两个感觉关联性很强啊 我们先开始功能预研吧」
> 这是**预研材料**：只记读到的代码、量到的数据、候选方向与待拍板的问题。
> **2026-12-18 用户拍板「按推荐」** ⇒ 定案见文末 §5–§6（含详细设计与验收）。

## 0. 为什么这两项是一件事

它们共用同一份**原始事件日志**（trace：每次 run 把引擎吐的每个事件按时间写成的 JSONL
——JSONL = 一行一条 JSON 文本的文件）：

- **写（C21）**：引擎每吐一小段文字就发一个事件，轨迹记录器原样一行一行写进文件。
- **读（C96）**：打开轨迹 tab 时，前端把这个日志**整份搬到浏览器**，再折成「记录」列表
  ——折叠（fold）：把成千上万条原始事件合成一条条可读记录的计算。

实测：日志里 **97.2% 的条目**是流式增量事件（`message_update` / `reasoning_update`），
而那个代表会话折叠后只有约 62 条记录。⇒ 写进去和搬出来的，绝大部分是界面永远不看的中间态。
C21 治「写进磁盘的太大」，C96 治「搬给浏览器的太多、搬法也慢（逐个等 + 每 2 秒全量重取）」。

## 1. 一手数据（2026-12-17 实测）

口径：本机 `<数据根>/sessions/**/trace.*.jsonl`，**78 个文件 / 46 个会话 / 134,467 条 entry**
（entry = 中间的事件行，不含每文件首尾两行 `trace_start` / `trace_end` 元信息）。
按 UTF-8 字节计（`fs.stat` 口径）：总计 **53,023,909 B = 50.57 MiB**（1 MiB = 1,048,576 B）。
量数据的是一次性 Node 脚本，放在系统临时目录，跑完已删。

| 项目 | 数值 |
| --- | ---: |
| `message_update` 条目 | 66,033 条 |
| `reasoning_update` 条目 | 64,649 条 |
| 两类合计 | 130,682 条 = **97.2%** 的条目 |
| 两类整行字节合计 | 38.25 MiB = **75.6%** 的字节 |
| ├ 其中 `.message` 字段（按**删掉后整行少多少字节**计：151 B 的值 + `"message":` 键名 + 逗号 = 162 B/条） | 20.19 MiB = **39.9%** |
| ├ 其中 `delta`（真正的文字增量） | 0.71 MiB = 1.4% |
| └ 其余：每行的「信封」（固定带的定位字段：`seq` / `runId` / `ts` / `turn` / `event.type` 等） | 17.34 MiB = **34.3%** |

其他大头（占总量）：`message_start` + `message_end` 9.5%、`turn_end` 5.2%、
`agent_end` 5.1%、`tool_execution_end` 3.9%。
（`turn_end.message` / `agent_end.messages` 也是同一份消息的整份副本——本次先不裁，见 §4。）

### 1.1 ⚠️ C21 的前提要改：`.message` 不是「累积全文」，是 151 字节的空占位

- 需求池原文说「每条 `message_update` 都带完整的累积消息对象（不是只带增量）」。
- 实读 `lib/agent/index.ts:144`：`streamingMessage = createAssistantMessage([text("")])`；
  之后 `onDelta` 只是 `emit({ type: "message_update", message: streamingMessage, delta })`
  （:153-155），`onReasoningDelta` 同理（:159-166）——**这个对象从创建到结束都是空文本，
  没有任何地方往它里面写**。
- 全量实测佐证：130,682 条更新事件的 `.message` 序列化后**每一条都是 151 字节**
  （min = avg = max = 151），文本非空的有 **0 条**。
- 结论：字段仍然白占 **39.9%** 的磁盘（真正的内容在 `delta` 里），所以「瘦身」该做；
  但**不是**「存全文太浪费」，而是「存了一个谁都不读、内容恒为空的对象」。

### 1.2 谁在消费这些事件（决定能不能裁）

- 轨迹折叠 `app/lib/trace-steps/index.ts`：`message_update` 只取 `event.delta`（:169-171）；
  `message_start` / `message_end` 才读 `.message`（:241 / :306-307 / :324）。
  `reasoning_update` 没有分支，落进 default 被忽略（:196-198）——**思考内容现在不进轨迹视图**。
- 聊天流式折叠 `app/lib/run-fold/index.ts:161-173`：两种 update 也只取 `delta` / `contentIndex`。
- 全仓 grep `message_update`：**没有任何消费者读 `event.message`**。
- 旧版 `app/lib/trace-fold.ts`（v1，页面已不接）：`message_update` 只用 `event.delta.length`（:53-54）。
- SSE 推送（给浏览器的实时流）也原样带这个 `message`（`app/api/chat/_pipeline/index.ts:188-192`）
  ——同一份无用字段也上了线。

### 1.3 空间账算下来

- **只裁更新事件的 `.message`**：全部轨迹 50.57 → 30.38 MiB（**−39.9%**，按「删掉字段后整行少多少字节」实测），
  信息零损失（它本来就是空文本）。
- ⚠️ 规则写作「更新事件一律不落 `message`」而不是「它恒为空」：`lib/agent/index.ts:289` 的 guardrail
  （超过最大轮次的兜底提示）会走 `emitMessageLifecycle` 发一条 `message_update`，那条的 `.message`
  是整份消息、`delta` 是整段文本——裁 message 仍然不丢字（delta 还在）。
- 压缩（gzip 实测，仅作量级参考）：下面那个 4.87 MiB 的 6-run 会话压到 **0.26 MiB**（约 19 倍）。
- **合并流式增量**（候选，本次不做）：把几百条 delta 合成一条，连约 17.3 MiB 的「信封」也能省掉大半；
  代价是丢失「每一小段到达的精确时间」。

### 1.4 一个代表会话：`s_2026-11-20T02-37-39-013Z_d21nug`

- 6 个 run 文件 / **4.87 MiB** / **14,540 条 entry**（池子行原记 14,552 条 = 14,540 条 entry +
  6 个文件各 2 条首尾元信息行，口径一致）；按 `foldTrace` 口径**实测 62 条记录 / 22 轮 / 1 个错误**。
- 其中 `reasoning_update` 整行 2.06 MiB、`message_update` 整行 2.12 MiB。
- 服务端折叠结果（`TraceFold`）序列化后实测 **130,311 B = 0.12 MiB**（是保留全文的记录，不是截断的预览）；
  原先按正文字段粗算的 0.17 MiB 是量级参考。`foldTrace` 6.8 ms、`JSON.stringify` 0.6 ms（Node 下）。
- 现在的打开方式 `app/lib/use-traces.ts:60-75`：先 1 次列表 → 再**按顺序逐个 await** 6 个 run 的详情
  （`app/api/traces/[runId]/route.ts:64-69` 返回整份 `entries`）——这就是「N+1 请求」：
  1 次列表 + 对每个 run 各 1 次详情请求，且串行等。
- run 进行中每 2 秒**把上面整套重做一遍**（`use-traces.ts:88-90`；`page.tsx:256-259` 的 `live: loading`）。
- 每次详情请求，服务端还要对会话里所有 trace 文件各读一遍首尾行来按 runId 找人（`[runId]/route.ts:50-56`）。
- 客户端拿到后 `foldTrace` 同步折 14,540 条；视图 `map` 的是折叠后的 ~62 条记录
  （`trace-viewer/index.tsx:57-58`）——**渲染不是瓶颈**，瓶颈在取数、传输、解析。

## 2. 候选方向（预研产出，**未定案**）

### C21 写侧

- **W-A（推荐先做）**：写入前把 `message_update` / `reasoning_update` 的 `.message` 去掉
  （只留 `delta` 等）。实测 −37.2% 且零信息损失；旧文件仍能读（折叠只认 delta）。
  `AgentEvent` 协议类型不改（只在存储边界裁剪）。同一裁剪函数可选地用于 SSE 推送（客户端只认 delta）。
- **W-B（二期候选）**：把连续 delta 合并成批再落盘，进一步省信封；会丢逐段精确时间，要定格式。
- **W-C（不推荐现在做）**：整文件压缩。省得最多，但黑匣子不再能直接打开看；
  「只读首末两行拿元信息」（`readTraceMeta`）、追加写都要改。

### C96 读侧

- **R-A（推荐）**：**把折叠搬到服务端**——接口直接返回 `TraceFold`（记录 + 大纲）与 run 元信息。
  代表会话从 4.87 MiB 原始事件 → ≈0.2 MiB 记录；浏览器不再解析 14,540 条 entry，也不在浏览器折叠。
  界面形态不变（`TraceViewer` 的输入本来就是 fold + runs）。
- **R-B（最小修）**：保留现有接口，只把逐个 await 改成并行、live 时只轮询「还在跑的那一个 run」、
  文件大小没变的 run 不再重取。治标不治本（首次打开仍要传几 MB）。
- **R-C（可选）**：服务端按文件大小 / mtime（文件修改时间）缓存每个 run 的折叠结果，只重折变化的那一个。

### 推荐组合（2026-12-18 用户已拍板：按推荐）

**C21 做 W-A + C96 做 R-A（含 R-B 的并行 / 增量轮询部分）**；W-B / W-C / R-C 先不做。
理由：W-A + R-A 合起来，把「写」和「读」都从原始事件流换成「只留需要的」——
写侧少存 37%，读侧传输少一个数量级以上（4.87 → ≈0.2 MiB），
且都不改界面、不碰红线 `lib/agent/index.ts`。

## 3. 待用户拍板

1. C21 是否按 **W-A 先行**（只裁更新事件的空 `.message`）？还是想把 W-B 合并增量 / W-C 压缩一起做？
2. C96 是否按 **R-A 服务端折叠**做？还是只做 R-B 的最小修（并行 + 只轮询在跑的 run）？
3. `reasoning_update`（思考内容）现在**既不显示在轨迹里**，下载时还占约四成
   （代表会话 2.06 / 4.87 MiB）：本次是「继续不显示、服务端折叠时也不传」，
   还是「顺手让检查器能看思考」？（后者是新功能，建议单独入池 / 另计）
4. 两项各开一条分支（`feat/c21-…` / `feat/c96-…`）？——按 AGENTS.md「一个功能一条分支」，
   一批里两个功能 = 两条分支。

## 4. 还没查清 / 风险（定案前要定）

- 服务端折叠后的 payload（接口返回的数据）大小只是**粗算**（按 foldTrace 用到的正文字段求和），
  精确值要跑真实 `foldTrace` 序列化后量。
- `turn_end.message` / `agent_end.messages`（合计约 5.2 MiB）是否也在写侧裁掉：
  `foldTrace` 不拿它们做记录，但黑匣子保真度、将来重放可能用到 → **本次先不裁**，只留作候选。
- `message_start` / `message_end` 的 `.message` 是视图要用的（用户文本 / token / 非流式整条），**不能裁**。
- 旧 trace 文件（格式不变，仍带 `.message`）与新文件（无 update.message）要都能读；
  单测要覆盖两种输入折出同样记录。
- 服务端每次轮询都重读 4.87 MiB 文件并 `JSON.parse`（现在也这样，不新增成本；W-A 后文件更小）；
  是否加 R-C 缓存待定。
- 验收口径要按真实会话量（如 d21nug：约 62 条记录、6 run）：目前是**粗算**，定案时再固化成可测数字。
- 客户端 hook 的取数接口会变（`use-traces`、`services/chat`），要同步改其测试（如已有）。
- 红线：不碰 `lib/agent/index.ts`。C21 的裁剪在 `lib/trace` 的写入边界（轨迹是外部消费者）。

2026-12-18 用户回复「按照你推荐的」⇒ 1 = W-A、2 = R-A（含增量轮询）、3 = 继续不显示思考、
4 = 两条分支。详细设计与验收见 §6。

## 5. 复核订正（2026-12-18）

> 工作区里出现过一份 `doc/plan/c21-c96-preresearch-r2.md`（另一位 AI 写的第二轮分析）。
> 已逐条核对：合理的并进本文件，不合理的丢掉（原文件已删除，不进仓库）。

**采纳（已独立复跑验证）**

- 删 `.message` 省的是「删掉字段后整行少多少字节」：含 `"message":` 键名与逗号 = 每条 162 B；
  全量 130,682 条 → **20.19 MiB**；全部轨迹 **50.57 → 30.38 MiB（−39.9%）**；代表会话 **4.87 → 2.66 MiB（−45.4%）**。
  原写 18.82 MiB / −37.2% 只算了「值」本身（151 B），已订正（§1 表 / §1.1 / §1.3）。
- 服务端折叠结果（代表会话）= **130,311 B = 0.12 MiB**；**62 条记录 / 22 轮 / 1 个错误**；
  `foldTrace` 在 Node 下可直接跑（纯函数，不碰浏览器 API）。
- `delta` 全量非空（130,682 条里空 delta 0 条）。
- 施工约束：裁剪**必须产出新对象**，不能就地 `delete event.message`——
  `app/api/chat/_pipeline/index.ts:188-190` 里 `recorder.record(event)` 后紧接 `send({ type:"event", event })`，
  是同一个对象；就地删会静默改掉 SSE 与引擎拿到的事件。
- `recorder.entries` 在仓内只被读 `.length`（`app/api/chat/route.ts:206`）。

**不采纳 / 已纠正**

- r2 把 `emitMessageLifecycle` 叫「非流式路径」是**错的**：它只在
  `lib/agent/index.ts:278`（toolResult 不是 assistant ⇒ 不发 `message_update`）与 `:289`（超最大轮次的
  guardrail ⇒ 会发一条 `message_update`，`.message` 是整份消息）被调用。
  「旧需求池那句话的出处是它」是猜测，**不写成依据**。
  但它的施工结论成立：规则写成「更新事件一律不落 `message`」，不是「它恒为空」。
- r2 里未复测的细项（各步耗时、会话 run 数分布）只作量级参考，不写进验收数。

## 6. 定案（2026-12-18）：详细设计与验收

### 6.1 C21 详细设计（W-A）

**目标**：更新事件落盘时不存 `message`；磁盘约 −40%；信息不丢；旧文件照读。

**改哪里**（只动 `lib/trace/index.ts` + 测试；**不碰 `lib/agent/index.ts`**）：

- 新增 `TraceEvent`（落盘后的事件形状）：`message_update` / `reasoning_update` 不含 `message`，
  其余事件与 `AgentEvent` 完全一致。`TraceEntry.event` 由 `AgentEvent` 改为 `TraceEvent`
  ——让类型说的是文件里真实的样子；`lib/index.ts` 的门面补导出 `TraceEvent`（type）。
- `TraceRecorder.record(event)` 先过纯函数 `toStoredEvent(event)`：
  - 对 `message_update` / `reasoning_update`：解构掉 `message`，其余字段
    （`delta`、`reasoning_update.contentIndex`）原样保留，**返回新对象**；
  - 其余事件原样返回（`message_start` / `message_end` 的 `.message` 是视图要用的，不能裁）；
  - 内存 `entries` 也存这个形状。
- 不裁：`turn_end.message` / `agent_end.messages`；不改：`AgentEvent` 协议、引擎、SSE 推送。
- 读侧 `readTrace` 不变：老文件多出的 `message` 自然被忽略，折叠只读 `delta`。

**测试**（`lib/trace/index.test.ts` + `app/lib/trace-steps/index.test.ts`）：

1. 记录 `message_update` / `reasoning_update` 后，落盘行的 `event` 没有 `message` 键，
   `delta`（以及 `contentIndex`）保留；`message_start` / `message_end` 的 `.message` 还在。
2. `record()` 之后调用方传入的 `event` 仍有 `.message`（没被就地改）。
3. 旧格式（带 message）与新格式（不带）的文件都能 `readTrace`；同一串事件两种输入 `foldTrace` 输出一致。

**验收**：

1. 上述测试通过；`tsc --noEmit`、相关 vitest、lint 通过；`check-plan`、`check-icons`、`check-motion` 通过。
2. 写一条更新事件后，文件该行 `event` 只有 `type` / `delta`（reasoning 还有 `contentIndex`），无 `message`。
3. `git diff --name-only` 不含 `lib/agent/index.ts`；旧格式文件照读。
4. 量化：对现存 78 个轨迹文件按同一规则裁剪，50.57 → 30.38 MiB（−39.9%）；代表会话 4.87 → 2.66 MiB（−45.4%）。
5. 明确不做：W-B 合并增量、W-C 压缩、裁 `turn_end`/`agent_end`、SSE 裁剪。

### 6.2 C96 详细设计（R-A + 服务端增量）

**目标**：轨迹 tab 只收「折叠结果」，不再拿原始事件；打开与轮询都只发一个请求。

**改哪里**：

1. `app/lib/trace-steps/index.ts` 新增纯函数 `mergeFolds(folds: TraceFold[]): TraceFold`：
   按传入的 runIndex 顺序合并 records / outline.turns / outline.errors，`steps = records.length`。
   依据：`foldTrace` 每个 run 的状态（turn / model / openTools 等）都会重置，
   所以「先按 run 拆开折、再拼」与「一次折全部」等价 —— 用测试钉住。
2. 新增服务端模块 `app/api/traces/_lib/session-view/index.ts`：
   - `loadTraceView(sessionDir)` → `{ runs: TraceMeta[]; fold: TraceFold }`：
     `listTraceFiles` → `readTraceMeta`（跳过 undefined、保序）→ 每个有效 run
     `foldTrace([{ runIndex, entries }])` → `mergeFolds`。
   - **按 run 的折叠缓存**（进程内，最多 8 个会话目录）：key = 文件路径；命中条件 = `bytes` 与 `runIndex`
     都没变 → 不再 `readTrace` / parse / fold。文件变了才重读那一个 run；已结束的 run 大小不变 ⇒ 永不重读。
   - `clearTraceViewCache()` 只给测试清场。
3. 改 `app/api/traces/route.ts`：`GET /api/traces?sessionId=` 返回 `{ sessionId, runs, fold }`（一次给全）；
   `readTrace` / `foldTrace` 收进 session-view。
4. 删掉 `app/api/traces/[runId]/route.ts`（原来的原始 entries 详情接口）；`app/services/chat` 的
   `fetchTraceRun` / `TraceRunResult` 一并删；`fetchTraceRuns` → `fetchTraceView`，返回
   `TraceViewResult = { sessionId, runs, fold }`（`TraceFold` 用 `import type`，不拖运行时）。
5. 改 `app/lib/use-traces.ts`：一次 `fetchTraceView` 得 runs + fold；不再逐个 await 各 run、不再在浏览器折叠。
   live：上一次请求**完成后**才排下一个 2s 定时器（轮询单飞、不重叠）；cleanup 清定时器 + abort；
   `live` 变化（run 开始 / 结束）重跑一次。对外 `TraceViewer` 不改。
6. 不改：`TraceViewer` / 检查器 / 泳道 / 大纲形态；`foldTrace` 语义；`readTrace`；`lib/agent/index.ts`。

**验收**：

1. `tsc --noEmit`、相关 vitest、lint、`check-plan`、`check-icons`、`check-motion` 通过。
2. `mergeFolds` 测试：多 run + 同 run 多条记录/错误 → `mergeFolds(runs.map(r => foldTrace([r])))` 与
   `foldTrace(runs)` 深等。
3. `loadTraceView` 模块测试：空目录/不存在 → `{ runs: [], fold: empty }`；两个 run 按 runIndex 排序、
   id 仍是 `${runIndex}:${seq}`、大纲按 run 拼接；同一目录再取不变 → 复用缓存（记录对象引用不变）；
   向其中一个 run 追加条目后 → 只有那个 run 重折（另一个 run 的记录对象引用不变），新记录出现。
4. 真实数据（d21nug）→ 62 条记录 / 22 轮 / 1 个错误；返回的 fold JSON 约 0.12 MiB（加 runs 元信息略多），
   远小于原来 4.87 MiB 的原始 entries。
5. 行为：打开轨迹 tab 只发 1 个 `GET /api/traces?sessionId=`；run 进行中每 2s 只重发这个请求，
   服务端只重折字节数变了的 run；结束后不再轮询；不再请求 `/api/traces/<runId>`。
6. 明确不做：R-B 单独最小修、W-B / W-C、`reasoning_update` 展示、虚拟滚动、跨会话；
   不裁 `message_start` / `message_end` / `turn_end` / `agent_end`。

### 6.3 实施记录（2026-12-18）

**交付记录（2026-12-18，用户说「分批commit 然后合并」之后）**

- `c6ef3b4` feat(c21)（分支 `feat/c21-trace-slim`）→ `382b3f4` merge(c21) 合进 main。
- `84cd045` feat(c96)（分支 `feat/c96-trace-tab-fast`，先同步 main 的 C21）→ `e834762` merge(c96) 合进 main。
- `3d67039` docs(c21,c96)：本文档 + PLAN 池子搬迁（C21/C96 已搬到已交付区）。
- 两个功能分支都保留（未删）；main 本地领先 origin **5** 个提交；**未 push**。
- 拆批备注（供回顾）：`app/lib/trace-steps/index.test.ts` 同时含两项的测试；C21 批次只提交了其中 C21
  那一段（临时还原成「HEAD + C21 段」再暂存），C96 批次才带 `mergeFolds` 的测试。
  husky 的 lint-staged 对 C21 / C96 两次提交都跑了 eslint --fix + prettier --write，结果已进提交。
- 合并前各自跑过：C21 分支 tsc + 33 条相关测试；C96 分支 tsc + 全量 1540 passed / 2 skipped。
  合并完 main 上 tsc 再次通过、工作区干净、无 stash 残留。

**C21（W-A）改了什么**

- `lib/trace/index.ts`：新增 `TraceEvent`（落盘事件形状：两种 update 不含 `message`）；
  `TraceEntry.event` 由 `AgentEvent` 改为 `TraceEvent`；新增纯函数 `toStoredEvent(event)`
  （只对 `message_update` / `reasoning_update` 解构掉 `message`、返回新对象）；
  `TraceRecorder.record()` 的 `event` 走它 —— 内存 `entries` 与落盘文件都是这个形状。
- `lib/index.ts`：门面补导出 `TraceEvent` 类型。
- 测试：`lib/trace/index.test.ts` 新增 3 条（落盘无 message / 不就地改调用方 event / 旧格式文件照读）；
  `app/lib/trace-steps/index.test.ts` 新增 1 条（带与不带 message 折出同样记录）。
- `git diff --name-only` 不含 `lib/agent/index.ts`。

**C96（R-A）改了什么**

- `app/lib/trace-steps/index.ts`：新增 `mergeFolds()`（按传入顺序合并 records / turns / errors；
  `steps = records.length`）。
- 新增 `app/api/traces/_lib/session-view/index.ts`：`loadTraceView(sessionDir)` → `{ runs, fold }`；
  按文件缓存每个 run 的 `TraceFold`（命中 = `bytes` 与 `runIndex` 都没变），最多 8 个会话目录；
  `clearTraceViewCache()` 只给测试。
- `app/api/traces/route.ts`：`GET /api/traces?sessionId=` 一次返回 `{ sessionId, runs, fold }`；
  会话不存在 → 空 runs + 空 fold。
- 删 `app/api/traces/[runId]/route.ts`；`app/services/chat` 删 `fetchTraceRun` / `TraceRunResult`，
  `fetchTraceRuns` → `fetchTraceView`，返回 `TraceViewResult`。
- `app/lib/use-traces.ts`：单次 `fetchTraceView` 后 `setRuns` / `setFold`；不再逐个 await 各 run、
  不再在浏览器 `foldTrace`；轮询改成「本次请求结束后才排下一个 2s」的单飞定时器；
  cleanup abort + clearTimeout。
- 测试：`app/lib/trace-steps/index.test.ts` 新增 `mergeFolds` 2 条；
  新增 `app/api/traces/_lib/session-view/index.test.ts` 3 条（空目录 / 两 run 排序与会话级坐标 /
  缓存复用 + 只重折变化的 run）。

**实测（真数据 + 全量闸门）**

- 临时 vitest 冒烟（跑完已删）`loadTraceView(d21nug)`：`runs=6 / records=62 / turns=22 / errors=1`，
  与 `foldTrace(readTrace 各文件全部)` 深等。
- 原始 entries 字节 **5,103,766 B（4.87 MiB）** → 接口 JSON（runs + fold）**131,536 B（0.125 MiB）**，
  其中 fold 本身 130,311 B ⇒ 约 **38.8 倍**；冷读 45.9 ms、缓存命中 3.3 ms（`loadTraceView` 两次）。
- `tsc --noEmit` ✅；全量 vitest **1540 passed / 2 skipped**（109 files passed, 1 skipped）✅；
  全量 ESLint ✅；全量 Prettier check ✅；`next build` ✅（只有 2 条既有 Turbopack 警告）；
  `check-plan` / `check-icons` / `check-motion` ✅。

**逐条终态 —— C21（对应 §6.1 验收）**

1. ✅ 完成 — 新增 4 条测试通过；tsc / vitest / lint 全绿。
2. ✅ 完成 — 落盘行 `event` 只有 `type` + `delta`（reasoning 还有 `contentIndex`），无 `message`。
3. ✅ 完成 — `lib/agent/index.ts` 无 diff；旧格式文件 `readTrace` 用例通过。
4. ✅ 实测 — 删 `.message` 全量 50.57 → 30.38 MiB（−39.9%）；代表会话 4.87 → 2.66 MiB（−45.4%）。
5. ✅ 按范围未做 — W-B 合并增量、W-C 压缩、裁 `turn_end`/`agent_end`、SSE 裁剪。

**逐条终态 —— C96（对应 §6.2 验收）**

1. ✅ 完成 — tsc / 全量 vitest（1540 passed, 2 skipped）/ 全量 ESLint / Prettier / next build /
   check-plan / check-icons / check-motion 均通过。
2. ✅ 完成 — `mergeFolds` 与 `foldTrace` 的多 run 深等测试通过。
3. ✅ 完成 — `loadTraceView` 3 条模块测试通过：空目录；排序与会话级坐标；缓存对象引用复用、
   只重折追加了条目的 run。
4. ✅ 完成 — d21nug：62 条记录 / 22 轮 / 1 个错误；payload 131,536 B vs 原始 5,103,766 B。
5. ✅ 完成（模块测试口径）— `use-traces` 只调 `fetchTraceView`（单个 `GET /api/traces?sessionId=`）；
   `[runId]` 路由与 `fetchTraceRun` 已删；轮询是单飞定时器。
   ⚠️ 「服务端只重折变化的 run」由 `loadTraceView` 模块测试（未变 run 的记录对象引用不变）证明；
   ⚠️ **没有在真机浏览器里量首屏耗时**（本轮未起 dev server、未截图），真机手感待用户看。
6. ✅ 按范围未做 — R-B 单独最小修、W-B / W-C、`reasoning_update` 展示、虚拟滚动、跨会话；
   不裁 `message_start` / `message_end` / `turn_end` / `agent_end`。
