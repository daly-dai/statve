# 长会话（一个会话走遍天下）：按需读取（不读全部，精确拿全）

> **核心目标（一句话）**：会话仍然完整可拿，但**每次只读需要的那一段**——不用整份读，也不漏内容。目录卡 / 活区 / settings 都是实现这一个目标的手段，不是几件独立的事。**核心 plan = C134；C135 / C136 是它的外围配套。**
>
> **状态：材料 + 设计草案，⛔ 未定案（2026-12-24）**。只写进 plan，**没有改产品代码**。
> 关联池子行：**C134（按需读取，核心）· C135（前端虚拟滚动）· C136（整文件读写收尾）**。
> 前情：C115 已交付（见 `doc/plan/c27-run-reconnect.md` 五、第二版）——它只覆盖了**展示层**的尾页分页和独立轻读数；下面列的其它全量读路径仍在。

## 一、需求（池子行原文）

> **C134 · 长会话按需读取（核心）**：会话仍能完整拿到，但**每次只读需要的那一段**，不再「整份加载后再取想要的」。具体读法：最后一条 settings → 最近一条 settings（含旧 model/reasoning 折叠）；某页历史 → 按游标只读这一页；当前模型上下文 → 只读「最新压缩摘要 + 保留区 + 之后的新消息」；stats / todo / 模型配置 → 读目录卡。目录卡（可重建的派生索引：settings / stats / todo / 最新压缩点与保留区起点偏移 / 最后条 id）只是手段；缺失或对不上就全量重建。**不引入 SQLite**

> **C135 · 长会话前端：转录稿虚拟滚动 / 渲染上限**：分页只保证首屏 50 条，用户翻上去仍会把几万条累积进 DOM；改成只渲染视口附近的回合（或给出可接受的渲染窗口上限），保持滚动位置补偿、流式最后一轮、自动补页语义

> **C136 · 长会话收尾：整文件读写改造**：`SessionManager.rename()` 全量读 + 重写整文件，`/api/chat/export` 同步 `readFileSync` 整份读；改名改头时不再重写整文件、导出改流式（以及评估 adoptFirstMessageAsTitle 的同类全量路径）

### 用户原话（2026-12-23 ~ 12-24）

> 「我们内部有个会话 大概有3万多条数据 目前启动之后整个软件就卡死了 我们这个项目能顶得住吗」

> 「这种情况还不会是少数 我们好多同事 一个会话走遍天下 超过上限就压缩 一个会话能用到天荒地老」

> 「我想知道 deepseek session 想要改成数据库 的方案可以解决这样的问题吗」

> 「如果不用SQLite 按照之前你的两个改造步骤 可以解决问题吗」

> 「感觉你这个很像deepseek做的呢一套啊 dsh就是自己维护了一个索引列表」

> 「写到plan里面 然后看看整体的工作量 感觉这是一个大工程」

> 「我们核心不就是想着 如何能够不需要每次都获取全部数据的情况下能够吧完成的会话拿到吗 现在会话里面还有settings配置 包括加上索引 等等都是想着如何能够避开读取全部 然后再精确的获取我们想要的全部」

## 二、依据

### 2.1 为什么压缩不能解决

- **压缩只追加、不删旧条目**：`commitCompaction` 把摘要写成一个 `compaction` entry 追加到文件末尾（`lib/session/store/index.ts:366-382`），旧消息一条都不删。
- **`buildContext()` 仍从头遍历全部 entries**：只是返回给模型的只剩摘要 + 保留区 + 之后的消息（`lib/session/store/index.ts:394-438`）。压缩省的是**模型上下文窗口**，不是磁盘读、内存占用或启动耗时。
- **`JsonlSessionStore.open()` 把全部 entry 解析进内存**：`readEntriesAsync` 逐块流式读、每 200 行让出事件循环，但最终 `entries` 数组仍装整份会话（`lib/session/store/index.ts:81-86, 107-112, 524-546`）。压缩掉的旧消息也在里面。
- **每轮结束前的压缩准备也是全量**：`prepareCompaction` 调 `buildContext()` 与 `estimateTokens`（`lib/session/store/index.ts:289-302`）。
- 结论：**「一个会话用到天荒地老」时，运行成本随文件总长度线性增长，没有上限；压缩只把模型窗口封住了。**

### 2.2 启动时的真实全量路径（2026-12-24 代码快照）

| 触发 | 做了什么 | 证据 |
|---|---|---|
| 页面挂载 → `useApprovalMode` → `GET /api/chat/approval-mode` | `createSessionStore` → `JsonlSessionStore.open()` 整份解析，只为取最后一条 settings | `app/api/chat/approval-mode/route.ts:47`；`app/api/chat/_pipeline/context/index.ts:94-105` |
| `ModelPicker` 挂载 → `GET /api/models` | 同上，整份解析只为取 `getLatestSettings()` | `app/api/models/route.ts:22-25`；`app/components/model-picker/index.tsx:80-83` |
| hydrate → `GET /api/chat/readouts` | `readSessionReadouts` 扫**两遍**全文件（firstPass + contextTokens），流式 + 每 200 行让出事件循环 | `lib/session/read/readouts.ts:47-69, 80-120, 126-162` |
| `GET /api/chat/messages`（尾页） | **已是最轻的**：从文件尾倒读，默认 50 条 / 1MB，带游标 | `lib/session/read/page.ts:22-23, 76-114` |
| `GET /api/sessions`（列表） | 头 + 首条 user 消息，按 (size, mtime) 缓存 summary；正常会话是 O(1) 量级 | `lib/session/read/index.ts:71-92` |

**启动一次页面 = 至少 2 次整份解析进内存 + 2 遍全文件扫描，并发压在 Node 单线程上。**

其它同样整份加载的调用点（还没改）：

| 调用点 | 用途 | 证据 |
|---|---|---|
| `GET /api/chat/model` | 修改模型前读 settings | `app/api/chat/model/route.ts:46` |
| `GET /api/chat/reasoning` | 修改思考档位前读 settings | `app/api/chat/reasoning/route.ts:37` |
| `GET /api/tools` | 工具探测，走 `prepareModelRequest` | `app/api/tools/route.ts:44` |
| `GET /api/request` | 请求观察页 | `app/api/request/route.ts:49` |
| `POST /api/chat` | 发消息先建一次 store | `app/api/chat/route.ts:87` |
| `executeChatRun` → `createRequestContext` | 后台准备**又建一次** store | `app/api/chat/_pipeline/context/index.ts:114` |
| `GET /api/chat`（旧全量历史） | `store.buildContext()` 返回全部消息 | `app/api/chat/route.ts:258-284` |
| `runCommand` 成功后 | `fetchHistory(sessionId)` 拉整份历史进前端、`olderCursor: null` | `app/lib/run-store.ts:624-648` |
| `POST /api/chat/command` | 每次命令都 `createSessionStore`；`/compact`、`/clear` 本来就要 store | `app/api/chat/command/route.ts:131-138` |
| `/api/chat/export` | `readFileSync(filePath, "utf8")` 同步读整份 | `app/api/chat/export/route.ts:39` |
| `SessionManager.rename` | `readFile` 整份 + split + 全量 `writeLinesAtomically` 写回 | `lib/session/manager/index.ts:122-138, 346-352` |
| `adoptFirstMessageAsTitle` | 发送时整份 `readFile().split()` 再重写（只在新会话触发，但同样是全量路径） | `lib/session/manager/index.ts:172-175` |

### 2.3 基准（2026-12-23，本机，合成数据）

在 `lib/session/read/` 临时写了一个基准测试（跑完已删，不是交付物）：30,000 条合成 entry、48.2MB。

| 操作 | 耗时 | 备注 |
|---|---|---|
| `readSessionSummary` 冷 / 缓存 | 18ms / 1ms | 正常会话这一层没问题 |
| `readHistoryPage`（尾页 50 条） | 6ms | C115 已解决 |
| `readSessionReadouts` 冷 | 508ms | 两遍全文件扫描 |
| `JsonlSessionStore.open` | 311ms | 一次整份解析 |
| 模拟启动：2×open + readouts 并发 | **958ms**，事件循环最大阻塞 3ms | 进程 RSS 约 439MB |

**解读（不要过度外推）**：

- 这是合成数据：48.2MB、平均 ~1.6KB/条、ASCII 文案、**没测浏览器渲染**；本机现有最大真实会话 501KB / 167 行（≈3KB/条）。按这个平均值推算，3 万条约 90MB，上表的耗时/内存大致翻倍。
- 48MB 还没卡死。若同事会话里工具输出很大（单条可达几十 KB，且当前没有总量上限——C72），文件到几百 MB 时，两次整份解析同时驻留内存 + GC 就会真的冻住。
- 所以「用真实同事会话量一下」是定案前必须补的证据（见六）。

### 2.4 一手参照：DSH（2026-12-24 读本机安装版 `@deepseek-ai/dsh@0.3.0-rc.4`）

- JSONL 后端的 `list()` / `stat()` **只读 header，不读事件行**；`list()` 复用上一轮每个会话的 header，按文件 revision 判断变了才重读（`dsh-session-persistence-jsonl/README.md:89`）。即：**它自己维护了一份可复用的列表索引/缓存**，并不是让每次启动都扫描事件全文。
- 另有可选 SQLite provider：`seq/type/time` 成列、派生表（`session_llm_calls` / `session_tools` / `session_compactions`）、冷归档、按 `read(offset, length)` 切片读事件（`dsh-session-persistence-sqlite/README.md`）。
- 全文搜索是独立 FTS 索引库（`dsh-session-query-sqlite`），不碰事实源。
- **关键事实**：DSH 出厂 profile 仍默认用 JSONL；SQLite 是显式选用的 provider（`dsh-session-persistence/README.md:32`）。
- 我们借的是它的原则：**日志是唯一事实源，索引/派生数据可丢、可重建**。不照搬它的事件溯源、分段、worker 校验等整套。

### 2.5 为什么不选 SQLite（本次）

- 用户 2026-12-24 问的是「不用 SQLite 能否解决」，并让写进 plan。本详案按 **JSONL + 自维护目录卡** 设计；不排除以后为跨会话搜索/统计/分叉另开 SQLite 迁移的独立 plan。
- SQLite 仍需改读取契约（只取活区/按索引查询），否则只是把 O(文件) 变成 O(表)；还要迁移、同步主线程阻塞、锁、备份等成本（详见 2.4 的 DSH README 限制）。**它解决的是「由引擎代管一致性」，不是「读得少」。**

## 三、目标与不变量（设计要守住的判据）

1. **事实源唯一**：`session.jsonl` 是唯一事实源。目录卡是派生品——删掉、损坏、版本不符，都必须能从文件完整重建；任何读取结果必须和「全量读 + 重建」一致。
2. **成本只跟活区有关**：启动 / 切换会话 / 发消息 / 压缩完成后，服务端读盘量、解析量、内存占用只跟**当前活区**（最新压缩摘要 + 保留区 + 压缩之后的新消息）有关，不再跟整份文件长度线性增长。
3. **语义不变**：压缩规则、保留区、上下文组装（`buildContext`）、模型看到的 prompt、历史分页内容与顺序、游标语义都保持现在的结果；不丢任何老历史。
4. **不动红线**：不需要改 `lib/agent/index.ts`；`runAgentLoop` 的签名与循环不变（存储层在它外面）。
5. **界面按需**：前端只渲染当前看得到的回合，DOM 数量不与已加载历史总量一起无限增长。

> 一句话判据：**30,000 条与 300,000 条、同样大小的活区，启动/切会话/发一条消息应当差不多快。**

## 四、详细设计（草案）

### 4.1 目录卡（暂名 `session.index.json`，文件名待定）

放会话目录下，与会话文件同一目录。字段大致：

```
{
  v: 1,
  revision: { size, mtimeNs, ino },   // 校验会话文件是否被外部改过；具体用什么字段待定
  lastEntryNo: 12345,                 // 下一个 id 的计数器
  settings: { ... } | null,           // 最新生效的模型/思考/审批快照
  stats: { turns, tools, tokens, tokensKnown? },
  todos: [ ... ] | null,              // 最新 todo；也可以只记偏移、用时再读那一行
  compaction: {
    id, offset,                       // 最新 compaction entry 的字节偏移
    firstKeptEntryId, firstKeptOffset,// 保留区第一条 message 的字节偏移
    tokensBefore
  } | null
}
```

- 不存消息正文、不存压缩摘要正文（正文仍住 `session.jsonl`；摘要按 `compaction.offset` 读一行即可）。**避免两份真相**。
- `revision` 的选取要能发现「文件被外部改了」：至少 size + 高精度 mtime；是否加头部哈希/inode 作为补充，定案时定。DSH 用的是 device+inode+size+纳秒级时间戳一类的物理 revision，可作参照。
- 文件名/版本号/是否 `.json` 待拍板。

### 4.2 写入侧如何维护

- **所有写入仍走 `JsonlSessionStore`**：`appendEntry`（message / todo / settings / compaction 都经它）→ 文件 append 成功后更新目录卡；`reset` 时重建为空会话卡。
- 写会话文件成功、写索引失败：**不回滚文件**；下次读发现 revision 对不上，重建。
- `updateSettings` / `appendTodo` / `commitCompaction` 在内存里同步更新索引字段（compaction 还需要知道写入的字节偏移——`appendEntry` 用 `stat`/文件长度算；或 append 前记录现有 size）。
- **旧会话（盘上没有目录卡）**：第一次访问时全量读一遍建卡（一次性成本）；之后走增量。建卡失败/索引损坏 → 同样重建，不能假装读取成功。
- 外部改写路径（`rename` / `adoptFirstMessageAsTitle`）目前会整份重写文件（C136 要改）；C134 落地前这些路径必须让目录卡失效（删除或重写），否则会吃旧索引。

### 4.3 读取侧：活区是什么

- 没有 compaction 的会话：**活区 = 全量**（模型上下文本来就需要全部，这一次省不掉）。首次压缩前的启动读也不可避免。
- 有最新 compaction（位于偏移 C，保留区第一条位于偏移 F）：
  - 读消息上下文：从 F 读到文件尾，按 `buildContext()` 的既有规则组装：摘要（从 C 读 compaction entry）+ F 起保留区消息 + C 之后的新消息。
  - **0…F 之前的旧消息不读**；更早的 compaction 也不读。
- 涉及到的 store 能力改成基于活区：
  - `buildContext()` / `prepareCompaction()` / `maybeCompact` 的输入只需活区消息（`prepareCompaction` 的 `previousSummary` 来自最新 compaction；`messagesToSummarize` 从上次 `firstKeptEntryId` 开始，也在活区内）。
  - `getLatestSettings()` / `stats()` / `getLatestTodos()` 不再扫描 entries，改读目录卡字段。
  - `nextId()` 的计数器从 `lastEntryNo` 起步，不回退。
  - `JsonlSessionStore.open()` 增加「打开方式」：`full`（重建/首次建卡/迁移用）与 `active`（日常读消息用）；还是另建一个 `openActiveSession`，定案时选。
- **readouts**：stats/todos 从目录卡取；`pressureTokens` 从活区消息估算（与 `buildContext` 同尺）。`readSessionReadouts` 不再两遍全扫。
- **分页读旧历史**：`readHistoryPage`（现有 64KB 倒读）不变；它在翻很老的分页时仍按需读，这是用户主动行为，且是分页的。
- **游标**：`fileVersionOf`（size+mtime）与历史游标校验不变；目录卡 revision 与它同源即可。

### 4.4 产品层接线（每个调用点改成什么）

| 调用点 | 目标 | 备注 |
|---|---|---|
| `/api/chat/approval-mode` GET | 读目录卡 `settings`（不建整份 store） | POST 仍要 store 写 settings；读和写都不能再整份加载 |
| `/api/models` GET | 同上 | |
| `/api/chat/model`、`/api/chat/reasoning` | 读 settings 用目录卡，写仍走 store | 写入时 store 可能是 active 打开 + 索引更新 |
| `/api/chat/readouts` | 目录卡 + 活区估 token | 不再两遍全扫 |
| `POST /api/chat` | **一次请求只 open 一次**；容量检查用活区 `buildContext`；把同一个 store 交给 `executeChatRun`，不再 `createRequestContext` 二次 open | 注意 runHub / 标题改写对同一 store 的时序（见 2.2、4.2） |
| `/api/tools`、`/api/request` | 用 active 打开的 store（它们只需当前上下文/设置，不需要全部老历史） | 需要确认 `prepareModelRequest` 是否真的用到 `buildContext` 全部消息——待核实 |
| `/api/chat` GET（旧全量） | 按旧调用方决定：删掉兼容入口，或改返回分页；不能保留给前端做 reload | 现在只剩 `runCommand` 在用（外加可能的测试） |
| `runCommand` 回填 | 改成分页重取尾页 50 条 + 重取 readouts；`olderCursor` 语义恢复 | `/clear` `/compact` 后都走它 |
| `/api/chat/command` | `/compact` 用 active store；`/clear` 用 reset；只有真需要全量的命令才 full open（今天基本没有） | 注意 C81 的「按需前置条件」不要混做 |
| `/api/chat/export` | 流式读文件，不 `readFileSync` | 归 C136 |
| `SessionManager.rename` | 不重写整文件（把 title 放哪：独立 meta / 卡里 / 只改头部的定长方案——待定） | 归 C136 |
| 其它（`chat/route.ts` DELETE 走 reset、attach 等） | 检查是否全量读；reset 后同步清卡 | 全部调用点 grep 清单见 2.2 |

### 4.5 前端渲染（C135）

- 现在：分页把消息放进 `RunState.historyMessages`，`buildTranscript` 每次重算全部；`Transcript` 对 `turns` 全量 `map` 成 DOM；`TranscriptPane` 的 `canAutoFill`（`app/components/transcript-pane/index.tsx:99-106`）在内容不足一屏时继续取更早页；翻到顶再取、无上限累积。
- 目标：**只渲染视口附近的回合**（虚拟滚动）或至少一个**明确上限的渲染窗口**（例如只挂最近 N 个回合 + 「加载更早」逐步替换）。无论哪种：
  - 向上翻页后滚动位置不跳（C115 已有的高度补偿要保留）；
  - 最后一轮流式更新仍实时、过程组折叠/展开后高度变化要能重测；
  - 自动补页在「有可滚内容」时停止，不能因为回合折叠得矮而一路把全部历史取完；
  - DOM 数量有上界（验收用 document 节点数随历史总长不变的断言）。
- ⚠️ 这是可见交互改动 → 按 AGENTS 11.8 先出静态 demo（改前/改后 + 真实文案）等用户确认后再写 `app/`。若定成纯内部窗口（不改外观）也仍要先描述清楚形态。

### 4.6 明确不做（本轮）

- 不删/不压缩老历史、不做冷归档：**文件仍会一直长大**（磁盘占用、备份体积），这是另一项（建议另立条件触发项）。本轮只保证「内存/耗时不再随总长增长」。
- 不改 `runAgentLoop`、不改消息格式、不改 prompt、不改压缩算法。
- 不给轨迹（trace）文件做索引——轨迹 tab 是另一套文件；如果那 3 万条指的是轨迹记录，需要另立 plan（见六）。
- 不迁 SQLite（见 2.5）。

## 五、验收（草案，定案时再压成可执行命令）

**基线对比夹具**：在测试里合成会话（生成器放 `lib/session` 的测试辅助里）——比如 30,000 条 entry + 每 N 条一个 compaction，以及一个 120,000 条、活区相同的版本；或提供真实脱敏样本（更可选）。所有断言用同尺对比旧实现（`buildContext` 输出逐条相等）。

1. **等价性**：带目录卡读出的 `buildContext`、`getLatestSettings`、`stats`、`getLatestTodos`，与从同文件全量重建的结果完全一致（含 legacy `model`/`reasoning` 条目、多个 compaction、坏 `firstKeptEntryId` 等边界）。
2. **索引可丢/可重建**：删掉目录卡、写坏目录卡 JSON、写一个旧版本 `v`、把会话文件外部改一行 → 自动重建且结果正确；**永不把索引当唯一真相**。
3. **崩溃窗口**：文件已 append 但索引未更新（模拟两步中间崩溃）→ 下一次读重建，数据不丢；反过来索引新于文件也重建。
4. **全量读清零**：对已建卡的会话，`GET /api/chat/approval-mode`、`/api/models`、`/api/chat/readouts`、以及 `POST /api/chat` 的读取路径**不再调用 full open**（用 spy 或读取字节数断言）；发送一次请求只读一次 store。
5. **活区读**：有 compaction 的会话，打开后内存中的消息只包含「摘要 + 保留区 + 之后新消息」；不读 0…firstKeptOffset；通过 monkey-patch/读取字节计数验证。
6. **`/compact` 回填**：执行 `/compact`/`/clear` 后前端只拿尾页（请求 `/api/chat` 全量 GET 次数为 0），游标能继续往前翻。
7. **前端 DOM 上界**：翻过很多页后 DOM 节点数有上限；滚动位置补偿、最后一轮流式、自动补页、折叠展开后重测高度都不回归。
8. **性能**：30,000 条与 120,000 条（同活区）的启动/切会话/发送耗时与 RSS 差异在常数/小倍数内（具体阈值在拿到真实样本后填，不先拍脑袋）；首次建卡（无卡）与全量重建耗时如实记录。
9. **回归门禁**：`node node_modules/typescript/bin/tsc --noEmit`、全量 vitest、`pnpm lint`、`node scripts/check-plan.mjs` 全绿；现有 `lib/session/**` 的 796+387+420 行测试保持通过或按新契约改写。

## 六、⚠️ 缺什么才能定案

1. **用户拍板范围与顺序**：C134 内部先做哪几段？C135 虚拟滚动是否同一批做？C136 是否并进 C134 那一批？（建议：C134 是核心、先做；C135 可并行或缓一步；C136 并 C134。）
2. **索引字段与文件形态**：`revision` 用什么（size+mtimeNs? +ino? 头哈希？）；todos/settings 是存全文还是存偏移；目录卡名字/版本号；是否压缩。要连同「索引坏了怎么报」一起定。
3. **活区打开的 API 形态**：`JsonlSessionStore.open({mode})` vs 新类；哪些旧方法（`getEntries` 等）对外保留；`/api/tools` 与 `/api/request` 到底需不需要全量语义（需进一步读 `prepareModelRequest` / `describeRequest`）。
4. **真实数据形态**（关键）：那 3 万条是 `session.jsonl` 的 3 万条 entry？文件多大？平均/最长一条多少字节？有没有 compaction、多少次？「启动卡死」是浏览器卡还是 Node 卡？有没有 OOM？能否拿一份脱敏样本或至少统计数字做验收夹具？
5. **是否也把轨迹算进来**：若 3 万条是 trace 记录，C134–C136 不能解决，要单开轨迹分页/虚拟化 plan。
6. **磁盘策略**：「天荒地老」文件本身仍无限增长，用户能否接受？（若不能，另立归档/清理 plan。）
7. **前端虚拟滚动的具体方案与 demo**：按 11.8 需先给用户看改前/改后的静态形态；若改「仅内部渲染窗口」也要先确认。
8. 性能阈值：在本机合成基准上定，还是以用户机器真实数据为准。

## 七、整体工作量（初步粗估，2026-12-24）

> 这是按代码面**摊开影响后的量级估计**，不是承诺；动工前会按选定方案再核。**红线文件 0 个**（都不需要改 `lib/agent/index.ts`），但公共读取契约会变，属于大改。

| 工作包 | 预计涉及 | 规模 | 主要风险 |
|---|---|---|---|
| **C134 按需读取（唯一核心，最大）**：目录卡模块 + `JsonlSessionStore` 读/写改造 + `readouts` 接入 + `manager` 适配 + 设置/发送/命令/旧全量入口等全部调用点接线（原先单列的「止血三项」也在这里：设置轻读、发送单次 open、`runCommand` 回填分页） | 新增 `lib/session/index/*` 一类模块（约 300–500 行 + 测试）；改 `lib/session/store/index.ts`（628 行，改/加约 250–400 行）；改 `readouts.ts`、`manager/index.ts`；改/扩现有 3 个测试文件（796+387+420 行）+ 新测试 ~300–600 行；~8–12 个路由/服务文件小改 + 测试（约 200–400 行） | **L（核心、易返工）** | 索引一致性/崩溃恢复/活区边界（多个 compaction、legacy settings）最容易错；漏一个调用点就还有全量读 |
| **C135 前端**：转录稿虚拟滚动/渲染上限 | `transcript-pane`、`transcript`、`process-group`、滚动 hook 等 4–6 文件；新增虚拟列表逻辑 + jsdom/DOM 测试（现在前端几乎没有 DOM 测试基础，B8 未做）；约 300–700 行 + 测试 | **M–L** | 动态高度（折叠/展开/流式）下的虚拟滚动；需先 demo；测试基建要补 |
| **C136 收尾**：`rename` 不重写整文件、`export` 流式 | `lib/session/manager/index.ts`、`app/api/chat/export/route.ts` 及测试；约 100–250 行 | **S–M** | `rename` 要定「不重写整文件时 title 住哪」（可能要复用到目录卡/meta），会牵出格式选择 |

**汇总**：

- 预计 **15–20 个源码文件**（不含测试）、**3–5 个测试文件新增/改写**；**约 1,500–2,500 行改动（含测试）**，其中 C134 占一半以上。
- 按提交/批次：**C134 是唯一核心**，内部建议分 3 个可运行的小步提交——① 目录卡 + 读取层（store 能按活区打开，readouts 走卡）② settings / 模型 / 审批 / readouts 接口接线 ③ 发送单次 open、`/compact` 等命令回填分页、清理旧全量入口；**C135**（可并行，先 demo）、**C136**（可并入 C134 批次）是配套。
- 粗按投入：核心 C134 约 **4–7 天**、C135 约 **2–4 天**、C136 约 **0.5–1 天**；合计 **7–12 人日量级（±50%）**——首次做索引一致性测试与前端虚拟滚动是最可能超预算的两处。**不是「一个小优化」，但也不是推倒重来**：核心只是给现有 JSONL 读取加「目录 + 活区」，外加把 15+ 个全量调用点逐一换成按需读。
- **可以分期落地，但不能只接一半就说「顶得住」**：C134 内部先交付设置/读数轻读可以让启动先变轻；只有目录卡 + 读取层 + 全部调用点都接上，才达到「不读全部、精确拿全」的判据；C135 是页面体验的独立防线。
