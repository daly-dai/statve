# C95 / C99 / C100 · MCP 失败面加固（拆批方案）

> **这是「定案」阶段的文件**（`AGENTS.md` 第 10 条 ③）。**状态在 `PLAN.md` 需求池那一格 —— 本文件不写状态。**
> **素材来源**：`PLAN.md` 池子 C95 行（9 条原文照搬，见本文件第四节存档）· `doc/plan/c1-mcp.md` 的「7.7 整体过一遍：17 条根决定」（2026-12-08 三份只读审计）· 2026-12-10 读代码实测。
> ⚠️ **只搬事实，不发明方案**：下面每一格"病根"都要能指回 7.7 的 D 编号或一条 file:line；指不回的写进第六节「缺什么才能定案」。
> ⛔ **平台范围（2026-12-11 用户拍板，先看这条）**：**本项目暂时只考虑 Windows，不考虑 macOS / Linux。** ⇒ `C100`（③ 非 Windows 进程树）**延后，而且不是「等一台机器」**，是排在平台范围之外（详见 3.3）。别把「反正没做」当成「忘了做」。

## 一、需求（池子行原文要点）

**C95 原行**：「**MCP 失败面加固**（9 条，一次收口）：① 调用不响应取消 …… ⑨ MCP 四类连接事件只 `console.log`，不进轨迹」。

**本次要解决的是那个「一次收口」**：2026-12-10 读代码后判定 9 条不该一批做 —— 其中 4 条是"单模块内、无需新决定"，4 条各含**一个必须先拍板的语义**，1 条在 Windows 开发机上**无法验收**。混在一批会让前四条被后五条挂住。

**拆法（用户 2026-12-10 定「开始拆两批」）**：

| 项 | 内容 | 为什么是一批 |
|---|---|---|
| **C95（收窄为第一批）** | ④⑥⑦⑨ | 全部单模块内、纯 node 可测、**不需要任何新语义决定** |
| **C99（新建 · 第二批）** | ①②⑤⑧ | 每条各含一个要拍板的语义（取消 / 标注 / 生命周期 / 超时层级） |
| **C100（新建 · 挪出）** | ③ | **验收依赖非 Windows 机器**，挂在批内会让本项永远关不了门 |

## 二、依据（一手来源，逐条）

| 事实 | 出处 |
|---|---|
| 9 条的来源 = 三份只读审计（代码面 / 文档对账 / 失败面），当天逐层 grilling | `doc/plan/c1-mcp.md` 的 7.7 |
| ①②③ 是当天单独拍的 **D6 / D7 / D8**；④–⑨ 来自失败面审计 | `PLAN.md` 池子 C95 依据格 + c1-mcp 7.7 的 D6–D8 |
| **⚠️ 审计本身会出错**：P0 三条里「未处理拒绝」是**误报**（用例没改一行代码就是绿的，`Promise.race` 会给每个输入挂 handler） | c1-mcp 7.8 的 P0-1 行。原话教训：**「审计报告也只是线索，动手前先写用例验一遍」** |
| 「瓶颈是**销号**，不是发现」：12 个缺陷里 6 个文档早就记着 | c1-mcp 7.7 病根表第一行 |
| 施工顺序里 C95 ①–⑨ 本来就规划成独立分支 `feat/mcp-hardening` | c1-mcp 7.7 施工顺序表第 3 行 |
| ③ 的既定设计：`detached: true` 拿进程组 + `process.kill(-pid)` | c1-mcp 7.7 的 D8 |
| ① 的既定设计：取消即「不再等」；stdio 顺手杀进程、HTTP abort 请求；**远端不可撤销要写进能力声明** | c1-mcp 7.7 的 D6 |
| ② 的既定设计：长度上限 + 「来自外部 server」标注（与工具结果同一条纪律） | c1-mcp 7.7 的 D7 |
| ⑨ 与 D14 的分工：D14 只管「dev 终端一行」，**进轨迹归 C95 ⑨** | c1-mcp 7.7 的 D14 + 1058 行 |

### 2.1 代码面实测（2026-12-10，本文件的每条落点都由这几行撑着）

| 发现 | file:line |
|---|---|
| MCP 事件**早就是结构化对象**，只是落地只有 `console.log`：`kind: "connected" \| "failed" \| "disconnected" \| "tools-changed"` | `lib/mcp/manager/index.ts:125`（四处 emit 在 344 / 351 / 361 / 374） |
| 订阅点现成：`createMcpHost({ onEvent })` 已在打日志 | `lib/mcp/runtime/index.ts:562-563` |
| `TraceRecorder.record(event)` **只收 `AgentEvent`**，另有 `private appendLine(obj: unknown)` 可写任意行 | `lib/trace/index.ts:140` / `:172` |
| **MCP 调用链里没有 `signal`**：三个文件（`lib/mcp/tools/index.ts`、`manager/stdio`、`manager/http`）搜 `signal` 命中数 = **0** | 2026-12-10 grep 实测 |
| 已有 `withTimeout(timeoutMs, …)` 用 `Promise.race` 兜握手 —— **① 可复用这个形状** | `lib/mcp/manager/stdio/index.ts:46-76` |
| 进程树硬杀只有 Windows 分支，非 win32 直接 `return false` | `lib/mcp/manager/stdio/index.ts:319`（注释在 308） |
| **⑧ 的「最坏 180s」= 三个 60s 串起来**：调用 60s + 握手 60s + 重连一遍 | `lib/mcp/manager/index.ts:252`（`callTimeoutMs = 60_000`）+ `stdio/index.ts:46`（`CLIENT_INFO_HANDSHAKE_TIMEOUT_MS = 60_000`） |
| ~~`lastError` 有两处进模型上下文~~ → **复核改判：三处**（见下面第 3 行那条）。原数漏了 `callTool` 未 ready 这条 | 初稿只记了 `lib/mcp/status/index.ts:212` 与 `lib/tools/mcp-connect/index.ts:138` |
| `lastError` 的**产生点只有 2 处赋值、且都在同一个文件**：`manager/index.ts:359`（`messageOf(error)`）与 `:373`（`handleClosed` 的 reason）；`:334` 是成功后的重置 ⇒ **洗在产生点只需要一个收敛处** | 2026-12-10 复核 |
| **⑦ 的第三个模型出口**（本文件初稿漏的那条、也是最常触发的）：`callTool` 在没连上时把 `lastError` 拼进 `error`，再由 `tools/index.ts:152-155` 原样 `throw` ⇒ 引擎包成 `isError` 的工具结果回给模型 | `lib/mcp/manager/index.ts:500-506` |
| `renderMcpStatus` 是 `/mcp` 命令与 `mcp_status` 工具**共用的一份文字**（"两个调用方都必须走它"）⇒ **出口侧分不出"给人看"和"给模型看"** | `lib/mcp/status/index.ts:79` |
| **`dispose()` 不 emit，但在飞连接失败后照样 emit**：`catch` 里**没有 `disposed` 判断**，而 `connected`（`:328`）与 `handleClosed`（`:371`）两条都有 ⇒ 旧宿主的回调会写进新宿主的文件 | `lib/mcp/manager/index.ts:548-558` / `:357-364` |
| ⑥ 的重复键**在解析层就消失了**：实测 `JSON.parse('{"a":1,"a":2}')` → `{"a":2}`（带 reviver 也只能看到幸存值）⇒ 解析后的"唯一性自检"永远不响 | `lib/mcp/config/index.ts:137`（唯一一次 `JSON.parse`）+ 2026-12-10 node 实测 |
| 现有写入路径 `lib/mcp/config-write/` **只改 `enabled` 键、不新建条目** ⇒ 重名的真入口只剩 C92 表单（未开始） | 2026-12-10 复核 |
| **⑨ 的看侧是页面改动**：`app/components/trace-viewer/index.tsx` 270 行 + `index.module.css` 434 行 ⇒ 触发 `AGENTS.md` 11.8 的"先出 HTML demo"硬规则 | 2026-12-10 实测行数 |
| `slotWaiters` / `disposed` 那片异步协调在 658 行的大文件里 | `lib/mcp/manager/index.ts:268-283` |
| 改名/别名合法形状已有单测钉着；**同名的两台是解析阶段丢的**（不在 naming） | `lib/mcp/naming/index.ts` 全文 103 行 + 不变量注释 18-22 |
| **C95 的详案格原先写「待写」，且原先没有 `doc/plan/c95-*.md`** —— 本文件是新建 | 2026-12-10 `ls doc/plan \| grep c95` 无命中 |

## 三、详细设计

### 3.0 批间原则（三条，来自上面的依据）

1. **每条先"证实"再动手**：写一条红用例复现审计描述的现象。跑不出红 ⇒ 判**误报**、记进本文件、**不修**（依据：7.8 的 P0-1 教训）。
2. **每条三格销号**：`通过 / 不适用+理由 / 已修复+commit`，不许留 `—`（依据：7.7「瓶颈是销号」+ `AGENTS.md` 10 条③收尾必做）。
3. **一批一分支**（`AGENTS.md` 9.5）：`feat/c95-mcp-fail-surface`（第一批）· `feat/c99-mcp-semantics`（第二批）· ③ 随跨平台阶段另开。

### 3.1 C95 · 第一批（④⑥⑦⑨）

#### ④ 握手报错那条路不杀进程树

- **✅ 已证实为真缺陷（2026-12-10 复核，非误报）**：超时那条路**有**清理 —— `connectWithTimeout` 的第三个参数就是清理回调，里面 `await killProcessTree(transport.pid)`（`stdio/index.ts:150-159`，注释还专门写着"否则宿主上会留一个起来了但没人管的孤儿进程"）；而 **`catch` 那条只 `client.close()`、没有 `killProcessTree`**（`:161-175`，注释写着"握手失败也要把进程收干净"，**但代码没收到**）。⇒ "握手报错留孤儿"成立。
- **⚠️ 判据要改（原方案错了）**：本文件初稿写"注入假 `killTree` 计数"。但 `killProcessTree` 是**模块内直接调用的导出函数，现在没有任何能塞替身进去的边界**（seam = 能让测试塞进替身的那个边界）。**硬造一个只为测试存在的注入点，正是 `AGENTS.md` §10.8 判过的那种"一个 adapter = 假设的 seam"** —— 为了测试给产品加一层没有真实消费者的抽象，不划算。
- **改判据（实现时又改了一次，原因见下）**：同文件已有的 `killProcessTree` 用例**就是走真进程**的，④ 同理。但**现成夹具都不对这个场景**：`fixture-bad-server.mjs` 的 `initialize` 是**正常回**的（它只在 `tools/call` 返回畸形结果），`fixture-stall-server.mjs` 走的是**超时**那条（本来就有清理）⇒ 新造 `fixture-handshake-error.mjs`：**起得来 + 先 spawn 一个孙进程 + 对 `initialize` 回 JSON-RPC error**。
- **断言看孙进程、不看直接子进程**：官方 `close()` 会对直接子进程 `SIGTERM`/`SIGKILL`（`stdio.mjs:181-205`）—— 修不修它都会死，那种断言**在修之前也是绿的**，测不出这个 bug；而 `npx` 链漏的正是**后代**。孙进程 pid 从**失败文本第三段**（server stderr）里取，走真实管道（11.5 ② 夹具纪律）。
- **⚠️ 落点（初稿写的"补一行 `killProcessTree`"是错的，已实测）**：握手**报错**时官方 `Client` 会先在 `_legacyHandshake` 的 catch 里 `this.close()`、再把错误抛出来（`client/dist/public-*.mjs:2998-3000`），而 `close()` 第一步就把 `_process` 置空 ⇒ 到我们的 `catch` 时 `transport.pid` 已是 `null`，`killProcessTree(null)` 直接 `return false`。**按初稿修（catch 里补一行）当场被新用例打红** —— 用例救了一次假修复。
- **真落点**：新增 `PidRememberingTransport extends StdioClientTransport`，在 `start()` 落定（子进程已 spawn）时把 pid 抄进 `lastPid`；`catch` 与 `connectWithTimeout` 的超时回调都改用 `killProcessTree(transport.lastPid)`。
- **量级（改判）**：**小**（一个 12 行子类 + 两处调用 + 一条真进程用例 + 一个夹具），不是初稿的"很小，一行" —— 初稿漏了"**SDK 会抢在失败前关掉传输层**"这条事实。

#### ⑥ 重名 server 静默丢一台

- **✅ 实测已定（2026-12-10）：审计描述的入口不可达，且"解析后自检"这条护栏永远不响。**
  - `mcp.json` 是一个**对象**、两台 server 用名字当键。解析走一次 `JSON.parse(text)`（`lib/mcp/config/index.ts:137`）。**重复键在 `JSON.parse` 那一刻就合并了** —— 实测 `JSON.parse('{"a":1,"a":2}')` 得 `{"a":2}`，带 reviver（`JSON.parse` 的逐键回调）也只能看到幸存的那个值。
  - ⇒ 之后的 `Object.entries(raw)`（`:165`）**永远拿不到两个同名** ⇒ 本文件初稿说的"解析后加别名唯一性自检"**是个永远不响的护栏**。要真检测，只能**扫原文文本**（自己在字符串层找重复键）—— 成本从"很小"变成"中"，且是在跟 JSON 解析器抢活。
  - **真入口已核**：配置页的添加表单（**C92 未开始**）；现成的写入路径 `lib/mcp/config-write/` 只改 `enabled` 键、**不新建条目** ⇒ 目前没有任何一条路能造出重名。
- **本条收缩为两件事（不写"修复"，写清楚为什么没有代码）**：
  1. **记一条已知限制**：手写 `mcp.json` 时两个同名 = JSON 静默丢一台、**我们不可检测**。落在本文件 + `doc/使用-MCP接入.md`（用户向文档）各一行。
     - **已落（2026-12-10）**：`doc/使用-MCP接入.md` 的「已知问题」第 7 条写明"JSON 重复键在解析时合并、看不见被丢的那台"，并注明"重名真会发生的地方是 `C92` 表单"。
     - ⚠️ **欠一笔（收尾时做）**：池子 `C92` 那格加一句"重名要提示"（`PLAN.md` 在 `main` 上改，不混进本分支的功能 commit）。
  2. **护栏交给 C92 的写入路径**：表单那侧"名字已占用就提示"，那才是重名真能发生的地方。
- **验收里如实写**：`审计原描述的入口不可达`（对齐 7.8 P0-1 那次"误报也记进文档"的先例 —— **销号不等于修好**）。
- **量级**：**代码 0 行**（两条文档 + 一行池子引用）。

#### ⑦ `lastError` 无上限、无脱敏就进模型上下文

- **⚠️ 2026-12-10 复核推翻原设计两处**（原方案"选乙 · 在出口洗"不成立）：

  **（一）模型可见出口是 3 个，不是 2 个。** 本文件初稿只数了 `status/index.ts:212` 和 `tools/mcp-connect/index.ts:138`，漏了**最常触发的那一个**：
  | # | 出口 | file:line | 什么时候响 |
  |---|---|---|---|
  | 1 | `renderMcpStatus` 拼"上次失败" | `lib/mcp/status/index.ts:212` | `/mcp` 命令与 `mcp_status` 工具**共用**（`status/index.ts:79` 注释钉着"两个调用方都必须走它"） |
  | 2 | `mcp_connect` 拼"server 那边报的" | `lib/tools/mcp-connect/index.ts:138` | 手动强制连接失败 |
  | 3 | **`callTool` 在没连上时把 `lastError` 拼进 error** | `lib/mcp/manager/index.ts:500-506` → `lib/mcp/tools/index.ts:152-155` 原样 `throw` ⇒ 引擎包成 `isError` 的工具结果回给模型 | **调用一把 MCP 工具而它没连上 —— 日常最常见的一条** |

  **（二）⑦ 选"乙"与 ⑨ 直接冲突（这是本条最实的问题）。** `emit({ kind:"failed", detail: runtime.lastError })`（`manager/index.ts:359-364`）会把**未脱敏的原文**当事件 detail 发出去，而 ⑨ 恰好要把这个 detail **持久化进 `<数据根>/mcp-events.jsonl` 并在轨迹页展示** ⇒ **⑨ 等于新建一个"落盘 + 给浏览器看"的凭据泄漏面，而只洗两条模型出口的 ⑦ 完全管不到它。**
  乙还有第二条隐性代价：`renderMcpStatus` 是两个调用方共用的一份文字 ⇒ 在出口洗，要么把用户 `/mcp` 的原文一起洗掉（**与"乙保留原文给人排障"这个入选理由自相矛盾**），要么拆掉这份共用。

- **✅ 改选「甲 · 在产生点洗」**，理由恰好是被上面两条推翻的：
  - 产生点只有 **2 处赋值、且都在同一个文件**：`manager/index.ts:359`（`messageOf(error)`）与 `:373`（`handleClosed` 的 reason；`:334` 是成功后的重置）。**一个收敛点管住全部三个模型出口 + 事件 detail + 落盘行**，不需要"出口清单"这种会随出口增加而失控的机制（乙的成本随出口数上升，而 ⑨ 正是要加出口的那一条）。
  - 排障价值没有丢：洗之后的文本仍然含 `ENOENT` / HTTP 状态码 / server 名这些**定位需要的东西**；而 `runtime/index.ts:563` 那行 `console.log` 保留在 `emit` 处（那是 dev 终端，不是模型上下文、也不进持久化）。
  - ⚠️ **被放弃的那一半要写明白**：甲意味着**人看到的 `/mcp` 里也是洗过的文本**，"原始 stderr 尾巴"这种细节会没。判据：**要留原文，就得给 runtime 加一个 `lastErrorRaw` 字段 —— 而那个字段早晚会被下一次"顺手显示出来"泄漏给模型。** 单值 + 一处洗，是更稳的形状。
- **sanitizer 三件事**：① 长度上限（数值放 `lib/config/`，与既有超时常量同处）② URL 里的凭据段替换（basic auth `user:pass@`、query 里的 `key=` / `token=`）③ 多行压成 N 行。
- **夹具纪律（`AGENTS.md` 11.5 ②）**：脱敏用例的输入**必须是真错误串的形状**，不许手拼"我以为的报错"。来源优先级：c1-mcp 7.7 审计当时的日志 → 没有就用真 server 现造一次（故意填错 key 连 HTTP 传输 / 故意配一个不存在的 `command` 拿 ENOENT），并把这条来源写进用例注释。
- **量级**：小-中（比乙**更小**：一个 sanitizer + 两处赋值点调用；大头仍在脱敏形态枚举与夹具真实性）。
- **✅ 已落（2026-12-10）**：新增 `lib/mcp/error-sanitize/`（实现与单测同目录）—— 上限 **800 字符 / 6 行**（保头弃尾）、URL 凭据段 / query 凭据 / `Authorization:` 三类替换、**幂等**（出口再洗一遍不变形）。两处赋值点（`manager/index.ts` 的 `connectOnce` catch 与 `handleClosed`）都过它 ⇒ **三个模型出口自动受益**，不需要"出口清单"。
  - ⚠️ **与初稿的一处偏离**：长度上限**没放 `lib/config`**。那里是"会话 / 数据根"这一层的配置；而这个数是 **MCP 错误文本的形态参数**，和 `callTimeoutMs`（manager）、握手超时（stdio）同族 —— 都住在用它的模块里，改它们的人看得见彼此。
  - 用例：`error-sanitize/index.test.ts` **5 条**（每个样本的来源写在文件头：真 `execFile` 失败串 / 本机真 HTTP **401 响应体** / 我们自己产出的三段失败文本）+ `manager/index.test.ts` 的「⑦ 三个出口都拿不到凭据」**1 条**（同一字段喂三处，出口③ = 未连上时调工具）。

#### ⑨ MCP 四类连接事件进轨迹

- **病根**：`runtime/index.ts:563` 只有 `console.log`；C94 验收时已经因此改判过一次（"轨迹里能看到第二次 connected"**不成立**，见 `doc/plan/c94-mcp-connect.md` 453 行）。
- **✅ 已拍板（2026-12-10 用户）**：落到能看见的地方，**并且轨迹页新增一类「服务」活动**。
- **⚠️ 拍板过程中翻掉的原方案**：本文件初稿把它写成"甲（给 `AgentEvent` 加一类）/ 乙（往 run 的轨迹文件追加一类条目）"二选一。**两个都不成立**，理由是一条被漏掉的事实：
  > **MCP 的连上 / 掉线经常不属于任何一次 run。** 三个真实来源：① 页面加载的预热（c1-mcp 的 D16，`app/services/mcp` 的 `warmUpMcp()` 在 `layout.tsx` 打一次 `GET /api/mcp/servers`）② 后台自动重试（退避 1→2→4→8→16→30s，`manager` 的 `backoff` 状态机）③ `/reload` 重建宿主（C79）。
  而轨迹文件的形状是「首行 `trace_start` → 中间 `TraceEntry` → 末行 `trace_end`，**一份文件 = 一次 run**」（`lib/trace/index.ts:25` 注释）。把宿主事件塞进 run 文件，等于把不属于任何一轮的事按轮次记账 —— **且甲要动的 `lib/types.ts` 会动摇接缝⑤的不变量**（「事件 = 引擎产出」，而 MCP 宿主不是引擎）。
- **落法（三处，各自单一职责）**：
  | 层 | 落点 | 说明 |
  |---|---|---|
  | 写 | `lib/mcp/runtime/index.ts` 的 `onEvent`（现在只有 `console.log`，:562-563） | 事件形状**已经是结构化的**，零改造收：`kind: "connected" \| "failed" \| "disconnected" \| "tools-changed"`（`manager/index.ts:125`，四处 emit 在 344/351/361/374） |
  | 存 | 新增**宿主级滚动文件** `<数据根>/mcp-events.jsonl`（数据根 = `lib/config/index.ts:117`，与 `mcp.json` 同侧） | **MCP 配置本来就是全局的**（`mcp.json` 在数据根，不在会话目录），所以事件流水也住全局，**不进会话目录**。滚动上限照 `trace_start` 那套「只保证末行完整」的思路定，超限留最近若干行 |
  | 看 | 新增 `app/api/mcp/events` 只读路由 + 轨迹页一节「**服务活动**」 | **不并入 `TraceRecordKind`**（那五类 `user/model/tool/error/signal` 都来自 run 文件，见 `app/lib/trace-steps/index.ts:36`）——它是第二个数据源，做成并列的一节，不是新的一行 |
- **⚠️ 本条最容易写出 bug 的地方（2026-12-10 复核已把判据钉到真路径）**：泄漏**不是**"有人手动 emit 了一条"，而是这条：
  - `dispose()`（`manager/index.ts:548-558`）本身**一条事件都不 emit**；
  - 但**在飞的 `connectOnce` 失败后照样 emit**：`catch` 里 `runtime.lastError = …; emit({kind:"failed", …})`（`:357-364`）**没有 `disposed` 判断**；
  - 对比同文件另两条都判了：`connected` 那条在 `:328` 有 `if (disposed)`、`handleClosed` 在 `:371` 开头有 `|| disposed`。**唯独 failed 这条漏。**
  ⇒ 旧宿主被 `/reload` 重建后，它那一次注定失败的 connect 回来自报"failed"，**写进新宿主的文件**（内容还是旧配置的 server 名，会把人带偏去查一台已经删掉的 server）。
- **因此判据必须是真路径，不是人为 emit**：用例驱动成 —— 让一台 server 的 connect 悬着（现成夹具 `fixture-stall-server.mjs`：`initialize` 不回）→ `dispose()` → 让它失败/超时 → **断言事件文件里没有那行 `failed`**。
- **修法**：与同文件既有写法对齐 —— 在 `:357` 的 `catch` 里加 `disposed` 判断（不发明新机制）。**⚠️ 这与 C99⑤ 相邻但不重叠**：⑤ 要拍的是"dispose 到底等不等在飞的连接做完"（生命周期契约，归 C99）；本条只要"dispose 之后不许再写"，一行守卫，不需要先拍 ⑤。
- **量级**：小-中（写侧三行；存侧一个新模块 + 滚动；看侧一节 UI + 一条只读路由；外加这一行守卫）。
- **✅ 写侧 + 存侧已落（2026-12-10）**：`lib/mcp/event-log/`（追加一行 JSONL + 超 **200 条**滚掉最老的 + 坏行跳过 + 原子重写），`runtime` 的 `onEvent` 里 `console.log` 之后落盘（**落盘失败只打日志，不许让连接失败**）。**disposed 守卫**加在 `manager` 的 `connectOnce` catch —— 用例证明：守卫去掉则红（已按红→绿验证）。
- **⚠️ 看侧形态已由用户拍板（2026-12-10）**：**A 为准**（轨迹页底部「服务活动」账页，跨 run、最近 200 条）+ **B 为补充**（页边批注只贴本 run 窗口内的事件）。原型：已确认的形态基准（文件已于 2026-12-10 清理；**UI 要精良还原当时的形态**，现行基准 = 已落地的 `app/components/service-activity/`）。
- **⚠️ 看侧那一步受 `AGENTS.md` 11.8 约束**（**已按它走完**，2026-12-10）：原型先出（文件已于 2026-12-10 清理）→ 用户拍板 **A 为准** → 才动 `app/`（`d592baa`）。轨迹页现有 `app/components/trace-viewer/index.tsx` **270 行** + `index.module.css` **434 行**，所以这一节做成**独立组件**（`app/components/service-activity/`），只往 viewer 里加 4 行。

### 3.2 C99 · 第二批（①②⑤⑧）—— **已定案（2026-12-10 用户拍板三项）**

> 开工前置：`AGENTS.md` 三格齐（依据 · 详案 · 验收）已齐；分支 `feat/c99-mcp-semantics`。预研事实见 **3.2b**（读代码 / 官方类型，未改行为）。

#### ① 调用响应取消 —— **拍「甲 · 诚实最小」**

- **决定**：取消 = **不再等 + 明确告诉模型"远端可能已经执行"**；不重试、不假装没发生。不引入"server 保证停"的承诺。
- **设计**（一条线三层，全用已有的 `signal` 通道）：
  1. 适配层接线：`lib/mcp/tools/index.ts` 的 `execute` 取 `options.signal` → `manager.callTool(server, name, args, { signal })` → `McpConnection.callTool(name, args, { signal })` → `client.callTool({ name, arguments }, { signal })`（SDK 的 `RequestOptions.signal`）。
  2. `manager` 的 `callWithTimeout` 改写成"超时 / 取消"两条独立路径：① 到达 `callTimeoutMs` ⇒ 现有文案「超过 60s 没回来」② signal abort ⇒ **立即**返回 `已取消（你点了停止）；远端可能已经执行，别假设它没发生`。**删掉**那段"JSON-RPC 没有取消语义"的注释（行为已不再如此）。
  3. 入口前置判断：进入时 `signal.aborted` ⇒ 直接返回取消文案，**不发起调用**。
- **验收**：
  1. 用例：`signal` 中途 abort ⇒ 在 **10ms 内**返回 `ok:false`，文案含「已取消」+「可能已经执行」（用假连接，不真等 60s）。
  2. 用例：进入时已 aborted ⇒ **一次都不调用**底层 `callTool`（假连接计数 = 0）。
  3. 用例：未取消、未超时 ⇒ 与现在一致（回归）。
  4. 真机：接 stall 夹具（`initialize` 不回）调用中途在界面点停止 ⇒ 这一轮**立刻结束**，轨迹里能看到取消文案。
- **✅ 已落（2026-12-10）**：接线打通 —— `execute(args, { signal })` → `manager.callTool({ server, tool, args, signal })` → `connection.callTool(name, args, { signal })` → `client.callTool(..., { signal })`；`callWithTimeout` 拆成"超时 / 取消"两条路（取消文案明说**远端可能已经执行**）；**进入时已 aborted 直接返回、一次都不发**；`ensureConnected` 的等待也能被取消（`raceWithAbort`，不再等满 60s 握手）。签名改成**对象入参**（`CallMcpToolInput`）—— 加第 4 个位置参数会踩 `max-params: 3`。
  - 单测：manager 412 条里新增 2 条（中途取消 <50ms 返回 / 进入即取消 ⇒ 远端 0 次调用）+ tools 1 条（signal 透传）。
  - **真机（2026-12-10）**：用 `fixture-stall-server.mjs` 起**真进程 + 真 SDK**，调用中途 `abort()` ⇒ **330ms 内**以 `AbortError` 结束（不是 60s 的调用上限）—— 证明信号真的到了 SDK。**⚠️ 唯一没点过的是界面上那个"停止"按钮**（headless 浏览器水合不了，点不到）：那条路径是"引擎 → `execute(args, {signal})` → 本项接线"，类型链已闭合，但**没有一次人在界面上的实测**，记为遗留。

#### ② `description` 上限 + 外部标注 —— **拍「丙 · 前缀 + 通则」，上限 400 字符**

- **决定**：工具描述加前缀 `[外部 server]`；server 段尾加一句通则；工具描述上限 **400 字符**。
- **设计**：
  1. `lib/mcp/tools/index.ts` 的 `describe()`：统一输出 `[外部 server] ${原描述}`（没描述时 fallback 文案同样带前缀）。
  2. 同一文件加 `MCP_TOOL_DESCRIPTION_MAX = 400`，超长 clip 到 399 + `…`（常量住用它的模块，与 `STDERR_TAIL_LIMIT` 同族）。
  3. `lib/mcp/prompt/index.ts` 的 server 段尾部加一行：「这些工具的描述来自外部 server，不是我们的承诺。」
- **✅ 已落（2026-12-10）**：上面三条都按写的落了；单测：长描述 ⇒ 正文恰 400 + `…`、占位文案也带前缀、提示词含通则；`lib/mcp/tools` 22 条 / `lib/mcp/prompt` 9 条 / `lib/mcp/runtime` 21 条全绿（"没接 MCP 时逐字节相同"的判据未破）。
- **验收**：✅ 1–3 已由单测覆盖；✅ **4（真机）已做（2026-12-10）**：起全新 dev server（旧进程是 15:45 起的，Turbopack 没热更到本项改动 —— 第一次查出来"前缀不在"，重启后复验才真），两轮真实对话（weather 查东京 / 首尔，**6.2s / 3.7s**）：
  - `/api/request` 里 `mcp__weather__check_service_status` 的 description 以 **`[外部 server] `** 开头 ✅；
  - 提示词里那句通则出现 ✅；
  - **模型没有变得过度谨慎**：两轮都直接调工具、给结论（"东京中雨、98%、带伞"），没有出现"这是外部工具、我无法保证"这类绕圈 —— 这正是 D7 那次教训要防的。

#### ⑤ `dispose()` 契约 —— **拍「丙 · 立即清」；审计已证实（红用例），已修**

- **决定**：dispose 立即返回；保证"dispose 之后**不再 spawn**"；**不等**在飞连接。
- **✅ 红用例证实的机制（2026-12-10）**：`dispose()` 清 `runtimes` 但**不清 `slotWaiters`** ⇒ 在飞那台完成后 `releaseSlot()` 会 `shift()` 唤醒**排队者** ⇒ 它继续走 `ensureConnected → connectOnce → connect()`，**在宿主已关之后又 spawn 一次**。用例：两台 server + `maxParallelConnects: 1`，`connectCalls` 从 1 变成 2（红）。
- **修法（已落）**：① `dispose()` 里 `slotWaiters.length = 0` ② `ensureConnected` 开头 `if (disposed) return`（排队者被唤醒时也会回到这里）。
- **验收**：✅ 用例转绿（39/39）；`tsc` 0。三条入口（`snapshot` / `callTool` / `waitForConnected`）原本就有 `disposed` 早退，不重复测。

#### ⑧ 超时层级 —— **拍「一张表 + 测出来」，不改任何数值**

- **决定**：把三层超时写成一张有出处的表，并用一条用例把"最坏总时长"**测出来**（不是算出来）。⑧ 的 ②（坏一台不拖累其余）**不做**，留 C32 那一批（第一批真机证据随行）。
- **设计**：
  1. 表（写进本节，数值不动）：握手 60s（`stdio/index.ts:46`）/ 调用 60s（`manager/index.ts:252`）/ SDK 每请求默认 60s（`client` 的 `DEFAULT_REQUEST_TIMEOUT_MSEC`，我们未覆盖）/ 重连退避 1→30s 无限（`backoffDelay`）。
  2. 明确"谁兜谁"：未连上时 `callTool` = 握手（≤60s）+ 调用（≤60s）≈ **120s**；SDK 那层与我们的调用上限**竞争**，不叠加。
- **验收**：
  1. ~~用例（假时钟）：连接永不 resolve ⇒ 断言 ≤120s~~ → **改判（2026-12-10）**：`callTool` 在**等连接**这一步**没有自己的上限**（上限来自适配层的握手上限）—— 用注入的假连接去测"120s"只会测出"它一直在等"，而跨模块（manager + stdio）的合成假时钟既脆又不诚实。**改为**：表 + 两段已存在的实证（`F2`：握手 60s 到点失败；`callTool` 超时：`callTimeoutMs` 到点返回），算术由这两个上限直接得出。
  2. 文档：本节那张表每一行都有常量出处（file:line）；**不修改任何超时数值**（改数值要单独立项）。

**⑧ 的表（每一行都有出处，数值均未改）**

| 阶段 | 上限 | 出处 | 超时后模型看到什么 |
|---|---|---|---|
| 握手（stdio `initialize`） | 60s | `lib/mcp/manager/stdio/index.ts:46` `CLIENT_INFO_HANDSHAKE_TIMEOUT_MS` | 「连不上…卡在：握手」三段文本 |
| 调用（tools/call） | 60s | `lib/mcp/manager/index.ts:252` `callTimeoutMs` | 「超过 60000ms 没回来（server 可能卡住了）」 |
| SDK 每请求默认 | 60s | `client` 的 `DEFAULT_REQUEST_TIMEOUT_MSEC`（我们**没显式覆盖**） | `SdkError RequestTimeout`（与上面那层**竞争**，不叠加） |
| 重连退避 | 1→30s 翻倍封顶，**无限重试** | `lib/mcp/manager/index.ts` 的 `backoffDelay` | 无（后台） |

**结论**：未连上时一次 `callTool` 的最坏等待 ≈ **握手 60s + 调用 60s = 120s**（原详案写的 180s 把"重连一遍"重复计了一次）；`manager` 自己**没有**"等连接"的上限，这是刻意留的（连接失败由握手超时兜）。

#### C99 收尾记录（2026-12-10）

| 条 | 终态 | 证据 |
|---|---|---|
| ① 取消 | **完成**（接线 + 单测 + 真进程取消 330ms）；⚠️ 界面"停止"按钮未点过 | `eb8fa2c` · stdio 1 条真进程用例 · manager 2 条 · tools 1 条 |
| ② 标注 | **完成**（前缀 + 400 上限 + 通则），真机两轮正常 | `86e5f76` · 单测 3 条 · 真机 6.2s/3.7s |
| ⑤ dispose | **完成**（审计证实：唤醒排队者会再 spawn），红→绿 | `df98524` |
| ⑧ 超时 | **完成**（表 + 改判：不做跨模块假时钟用例） | 同 `eb8fa2c` |

- **闸门**：`tsc` 0 · `eslint` 0 · `prettier` 0 · 全量 **1319 通过 / 2 跳过** · `check-plan` 0 · 红线零改动。
- **遗留（明写的）**：① 界面上点一次"停止"（headless 点不到）；② ⑧ 的"坏一台不拖累其余"归 C32；③ 取消文案里的"远端可能已执行"是**已知代价**，不是缺陷。
- **过程中翻掉的两件事**：第 1 次真机验 ② 时前缀没出现 —— 根因是**旧 dev server 没热更**（15:45 起的进程），重启后复验才真；⑧ 的验收 #1 原设计（假时钟测 120s）被判定为**测不出来**，改判成"表 + 两段已有实证 + 算术"。

### 3.2b 预研结论（2026-12-10，**只读代码 / 官方类型，未改一行行为**）

> 这一节是 C99 的"材料"：每条只写**读到的事实 + 可选形状 + 要拍什么**。定案还早 —— 3.2 原有的"待拍板的决定"仍成立。

#### ① 取消：SDK **支持** per-request 取消 ⇒ 工作量是"接线"，不是"自己包一层"

- **事实（我们这一侧）**：工具执行层**早就有** `signal` —— `ToolExecutorOptions.signal?: AbortSignal`（`lib/tools/types.ts:32`），引擎把 run 级 signal 原样透传（`lib/agent/index.ts:100 / 220 / 323-330`）。**而 `lib/mcp/**` 里搜 `signal|abort` 命中 0** ⇒ 断点就在适配层：信号到 `mcp tools` 这一层就丢了。
- **事实（SDK 这一侧）**：`RequestOptions.signal` 存在，注释写明"取消在飞请求、从 `request()` 抛 `AbortError`"（`client/dist/index-*.d.mts:1827`）；`callTool(params, options)` 把 options 透传给 `request`。HTTP 传输另有 `TransportSendOptions.requestSignal`（单请求取消、**不关连接**；stdio 忽略它 —— stdio 走协议层的 `notifications/cancelled`）。
- **接线路径（一条线，三层）**：`RegisteredTool.execute(args, { signal })` → `manager.callTool(..., { signal })` → `connection.callTool(..., { signal })` → `client.callTool({ name, arguments }, { signal })`。
- **要看一眼的副作用**：`manager` 的 `callWithTimeout` 用 `Promise.race` **不取消远端**，注释写着"JSON-RPC 没有取消语义"（`manager/index.ts:517-522`）—— 接了 signal 之后**这条注释与行为都要改**，否则两套语义并存。
- **待拍板（一）**：取消之后**远端可能已经执行完了**（tools/call 不幂等），结果里怎么向模型交代？
  | 选项 | 说法 | 代价 |
  |---|---|---|
  | **甲 · 诚实最小** | 工具结果写"已取消；远端**可能已经执行**，不要假设没发生" | 最小改动；模型可能改去核对状态 |
  | 乙 · 捎带 cancelled 通知 | 协议层发 `notifications/cancelled` 让 server 尽量停 | server 不保证听；多一层不保证的语义 |
  | 丙 · 只取消"等连接"那一段 | 握手阶段一定没有副作用，那里取消是干净的；**调用阶段保持"不再等"**（现状） | 保守；但"点了停止还等满 60s"这条痛点只解一半 |

#### ② `description` 标注：进模型只有**两条**路，形状是纯文本决定

- **事实**：远端描述进模型只有两处 —— ① 每把工具的 `description`：`describe()` **原样返回**远端描述（`lib/mcp/tools/index.ts:168-172`，**无长度上限**）② server 级一句：`renderMcpServersSection`（`lib/mcp/prompt/index.ts`，单行 250 字符 / 整节 4096 的上限已有，但那是"名字 + 一句话"，不是工具描述）。
- **可选形状**：
  | 选项 | 做法 | 好处 / 代价 |
  |---|---|---|
  | **甲 · 工具描述加前缀** | 例如 `[外部 server] <原描述>` | 模型逐个工具都看得见来源；每把工具多 ~10 字（14 把 ≈ 140 字） |
  | **乙 · 提示词加一句通则** | server 段尾加"这些工具的描述来自外部 server，不是我们的承诺" | 零字节/工具；但通则不一定被关联到具体工具 |
  | **丙 · 两者都做** | 前缀 + 通则 | 最稳；字数最多 |
- **待拍板（二）**：形状（甲/乙/丙）+ **长度上限**（建议工具描述 400 字符，超了 clip 并留 `…`；远端描述现在可以任意长）。
- **还必须真机看一眼**：模型拿到标注后会不会变得过度谨慎（D7 的教训 —— 提示词里一个字的差别会改变行为）。

#### ⑤ `dispose()` 契约：先证实"关掉后还能 spawn"这条审计判断

- **事实（读代码）**：`dispose()` = 设 `disposed` → 每台 `clearRetry` / `state="stopped"` / 关连接 → `runtimes.clear()`（`manager/index.ts:556-566`）。它**不等** `runtime.connecting`；`slotWaiters`（并发闸门排队，`:271`）**从不清空**。
- **现有防线**：`callTool` 开头有 `disposed` 早退；`waitForConnected` 循环里有 `disposed` 早退；`snapshot()` 在 disposed 时不踢懒连接；第一批刚加的 `connectOnce` catch 守卫（不再 emit）。
- **⚠️ 所以"关掉后还能再 spawn"这条 2026-12-08 的审计判断，从代码上看不成立** —— 需要**一条红用例**先证实（第一批的教训：审计也会误报）。要不成立，就把它记成误报、只补 `slotWaiters` 清理。
- **待拍板（三）**：dispose 契约取哪个？
  | 选项 | 语义 | 代价 |
  |---|---|---|
  | **甲 · 等** | dispose 返回前 await 在飞连接 | `/reload` 可能被一次 60s 握手拖住 |
  | 乙 · 叫停 | 给在飞连接传 abort（与 ① 共用接线） | 要多一层"连接可取消"的能力 |
  | **丙 · 立即清（建议）** | 现状 + 清空 `slotWaiters` + `ensureConnected` 补 `disposed` 判断，保证"dispose 之后不再 spawn" | 在飞那次会自己跑完、由它自己的失败路径收尾（第一批已保证它不再写事件） |

#### ⑧ 超时层级：**"最坏 180s"这个数要改**（读代码重算 ≈120s），且必须用用例测出来

- **事实（三个 60s，不是"三个串起来"）**：
  - 握手：`CLIENT_INFO_HANDSHAKE_TIMEOUT_MS = 60_000`（`lib/mcp/manager/stdio/index.ts:46`）
  - 调用：`callTimeoutMs = 60_000`（`lib/mcp/manager/index.ts:252`）
  - **SDK 自己也有一层** `DEFAULT_REQUEST_TIMEOUT_MSEC = 60000`，我们**没显式设**（`client/dist/index-*.d.mts:1815`）⇒ 两层 60s 在同一个请求上**竞争**，谁先到谁赢。
  - 重连：退避 1→2→4→8→16→30s、**无限重试**（`backoffDelay`）—— 它不是第三个 60s。
- **修正**：一条 `callTool` 的最坏路径 = **握手 60s（未连上时）+ 调用 60s ≈ 120s**；详案原文的"180s"把"重连一遍"又算了一个 60s，而重连复用的就是同一次握手。
- **建议做法**：三层写成**一张表**（阶段 / 上限常量 / 谁在兜 / 超时后模型看到什么）+ **一条"最坏总时长"用例**（注入 clock / schedule 测，不真等 120s）。
- **⚠️ ⑧ 的 ②（坏一台不拖累其余）不在 C99 做**：它与 C32 配置分层 / C79 `/reload` 同族。第一批的真机证据（改坏一个字符 ⇒ **0 台在线**，见 3.6）搬过去当依据即可。

#### 预研的一句话结论

四条**没有一条需要新架构**：① 接线 + 一个语义决定、② 一个文本形状 + 真机验证、⑤ 一个契约 + 先证实审计、⑧ 一张表 + 测出来。真正卡住的是**三个决定**（① 甲/乙/丙、② 甲/乙/丙 + 上限、⑤ 甲/乙/丙）。

### 3.3 C100 · ③ POSIX 进程树（**延后，且暂时不考虑 macOS / Linux** —— 2026-12-11 用户拍板）

> **⛔ 先看这条范围声明**：本项目**暂时只考虑 Windows**。所以 C100 **不是「在等一台 mac / Linux 机器」**，而是**明确排在平台范围之外** —— 别再把它当「顺手就能做」的活。将来真要支持 macOS / Linux，**第一件事是改本节的验收**（必须有真 POSIX 环境能自证），然后才谈 `detached: true` + `process.kill(-pid)`。

- **设计已有（平台范围放开时才用）**：**D8** —— `detached: true` 让子进程当进程组组长 + `process.kill(-pid)`（负号 = 杀整个进程组，一行顶掉 `taskkill /t`）。
- **现状**（`lib/mcp/manager/stdio/index.ts:345`）：`if (process.platform !== "win32" || !pid) return false;` —— 非 Windows 上是**空操作**；后果 = 握手报错 / 主动关闭之后，孙进程留成孤儿（`npx` 链实测四层：`conhost → node → cmd → node`）。
- **同族的第二处**（真要改时一起看）：`lib/tools/bash/bash-runner/index.ts:196-216` —— 非 Windows 只 `proc.kill("SIGTERM")` 直接子进程，`bash -c "node x"` 的孙进程同样活下来。
- **挪出理由（2026-12-10）**：**是验收不是设计** —— 开发机是 `win32`，这条写完无法自证；照 `AGENTS.md` 第 0 条，一条不能验收的修复等于一条新债。
- **归期**：**暂不排期**（平台范围外）。若将来放开跨平台，与 `C26`（交互式 TTY）、`C2`（沙箱）同一批 —— 那几项都撞了 `taskkill` 这个假设。

### 3.4 施工顺序与销号（**本项自己带** —— 迭代退役后，进度与终态归详案）

| 刀 | 做什么 | 状态 |
|---|---|---|
| ① | 四条各写一条红用例（不改实现） | ④ **✅ 已红转绿**（孙进程存活 → 守卫生效后消失）· ⑥ **豁免**（重名在 `JSON.parse` 层就合并，造不出输入）· ⑦ **改判**（出口是 **3 个**不是 2 个）· ⑨ **✅ 守卫红→绿验过**（去掉 `disposed` 判断则红） |
| ② | ④ + ⑥ | ④ **✅ `f217709`**（`PidRememberingTransport` + 真进程用例；初稿的一行修法被打红）· ⑥ **✅ `a23342b`**（代码 0 行；`doc/使用-MCP接入.md` 已知问题第 7 条） |
| ③ | ⑦ sanitizer + 两处赋值点接线 | **✅ `dfa328d`**（`lib/mcp/error-sanitize` + `manager` 两处赋值；三出口一条用例；单测 5 条） |
| ④ | ⑨ 落地（写侧 / 存侧 / 看侧） | **✅ 写侧 + 存侧 `2413e8e`**（`lib/mcp/event-log` + 落盘 + `disposed` 守卫）· **✅ 看侧 A `d592baa`**（只读路由 + 「服务活动」账页，照原型还原）· **B 明确遗留**（见 3.5） |
| ⑤ | 双轴 code-review + 全量闸门 | **✅** `tsc` 0 · `eslint` 0 · `prettier --check` 0 · 全量 **1312 通过 / 2 平台跳过** · `check-plan` 0 · 红线零改动 |
| ⑥ | 沉淀 + commit | **✅** 本文件补记 + 池子改 `已交付` + `C92` 补一句 + W50 过程日志带 hash |

### 3.5 收尾记录（实测发现 + 明确不做）

**三次"用例/复核救场"**（这是本项最值得留的部分，四条里有三条不是照着初稿写的）：

1. **④ 的初稿修法被打红**：握手报错时官方 `Client` 先 `close()` 再抛错 ⇒ `transport.pid` 已是 `null`，"catch 里补一行 `killProcessTree`"等于没修。真修法要**记住 pid**（`start()` 落定时抄一份）。初稿还错估了量级（"很小，一行"）。
2. **⑦ 的出口数是 3 不是 2**：漏了 `callTool` 未连上那条（日常最常触发）。而且"洗在出口"与 ⑨ 落盘**冲突**（事件 `detail` 会把原文写进文件）⇒ 改"洗在产生点"。
3. **⑥ 根本不可修**：重复键在 `JSON.parse` 那一刻就合并（实测带 reviver 也只能看到幸存值）⇒ 从"加护栏"收缩成"已知限制"，护栏转 `C92`。

**明确不做（留档，别当遗漏）**：

- **⑨ 的 B（页边批注）**：需要给 `TraceRecord` 加 `ts`（现在折叠时把时间丢了），而 A 已覆盖"看不见"这个根因（B 只是"更贴手"）。要做得单开一行入池，不塞回本项。
- **⑥ 的"解析后自检" / "扫原文找重复键"**：前者永远不响，后者是跟 JSON 解析器抢活（成本"中"，收益仅一条用户手写错误的提示）。

**已知代价（明写的，不是 bug）**：

- ⑦ 洗在产生点 ⇒ **人看到的 `/mcp` 也是洗过的文本**，原始 stderr 尾不再保留（换"任何新出口都自动安全"）。
- ⑨ 的事件流水是**全局**的（不进会话目录）⇒ 删会话不会删它的那部分痕迹；滚动只按 200 条，不按会话。

**后续**：C99（①②⑤⑧，各含一个要拍板的语义）· C100（③ 非 Windows 进程树，要非 win32 机器验收）。

### 3.6 真机补验（2026-12-10 16:2x，开发机 win32，dev server 现跑）

**① `mcp.json` 改坏一个字符（末尾多一个 `x`）⇒ 还剩几台在线**

- 改坏后：`servers: []`，`problems` 一条 file 级 —— `不是合法的 JSON：Unexpected non-whitespace character after JSON at position 815`；`visibleTools` 仍含 `mcp_status` / `mcp_connect`（这两把是**无条件注册**的，所以模型还能自己说清"配置坏了"）。
- ⇒ **结论：一台都不在线**（整份解析失败 = 全掉线）。**"坏一台不拖累其余"是 C99⑧ 的设计题**，本项只记现象。
- 恢复：`Copy-Item` 回原字节（987 bytes 校验一致），`servers` 立刻回到 4 台（3 台 enabled 的回到 `idle` → 懒连接）。

**② 接一台会失败的 server，看 `lastError` 是否已截断 + 无凭据**

- 探针配置：`{ command: "statve-c95-no-such-cmd", args: ["--url=https://user:s3cret@nope.example/x?token=abc123"] }`（凭据放在 args 里 —— 失败文本的"试的命令"段就是 `command + args` 拼的，所以这条会**真的**把凭据带进 `lastError`）。
- 实测 `lastError`（`state: backoff`，233 字符）：

```
连不上 MCP server「c95-probe」，卡在：起进程
试的命令：statve-c95-no-such-cmd --url=https://***@nope.example/x?token=***
原因：spawn statve-c95-no-such-cmd ENOENT
--- server stderr ---
...
```

- 判据全中：**凭据变 `***`**（`s3cret` / `abc123` 在整份响应里都搜不到）、**三段结构完整**（卡在哪 / 试的命令 / 原因）、**长度 233 ≪ 800**（没触到截断）。`/mcp` 与 `mcp_status` 读的是同一个字段（`renderMcpStatus`），所以两个出口同源。
- 恢复：配置回原字节，4 台 server 照旧。

**③ 顺带抓到一个新缺陷（不属本项，已入池 `C101`）**

上面那条 `lastError` 的 stderr 尾巴**整段乱码**（`'statve-c95-no-such-cmd' 不是内部或外部命令` 变成一串 `锟斤拷` 样的字符）——
`createStderrTail` 直接 `setEncoding("utf8")`，而 Windows 上 `cmd.exe` / 原生 exe 输出的是 **GBK**。C36 已经处理过 bash 输出解码（`lib/process-output/`），MCP 这条 stderr 没接上。

## 四、原状态格原文存档

> 按 `AGENTS.md` 10 条②的骨架第 ③ 段，把搬走的状态位原文留在文件里（池子里已改窄）。

```
① 调用不响应取消（`signal` 被适配层丢掉 ⇒ 点停止仍等满 60s）
② server 给的 `description` 无长度上限、无「来自外部」标注
③ 非 Windows 进程树能力为 0
④ 握手**报错**那条路不杀进程树（Windows 也漏 `npx` 链）
⑤ `dispose()` 不等在飞连接、`slotWaiters` 不清 ⇒ 关掉后还能再 spawn
⑥ 重名 server 静默丢一台
⑦ `lastError` 无上限无脱敏就进模型上下文（HTTP 响应体 / stderr 尾 / 带凭据 URL）
⑧ 单次 MCP 调用最坏 180s；改坏 `mcp.json` 一个字符 = 全部掉线
⑨ MCP 四类连接事件只 `console.log`，不进轨迹
```
**原详细设计格**：`待写`　**原验收格**：`见该项详案`　**原状态**：`未开始`（且原先无本项专属文件 —— 本文件为新建）
**依据格原文**：2026-12-08「整体过一遍」的三份只读审计（代码面 / 文档对账 / 失败面）。用户拍板：**P0 三条先单独修**（未处理拒绝 / dispose 后说「0 台」 / 拼错的键静默），**其余收口到这一行**；①②③ 是当天 D6/D7/D8 单独拍的，④–⑨ 来自失败面审计。

## 五、验收（怎么算做完）

**C95（第一批）**

| # | 判据 |
|---|---|
| 1 | 四条**每条有销号格**（通过 / 误报 / 不可达 / 已修复+commit hash），零 `—` |
| 2 | ④ 有**真进程用例**：`fixture-handshake-error.mjs`（起得来 + 有孙进程 + 握手报错）→ 断言**孙进程** pid 消失（`win32` 判据，非 win32 `it.skipIf` 跳过）。**不许为测试新造注入点**（§10.8"假设的 seam"）；**断言不许看直接子进程**（官方 `close()` 会杀它，修不修都绿）。**红 → 修 → 绿要留证据**（本项已留：初稿修法被打红 → 改 `PidRememberingTransport` 才绿） |
| 3 | ⑥ 按收缩后的形态交付：**代码 0 行**，改为「已知限制」写进本文件 + `doc/使用-MCP接入.md` + 护栏转给 C92；验收格如实写 `审计原描述的入口不可达（JSON.parse 层已合并）` |
| 4 | ⑦ 洗在**产生点**（`manager/index.ts:359` / `:373` 两处赋值），一处 sanitizer 管住 **3 个模型出口 + 事件 detail + 落盘行**；三个出口各有一条用例（第 3 个 = `callTool` 未 ready 那条，最常被漏）；脱敏输入串**注明真实来源**（11.5 ②） |
| 5 | ⑨ 三处齐：写侧接上 / `<数据根>/mcp-events.jsonl` 落盘（含滚动上限）/ 轨迹页「服务活动」一节；**用例走真路径**（stall 夹具 + `dispose()` 后让它失败 ⇒ 文件里没有那行 `failed`），不是人为 emit。**✅ 已按真文件落地**：用例把 `onEvent` 接成真的 `appendMcpEvent`（临时文件），断言 **文件里没有 `failed` 那行**；去掉守卫则红、恢复则绿（两次验证都留了记录） |
| 6 | ⑨ 的 UI 一节：**先出临时原型（`workspace/` 下，用完即弃）并经用户点头**（11.8 硬规则），提案里逐条标「继承 / 改动」 |
| 7 | `tsc --noEmit` 0 · `eslint` 0 · `prettier --check` 0 · 全量单测绿（基线 **1294 通过 / 2 平台跳过**）· `check-plan` 0 |
| 8 | 真机两条：①`mcp.json` 改坏一个字符 ⇒ 看还剩几台在线（结论若判给 C99⑧ 也要记在这里）②接一台真 server，`/mcp` 与 `mcp_status` 里的报错已截断 + 无凭据。**✅ 两条都跑了（2026-12-10 16:2x，见 3.6）**：① ⇒ **0 台在线**（整份解析失败）、恢复后回 4 台；② ⇒ 凭据变 `***`、三段完整、233 字符（远低于 800）、`s3cret`/`abc123` 在响应里搜不到 |
| 9 | 收尾三件套（`AGENTS.md` 10 条④）：本文件补记实测发现 + 每条三格销号 → 池子行改 `已交付`（**ID 保留**） |

**C99 / C100**：⛔ **未定案**（各自那个决定没拍），验收格保持 `—`。

## 六、⚠️ 缺什么才能定案 / 开工

1. ~~**⑨ 的三选一要用户拍板**~~ —— **已拍（2026-12-10）**：落轨迹 + 轨迹页新增「服务活动」一节。**拍的过程中翻掉了原方案本身**（见 3.1 ⑨：run 文件装不下不属于任何一轮的宿主事件）。**本批至此无架构级阻塞。**
   剩两个待定的实现细节（随刀② 一并定）：① `mcp-events.jsonl` 的滚动上限取多少（`trace_start` 那套"只保证末行完整"的思路可复用）；② 事件行里除 `kind/server/detail/ts` 还带不带 `transport` 与耗时。
2. **官方 MCP SDK 的 transport 是否接受 `signal`** —— 未读源码。它决定 ① 的工作量是"接线"还是"绕过 SDK 自己包一层"。→ 开工 C99 前先读 `node_modules/@modelcontextprotocol/sdk`。
3. **⑤ 的 dispose 契约语义** —— 需要先写一份三行小稿（"等在飞 / 叫停 / 立即清"各自的后果）再拍。
4. **脱敏真样本** —— 7.7 审计的日志若已丢，需重新造一次（见 ⑦ 的夹具纪律）。
5. **C47（bash 继承父进程全部环境变量）是否作为扩展系统的前置门禁** —— 与本项无关但同期（分支 `feat/c47-bash-env-scrub` 已存在）。用户 2026-12-10 说这两天要开始做扩展支持 ⇒ 这条要么进扩展的开工门禁，要么明确承担风险。
