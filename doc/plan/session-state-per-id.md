# 会话状态按 id 各自保留（切换只换当前指向）—— 影响分析与详细设计

> **状态**：2026-12-31 · **已实施（代码 + 测试 + 浏览器场景验证），待 Owner 确认提交**。
>
> **需求来源**：用户 2026-12-30：「而且我还发现自从我们只保留当前切换会话的缓存 竞态问题就特别的多」；2026-12-31 选定甲方案：「会话状态按 id 各自留一份，切换只换当前指向」，并要求先出**影响分析 + 详细设计**。
>
> **Owner 口径**：2026-12-31 说「开始实施吧」；按本文默认口径执行——**在跑的会话切走后继续收帧**（其余默认：4 个会话 / 8MB、`HistoryCache` 退休、两批一起做）。
>
> **它改的是哪条旧决策**：C27 的 **N5**（2026-12-20 复确走乙：只保留当前会话的实时副本，切走退订并丢草稿）与 **N8**（草稿与实时流只当前会话；历史页只留最近 4 个会话的 LRU 缓存）。原文见 `doc/plan/c27-run-reconnect.md` 第 541 / 642 / 676 行。本项是对这两条的修订；已在 c27 详案**追加补记**，不改写旧文。

---

## 一、为什么还要动结构

### 1.1 现在的「切换」实际做了什么

假设正在看 A，点 B：

```
点 B
  ├─ useSessions.select(B) → currentId = B
  └─ useAgentRun 的 effect 换到 B：
        ├─ hydrateIfMissing(B)（没有桶才拉历史）
        └─ attachRunStream(B)（给 B 开流）
     同时 A 的 effect 清理函数（app/lib/use-agent-run.ts:108）：
        └─ detachRunStream(A)：abort A 的流 + 清空 A 的草稿 / loading / 待审批
     A 之前发出去的请求（历史 / 读数 / 历史同步 / frame）可能还在路上
```

拆开看，这一步同时做了四件不同的事：

1. **换显示对象**（currentId：B）；
2. **把 A 的实时状态清掉**（`detachLiveStream`，`app/lib/run-store/index.ts:850-886`）；
3. **可能把 A 的整只桶删掉**（`syncHistoryCache` 回收「不在 LRU 里」的桶，`app/lib/run-store/index.ts:1040-1074`）；
4. **让 A 的流断开**（`activeAborts` + `detach`）。

而每个异步回调用的是**同一个全局的“当前”**：`viewingSessionId`（`app/lib/run-store/index.ts:66-69`，`attachLiveStream` 写、`detachLiveStream` 清）。所以每次回包都要重新问「现在还在看 A 吗？」——答错一次，旧数据就写进新会话的界面，或者把别人的桶删掉。

### 1.2 已经出现过的证据（同一类问题、不同入口）

| 时间 | 表面症状 | 真正的根因（都在“当前”上） |
|---|---|---|
| 2026-12-30 之前 | 发第一条消息后页面不动、刷新才出现回答（`4e7e339`） | `syncHistoryCache` 回收「不在缓存里的桶」时，把刚 hydrate 好、还没进缓存的新会话桶删了 |
| c27 收尾 | 历史 LRU 把「正在看的会话」认错（`c27-run-reconnect.md:868-871`） | `syncHistoryCache` 的入参被当成当前；晚到的 A 让缓存以为 A 是当前 |
| 2026-12-30 | 新建会话页面抖动（输入卡片高度 214→172→186→214） | 切换被推迟到列表刷新之后；工作空间名靠 currentId 反查，落空 |
| 2026-12-30 | 新建后立刻切走，空的「新会话」留在左侧（`?ifEmpty=1` 没生效于残留的那条） | 创建还在路上，完成后又 `setCurrentId(新 id)`，把用户刚选的会话盖回去 |
| 2026-12-30 | 快速连点「+」建出两条空会话，切走只删当前那条 | 两次创建都在第一次完成前看到旧 currentId + 旧空状态 |

这些 bug 单看都在不同文件（`use-sessions`、`run-store`、`page`），修法也都是对的；但**每一次都是“在某个回调里再加一道‘我还是不是当前’的判断”**。现在 run-store 里已有 `historySeq` / `readoutSeq` / `deletedSessions` / `viewingSessionId` 四套防护，`use-sessions` 又加了 `currentIdRef` / `creatingRef`，`use-command-menu` 有 `cancelled`。根因不除，护栏数量只会继续长。

**一句话**：以前是「切一次会话 = 把旧会话拆掉、按新会话重盖」，旧会话还在路上的工人会把家具送错门；甲方案改成「每个会话各有一间房，切换只是把眼睛转过去」。

---

## 二、影响分析

### 2.1 按会话存在、但切换时会被清 / 被删 / 只给“当前”一份的状态

| # | 状态 | 现在住哪（代码） | 切换时现在发生什么 | 甲方案之后 |
|---|---|---|---|---|
| 1 | **运行桶（bucket）的实时字段**：本轮草稿 `messages`、`loading`、`pendingApproval` / `pendingAsk`、`toolOutputs`、`error`、`compacting`、`reconnectAttempt` / `disconnected` | `useRunStore.runs[sessionId]`（`app/lib/run-store/index.ts`） | `detachLiveStream`（850-886）把它们**清空**（历史页保留） | **不清**。桶随会话保留；切换不改任何桶内容 |
| 2 | **历史页**：`historyMessages` / `olderCursor` / `historyVersion` | ① `runs[sessionId]`；② `historyCache`（LRU 4 个会话 / 8MB，`app/lib/history-cache/index.ts`）**第二份引用** | 第 2 份进 LRU；`syncHistoryCache` 回收时，**把不在缓存里的整只桶删掉** | **桶是唯一持有**；退休 `historyCache` 的“第二份副本 + 删桶”逻辑，只保留淘汰策略：**只淘汰空闲且非当前的整只桶** |
| 3 | **live 流 / 重连** | `activeAborts`（sessionId → AbortController）、`attachLiveStream`（897 起） | `useAgentRun` 清理时 abort A 的流；返回 A 要靠 snapshot 重拿 | **切换不 abort**；流随该会话的 run / 连接活到结束；`startRun` 先 abort 同会话旧流，保证一会话一条流 |
| 4 | **`viewingSessionId`** | run-store 模块级变量（66-69）；attach 写、detach 清 | 被当成「谁是当前」的**数据正确性判据** + LRU 保护 | 只做 **LRU 保护**（“当前会话的历史别淘汰”），不再参与任何“数据能不能落地”的判断；由 `useSessions.showCurrent` 同步写入 |
| 5 | **模型选择器数据**（`/api/models?sessionId=` 的 `groups` / `current` / `reasoning`） | `ModelPicker` 组件本地 state；`page.tsx:439-440` 用 `key={currentId}` 强制重挂 | 每次切会话 → 重挂 → 重新 GET → 先显示「加载模型…」再显示模型与思考档位 | 按 `sessionId` 缓存；切回已取过的会话**不重取、不闪**；配置弹框关闭时整体失效一次 |
| 6 | **审批模式 / 本次会话允许名单** | `useApprovalMode` 的 `snapshots` 按会话存（42-45），但只有**一个** `revision`（47） | 每次切会话重新 GET；旧会话的慢响应被全局 revision 丢弃（不是写进旧会话，而是不要了） | 每会话一份 snapshot + **每会话自己的 revision**；已有缓存的会话切回不再 GET；写操作（切换 / 撤销 / 本会话允许）各自刷新自己的那份 |
| 7 | **命令快照**（技能清单随工作空间变） | `useCommandMenu` 里**单份** `commands` + `loadedSessionId`（131-190） | 换会话就重取；新快照回来前，`commands` 还是上一条会话的 | 按 `sessionId` 一份；切回用缓存；配置弹框关闭 / `/reload` 用一个全局 epoch 让所有缓存一起失效 |
| 8 | **轨迹数据**（`/api/traces` 的 runs + fold） | `useTraces` 本地 `runs` / `fold`（40-84） | 换会话 abort 重取，但**旧数据在新数据回来前没有 sessionId 标记** → 可能短暂显示上一条的轨迹 | 只显示「属于当前 sessionId」的结果（state 带 sessionId）；轨迹体量大，**不做跨会话缓存**，只保证不串 |
| 9 | **输入框草稿** | `useCommandMenu` 的 `drafts` 按 sessionId 存（67-80）+ localStorage | **已经是按会话**，切会话不清 | 不动。它正是本方案在输入区的先例（“草稿按会话存，切会话不用任何清空 / 恢复 effect”） |
| 10 | **会话列表 / 当前选中 / 新建删除** | `useSessions`：`sessions` + `currentId` + `currentIdRef` / `creatingRef` | 新建 / 切换 / 删除的用户意图竞争 | **保留现有的用户意图保护**（见 3.4）。甲方案消掉的是“数据该写谁”的竞争，不替代“两次用户操作谁赢”的判断 |

### 2.2 共享路径与共享契约

**会碰的公共路径**（都是几乎所有会话切换 / 所有 run 帧必经）：

- `useSessions.showCurrent`（所有切换入口：初始选中 / 点击 / 新建 / popstate / 删除后自动选）——加一个同步通知 `noteViewingSession(id)`；
- `useRunStore` 的桶生命周期：`hydrate` / `loadOlder` / `refreshAfterDone` / `runCommand` / `refreshReadouts` 的落桶、`startRun` 的帧循环、`attachLiveStream` / 流清理；
- `useAgentRun` 的切换 effect（hydrate + attach + 清理）；
- 页面里按会话取数的 UI 钩子：模型选择器、审批模式、命令快照、轨迹。

**共享契约的变化**（都是前端内部，不改服务端）：

| 契约 | 变化 |
|---|---|
| `RunState` 字段 | **不变**（不新增字段；桶存在 = 历史缓存可用，沿用 `hydrateIfMissing` 的判断） |
| `useRunStore` action | 删 `detachRunStream`（切换不再清理）；加 `noteViewingSession(sessionId)`（只更新 LRU 保护用的“当前”） |
| `HistoryCache`（`app/lib/history-cache/`） | **退休**：不再存第二份历史页、不再在 `sync` 时删桶；退役后的 LRU“选谁淘汰”抽成一个纯函数模块（见 3.2），run-store 按它删桶 |
| 页面接到组件的 props | `ModelPicker` 不再靠 `key={currentId}` 重挂；其它 key 不动 |
| `useApprovalMode` / `useCommandMenu` / `useTraces` | 内部状态从“当前一份”变“按会话一份”（返回形状不变，页面接线基本不动） |

**明确不动**：

- 服务端 `runHub`、所有 `/api/*` 路由、会话文件格式、`session.jsonl` 读写；
- **红线 `lib/agent/index.ts`**（本工程不碰引擎）；
- 历史页的取数规则（尾页 + 游标 + 读接口）、约 4 个会话 / 8MB 的上限（数值沿用 N8，先只改“淘汰谁”）；
- 输入框草稿（已按会话存）、侧栏 `/api/chat/running` 轮询（刷新后 / 别的标签页启动的 run 仍靠它）；
- 新建空会话“不发送消息、切走就删”的规则（`app/page.tsx:279` 的 `discardUntouched`）与今天加的三个创建保护。

### 2.3 要改的模块、分两批

**第 1 批 · 核心（先做这一批就能消掉数据串会话类竞态）**

| 文件 | 改什么 | 测试 |
|---|---|---|
| `app/lib/run-store/index.ts` | 删 `detachLiveStream` 的清理与清理调用；删 `syncHistoryCache`；桶回收到纯函数；加 `noteViewingSession`；`startRun` 先 abort 同会话旧流；保持每会话 seq 校验（同一会话内部仍需要） | `index.test.ts` 扩用例 |
| `app/lib/history-cache/` → 新的桶 LRU 纯函数模块（名字实现时定，建议 `app/lib/run-bucket-lru/`） | 只做“从桶清单里挑出该淘汰的 sessionId”：只看是否空闲 / 是否当前 / 最近访问顺序 / 字节；**不持有数据** | 新目录 `index.test.ts`（原 `history-cache/index.test.ts` 的语义迁过来） |
| `app/lib/use-agent-run.ts` | 清理函数不再 `detachRunStream`；只移除监听；切会话仍 hydrate + attach | 现有测试；浏览器探针 |
| `app/lib/use-sessions/index.ts` | `showCurrent` 里加 `noteViewingSession(id)`；今天加的 `currentIdRef` / `creatingRef` / 弃建删新**全部保留** | 现有 3 条 + 1 条确认 showCurrent 通知 |
| `app/lib/run-fold` / `run-snapshot` | 预期**不改**（若实现时发现桶保留导致某字段语义需要标记，再在评审里说） | — |

**第 2 批 · 按会话的 UI 数据（独立、可后做；建议一起做完）**

| 文件 | 改什么 |
|---|---|
| `app/components/model-picker/index.tsx` + `app/page.tsx` | 去掉 `key={currentId}` 重挂；数据按 sessionId 缓存；切回不重取；`refreshToken` 整体失效 |
| `app/lib/use-approval-mode.ts` | snapshot 已按会话；`revision` 改成按会话一份；只给没有缓存的会话发 GET |
| `app/lib/use-command-menu.ts` | `commands` / `loadedSessionId` 改成按会话的 Map；加 epoch 处理配置弹框 / `/reload` 的整体失效 |
| `app/lib/use-traces.ts` | 结果带 sessionId，只返回当前会话的结果（不缓存大轨迹） |

> 给这些 hook 补单测时会触发 AGENTS 6.5（有单测的实现要迁成 `<模块>/index.ts` + `index.test.tsx`），属于机械搬迁，不影响行为。**已按必须做补齐**（4 个 hook + ModelPicker 都有 jsdom 测试，见 4.1 与第七节）。

### 2.4 改动规模（按 AGENTS 1.5 摊开说）

- **不是「一点点」**：它动的是 `run-store` 这条所有 run / 所有切换都走的公共路径，外加 4 个 UI 数据钩子；预计 **10 个左右源码文件 + 3~5 个测试文件**，**2 个批次 / 2~3 个提交**。
- **红线文件**：不含 `lib/agent/index.ts`。
- **服务端**：不改任何 API / RunHub / 存储（所有结论都来自前端状态归属）。
- **还没查清 / 要边做边量的**：
  1. 空闲桶（没有 run、没有加载、没有草稿）的总内存上限：本设计沿用 4 个会话 / 8MB 的“历史页”口径，但桶里还有工具输出等字段，需要实测后决定是否加“空闲桶数量上限”；
  2. 后台继续收帧的 CPU：本设计保留“还在跑的会话”的后台流，多个长 run 并行时比 N8 的“切走就断”多一点开销；若实测明显，可以退成“切走只退订、但桶不删”，回来靠 snapshot（这会保留正确性，但后台状态靠轮询）；
  3. 第二批的 4 个 UI 钩子里，`useApprovalMode` / `useCommandMenu` 目前没有单测，补测要搭 jsdom 夹具；模型选择器缓存失效时机要逐项核对（配置弹框关闭 / 增删模型 / 切供应商）。
- **用户输入草稿**之前已经按会话存了，这次不动它；本方案是把同样的原则推广到运行态与 UI 数据。

---

## 三、详细设计

### 3.1 四条不变量（无论怎么操作都必须成立）

- **I1 · 写入只认 owner（归属会话）**：任何异步操作（hydrate、loadOlder、刷新尾页、读数、命令、run 帧、模型 / 审批 / 指令快照、轨迹）在发起时就绑定 `sessionId`；结果回来**只写这个 sessionId 的桶 / 缓存**，不读“当前是谁”来决定写哪儿、也不因“现在没在看它”就丢弃该写给自己会话的状态。只有“会话已删除”可以让结果作废。
- **I2 · 切换不拆状态**：改 `currentId` 只改“界面读哪份桶”，不清空、不 abort、不淘汰任何会话的 live 状态。
- **I3 · 只淘汰空闲**：内存回收只能拿“完全空闲、且不是当前”的会话开刀；有在途请求、有活跃 run、有待回答的审批 / 提问、有本轮草稿的会话永不淘汰；当前会话永不淘汰。允许“活跃会话超上限”，这是有意的。
- **I4 · 用户意图归导航层**：新建 vs 切换 vs 删除的“谁后发生谁生效”由 `useSessions` 的导航保护（`currentIdRef` / `creatingRef` 等）处理；数据层不再为这个再发明第二套判断。

### 3.2 会话桶是唯一状态，LRU 只负责“淘汰哪只空闲桶”

**桶里有什么**（`RunState`，字段不变）：历史页、本轮草稿、loading / 错误、挂起审批 / 提问、工具输出、统计 / 读数占位、重连状态、命令反馈……

**规则**：

1. 切换、打开、hydrate、run 帧都只改自己这个 sessionId 的桶；**桶不在 `detach` 时清空**。
2. **历史页不再有第二份**：删掉 `historyCache` 里的 messages 副本与 `syncHistoryCache`。桶的 `historyMessages` 就是缓存；`hydrateIfMissing` 仍按“有没有桶”决定是否拉历史。
3. **淘汰对象 = 整只空闲桶**：
   - **不可淘汰（任一成立）**：是当前会话（`viewingSessionId`）、`loading`、`historyLoading`、`commandRunning`、`pendingApproval`、`pendingAsk`、`messages.length > 0`（本轮草稿还在）、`reconnectAttempt > 0`、`disconnected`。
   - 其余为“空闲”。空闲桶被淘汰 = 删除整只桶（连同里面的历史页 / 统计）。下次打开它没有桶 → 走现有 `hydrateIfMissing` 重新拉尾页。**不新增 RunState 字段、不改 hydrate 的入口判断**。
   - 上限沿用 N8：**最多 4 个会话桶（含当前）/ 历史页合计 8MB**（`HISTORY_CACHE_DEFAULTS` 的数值；字节按桶内 `historyMessages` 的 JSON 大小估）。超限时按“最久没看的空闲桶”先淘汰；若当前 / 在用桶自己就超，保留它们（与原“当前永不淘汰”一致）。
4. **最近访问顺序**：模块级 `Map<sessionId, tick>`；`noteViewingSession`（切到 / 选中）、`hydrate`、`attach` 时 touch。淘汰只读它，不读 React 状态。
5. **当前 / 保护 id 的来源**：`viewingSessionId` 由 `useSessions.showCurrent` **同步**调用 `noteViewingSession` 写（用户一点、状态更新前就写），不再在 `attachLiveStream` 写、不再在 `detach` 清。这样即使旧会话的历史同步（`refreshAfterDone` 等）晚到，它也只可能多留一个会话，不会删到手正看的桶。
6. **淘汰入口**：原先调用 `syncHistoryCache(sessionId)` 的地方（hydrate 完成、loadOlder 完成、refreshAfterDone 完成、runCommand 完成）改成调用 `trimIdleBuckets()`；纯函数选受害桶 → `setState` 删桶。触发时只删**选出来的空闲桶**。

伪代码（实现时落成纯函数 + 单测）：

```ts
// 纯函数：只读桶摘要，不碰 store / DOM
function pickEvictableBucketIds(input: {
  buckets: { id: string; bytes: number; idle: boolean }[];
  lastUsed: Map<string, number>;
  viewingId: string;
  maxSessions: number;
  maxBytes: number;
}): string[] {
  // 1) 从候选里去掉 viewingId 与 !idle 的
  // 2) 按 lastUsed 从旧到新排序
  // 3) 在总数超 maxSessions 或总字节超 maxBytes 时，从最旧的开始删；
  //    始终不删最后剩下的那个（避免空 store 时连当前都没有）
}
```

> `viewingSessionId` 仍然只服务淘汰策略：它错了顶多“该留的没留、下次重拉一次”，**不会写错数据**——这是和现在最本质的区别。

### 3.3 流与在途请求的生命周期

- **切换（select / create / popstate / 删除后自动选）**：不再调用 `detachRunStream`；`useAgentRun` 的 cleanup 只摘 `visibilitychange` / `online` 监听。`attachRunStream(B)` 照旧做：abort **B 自己**旧 controller（若有）→ 开新 controller。A 的 controller 不动。
- **同会话只留一条流**：`startRun` 在登记自己的 controller 前，先 abort 该 session 现有的 controller（比如 attach 开的那条）；`attachLiveStream` 本来就会 abort 同会话旧 controller。这样不会出现同一会话两条流各写各的。
- **后台继续收帧**：A 还在跑时切到 B，A 的 `readStream` 循环继续把帧 fold 进 A 的桶（代码本来就是 `runs[sessionId]`）；`done` 后 A 的 `refreshAfterDone` 只改 A；A 的 finally 记录结局 / reading（侧栏未读点）。B 的桶和界面不受影响。
- **读数的迟到响应**：`historySeq` / `readoutSeq` 保留（同一会话内仍可能“刷新 vs 翻页”竞争，需要最新一发赢）；但不再因为“用户切走了”而丢弃——它写回自己会话的桶即可。`deletedSessions` 保留（会话删了不能复活桶）。
- **`hydrateIfMissing`**：不变（有桶就跳过；切回一个有桶的会话不重拉历史）。桶被 LRU 淘汰（只可能发生在空闲时）→ 没桶 → 重拉，符合预期。
- **`useAgentRun` 的 projection**：仍只读 `runs[currentId] ?? EMPTY_RUN`；变的只是桶里现在留着别的会话的数据，互不影响。
- **审批 / 提问**：挂起项留在各自桶里；页面只读当前会话的。切走时审批卡自然消失（读的是 B 的桶），A 的挂起不动；切回 A 卡还在。侧栏“等你确认”继续靠 `/api/chat/running`。

### 3.4 页面选中 / 新建（保留今天的意图保护）

- `useSessions.showCurrent(id)`（内部用）仍是所有切换的唯一出口：写 `currentIdRef`、`setCurrentId`，并新增 `useRunStore.getState().noteViewingSession(id)`。初始选中、点会话、popstate、`create` 成功后、`remove` 删当前后的自动选，全部走它。
- **不动**今天加的保护：
  - `create()` 在 `await refresh()` 之后才切（列表先有它再切，避免工作空间名落空造成高度跳）；
  - `creatingRef`：创建途中再次「+」直接忽略（不发第二次 POST）；
  - 创建途中用户切走（`currentIdRef` 变了）⇒ 不拉回、`discardEmpty(新 id)` 删掉刚建的空会话；
  - 页面 `onCreateSession` 先 `setTab("chat")`、同组空会话再点「+」直接 return、`discardUntouched()` 延迟到新会话切过去之后；三处“离开空会话”入口（`onCreateSession` / 新建工作空间 / `useNewSkillSession`）都保留延迟删除。
- **规则复核**：「新增的会话没发送消息，切换其他会话要把它在左侧移除」仍然由 `useSessions` 的 `onSelect` → `discardUntouched()` 实现（`app/page.tsx:279`），这一步与甲方案无关，不在本项改动范围内，验收里要专门回归它。

### 3.5 第 2 批：按会话的 UI 数据（细节）

1. **ModelPicker**（`app/components/model-picker/index.tsx` + `page.tsx:439-440`）
   - 去掉 `key={currentId}`（否则本地 state 每次清零）；组件内用 `Record<sessionId, {data, loading, error}>` 存；`load(sessionId)` 只在没有缓存 / 收到 refreshToken 时发。
   - 切会话只切显示哪一份；`openPanel`、`panelError`、`reasonError` 这些临时 UI 状态在 sessionId 变化时清掉（不与缓存混）。
   - 选择模型 / 思考档位成功后只更新该会话那一份，并 `onCurrentChange` 回填给页面（页面 `currentModel` 已有按 `sessionId` 匹配的守卫）。
   - 配置弹框关闭（`refreshToken` 递增）⇒ 清空全部缓存（默认模型 / 模型清单可能变了）。
   - 预期收益：切回已看过的会话时模型名 / 思考胶囊立即在，不再闪「加载模型…」；少发 `/api/models`。
2. **useApprovalMode**（`app/lib/use-approval-mode.ts`）
   - `snapshots` 本来就按 sessionId；把 `revision` 从“全局一个数”改成 `Record<sessionId, number>`，迟到响应只和**自己会话**的最新 revision 比。
   - effect：仅当该 sessionId 没有 snapshot 时 `getApprovalMode`；切换 / 撤销 / 本会话允许后仍按原逻辑刷新该会话的 snapshot。返回形状不变。
3. **useCommandMenu**（`app/lib/use-command-menu.ts`）
   - `commands` / `loadedSessionId` 改成 `Record<sessionId, CommandDescriptor[]>` + 每个会话的 epoch；`commandsLoaded` 看当前会话有没有有效缓存。
   - 拉取只写自己 sessionId 的那一份；慢响应回来时如果该会话的 epoch 变了才丢。
   - 配置弹框关闭 / `/reload` 成功：全局 epoch +1，所有会话缓存一起失效（下次用到再拉）；不再只刷当前会话。
4. **useTraces**（`app/lib/use-traces.ts`）
   - state 里带 `sessionId`（或 `{forId, runs, fold, loading, error}`）；对外返回时若 `forId !== currentId` 就返回 loading 的空结果，绝不把 A 的轨迹当 B 的展示。
   - 不做跨会话缓存（轨迹可能很大）；切回重拉即可。

### 3.6 实施顺序（每一步都能单独跑通）

1. **纯 LRU 选择器 + 单测**：桶摘要（id / bytes / idle）→ 该淘汰的 id 列表；覆盖当前 / 在用 / 字节上限 / 全受保护。
2. **run-store 核心**：去掉 `detach` 清空与 `syncHistoryCache`；退休 `history-cache`；换成 trimIdleBuckets；加 `noteViewingSession`；`use-sessions.showCurrent` 接上。扩 `use-sessions` / `run-store` 测试；`tsc` 绿。
3. **流生命周期**：删 `detachRunStream` 与 `useAgentRun` 的清理调用；`startRun` 先 abort 同会话旧流。加“切走后台跑完 / 切回不重拉 / 只写自己桶”的测试。
4. **第 2 批 UI 数据**：ModelPicker → useApprovalMode → useCommandMenu → useTraces，各自测试 / 探针。
5. **收尾**：`doc/plan/c27-run-reconnect.md` 追加「N5 / N8 修订」补记（原决策保留在案）；W53 过程日志；全量闸门 + 浏览器探针；展示 diff 等确认提交。

---

## 四、验收

### 4.1 自动测试（单测 / 集成）

**纯 LRU（node）**

- 当前会话永不被选；`loading` / `historyLoading` / `pendingApproval` / `pendingAsk` / 有 `messages` 草稿 / 重连中的桶永不被选；
- 超过 4 个或超过 8MB 时，只从“最久没看的空闲非当前桶”里选；全受保护时返回空（不硬删）；
- 淘汰顺序只由最近访问 tick 决定（心跳更新有效）。

**run-store（`app/lib/run-store/index.test.ts`，沿用现有 fetch / SSE 假流夹具）**

- 现有 2 条（晚到的历史不删 B 的桶；桶被误删时 `startRun` 也能自建）继续绿；
- A 的 hydrate 在途时 `noteViewingSession("B")` / 切到 B：A 的响应回自己的桶，A 完成后数据在 A，B 桶不被改写；再切回 A 不再请求 `/api/chat/messages`（fetch 计数）；
- 切走时 A 的 `messages` 草稿 / `loading` / `pendingApproval` **原样保留**；B 新建桶为空；
- A 起 run、`noteViewingSession("B")` 后 A 继续收帧到 `done`：A 最终有回答、`loading=false`、reading 记了结局；B 的桶与界面数据不变；切回 A 不再重拉历史 / 重开流时直接看到结果；
- 同一会话 `startRun` 会 abort 它之前由 attach 开的 controller（只有一条活跃流）；
- `deleteRun` 后 A 的迟到帧 / 历史响应不复活桶（`deletedSessions` 仍生效）；
- LRU 删除一只空闲桶后，再 `hydrateIfMissing(它)` 会重新 `fetchHistoryPage`（并恢复显示）；
- 同一会话内 `historySeq` / `readoutSeq` 的“最新一发赢”不退化（刷新 vs 翻页）；跨会话不再用它们丢弃。

**use-sessions（`app/lib/use-sessions/index.test.tsx`，现有 3 条）**

- 3 条继续绿（先有列表再切；创建途中切走不拉回且删新空会话；创建在途再调只发一次 POST）；
- 新增：`showCurrent`（select / create 成功后 / popstate）都调用 `noteViewingSession(id)`（mock 或直接读 store）。

**第 2 批（已补 jsdom 测试；实现按 AGENTS 6.5 迁成目录）**

- `useApprovalMode`：A 的慢响应在 B 下回来后仍写进 A 的 snapshot，B 的值不变；切回 A 不重发 GET；
- `useCommandMenu`：切到 B 用 B 的 commands；A 的迟到响应只写 A；`refreshToken` / epoch 后所有会话失效；
- `ModelPicker`：切回已取过的会话不触发 `/api/models`，模型 / 思考档位立即显示；refreshToken 后重新取；
- `useTraces`：A 的结果不会在 B 的 `currentId` 下被返回。

### 4.2 浏览器探针（无头 Chrome · CDP，沿用今天定位抖动的那套）

用现有 dev server（或按 c27 的验收环境：临时 `STATVE_HOME` + `MOCK_MODE` + 构建后的 `next start`，见 `c27-run-reconnect.md` 第 702 行附近）跑：

1. **A 加载中切 B**：A 的 `/api/chat/messages` 挂起时点 B；B 首屏正确；放行 A；B 不被改；切回 A 不再发 `/api/chat/messages`、直接看到历史。
2. **A 跑着切 B、B 里切来切去**：A 的流请求不断（`/api/chat/run/stream` 不因切换新增一次瞬时 abort）；A 跑完时在 B，A 有未读点、B 数据不受影响；切回 A 看到完整回答、无重复。
3. **切走时 A 的审批 / 提问挂起**：切到 B 卡不显示；切回 A 卡仍在；A 侧栏状态轮询仍显示“等你确认”。
4. **切回不重取**：已看过的会话切回，网络面板里没有 `/api/models?sessionId=`、`/api/chat/commands`、`/api/chat/approval-mode`、`/api/chat/messages` 的重复请求（第 2 批完成后）。
5. **回归今天的规则**：新建空会话不发送消息、切走 → 左栏移除；同组新会话再点「+」不发请求；快速连点只建一条；立刻切走不残留；工作空间标签 / 底栏不跳（输入卡 rect 恒定）。
6. **内存**：连续打开 8+ 个会话后，`runs` 桶数 ≤ 4 + 在用桶数；空闲桶被淘汰后切回会重拉（允许）。

### 4.3 闸门

- `tsc --noEmit` 0；全量 `eslint` 0；改动文件 Prettier `--check` 0；
- 全量 vitest 全绿（实施前基线 154 files / 153 passed / 1 skipped，2114 passed / 2 skipped；本次最终 158 files / 157 passed / 1 skipped，2143 passed / 2 skipped）；
- `check-plan` / `check-icons` / `check-motion` 通过；
- `git diff --name-only` 不出现 `lib/agent/index.ts`；
- 所有“未做”的项在详案末尾写明（没有就写“无”）。
- 资源观测（非硬门槛）：多 run 并发时后台收帧的 CPU / 内存实测——**本轮未做**（见第七节）。

### 4.4 用户可见的验收判据

- 切走再切回：**草稿还在、还在跑的会继续长、已加载过的历史立刻可见**（除非那只桶是空闲且被 LRU 淘汰了，会重新拉一次尾页）；
- A 的任何响应 / 帧 / 历史不会出现在 B 的界面；B 的当前选中不会被 A 的迟到响应改回去；
- 既有规则全部照旧：新建空会话没发消息、切走就移除；同组空会话再点「+」无事发生；输入卡片不再上下跳。

---

## 五、默认口径与待拍板

**建议默认（无异议就按此实现）**：

1. **在跑会话切走后继续收帧**（后台流的生命周期随该会话的 run）；空闲会话不留流。若实测 CPU 明显，再退成“切走退订但桶保留”。
2. **LRU 沿用 4 个会话 / 8MB**；淘汰单位改成“整只空闲桶 + 非当前”；当前 / 在用的桶可超上限（与 N8 原口径一致）。
3. **不新增 `RunState` 字段**；`HistoryCache` 退休，第二份历史副本不要了。
4. **第 2 批（模型选择器 / 审批模式 / 命令快照 / 轨迹）同批做**；可先后提交，但不留半截。
5. **保留今天的导航保护**（`currentIdRef` / `creatingRef` / 延迟 `discardUntouched` / 同组新会话 no-op）。

**Owner 已拍板（2026-12-31）**：说「开始实施吧」，按默认口径 ① 执行——**在跑的会话切走后继续收帧**。没有加一条硬性 CPU 阈值；多 run 并发时的资源实测列为未做项（见第七节）。

---

## 六、开工状态（2026-12-31 更新）

- 2026-12-30 那几轮修复（顶部模型名移除、输入卡片高度稳定、同组新会话再点不发请求、创建 / 切换 / 连点竞态保护）已提交为 `f610b5f` / `79227a0`，并经 `--no-ff` 合并回 `main`（`32e4d04`）、随 `main` 一起 push。
- C165 的实现全程在 `feat/c165-session-state-per-id` 分支；实现完成后的代码与测试**待 Owner 确认提交**（本文件所在工作区），`PLAN.md` 已搬到「已交付」。

---

## 七、实施记录（2026-12-31）

### 7.1 落地

| 文件 | 做了什么 |
|---|---|
| **新** `app/lib/run-bucket-lru/index.ts` + `index.test.ts` | 纯函数淘汰选择器：只读 `{id, bytes, idle}` 摘要 + 最近访问顺序，返回该淘汰的 id；当前 / 非空闲 / 最后一个桶都不删。`isBucketIdle` 判据：`loading` / `historyLoading` / `commandRunning` / `pendingApproval` / `pendingAsk` / `messages.length > 0` / `reconnectAttempt > 0` / `disconnected` 任一成立即「在用」。上限沿用 4 会话 / 8MB。**`app/lib/history-cache/` 已删除**（不再存第二份历史，不再删桶）。 |
| `app/lib/run-store/index.ts` | 删 `detachLiveStream` / `detachRunStream` 与 `syncHistoryCache`；新增 `noteViewingSession`（只写 viewing + touch）；`hydrate` / `attachLiveStream` touch；`trimIdleBuckets` 在 hydrate / loadOlder / refreshAfterDone / runCommand 完成后调用；`startRun` 用 `claimActiveController` 先 abort 同会话旧流；`deleteRun` 只清本会话运行时标记；`resolveIdleAttach` **不再**在收到 idle 时无条件 `refreshAfterDone` / `refreshReadouts`（否则切回必然重拉历史，违反验收 4.2 ④）；新增 `resetRunStoreRuntimeForTests`（模块级状态的测试重置，沿用 `lib/extensions/runtime` 先例）。`RunState` 字段未加。 |
| `app/lib/use-agent-run.ts` | 切会话 cleanup 只摘 `visibilitychange` / `online` 监听；不再调用 detach。 |
| `app/lib/use-sessions/index.ts` + 测试 | `showCurrent` 写 `currentIdRef` + `noteViewingSession(id)` + `setCurrentId`；既有 `creatingRef`、创建完成时切走弃建、延迟 `discardUntouched`、同组空会话 no-op 全部保留。测试 +1（初始 / select / popstate 都通知 store）。 |
| **新** `app/lib/use-model-picker-cache.ts` + `app/components/model-picker/index.tsx` | 模型清单按 `sessionId` 缓存，`token = refreshToken`；切回不重取、先显示缓存；`refreshToken` 变化让所有旧 token 失效；慢响应只在 token 未变时落盘；页面 `ModelPicker` 去掉 `key={currentId}`，弹层 / 进行中 / 错误等瞬态单独 by-session 并在切换时清。 |
| `app/lib/use-approval-mode/index.ts`（原根文件按 AGENTS 6.5 迁目录） | 每会话 `revision`（最新一发赢，跨会话互不影响）；快照按会话缓存（`snapshotsRef` 判已有）；切回不发 GET；在途旧响应仍写回它自己的会话。 |
| `app/lib/use-command-menu/index.ts`（迁目录） | 命令快照按会话缓存 `{epoch, commands}` + 全局 `commandEpoch`；`/reload` 成功 / 配置弹框关闭让所有缓存一起失效；慢响应只写自己且 epoch 未变时落盘；无缓存时命令前端校验跳过（交后端判）。 |
| `app/lib/use-traces/index.ts`（迁目录） | 结果带 `forId`，对外只返回属于当前 `sessionId` 的那份；切走 / 慢响应不会把 A 的轨迹挂在 B 下；不做跨会话缓存，切回重拉。 |

**没碰**：`lib/agent/index.ts`（红线）、任何服务端 API / RunHub / 会话文件格式、`useRunStore` 的 `reading` / `runStarted` 语义、输入框草稿（本就按会话）、`RunState` 字段。视觉无变化。

### 7.2 验收结果

- **自动测试**：7 个相关测试文件共 **40 条**全绿 —— `run-bucket-lru` 17、`run-store` 8、`use-sessions` 4、`use-approval-mode` 4、`use-command-menu` 2、`use-traces` 2、`model-picker` 3。覆盖：纯 LRU 选择 / 空闲判据 / 字节与会话上限；切走不丢草稿与挂起项、后台继续收帧到 done、同会话只留一条流、A 的慢历史只写 A、切回不重拉；showCurrent 通知 store；审批 / 命令 / 模型 / 轨迹的按会话缓存、跨会话慢响应隔离、配置刷新号全局失效。AGENTS 6.5：`use-approval-mode` / `use-command-menu` / `use-traces` 实现随之迁成目录 + `index.test.tsx`。
- **闸门（最终）**：`tsc --noEmit` exit 0；全量 ESLint exit 0；本项改动文件 Prettier `--check` exit 0；全量 vitest **158 files（157 passed / 1 skipped）、2143 条（2143 passed / 2 skipped）**；`check-plan` / `check-icons` / `check-motion` 通过；`git diff --name-only` 不含 `lib/agent/index.ts`。`page.tsx` 仍 500 行、`model-picker/index.tsx` 抽缓存 hook 后 483 行。
  - 附注：全仓库 `prettier --check .` 会被未忽略的 `.alma-snapshots/` 快照目录（约 997 个非本项文件）挡住，与本次改动无关；本项所有改动文件逐个通过。
- **浏览器探针（无头 Chrome · CDP，沿用 2026-12-30 的脚本方式；不截图）**：打开会话 A（`当前项目介绍`）→ 切到 B（`项目简介`）→ 切回 A：
  - A 首次加载：`/api/models`、`/api/chat/commands`、`/api/chat/approval-mode`、`/api/chat/messages`、`/api/chat/run/stream` 各 1 次；
  - 切到 B：上列按会话的 5 类请求各 1 次（B 首次取数）；
  - 切回 A：**models / commands / approval-mode / messages 四类重复请求均为 0**；`run/stream` +1（重连一次，重新收到 idle，符合设计）；模型按钮文字切回前后都是 `DeepSeek V4.1 Flash`（未闪「加载模型…」）。
  - 探针只读取现有会话、不改数据；临时浏览器配置和临时脚本已清理。
- **验收方案 4.1–4.4 对应的证据**：
  - 4.1 自动测试：上列 40 条；其中浏览器探针额外验证了「切回不重取」实际网络行为。
  - 4.2 浏览器探针：第 ④ 条实测通过（上）；第 ① / ② / ③ / ⑥ 条由 `run-store` 的可控 SSE 假流集成测试覆盖（A 的晚到历史、后台跑完后切回不重拉、挂起审批保留、LRU 淘汰与重拉）；第 ⑤ 条是 2026-12-30 已实测通过的规则（空会话切走移除 / 同组 + no-op / 快速连点 / 卡片 rect 恒定），本轮这些路径未改。
  - 4.3 闸门：通过（见上）。**未做：多 run 并发时后台收帧的 CPU / 内存实测**（默认保留后台流，无硬阈值）。
  - 4.4 用户可见判据：草稿 / 审批卡留在各自桶、A 的晚到响应不进 B、切回有缓存立刻可见、既有空会话 / 布局规则保留——均由上列单测与浏览器探针覆盖。
- **未做 / 已知边界**：
  - 真实模型会话里的完整多会话并行手验（后台收帧的体感 / 资源）未做，交给 Owner 真机；自动测试用可控 SSE 覆盖行为正确性。
  - 后台收帧的 CPU / 内存未量化（见上）。
  - 本轮没有新增 UI 形态；`ModelPicker` 只是去掉重挂 + 加缓存，外观不变。

### 7.3 终态

C165 的「影响分析 + 详细设计」与实施完成；默认口径按 Owner 2026-12-31「开始实施吧」执行（在跑会话切走后继续收帧）。唯一明确不做的是**多 run 并发 CPU 硬阈值 / 实测**，其余验收项均有上述证据。后续真机若感到后台收帧开销明显，可按原备选改为「切走只退订、桶保留」，不改变本项的数据归属与正确性。
