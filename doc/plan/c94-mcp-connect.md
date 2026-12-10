# C94 · MCP 连接控制：`mcp_connect` 工具 + 配置页「测试连接」

> **两个入口、一个能力**：都是「对**某一台** server 发起一次强制连接，并如实报告结果」。
> 同一种形状的先例：`/mcp` 命令与 `mcp_status` 工具共用 `renderMcpStatus`（C82）。

## 一、需求（用户原话）

1. **给模型一把强制连接的手**（2026-12-08）：
   > 「手动重试的意思是：如果发现连接不成功，agent 给 AI 提供主动连接的口子，让 AI 可以强制连接指定的 MCP。
   > 如果还连不上，说明要么就是网络问题，要么就是 MCP 自己本身有问题。」
2. **配置页的测试按钮**（同日）：
   > 「我们的配置页面也需要有一个**测试连接**的按钮，配置完之后可以测试一下是否能联通。」
3. 动机（同日的另一句）：
   > 「很多 MCP 是**没有平替**的，所以该 MCP 还在连接的时候，应该首先等它连接完再说。」

## 二、依据

| 事实 | 出处 |
|---|---|
| 冷启动第一条消息看不到工具（连接还没完成） | 真机会话 `s_2026-12-08T02-09-25-226Z_u8l465`；已在 C1 里补 `waitForConnected` |
| 自动重试**是有的**（退避 1→2→4→8→16→30s 无限），但**手动**没有 | `lib/mcp/manager/index.ts` 的 `backoff` 状态机 |
| `/mcp reconnect` **12-04 被删**，理由「有 `/reload` 就够了」 | `doc/plan/c83-mcp-trust.md` ⑦-4 |
| `/reload` 是**整个宿主重建**（所有 server 都断一次）⇒ 救一台代价太大 | `lib/mcp/runtime` 的 `resetMcpHost` |
| 连上之后，**当前这一轮**要能调到新工具，必须走 C86 的活视图 / `onActivate` 通道 | `doc/plan/c86-tool-search-activation.md` 4.1 |
| 审批判据只剩「明确声明破坏性才问」（C83 4.3） | `doc/plan/c83-mcp-trust.md` 4.3 |

## 三、详细设计

### 3.1 底层：`manager.forceConnect(serverName)`

一个入口，四种前置状态各有确定行为（**不并发起第二个进程**）：

| 当前状态 | 行为 |
|---|---|
| 不存在（配置里没有） | 报「没有叫「x」的 server」 |
| `stopped`（`enabled: false`） | **允许测试**（用户手动点的测试不该被开关挡），结果里标「这台当前是关闭的」；**不修改** `enabled` |
| `ready` | 直接返回现状（不重连；要重建走 `/reload`） |
| `connecting` | **复用**在飞的那次尝试，等到落定 |
| `backoff` | **取消退避定时器**，立刻再连一次 |
| `idle` | 直接连 |

返回：`{ name, state, tools, lastError?, durationMs }`（就是读数快照 + 耗时）。

> ⚠️ 表里 `stopped` / `ready` 两行**已被 §六 修订**（6.1 加 `force`；6.2 关闭态两个入口分叉、走探针）。以 §六 为准。

### 3.2 工具：`lib/tools/mcp-connect/`（**2026-12-09 改落点**：工具定义一律住 `lib/tools`；能力住 manager）

> ⚠️ 原写 `lib/mcp/connect/`。用户 2026-12-09 定：**`mcp_connect` 肯定要放在 tools 里面**。
> 于是定义（name / description / guidelines / parameters / execute 转手）住 `lib/tools/mcp-connect/`，
> 实现能力的 `forceConnect` 住 `lib/mcp/manager/force-connect/`，装配在 `lib/mcp/runtime`（见 §6.11）。

| 项 | 值 |
|---|---|
| `name` | `mcp_connect` |
| `parameters` | `{ server: string }` —— **必填**。两个入口都天然知道是哪一台：模型是从 `mcp_status` 的读数里点名的，配置页那一行自己就是名字。⇒ 没有「不给名字该怎么办」这个歧义（2026-12-08 用户拍板）；**`force?: boolean` 见 §6.1** |
| `annotations` | `{ openWorldHint: true }`（会起外部进程）——**不声明 destructive** ⇒ 按 C83 **不弹审批框**；理由：它不读写文件、不改配置，只是把**用户自己写的配置**连起来（自动连接本来也会做同一件事） |
| 成功文本 | 「「weather」已连上（1.2s），6 把工具：`a` / `b`…**现在就能调用**」+ 已注册进本轮 |
| 失败文本 | **不判案**：卡在哪一步 + 试的那条命令 + 原始报错（含 server stderr 尾）。格式见 3.3 |
| 已连上 | 「本来就是连着的（N 把工具）」，不重连 |
| 正在连 | 等它（有上限），不另起进程 |

⚠️ **同一轮可见**：连接成功后，把这台的工具通过 `onActivate`（**C86 那条现成通道**）交给注册表——
否则模型会得到「我连上了，但工具还是调不到」的半截体验。**另需 `[activated: …]` 标记管下一轮，见 6.3 / 6.4。**

### 3.3 报告失败的方式：**不判案**（2026-12-08 用户质疑后改定）

> 用户原话：「报错这个我只是说了常见的情况，**你如何确定人家真的是配置写错了还是 MCP 服务有问题呢**。」

**结论：我们确定不了，所以不给结论。** 原方案（分成"配置错 / 网络 / server 问题"三类各写一句结论）作废 —— 那是在替用户下判断，而我们手里的信息根本不够。

| 我们能**确知**的（可以说死） | 我们**不能**确知的（只报观察到什么） |
|---|---|
| `ENOENT` / `EACCES`：操作系统说"这个命令不存在 / 不能执行" | 进程起来了又退出：server 崩了？缺 env？参数错？**分不出** |
| HTTP `401` / `403` / `404`：对端明确拒了 | `Connection closed`：网络断？server 主动关？协议不兼容？**分不出** |
| 握手超时：我们自己的计时器到的点 | 为什么超时：`npx` 在下包？server 卡在自己的初始化里？**分不出** |
| `npx` 打在 stderr 里的 `npm error 404` | 那句 404 是"包不存在"还是"registry 挂了" —— 交给用户判断 |

**所以错误文本固定三段，顺序就是确定性递减：**

1. **卡在哪一步** —— `起进程` / `握手` / `列工具`。这一步是我们自己的仪表，确知。
2. **试的那条命令** —— `command` + `args` 原样拼出来，用户能直接粘进终端复现。⇒ **把"我们猜"换成"你能自己看"**，这是整段里最有用的一行。
3. **原始报错 + `server stderr` 最后几行** —— 复用已有的 `stderrTail`（`stdio/index.ts` 的 `STDERR_TAIL_LIMIT`），一个字不改地贴出来；进模型上下文时截到 10 行左右（`lastError` 里留全文，读数/界面能看全）。

⚠️ **为什么第 2 段不能省**（最容易误导人的一处）：`npx -y <包>` 失败时 `spawn npx` 是**成功**的，真正的话在 stderr 里（`npm error 404 Not Found`）；反过来，`ENOENT` 在这种配置下意味着"**npx** 不在 PATH"，**不是**"那个包不存在"。⇒ 不给"试的那条命令"，用户会把 `ENOENT` 读成包名写错，然后去改一个本来没错的包名。

⚠️ 代码上这件小事落在 `lib/mcp/manager/stdio/index.ts` 的 `createStdioConnection`：现在错误只有「原因 + stderr 尾」（第 3 段），要补第 1、2 段。它是**两个入口共用**的，所以算 C94 的一部分，不算顺手改别的。

⚠️ **2026-12-09 补**：这条路**两个传输都要走** —— HTTP 那边「哪一步」是"连哪个地址 + HTTP 状态码"，不是"那条命令"（`lib/mcp/manager/http/index.ts:72-73`）。见 §6.1 之后的施工刀 2。

### 3.4 接口：`POST /api/mcp/test { name }`

返回 `{ ok, state, toolCount, durationMs, error? }`；薄路由，逻辑全在 lib。**上限 20s 见 6.8。**

### 3.5 界面：配置弹框 MCP 每行一个「测试」按钮

> ⚠️ **2026-12-09 用户改判（v2）**：行里**不再显示状态标签**（「已连接 / 连不上 / 已关闭」）
> 也不再显示工具数 —— 通不通由**这次测试**回答，而不是一份可能过期的缓存读数。
> 最终形态：一个「测试连接」按钮 → 按钮自己变 loading（转圈 + 测试中…，**只禁本行**）
> → 本行出现一行 message（成功 `已连上 · N 把工具 · 1.2s` / 失败一行 + 可展开三段证据）。
> 原型：`workspace/prototype-mcp-test-button.html`（v2，用户 2026-12-09 确认）。
>
> ⚠️ **同日再改（v3，用户选方案 C）**：结果**不再留在行里**，改成**视口顶部 toast**
> （antd `message` 形状）——成功 2.5s 自动消失；失败 8s，**悬停或展开「看三段证据」时暂停计时**，
> 移开/收起后按**剩余时间**继续；✕ 可随时关；同屏最多 3 条。
> 另：宿主单例加**形状版本**（`HOST_SHAPE_VERSION`）——加/删 `McpHost` 方法就 +1，
> 否则旧代码建的宿主会让新路由 500（2026-12-09 真机：三台测试全 500，而 `/mcp` 正常）。

- 点击 ⇒ 行内显示「测试中…」→ 结果（成功：`已连上 · N 把工具 · 1.2s`；失败：红字，**能展开看 3.3 那三段证据**）
- **在飞时禁用**（防连点起两个进程）
- `enabled: false` 的那行**也能点**，结果里标一句"这台当前是关闭的"—— 否则改完配置要来回启停才能测（2026-12-08 用户拍板）
- 复用现有行内红字的样式（`c77-c80` 4.5 的失败展示），不弹系统 alert

### 3.6 明确不做

- 不用它**编辑**配置（那是 C92 的表单）
- 不改 `enabled` 状态（测试 ≠ 启用）
- 不做「测试全部」按钮（v1 一台一台点；真嫌烦再说）
- 不在测试里跑一次真实工具调用（连接成功 ≠ 工具能返回正常结果；那是 F6/F9 覆盖的）

## 四、验收

**单测**

1. `forceConnect` 六态：不存在 / stopped 允许测 / ready 不重连 / connecting 复用同一个在飞尝试（`connectCalls` 长度不变）/ backoff 立刻重连（不等到退避窗口）/ idle 直接连
2. 工具：成功（含工具名列表）/ 失败（**三段证据齐**：哪一步 + 命令原文 + stderr 尾）/ 已连上（不重复连）/ 名字不存在时的提示
3. **错误文本三段**（`stdio` 层，注入假连接）：起进程失败 → 带「起进程」+ 那条命令；握手超时 → 带「握手」+ 那条命令；有 stderr 时原样贴上。现有那条 `/连不上 MCP server「fixture」/` 的断言只放宽、不改行为
4. **同一轮注册**：`mcp_connect` 成功后，模型在**下一轮**能调到这台的工具（run 级用例，形式抄 C86 的三条）
5. `POST /api/mcp/test`：成功 / 失败 / **`enabled: false` 那台也能测**（薄路由，逻辑已覆盖）

**真机**

1. 配置页点「测试」→ weather 显示「已连上 · N 把工具 · Xs」
2. 故意把一台的 `command` 写错 → 点测试 → 行内红字**先**说"卡在起进程"、**再**给出那条命令和 `ENOENT`（不是干巴巴一句"连不上"）
3. 聊天里让模型用 `mcp_connect` 连一台还没连上的 → 连上后**同一会话下一句**能直接调它的工具
4. 回归：`tsc` 0 · `eslint` 0 · 全量绿 · 红线文件零改动

## 五、⚠️ 缺什么才能定案

**无阻塞项**：底层状态机、注入式能力、UI 形态（行内结果）都已在既有代码里有先例（C82 / C77 / C86 / F2）。

三项已拍板（都记在上面，改之前先看理由）：
1. **`server` 必填** —— 两个入口本来就都知道名字（3.2）。
2. **不判案**：只报"哪一步 + 那条命令 + 原始 stderr"，不写"是配置错还是 server 的错"——我们分不出（3.3）。
3. **不弹审批框**（3.2 注解那一行的理由）；将来要问，改 `annotations` 一处即可。

> ⚠️ **2026-12-09 补**：本节写「无阻塞项」时只核了"地基有没有"，没核"异常态走不走得通"。讨论后发现**有一处设计会把这条需求的目的堵死**（`ready` 不重连 ⇒ 网络切换那半边无解），另有 6 个实现级决策没落纸。全部记在 **§六**；**与 §三 冲突处一律以 §六 为准**。

---

## 六、实施级决策（2026-12-09 讨论后定）

### 6.0 先把动机校准：它是给**异常态**的一条出路

用户 2026-12-09 原话：

> 「我们封装这个 tools 不就是为了，譬如说有一些特殊情况下，mcp 没有自动连接上的时候，或者因为网络切换等问题的时候，能够给 ai 强制连接 mcp 的工具吗」

⇒ 这把工具不是"给正常态多一个按钮"，是给三种异常态修一条**模型自己走得通的路**。而今天这三种状态，模型手里一个动作都没有：

| 异常态 | 机制（现状） | 模型今天的手段 |
|---|---|---|
| **还没连**（`idle`） | `snapshot()` 只顺手踢一脚（`lib/mcp/manager/index.ts:377-385`）；`waitForConnected` 有 3s 上限、且**只要有一台 ready 就立刻返回**（`:396-402`） | 无，只能等下一轮 |
| **退避中**（`backoff`） | 1→2→4→8→16→30s 无限重试；`attempt` 攒大之后**下一次要等 30s**（`:191-198, 357-367`） | 无，只能等窗口到点 |
| **假 ready**（网络切换） | TCP 半开 / HTTP 长连没断 ⇒ `onclose` 不一定到；调用要挂满 60s（`callTimeoutMs`）；而且**失败之后状态不变、不排重连**（`:463-468` 只回一句错误） | 无，每调一次烧 60s；唯一出路是 `/reload`（**用户的**动作，且整宿主重建） |

`waitForConnected` 的「只要有一台 ready 就立刻返回」本来就是把这个缺口交给了本项（`lib/mcp/manager/index.ts:163` 的注释原话：「剩下的让模型自己 `mcp_connect`（C94）」）。

### 6.1 修订 §3.1：`ready` 加 `force`（两步升级）

**§3.1 原写**：「`ready` → 直接返回现状（不重连；要重建走 `/reload`）」—— 这条在"假 ready"面前会把目的堵死：模型得到"本来就连着"，然后无路可走。

定：

- `force: false`（默认）：`ready` 直接报现状 + 一句「如果它其实调不通，再调一次并带 `force: true`」；
- `force: true`：**先 `close()` 再重连**（`close()` 已走 `killProcessTree` + 官方 close，进程收得干净：`lib/mcp/manager/stdio/index.ts:219-227`）。

两条**没选**的路，理由记着别再提：

- **`ready` 一律重连**：模型会滥用（它可能只是自己参数写错了），而且会打断正在用的连接、白起一次进程；
- **`ready` 时做健康检查（`listTools` 带短超时）**：每次 `mcp_connect` 变成一次远端往返，且 `listTools` 成功 ≠ `tools/call` 能用。

### 6.2 关闭态（`enabled: false`）两个入口**分叉**

| 入口 | 行为 | 理由 |
|---|---|---|
| 配置页「测试」（人） | **允许**，走**探针**（临时连接 → `listTools` → 立刻关），**不写回 manager** | 手动测试不该被开关挡住；但"关着 = 不跑进程"是开关的语义，所以探针用完必须收干净、且不能变成常驻连接 |
| `mcp_connect`（模型） | **拒绝**并指路：「这台在配置里关着，开关只能由用户在配置界面打开」 | "关"是用户的决定；模型连上给工具 = 绕过开关 |

⚠️ 这条同时解释了为什么 `forceConnect` 不能只是 `ensureConnected` 的包装：`enabled: false` 的那批**根本不在 manager 里**（宿主建 manager 时就 `filter(enabled)` 掉了，`lib/mcp/runtime/index.ts:115`）—— 想测它就得另起一条探针连接。

### 6.3 激活要"两条腿"，且**不许**建内存 Set

| 腿 | 管哪一次 | 落点 |
|---|---|---|
| `onActivate` | **本轮**：模型在同一轮里继续就能调 | `toolRegistry.register(tool)`（`app/api/chat/_pipeline/index.ts:165-167`） |
| `[activated: …]` 标记 | **下一轮**：每请求从会话日志重放 | `collectActivatedNames`（`lib/mcp/activation/index.ts`） |

缺任一条的失效形态都见过：**只有标记** ⇒ 本轮 `Tool not found`（C86 真机）；**只有回调** ⇒ 下一轮工具消失，模型再调又是 `Tool not found`。

**明确不做**：为"已激活的工具"建一个全局 `Set` —— 那正是 6.11 / C86 否掉的形态（pi 栽过两次：resume 之后激活丢了；丢了还看起来正常）。

### 6.4 落点：由 `lib/mcp/runtime` 注入 `activateToolsOf(server)`

`mcp_connect` **拿不到工具对象**：`createMcpTools` 是在 `toolsForRequest` 里跑的（`lib/mcp/runtime/index.ts:153-157`），而那一刻这台可能还是 `tools: []`。所以实现时：

- `lib/mcp/runtime` 给 `mcp_connect` 一个 `activateToolsOf(server)`：**重新读一次快照** → `createMcpTools` 取这一台 → 逐把 `input.onActivate(tool)`；
- ⚠️ **不能只认 `deferredTools`**（那是请求开始时的闭包快照，`lib/mcp/runtime/index.ts:172-177`）—— `direct` 档的 server 连上后同样要进注册表。

### 6.5 投喂面：怎么让模型"想到用它"

先纠正一个前提：模型**看得到**这把工具（工具定义每请求发送，`definitions()` 见 `lib/tools/index.ts:75`）⇒ 不存在"不知道有这个方法"。

真正的失败形态是 **知道却想不到用**（C86 真机：搜到工具却调不通，于是退回 `web_fetch` 抓网页）。所以三处落点，各管一件事：

| 落点 | 管什么 | 缓存影响 |
|---|---|---|
| `mcp_connect.description` | 它是**什么** | 无（工具定义本来每请求都发） |
| `mcp_connect.guidelines` | **什么时候该用**（由 `ToolRegistry.guidelines()` 渲染进提示词「工具规矩」列表） | 上线时变一次，之后稳定 |
| `lib/mcp/status` 的输出正文 | 模型**此刻真读到"连不上"**的那一处 | 无（toolResult，在前缀之后） |

**不写进 `lib/mcp/prompt` 那一节**，两条理由：① 那一节 12-08 已定「**状态不进提示词**」（状态抖 = 整段前缀缓存废，`lib/mcp/prompt/index.ts:6-12`）；② C34 反对"同一句话两个家"（那一节已经点了 `tool_search` / `mcp_status`，`:71-75`）。

文案见 **附录 A**。

### 6.6 0 台时也注册 `mcp_connect`

- 对齐 `mcp_status` 的判例（「0 台时最需要它」，`lib/mcp/status/index.ts:11`）；
- 另一个好处：条件注册会让提示词随 server 数量增减而变（`guidelines` 那行出现/消失）⇒ 白废一次前缀缓存。

### 6.7 状态同步：**不需要**新增"已连接清单"缓存

- **连接状态**就是那份全局状态：每台的 `state` / `tools` / `summary` / `lastError` 住在 manager 的 `runtimes`，manager 挂在 `globalThis` 单例上（`lib/mcp/runtime/index.ts:286, 319-347`）。连上那一刻 `connectOnce` 已把五样都写好并发了 `connected` 事件（`lib/mcp/manager/index.ts:304-318`）⇒ **`forceConnect` 改的就是这份，不用另外同步**。
- **读数现取**：`mcp_status` / `/mcp` 执行时才 `manager.snapshot()`（`lib/mcp/runtime/index.ts:211-222`）；配置弹框每次打开重读（`app/api/config/route.ts:54`）⇒ 连上之后三处立刻如实。
- 唯一要"同步"的是**激活记录**（6.3）。
- ⚠️ **已知不对称，写进能力声明**：`tool_search` 的索引是**请求开始时**的快照（`lib/tools/tool-search/index.ts:62`），所以同一轮里搜不到刚连上的那台的新工具，而 `mcp_status` 是活的。**验收不许写成"连上后 tool_search 能搜到"。**
- 前端：测试成功后照现成模式 `await load()` 重拉（`config-dialog/index.tsx:157`）；`/mcp` 卡片不用动（每次敲命令现取）。

#### 6.7.1 两份状态，别混（**这就是"内存"那个词的歧义**）

| | **连接状态** | **激活状态** |
|---|---|---|
| 回答的问题 | 这台 server **连上了吗**、几把工具、上次为什么失败 | 这一代**给不给模型**这些工具 |
| 住哪 | **进程内存**：manager 的 `runtimes` Map（`lib/mcp/manager/index.ts:201-216`），manager 挂在 `globalThis.__statveMcpHost` 单例上（`lib/mcp/runtime/index.ts:286, 319-347`） | **会话日志（磁盘）**：toolResult 文本里一行 `[activated: a, b, c]`（`lib/mcp/activation/index.ts`） |
| 活多久 | 进程活多久（跨请求、跨会话共享） | 会话活多久（重启 / `/reload` 都还在，因为写在日志里） |
| 谁写 | `connectOnce` 连上/失败时写（`:304-318`） | `tool_search`（将来还有 `mcp_connect`）写进**自己的结果文本** |
| 丢了会怎样 | 全部重连一次（`/reload` 干的正是这个） | 模型手上少一批工具，得重新搜一次 |

一句话：**「工具能用」（连接状态）≠「工具给模型」（激活状态）**。C94 的两条腿只跟后一份打交道。

#### 6.7.2 正常流程：一条消息从进来到工具可调

```
页面加载
  └ warmUpMcp() →GET /api/mcp/servers→ getMcpHost()
                                          │ mcp.json 指纹（sha256 前 16 位）没变？复用
                                          └ 变了 → dispose 旧的（杀进程）+ 按新配置重建
每条消息进来：
  createPipelineTools() → ToolRegistry（本次请求的工具清单）
        ⚠️ 交给引擎的是 liveDefinitions()（同一个数组实例，活视图）
  await manager.waitForConnected(3000ms)     ← 3s 上限；有一台 ready 就立刻返回
  toolsForRequest(messages, { onActivate })
     ├─ manager.snapshot()                  ← 同步读缓存，顺手踢一脚 idle（不等）
     ├─ createMcpTools(snapshot)            ← 远端 schema → 我们格式的 RegisteredTool
     ├─ 按 exposure 分 direct / deferred
     ├─ 从 messages 重放 [activated:]        ← ★ 激活状态被读出来的地方
     ├─ 还有 deferred → 注册 tool_search（带 activate 回调 → onActivate）
     └─ 无条件注册 mcp_status
  register 这批工具 → 引擎跑 loop（最多 16 轮，每轮读同一个 tools 数组）
  模型调用 → manager.callTool()             ← 状态不是 ready 时会等它连（模型已在调）
```

四个容易误解的点：

1. **连接是懒的**，但有两个"提前踢"：页面预热（`app/services/mcp/index.ts`）与 `waitForConnected`。后者只等 **3s**（`lib/config/index.ts:211`），且**只要有一台 ready 就立刻返回**（`lib/mcp/manager/index.ts:396-402`）。
2. **模型真调用时是会等的**：`callTool` 里状态不是 `ready` 就先 `ensureConnected`（`:450-451`）——这一次不设 3s 上限，代价是连不上要等握手超时（60s）。
3. **每轮都读同一个 tools 数组**（`liveDefinitions()`，`lib/tools/index.ts:84-86`）——这是"运行期注册的工具下一轮就能看见"的**唯一原因**（`:40-45` 的注释就是警告：换成新数组，这个能力静默失效）。
4. **激活要两条腿**（6.3）：`onActivate` 管本请求剩下的轮次；`[activated:]` 标记管下一次请求。**标记里必须用公开名**（重放时是按公开名去候选池里挑的）。

#### 6.7.3 连接完之后：四层变化

| 层 | 变了什么 | 立刻生效？ |
|---|---|---|
| **① 进程内存**（Runtime） | `state → ready`；`tools = 这一代`；`attempt = 0`；`lastError` 清空；`connection = 新连接`；`retryAt` / `cancelRetry` 清空；`connecting`（在飞 promise）结束置空（`:304-312`）。并发一条 `connected` 事件（`:313-318`） | ✅ 整个进程立刻共享（下一条消息的 `snapshot()` 读到的就是它） |
| **② 本次请求的工具清单** | `activateToolsOf(server)` 把这一台的工具对象塞进当前 `ToolRegistry` → 活数组多出 N 条 | ✅ **本请求剩下的轮次**模型就能看见、能调 |
| **③ 会话日志** | 结果文本末尾那行 `[activated: mcp__weather__…]`（公开名） | ❌ 本次不用（② 已做）；**下一次请求**重放时才用上——这就是"重启后工具还在"的原因 |
| **④ 界面读数** | `mcp_status` / `/mcp` / 配置弹框都是**执行时现取** `manager.snapshot()`（`lib/mcp/runtime/index.ts:130-138, 211-222`；`app/api/config/route.ts:54`） | ✅ 立刻显示「已连接 · N 把工具」；配置页点完测试再 `load()` 重拉一次 |

#### 6.7.4 不变的四样（容易误以为是坑，其实是设计）

1. **系统提示词**：MCP 那节故意不含状态（`lib/mcp/prompt/index.ts:6-12`）——状态抖一下，整段前缀缓存就废了。连上**不该**让提示词变。
2. **`mcp.json` / `enabled`**：`mcp_connect` 只连接，不改配置；`enabled: false` 的那台模型入口直接拒绝（6.2）。
3. **`tool_search` 的索引**：本次请求开始时的快照（`lib/tools/tool-search/index.ts:62`）⇒ 同一次请求里搜不到刚连上的那台（而 `mcp_status` 是活的）。**验收不许写成"连上后 tool_search 能搜到"。**
4. **工具清单的顺序**：同一代按公开名稳定排序（`lib/mcp/runtime/index.ts:154-157` 的约定）——乱序会白废前缀缓存。

### 6.8 测试上限：20s（可改）

`POST /api/mcp/test` 最坏 = 排队等并发槽 + 握手 60s（`CLIENT_INFO_HANDSHAKE_TIMEOUT_MS`）⇒ 界面上「测试中…」能钉一分钟。

定 **20s**（与 `readyTimeoutMs` 同量级）：超时**如实**回「还在连，稍后再点」；**不取消**在飞的那次连接（单飞会继续跑完，这是对的，只是这次不等它了）。

### 6.9 补一条测试缺口：guidelines 的悬空引用

`lib/tools/index.test.ts` 那条「规矩里提到的工具名必须真注册」用的是 `createToolRegistry()`，**只含内置 14 把** —— MCP 工具不在覆盖内。所以 `mcp_connect.guidelines` 里写 `` `mcp_status` `` 这句**没有任何东西会红**。

⇒ `lib/mcp/connect/index.test.ts` 里补一条同形状断言（反引号里的工具名必须是真注册了的），否则将来改名/删除会留下悬空指令而无人察觉。

### 6.10 验收增补（§四 保持原样，这里追加）

1. **假 ready**：注入一条"连着但不再响应"的连接 → 不带 `force` 报"本来连着" → 带 `force` 能重连成功（`connectCalls` = 2、旧连接 `close` 被调用）。
2. **探针不落库**：测一台 `enabled: false` 的 → 连接被 close、`manager.snapshot()` 里**没有**这台。
3. **两条腿都要**：本轮（`onActivate` 被调用）**且** 下一轮（结果文本带 `[activated: …]`，重放后工具仍在）。
4. **0 台也注册**：配置为空时 `definitions()` 里仍有 `mcp_connect`。
5. **20s 上限**：假连接永不返回 → `POST /api/mcp/test` 在 20s 后返回"还在连"，且**不**重复起进程。
6. **guidelines 悬空引用**（6.9）。

### 6.11 施工中的两处改判（2026-12-09）

1. **工具落点改到 `lib/tools/mcp-connect/`**（用户原话：「`mcp_connect` 肯定是要放在 tools 里面的」）。
   能力（状态机）仍然住 manager —— 依据是"两个入口、一个能力"（6.2），配置页不可能去调一个模型工具。
2. **`forceConnect` 从 `manager/index.ts` 拆出到子目录** `lib/mcp/manager/force-connect/`：
   加完那 210 行之后 `index.ts` 到 **821 行**（用户：「这个页面都特喵的 800 多行了」）。
   拆法是**依赖注入**（`createForceConnect({ getRuntime, ensureConnected, … })`），不是把状态机搬走 ——
   拆完 `index.ts` 回 **661 行**，单飞 / 退避取消 / 并发槽都还在原地。
   ⚠️ **既有那 600 多行不再继续拆**（用户：640 行暂时不用拆）；「内核 `.ts` 没有体量预算」这个洞
   仍在（`max-lines` 只作用 `app/**/*.tsx`），留给收尾时决定要不要加一条池子行。

---

## 七、施工切片（4 刀，每刀独立可验）

| 刀 | 落点 | 验收 |
|---|---|---|
| **1** | `manager.forceConnect`（六态 + `force`） | 6.0 的三态各一条 + 6.1 的假 ready + 6.10-1 |
| **2** | 错误三段：`stdio` 补「卡在哪一步 + 那条命令」；`http` 补「哪个地址 + HTTP 状态码」 | §四-3 + 6.10 的 http 那条 |
| **3** | `lib/tools/mcp-connect`（工具定义）+ `lib/mcp/runtime`（`activateToolsOf` + 注册）+ `[activated:]` 标记 + guidelines | §四-2/4 + 6.10-3/4/6 |
| **4** | `POST /api/mcp/test`（20s、薄路由）+ 配置页每行「测试」按钮（在飞禁用、成功后 `load()`、`enabled:false` 也可点） | §四-5 + 6.10-2/5 + 真机 1–3 |

每刀的**具体用例、夹具做法、真机步骤**见 **§八 测试流程**。

红线：本项**不碰** `lib/agent/index.ts`（验收最后一条仍是「红线文件零改动」）。

---

## 八、测试流程（怎么跑、按什么顺序、判据是什么）

### 8.0 三层测试，各抓什么

| 层 | 怎么搭 | 能抓住 | 抓不住 |
|---|---|---|---|
| **单测** | 注入假 `connect`（零进程、零网络，与现有 manager 单测同源） | 状态机的每一种前置状态、错误文本、两条腿、注册 | 真进程起不起得来、真协议对不对 |
| **run 级用例** | 抄 C86 的三条（假 model + 真 registry） | "同一轮就能调"与"下一轮还在" | 同一个 run 之外的东西 |
| **真机** | `pnpm dev` + 真 MCP（或 `fixture-server.mjs`） | 用户真会撞的路径（3s 抢跑、退避、测试按钮、界面） | 偶发时序；所以真机只跑固定脚本，不追求覆盖率 |

### 8.1 单测清单（按施工刀）

**刀 1 · `forceConnect` 七态**（`lib/mcp/manager/index.test.ts`）

| 情形 | 断言 | 夹具为什么"真的会发生" |
|---|---|---|
| 不存在 | 报「没有叫「x」的 server」 | 配置文件拼错/删掉了 |
| `enabled: false` | 走**探针**：`connect` 1 次、`listTools` 1 次、`close` 1 次；`snapshot()` 里**没有**它 | 用户点了"关闭"，但想测一下通不通 |
| `ready` + `force: false` | `connectCalls` 不变；文本带「本来连着」 | 模型不知道该不该重连，先问一下 |
| `ready` + `force: true` | 旧连接 `close` 1 次；`connectCalls` = 2 | 网络切换后"假 ready"（见 6.0 表） |
| `connecting` | 两次**并发** `forceConnect` ⇒ `connectCalls` 仍 = 1 | 连点两下测试按钮 / 模型与用户同时触发 |
| `backoff` | 不推进假时钟就能连上（退避定时器被清） | 退避窗口还剩 8/16/30s 时人急着用 |
| `idle` | 直接连 | 冷启动第一次 |

**刀 2 · 错误三段**（`stdio` / `http` 各自的 `index.test.ts`）

- 起进程失败（`ENOENT` 注入）→ 带「**起进程**」+ `command args` 原文 + stderr 尾
- 握手超时 → 带「**握手**」+ 那条命令
- HTTP 401 → 带「**连接 <url>**」+ 401（**不是**"那条命令"）
- 现有那条 `/连不上 MCP server「fixture」/` 的断言只**放宽**、不改行为

**刀 3 · 工具 + 两条腿 + guidelines**（`lib/mcp/connect/index.test.ts`）

- 成功：文本含工具名 + 「现在就能调用」
- 失败：三段证据齐
- `ready`（不带 force）：「本来连着（N 把工具）」
- `enabled: false`：**拒绝** + 指路（"开关只能由用户在配置界面打开"）
- **本轮**：`onActivate` 被调用，且 `registry.definitions()` 里多出这 N 把
- **下一轮**：结果文本含 `[activated: <公开名>…]`，喂给 `collectActivatedNames` + `pickActivated` 能挑回来
- **0 台也注册**：空配置下 `definitions()` 里仍有 `mcp_connect`
- **guidelines 悬空引用**（6.9）：反引号里的工具名必须真注册

**刀 4 · 路由与超时**（`app/api/mcp/test` 的测试 / `lib/mcp/connect`）

- 成功 / 失败 / `enabled: false` 也能测（薄路由，逻辑已被刀 1 覆盖）
- **20s 上限**：注入一个永不返回的假连接 ⇒ 返回「还在连」，且 `connectCalls` 仍 = 1（**不重复起进程**）

⚠️ **实现要求**：上限必须**参数注入**（默认 20s），测试传 10ms。**不许在测试里真等 20 秒**——一条 20 秒的用例会让整个回归变成几十分钟。

### 8.2 夹具规则（每条都要能说出"这个状态为什么真的会发生"）

- **假 ready**：注入的 `connection.callTool` **永不 resolve**。真实原因：网络切换后 TCP 半开 / HTTP 长连没断，`onclose` 不来（6.0 表第三行）。
- **`backoff`**：注入 `schedule` 捕获回调，**不真等**；`backoffDelay(5) === 30_000` 单独断言（纯函数）。
- **`connecting` 复用**：必须**两次并发**调用，只算一次 `connect`。
- **探针**：假 `connect` 记录 `close`，断言"用完就关"。
- **0 台**：`configPath` 指向临时空文件（不碰用户真配置）。
- **单测零进程零网络**：全部走注入的假 connection，与现有 manager 单测同源。

### 8.3 真机验收流程（按顺序跑，一步一判据）

**准备**：`<数据根>/mcp.json` 里放 weather + 一台指向 `lib/mcp/manager/stdio/fixture-server.mjs` 的 hello-world；`pnpm dev` 起来（⚠️ 沙箱起不了常驻 dev server —— 用户自己起，或 AI 申请 `danger-full-access`）。

| 步 | 怎么做 | 判据（过 = 什么） |
|---|---|---|
| **1 · 冷启动抢跑** | 刷新页面，**3 秒内**立刻发「查一下今天天气」 | 模型要么直接用 weather 工具、要么 `mcp_connect` 一次后直接用；**不得**答"用不了"然后去 `web_fetch` |
| **2 · 退避** | 把 weather 的 `command` 改成 `npxx`（写错）保存 → 宿主重建 → 让它"用 weather 查天气" | 错误里**先**说「卡在起进程」、**再**给那条命令 + `ENOENT`；**不**退回联网 |
| **3 · 假 ready**（最贵，可单独手工验收） | 临时加一台指向新夹具 `fixture-stall-server.mjs`（`initialize`/`listTools` 正常、`tools/call` 不回）；调一次它的工具等 60s 超时；再让它 `mcp_connect` | 不带 `force` ⇒「本来连着」；带 `force: true` ⇒ 重连成功（⚠️ 2026-12-10 实测更正：MCP 连接事件只 `console.log`、**不进轨迹**（C95 ⑨）⇒ 证据看 dev server 日志里第二次 `[mcp] connected <name>`） |
| **4 · 配置页测试** | 三台各点一次：正常 / `command` 写错 / `enabled: false` | 「测试中…」期间该行按钮禁用；成功显示「已连上 · N 把工具 · Xs」；失败能展开看三段；关着的那台能测且标"当前是关闭的" |
| **5 · 回归** | 见 8.4 | tsc 0 · eslint 0 · 全量单测绿 · 红线文件零改动 · `check-plan` 0 |

> ⚠️ **第 3 步要新增一个夹具**（`lib/mcp/manager/stdio/fixture-stall-server.mjs`）：现有的 `fixture-server.mjs` 会正常回 `tools/call`、`fixture-bad-server.mjs` 是"回畸形结果"，都不是"不回"。**为什么它必须单独一个文件**：照 `fixture-bad-server.mjs` 文件头的先例——正常夹具被若干条用例断言"工具清单恰好是 echo/whoami/fail"，加行为会让那些断言变糊，而且"这条用例为什么红"会变难查。

### 8.4 回归命令（照抄；沙箱有坑）

```bash
node node_modules/typescript/bin/tsc --noEmit
& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' test
& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' lint
node scripts/check-plan.mjs
```

- ⚠️ **受限沙箱下全量单测会假红**（vitest 加载配置时 `exec("net use")` → `EPERM`，看着像"代码坏了"）⇒ 要 `danger-full-access` 再判。
- ⚠️ **`node … | Select-Object` 会撞命名管道限制**（PowerShell 里原生程序输出经管道）—— 单独跑、别接管道。
- ⚠️ **`pnpm <script>` 可能报 `runDepsStatusCheck`**：那是 DSH 自带的 pnpm 11 与本仓库 pnpm 10 store 不兼容 ⇒ 用上面那个完整路径的 pnpm。

### 8.5 闸门：什么时候算这刀过

- **刀 1**：七态单测全绿（含假 ready 的 force 重连）
- **刀 2**：`stdio` 三条 + `http` 两条各一条用例
- **刀 3**：两条腿（本轮 registry + 下一轮文本）+ 0 台注册 + 悬空引用
- **刀 4**：三台真机点测试（8.3 第 4 步）+ 20s 超时的**小值注入**用例
- **整体**：8.3 的 1–5 全过，且第 5 步五项全绿

## 九、真机验收记录（2026-12-10，I5 收尾）

**环境**：`feat/c94-mcp-connect`（`bea4b4a`）；重启 dev server 走冷启；数据根里临时加三个夹具（`hello` = `fixture-server.mjs`、`broken` = command `npxx`、`stall` = 本次新增的 `fixture-stall-server.mjs`）。跑完 `mcp.json` 已**原样恢复**、临时会话已删。

| 8.3 步 | 实测什么 | 判据 |
|---|---|---|
| 1 冷启动抢跑 | 首条消息（进程冷启后**第一个**触达 MCP 的请求）：模型 `mcp_status` → `mcp_connect(weather)`（在飞复用：「刚才那次连接还在进行…用上了（6 把工具）」）→ 直接 `mcp__weather__get_weather_summary` 拿到北京天气；**没有**退回 `web_fetch`。整条 36.7s（含 npx 首次拉包） | ✅ |
| 2 起进程失败 | `broken` → 「卡在：起进程 / 试的命令：`npxx -y nope` / 原因：`spawn npxx ENOENT` + stderr 尾」；模型原样转述、不判案、不联网。3.2s | ✅ |
| 3 假 ready | `stall`：`echo` **60,000ms 超时**（`isError: true`）→ `mcp_connect` 不带 force：「本来就是连着的（1 把工具）—— 没有重连」→ 带 `force:true`：「已连上（202ms），1 把工具」；dev server 日志出现**第二次** `[mcp] connected stall 1 把工具` | ✅ |
| 4 配置页三台 | `hello`：「已连上 · 3 把工具 · 0ms」；`broken`：toast「连接失败」+ 「看三段证据」展开后三段齐；`libgen`（`enabled:false`）：「已连上（这台当前是关闭的）· 4 把工具 · 3.3s · 测完已断开」，点击瞬间按钮「测试中…」+ `disabled` | ✅ |
| 5 回归 | `tsc` 0 · `eslint` 0 · 全量 **1270 通过 / 2 跳过** · `check-plan` 0 · 红线零改动 | ✅ |

**三处偏离（如实记）**：

1. 第 1 步用 **API `POST /api/chat`** 发消息，不是"页面刷新后 3 秒内" —— 同一时序（进程冷启后第一个触达 MCP 的请求），只是省掉浏览器；第 4 步走的是**真 UI**。
2. 第 2 步用一个独立的 `broken`（command 写错），不是把 `weather` 的 command 改成 `npxx` —— 同一条 stdio 起进程失败路径，但不用动真实配置。
3. §8.3 第 3 步原写「轨迹里能看到第二次 `connected`」**不成立**：MCP 四类连接事件目前只 `console.log`（`lib/mcp/runtime/index.ts:563`），不进轨迹 —— 正是 **C95 ⑨** 记的那条。本次证据改用 dev server 日志（`[mcp] connected stall` 出现两次）。已在 8.3 就地更正。

**真机撞出来的两个新问题**（本项没修，记下来）：

1. **Windows 中文控制台的 stderr 是 GBK，被按 UTF-8 解码 ⇒ 工具结果里是乱码**：`'npxx' 不是内部或外部命令` 变成 `'npxx' �����ڲ�...`。模型自己按内容猜出来了，但**用户看到的是乱码**。C36 处理过 CLIXML 的错误流，没管这种"裸 stderr 字节" ⇒ 建议单独入池。
2. **失败的 server 每次请求都会重新 spawn 一次**：`broken` 在十几分钟内被重试十几次（日志刷屏，每次都起一个必失败的进程）。属"无限退避"设计的副作用，但"每次请求都试一次"是否合理值得复看（可与 C95 ⑧ 一起）。

---

## 附录 A · 文案草案（并入代码前先看）

1. **`mcp_connect.description`（它是什么）**
   > 对**某一台** MCP server 强制连接一次，并如实报告结果（卡在哪一步、试的那条命令、原始报错）。连上之后它的工具**当场可以调用**。`/reload` 会断开所有 server，这里只连这一台。

2. **`mcp_connect.guidelines`（什么时候该用）**
   > `mcp_status` 显示某台连不上、或工具清单里缺了它时，先调本工具试一次；不要因为工具暂时不可用就退回联网 —— MCP 往往**没有平替**。它已经连着但调不通时（网络切换过），再调一次并带 `force: true`。它现在是关着的（`enabled: false`）时本工具会拒绝 —— 开关只能由用户在配置界面打开。

3. **`lib/mcp/status` 的输出末端（`MCP_USAGE`，`lib/mcp/status/index.ts:71-72`）**
   > 现在：`用法：/mcp（只看状态）。要它重新连 / 重读配置，敲 /reload。`
   > 补一句：`要它单独再试一台：让 AI 调 mcp_connect（比 /reload 精准，只连那一台）。`
   > ⚠️ 这句话会同时出现在用户的 `/mcp` 卡片里（两处共用一份文字）——要写成两种读者都通顺。
