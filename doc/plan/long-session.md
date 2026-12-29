# 长会话（一个会话走遍天下）：按需读取（不读全部，精确拿全）

> **核心目标（一句话）**：会话仍然完整可拿，但**每次只读需要的那一段**——不用整份读，也不漏内容。目录卡 / 活区 / settings 都是实现这一个目标的手段，不是几件独立的事。**核心 plan = C134；C135 / C136 是它的外围配套。**
>
> **状态：对照 pi / DSH / codex / opencode 后的最终方案（2026-12-24，见 2.9），⛔ 待用户拍板开工**。只写进 plan，**没有改产品代码**。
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

### 2.6 目标运行环境（2026-12-24 用户补充，很关键）

> 用户原话：「问题是咱们内部的电脑是 2G的cpu 16G的内存 还需要打开 vscode chrome浏览器等等」

- 目标机是 **2 核 / 16GB**，且同时开着 VSCode、Chrome 等——可用内存和 CPU 都紧张。
- 本详案 2.3 的基准是在**开发机**上跑的：i7-1360P（12 核 / 16 线程）、31.7GB 内存（2026-12-24 `Win32_Processor` / `Win32_OperatingSystem` 实测）——**不能把 311ms / 508ms / 958ms 直接当目标机的数字**。目标机按 **2–4 倍更慢**保守估计；内存更容易先成为瓶颈（Chrome + VSCode + Node 同时占，一旦换页/swap 整个系统都会卡）。
- 但也要注意：Node 读文件/解析主要在**单线程**上跑，2 核并不会让单次重建变快，也不会让它更慢得离谱；真正的差别是单核速度和可用内存。
- 因此对方案的要求提高：
  1. 正常启动 / 切会话 / 发消息 / 读读数，**内存里只装活区 + 小目录卡**，不能出现「同时几份整会话 entries」的峰值（现在 48MB 合成会话的启动并发测试 RSS 就到过 ~439MB；真实 90MB+ 会话在 16GB 目标机上很容易换页）。
  2. 索引重建必须是**流式低内存**（不能先 `open()` 建整份 entries 再建卡），并且**尽量不放在首屏/发消息的关键路径**：读数可以先占位后补；必要时后台建卡。
  3. 验收必须在**受限条件**下量（至少同时开 Chrome + VSCode，或对 Node 限制 CPU/内存模拟）：记录「操作前后 RSS 峰值」与「首次建卡/重建耗时」；不能只交开发机的毫秒数。

### 2.7 自检：这套方案能省什么、不能保证什么（2026-12-24）

一句话：**能确定省掉的是「重复整份解析 / 扫描」；不能保证的是「同事那台机器卡死就是它造成的」——那要先用真实数据验证根因。**

在本机做了一次最小验证（合成 46.7MB 会话 = 30,000 条消息 + 末尾一条 compaction，保留区起点 `entry_28701` 之后的活区 2.0MB / 1,301 条；独立进程各跑两次）：

| 读法 | 耗时 | heapUsed | RSS |
|---|---|---|---|
| 整份读 + 解析（现在的 `open()` 做的事） | 130ms | 104MB | 169MB |
| 只读活区（保留区起点的字节偏移 → 文件尾） | 4.4–5.7ms | 8.7MB | 52MB |

同一条数据、同一台开发机（i7-1360P，**不是目标机**），只是「读 46.7MB」换成「读 2.0MB」，耗时与内存都降了一个数量级以上。这证明了「少读」本身有效；**不能**拿来当目标机上的时延承诺。

方案成立依赖三个前提（也是它不能解决的边界）：

1. **卡死的主因是服务端全量读。** 如果主因是浏览器 DOM 或流式时整棵转录稿重渲染（归 C135），那么 C134 做完服务端会变轻，页面仍可能卡。要在真实会话 + 目标机上先分清：是 Node 慢、是内存换页，还是浏览器卡。
2. **活区显著小于全文件。** 从未压缩过的会话活区 = 全量（模型确实需要全部上下文，这一次读省不掉）；单条超大的工具输出仍会被整条解析。你们「超上限就压缩」的用法满足前提，但要用真实样本核对压缩次数、保留区的字节数。
3. **全量调用点全部改完。** 漏一个就仍有 O(文件) 路径（见 2.2）；并且没卡的老会话第一次要全量扫一遍建卡、卡坏了 / 被外部改动要重建——这一次成本省不掉，只能流式低内存、不挡首屏。
   - 注意区分：**「重建」是目录卡缺失或失效时的例外，不是每次打开都要做的事**。正常追加一条会话条目时会同步更新目录卡里变动的字段（settings / stats / todo / compaction 偏移）；只要卡还在、文件没有被外部改写，日常打开 / 切换 / 发送 / 压缩都**不**重建，也不全量扫描（见 4.2）。

因此定案前建议先做一个最小验证（约 0.5–1 天，不写产品代码）：拿一份真实会话（或至少统计：文件字节数、条目数、compaction 次数、保留区字节数、单条最大字节数），在受限环境量现状——各接口耗时、Node CPU / RSS 峰值、浏览器 DOM 与渲染耗时。确认主因在全量读，再投 C134 的完整工作量。

### 2.8 四家参考：长会话各家实际怎么做（2026-12-24 读源码）

> 读的版本：pi `a6f957f279`、codex `254fb6369c`、opencode `e6f714d2cc`（均 2026-12-23）；DSH `9e7a095561`（2026-12-17，v0.3.0-rc.4）。以下路径相对各自仓库根；只读代码与包内 README。

**先给结论：不是「大家都遇到了，所以大家都解决了」。四家分两档：**

- **pi、DSH（默认 JSONL 路径）没有解决「打开长会话要全量读」**——它们主要靠压缩把**模型看到的历史**变短，日志仍整份进内存。DSH 的 `stat`/`list` 与投影缓存是局部优化，但 open/resume 仍 `read(0, undefined)`。
- **codex、opencode 解决了读路径，但都上了 SQLite**。codex 最接近我们的设计：JSONL 是真源，另建 SQLite 历史投影（projection：从日志算出、可丢可重建的派生视图），按字节偏移增量追赶、UI 走游标分页；opencode 是整库 SQLite，按 `seq`（每会话单调递增的事件序号）做键集分页（keyset：用上一页最后一条的序号当下一页起点，不用 `OFFSET` 数行）。
- 四家**无一例外**：compaction（压缩）都是「追加一条检查点 + 读时把更早历史排除出模型上下文」，**没有一家删旧行**。→ 「文件继续变大、但读路径不再跟总长走」是行业现状；若想让文件本身变小，是另一件事。

#### pi —— 反面参照：压缩只缩模型上下文
- 每会话一个 append-only JSONL（`packages/coding-agent/src/core/session-manager.ts:41-104,1101-1102`）。
- `SessionManager.open` → `loadEntriesFromFile`：**整文件**逐行 `JSON.parse` 进 `entries[]`，`_loadEntries` 全部留内存、`_buildIndex` 建 `byId` Map（:630-675,1051-1070,1107-1146）。
- `list()`：每个会话文件全量流式读完，还把所有 user/assistant 文本拼成 `allMessagesText`（:804-894,953-986）；没分页、没持久化索引。
- compaction 追加 `compaction{summary, firstKeptEntryId}`（:1304-1330），`buildContextEntries` 只从保留区起读（:476-514）；但 `fileEntries` 仍含全部旧消息（:1111）。
- 唯一可借：**改名就是追加一条 `session_info`**（`appendSessionInfo` :1347-1360，最新一条生效），不重写文件——正是我们 `title` 条目的先例。
- 结论：**别拿「pi 也这么做」当理由**——它没有长会话读路径优化。

#### DSH —— 头/列表可轻读，但打开日志仍全量
- 默认 JSONL，可选 SQLite provider（`packages/bundle/base/cordis.patch.yml:142-145`）；SQLite 要显式替换 profile。
- `stat`/`list` **只读 header**：`stat` 只读第一行 / 首个 zstd 帧；`list` 扫目录，header 按 revision（物理版本：dev/ino/size/mtimeNs/ctimeNs）在内存里复用，不读事件行（`packages/session/session-persistence-jsonl/src/index.ts:222-230,637-706`；README.zh:89）。
- **投影缓存**（`session-projection-cache`）：每会话持久化已注册的「投影值」（列表用的名称、统计、goal 快照等）；冷列表**零 I/O 读缓存**（`packages/session/session-projection-cache/README.zh.md:12,55-67`；`packages/api/session-controller/src/list.ts:270-301`）。写点 = create / turn-end / dispose，加上节流「每 200 事件或 5000ms」（`packages/bundle/base/cordis.patch.yml:210-214`）。
- 但 **open/resume 仍 `handle.read(0, undefined)`**（`packages/session/session-data-persisted/src/index.ts:73,93`）；JSONL 的 `read(offset,length)` 是**整份解码后 slice**（`.../session-persistence-jsonl/src/storage.ts:122-183`）。→ 有偏移 API ≠ 真的按偏移读。
- 可选 SQLite provider：一事件一行（`seq/type/time` 列 + 派生表 llm_calls/tools/compactions），真范围读 `WHERE seq >= ? AND seq < ?`（`packages/session/session-persistence-sqlite/src/sqlite.ts:1133-1184`）；但产品路径仍全读，FTS（全文检索）是独立搜索库。
- UI 历史有真正的窗口分页：Web `session/events` 默认 `maxMessages=50`，接受 `throughSeq/beforeSeq/maxMessages/turnWindow`、返回 `hasMore`（`packages/api/session-controller/src/history.ts:25-27,132-167`）；客户端 `PAGE_MESSAGES=50`，`loadOlder` 向上 prepend（`.../client/sessions/session.ts:52-63`）。**但** `paginate` 是在完整 `events` 数组上从尾切，observation 仍是全量读 → **分页只省传输/渲染，不省服务端读**。
- compaction：追加 `surfaceOp:{op:'replace',startSeq,endSeq}` 的 checkpoint，把旧节点移出可见 surface（模型可见的那份投影），旧事件永留（`packages/compaction/compaction/README.zh.md:12`；`packages/compaction/compaction-basic/src/region.ts:497-515`）。prune（裁剪超长工具输出）同样只追加替换事件。
- 结论：**可借「日志是唯一真源、可见面是可重建投影、列表字段走零 I/O 缓存」**；但 DSH 自己并没有把 JSONL 的打开读变成 O(活区)，别把它的现状当目标。

#### codex —— 最接近：JSONL 真源 + 字节偏移增量投影 + 游标分页
- 真源：每 thread 的 rollout JSONL（`codex-rs/rollout/src/recorder.rs:1864-1886`）；DB 是派生：`state_5.sqlite`（线程索引）+ `thread_history_1.sqlite`（`thread_turns` / `thread_items` 展示行）。
- **增量追赶**：`thread-store/src/local/thread_history_materialization.rs:31-32,41-74,146-197,234-257`——从 `next_rollout_byte_offset` 起 seek，按 1MiB 或 256 步一批物化并提交检查点；`next_rollout_byte_offset == file.len()` 直接跳过。
- **分页**：`thread/turns/list` 与 `thread/items/list`，游标双向翻页；turns 默认 25、上限 100（`app-server/src/request_processors/thread_processor.rs:6555-6558`；协议 `app-server-protocol/src/protocol/v2/thread.rs:2026-2048,2105-2147`）。`thread/resume` 可 `excludeTurns:true` + `initialTurnsPage` 只带最近一页（`thread.rs:490-501,547-568`）。
- **模型上下文不从文件头读**：paginated（新分页模式）恢复用 `ReverseJsonlScanner`（64KiB 块从尾倒读），遇最新一条带 `replacement_history` + `window_number` 的 `Compacted` 就停（`rollout/src/model_context.rs:26-57`；`thread-store/src/local/model_context.rs:31-56,76-89`；`core/src/session/rollout_reconstruction.rs:66-92,563-578`）。compaction 追加 `Compacted{message, replacement_history}`，旧行不删（`core/src/compact.rs:765-882`；`core/src/session/mod.rs:5810-5824`）。
- 双模债：`legacy` 线程仍是整份 `load_rollout_items` 进 `Vec`（`rollout/src/recorder.rs:1195-1200,1223-1288`），`thread/turns/list` 对 legacy 仍每次重放整文件（`thread_processor.rs:3710-3714`）；新线程默认 `paginated`（`app-server-protocol/src/protocol/v2/thread_data.rs:79-89`）。冷归档 zstd 会让 seek 退化为整份解压到临时文件（`rollout/src/seekable_reader.rs:86-113`）。
- 结论：**我们的「目录卡 + 活区 + 尾页」在结构上就是 codex 的轻量版**。值得吸收两点：① 卡里记 **已处理到的字节偏移 + 条目数**，新数据只补读尾部，revision 不符不必一律重建；② 首次投影仍 O(n)，行业现状，不必回避（见 2.7）。

#### opencode —— SQLite + seq 键集分页
- 整库 SQLite（WAL）：`session_message`（session_id, type, **seq**, data JSON）+ `session_part`，唯一索引 `(session_id, seq)`（`packages/core/src/database/schema.gen.ts:344-369,480-490`）。
- 消息 API 默认 **50 条**、`limit` 1–200、cursor=`{id, order, direction}`：id 查 seq → `> / < seq ORDER BY seq LIMIT`（`packages/server/src/handlers/message.ts:12,44-62`；`packages/core/src/session/store.ts:141-174`）。客户端首屏默认 **20 条**，向上 `loadMore` 前插（`packages/client/solid/data.ts:93,2359-2377,2490-2559`）。
- 模型上下文：查最新 completed compaction 的 `seq`，只读 `seq >= compaction.seq` 的行（`packages/core/src/session/history.ts:240-293`）；每个 step 都重读（`.../session/runner/llm.ts:282-305`），没有跨 step 缓存——是 O(活区)，不是 O(总长)。
- compaction 默认保留 15k token，追加一条 compaction 行，旧消息不删（`.../session/compaction.ts:272`；`.../session/projector.ts:1185-1189`）。
- UI：TUI 自做「尾部 40 行挂载 + 每次回填 60 行」的窗口（`packages/tui/src/routes/session/index.tsx:169-172,490-546`），不是虚拟滚动库；查找/时间线仍可全量加载。改名是发一条事件再更新 SQL 行（`packages/core/src/session/session.ts:81-84`），O(1)。
- 结论：**换 SQLite 也得改读法**——opencode 靠 `seq` 索引 + 游标分页 + compaction 边界一起成立；它的客户端首屏 20、API 默认 50，可作为我们分页默认值的参照。

**对当前方案的四条校验 / 修订**：
1. **不是拍脑袋**：JSONL 真源 + 可重建投影 + 只读活区/尾页，codex 的 paginated 模式就是这么做的；opencode 是 SQLite 版的同一思路。我们方案成立。
2. **写入侧要会增量追赶**（已写进 4.1 / 4.2）：卡里除 `revision` 外记 `nextByteOffset` + `entryCount`；若卡落后于文件（崩溃窗口），先尝试从 `nextByteOffset` 起只补读新增行；只有前缀不可信/文件变短/新增行不合法才全量重建。这是 codex 的 `projection_state` 做法，能减少「停卡 → 重建」的代价。
3. **别把「压过」当「读得少」**：四家都靠 compaction 边界让模型上下文只看活区，但 pi/DSH 的打开读仍是全量。我们的 C134 必须真按偏移只读（tail / 活区），不能只在内存里过滤——否则只是又一个「DSH JSONL 现状」。
4. **分页默认值**：opencode 客户端首屏 20 / API 50，codex turns 默认 25 / 上限 100；我们 C115 尾页 50 条 / 1MB 在合理区间，不必改。若将来要跨会话搜索/多维查询，再考虑 SQLite（opencode 方案）；当前线性日志 + 一张目录卡够用。

### 2.9 最终方案（2026-12-24；对照四家后收敛，⛔ 待用户拍板开工）

**一句话**：`session.jsonl` 仍是唯一事实源；每个会话加一张很小、可重建的目录卡；日常操作只读「卡 + 活区（最新压缩保留区 → 文件尾）或尾页」，不再全量打开；改名追加 `title` 条目；前端只渲染视口附近。**不换 SQLite、不删旧历史、不压缩活跃会话日志**（压了就不能按偏移 seek——codex 的 zstd 冷文件也退化为整份解压）。

**定下的设计**
- 目录卡 `session.index.json`（v1、原子写）：`revision {size, mtimeNs, ino}` + `nextByteOffset` + `entryCount` + `lastEntryNo` + `title` + `settings` + `stats` + `todos` + 最新 `compaction {id, offset, firstKeptEntryId, firstKeptOffset, tokensBefore}` + **边界指纹**（首行与 `nextByteOffset` 处上一行的哈希，只读几百字节即可校验前缀没被动过）。不存消息正文与摘要正文。
- 写入：所有 append 成功后就地更新卡（字段增量）；标题 = 追加 `title` 条目（最新生效、空串清除、旧 header 兜底）。
- 容错与追赶：**卡落后但文件只是变长、inode 与边界指纹对得上** → 从 `nextByteOffset` 起只补读新增行（对齐 codex 的增量追赶）；否则（无卡 / 卡坏 / 版本不符 / 文件变短 / inode 变 / 边界不符 / 新增行不合法）→ **流式单遍全量重建**（不在内存里留全部 entries）。
- 读取：日常只 `active` 打开——有最新 compaction 就从 `firstKeptOffset` 读到文件尾（含摘要行）；没有就从文件头读到尾（这种会话省不掉）。`buildContext` / `prepareCompaction` 只吃活区；`stats/settings/todos/title` 读卡；`readouts` = 卡 + 活区估 token；旧历史按页读（C115 已做，保留）。
- 调用点：全部按 4.4 表改完；`POST /api/chat` 一次请求只打开一次 store；旧全量 `GET /api/chat` 与 `runCommand` 全量回填去掉；`rename` / `adoptFirstMessageAsTitle` 追加 title；`export` 流式。
- 前端（C135）：转录稿只渲染视口附近回合（虚拟滚动 / 渲染窗口）；按 11.8 先给静态 demo 再动 `app/`。
- **不算完成**：漏一个全量调用点，或只在内存里过滤而没有真的按偏移少读，都不算达到目标。

**顺序（一批一分支）**
0. 真实样本 + 目标机 / 受限环境的归因测（0.5–1 天，不改产品代码）：确认卡死主因在服务端全量读、量出现状；若主因是浏览器 DOM 或别的 → 回到方案。
1. C134 第 1 步：目录卡模块 + 重建 / 追赶 + `active` 打开 + readouts / 设置读数轻读（启动先变轻）。
2. C134 第 2 步：所有设置 / 工具 / 请求接口；发送单次 open；`runCommand` 分页回填；删旧全量入口（达到稳态自适应）。
3. C134 第 3 步 / C136：`title` 追加与列表 / 摘要适配；`export` 流式；遗漏清理。
4. C135：先 demo → 再实现；与 C134 同一批还是紧随其后，由用户定。

**验收判据**见五（等价性 / 索引可丢可重建 / 崩溃窗口 / 全量读清零 / 活区读 / 前端 DOM 上界 / 30k 与 120k 同活区性能 / 目标机实测）。量级：约 15–20 个源码文件、1,500–2,500 行（含测试）、7–12 人日 ±50%，0 红线文件。

### 2.10 三个边界问题（2026-12-24 用户追问）

1. **名字从没改过 → 标题一直在文件头（第一行）？** 是。旧文件只有 header 里的 `title`；新方案只在**改名时**追加 `title` 条目，没改过就不追加。头在文件最前面不是问题：无卡时读头只读第一行（列表本来就是这么做的），有卡时直接读卡里的 `title`；**从不为了拿标题扫正文**。列表在卡不可用但文件尾有 `title` 条目时，从尾部小窗口倒读找最新一条，再回退 header。改过名后 header 的旧 title 永远只是「没有任何 title 条目时」的兜底。
2. **配置（settings / 旧 model / reasoning）很久没更新 → 那条记录很靠前？** 是，但它不需要被「找到」。卡里存的是**折叠后的生效快照**（当前模型 / 推理档位 / 审批），不是「最后一条 settings 的偏移」——就像一个变量存的是最终值，不是它在哪一行被赋值。全量重建时按 `getLatestSettings()` 同一套规则把每条 settings/model/reasoning 折一遍；日常增量追赶只从 `nextByteOffset` 之后的新条目继续折；读取直接拿卡里的值。所以那条记录的物理位置（第 1KB 还是第 100MB）与读取代价无关。`stats`（累计）、`todos`（最新快照）、`title`（最新值）同理。
3. **除 session.jsonl 外还有很多衍生 JSON 文件，会不会越堆越多？** 分两类：
   - **本方案只新增一种：每会话一张 `session.index.json`**（1 个 / 会话，不按页 / 按块再建文件）。它只存折叠后的值 + 几个偏移，大小有界、不随消息数增长；原子写只多一个临时文件（写完即删，孤儿临时文件打开时清）；删会话时跟着目录一起删；损坏就重建，不留备份。
   - **现在真正在无限长的是 `trace.<runId>.jsonl`**：每次 run 一个文件。本机开发数据根实测：55 个会话、96 个轨迹文件；`session.jsonl` 合计 4.25MB，trace 合计 **71.4MB**（最大单文件 4.1MB，而最大 session 只有 0.49MB）。它不属于 C134（C134 不读、不索引轨迹），需要一个**单独的保留策略** → 已记入池子 **C143**（按文件数 / 字节数 / 天数 / 全局上限之一或组合，只删旧 `trace.*.jsonl`，不碰会话日志；默认值待拍板）。不处理它，磁盘会继续被轨迹吃掉。
   - 其余 JSON（`models.json`、`mcp.json`、`workspaces.json` 等）是全局配置，数量固定，不随会话增长。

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
  revision: { size, mtimeNs, ino },   // 上次更新卡时会话文件的物理版本；具体用什么字段待定
  nextByteOffset: 48123456,           // 卡已处理到的字节位置（换行边界；照 codex 的 projection_state 增量追赶，见 2.8）
  entryCount: 12345,                  // 已处理的条目数（不含会话头）
  lastEntryNo: 12345,                 // 下一个 id 的计数器
  title: "会话名" | null,             // 最新生效的标题（来自最新一条 title 条目；没有则用头里的旧值）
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
- 写会话文件成功、写索引失败：**不回滚文件**。下次读发现卡落后于文件（`file.size > nextByteOffset` 且 revision 只差 size/mtime）：**先从 `nextByteOffset` 起只读新增的字节、按行补进卡**（新增行全部是合法 JSON、偏移连续才算数）；成功就追平，不付全量。只有「文件比卡记录的短 / inode 变了 / 前缀已不可信 / 新增行解析失败」才退回全量重建。（对齐 codex 的字节偏移增量追赶，见 2.8。）
- `updateSettings` / `appendTodo` / `commitCompaction` 在内存里同步更新索引字段（compaction 还需要知道写入的字节偏移——`appendEntry` 用 `stat`/文件长度算；或 append 前记录现有 size）。
- **旧会话（盘上没有目录卡）**：第一次访问时全量读一遍建卡（一次性成本）；之后走增量。建卡失败/索引损坏 → 同样重建，不能假装读取成功。
- **改名不能触发重建。** 现状 `rename` / `adoptFirstMessageAsTitle` 会整份重写文件（头里的 title）；改法：标题像 todo / settings 一样**追加一条 `title` 条目**（`{ type:"title", id, timestamp, title }`，最新一条生效，空串 = 清除显示名）。`rename` = 往文件尾追加一行 + 更新目录卡 `title`——O(1)、不移动任何已有偏移、不重建。旧文件头里的 `title` 作为「没有任何 title 条目」时的初始值（旧的读法约定不用改）。`GET /api/sessions` 的摘要缓存改为优先取最新 title 条目（或目录卡）；`adoptFirstMessageAsTitle` 同样改成追加一条，不再 `readFile()` 全文件。
  - 备选：标题放一个独立的小 meta 文件。少改日志格式，但多了一份要单独维护的事实（而追加式与现有「状态靠追加表达」（`todo` 是先例）一致）；建议走追加 `title` 条目。
- 其它外部改写路径（若有）同样必须让目录卡失效或同步更新；现存的 rename / adopt 改成追加后，就不再是整文件重写。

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
| `SessionManager.rename` | 追加一条 `title` 条目 + 更新目录卡的 `title`；不读/不重写整个文件，不触发重建 | `adoptFirstMessageAsTitle` 同走这条路；`SessionEntry` 新增 `title` 类型，读标题的地方（会话列表摘要、会话头读取）跟着认它 |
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
10. **目标机实测**：在 2 核 / 16GB、开着 VSCode + Chrome（或等效资源受限）的条件下，记录 30,000 条真实/合成会话的：启动、切会话、发送、首次建卡、重建的耗时与 Node RSS 峰值；判据是「稳态操作不随文件总长增长」+「不出现 GB 级内存峰值 / 不触发系统换页」。具体毫秒阈值拿到真实样本后填。

## 六、⚠️ 还要拍板 / 还没验证的（2026-12-24 参考后收窄）

> 索引字段、活区读法、改名方式、分页默认值等**已经定在 2.9 / 4.x**；下面是真正还没落地的。

1. **用户拍板开工**：是否按 2.9 的顺序做？C135（前端虚拟滚动）同批还是紧随 C134 之后？（建议：C134 先做；C135 先给 demo 再定。）
2. **真实数据形态**（关键，未验证）：那 3 万条是 `session.jsonl` 的 3 万条 entry，还是 trace？文件多大、平均/最长一条多少字节、压缩过几次、保留区多大？「启动卡死」是浏览器卡还是 Node 卡、有没有 OOM？能否给一份脱敏样本或至少统计数字当验收夹具？
3. **第 0 步归因**：在目标机/受限环境量完前，不承诺「卡死一定消失」。若主因不是服务端全量读（而是浏览器 DOM、其它接口、trace），C134 不解决它，要改用 C135 或另开 plan。
4. **磁盘策略**：本轮明确不删旧历史（四家都如此），文件会无限增长；能否接受？不能则另立归档/清理 plan。
5. **目标机验收阈值**：用相对判据（30k vs 120k 同活区差异在常数/小倍数内）先写验收；绝对毫秒阈值拿到真实样本后在目标机上填。

## 七、整体工作量（初步粗估，2026-12-24）

> 这是按代码面**摊开影响后的量级估计**，不是承诺；动工前会按选定方案再核。**红线文件 0 个**（都不需要改 `lib/agent/index.ts`），但公共读取契约会变，属于大改。

| 工作包 | 预计涉及 | 规模 | 主要风险 |
|---|---|---|---|
| **C134 按需读取（唯一核心，最大）**：目录卡模块 + `JsonlSessionStore` 读/写改造 + `readouts` 接入 + `manager` 适配 + 设置/发送/命令/旧全量入口等全部调用点接线（原先单列的「止血三项」也在这里：设置轻读、发送单次 open、`runCommand` 回填分页） | 新增 `lib/session/index/*` 一类模块（约 300–500 行 + 测试）；改 `lib/session/store/index.ts`（628 行，改/加约 250–400 行）；改 `readouts.ts`、`manager/index.ts`；改/扩现有 3 个测试文件（796+387+420 行）+ 新测试 ~300–600 行；~8–12 个路由/服务文件小改 + 测试（约 200–400 行） | **L（核心、易返工）** | 索引一致性/崩溃恢复/活区边界（多个 compaction、legacy settings）最容易错；漏一个调用点就还有全量读 |
| **C135 前端**：转录稿虚拟滚动/渲染上限 | `transcript-pane`、`transcript`、`process-group`、滚动 hook 等 4–6 文件；新增虚拟列表逻辑 + jsdom/DOM 测试（现在前端几乎没有 DOM 测试基础，B8 未做）；约 300–700 行 + 测试 | **M–L** | 动态高度（折叠/展开/流式）下的虚拟滚动；需先 demo；测试基建要补 |
| **C136 收尾**：`rename` 改追加 `title` 条目、`export` 流式 | `lib/session/manager/index.ts`、`app/api/chat/export/route.ts`、`lib/types.ts`、会话列表摘要读取（标题来源）及测试；约 100–300 行 | **S–M** | `title` 成为新的追加式条目 → 所有「读标题」的地方（列表 / 详情 / 摘要缓存）都要认最新一条；旧文件头兼容回退 |

**汇总**：

- 预计 **15–20 个源码文件**（不含测试）、**3–5 个测试文件新增/改写**；**约 1,500–2,500 行改动（含测试）**，其中 C134 占一半以上。
- 按提交/批次：**C134 是唯一核心**，内部建议分 3 个可运行的小步提交——① 目录卡 + 读取层（store 能按活区打开，readouts 走卡）② settings / 模型 / 审批 / readouts 接口接线 ③ 发送单次 open、`/compact` 等命令回填分页、清理旧全量入口；**C135**（可并行，先 demo）、**C136**（可并入 C134 批次）是配套。
- 粗按投入：核心 C134 约 **4–7 天**、C135 约 **2–4 天**、C136 约 **0.5–1 天**；合计 **7–12 人日量级（±50%）**——首次做索引一致性测试与前端虚拟滚动是最可能超预算的两处。**不是「一个小优化」，但也不是推倒重来**：核心只是给现有 JSONL 读取加「目录 + 活区」，外加把 15+ 个全量调用点逐一换成按需读。
- **可以分期落地，但不能只接一半就说「顶得住」**：C134 内部先交付设置/读数轻读可以让启动先变轻；只有目录卡 + 读取层 + 全部调用点都接上，才达到「不读全部、精确拿全」的判据；C135 是页面体验的独立防线。
