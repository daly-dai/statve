# C27 · 刷新后重连正在跑的 run

> **第二版（与 C115 合并）：当前有效的是文末「五、2026-12-18 第二版：与 C115 合并」；前四节是第一版原文，保留作时间线。被推翻的地方见 5.1。**
>
> **2026-12-18 第一版：预研 + 设计（当时已定案；后因性能问题被第二版取代，原文保留）。**
>
> 读前约定（术语）：**run** = 一次运行（从用户发出一条消息，到这一轮模型 / 工具循环结束）；**SSE** = Server-Sent Events（服务器通过一条 HTTP 长连接、单向持续往前端推消息的流）；**快照** = snapshot（某一刻整份当前状态的拷贝）；**订阅者** = 正在收某条 run 事件流的连接；**hub** = 进程里的一张登记处（存"哪个会话正在跑、当前状态和订阅者名单"）。

## 一、需求（池子行原文）

**刷新后重连正在跑的 run**（2026-09-14 从「条件触发」**升为排期项**）：刷新页面后**接上仍在跑的 run 的实时流**。现状：runStore 是内存态，刷新即丢（服务端 run 会跑完落盘，但过程中看不到实时）—— **在作品里是明显短板**

## 二、依据（跟谁学 / 触发条件）

opencode `Session Runtime` 形态（run 与 POST 连接**解耦** + 可重连订阅）；对照我们的 `app/lib/run-store.ts`（内存态 zustand）

## 三、预研（2026-12-18）

### 3.1 今天刷新时具体会发生什么

例子：你在会话 A 里发了一句「帮我把这个项目跑一遍测试」。现在浏览器发 `POST /api/chat`，服务端在**这条请求的 SSE 流里**直接跑完整轮（`app/api/chat/route.ts:129-211`）：模型每吐一个字，`send()` 就 `controller.enqueue()` 进这条流（`route.ts:132-137`）。前端 `run-store` 收到的每个帧都折叠进内存里的桶（`app/lib/run-store.ts:158-182`、`app/lib/run-fold/index.ts:181-258`）。

你按下刷新后：

1. 原来的 SSE 连接断了。前端内存里的桶没了；新页面只有 `GET /api/chat` 的**历史消息**——但本轮 assistant 消息要等整轮结束才一次性落盘（`app/api/chat/_pipeline/index.ts:196-198`），所以刷新后看得到用户那句话，看不到已经流出来的半截回答。
2. 代码里**没有**「服务端还活着的那条 run」可查：`runControllers`（`lib/runControl.ts`）只在 `stop` 路由和路由收尾时用，没有任何按 `sessionId` 的活跃表或当前状态。
3. 更根本的是，现在的执行还没有真正和请求断开：`req.signal` 一 abort，就调用 `finalizeRun → clearRun(recorder.runId)`（`route.ts:139-150`），把挂起的 `ask_user_question` 直接 resolve 成空答案（`lib/userAnswers.ts:33-40`）——用户只是刷新，模型的问题就被当成「跳过」。审批的挂起项在另一张表（`lib/toolApproval.ts`）里，不走 `clearRun`，但它同样只在原连接上的帧里出现过。
4. 浏览器断开后，原来的 `send()` 仍往一条可能已经被取消的流 `enqueue`。`lib/agent/index.ts:118-121` 的 `emit` 直接调用 `onEvent`、不捕获异常；一旦这里抛错，错误会穿进 agent loop，**run 可能不是"继续跑完"，而是被打断**。这一点要实测确认；但无论它今天是否抛，把执行挂在请求生命周期上都是 C27 必须拆掉的东西。

所以需求不能表述成「服务端反正会跑完，前端接回去就行」。实际要做的是：**让 run 的生命周期归服务端持有，页面连接只是可以随时来去的观察者；断线/刷新只摘掉观察者，不影响 run，也不动挂起的提问/审批。**

### 3.2 本地参考项目怎么做（一手）

#### opencode（Session Runtime / run-coordinator）

- 执行按会话串行、与订阅无关：`packages/core/src/session/run-coordinator.ts:6-25` 的协调器按 key 串行，一个 key 同时只有一个执行；`run` 碰到在跑的就"加入并等同一个结局"，`wake` 只是按门铃让忙碌周期继续，`interrupt` 单独停。`execution.ts:73-80` 把"运行中"写成数据库里的先写 claim（先记账、再执行；进程崩溃后靠数据库里的 claim 恢复）。
- 实时事件流是尽力而为的，**断了就丢这个订阅者，不拖累 run**：`packages/server/src/event-feed.ts:8, 53-68` 每个订阅者固定 4096 容量，满了就把它从表里删掉并失败这条流；没有 `Last-Event-ID` 回放。
- 客户端连上后先拿**当前快照**再跟增量：`packages/client/src/solid/data.ts:706-731` 收到 `server.connected` 时拉 `session.active()`，并把运行中的会话补齐；`:1821-1856` 用 `message.list` 拿当前消息列表作为基线，后续事件再改状态；连接断开时 `:2150-2153` 直接让同步失效，重连后重新取。
- **启发**：① 运行的所有权不能挂在连接上；② 重连要做的是「重新取当前状态 + 重新订阅」，不是重放整段历史增量。

#### pi-web（页面刷新后重新接上 SSE，最贴近我们）

- `docs/agents/sessions.md:87-95` 专门写了 "SSE reconnect on page refresh mid-stream"：页面挂载先读历史与 `/api/sessions/[id]/state`（`isStreaming` / `isPromptRunning`），会话的事件流在不在跑都保持打开，`connected` 事件带 `isStreaming`。
- 订阅断开只清连接：`lib/agent-event-stream.ts:372-377` 的 `req.signal` abort 只调用 `cleanup`；`:213-220` 的 cleanup 取消订阅、清定时器，**不调任何停止 run 的东西**。
- 新订阅者先收「快照」再收增量：`:294-357` 先挂上 `session.onEvent`，把快照发布前来的事件缓冲起来；发 `connected`（带 `isStreaming`、挂起的交互 id）→ 重放缓冲事件 → 把服务端此刻的 `streamingMessage` 作为 `message_start` 发出去 → 之后才是实时事件。刷新后还重放仍在运行的工具调用（`sessions.md:92`），客户端重连后还会重新读历史/状态（`sessions.md:94`）。
- 慢客户端有背压策略：`lib/agent-event-stream.ts:44-73, 237-263`——可被后续事件修复的 delta 丢掉；积压超过上限（默认 16 MiB）直接关掉这条流，让客户端重连后重新拿快照（日志原话 "it reconnects and re-snapshots"）。还有 30 秒心跳（`:379`）用于识别半开连接（连接看着还在、其实早已收不到数据）。
- **启发**：刷新 / 网络断流要重新拿状态快照；旧连接上只发了一半的增量不能当权威；订阅者异常/太慢要能被摘掉。

#### DSH（deepseek-harness）

- 持久化会话日志是权威，实时块只在当时有效：`docs/agent-lifecycle.md:6, 90` 明确区分 `session/event`（可回放）与 `agent/*`（实时协调 / 状态）；`docs/subsystems/web-client.md:50` 每个 `follow()` 流的第一帧包含 header、尾页、cursor 和完整投影基线（baseline，基线快照）；每个连接代次都用这份基线**原子替换**保留的窗口，之后才按序号追加。
- 重连语义按数据区分：`web-client.md:79-89`——持久的 Session 日志用序号校验并从新基线替换，`page()` 补更早历史；控制流/工作区保留上一值，重连时用新基线替换；普通通知不重放。
- 挂起的交互要在重连后重放：`packages/client/ui-session/README.md:48` 写明 pending interaction 是进程本地的投影，浏览器重连后所属链路必须重放仍未完成的请求；DSH 的协议里每个流代次都先发完整 baseline 再发增量。
- **启发**：① 「快照/基线 + 增量」是成熟做法；② `loading`、挂起交互这些状态要有权威来源；③ 但 DSH / opencode 都把「跨进程恢复」做成了持久化日志/claim，这是另一个大工程，我们的 C27 第一版不必跟。

### 3.3 本期要什么、不要什么

**要（验收的一部分）：**

- 在**同一个服务端进程**里，刷新（或重新打开同一会话）后能接上仍在跑的 run，继续看到实时内容：
  - 模型正在流式输出；
  - 工具正在执行（含 bash 流式输出）；
  - 正在等用户审批；
  - 正在等 `ask_user_question` 的答案；
  - 正在压缩上下文。
- 刷新后仍能：看实时进度、点停止、做审批 / 回答问题；最终答案只出现一次；跑完后回到正常历史。
- 浏览器断线不会让 run 挂掉，也不会把挂起的提问「顺手跳过」。
- 同一会话同时只允许一条 run（否则刷新后的页面不知道跟哪条，也防两个标签页互相覆盖）。**这正好覆盖池子里的 B11（会话级运行锁）**——建议并入本项。

**本期不做（明确说清，避免验收扯皮）：**

- **服务端进程重启 / 崩溃后的恢复**：opencode 的数据库 claim、DSH 的持久会话日志才做这个；那要改会话落盘策略、run 恢复等，是另一档工程。本期只做「同一进程还在跑」；进程没了 = run 没了，刷新后按现有历史处理。
- **多进程 / 多机共享**：现在 `runControllers` / `toolApprovals` / `userAnswers` 全是 `globalThis`（`lib/runControl.ts:7-14`、`lib/toolApproval.ts:12-16`、`lib/userAnswers.ts:10-14`）——单 Node 进程可见，多 worker 不共享。C27 的 hub 跟它们同一档；不要承诺多进程。
- 刷新后恢复**其他会话**的「运行中」状态点 / 计时器（侧栏那些）；也不恢复 `reading`（未读红点等浏览器本地产品状态）。当前会话恢复即可。
- 多标签页同时操作同一 run 的完整一致性（两个弹框谁先点、另一个何时消失）：hub 天然允许多个订阅者，但下面会说明这和挂起交互的关系；**v1 验收只覆盖一个页面刷新**，多标签页一致性不算通过条件（若你要，可以追加）。
- DSH 级的全量历史投影 / 分页 / 序号修复；我们只需要「当前这一条 run 的当前状态」。

### 3.4 推荐设计：进程内 RunHub + 快照 + 重新订阅

一句话：**把「执行」从「POST 的响应流」里搬出来，放进进程里的 RunHub；HTTP 流（POST 的或新的订阅口）都只是 hub 的订阅者。**

```
POST /api/chat ──校验──> RunHub.start(sessionId, text)
                              │  同步占住「这个会话正在跑」；之后异步跑 runPipeline
                              ├── runPipeline 的 send(frame) ─> hub.publish(frame)
                              │         hub 用同一个 foldRunFrame 更新 RunSnapshot
                              │         └─ 广播给所有订阅者（某个订阅者坏了只摘它）
                              │
浏览器（POST 的响应流）── attach(sessionId) ──> 先 snapshot 帧，再实时帧
刷新后的浏览器 ── GET /api/chat/run?sessionId= ──> 拿当前 RunSnapshot（或 null）
                  GET /api/chat/run/stream?sessionId= ──> 先 snapshot，再实时帧
```

**（1）新模块：`app/api/chat/_lib/run-hub/`（实现与单测同目录，按 6.5）**

- 进程内登记处，挂在 `globalThis` 上（和现有三张表同一个原因：不同路由可能拿到不同模块实例，见 `lib/runControl.ts` 的注释；`app/api/chat` 的 POST、快照 GET、订阅 GET、stop、approve 等都要能看见同一份）。
- 每个会话至多一个活跃 `RunRecord`：
  - `runId`、`sessionId`、`model`、`startedAt`（墙钟毫秒，给计时器用）；
  - `AbortController`（**同步进现有 `runControllers` 表**：`lib/runControl.ts` 的 `runControllers` 仍是「runId → 取消句柄」的登记表，`/api/chat/stop` 与 `lib/reload`（`lib/reload/index.ts:98-108`）不用改）；
  - `state: RunState`（就是现在的 `app/lib/run-fold/index.ts:45-63` 类型，服务端拿**同一个纯函数 `foldRunFrame`** 折叠；不写第二套折叠）；
  - `subscribers: Set<sink>`、`finished` 标志 / 等待结束的 promise（供删会话时等收尾）。
- `start(sessionId, text)`：**先同步检查这个会话有没有活跃 run**——有就返回 busy（路由回 409，带当前 runId）；没有就立即登记占位（防止两个并发 POST 同时通过检查），随后异步做今天 `route.ts` 里的准备与 `runPipeline`。`runId` 由 `TraceRecorder` 创建（`app/api/chat/_pipeline/context/index.ts:116-121`）；准备阶段是 async（locate / recorder.init），占位要先于这些 await。
- `state` 的起点不是空：用会话历史 `applyHistory(freshRun(), { messages: store.buildContext(), stats, todos, contextPressure })` 作为底，再折叠本 run 的帧。这样刷新后拿到的快照里既有之前所有轮次，也有本轮正在流式的内容。
- `publish(frame)`：先用 `foldRunFrame(state, frame)` 更新 `state`（`at` 用服务端收到时刻）；把 `loading` 也纳入折叠语义——`done` / `error` 帧把 `loading` 置 false（现在这一步藏在客户端 `run-store` 的 `finally`，见 3.5）。然后对每个订阅者发送；**某个订阅者 `send` 抛错 / 流已取消：只从 subscribers 删除它，绝不把异常回抛给 runPipeline**。订阅者是旁路，不是执行的一部分。
- `attach(sessionId, sink)`：同步完成（中间不 await）——取当前 `snapshot`、把 sink 加入 subscribers、把 `snapshot` 帧发给它。JS 单线程下这中间不会插进别的帧，所以不会漏帧也不会重帧。之后实时帧按正常 `publish` 发。返回 unsubscribe（只删这个订阅者）。
- 快照里的挂起交互要**以真实挂着为准**：审批 / 提问的 payload 从快照的 `pendingApproval` / `pendingAsk` 来，但发快照前用 `toolApprovals.has(toolCallId)` / `userAnswers.has(key)` 过滤一下——因为这两个 map 才是现在「还挂着没有」的权威（`app/api/chat/_pipeline/approval/pending/index.ts:47-67`、`app/api/chat/_pipeline/ask-user.ts:29-34`）。`finish()` 已从 map 删除、但还没收到新帧时，快照不会把已经批准过的弹框再弹一次。
- run 收尾顺序：写会话消息 → `done` 帧（或异常时的 `error` 帧）→ `recorder.end()` → `clearRun(runId)` 清挂起提问 → 从活跃表移除（`finished` 置位，唤醒等待者）。这样「刷新刚好撞上结束」时：要么还能拿到带快照的活跃 run，要么已经拿不到、但历史里一定已有完整消息（因为 `pipeline/index.ts:196-198` 落盘在 `done` 之前）。
- **`req.signal` 不再碰 run**：`route.ts` 现在 `req.signal` abort → `clearRun`（`:139-150`）那一段拆掉；挂起提问只在 run 真正结束（正常 / stop / 出错）时由 hub 收尾清理。页面断了，提问继续等——刷新回来回答它；用户要放弃就点停止（或关掉整个服务）。

**（2）HTTP 接口与帧**

- **`POST /api/chat`** 仍按原路径返回 SSE（客户端发送流程不用大改）：路由做参数校验与 400/404/409；`RunHub.start` 后把返回的响应流 `attach` 成这条 run 的一个订阅者。响应流被 cancel / `req.signal` abort，只 unsubscribe。
  - 同步占用、异步执行：路由不能 `await runPipeline` 才返回 Response；它在 start 后马上返回 Response，run 在后台继续（Node 常驻进程，promise 会继续跑完）。
  - busy 用 **409**（`{ error, runId }`），和今天「缺 session / 缺 key」的 4xx 同一风格。
- **新增 `GET /api/chat/run?sessionId=`**（普通 JSON，只读）：返回 `{ run: RunSnapshot | null }`。`RunSnapshot = { runId, sessionId, model, startedAt, state }`，`state` 就是服务端折叠出来的 RunState（`loading` 为 true，messages 含本轮已产生的部分）。
- **新增 `GET /api/chat/run/stream?sessionId=`**（SSE）：`attach` 成功则第一帧是一个新帧 `{ type: "snapshot", snapshot }`，之后跟现有增量帧直到 run 结束（流由服务端在 done/error 后关闭）；没有活跃 run 就 204（或一行 `{type:"idle"}` 后关闭——实现选其一，客户端按"没有 run"处理）。这样即使拿到 JSON 快照后、开流之前 run 刚好结束，也能落到「再拉一次历史」的干净路径。
- **帧类型新增**：`app/api/chat/_pipeline/frames.ts` 与 `app/lib/sse.ts` 两边都加 `{ type:"snapshot"; snapshot: RunSnapshot }`（现在这两个地方各写了一份 `StreamFrame`，注释也互相点名；这次先照旧同步改两处，**别只改一边**；将来可收成共享类型，不在本期顺手做）。
- `RunState` 本身不变字段（见 `app/lib/run-fold/index.ts:45-63`）：`messages / observed / loading / error / runId / model / stats / pendingApproval / pendingAsk / toolOutputs / todos / compacting / contextPressure / commandFeedback / commandRunning / lastOutcome`。快照即整份替换，不做局部合并。
  - 快照额外带 `startedAt`：现在 `runStarted` 是浏览器 `startRun` 时自己 `Date.now()` 记的（`run-store.ts:139-144`），刷新后丢了，页面计时器（`app/page.tsx:214`）就没了。服务端持有 `startedAt` 后，刷新接回时一起塞回 `runStarted[sessionId]`。
  - `observed` 是 `TraceRail` / `formatElapsed` 读的时间线（当前页面主流程未直接用）；先保留进快照，保证状态完整；要省字节可后续再评估（见 3.6 内存）。

**（3）客户端怎么改（`app/lib/run-store.ts` 是重点）**

1. **挂载 / 切到冷会话**：`useAgentRun` 的 effect（`app/lib/use-agent-run.ts:69-71`）现在只调 `hydrateIfMissing` 拉历史。改成：
   - 桶已存在 → 不动（与现在一致）。
   - 先 `GET /api/chat/run?sessionId`。有 run → **直接用它整份快照建桶**（别先拉历史再被快照覆盖），塞 `runStarted`，然后后台开 `GET /api/chat/run/stream` 持续吃帧（不阻塞 hydrate 返回）。
   - 没有 run → 按现在的方式拉历史（`hydrate`）。
2. **`startRun`**：发起 POST 的流程基本保留（`run-store.ts:131-218`）；响应流首帧现在可能是 `snapshot`，按新帧处理。**关键改变：流读完不再在 `finally` 里把 `loading` 置 false**。`loading` 改为服务端帧/快照的权威：`done` / `error` 才把它置 false；`loading` 的写入移到 `foldRunFrame`（或 `applySnapshot`）里。否则网络一抖，前端就显示"跑完了"、状态点熄灭，而服务端其实还在跑。
3. **意外断流 / 网络断（非主动停止、非删除）**：若流在未见 `done` / `error` 前结束，不要清 loading、不要记"失败结局"；保持桶并**重新拿快照 + 重新订阅**（退避重试，例如 1s 起翻倍、回到前台/online 立即试——这是 pi-web 的同款思路）。重新拿到的快照整份替换桶，所以断线期间漏的事件一次补齐；如果重连时已无活跃 run → 拉一次历史并把 loading 清掉。**真机刷新**走的就是"第 1 步拿到活跃快照 → 持续收流"。
4. **`runStarted` 与 `reading`**：`runStarted` 改从快照 `startedAt` 恢复；`reading` 记得"这一轮结束"的时机从 `finally` 移到收到 `done` / `error` 帧时（每次 run 一次；重连拿快照不会重复记）。刷新后 `reading` 本身是浏览器状态，丢了就丢了（本期不恢复未读红点）。
5. **`deleteRun`**（`run-store.ts:259-277`）仍 abort 本地流、删桶；但"停服务端"不能再靠断流。服务端删除会话的接口会先停活跃 run（见 3.6）；本地删除只负责 UI 清理。
6. **`useAgentRun` 对外返回的字段/签名不变**，`page.tsx` 及各组件（转录、审批框、提问卡、composer、状态点）原则上不用改——它们只认 `RunState`。
7. **新增的客户端服务函数**放 `app/services/chat/`（`fetchRunSnapshot`、`attachRunStream`），与现有 `fetchHistory` / `sendMessage` 同层；`types.ts` 补 `RunSnapshot`。

**（4）挂起交互（刷新后还能继续做）**

- 刷新恰逢审批：新订阅者第一帧快照里 `pendingApproval`（toolCallId / toolName / args / danger）原样还在；弹框重新出现；点允许 → 照旧 `POST /api/chat/approve`（`app/api/chat/approve/route.ts` 只认 `toolApprovals` 表里的 id，不依赖原连接）→ 原 `askUserApproval` 的 Promise 被 resolve，run 继续。不需要为刷新做额外协议。
- 刷新恰逢 `ask_user_question`：快照 `pendingAsk` 的 `toolCallId` 就是 `userAnswers` 的 key（`ask:<runId>:…`）；答题走原 `/api/chat/ask-user`，同一条 run 继续。
- **但要取消一条旧行为**：断连不再 `clearRun`（3.1 第 3 点）。这带来一个明确代价：**用户关掉页面又永不回来时，等待提问的 run 会一直挂着**（批准等待本来 5 小时超时；ask-user 按原设计不设超时）。这是让"刷新后还能回答"必须付的代价；用户可以重新打开页面点停止，或关闭服务端进程。是否要给"无订阅者"加宽限 / 超时？本期建议不加（保持与原语义一致：问题不因用户离开而悄悄变成跳过，只是现在断线不再等于结束）。

### 3.5 与现有代码契约的变化（逐条）

| 现在 | 改后 | 为什么 |
|---|---|---|
| run 的寿命 = POST 响应流寿命；执行在 `ReadableStream.start` 里 await `runPipeline`（`route.ts:129-211`） | 执行在 `RunHub.start` 撑起的后台任务里；POST 响应流只是一个订阅者 | 订阅者（刷新、断网、多开）随时来去，run 不能跟着死 |
| `req.signal` abort → `clearRun` 清挂起提问（`route.ts:139-150`） | 只有 run 结束 / stop / 出错才 `clearRun`；`req.signal` 只退订 | 刷新不该被当作"跳过模型的问题" |
| 流读完在 `finally` 里置 `loading=false` 并记失败结局（`run-store.ts:198-216`） | `loading` / `lastOutcome` 由 `done` / `error` 帧的折叠决定；断流 → 重连拿快照，不改结局 | 网络断 ≠ run 结束 |
| `hydrateIfMissing` 只会拉历史（`run-store.ts:234-257`） | 先查活跃 run，有则快照建桶 + 订阅；无则拉历史 | 刷新后能看到当前 run，而不是只看已完成历史 |
| `runStarted` 只来自发起页的 `Date.now()`（`run-store.ts:142-144`） | 来自服务端 `startedAt`（刷新后也能恢复计时器） | 计时器在刷新后不消失 |
| 同一个会话可能并发两次 POST，仅靠前端 `loading` 挡（`run-store.ts:133-134`） | 服务端 hub 原子占位；第二个 POST 409（B11 的锁并入） | 刷新后前端 guard 丢了；两个标签页也防住 |
| `runControllers` 只在 route 收尾手写增删 | hub 启动/收尾同步维护（保留原表、原 stop 路由与 `/reload`） | 不碰 `lib/reload` 的既有契约，也不留第二张会漂的活跃表 |
| 没有任何服务端状态快照 | 活跃 run 的 `RunState` + `startedAt` 快照；首帧 `snapshot` 整份替换 | 这条刷新路径要重建的就是整份当前状态 |

### 3.6 影响面清单（全面版）

**A. 必须修改（否则功能不成立）**

| 位置 | 改动 | 说明 / 风险 |
|---|---|---|
| `app/api/chat/route.ts` | 把执行、`recorder.end`、runControllers 管理从响应流里搬出；POST 只 start + attach；去掉 `req.signal → clearRun`；busy → 409 | 文件头注释和"请求即 run"的模型要改；保留 400/404 校验与 SSE 响应头 |
| **新** `app/api/chat/_lib/run-hub/` | hub：占位/快照/订阅/广播/收尾/等待结束；测试同目录 `index.test.ts` | 必须挂 `globalThis`；订阅者发送失败必须隔离 |
| **新** `app/api/chat/run/route.ts`（JSON 快照） | `GET` 读 `{run}`；校验 sessionId | 只读，不启动任何 run |
| **新** `app/api/chat/run/stream/route.ts`（可重连 SSE） | `GET` attach；无 run → 204；有 run → `snapshot` 帧 + 增量；订阅者断开只退订 | 响应头与 POST 同样的 SSE 设置（`route.ts:214-223`） |
| `app/api/chat/_pipeline/frames.ts` + `app/lib/sse.ts` | 两边 `StreamFrame` 加 `snapshot`（必要时 `idle`） | 两份类型是重复的；漏改一边 TS 可能在别处才炸；按文件里的穷尽性检查处理 |
| `app/lib/run-fold/index.ts` | `applySnapshot`（或等价折叠分支）；`done` / `error` 置 `loading:false`；tests | 纯函数；单测覆盖「快照 + 后续帧 ≡ 从头折全量帧」 |
| `app/lib/run-store.ts` | 冷会话先查快照；有则建桶 + attach；`startRun` 改终态规则；断流重连；`runStarted` 从快照；`reading` 记结局时机 | 状态机最复杂的一处；`activeAborts` 变成"本地这条流的 controller"而非"服务端 run 的开关" |
| `app/lib/use-agent-run.ts` | effect 调新的 resume（名字可保留 `hydrateIfMissing` 以减小 diff） | 对外返回不变 |
| `app/services/chat/index.ts` + `types.ts` | 新 `fetchRunSnapshot` / `attachRunStream`；`RunSnapshot` 类型 | 前台接口清单与 `/api` 路由一一对应 |
| `app/api/chat/_pipeline/approval/pending/index.ts` 等 | 挂起表语义基本不变；确认 `finish` 及时从表删除（已有）；快照侧按表过滤 | `clearRun` 只在 hub 收尾调用；`ask-user` 的 Promise 不设超时保持不变 |
| `app/api/chat/stop/route.ts` | 可保持原样（`runControllers` 由 hub 同步维护）；快照带 runId 让刷新后能停 | 断流不再能代替 stop，所以"刷新后仍能停"必须验收 |
| `app/api/sessions/route.ts`（DELETE） | 删会话前 `stopAndWait` 该会话的活跃 run，再删目录 | **不做会出现：run 还在后台写已被删的目录 / 轨迹**；`ifEmpty=1` 时活跃 run 视为非空（`deleted:false`） |
| `app/api/chat/route.ts` DELETE（清空） | 有活跃 run 时 409（不先停再清，避免清完又被 run 写回） | UI 目前无清空入口，但接口是公开契约 |
| `app/api/chat/command/route.ts` | 有活跃 run 时拒绝修改会话的命令（或至少 `/clear` `/compact` 等）；与客户端 `runCommand` 的 loading 检查互补 | 至少不要让 `/clear` 在 run 中把会话清空；是否全命令拒绝可定 |
| 注释/文档 | `route.ts`、`_pipeline/index.ts`、`b22-multi-session-run.md` 里"请求即 run / 刷新丢实时"的旧描述加指向 C27 的更正；本文件、`PLAN.md`、过程日志 | 文档别留反话 |

**B. 选做 / 视拍板**

| 位置 | 事 | 建议 |
|---|---|---|
| `app/lib/use-sessions.ts` + `page.tsx` | 刷新后回到同一条会话：现在 `currentId` 只存在内存，刷新后默认 `list[0]`（按会话文件 mtime 倒序，`lib/session/manager/index.ts:85`；`use-sessions.ts:72`）。刚发消息的会话通常是第一，但不保证（别的会话文件可能更晚） | **建议一起做**（小改）：当前会话写进 URL `?session=<id>`（刷新/后退可恢复，也方便直接开）。若不做，验收前要接受"刷新可能落在别的会话" |
| `lib/reload` / `runControllers` | 继续用现有表即可；若有人把 runControllers 换掉，`lib/reload/index.ts:98-108` 的"有 run 在跑就拒绝 reload"会静默失效 | 保留 `runControllers` 同步维护；测试里断言 |
| 多标签页 | 两个标签都能 attach；但 A 标签批准后 B 标签的弹框不会自动消失（快照只在重连时取；B 没有新帧清 pending） | v1 不做验收；若要在 B 标签清，需要新增"批准/回答已解决"广播帧或客户端收到工具事件时清（可后续单列） |
| 侧栏 / 其他会话 | 刷新后只有当前会话能恢复在跑状态；其它会话的 `useSessionRunPhase` / 计时器仍要等打开过一次才有 | 本期不做；若想要，需要列表接口带 active run 摘要（照 pi-web 的 `running` 轮询 / DSH session-status 基线） |
| `app/components/trace-rail` + `observed` | 快照带 `observed` 会让快照 JSON 多一份全量事件（目前页面主流程未用 TraceRail） | 先带（保状态完整），实测快照字节数；若太大再评估裁剪，但那是另一个决策 |
| `docker / 多进程` | 不承诺；如果要，hub 要搬出进程（接 redis / DB 等），超出本期 | 明确写进文档和非目标 |

**C. 不改 / 必须保持**

- **`lib/agent/index.ts` 红线文件：不动**。`runAgentLoop` 的签名、`onEvent` 契约不变；hub 只是提供不抛错、与订阅者解耦的 `send`。这样本项不触红线流程。
- `app/api/chat/_pipeline/index.ts` 的业务步骤不变（用户消息落盘、技能注入、prepareModelRequest、runAgentLoop、落盘、压缩、done）。最多是 `send` 的来源从"响应流 enqueue"变成"hub.publish"，以及收尾由 hub 层负责 `recorder.end / clearRun`。
- 工具、审批判定、MCP、上下文、提示词：不改。
- `lib/trace` 的落盘格式、`/api/traces` 服务端折叠：不改。run 还在写同一份 trace；只是不再因浏览器断开而可能提前 `recorder.end`。
- 会话文件 `session.jsonl` 格式、历史 GET、会话列表、标题：不改。
- 页面视觉：不改；`useAgentRun` 的对外字段不变。
- `/api/chat/stop`、`/api/chat/approve`、`/api/chat/ask-user` 的请求体与语义：不改（`runControllers` / `toolApprovals` / `userAnswers` 继续是它们各自查的表）。

**D. 不能漏的副作用 / 新风险**

1. **删会话**（上面）：解耦后本地 abort 流不再停服务端。必须在服务端删之前 stop 并等 run 收尾；否则后台 run 还会写会话/轨迹，造成"删了又出现"或报错。
2. **清空 / 斜杠命令**：同理，run 在跑时不能并发改同一会话；用 409 或等 run 结束。尤其 `/clear` `/compact`。
3. **`/reload force`**：`runControllers` 由 hub 同步维护，reload 的"有 run 在跑就拒绝"继续成立；force 时既有语义（MCP dispose 会让在途 run 的工具失效）不变。
4. **内存**：每个活跃 run 在服务端多留一份 `RunState`（含 `observed`、`toolOutputs`、部分消息）——与浏览器现在持有的那份同量级。多个会话并行跑就是多份；但我们的池子/预设是本地单用户，先不做上限。**要实测一个长 run 的快照字节数**；`toolOutputs` 目前按 toolCallId 累加（`run-fold`），长 bash 输出可能很大，这是既有问题，本项不能让它变成"每刷新一次重新传巨量"——`observed` 是否必要可以在实测后再决定。
5. **快照拷贝成本**：每次 attach 要序列化整份 state；只在刷新/断线时发生，正常流式不付。要测一下大消息量时的延迟（C96 的经验：别把全量循环放进每个增量里；快照只在 attach 时做一次）。
6. **慢订阅者**：如果前端暂停读，ReadableStream 的队列会积压；照 pi-web 的做法，超限就断开该订阅（让它重连拿新快照），不要无限堆内存，更不能拖慢 run。v1 至少做到"发送异常就摘掉"；队列上限的实现要定一个阈值并在测试里覆盖。
7. **错误路径**：如果 `runPipeline` 在 hub 启动后抛错，hub 必须发 `error` 帧、置 `loading:false`、`recorder.end(error)`、`clearRun`、释放会话占位；任何一步抛错都不能把"这个会话永远 busy"留在内存。要用测试模拟。
8. **刷新恰逢结束**：按 3.4 的收尾顺序，客户端要么拿到带 done 的快照，要么落到历史；不能出现"既没有活跃 run、历史里又没本轮 assistant 消息、页面一直 loading"的状态。验收要专门测这个竞态。
9. **浏览器/网络自动重连**：若 `readStream` 因网络断开（没有 `done`），客户端必须能回到快照路径；如果只是静默停在 loading=true，用户会看到永远转圈。至少要有退避重试，以及反复失败时的错误提示/停止入口（可点停止仍然有效，因为 runId 来自快照）。
10. **`ask_user` 永远等待**：断开不再 auto-skip，模型提问可能无限挂着；这是有意的语义变化，必须在验收/体验上向用户说明（页面有挂起卡片；可停止）。
11. **初始 POST 的响应流**：若 `start` 已把任务挂起后才 `attach`，POST 的首帧是 `snapshot` 而不是现在的 `run` 帧；客户端要按新顺序处理，旧测试/手工脚本若依赖首帧形状要更新。
12. **`req.signal` 在 Next 的具体时机**：实现后先用真机/curl 测「客户端中途断开 POST」——确认服务端 run 继续、记录完整、可被 `GET /api/chat/run` 查到；再测「新开流取消」只退订。之前代码注释里"此时 finally 不一定触发"的说法要以实测为准。
13. **跨路由模块实例**：Next dev/prod 中 `globalThis` 是否真的被 POST / 新 GET / stop 路由共享，现有 `runControllers` 的经验是可以；实现后要在 `next dev` 与 `next start` 各验证一次（本项目默认 `pnpm dev`）。
14. **两个会话同时跑**：hub 必须按 sessionId 分桶，不能因为全局 busy 把别的会话挡住；用测试断言。

### 3.7 验收（草稿，随拍板调整）

**自动（单测 / 类型 / 构建）**

- hub 纯逻辑测试（新模块同目录）：同一会话第二个 start 被拒绝（busy）；不同会话互不阻塞；快照含当前状态；attach 后立即收到 snapshot，之后收到的帧与 `publish` 顺序一致；某个订阅者抛错/返回已关闭，被摘除且其他订阅者与 run 照常；finish 后 attach 返回空；`stop` 后 run 收尾且占位释放；启动失败也释放占位。
- 折叠等价测试：`applySnapshot + 后续帧` 的结果 ≡ 从历史底一路 `foldRunFrame` 全部帧；`done` / `error` 后 `loading=false`；`applySnapshot` 不保留旧桶的脏 `pending`（快照整份替换）。
- 客户端恢复逻辑测试（纯函数层可测的部分）：无活跃 run → 走历史；有快照 → 建桶、`runStarted` 来自快照、之后折叠增量；流在没 `done` 时结束 → 不把 loading 置 false、进入重连；收到 `done` 后只记一次结局；`deleteRun` 只清本地。
- 现有全量：`tsc --noEmit`、vitest 全量、ESLint、Prettier、`next build`、`check-plan` / `check-icons` / `check-motion` 全绿。旧 `run-fold` / `run-store` 相关测试不回归。

**行为（可 curl / 脚本验证的）**

1. 正常发送：用户/助手消息、工具事件、done 帧的显示与现在一致；`runControllers` 里有且只有当前 run；结束后清空；trace 多一个完整 run 文件。
2. 模拟客户端在流式途中断开 POST：run 继续；期间 `GET /api/chat/run?sessionId=` 能拿到 `loading:true` 和到断点的 `messages`；再次 attach 能继续收到后续帧直到 done；会话历史最终完整、只有一份 assistant 消息。
3. 断开时正在等 `ask_user_question`：不再自动变成空回答；重新 attach 的快照里 `pendingAsk` 仍在（同一 toolCallId）；POST ask-user 后 run 继续。
4. 断开时正在等审批：快照 `pendingApproval` 仍在；POST approve 后 run 继续；批准过的挂起项不会在后续快照里再次出现。
5. 同一会话活跃时再 POST：409；另一个会话 POST 正常。
6. 活跃时 DELETE 会话：先停 run 并收尾，再删目录，接口成功后没有后台写入报错；`ifEmpty=1` 不会把有活跃 run 的会话删掉。
7. 活跃时 DELETE `/api/chat`（清空）：409；停止后再清空恢复可用。
8. `/reload`：活跃 run 时仍被拒绝（`runControllers` 计数正确）。

**人工真机（按项目规则默认不截图，由用户人眼看）**

- 在浏览器里发一条长任务（流式输出中、bash 运行中、等审批时、等提问时各试一次）→ 按 F5 刷新当前页 → 页面应回到**同一条会话**并继续动：已经出来的文字还在、后续增量继续、计时器继续、审批/提问卡还在且可操作、停止按钮可停；最终回答完整且**不重复**。
- 刷新发生在刚结束的瞬间 → 正常显示完整历史，不转圈。
- 关掉标签页再打开同一会话（run 还在跑）→ 同样能接上；run 已结束 → 正常历史。

### 3.8 已拍板（2026-12-18，用户：「按照建议的做」）

| # | 问题 | 选项与后果 | 我的建议 |
|---|---|---|---|
| Q1 | 本期做到哪一层？ | **甲**：同进程内刷新/重连（本设计）；**乙**：再加服务端重启后能把在途 run 续上（要动会话事件落盘、claim、恢复逻辑，是 DSH/opencode 那一档，工程量数倍） | **甲**。先补上"作品里明显的刷新短板"，乙另立一项 |
| Q2 | 刷新后怎么保证回到「原会话」？ | **甲**：当前会话 id 写进 URL `?session=`（或 localStorage），刷新可回；**乙**：不做，靠默认选第一条（可能落到别的会话） | **甲**（小改，且让验收场景稳定） |
| Q3 | B11（会话级运行锁）怎么处理？ | **甲**：并入 C27，同一份 hub 占位实现 409 语义，B11 池子行标「已并入 C27」；**乙**：B11 留着另做（那 C27 也要有锁，会重复） | **甲** |
| Q4 | 多标签页一致性 / 侧栏其它会话的运行状态是否本期做？ | **甲**：不做验收；**乙**：顺带把批准/回答的"已解决"广播给其它订阅者（新增帧）；**丙**：再做侧栏 running 列表（更远） | **甲**，后续要再加 |
| Q5 | 流断开的自动重连策略 | **甲**：做了（退避 + 回前台/online 立即试，与 pi-web 同思路）；**乙**：只保证 F5 刷新，网络断流停在 loading | **甲**（实现成本不高，且是同一套快照+重订阅） |

**拍板结果（按上表「我的建议」）：**

- **Q1 = 甲**：本期只做「同一个服务器程序还在运行的期间」刷新 / 重连能接上；**服务端进程重启 / 崩溃后的恢复不做**，另立一项。
- **Q2 = 甲**：当前会话 id 写进网页地址 `?session=<id>`；刷新、后退都回到同一条会话，直接打开带 `?session=` 的地址也能定位。
- **Q3 = 甲**：**B11（会话级运行锁）并入 C27**：服务端同一会话只允许一条活跃 run，第二条 POST 返回 409；B11 的池子行搬到已交付区并注明「已并入 C27」。
- **Q4 = 甲**：本期**不做**多标签页交互一致性，也**不恢复**侧栏其它会话的运行状态点 / 计时器。
- **Q5 = 甲**：断流**自动重连**：退避重试；页面回到前台或网络恢复 `online` 时立即再试。

## 四、实施步骤（按顺序；每步独立可验收）

> 原则：**每一步都保持项目可运行**（`tsc --noEmit` 能过），测试先于或随实现写；前一阶段未验收不进入下一阶段。工作量：约 12–16 个文件（含约 4 个新文件与测试），预计 6–8 个 commit；不碰红线 `lib/agent/index.ts`。工期需要在第 1–2 步实际写完后才估得准，这里不拍脑袋给小时数。

**步骤 0：立项动作（已完成）**

- 把 C27 的池子行从 `7.3.2` 搬到 `7.3.1 当前在做`；把 B11 的池子行搬到 `7.3.7 已交付`，第 4 格开头写「已并入 C27（跟它，不跟本项）」。
- 从 `main` 拉分支 **`feat/c27-run-reconnect`**。这一批（C27 + B11）共用这一条分支（`AGENTS.md` 9.5）。
- 本阶段**不写代码**，只备好文档与分支状态。

**步骤 1：帧协议 + 纯折叠（先把「当前状态快照」这个零件做对）**

- `app/api/chat/_pipeline/frames.ts` 与 `app/lib/sse.ts`：新增 `RunSnapshot` 类型与 `snapshot` 帧。`RunSnapshot` 字段 = `runId`、`sessionId`、`model`、`startedAt`、`state`（`state` 就是 `RunState`）。两处现在各有一份 `StreamFrame`，**两边同步加**；若出现类型 import 成环，就把 `StreamFrame` / `RunState` 收进一份**纯类型**的共享文件（只搬类型，不改任何运行逻辑）。
- `app/lib/run-fold/index.ts`：新增「用快照整份替换桶」（快照是权威，不从旧桶里保留任何瞬态）；把 **`loading` 的终态写进 `foldRunFrame`**：`done` / `error` 帧把 `loading` 置 false（现在是 `run-store` 的 `finally` 手写，见 `run-store.ts:198-216`）。
- `app/lib/run-fold/index.test.ts`：加等价性测试——「快照 + 之后的增量」得到的状态，和「从同一历史底一路折全部帧」一致；`done` / `error` 后 `loading=false`；旧桶的 `pendingApproval` / `pendingAsk` / `toolOutputs` 不会被快照残留。
- **完成判据**：本步骤的单测 + `tsc --noEmit` 绿；没有改服务端路由 / 客户端 store 行为。

**步骤 2：服务端 RunHub（登记处）**

- 新增 `app/api/chat/_lib/run-hub/index.ts` + `index.test.ts`（实现与测试同目录、入口都叫 index）。
- 管三件事：
  1. **按会话登记**：每个 `sessionId` 至多一条活跃 run；`start` 同步占位（占位在任何 `await` 之前），已占用则告诉调用方 busy；不同会话互不阻塞。占位时同步登记 `runControllers`（`runId → AbortController`），收尾时删除。
  2. **状态**：`RunRecord` 持有 `runId / sessionId / model / startedAt / state: RunState / subscribers / finished`；`state` 用会话历史做底（`applyHistory(freshRun(), 历史)`），之后每个 `send(frame)` 用**同一个 `foldRunFrame`** 更新。
  3. **订阅与收尾**：`attach(sessionId, sink)` 同步取快照 + 加入名单 + 先发 `snapshot` 帧（中间不 await，保证不漏不重）；`publish` 对订阅者逐个发，**任何一个抛错 / 流已关只摘掉它自己**；`stop` / `finish` / `waitForIdle`；收尾顺序按 3.4（落盘 → done/error → `recorder.end` → `clearRun` → 释放占位）。失败路径也必须释放占位。
- 快照里的挂起交互按真实表过滤：`pendingApproval` 仅在 `toolApprovals.has(toolCallId)` 时给，`pendingAsk` 仅在 `userAnswers.has(key)` 时给。
- 单测覆盖：同会话第二个 `start` 被拒、不同会话并行、快照内容、attach 首帧与顺序、某个订阅者抛错不影响别人和 run、收尾后 attach 无 run、stop / 启动失败后占位释放、挂起项批准后不再出现在快照。
- **完成判据**：hub 单测绿；仍然没有改路由（现有功能完全不受影响）。

**步骤 3：把执行搬出请求生命周期（服务端接线）**

- `app/api/chat/route.ts`：`POST` 只做参数校验（400/404/409）→ `RunHub.start` → 把响应流 `attach` 成订阅者 → 返回 SSE。**删除**「在响应流 `start()` 里 await `runPipeline`」以及 `req.signal → finalizeRun / clearRun`；响应流 cancel / `req.signal` abort 只做 unsubscribe。
- 把「准备（locate / createRequestContext / 选模型）+ `runPipeline` + catch error + `recorder.end` + `clearRun` + 释放占位」搬进可注入的启动函数（放在 run-hub 或紧邻模块），让测试能用假的 pipeline 驱动，不用真的调模型；`app/api/chat/_pipeline/index.ts` 的业务步骤不变，`send` 从「往响应流 enqueue」改成「`hub.publish(frame)`」。
- 新增 `GET /api/chat/run?sessionId=`（JSON `{ run: RunSnapshot | null }`，只读）与 `GET /api/chat/run/stream?sessionId=`（SSE：无活跃 run → 204；有 → 先 `snapshot` 帧、再增量、run 终结后关流；连接断开只退订）。两处都校验 `sessionId`。
- busy：`POST /api/chat` 返回 409（带当前 `runId`）。`/api/chat/stop` 与 `/api/chat/approve`、`/api/chat/ask-user` 语义不动；确认刷新后拿快照里的 id 可以照常调用它们。
- 错误路径：pipeline 抛错 → 发 `error` 帧 → `recorder.end({ error })` → 清挂起 → 释放占位；不能把会话永久留成 busy。
- 验证（先做可脚本复现的）：
  - 用假 pipeline / 测试钩子让 run 慢下来；客户端中途断开 POST 响应流后，run 继续，`GET /api/chat/run` 能读到 `loading:true` 和已经产生的消息，再 `GET /api/chat/run/stream` 能收到后续帧直到 done；
  - 同会话第二次 POST → 409，另一会话正常；
  - 跑完 / 出错 / 停止后 `runControllers` 和 hub 活跃表都清空；trace 文件完整；
  - `lib/agent/index.ts` 不在 diff 里。
- **完成判据**：以上行为验证通过；现有正常发消息、审批、停止、trace 的回归测试通过。

**步骤 4：客户端——刷新恢复 + 自动重连**

- `app/services/chat/index.ts` / `types.ts`：新增 `fetchRunSnapshot(sessionId)` 与 `attachRunStream(sessionId, { signal })`（沿用 `fetchHistory` / `sendMessage` 的风格）；补 `RunSnapshot` 类型。
- `app/lib/run-store.ts`：
  - 冷会话的 `hydrateIfMissing` 改成「先查 `GET /api/chat/run`」：有快照 → 用它整份建桶（`loading:true`）+ 写 `runStarted` + 后台开订阅流；没有 → 原样 `hydrate` 拉历史。流首帧 `snapshot` 也走整份替换。
  - `startRun`：保留现有 POST；首帧可能是 `snapshot`；**流结束不再在 `finally` 里无条件把 `loading` 置 false**，也不再按断流记「失败结局」；这些由 `done` / `error` 帧决定。
  - 异常断流（没有收到 `done` / `error`，且不是主动删除）：保留桶，进入退避重试的「拿快照 → 重新订阅」；重连时若已无活跃 run → 拉一次历史并结束 loading；反复失败要有可见的错误提示，不能静默转圈。
  - `runStarted` 从快照的 `startedAt` 恢复；`reading`（结局记录）改在收到终态帧时记一次，不再在流 `finally` 里记。
  - `deleteRun` 只负责本地退订 + 删桶（不再被当作停服务端的手段）。
  - 把可抽的判断（终态帧、何时重连等）做成纯函数并配测试；store 只做接线（符合 11.9）。
- `app/lib/use-agent-run.ts`：挂载 effect 调新的「先查活跃 run」恢复入口，对外返回字段完全不变；`page.tsx` 和各展示组件原则上不改。
- 单测：无活跃 run → 走历史；有快照 → 建桶 + 计时器恢复 + 增量折叠；流半途结束不熄 loading；`done` / `error` 记一次结局；重连快照替换不重复消息。
- **完成判据**：单测 + `tsc` 绿；已有发送/停止/审批/提问流程不回归。真浏览器 F5 验收留到步骤 7。

**步骤 5：刷新后回到原会话（URL `?session=`）**

- `app/lib/use-sessions.ts`：列表加载后，若地址里的 `?session=` 是存在的会话就选它，否则仍选列表第一个；非法 / 已删除的 id 回退，不报错。
- 选择会话、新建会话、删除当前会话时用 `history.replaceState` 同步地址（不整页跳转，不打断正在收的流）；需要的话在 `app/page.tsx` 补初始读取。
- 单测（纯解析逻辑）：合法 / 不存在 / 空参数 / 带其它 query 的参数解析；刷新恢复选择。实际刷新由步骤 7 人眼验收。
- **完成判据**：带 `?session=xxx` 打开正确会话；切换后地址跟着变；删除当前会话后地址回退。

**步骤 6：会话生命周期保护（解耦后必须补的锁）**

- `app/api/sessions/route.ts` 的 `DELETE`：若该会话有活跃 run → **先 stop 并等它收尾**，再删目录；`ifEmpty=1` 时活跃 run 视为非空（返回 `deleted:false`）。
- `app/api/chat/route.ts` 的 `DELETE`（清空会话）：有活跃 run 时返回 409，不先停再清。
- `app/api/chat/command/route.ts`：会修改会话的命令（至少 `/clear`、`/compact`）在活跃 run 时返回 409；只读的 `/export` 和本就有 reload 守卫的 `/reload` 维持原行为（`lib/reload` 继续读 `runControllers` 计数，不改）。
- 核对客户端：刷新后的「停止」用快照里的 `runId` 能停；删除会话后本地 `deleteRun` 与服务端 `DELETE` 不互相打架；409 给用户看得懂的文案。
- 单测/接口测试：活跃时删会话先停后删（无后台写入错误）；活跃时清空 / `/clear` 409；停止后可用；`/reload` 活跃时仍被拒。
- **完成判据**：这些边界行为有测试或可复现脚本，且不破坏原有命令与删除流程。

**步骤 7：全量验收、文档与提交**

- 闸门：`tsc --noEmit`、全量 vitest、ESLint、Prettier、`next build`、`check-plan` / `check-icons` / `check-motion` 全绿；`git diff --name-only` 确认无 `lib/agent/index.ts`。
- 行为验收：按 3.7 的「行为（curl / 脚本）」逐条打勾；额外测一次「刷新恰逢结束」的竞态。
- 真机由用户人眼验收（按项目规则默认不截图）：流式输出中、bash 运行中、等审批、等提问、压缩中各刷新一次；看是否回到同一会话、内容不丢不重、审批/提问能继续、停止能停；跑完后正常。
- 记录实测：长 run 的快照字节数、attach 延迟；若内存/快照过大，再决定裁剪 `observed` 等（不在主流程里提前优化）。
- 文档：本文件补「实测数据 / 终态」；`PLAN.md` 把 C27（和已并入的 B11）留在已交付区；过程日志按规定写功能名 + hash。展示改动清单，用户确认后再 commit（未确认不提交；不 push，除非用户说「推」）。

**建议的 commit 切分（展示后按用户确认执行）**

1. `feat(c27): 帧协议与状态快照折叠`
2. `feat(c27): 进程内 RunHub（快照 / 订阅 / 占位）`
3. `feat(c27): chat 执行与请求生命周期解耦`
4. `feat(c27): 前端刷新恢复与断流自动重连`
5. `feat(c27): 当前会话写入 URL`
6. `feat(c27): 活跃 run 的会话生命周期保护`
7. `docs(c27): 验收数据与交付记录`

> 合并：整批验收后按用户指示 `--no-ff` 合回 `main`；分支保留、不删；不 push。

---

## 五、2026-12-18 第二版：与 C115 合并（2026-12-21 定案）

> **状态：已交付（2026-12-21）**。N1–N10 已全部确认并按第 5.7 节落地；用户验收后回复「我暂时没测出问题」，随后要求分批提交。终态见 5.17，过程日志在 `doc/weekly-review/2026-W53/00-过程日志.md`。
> 前四节保留第一版原文；与本节冲突的地方，一律以本节为准。本节写"方案是什么、为什么"，第 5.11 节是逐条确认记录，第 5.13 节是最终 demo 反馈与复确记录。

### 5.1 为什么改版：三处推翻 + 一处新发现

**起因。** 2026-12-18 继续讨论「刷新后重连」时，回头看刷新要经过的第一步——**把会话读出来**：发现当前读取路径在长会话上很重，刷新可能先被加载卡住，根本轮不到重连。实测（本机 DSH 的真实会话，仅用来估量级，不是 statve 请求基准）：

- 最大一个 session 解压后 **66.1 MB / 121,588 行**；
- 单是把这些行 `JSON.parse` 一遍就约 **486 ms**；进程内存约 **1 GB**；还只是离线模拟，不含读文件、建上下文、估 token 等；
- 我们的会话文件只存消息，通常比 DSH 事件日志小；但长任务同样会长到 MB 级，不能按早期「几十 KB / 276KB」的样本设计（早期样本不是上限）。

所以第二版推翻第一版这几处：

| 第一版（前四节） | 第二版（本节） | 为什么 |
|---|---|---|
| Q4：侧栏其它会话的运行状态 **不做** | **要做**：刷新后能看到所有正在跑的会话，点开任意一条可接上 | 用户 2026-12-18 明确：刷新后不能靠「记得自己有哪些会话在跑」；侧栏必须亮 |
| 快照 = 整份 `RunState`（含全部历史 `messages`、`observed`） | 快照 = **本轮草稿**（只带这一轮还没落盘的部分 + 挂起交互/计时） | 否则每次刷新/重连都把整份历史再搬一遍；老问题刚修好又被快照带回来 |
| 性能优化是「另一个前置项」 | 与 C27 **同一批、同一设计、同一条分支**；新增 **C115** | 两者改同一批位置：读会话、`hydrate`、会话列表、写路径、缓存；分开会改两遍 |
| `done` 帧带**全部**历史 `messages`（`_pipeline/index.ts:208-217`） | **不再带全量**；终态后前端重取尾部一页（具体见 5.5） | 不然每跑完一轮又整本传给浏览器，分页就白做了 |

工作量也按实情改：第一版写的「12–16 文件 / 6–8 个提交」**作废**。合并后粗估 **20–30 个文件、10+ 个提交**（若把发送路径也一起改，还要再涨；未细查，等第 1、2 阶段实际动完才估得准）；不碰红线 `lib/agent/index.ts`。这也是用户说「工作量大」的原因，所以下面的目标是**分阶段、每阶段可验收**，不一口吃。

### 5.2 合并后的目标（要验收的）与边界（这轮不做）

**目标 A —— 刷新/重连（C27，含 B11）**

1. 在**同一个服务端进程**还活着时，刷新或重新打开同一会话，能接回仍在跑的 run：继续看到流式回答、工具输出、等审批、等回答、压缩中；刷新后还能停止、审批、回答；最终回答只出现一次。
2. 刷新后**侧栏能看到所有正在跑的会话**（运行中 / 等审批 / 等回答）；点其中任意一条，能立刻看到它的状态并接上。
3. 当前会话写进 URL `?session=`；刷新、后退回到同一条会话（沿用第一版 Q2）。
4. 同一会话同时只允许一条 run：第二条 POST 返回 409；不同会话互不阻塞（B11 并入）。
5. 流断开（网络断、页面隐藏等）**不把 loading 熄灭、不记失败**；自动有限次重连，回前台 / `online` 立即试（沿用第一版 Q5；次数和重试耗尽后的状态按 N6 的 2026-12-20 修订）。

**目标 B —— 长会话读取与切换（C115，新增）**

1. 刷新后拉会话列表，**不读取每个会话文件的全文**（只读头 + 摘要）。
2. 打开一个长会话，第一屏**先显示最后一段历史**，不等整个文件解析完；更早的消息按需一页页往前取。
3. 旧会话还在加载时切走或新建会话：**旧加载被取消或结果被丢弃**，新建不被它拖住；新会话的请求响应不被旧会话的同步解析堵住。
4. 正在跑的这一轮结束时，前端不重新搬全量历史；只取尾部一页并丢掉草稿。
5. 内存有上限：不再让每个访问过的会话永远留一份完整消息。
6. 在长会话里发新消息时，不再因为前置的**重复全文读 / 同步全文解析**把其它请求（切换、列表、新建）卡住；模型需要的完整上下文仍要读，但读取要让出主线程、先去掉重复的那些全量读（2026-12-20 扩展，见 N2）。

**这轮明确不做（避免验收扯皮）**

- 服务端进程重启 / 崩溃后恢复 run（与第一版 Q1 相同，另立）。
- 多进程 / 多机共享；缓存跨服务重启持久化（本轮只在进程内存里）。
- 多标签页同时点审批 / 回答的完整一致性（沿用第一版 Q4 的另一半：不做验收）。
- 消息列表虚拟化（只渲染屏幕上看得到的行）、worker 线程（Node 里另开一条执行线程做 CPU 重活）——先不做，按实测再决定。

> 「worker 线程 / 虚拟列表」不是永远不做，是「没测出需要之前不做」——它们是后备手段，不放进这轮必做。

### 5.3 一张图：同一个会话画面 = 历史页 + 草稿

第一版把整份历史塞进 `RunState`，所以快照也只能塞整份。第二版把两个来源拆开：

```
屏幕上的「会话 A」
├── 已落盘的历史（history）
│     从 session.jsonl 读；第一屏只取最后一段（尾页），往上滚再取更早
│
└── 本轮草稿（draft，只有正在跑才有）
      服务端 RunHub 记着：这一轮已经产生、还没落盘的消息 + 正在跑的工具输出
      + 挂起审批/提问 + 压缩中 + 计时等
```

**一个具体例子**（A 有 400 条历史消息，你刚发第 401 条「跑测试」，模型已流出一半）：

```
刷新后服务端磁盘里有：  400 条旧消息 + 第 401 条用户消息（用户消息先落盘）
RunHub 草稿里有：        这轮模型半截回答、当前正在跑的工具及输出、计时…
前端屏上 = 历史尾页（比如最后 50 条，覆盖到第 401 条） + 草稿
```

**拼接规则（水位线）**：一个 run 开始前，服务端记下「当时上下文里已有多少条消息」，叫**水位线**（`baseMessageCount`，工作名）；从水位线之后产生的本轮消息都是草稿（包括这一轮的用户消息、技能注入、助手 / 工具输出）。客户端在 run 进行中只显示 **历史里水位线之前的部分 + 整份草稿**，所以同一句话不会出现两遍。run 结束（终态）后：**丢掉草稿 → 重新取一次尾页 → 显示已落盘的权威历史**（最后回答只出现一次）。具体字段与竞态在实施第 2 阶段配测试；不变量是：

- 任一时刻：要么稳定显示「历史 + 一份草稿」（每条消息一次），要么显示纯历史；不允许重复或永久缺一段；
- 终态之后最终以磁盘为准。

### 5.4 服务端骨架（改动落点，名称是工作名）

| 模块 | 做什么 | 不做什么 |
|---|---|---|
| **新** `lib/session/read/`（工作名「会话读取层」） | 只读头、列表摘要缓存、按页从文件尾部读消息；按 `size + mtime` 判缓存是否过期；按需给「统计 / 上下文占用」这类要全量扫描的读数 | **不**建完整 `JsonlSessionStore` 只为渲染；**不**为了列表解析全文 |
| **新** `app/api/chat/_lib/run-hub/` | 每个会话至多一条活跃 run 的登记处：占位、状态（草稿）、订阅者、快照、广播、收尾；挂在 `globalThis`（多路由共用） | 不存历史；不重做 UI 状态折叠（服务端折叠用现有 `foldRunFrame`，但只折草稿） |
| `app/api/chat/route.ts` | POST 改为「占位 → 后台执行 → 响应流只是订阅者」；GET 历史改走读取层 / 分页；DELETE 活跃时 409 | 不再把 `req.signal → clearRun` 当 run 结束；不在路由里 `await runPipeline` 挡住响应 |
| **新** `app/api/chat/run/stream/route.ts` | 可重连的 SSE：第一帧是 `snapshot`（有活跃 run）或 `idle`（没有，随即关流）；之后是增量；断开只退订 | 不启动 run；不因断开停止 / 清挂起 |
| **新** `app/api/chat/running/route.ts` | 返回内存表里所有活跃会话摘要（`sessionId / runId / phase / startedAt`）；外加最近结束的轻量结局（`runId / outcome / endedAt`，只留很短时间） | 不扫文件、不读历史 |
| `app/api/chat/_pipeline/frames.ts` + `app/lib/sse.ts` | 帧协议改：`snapshot` / 轻量的 `done`；两处重复的类型同步改 | 不改 `lib/agent/index.ts` |
| `app/lib/run-fold/index.ts` | 草稿折叠 + 历史页 + 水位线的合成 / 合并纯函数，测试同目录 | 不把「读文件」塞进纯函数 |
| `app/lib/run-store.ts` + `use-agent-run.ts` + `app/services/chat/` | 历史页 + 草稿两个来源；先流后历史、取消过期加载、重连、错误 / 重试、按需翻页、内存上限 | 不再假设桶里永远有全部历史；不过早把 `loading` 熄灭 |
| `app/api/sessions/route.ts`、`app/api/chat/command/route.ts` 等 | 活跃时的删除 / 清空 / 压缩保护；缓存失效 | 不改会话文件格式、不改 `/api/chat/stop` `/approve` `/ask-user` 语义 |
| 会话列表 / 侧栏 / `use-sessions.ts` | `/api/chat/running` 轮询（每隔一会儿问一次服务器）叠加到侧栏；`?session=` 恢复 | 不为了亮状态点去加载别的会话的完整历史 |

**三个关键决定（理由）**

1. **读和「给模型用」需求不同，但都要善待。** 展示要的是：头、最后一段、再往前翻——不依赖全文；模型要的是：整份上下文。展示走轻读；发送时仍要整份上下文，但（2026-12-20 扩展）改成不阻塞主线程、不再重复全文读；不是取消「读完整上下文」。具体见 5.6 A 与 N2。
2. **快照只给草稿，不给历史。** 历史有自己的分页来源；快照再带一份全历史就是两份事实、两份内存、两份传输。
3. **服务端只保留内存里的轻量东西。** 列表摘要、近期尾页可以缓存；**不**为所有会话常驻整份 `entries` / `messages`。缓存是否命中用「文件大小 + 修改时间」判断；文件被写、被压缩、被改名、被删都自动失效（删除时主动清）。

### 5.5 关键流程（按用户会遇到的顺序）

**A. 刷新 / 打开一条冷会话**

```
浏览器                                 服务端
  ├─ 拉会话列表（轻摘要）──────────────> GET /api/sessions（读缓存，不全量）
  ├─ 拉正在跑的会话（每 2–3 秒，页面可见时才拉；上一发没回来就跳过这一拍）→ GET /api/chat/running（只读内存）
  ├─ 取当前会话的最后一页历史 ──────────> GET /api/chat/messages?sessionId=…&limit=…（工作名）
  └─ 打开可重连流 ──────────────────────> GET /api/chat/run/stream?sessionId=…
          ← 第一帧 snapshot（有活跃 run）  → 把草稿叠到历史尾页上，之后收增量
          ← 第一帧 idle（没有）            → 纯历史即可
```

- 两个请求可并行；**先显示哪块由数据到达决定**：历史先到就先画历史，snapshot 后到再叠上，不会互相覆盖（用「水位线」拼接）。
- 有活跃 run 时**不需要**先拉全量历史；只需要最后一页 + 草稿。
- 切走后：**冷会话的历史页请求取消**（或返回后丢弃），新选中的会话不受旧响应影响；**正在跑的那条订阅也退订、草稿丢掉**——run 在服务端继续跑，切回来重新开流，第一帧 `snapshot` 就把草稿拿回来。这样切到别的会话时，旧的长会话不会继续占浏览器 CPU / 内存（低配机尤其重要）。侧栏仍要显示它在跑 / 等审批，这由 `/api/chat/running` 的内存轮询提供；它在你离开期间结束的 `done / error`，用同一响应里的轻量「最近结局」记一次未读点。服务端断开订阅不等于停止 run。

**B. 发新消息**

- `POST /api/chat`：先做参数校验 / 模型选择；由 RunHub **同步占位**（同会话第二条 409，别的会话不受影响）→ 后台准备与执行 → 响应流 = 一个订阅者（第一帧 `snapshot`，再增量）。
- 现有 `startRun` 的结构保留，但 `finally` 不再无条件把 `loading=false`、不再用「没收到 done」判失败——这些由终态帧 / 快照决定。

**C. 断流 / 重连**

- 流在没收到 `done` / `error` 前结束（且不是主动停止 / 删除）：**保持 loading 与草稿，不记失败**；进入有限次自动重试（首次断后重试 4 次：1s、2s、4s、8s，约 15 秒；期间显示「连接中断，正在重连」并可手动重试 / 停止）。
- **重试都失败（2026-12-20 用户定）**：停止自动重试，把该会话标为**「连接中断（状态未知）」**——不是完成，也不是出错（run 可能在服务端还活着）。侧栏给该会话一个独立的断线状态（**当前会话行也显示**，是「当前不亮点」的例外；外观先 demo），主区保留已见内容 + 提示 + 手动重试 / 停止。之后手动重试，或页面重新可见 / `online` 时再试一次；重试成功按快照续上；若 `/api/chat/running` 轮询发现它已不在活跃表，或有最近结局，就按「已结束」处理。
- 重连成功：第一帧 `snapshot` 整份替换**草稿**（历史页不动）；若 `idle` / 无活跃 run：重新取尾页，结束 loading，丢草稿。
- 重连时若 run 已经跑完：以磁盘历史为准；服务端保留一条很轻的「最近结局」（`runId / done 或 error / endedAt`），重连发现 `idle` 时用它决定未读状态点。画面以历史为准，**不在本轮追求逐帧回放**。
- 多订阅者：一个订阅者写失败 / 太慢，只摘它自己；不能让 `send` 异常回流到 `runPipeline`（第一版已有此要求；这里保留）。每个订阅者有积压上限，超了断开它，让它重新 snapshot。

**D. 更早的历史**

- 尾页带一个**不透明游标**（cursor，一个你看不懂但原样带回给服务器的位置标记）；**不另做「加载更早」按钮**：滚到顶部（或离顶部很近）自动带上它取上一页，一直取到开头。
- 游标用**稳定的消息位置 / 条目 id**，不用「第几页」——否则正在跑时文件末尾追加，旧页码会错位，出现重复或漏条。
- 文件被压缩 / 改名重写后，老游标作废 → 回到尾页重新取（不当成错误）。

**E. run 收尾**

1. 落盘本轮新消息（含压缩）→ 2. 发终态 `done`（**不再带完整 messages**；带最终统计 / 任务清单 / 上下文占用等小字段）→ 3. `recorder.end` → 4. `clearRun` 清挂起交互 → 5. 从活跃表移除。
2. 前端收到 `done`：保持当前画面 → 重取一次历史尾页 → 用权威历史替换、丢草稿 → 若期间已被删除 / 切换会话，丢弃旧响应（会话代号校验）。
3. 出错：`error` 帧 + `loading=false` + 草稿保留（或按现有错误显示），不把会话永远留成 busy；下一次进入会话以磁盘历史为准。

**F. 读数（统计 / 上下文占用 / 任务清单）**

- 这些是页面上的小读数，但 `stats()` / `computeContextPressure` 要从**全部消息**累计；不能为了第一屏等它们扫全文件。
- 提案：历史页先回 `messages + 游标`；`todos` 可从文件尾部倒着找最后一条 todo（便宜），`stats / contextPressure` 放**独立的轻读数请求**（命中缓存才立即可用；冷的时候稍后补上）。活跃 run 的快照 / 终态里这些小数值本来就有，用它更新。
- 冷启动要算这份读数时，分块读取并让出事件循环（不让新会话请求排队）；是否值得挪到 worker 线程按实测再说（不在本轮必做）。这条以前没设计，补进 N4（已确认）。

### 5.6 逐项方案细节

**A. 会话读取层（C115 核心）**

- **读头**：只读文件开头一段找第一行（不是 `readFile` 全文再取第一行）。现有 `readHeader`（`lib/session/manager/index.ts:320-331`）与 `list → summarizeSessionFile`（同文件 335-378）是主要下手处；`locate` 也读头。
- **列表摘要**：进程内按「绝对路径 → `(size, mtimeMs, summary)`」缓存；命中 = 不读文件（只 stat）；没命中 = 读头 + 找到首条 user 消息为止，不解析后面所有行。会话列表仍按 `updatedAt` 倒序，响应字段不变（`id / title / updatedAt / preview / cwd`）。
- **历史分页**：从文件**尾部往前**按块读，只解析凑够一页的那些行；不先 `JSON.parse` 整个文件。页大小先按条数（如 50 条）+ 字节上限一起定（不能只按条数：末尾 50 条可能全是大工具输出，一页本身就几 MB；但至少返回 1 条），按实测调；游标稳定（见 5.5 D）。**不是**读出 `buildContext()` 再 `.slice(-50)`——那样还是全量读。
- **分页的是 `buildContext` 的显示投影，不是文件里的原始尾行**：如果会话有过压缩，最新 `compaction` 之前的旧消息已被摘要替代——页面也要显示摘要卡并跳过被压缩掉的旧消息（与 `buildContext()` 一致）。读取层必须复用 / 抽出同一套压缩规则；游标跨压缩边界要正确，文件被重写 / 压缩后旧游标作废。上下文占用 / stats 仍按完整上下文算，不是按这几页算。
- **缓存**：所有缓存都是**进程内、可丢**；用 `(size, mtimeMs)` 校验；不写 sidecar（旁车文件，与会话一起落盘的额外缓存文件）——不新增需要维护的磁盘格式。换一个进程 / 重启后第一次读允许慢一点（符合不做清单）。
- **失效**：写消息 / 压缩 / 改名 / 清空 / 删除后，下一次读取看到 size / mtime 变了或条目被主动清掉，自然拿新内容；`run` 结束时同样以新 size 为准。旧的游标在新版本上作废 → 回尾页。
- **内存**：只缓存摘要 / 少量尾页 / 按需读数，不缓存所有会话的完整 `entries`；用简单的 LRU（最近最少使用淘汰）/ 数量上限，具体数待实测（不拍魔法数）。
- **展示路径不再触发完整 `JsonlSessionStore`**：它构造时的 `readFileSync + split + JSON.parse` 仍存在于「给模型用」的路径（`lib/session/store/index.ts:322-349`），展示层不为渲染新建它。
- **发送路径一起处理（2026-12-20 用户提出；N2 已确认）**：给模型建完整上下文仍必须读整份会话，但不能冻结主线程 / 重复读：
  - `JsonlSessionStore` 构造每次 POST 都同步读全量 → 改成**能让出事件循环的加载**（分块读 / 适时让出，或等价的异步工厂）；调用方（`createRequestContext` 等）跟测试一起改。先不用 worker 线程：低配双核上另开线程也可能抢 CPU，先把主线程的长时间占用拆开。
  - `adoptFirstMessageAsTitle`（`lib/session/manager/index.ts:151-180`）**每次 POST 也会 `readFile` 全文 + 逐行 parse**，即使早已不是第一条消息也要扫完才返回 → 改成读到第一条 message 就停；新会话本来就小。
  - 加载后 `buildContext / stats / 估算 token` 可能又被多次全扫（`done`、`computeContextPressure` 等）→ 同一请求内能复用的中间结果先复用；实测哪些仍会卡再处理。
- **「发送不卡」不等于「秒开」**：模型仍要等完整上下文读完才开始。本项保证的是不把 Node 主线程长时间占住、不重复读，让切换 / 列表 / 新建等请求能穿插响应；要「马上开跑」得做按文件版本的解析缓存 / 预热，那是下一步，别混进这轮承诺。
- **刷新不等于服务端取消**：浏览器 F5 只会断开旧连接；服务端正在跑的同步全文解析**收不到取消信号，仍会跑完并挡住新请求**。所以 C115 不靠「刷新取消」解决问题：展示层全面绕开同步全量解析；读取层分块读，并在块与块之间检查请求信号，被取消就提前停；发送路径按上面改成让出主线程。压缩等其它全量路径若仍同步，仍可能卡（见 N2）。

**B. RunHub（C27 核心）**（沿用第一版骨架，快照改为草稿）

- 每会话至多一条活跃 run；`start` 在**任何 await 之前**占位；不同会话各跑各的。
- 记录：`runId / sessionId / model / startedAt / 水位线 / 草稿 / subscribers / abort / finished`。
- 草稿由现有 `foldRunFrame` 折叠：只折「本轮」的事件起始状态（空草稿 + run 元信息），不拿历史做底。保留需要显示 / 控制的字段：本轮消息、`pendingApproval`、`pendingAsk`、`toolOutputs`、`compacting`、`loading`、`error`、`runId / model / startedAt`、小读数（stats / contextPressure / todos 可以随终态给）；快照字段里**不发过去历史、不发 `observed`**（旧轨迹条已下线，`TraceRail` 没有调用方；别为了它把整份事件塞回快照）。
- `attach`：同步登记订阅者并取快照（中间不 await，不漏不重）；先发 `snapshot`，后发增量。
- 广播：某订阅者抛错 / 已关只摘它；积压超上限也摘它（重连靠快照补齐）。
- 收尾顺序见 5.5 E；失败也必须释放占位（否则会话永远 409）。
- 挂起审批 / 提问：快照里给的 `pendingApproval / pendingAsk` 要按现有权威表过滤（`toolApprovals.has` / `userAnswers.has`）；用户刷新后审批用原 `/api/chat/approve`、回答用原 `/api/chat/ask-user`，不用新协议。
- 同步维护 `runControllers`（stop / reload 的现有契约不变）。

**C. 帧协议与旧路径**

- `snapshot` 帧：`{ type:"snapshot", run: { runId, sessionId, model, startedAt, baseMessageCount, draft... } }`（字段名工作名）。`idle` 帧：`{ type:"idle" }`。具体形状在步骤 1 用类型 + 测试锁定。
- `done`：去掉全量 `messages`；保留 `runId / stats / todos / contextPressure` 等小字段；前端收到后走「重取尾页」。现有 `done` 依赖全量 messages 的测试要改。
- `POST /api/chat` 与 `GET /api/chat/run/stream` 共用 attach 的帧顺序（首帧快照）。
- 旧的 `GET /api/chat` 全量响应：改为分页读（或新增 `messages` 路由、旧 GET 只留别处所需字段）；全仓 `fetchHistory` 只在 `run-store.ts` 与命令回填用，随客户端一起改。`/export` 不变。

**D. 前端 store / 恢复逻辑**

- 数据分两份：**历史页（带游标、原始消息列表）** + **草稿（`RunState` 形状的草稿）**；用纯函数 `compose` 合成组件现在认的 `RunState`（`messages` 等字段），`useAgentRun` 对外字段尽量不变（组件少改）。合成、去重、水位线截断都是纯函数、单测。
- 客户端保留**最近 4 个会话（含当前）的历史页缓存**（LRU：接入第 5 个时淘汰最久没用的非当前会话；只存已经加载过的页，不预载全部；另设总字节上限，超过就继续淘汰最旧的非当前会话，当前不淘汰）。**草稿与实时流仍只有当前会话**：切走就退订、丢草稿、取消旧加载（服务端 run 不受影响，靠 RunHub 继续）。切回到有缓存的会话：**先用缓存立即显示**，同时校验文件版本（变了就丢旧缓存重取尾页），并重开流拿 `snapshot`；没缓存就正常取尾页。侧栏的运行 / 等待状态由 `/api/chat/running` 轮询提供；它在别处结束时，用同一响应里的轻量「最近结局」记一次未读点。旧的「每个访问过的会话永远一份 `runs` 桶」结束；低配机不再因为切到别的会话还在后台收旧会话的每一帧。
- **缓存放哪 / 怎么配**：用手写的**内存 LRU 小模块**（`Map`，纯函数、node 可测），不存 `localStorage`（历史可能几 MB，localStorage 配额小、序列化同步、刷新后本来就要重新校验）。`zustand` 只放当前视图 / UI 状态；非当前缓存不进 React 订阅。配置集中成 `{ maxSessions: 4（含当前）, maxBytes: … }` 放在缓存模块里，超限按「最久未用的非当前会话」淘汰，当前永不淘汰；数值按实测调。先不做成用户设置页里的项（C7 设置页未做；若要做环境变量也得是构建期注入的 `NEXT_PUBLIC_*`，改完要重启，不值得为缓存上限加）。
- `hydrateIfMissing` 改名 / 改造为「打开会话」：并行取尾页 + 开流；不先拉全量。`startRun` 用 POST 流；`runCommand` 的执行后回填不再 `fetchHistory` 全量，而是尾页 + 必要读数。
- `finally` 的 loading / 失败结局规则移进帧折叠 / 终态处理；`runStarted` 从快照 `startedAt`；`reading` 仅由真正的终态帧记一次（重连快照不记）；`deleteRun` 只清本地并退订，不再等于「停服务端」。
- **取消与去重**：给每次「打开会话 / 翻页」一个序号（generation）+ `AbortController`；切走后旧响应即使回来也因序号不符被丢弃；同一会话同方向请求不重复发；自动加载时同样不重发。
- **滚动加载（2026-12-20 用户定）**：历史区滚到离顶部很近时自动取上一页；同一时刻只允许一个翻页请求在飞，连续滚动不重复发；取回后把旧消息**插到顶部**，并按新增内容的高度补偿滚动位置（画面不往上跳）；如果一页还不够填满屏幕（没得滚），自动再取直到能滚或到达开头；到开头就停止；失败显示可重试。
- 消息页响应携带**文件版本标记**（由大小 + 修改时间派生）；客户端缓存的历史页只在版本一致时可继续用，版本变了就作废旧缓存、重取尾页。
- **错误可见**：历史拉取失败不再只是 `console.warn`；显示可重试错误（UI 见 5.9 demo）。
- **轮询活跃会话（2026-12-21 加阻塞控制）**：只在页面可见时每 2–3 秒轮询 `/api/chat/running`（只读内存）；隐藏时停并中止在飞的请求，回前台 / `online` 立即问一次（先中止旧请求再发）。**单飞（同一时刻至多一发在飞）**：到下一拍时上一发还没回来，就跳过这一拍、不发第二发；每发有超时上限（工作值 5 秒，实测可调），超时就中止这一发并释放「在飞」位，下一拍再试；被中止或晚到的响应一律丢弃。超时 / 失败不清空上一次结果（否则侧栏会全灭），下一拍再试。结果存 `activeRuns`（轻量 map），叠加到侧栏；当前会话的正在跑由自己的草稿承载（当前行按现有规则不亮点，N6 的「连接中断」除外）。
- **URL**：沿用第一版 Q2 做法（`history.replaceState` 写 `?session=`，非法回退）。
- 供 UI 的 `useSessionRun` 等 selector 保持小粒度订阅，别让每帧重渲整个侧栏（现有 B22 / B17 的成果不回退）。

**E. 生命周期保护**

- **按会话判断，不是全局看「有没有任意活跃 run」**（2026-12-20 用户明确：多个会话可以并行跑）：对某个会话做 清空（`DELETE /api/chat`）、`/clear`、`/compact`、改名 时，只有**这个会话自己**有活跃 run 才拒绝（HTTP 409，服务端不替你自动停）；别的会话在跑不影响。**删除**则看**被删的那个会话**：它没有活跃 run 就正常删（哪怕别的会话、包括当前选中的会话在跑）；它有活跃 run 就拒绝，先停止并等收尾再删。服务端按目标 `sessionId` 查 RunHub，不去查「全局是否有 run」。
- **删除工作空间**：只看它名下**要删的会话**里有没有活跃 run；有就拒绝，没有就删（其它工作空间在跑不影响）。
- `ifEmpty=1` 的删空会话：目标会话有活跃 run 视为「非空」→ 不删（返回未删）。只读命令 `/export` 与已有门禁的 `/reload`（读 `runControllers`）不变。
- **为什么改名也要拒绝**：现有 `sessionManager.rename` 是「读全文件 → 改首行 → 原子写回」（`manager/index.ts:114-135`）。如果 run 正在追加写同一文件，改名就可能把刚追加的几行覆盖掉；有 run 时拒绝最稳。
- 删除 / 清空 / 改名 / 压缩后，读取层的缓存按 size / mtime 或主动清；`ifEmpty` 等接口现有行为有测试。

### 5.7 阶段划分（不是 10 条互不相干的小工，是一条链）

| 阶段 | 内容 | 完成时能验什么 |
|---|---|---|
| **1. 读取底座**（C115） | 会话读取层：读头、列表摘要缓存、尾部翻页 + 游标；页面 / 接口先用它；前端历史加载支持取消、去重、错误重试、翻页（此时还没有快照） | 不跑 run 也能验：大多会话列表快、打开长会话先见尾页、旧加载切走不干扰、翻页不重不漏、文件变化后缓存失效 |
| **1b. 发送路径**（C115 续） | `JsonlSessionStore` 的加载改成让出主线程；`adoptFirstMessageAsTitle` 查到有消息就停；同一请求里复用重复的全扫结果（按实测） | 长会话点发送时，其它轻请求不被同步全量读卡住；标题判定不再全文扫；模型仍等上下文读完后才开始 |
| **2. 运行底座**（C27 服务端） | 帧协议（snapshot / 轻量 done）、RunHub、`run/stream`、`running`、POST 解耦、收尾顺序；假 pipeline 测试 | 服务端可单独测：断开 POST 流 run 继续；重连拿草稿快照、不丢审批 / 回答；409；不同会话并行；收尾清占位 |
| **3. 合体**（C27 客户端 + 两端接起来） | 前端「历史页 + 草稿」合成、水位线、重连退避、终态重取尾页、活跃会话轮询、URL、删除 / 清空 / 压缩 / 改名保护 | 交叉场景单测（分页中刷新、终态与翻页竞争、双会话等）；UI 新形态已过 demo |
| **4. 验收收尾** | 大夹具基准、全量闸门、用户人工验收一遍、文档终态 / 过程日志；展示后等确认才提交 | 记录实测；按用户确认 commit；不 push（除非用户说推） |

> 阶段 1 先做，是因为 C27 刷新后的第一步就是读会话；而且读取层的分页契约要先定，第 2、3 阶段才知道历史与快照怎么分工。第 1、2 阶段可并行设计、依次落地；但**接口只设计一次**。
> 提交按阶段 / 可读性切（粗估约 10–15 个，纳入发送路径后还可能上浮），但**一批只合并一次**；具体 commit 切分等做到那一步展示后再确认。

### 5.8 影响面与风险（诚实话）

- **会碰的公共路径**：`lib/session/manager`（列表 / 定位 / 摘要）、`lib/session/store`（可能只读接口共用，不重写）、`app/api/chat` 的 GET / POST、新增的 session 读路由；前端 `run-store` / `run-fold` / `use-agent-run` / `sse` / `services/chat` / `use-sessions` / 侧栏状态点；会话删除和命令路由；可能涉及 `app/components/transcript` 的顶部自动加载提示 / 加载失败重试。**预计 20–30 个文件**，含测试；**不碰 `lib/agent/index.ts`**（`runAgentLoop` 与 `onEvent` 契约不变）。
- **最大不确定性**：
  1. 水位线拼接在压缩 / 重连 / 刚好结束时是否滴水不漏——用纯函数测试 + 真机场景证；
  2. `done` 不再带全量历史后，现有依赖它的测试与命令回填要逐个改；
  3. `ReadableStream` 在被取消 / 断开时的行为（`req.signal` 到底何时触发）要真机 / 脚本验，不能只凭 TypeScript；
  4. Next dev 路由间 `globalThis` 共享需要验证（第一版已列，保留）；
  5. 大夹具下的真实耗时：DSH 的 66MB 不是我们的文件，自己造真实形状的 statve 大会话再测。
- **风险控制**：不把 worker / 虚拟列表塞进必做；发送路径只做「去重复读 + 加载让出主线程」（2026-12-20 扩展），不做 worker / 复杂缓存；每阶段独立验收；新 UI 必先 demo；任何阶段走偏都要回到本节改文档再继续。

### 5.9 UI：哪些要先给 demo

按项目规则（`AGENTS.md` 11.8），以下是**新的可见形态**，写 `app/` 前先出静态 demo 给用户看、确认后才写：

1. 滚到顶部自动加载：顶部加载中的小提示、到开头提示（若有）、失败重试提示（**不设「加载更早」按钮**）；
2. 加载失败的可重试提示；
3. 断流重连中的提示（「连接中断，正在重连」+ 手动重试）；
4. 其他会话状态点的来源变化（不改变外观则只验外观不变；若改当前会话亮点规则，就要 demo）。

其余（普通转录、已有审批 / 提问卡、侧栏现有状态点）外观不变；`useAgentRun` 对外字段不变，尽量让组件不动。

### 5.10 验收（2026-12-21 定案）

> **目标环境（2026-12-20 用户补充）**：内部低配机（用户口述：2G CPU、16G 内存；浏览器、编辑器、harness 同时开）。主战场不是高配开发机。验收要看的是：
> - 打开长会话、刷新、切换、新建、长会话里点发送时，Node 主线程不被同步全文读 / 解析长时间占住（展示路径结构上不全量 parse，发送路径让出主线程）；
> - **一边**让旧会话 / 旧请求还在进行，**一边**测新建会话、`/api/chat/running` 等轻请求的响应，以及主线程卡多久；
> - 内存有上限，不因打开 / 刷新一个大会话就多出几百 MB。
> 具体数字先测基线再定，不能拍脑袋保证；低核数也帮不了 Node 主线程——它仍是单线程，先去掉不必要的大块同步活。

**自动检查（纯函数 / 单测 / 接口）**

- 读取层：列表 / 头只读所需内容、不全量 parse（结构测试可用「只给前几行时也正常」或内存 / 读取次数断言）；尾页顺序正确；游标翻页覆盖全历史且不重不漏；文件追加时旧游标翻页不重不漏；文件被重写 / 压缩 / 改名 / 删除后缓存失效；坏文件行为不回归。
- 主线程不被展示路径拖住：大夹具下测「打开长会话时新建会话 / 列表请求的延迟」，并记录基准数字（不在每次自动检查里设容易抖的固定毫秒门槛；结构性断言 + 实测定格）。
- 发送路径：把 `JsonlSessionStore` 加载切成多段；大夹具下在加载进行中测另一条轻请求的响应 / 主线程延迟；`adoptFirstMessageAsTitle` 在已有消息的会话上不扫全文。
- RunHub：同会话第二 start 被拒 / busy；不同会话并行；snapshot 水位线 + 草稿；attach 首帧与顺序；订阅者出错只摘自己；收尾 / 失败释放占位；stop / approval / ask 跨断开继续。
- 合成：历史页 + 草稿按水位线拼接不重不漏；`done` 后重取尾页、草稿消失、最终回答只一次；分页与终态竞态；重连快照替换草稿不重复；过期历史响应被丢弃（切走 / 新建后不污染当前会话）；运行命令回填。
- 客户端缓存：最近 4 个会话（含当前）命中后立即显示；超过上限淘汰最久未用；总字节超限也淘汰；当前会话不被淘汰；文件版本变了旧缓存失效。
- 全量闸门：`tsc --noEmit`、vitest 全量、ESLint、Prettier、`next build`、`check-plan` / `check-icons` / `check-motion` 全绿；`git diff` 不含 `lib/agent/index.ts`。

**行为验收（我会先用 curl / 假 pipeline / 脚本验；最后由用户人眼看一次）**

1. 大 / 长会话刷新：侧栏先出来、最后一段先出来；旧历史还在加载时新建会话立即成功；切走后旧响应不盖回来。
2. 长会话滚到顶部自动加载更早一页：翻到最早不重不漏、滚动位置不跳、连续滚动不重复发；文件追加（run 写）后继续翻页不重不漏。
3. 活跃 run 刷新 / 重开（流式中、bash 输出中、等审批、等回答、压缩中）：回到原会话；内容不丢不重；可继续、停止；最终回答只一次。
4. 刷新后侧栏显示所有活跃会话（含等审批 / 等回答）；点另一个也能接上；空闲会话不亮状态。
5. 同会话并发 second POST → 409；另一会话正常跑；`/reload` 活跃时仍被拒。
6. 断流：屏蔽网络 / 断连后不把 loading 熄灭；重试耗尽 → 侧栏该会话出现「连接中断（状态未知）」、主区有提示，不再显示成运行中 / 等审批；手动重试或网络恢复后可续上；重连时 run 已结束 → 最终历史正常，不转圈。
7. 按会话检查：目标会话有活跃 run 时，删它 / 清空 / `/clear` / `/compact` / 改名 → 409（不替你停）；目标为空闲时，即使别的会话（含当前选中的）在跑，也正常操作；删工作空间只看它名下要删的会话；先停止并等收尾后恢复可用；`ifEmpty=1` 活跃不删。
8. 普通发送 / 停止 / 审批 / 提问 / trace / 命令回归；无红线文件改动。
9. 长会话切换：A ↔ B 连续切、A 的历史还在加载就切走、切进另一个长会话；旧请求取消、旧响应不盖回来；切换不触发全量解析；两个正在跑的长会话来回切只保留当前订阅、切回能接回草稿与增量；在别处跑完能亮未读点。
10. 长会话发送：点发送后，切换 / 列表 / 新建等轻请求仍能穿插响应，不被前置的重复全文读 / 同步全量解析卡住；模型仍等上下文读完后才开始。

**人工验收（只做一次，最后做；按规则默认不截图）**：上面 3、4、6 需用户在浏览器里过一遍；具体清单在实施前细化。

### 5.11 确认记录（N1–N10，2026-12-21 全部确认）

> 已沿用的旧拍板：Q1（同进程、不跨重启）、Q2（`?session=`）、Q3（B11 并入）、Q5（自动重连；次数和失败状态按 N6 的 2026-12-20 修订）。若你没意见，这四条不再重问。下面 10 条是**第二版新增 / 改变的**——建议按顺序过；每条先看「我建议」，不同意就改方案，改完我回填文档。

| # | 要决定的事 | 我的建议 | 状态 |
|---|---|---|---|
| N1 | 会话画面怎么由「历史 + 本轮草稿」拼成？ | **历史尾页 + 草稿；服务端记录水位线（run 开始前已有多少条）；拼接只显示历史水位线之前 + 整份草稿；终态重取尾页、丢草稿** | 已确认（2026-12-20） |
| N2 | 这轮性能优化的边界 | **展示 / 列表 / 切换 / 翻页 + 长会话发送前的读路径都纳入**：发送仍要整份上下文，但改成不阻塞主线程、去掉重复全文读；worker 线程、虚拟列表仍先不做（实测再定） | 已确认（2026-12-20） |
| N3 | 接口长什么样 | **不做单独的 JSON 快照接口：可重连流第一帧就是 snapshot 或 idle；POST 也走同一协议；另加 `/api/chat/running`；历史分页用尾页 + 不透明游标**（名称可改，形状这样） | 已确认（2026-12-20） |
| N4 | 统计 / 上下文占用 / 任务清单这些读数 | **不阻塞首屏：任务清单尾部找；统计与上下文占用走独立轻读数，能缓存就缓存，冷时稍后补；不为了它们全量 parse 主线程** | 已确认（2026-12-20） |
| N5 | 刷新后侧栏全部活跃会话 | **做（走乙：只保留当前会话的实时副本）；页面可见时 2–3 秒轮询 `/api/chat/running`（只读内存），隐藏停、回前台 / online 立即问；单飞 + 超时中止（上一发没回来就跳过下一拍）；当前会话行不亮点保持现有规则（主区自己显示）；「连接中断」例外见 N6** | 已确认（2026-12-20；2026-12-21 复确，补轮询阻塞控制） |
| N6 | 断流 / 重连 / 错过终态 | **断流不熄 loading、不记失败；首次断后自动重试 4 次（1s→2s→4s→8s，约 15 秒），仍失败就把该会话标为「连接中断（状态未知）」——侧栏亮起、主区提示，可手动重试 / 停止；页面回来或 online 再试一次；重试成功按快照续上；已无 run → 重取尾页、结束 loading；轻量「最近结局」（runId / done 或 error / endedAt）用于未读点和错过终态；画面以历史为准，不追溯逐帧重放** | 已确认（2026-12-20） |
| N7 | 有 run 时的写操作保护 | **按会话检查，不看全局**：目标会话有活跃 run 时，删它 / 清空 / `/clear` / `/compact` / 改名 → 409（不自动停）；目标空闲时，即使别的会话（含当前选中的）在跑也正常操作；删除工作空间只看它名下要删的会话；`ifEmpty=1` 活跃不删；`/reload`、`/export` 不变 | 已确认（2026-12-20，按用户澄清修订） |
| N8 | 客户端保留什么 / 切走怎么办 | **最近 4 个会话（含当前）的历史页缓存（LRU + 字节上限；只存加载过的页）+ 文件版本校验；草稿与实时流仍只当前会话；切走退订、丢草稿、取消旧加载（服务端 run 继续）；侧栏靠轮询 + 轻量最近结局；切回先用缓存立即显示、重开流拿 snapshot** | 已确认（2026-12-20；2026-12-21 复确仍走乙） |
| N9 | UI 新形态 | **滚到顶部自动加载（不设按钮）、顶部加载中 / 失败重试提示（居中）、报数（统计 / 上下文占用）加载中的占位、断流重连 / 重试用尽提示（输入框正上方）、侧栏「连接中断」状态（含当前会话行）、状态点若改外观，先出静态 demo；确认后才改 `app/`** | 已确认（2026-12-21；demo 反馈：加载提示居中、重连 / 重试用尽提示放输入框上方、读数占位保持） |
| N10 | 顺序 / 体量 / 验收 | **四阶段（读取底座 + 发送路径 → 运行底座 → 合体 → 全量验收）；粗估 20–30 文件、10+ 提交，纳入发送路径后还会上浮（不确定）；新造 statve 形状大夹具，在目标低配机（浏览器 + 编辑器 + harness 同开）测基准与主线程延迟，不拍脑袋设毫秒阈值；每个 commit 仍先展示再等确认，不 push** | 已确认（2026-12-21） |

**说明**：以上 10 条已于 2026-12-21 全部确认（用户对 N9 回「确定，下一条吧」，对 N10 回「确认」）。现在按第 5.7 节的阶段开工；每个 commit 仍先展示、经确认后才提交，不 push。

### 5.12 2026-12-20 实测：DSH JSONL 读取对比（不是 statve 格式）

**样本**：本机 `~/.dsh/sessions/` 里最大的 DSH 会话 `session-38ba61dd-7300-4e7f-bb9f-62fd49c774d7`（原始 `.zstd` 33.07MB，实测解压 4.2s，不在下表内）→ 临时 JSONL **69,346,019 B / 121,588 行**；再取它末尾一段作 **4,193,939 B / 6,053 行**的 4MiB 切片。**这是 DSH 的事件日志（大量 `assistant/chunk` / `reasoning-chunks` 小行），不是 statve 的 `session.jsonl`（一行一条消息）**；用来测“读文件 + 解析”的真实量级，不能直接当 statve 接口的预计耗时。

**方法**：Node 22.22，`--max-old-space-size=4096`；3 次取中位。全量 = `readFileSync(..., "utf8") + split("\n") + JSON.parse` 全部行；尾页 = 用 `readSync` 从文件末尾按块倒读，够目标条数就停；「50 条消息」= 从尾部往前扫到 50 条 `user/message` 或 `assistant/message`（扫到的每一行都 JSON.parse）。只量读 + 解析的耗时和单次峰值 RSS（含约 39MB Node 基线），**没有算 buildContext / stats / token 估算 / 网络 / UI**。本机 i7-1360P / 32GB，文件刚解压完（OS 缓存热），**不是用户那台低配机**。

| 69.35MB / 121,588 行 | 实际读到 | 解析 / 扫描 | 中位耗时（3 次范围） | RSS 峰值 |
|---|---|---|---|---|
| 全量读取 + 逐行解析 | 69.35MB | 121,588 行 | **502.1 ms**（493.9–525.4；一次拆分：读 202 + split 34 + parse 290） | 179 MB（基线 38.7，+140） |
| 末尾 50 行原始记录 | 1 个 64KB 块（50 行本身 32,994 B） | 50 行 | **0.8 ms**（0.8–1.9） | 39 MB |
| 找末尾 50 条 user/assistant 消息 | 2MB（3.02%；50 条实际跨 1,969,040 B） | 扫 2,931 行 | **18.1 ms**（17.9–18.6） | 45 MB（+6.6） |

| 4.19MB / 6,053 行的切片 | 实际读到 | 解析 / 扫描 | 中位耗时（3 次范围） | RSS 峰值 |
|---|---|---|---|---|
| 全量读取 + 逐行解析 | 4.19MB | 6,053 行 | **30.2 ms**（29.8–31.4） | 50.7 MB |
| 末尾 50 行原始记录 | 64KB（1.56%；50 行本身 32,994 B） | 50 行 | **0.8 ms**（0.8–0.9） | 39 MB |
| 找末尾 50 条 user/assistant 消息 | 2MB（50%） | 扫 2,931 行 | **16.3 ms**（15.8–16.5） | 45.3 MB |

**怎么读这些数**：

- DSH 每行平均 507 字符，其中大量是逐字 streaming chunk；**「50 行」≠「50 条最终消息」**。在 69MB 的 DSH 日志里找最后 50 条 user/assistant 消息，要往回扫约 2MB、2,931 行，花 18ms（约全量的 1/28）；而在 4MB 切片里这 2MB 就是全文件的一半，只快约 2 倍。**便宜多少取决于你要的是什么、文件长什么样**，不能把「50 条」说成固定的百分比。
- statve 的 `session.jsonl` 一行就是一条 message（外加少量 todo / compaction），形状更接近第一行「末尾 50 行」的情况；但一条消息本身可能很大（大工具输出），可能把一页撑成几 MB——所以分页按「条数 + 字节上限」两个尺子，并用大输出夹具测。
- 全量的 502ms **还不含** `buildContext / stats / estimateTokens`，真实请求只会更重；尾页的 0.8–18ms 也还没加网络 / UI。以上是高配机的热缓存数；目标低配机上绝对值会更差，等实现后在目标机复测，不拿这些数当保证。

### 5.13 2026-12-21 demo 反馈与 N5 / N8 复确

- 静态 demo 的反馈：①「正在加载更早的消息…」/「已到开头」居中；② 读数加载占位保持；③、④ 重连中 / 重试用尽的提示条移到**输入框正上方**（不占正文顶部）；⑤ 侧栏活跃状态的来源按下面复确。
- 用户追问「之前没有轮询，状态都在本地」——确实如此：现有 `run-store` 的 `runs` 是按会话分的本地桶、各自消费自己的流，切会话不停流也不清桶；但它是 zustand 内存，**刷新即清零**（不是 `localStorage`）。轮询来自 N8 的选择「切走退订，只留当前会话的实时副本」，不是刷新重连本身需要的。
- 两条路线摆出后，用户复确走**乙**：只保留**当前会话**的实时副本（流 + 本轮草稿），切走退订并丢草稿；侧栏其他会话的状态靠轮询 `/api/chat/running`。补充要求：**轮询要有阻塞控制**——上一发还在阻塞，就取消 / 跳过下一发，不重叠（实现见「逐项方案细节 · D」的轮询一条，并加超时避免永久卡死）。
- 两方案里都**不变**的：历史页按最近 4 个会话做 LRU + 字节上限缓存；当前会话行保持不亮点（N6 断线除外）；当前会话主区的运行状态来自它自己的流，不靠轮询。
- **N9 已确认（2026-12-21）**：上面 ①–⑤ 的 demo 反馈已落到静态样张，用户回复「确定，下一条吧」；下一项是 N10。
- **N10 已确认（2026-12-21）**：用户回复「确认」；10 条全部定案，按第 5.7 节的阶段开始实施。

### 5.14 实施记录（2026-12-21，已交付；提交见 5.17）

**已完成（测试/构建已过，提交待确认）**

- **阶段 1 读取底座**：`lib/session/read/`（读头 / 列表摘要缓存 / 尾页倒读 + 游标 + 压缩投影 / 独立轻读数）；`GET /api/chat/messages` 与 `GET /api/chat/readouts`；前端改为尾页 + 读数占位、滚顶自动翻页、滚动补偿、失败重试；不存在「加载更早」按钮。
- **1b 发送路径**：`JsonlSessionStore.open()` 流式读、每 200 行让出事件循环；`createRequestContext` / `createSessionStore` 改用它；`adoptFirstMessageAsTitle` / 列表 / 定位走前缀读取。**仍欠**：同一请求内重复全扫的复用（先实测）。
- **阶段 2 运行底座**：`app/api/chat/_lib/run-hub/`（同步占位 / 草稿折叠 / snapshot / 订阅者隔离 / finish / 最近结局 TTL）；`POST /api/chat` 改为后台执行、响应只是订阅者；新增 `GET /api/chat/run/stream`、`GET /api/chat/running`；`done` 去掉全量 messages/tools；N7 服务端 409（清空/clear/compact/改名/删会话/删工作空间）。
- **阶段 3 主体**：RunState 拆 `historyMessages` + 草稿 + `baseMessageCount`；`run-compose` 纯函数合成；前端打开 / 切回时订阅 run 流、消费 `snapshot/idle`；切走 detach 丢草稿；N6 1/2/4/8s 重试与 4 次用尽状态未知、回前台 / online 重试；输入框上方重连提示；侧栏 `/api/chat/running` 轮询（2.5s，隐藏停，单飞，5s 超时）+ 最近结局未读点 + 断线虚线圈；`HistoryCache` 4 会话 LRU + 字节上限接入 run-store；`?session=` 读写 + popstate。
- **交付时仍留的已知限制**：真实浏览器整链路由用户人工验收，2026-12-21 回复「我暂时没测出问题」；低配目标机未测、客户端真实断网 UI 未实跑、`1b` 同一请求内重复全扫的复用未做（明确不做，理由见 5.17）。（2026-12-21 补：改名 / 删除被 409 时在侧栏就地显示服务端原因；删除只有服务端成功才清本地运行态与草稿。）

**本轮新增实测（statve 形状夹具；不是低配机）**

- 夹具：临时脚本直接写 JSONL（1400 个 user + 700 个带 ~12KB 输出的 assistant/toolResult 对 + 700 个普通 assistant = 3500 条消息），**13,597,414 B / 3,501 行**，无 compaction；放在临时 `STATVE_HOME` 下，用 `next build` 后的服务（`next start`）测 HTTP 端到端（含网络 / JSON 序列化，不含浏览器渲染；本机 i7-1360P / 32GB）。
- `GET /api/chat/messages` 尾页：50 条 / 190,155 B；服务刚起的第一发 94.4ms（Windows 首次读盘 + 首次走通），之后 3 次 10.7–11.2ms（每次重新读盘），再热 7.7–8.7ms。
- 旧 `GET /api/chat`（全量）：3500 条 / 13.30MB 响应体，**179.8–190.2ms**（3 次）。
- `GET /api/chat/readouts`：服务刚起第一发 136.2ms（两次流式扫描 + 首次读盘），之后命中缓存 3.0–3.5ms。
- `GET /api/sessions`：冷 6.9–9.8ms（首次 9.8ms），热 3.7–6.0ms。
- **能说明什么 / 不能说明什么**：尾页接口每次只读尾部、不建全量上下文；全量旧接口的响应体还有 13MB 传输/序列化成本。目标低配机（2 核 / 16GB，浏览器 + 编辑器 + harness 同开）与主线程卡顿的基线还没测；这些数不能当低配保证。

### 5.15 验收测试方案（2026-12-21；页面归用户手测，其余 AI 自测）

**测试环境**：隔离的临时数据根（不碰真实 `~/.statve`），`MOCK_MODE=true`（MockModel 每次模型调用约 350ms），构建后的 `next start` 服务在 **http://127.0.0.1:3100**。四个夹具会话：

| 会话 | 内容 | 用途 |
|---|---|---|
| `s_accept_long`「验收 · 长会话翻页」 | 60 问 + 60 答 = 120 条，一页 50 条 | 翻页 / 读数 / 普通页 |
| `s_accept_short`「验收 · 短会话」 | 1 问 1 答 | 普通发送回归 |
| `s_accept_fresh`「验收 · 干净会话」 | 空 | 起 run / 刷新 / 审批 / 409 |
| `s_accept_other`「验收 · 另一条会话」 | 1 问 1 答 | 切走 / 侧栏轮询 / 未读点 |

直接打开：<http://127.0.0.1:3100/?session=s_accept_long>。若服务已停：在仓库根 `E:\work-space\statve` 下设 `STATVE_HOME=C:\Users\25082\AppData\Local\Temp\statve-c27-accept\home`、`MOCK_MODE=true`，`node node_modules/next/dist/bin/next start -p 3100`。数据可丢弃；要恢复初始夹具，重跑同目录 `gen-accept.mjs`（temp）后重启。MockModel 的「写…笔记 / 保存」会调用 `write_note` → 写操作审批卡；保持审批模式「建议」（默认）。

**A. 用户手工验收（页面）** — 逐条记「通过 / 不通过 + 现象」，不通过的截图/描述给我。

| # | 场景 | 操作步骤 | 通过标准 |
|---|---|---|---|
| M1 | 长会话首屏 + 滚顶自动翻页 | 打开 `s_accept_long`；滚到顶部；不断往上滚到不能再翻 | 首屏只出最后一页（约「第 36 问」到「第 60 答」）；到顶出现**居中的**「正在加载更早的消息…」，旧页插到上方后**眼里那一行不跳**；最后显示「已到开头」；**没有「加载更早」按钮**；全程不重不漏 |
| M2 | 读数占位 + 回填 | 刷新 `s_accept_long`，留意输入框底栏与圆环（太快看不清可用 DevTools 网络限速） | 先出现「读数加载中…」+ 虚线圈；回填后为「60 轮 · 0 工具 · 21K token」；不把未加载显示成 0（Mock 窗口是 1M，最终 0% 是真实值） |
| M3 | **刷新接回等待审批的 run** | 打开 `s_accept_fresh`（URL 应出现 `?session=s_accept_fresh`）；发「请帮我写一段笔记」；等工具审批卡出现，**先别点**；按 F5 | 回到同一会话同一 URL；刚才的消息、审批卡都还在；红色停止钮可用；点「允许」后 run 继续到完成，最终回答只出现一次，笔记写入成功；没有把这次刷新当失败/取消；**允许后再切走、切回，旧审批卡不再出现** |
| M4 | 断流重连（进阶；需要能真实断流） | 在等待审批卡时用 DevTools → Network → Offline（或断网）约 15 秒再恢复；有 run 时观察输入框上方 | ① 断后出现「连接中断，正在重连… 第 N / 4 次」（1/2/4/8s 间隔）；草稿/审批卡还在；② 恢复网络后自动或点「重试连接」续上；③ 若 4 次都失败：显示「连接已中断…已重试 4 次」+ 重试钮，**当前会话行出现虚线圈**；审批卡仍可继续，不被记成失败。注：浏览器离线下原 SSE 未必立刻报错；若原流迟迟不断，此项记「环境未触发」不算实现失败 |
| M5 | 侧栏轮询：等待点 / 完成未读点 | ① 在 `s_accept_fresh` 发「请帮我写一段笔记」停在审批卡；点「验收 · 另一条会话」；② 2–3 秒内看侧栏 `s_accept_fresh` 行；③ 点回它并允许；④ 再在 `s_accept_fresh` 发「请列出工作区文件」，**立刻**切到另一条会话；等 2–3 秒 | ① 非当前会话 2–3 秒内出现 **黄点**（等审批）；点回后审批卡还在；② 第 ④ 步完成后该行出现 **蓝点（完成未读）**，点开即消失；未读点是轮询拿到的，不是刷新才有 |
| M6 | 409 写保护提示 | 在一个会话等待审批期间：从侧栏菜单改它的名字、再试删除；然后切到空闲会话做改名/删除 | 被保护会话改名/删除都被拒：名字不变、会话不消失，侧栏**就地出现服务端原因**（「该会话正在运行…」）；空闲会话即使别的会话在跑也能正常改名/删除 |
| M7 | URL 恢复 | 点 `s_accept_long` 看地址栏；复制 URL 新开标签；刷新；从别的页面后退回应用 | 地址栏带 `?session=s_accept_long`；新标签/刷新进入同一会话；后退回到应用时恢复 URL 里的会话。⚠️ 会话切换用的是 `replaceState`，不会为每次切换新增历史条目，所以「后退」不是逐条会话回放 |
| M8 | 普通发送 / 停止回归 | `s_accept_short` 发「你好」；再发「请列出工作区文件」并尽快点停止 | 普通回复正常、统计更新；停止后回到可发送状态，没有红色「运行失败」横幅，历史不重复 |
| M9 | 审批模式按会话独立 | 会话 A 选 YOLO；切到 B，看底栏仍是「建议」；在 B 发「请帮我写一段笔记」应弹审批（先别点）；切回 A 发同一句应不弹、直接写；把 B 改成「禁止」再切回 A 应仍是 YOLO；刷新 A 仍应是 YOLO | 每条会话显示、生效各自的模式，互不串；改一条不影响另一条；刷新当前会话保留；服务重启后恢复默认（原运行时语义） |

**B. AI 自测（非页面功能性）** — 本会话已执行并记录：

- **全量自动闸门**：`tsc --noEmit`、vitest 全量 **1592 passed / 2 skipped**、ESLint 全量、Prettier check、`next build`、`check-plan` / `check-icons` / `check-motion` 全过；未改红线 `lib/agent/index.ts`。
- **实时功能验收脚本（构建后服务 + 隔离数据根 + Mock）5 项全过**：
  1. 长会话分页拼回 === 旧全量历史（逐字节 JSON 相等，120 条 / 3 页）；`/api/chat/readouts` 的 stats / contextPressure / todos 与旧全量接口一致；
  2. 无活跃 run：`/api/chat/run/stream` 首帧 `idle` 并关流；
  3. 写笔记 run：收到 `snapshot` 与 `tool_permission_request` 后**断开 POST 连接** → `/api/chat/running` 仍为 `waiting-approval` → 第二 POST / 改名 / `/clear` / `/compact` / 清空 / 删会话 / 删工作空间全部 409，`ifEmpty=1` 返回 `deleted:false` → 重连流首帧 `snapshot` 带同一挂起审批 → POST `/approve` → 原流收到增量与 `done`（无 messages/tools）→ history 有最终回答、active 清空、recent=done、空闲后改名恢复 200；
  4. 运行中 `POST /api/chat/stop` → 流收到终态帧、活跃表清空；
  5. 普通 run：`snapshot → 增量 → done`，最终回答只落盘一次。
- **服务端实时冒烟**：`GET /api/chat/run/stream` 后加入能拿到 `snapshot → 增量 → done`；断开不停止 run（详见 5.14 / 本轮日志）。
- **基准**：见 5.14（开发机、HTTP 端到端）。
- **留待或已知限制**：低配目标机、客户端真实断网重连 UI、人工 M1–M9 未完成；`1b` 的重复全扫复用未做。

**人工验收首轮反馈（2026-12-21）**

- **现象**：先把 `s_accept_long` 拉到顶部，再切到另一条会话，新会话也停在顶部。
- **根因**：切换会话时 `<TranscriptPane>` 还是同一个组件实例，滚动容器仍是同一个 DOM 节点，`scrollTop`（容器内容被卷到上方的像素数）留在旧值；而“是否吸底”（用户停靠底部时自动跟随最新消息）记在 `useStickyScroll` 的 ref 里，旧会话滚到顶部后被记为“用户在看历史、不要跟随”，这个“不要跟随”也一起带进了新会话。
- **修复**：页面给 `<TranscriptPane>` 加 `key={currentId}`（React 用来认“是不是同一个组件实例”的标识）。切会话就换一个新的滚动容器和 hook 状态，新会话从最新消息开始；会话内“用户上滚就停止跟随，滚回底部恢复跟随”的规则不变。首次落底也从 `useEffect` 提前到 `useLayoutEffect`（绘制前执行），避免先闪一帧顶部。
- **回归**：`tsc --noEmit`、ESLint、Prettier、`next build` 通过；已重启 3100 验收服务，待用户复测。

**人工验收第二轮反馈（2026-12-21）：切会话又冒出审批卡**

- **现象**：切回一条正在跑的会话时出现审批卡；YOLO 下也见过。不点「允许」，会话照常跑，直到 run 结束（`done`）卡才自己消失。
- **先核对事实**：这条 YOLO run 的轨迹里有 42 次工具调用、**0 个审批事件**；服务端从头到尾没发过 `tool_permission_request`。YOLO 没失效，卡片是旧的挂起状态被重放出来。
- **根因**：前端点允许时只清本地 `pendingApproval`；服务端 `RunHub` 的草稿只在 `tool_permission_request` 时写入，之后没有“已解决”的反向帧，这个字段一直留到 `done`。切走再切回，第一帧是这份草稿的快照；`/api/chat/running` 也用同一份草稿算阶段 —— 于是“挂起表里已经没有了”的旧审批又被当成仍在等待。
- **修复**：`RunHub` 的快照和活跃摘要统一按权威挂起表过滤：`toolApprovals.has(toolCallId)` 才保留 `pendingApproval`，`userAnswers.has(toolCallId)` 才保留 `pendingAsk`；表里没有就不出现在重连快照，也不再让侧栏显示“等审批 / 等回答”。`pendingAsk` 同一处修掉。
- **验证**：
  - 新增 RunHub 单测：仍在挂起表里 → 快照有、侧栏是等待阶段；从表里删除后（模拟已批准 / 已回答）→ 新快照、新订阅首帧、侧栏阶段都不再等待。
  - 实时复现脚本（构建后服务 + Mock）：`收到审批 → 允许 → 切走重连`，修复前重连快照带旧 `pendingApproval`，修复后为 `null`，run 继续到 `done`。
  - YOLO 写笔记 run：0 个审批 / 提问帧；切走时 `/api/chat/running` 是 `running`，重连快照无审批。
  - 全量 vitest **1589 passed / 2 skipped**；`tsc --noEmit`、ESLint 全量、Prettier、`next build`、`check-plan` / `check-icons` / `check-motion` 全过。

**人工验收第三轮反馈（2026-12-21）：审批模式应是每个会话独立**

- **现象**：一条会话选了 YOLO，切到别的会话也跟着是 YOLO；审批档位像是全站一份。
- **根因**：改造前它确实是“进程一份”：服务端 `globalThis.__approvalMode` 只存一个值，页面也只有一份 `useState`（挂载时读一次）；请求观察页同样直接读这个全局值。多会话并行后，这个老设计会让会话之间串档位。
- **修复**：
  - 服务端状态改成 `sessionId → mode` 的 `Map`；没给某条会话设过时取 `config.approval.mode` 默认（通常是「建议」）。仍然是内存态：刷新与切会话保留，服务重启恢复默认。
  - `GET|POST /api/chat/approval-mode` 必须带 `sessionId`；`POST` 只改该会话。工具审批决策按当前 run 的 `sessionId` 读取，所以 A 的 YOLO 不会放行 B 的写操作，反之亦然。
  - 前端新增 `useApprovalMode(currentId)`：切到哪条会话就显示/修改哪条会话的模式；旧 GET 的慢响应不会盖掉切走后的新状态。请求观察页显示的审批模式也改为该会话自己的。
- **验证**：
  - 新增 `lib/approval-mode` 单测：设 A 不影响 B、同一会话可切回，2 条通过。
  - 构建后服务实测：A 设 `bypass`、B 设 `suggest` 后，两端接口与 `/api/request` 各自读回正确值；B 里写笔记仍收到 `tool_permission_request` 并完成，A 里同一指令无审批帧、直接完成；最后把两条都恢复为「建议」。
  - 全量 vitest **1591 passed / 2 skipped**；`tsc --noEmit`、ESLint 全量、Prettier、`next build`、`check-plan` / `check-icons` / `check-motion` 全过。

**人工验收第四轮反馈（2026-12-21）：旧审批卡又出现，且这次不点允许也会自己消失**

- **现象**：用户给出一条真实会话 `s_2026-12-21T03-32-26-937Z_vyt25c`：切回它时又出现审批框；不点「允许」，run 仍继续，等 AI 回答结束（`done`）后卡片才强制消失。
- **先核对事实**：
  - 该会话最近一次 run 是 `run_2026-12-21T06-22-28-857Z_z0sisd`（14:22:28–14:23:20），轨迹有 28 次工具调用（含 14:22:43 一次 `bash`），正常结束，不是卡在审批。
  - 用户的 **3000 开发服进程启动于 10:48**；修复「快照重放旧审批」的 `RunHub` 文件最后修改于 **11:18**。Next dev 热更新会重新加载模块，但 `globalThis.__statveRunHub` 上的**旧实例和它的旧方法仍在**——所以 3000 这段时间一直执行的是修复前的快照逻辑。这不是修复没生效，而是旧进程没有拿到新实例。
  - 同时补查到一个即使重启也还在的洞：若审批是在**另一个标签页**点的，服务端挂起表已清，但别的、仍连着 SSE（服务器推送事件）的标签页没有任何反向帧；它本地会保留旧卡直到 `done`。这与「我不点允许，它却继续跑，结束时才消失」完全一致。
- **修复**：
  1. `RunHub.publish` 在每一帧到达前，先按权威挂起表核对草稿：如果 `pendingApproval` / `pendingAsk` 已不在表里（别的标签页批准、回答、超时或取消），先从草稿清掉，并向**当前已连着的所有订阅者**广播一份不带旧卡的 `snapshot`。只在状态真的变化时发一次，随后这一帧照常发，不吞事件、不每帧发快照。已连着的订阅者现在也会及时去卡，不再依赖切会话或 `done`。
  2. 开发态单例的 global 键改为 `__statveRunHubV2`：这样改了 `RunHub` 行为后，Next dev 热更新会建一个带新方法的新实例，不用先重启开发服。（只在当时没有活跃 run 时安全；若有 run 在跑，仍要等它收尾。生产 `next start` 只有一个实例，不受影响。）
- **验证**：
  - `RunHub` 单测从 10 条增到 **11 条**：A 标签离开后 B 标签仍连着；审批在别处结束后，B 在下一帧前先收到 `pendingApproval=null` 的 snapshot，之后继续收到事件；后续帧不会重复发 snapshot。
  - 构建后 3100 服务（隔离数据根 + Mock）实测：被动订阅者先拿到带 `pendingApproval` 的 snapshot；由**另一个 HTTP 客户端**批准；被动流下一帧立即是 `pendingApproval=null` 的 snapshot，然后才是一串增量事件，最后 `done`。不是等 run 结束才消失。
  - 真实 3000 开发服：文件落盘后热更新，`GET /api/chat/running` 的旧 recent 3 条随旧实例一起消失（`{"active":[],"recent":[]}`），证明路由已切到新的 `V2` 实例；当时没有活跃 run，未打断任何对话。
  - 全量 vitest **1592 passed / 2 skipped**；`tsc --noEmit`、ESLint 全量、Prettier、`next build`、`check-plan` / `check-icons` / `check-motion` 全过。

### 5.16 回归方案（2026-12-21；验收期每次修完都跑这一套）

**入口**：完整人工验收仍是 5.15 的 M1–M9；本节只管「改了验收反馈后，怎样确认没有把前面修好的东西弄坏」。
**原则**：先有能复现的失败（能写单测就写红先；只有浏览器才能复现的，把人工步骤写死），修完至少过下面三层才算回归完成。**`tsc` 绿不等于回归完成。**

#### 第 1 层：定向自动回归（每个修复点都要有对应断言）

| 回归点 | 住哪 | 守住什么 |
|---|---|---|
| 审批卡 / 提问卡不被旧快照重放 | `app/api/chat/_lib/run-hub/index.test.ts`（11 条） | 挂起表删掉后：新快照、新订阅首帧、侧栏 phase 都不再等待；已连着的订阅者在下一帧前收到**一次**去卡快照，后续不重复发 |
| 审批真的结束时会清理挂起项 | `app/api/chat/_pipeline/approval/pending/index.test.ts`（4 条） | 允许 / 拒绝 / 超时 / 取消四条路径都会删挂起项与定时器 |
| 审批决策没有因会话化回退 | `app/api/chat/_pipeline/approval/index.test.ts`（36 条） | suggest 写操作仍问；bypass 放行但越界仍 block；never 拒绝；secret 永不问 |
| 审批模式按会话隔离 | `lib/approval-mode/index.test.ts`（2 条） | 改 A 不影响 B；同一会话可以切回 |
| 帧折叠没有丢旧语义 | `app/lib/run-fold/index.test.ts`（29 条） | `tool_permission_request` 写卡；`done` 清卡；结束态与历史恢复语义不变 |
| 历史页 + 草稿拼接 / 翻页 / 缓存 / 轮询 / 状态点 / URL | `app/lib/run-compose/index.test.ts`、`app/lib/history-cache/index.test.ts`、`app/lib/running-poll/index.test.ts`、`app/lib/session-dot/index.test.ts`、`app/lib/session-url/index.test.ts`、`lib/session/read/index.test.ts` | 翻页不重不漏、水位线拼接、LRU、未读点、URL 恢复、会话读取层 |

定向命令（本轮实测 **11 个文件 / 143 条全过**）：

```powershell
node node_modules/vitest/vitest.mjs run app/api/chat/_lib/run-hub/index.test.ts app/lib/run-fold/index.test.ts lib/approval-mode/index.test.ts app/api/chat/_pipeline/approval/index.test.ts app/api/chat/_pipeline/approval/pending/index.test.ts app/lib/run-compose/index.test.ts app/lib/history-cache/index.test.ts app/lib/running-poll/index.test.ts app/lib/session-dot/index.test.ts app/lib/session-url/index.test.ts lib/session/read/index.test.ts
```

#### 第 2 层：全量自动闸门（任何一行红了都不算完）

| 命令 | 本轮基线 |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit` | exit 0 |
| `node node_modules/vitest/vitest.mjs run` | **1592 passed / 2 skipped**（116 passed / 1 skipped 文件） |
| `pnpm lint` | exit 0（DSH 里 pnpm 版本不匹配时用 `C:\Users\25082\AppData\Local\pnpm\pnpm.CMD lint`） |
| `pnpm format:check` | exit 0 |
| `node node_modules/next/dist/bin/next build` | exit 0 |
| `node scripts/check-plan.mjs` · `check-icons.mjs` · `check-motion.mjs` | 全 exit 0 |
| `git diff --check` | exit 0 |

#### 第 3 层：浏览器 / 黑盒行为回归（不能只靠单测的部分）

| # | 场景 | 操作 | 通过标准 |
|---|---|---|---|
| R1 | 切会话滚动位置 | 打开 `s_accept_long`，先滚到最顶触发翻页，再切到 `s_accept_short`，再切回 `s_accept_long` | 回来直接停在最新消息底部，不是顶部；旧页没有串进来 |
| R2 | 审批卡不重放 | 在 `s_accept_fresh` 发「请帮我写一段笔记」→ 允许 → **run 还没结束时**切走再切回 | 旧审批卡不再出现；run 继续到 `done`；最终回答只出现一次 |
| R3 | 另一标签页已审批 | 同一会话开两个标签页，A 标签页点「允许」，B 标签页不点 | B 的审批卡在 run 继续时消失，不用等 `done`；后续消息继续显示 |
| R4 | 审批模式按会话隔离 | A 选 YOLO，切到 B 保持「建议」，B 发同一句写笔记应先弹审批；切回 A 发同一句应不弹；B 改「禁止」不影响 A；刷新 A 仍保留 | 显示与生效都随会话走，互不串；服务重启后回默认（当前仍是内存态） |
| R5 | 普通发送 / 停止回归 | `s_accept_short` 发「你好」；再发「请列出工作区文件」并尽快点停止 | 正常回复 / 统计更新；停止后回可发送状态，无红色失败横幅，历史不重复 |

**已有临时黑盒脚本（仅本机证据，不入库、长期会失效）**：

- `C:\Users\25082\AppData\Local\Temp\statve-c27-accept\accept-func.mjs`：5 项（分页拼回、idle、写笔记断连重连 + 409、stop、普通 run）。
- 同目录 `verify-clearing.mjs`：被动订阅者 + 另一 HTTP 客户端代审批，断言下一帧先去卡、不是等 `done`。
- 同目录 `gen-accept.mjs`：重建 4 条夹具会话（`s_accept_long / short / fresh / other`）。
- 跑法：隔离 `STATVE_HOME=C:\Users\25082\AppData\Local\Temp\statve-c27-accept\home` + `MOCK_MODE=true` 起构建后的 `next start -p 3100`，再 `node` 上述脚本。
- **这些脚本不是长期回归套件**：它们依赖临时数据根与污染夹具。长期门槛是第 1、2 层；浏览器项靠上面的 R1–R5 人眼复测（完整验收 M1–M9 见 5.15）。

**明确的非范围**（用户 2026-12-21 定）：

- 侧栏按最近活跃自动重排导致切换时行位置变化——**pass，不改**，不列回归项。对话内容没有串；当前按 `updatedAt` 排序的行为保留。
- C116（审批模式落盘持久化）未开工，不属于 C27/C115 本轮回归。
- 目标低配机、真实断网、`1b` 重复全文扫描复用仍未做，沿用 5.14/5.15 的已知限制。

### 5.17 终态（2026-12-21）

| 项 | 终态 | 依据 / 明确不做的理由 |
|---|---|---|
| C27 | **完成**（含并入的 B11） | 刷新接回同进程活跃 run、侧栏轮询、重连退避、URL、写保护与验收反馈修复均已落地；用户 2026-12-21 验收后回复「我暂时没测出问题」。低配目标机与真实断网 UI 未实跑，属已知限制，不声称已证。 |
| C115 | **完成**（本轮主目标） | 会话读取层、尾页分页/游标、轻读数、会话存储异步加载、前端滚动补偿与读数占位均已落地。`1b` 中「同一请求内复用重复全扫结果」**明确不做**：本轮先把同步加载改成让出事件循环；重复全扫需先实测哪些路径真的贵、哪些还在请求内，未测出前不凭猜做缓存，留作后续性能项。 |
| B11 | **完成（已并入 C27）** | 同一会话第二条 POST 返回 409；不同会话可并行；写操作按目标会话保护，已由 RunHub 与相关路由测试覆盖。 |

交付提交：`b9c5710`（设计/实施/验收文档）→ `c4db95c`（C115 读取层与轻接口）→ `8995fb8`（C115 异步加载）→ `95b4228`（C115 前端分页与读数占位）→ `281d615`（C27 RunHub 后端）→ `f650167`（C27 客户端与按会话审批模式）；本过程日志由紧随其后的 docs 提交补入。分支 `feat/c27-run-reconnect`，本批不 push（用户未说「推」）。

### 5.18 后续修复（2026-12-30）：新会话第一条消息顶部出现「已到开头」

- **现象**：新建会话并发送第一条消息后，转录稿顶部显示「已到开头」。
- **根因**：`app/components/transcript-pane/index.tsx` 的 `atHistoryStart` 把 `olderCursor === null` 当成「到了历史开头」，但这个字段同时也代表「还没加载过历史 / 只有一页」；新会话从未向前翻页（`olderLoadedSeq` 为 0），却因为本轮草稿让 `turns.length > 0` 命中了条件。
- **修复**：抽出纯判定 `historyStartVisible`，在原有条件上要求 `olderLoadedSeq > 0`（真的成功向前置入过至少一页）。新会话和只有一页的短会话不再显示「已到开头」；长会话滚到顶、真的翻完更早的页后，原来的「已到开头」不变。
- **验证**：新增 `app/components/transcript-pane/index.test.tsx` 3 条 jsdom 用例（新会话不显示 / 真的翻过页到开头才显示 / 还有更早的页或正在加载不显示）；`tsc --noEmit` 与全量 ESLint 通过；全量 vitest **146 个文件（145 passed / 1 skipped）、2042 条（2040 passed / 2 skipped）**。

### 5.19 后续修复（2026-12-30）：「发起会话页面没有变化，刷新后才出现 AI 的回答」

- **现象**：用户在会话里发送第一条消息后，页面仍停在空态（品牌行 + 输入台），输入框清空、发送按钮变回灰色箭头、看不到任何消息；服务端会话日志里这一轮已经正常跑完并写入了用户消息和回答。手动刷新页面后答案才出现。新会话和旧空会话各复现过一次。
- **根因（三个环节叠加，工作区实测复现）**：
  1. **切会话时旧历史请求误删新会话的桶**：`syncHistoryCache` 在一条会话的历史页落桶后做「不在 historyCache 里的桶就删掉」的回收；但一个会话的桶由 `hydrate` 先建、历史页返回后才进缓存。若上一条会话 A 的历史请求在用户切到新会话 B 之后才返回，A 的 `syncHistoryCache(A)` 会把刚建出来、还没进缓存的 B 的桶当「旧桶」删掉。新会话的 `hydrate` 返回时 `runs[B]` 已经不在 → 直接丢弃结果，于是 B 永远没有桶。
  2. **历史 LRU 把「正在看的会话」认错了**：`historyCache.set(..., sessionId)` 传的是「正在同步的那条会话」，不是用户正在看的会话（晚到的 A 让缓存以为 A 是当前）；在缓存超过 4 条时还可能把真正在看的会话挤出去。
  3. **`startRun` 默认桶一定存在**：建桶用 `replaceRun`，而它对不存在的桶是空操作。桶没了以后，发送仍会 POST `/api/chat`、服务端照跑，但客户端 `loading` 不置位、所有帧都因为 `runs[sessionId]` 不存在被丢弃；`finally` 也找不到桶。页面没有错误横幅、没有转圈，停在空态——与用户看到的现象逐项一致。
- **修复**（`app/lib/run-store/index.ts`，原 `app/lib/run-store.ts` 按 AGENTS 6.5 移入同目录好放单测）：
  - 新增 `viewingSessionId`：`attachLiveStream` 时登记当前在看的会话、`detachLiveStream` 时清掉；`syncHistoryCache` 的 LRU 保护与回收都认它（不再认晚到的同步入参）。
  - `syncHistoryCache` 回收时跳过仍在 `historyLoading` 或 `loading` 的桶（刚建出来、还没进缓存的桶不再被误删）。
  - `startRun` 改为**无条件建/更新桶**（`freshRun(prev) + loading: true`），桶缺失时也能起跑并接收帧；这是对前两条的兜底。
- **验证**：新增 `app/lib/run-store/index.test.ts` 2 条用例：① 延迟 A 的历史、再打开 B，A 晚到的响应不得删 B 的桶，且随后 `startRun("B")` 的消息能落到画面；② 桶不存在时 `startRun("ghost")` 也必须自建桶、不能静默丢 run。两条在修复前 ① 确实复现（`after hydrate: B=false`；`after send: exists=false`），修复后都通过。
- **回归**：`tsc --noEmit` exit 0、全量 ESLint exit 0；全量 vitest 与 `check-*` 通过（当次全量输出：**147 个文件（146 passed / 1 skipped）、2051 条（2049 passed / 2 skipped）**；此时工作区还带着另一批未提交的 C161/C162 改动，数字包含它们）。

### 5.20 后续修复（2026-12-30）：切换会话加载慢 —— 倒读超长行是平方级

- **现象**：用户反馈「切换会话的时候加载有点慢」。实测（dev server，`GET /api/chat/messages` 尾页）**66 个会话里 65 个是几十毫秒（中位 32ms、p90 50ms），只有 `s_2026-12-29T08-51-22-809Z_6851k8` 要 2504ms**；切到它时 `GET /api/chat/approval-mode` 还要 1.2s。**与 5.18 / 5.19 的存桶改动无关**（那两处只动桶的建 / 留 / 删，不碰历史读取）。
- **根因（两个）**：
  1. **`linesBackward` 对超长单行是 O(n²)**：它从文件尾按 64KB 块倒读，旧实现每读一块就把「本块 + 已读到的残行」`Buffer.concat` 成整行并从头重扫；碰到横跨上百块的超长行时，耗时随行长度平方增长。现场会话里有一条 `list_files` 的 `toolResult`（**7.48MB、单行**，C161 之前无上限写进去的），所以只有它慢。
  2. **审批模式 GET 每次切会话都全量载入会话**：`GET /api/chat/approval-mode` 用 `createSessionStore` 建整份 `JsonlSessionStore`，把 7.5MB 日志全部读进来；而这里只需要最新的 settings 快照。
- **修复**：
  - `lib/session/read/backward/index.ts`（原 `backward.ts`，按 AGENTS 6.5 移入同目录好放单测）：倒读时把跨块的残行**按块入列，整行读完才拼一次**，每块只扫描自己那一块；整行仍只 `toString + JSON.parse` 一次。历史尾页、`readLatestApprovalState`、`readLatestSessionModel` 共用它，一起受益。
  - `app/api/chat/approval-mode/route.ts`：GET 改成用 `readLatestApprovalState(location.logPath)` 从尾部现读最新 settings，不再建整份 store（与运行中工具调用前读设置走同一条轻读路径）。
- **验证**：
  - 新增 `lib/session/read/backward/index.test.ts` 3 条：跨多块长行的文本 / 偏移 / 字节数正确、按游标倒读不含游标行、**8MB 单行 < 1s**（旧实现同机 7.5MB 行实测 2.5s）。
  - 实测（dev server、同一文件）：`GET /api/chat/messages` 尾页 2504ms → **约 200ms**；`GET /api/chat/approval-mode` 1192–1353ms → **约 200–340ms**；普通会话仍 ~32ms（中位）。
  - `tsc --noEmit` exit 0、全量 ESLint exit 0、`check-icons` / `check-motion` / `check-plan` 通过；全量 vitest **148 个文件（147 passed / 1 skipped）、2054 条（2052 passed / 2 skipped）**。另：全量并发下有一次无关用例超时（`app/api/repos/_lib/git`）与一次 `lib/models/pi-ai-model` 断言失败，各自单独跑通过、随后重跑全量通过，判为并行负载下的既有不确定性，不是本次改动引入。
- **仍未处理**：旧会话里的 7.5MB 行还在（C161 只限制以后新写入的工具输出）；如果在这个会话点「加载更早」翻到那条消息本身，接口仍会把 7.5MB 的 JSON 返回前端（`pageIsFull` 在空页时允许一条超大消息），届时传输 / 渲染仍可能卡，另案再定（截断占位或历史压缩）。

---

## 补记（2026-12-31，C165）：N5 / N8 修订 —— 会话状态按 id 各自保留

> 上文的 **N5** 与 **N8**（「只保留当前会话的实时副本，切走退订 / 丢草稿；历史页只留最近 4 个会话的 LRU 缓存」）是 2026-12-20 的决策。本节记录它们被 C165 修订；旧文保留，不改写当时的判断。完整设计、影响分析与实施记录在 `doc/plan/session-state-per-id.md`。

- **为什么修订**：随后多次竞态（`4e7e339`、历史 LRU 认错当前会话、2026-12-30 的新建 / 切换 / 连点残留）都来自「切换 = 拆旧状态 + 重建」。用户 2026-12-30 指出「自从我们只保留当前切换会话的缓存 竞态问题就特别的多」，2026-12-31 选定甲方案并说「开始实施吧」。
- **新规则（C165）**：
  - `runs[sessionId]` 会话桶本身就是唯一状态与历史缓存；切换只改「当前看哪只桶」（`useSessions.showCurrent` → `noteViewingSession`），**不清空桶、不断开 A 的流、不删桶**。正在跑的会话切走后继续收帧（默认口径）；同一会话只留一条流（`startRun` 先 abort 同会话旧流）。
  - `HistoryCache`（`app/lib/history-cache/`）退休：不再保存第二份历史、不再按缓存成员删别人的桶。淘汰策略抽成纯函数 `app/lib/run-bucket-lru/`：只淘汰「空闲且非当前」的整只桶；`loading` / `historyLoading` / `commandRunning` / `pendingApproval` / `pendingAsk` / 本轮草稿 / 重连中都不算空闲；当前永不被淘汰。上限沿用 4 会话 / 8MB 历史页，活跃桶可以超上限。
  - `viewingSessionId` 只用于 LRU 保护（`showCurrent` 同步写）；不再参与「异步结果能不能落地」的判断。同一会话内的 `historySeq` / `readoutSeq` 仍保留；`deletedSessions` 仍保留（删除后迟到结果不能复活桶）。
  - 切换 / 重连到空闲会话时不再无条件重拉历史（`resolveIdleAttach` 只处理本地还在 loading 却收到 idle 的情况）；「切回已取过的会话不重取」由此成立。
  - 第二批 UI 数据也按会话：ModelPicker 缓存（`use-model-picker-cache.ts`）、`sessions` 内有快照即不再 GET 的 `useApprovalMode`（每会话 revision）、按会话 + 全局 epoch 的 `useCommandMenu`、带 `forId` 不串会话的 `useTraces`。
- **落地的测试与验收**：`app/lib/run-bucket-lru/index.test.ts`（17 条）取代已删除的 `app/lib/history-cache/index.test.ts` 的 LRU 语义；`run-store` 测试扩到 8 条（后台收帧、切回不重拉、同会话单流、LRU 淘汰与重拉等）；`use-sessions` / `useApprovalMode` / `useCommandMenu` / `useTraces` / `ModelPicker` 共 40 条相关测试；全量 vitest 158 files（157 passed / 1 skipped）、2143 条通过（2 skipped）；`tsc` / 全量 ESLint / 改动文件 Prettier / `check-plan` / `check-icons` / `check-motion` 通过。浏览器探针（A↔B 切换）：切回 A 时 models / commands / approval-mode / messages 四类重复请求均为 0，run 流重连 +1。
- **未做**：多 run 并发后台收帧的 CPU / 内存实测（无硬阈值）；真实模型会话的多会话并行手验。真机若感到后台收帧开销明显，可按备选改为「切走只退订、桶保留」，正确性不受影响。
