# 会话摩擦修复（C145–C149）

> 状态：**已交付**（2026-12-25）—— C145–C149 五条全部落地并通过自动门禁；真机只覆盖到
> 4.5 记录的部分，用户 2026-12-25 决定不再补验、直接提交（未覆盖项没有被写成已验证）。
> C146 看原型后改拍为
> 「本次会话允许」（会话级 + 撤销 chip），C149 读数改成命令数 · 工具调用数 · 用时、删掉步数；
> 用户已确认「直接一步到位」；按 3.2b / 3.5 实施。
> 分支：`feat/session-friction`（从 main `90c444f` 拉出；一批 = 下面这 5 条）。
> 来源：`doc/研究/2026-12-25-二次确认会话复盘.md`（下称「复盘」）。

## 一、这批要解决什么（池子行原文）

- **C145** — **`bash` 的 30 秒超时太短，且超时与「用户取消」共用同一句话**：① 默认超时 `config.bash.timeoutMs = 30_000`（`lib/config/index.ts:198`）—— 真实检查（`npx tsc` / `vitest` / `eslint`）跑不完就被杀；`bash` 的参数表只有 `command`，模型没法要更长的时限（`BashRunner.run` 本身已支持 `timeoutMs` 选项，只是工具没暴露）。② 超时定时器与 `signal.abort` 调的是同一个 `killProcess` ⇒ 结果只有 `cancelled: true`，回给模型的都是「[命令被终止：超时或用户取消]」（`lib/tools/bash/index.ts:71`）—— 模型分不清该不该重试 ｜ 依据：2026-12-25 实测（sdesign 会话 `s_2026-12-25T13-34-39-664Z_1bwycw`）：30 次 `bash` 里 4 次 `details.cancelled === true`，正好是 `npx tsc --noEmit` / `npx vitest run` / `esbuild … ; node smoke.cjs` / `npx eslint` 四条检查命令；整单的验证因此只能靠临时脚本
- **C146** — **审批减负（审批改造）**：一次 run 里对同一工具的重复调用不再逐次弹框 —— 例如审批框加一档「本次 run 允许该工具」（只对当前 run、当前工具，不跨会话；`bash` 这类危险工具是否纳入另议） ｜ 依据：用户 2026-12-25：「运行期间我点审批 点了无数次 感觉都快点成弱智了」；实测 sdesign 会话 `s_2026-12-25T13-34-39-664Z_1bwycw`：55 轮、82 次工具，其中 18 次 `write_file` + 5 次 `edit_file` 在 suggest 模式下逐次弹框。相关：C65（`bash`「本会话允许」曾实现又撤回，因 `bash` 放行＝越界也不问）、C76（弹窗重做）、C120（full 模式） **（2026-12-25 看原型后用户改拍为「本次会话允许」＝会话级 + 撤销 chip，最终见 3.2b）**
- **C147** — **运行中切换审批模式**：一次 run 正在跑的时候也允许改审批模式（如 suggest → bypass / full），改动对下一次工具调用立即生效；切到 full 走已有的风险确认框 ｜ 依据：用户 2026-12-25：「还不能中间改权限模式」；C116 已把审批模式存进会话 settings、C120 已加 full 模式；本条是「run 内可切」的增量
- **C148** — **`grep` 的 `path` 传文件路径会报 `ENOTDIR`（系统报错「不是目录」）**：`path` 的说明写的是「搜索起点目录」，但没拦文件路径 —— 传文件时进 `listFiles` 调 `readdir` 直接抛错；模型撞一次后改回 `bash` 的 `Select-String`（于是又要弹审批）。可考虑：允许传单个文件，或明确回一句「path 要目录；单文件用 `read_file`」 ｜ 依据：2026-12-25 实测（sdesign 第一次 run `s_2026-12-25T08-45-48-045Z_ys313t`：`grep` 有 3 次回 `ENOTDIR`，turn 5/6/24，session.jsonl 第 21/24/71 行）
- **C149** — **长会话分页下，过程组头部的「用时 / 命令数 / 文件数」只按已加载的一页算**：`buildTranscript` 拿到的 `slice.messages` 只是 `/api/chat/messages` 默认一页 50 条，`timeRangeOf` 用这一页首尾算 `turn.durationMs`，页头读数因此少算。实测：页面显示「跑了 15 条命令 · 写了 10 个文件 · 4 分 17 秒」，该 run 实际 13 分 53 秒、30 条 `bash`。要做成按整回合（turn：一次用户发起到最终回答的整段）算 —— 服务端给回合级汇总或独立接口；或明确标「仅已加载」 ｜ 依据：2026-12-25 浏览器实测（sdesign 第二次 run `s_2026-12-25T13-34-39-664Z_1bwycw`）：「4 分 17 秒」= 最近 50 条消息的时间戳（ts）区间 13:44:13.507→13:48:30.868（257.36 秒）

## 二、依据（复盘里的几个数）

| 事实 | 数 |
|---|---:|
| 两次 run 墙钟 | 23 分 44 秒 |
| 等用户审批 | 9 分 28 秒（74 次） |
| 等用户回答提问 | 2 分 42 秒（4 次） |
| 被 30 秒超时砍掉 | 5 次，约 2 分 32 秒 |
| 模型思考 / 生成 | 7 分 18 秒（31%） |
| 读 antd 源码 | 15 条命令，约 10.8 秒（0.8%） |

**贴在这批后面的判据**：不是让模型更少轮，而是让「**能一次做完的事不需要人来点火**」——
超时给口子（C145）、重复审批有本轮放行（C146）、跑起来以后还能改权限（C147）、
读文件工具别在目录/文件上卡人（C148）、显示的数字别撒谎（C149）。

## 三、详细设计

### 3.1 C145 —— bash：默认变长 + 可指定 + 区分超时/取消

**现状（新分支上的行号）**

- `lib/config/index.ts:198`：`num("BASH_TIMEOUT_MS", 30_000)`。
- `lib/tools/bash/index.ts:134-143`：`parameters` 只有 `command` 一项；`:154-158` 调
  `runner.run` 时没有传 `timeoutMs`。
- `lib/tools/bash/bash-runner/index.ts:25` 早就支持 `timeoutMs` 选项；`:218-222` 的定时器与
  `signal` 的 abort 都调用同一个 `killProcess`；`:239-240` 只回一个 `cancelled: killed`。
- `lib/tools/bash/index.ts:66-77`：`bashStatusNote` 只有 `cancelled` 一个布尔 ⇒
  `:71` 只能写「超时或用户取消」。
- 全仓库搜过 `cancelled` 的消费者：只有 `lib/tools/bash/` 的两处实现和两个测试；`app/`
  没有读 `details.cancelled`（C68 前的老转录稿也没有）。⇒ 改结果形状的风险小。

**设计**

> **已拍板（用户 2026-12-25）**：默认**仍是 30 秒**，只开一个口子——模型可以在单条命令
> 上传 `timeoutMs` 要更长的时限。不改默认值。

1. **默认不动**：`lib/config/index.ts:198` 的 `num("BASH_TIMEOUT_MS", 30_000)` 不改；
   `BashRunner` 的 `DEFAULT_TIMEOUT_MS`（读 config）也不动。
2. `lib/tools/bash/index.ts` 加 `BASH_MAX_TIMEOUT_MS = 10 * 60_000` 与
   `normalizeBashTimeout(value: unknown): number`（照 `lib/codemode/index.ts:122-129` 的
   `normalizeCodemodeTimeout` 先例）：
   - `undefined` → `config.bash.timeoutMs`（**默认 30 秒**；测试与实际 config 值比，不写死
     30000 —— `BASH_TIMEOUT_MS` 可以覆盖它）
   - 非数字 / 非有限数 / ≤ 0 → 抛中文错误（「bash: timeoutMs 必须是正数（单位毫秒）」）
   - 其余先 `Math.floor`（小数毫秒向下取整）；取整后 ≤ 0 也按非法抛错；再
     `Math.min(..., BASH_MAX_TIMEOUT_MS)` 截到 10 分钟（不静默超限）
3. `parameters` 加 `timeoutMs`（`number`）。description 里的默认值用
   `${config.bash.timeoutMs}`、上限用 `BASH_MAX_TIMEOUT_MS` 拼出来（当前默认即
   「默认 30000，最多 600000」——不把默认写死，否则被环境变量覆盖时说明书会撒谎）。
   `execute` 里算出 `timeoutMs` **总是**传给 `runner.run`（`undefined` 已归一到 config 值）；
   `details` 里带 `termination`（见下）。
   `guidelines` 加一条：预计会久的命令可一开始就传 `timeoutMs`（只说明参数存在；超时后是否重试由模型自己判断）。
4. **结果形状**：`BashResult.cancelled: boolean` → `BashResult.termination?: BashTermination`，
   其中 `BashTermination = "timeout" | "cancelled"`（从 runner 导出，工具层复用）。
   运行时把原来的 `killProcess` 包成 `terminate(reason)`：
   - 定时器到期 → `terminate("timeout")`
   - `signal` abort → `terminate("cancelled")`
   - 只在 `termination === undefined` 时记原因并杀一次（先到先得，原来的 `killed` 守卫
     一起收进去）；`proc.on("close")` 里 `exitCode = termination === undefined ? code : null`。
   - 正常退出时 `termination` 不设（`details` 里省略该字段）；close 时清定时器、摘 abort
     监听的既有逻辑保留，不能再被旧定时器改写原因。
   `details` 同步从 `cancelled` 换成 `termination`：`{ exitCode, termination?, truncated }`。
5. `bashStatusNote` 的输入改成 `{ exitCode, termination, timeoutMs, pwshErrorCount }`：
   - `timeout` → `[命令超时：运行超过 N 秒被终止]`，`N = timeoutMs / 1000`（普通的十进制
     写法：30_000→30、3_000→3、250→0.25，不造「保留两位」之类的舍入）。**不说「调大再
     重试」**，也不在结果里提 `timeoutMs`；是否重试、怎么改参数由模型自己判断。
   - `cancelled` → `[命令被用户取消]`
   - 退出码 / pwsh 报错 / 干净的其余三格不动。
6. **为什么默认不改**（用户拍板）：默认 30 秒对绝大多数命令是安全网（一个挂死命令不会
   把整条 run 拖很久）；对已知会久的检查命令（`tsc` / `vitest` / `eslint`），由模型
   **主动传 `timeoutMs`**。pi 的 bash（`packages/coding-agent/src/core/tools/bash.ts:43`）
   是 `timeout` 可选、没有默认——我们保留默认 + 给口子，是两者的折中。

**边界 / 坑**

- 超时与 abort 可能同一刻到：先设的 `termination` 为准，不再二次改。
- 超时后被 `taskkill /t /f` 杀掉的进程退出码是 `null`，和现有被终止形状一致；判「为什么
  终止」只看 `termination`，不再从 `exitCode === null` 猜。
- `timeoutMs` 是模型的输入：越界截断、非法报错都走纯函数，别在 `execute` 里散算。
- 改 `details` 要同步改测试夹具（`lib/tools/bash/index.test.ts` 的 `runResult` 与
  `details` 断言）；`lib/tools/bash/bash-runner/index.test.ts` 目前**没有**跑真子进程的用例，
  本批补上真子进程的 timeout / abort / 正常退出三个用例（见验证方案 4.2）。

### 3.2a C146 —— 原方案：本轮（run）允许某工具（已改拍）

> ⚠️ 下面这一节是 2026-12-25 中午的 run 级方案；用户看原型后改拍为**会话级**，实施以
> 3.2b 为准。原文保留作时间线，不再按它写代码。

**现状**

- 决策纯函数 `app/api/chat/_pipeline/approval/index.ts:135-150`：suggest 下
  `destructiveHint: true` 的工具 → `{ action: "request" }`（`:148`）；没有任何按 run 的记忆。
- `lib/permission/approval-outcome.ts:18`：`"approved" | "denied" | "timeout"` 三档。
- `app/api/chat/route.ts:358-414` 的 `handleToolApproval`：拿到 `approved` → allow；没有地方记。
- `app/components/approval-dialog/index.tsx:29-31` 只有 `{ allow: boolean }`；界面只有 Y/N。
  危险越界（`outside`，`:67`）是同一张卡片的另一套文案（`:102-114`）。

**设计**

1. **决定**：本轮放行只在 **suggest** 档生效；`never` 仍直接 block（明说的拒绝比记忆优先）；
   `bypass` / `full` 本来就 allow；**越界（`danger`）的确认不提供这个选项**；`secret`
   硬拦仍在最前。`bash` **纳入**（已拍板：按推荐 A）。
2. 类型：
   - `ApprovalOutcome` 加 `"approved-for-run"`。
   - `ApprovalContext` 加 `runAllowedTools?: ReadonlySet<string>`（纯只读视图，测试可直接塞 Set）。
   - `decideToolCall` 在 `never` 拦截之后、`request` 之前：
     `if (needsConfirm && ctx.runAllowedTools?.has(call.name)) return { action: "allow" };`
     —— 走到这里只剩 suggest（full / bypass 已提前返回，never 已在上一支截住）；危险越界
     在 `decideEscape` 里已经 return 了 request，secret 也在更前面 block 了，所以都不受
     放行集影响。
3. **状态住哪**：在 `executeChatRun` 的闭包里建 `const runAllowedTools = new Set<string>()`，
   同一个 run 的每次 `handleToolApproval` 共用它；**不放 globalThis、不写盘、不跨 run**
   （下一次 `executeChatRun` 新 Set）。嵌套调用（codemode / 扩展）走的是同一个
   `beforeToolCall` 闭包，所以同样生效。Set 对象只活在这次 chat 请求的 `executeChatRun`
   里（run 归 runHub 管理的也是这个执行）；传进 `handleToolApproval` 当参数，不要做成模块
   级可变状态。
4. **回传**：`askUserApproval` 的 pending 上记一个「是否允许本轮放行」（有 `danger` 时为 false）。
   `POST /api/chat/approve` 的 body 增加可选 `forRun?: boolean`：
   - `PendingApproval`（`lib/toolApproval.ts`）加必填 `allowRun: boolean`；`askUserApproval`
     写挂起项时按 `!danger` 填它。`run-hub/index.test.ts` 里手写挂起项的地方同步补这个字段。
   - 把「三个布尔 → 结果」抽成纯函数放在现有 `approval/index.ts`（测试进同目录已有的
     `index.test.ts`），例如 `approvalOutcomeOf({ allow, forRun, allowRun })`：
       `allow === false` → `"denied"`；`allow && forRun && allowRun` → `"approved-for-run"`；
       其余允许 → `"approved"`。
     `approve/route.ts` 只做 HTTP 解包（`forRun: body?.forRun === true`）→ 调这个纯函数 →
     `pending.resolve(outcome)`；被允许时仍先 `pending.grant?.()`（越界的 grant 只在
     「按一次」时存在，`allowRun` 为 false 所以不会走到 `approved-for-run`）。
   - 工具名取 `call.name`（服务端手里那个），不接受客户端传工具名。**即使客户端伪造
     `forRun`，`danger` 的请求也只会 `approved`**（`allowRun=false`）。
   - `handleToolApproval` 收到 `approved-for-run` → 先过 `signal?.aborted` 守卫 → 确认没有
     `decision.danger` → `runAllowedTools.add(call.name)` → return `{ action: "allow" }`。
     `approved` 的原有分支（越界带 reason）不动。
5. **客户端**：
   - `ApprovalDecision` / `ApproveParams` / `run-store.approve` 的入参加 `forRun?: boolean`
     （`use-agent-run.ts` 里 `approve` 的那个内联入参类型也有一份旧的
     `session? / persist?`，一起清掉，统一成 `{ allow: boolean; forRun?: boolean }`）。
   - 审批卡加第三个按钮 + 快捷键 `A`（**只在 `!outside` 时出现**）：
     「本轮允许 `bash`」/「本轮允许 `write_file`」。旧文案「只放行这一次。想整轮不打断，
     用上方的权限模式」要改，改成能读出三档是什么。
   - **`A` 的快捷键处理也要判 `outside`**（按键与按钮同一个判据，别只藏按钮）：
     越界请求按 `A` 不调用 `onApprove`。`Y` / `N` / `Esc` 不变；焦点在编辑区时不抢键的
     既有守卫不动。按钮/快捷键都发 `{ allow: true, forRun: true }`。
   - **bash 的文案要如实**：它可执行任意命令、也能访问工作空间外的文件——选中后本轮
     所有 bash 都不再确认。**不沿用 C65 的「本会话允许」**：那是会话级，且当时用户
     说「影响太大」撤回了。
   - 文案口径（HTML demo 会先给用户看）：
     - 普通工具（如 `write_file`）：`Y` 只放行这一次；`A` 本轮允许 `write_file` ——
       **本轮再调用任何 `write_file` 都不再确认（按工具名，不只这个路径）**。
     - `bash`：`A` 本轮允许 `bash` —— **可执行任意命令，也能访问工作空间之外；本轮
       再调用 `bash` 都不再确认（不只这一条命令）**。
     - 越界卡：不出现 `A`；仍然只说明「只对下面这些路径生效一次」。
     - 不再说「想整轮不打断，用上方的权限模式」而不提 `A`（旧提示在有了 `A` 之后会误导）；
       要说明「想在**新一轮**也不问，才用上方权限模式」。
   - 本轮**不做**撤销 chip（已拍板：按推荐 C）。
6. 语义：**「本轮」= 这一次 run（这次用户发起到最终回答），不是会话**。**新 run**（包括
   刷新后新开的 run）重新问；**同一个 run 里刷新页面不重新问**（见下）。同一个 run 里切到
   `never` 后仍 block（放行集不盖过 never），切回
   `suggest` 后这个 Set 仍有效直到 run 结束。

**刷新之后还在吗？（用户 2026-12-25 提出的问题）**

- **生效状态不会丢**：上面这个 `runAllowedTools` 住在**服务端 run 的闭包**里，不挂在
  浏览器上。C27 起 run 归 `runHub` 管、浏览器只是订阅者（见 `app/api/chat/_lib/run-hub/index.ts`
  文件头）——刷新页面只断掉旧 SSE 连接，服务端 run 与闭包都还在；新页面
  `attachLiveStream`（`app/lib/run-store.ts:887` 起）拿到 `snapshot`，接着订阅**同一个 run**。
  所以：刷新后不用重新点，下一次同名工具调用照样直接执行。（要按验证方案真机验一遍。）
- **会丢的只是「看得到的标记」**（如果以后做 chip）：快照走
  `RunSnapshot → RunDraft`，是手工挑字段（`app/lib/run-snapshot.ts:11-48`），现在没有
  `runAllowedTools`。只在浏览器里记 → 刷新后 chip 就没了。想让 chip 也回来，就把
  `runAllowedTools` 放进 `RunState` / `toRunDraft` / `applyRunSnapshot`，服务端放行时发一帧
  （或下次 snapshot 带上）。**这仍然只是 run 快照，不是写进 session**。
- **服务端重启**：内存里的活跃 run、pending approval 也一起没了（`toolApprovals` 也在
  `globalThis` 内存里）；run 本身都不在了，「放行还在、run 没了」这一组合不会发生。
- **要不要写进会话 settings？—不写。** 写 session 意味着「这整个会话从此都不再问该工具」，
  正是你之前说「影响太大」而撤回的 C65「本会话允许」。DSH 的审批也只有 `allowed-once`，
  没有 allow-always / 已记住的规则 / 撤销存储（`packages/interaction/user-approval/README.zh.md`
  「已知限制与延期工作」）。如果确实想要「本会话允许」，那是另一档：需要可见的 chip
  和撤销入口，而且大概率不能把 bash 放进去 —— 另开一项讨论。

**边界 / 坑**

- 「同一工具」是**按名字**——不是「同一个文件」「同一个参数」。按钮文案与提示要说清
  「本轮内再调用 `write_file` 都不再确认（不只这个路径）」，别让用户以为是按参数记。
- 通过 extension 改写过的调用：放行的名字 = 审批时看到的那个名字（`currentCall.name`）。
- `full` 模式下 `toolContext.permits.setUnrestricted(true)` 的既有逻辑不动。
- 不要把 `runAllowedTools` 放进 `RunState` 当持久事实（它是 run 闭包里的临时状态）。
- 旧 C65 的「审批记忆」已经删干净，grep `approved-session|approved-persist` 应该没有残留。

### 3.2b C146 —— 最终方案：本次会话允许某工具（会话级）

> **改拍（2026-12-25 用户看原型后）**：原「本轮允许」太抽象；对照别家常用「本次会话允许」，
> 用户拍板**「直接一步到位：本次会话允许」**。范围由 run 级放大到会话级。C65 在 2026-11-18
> 实现过「本会话允许 bash」并当天撤回（用户：「影响太大」）；这次不是无改动地复活，必须带
> 四条护栏：① `allowedTools` 随会话 settings 持久化（不是 globalThis）；② 按工具名、要用户点
> A 才加；③ 输入台常驻可撤销 chip；④ `never` 仍拦、danger 卡不提供、secret 仍 block，且文案
> 直说 bash 能访问工作空间外。**3.2a 的 run 级设计作废，仅留作时间线。**

**定稿设计**

1. **规则**：只有 `suggest` 下的普通确认卡才出现 A（`!decision.danger`）。点击后把**服务端手里
   的工具名**（`currentCall.name`，扩展改写后的名字）写进当前会话的 `allowedTools`。之后该会话
   任何一次 run 的 `decideToolCall` 在 never 之后、request 之前：
   `if (needsConfirm && ctx.allowedTools?.has(call.name)) return { action: "allow" };`
   full / bypass / secret / 越界的既有顺序不动；`never` 仍优先 block。
2. **存哪（会话 settings）**：
   - `lib/types.ts`：`SessionSettings.allowedTools?: string[]`；`SessionEntry` 的 settings 分支
     也加 `allowedTools?: string[]`（完整快照的一部分，与 `approval` 同级）。
   - `JsonlSessionStore.updateSettings`：`SessionSettingsPatch` 加 `allowedTools?: string[]`；
     未传 = 保持旧名单，`[]` = 清空；写快照时与 approval 一样带上；`getLatestSettings()` 还原。
   - 纯函数放 `lib/approval-mode/index.ts`：`parseAllowedTools(value: unknown): string[]`
     （只留非空字符串、去重、保持顺序）、`addAllowedTool(list, tool)`、`removeAllowedTool(list, tool)`。
     写进 settings 的名单永远经过这个解析。
3. **实时读数（和 C147 一起）**：`lib/session/read/index.ts` 的读数函数返回
   **`readLatestApprovalState(logPath)`**：`{ mode: ApprovalMode; allowedTools: string[] }` 或
   `undefined`。从文件尾找第一条 `settings`，`resolveApprovalMode` 解析 mode、
   `parseAllowedTools` 解析名单；没有 settings / 读失败 → `undefined`（调用方回退 run 开始时的
   快照「mode + allowedTools」）。`handleToolApproval` 每次被调用都现读一次；`allowedTools`
   新建 `Set` 传进 `ApprovalContext`——**不要**再把名单关在 `executeChatRun` 的闭包里，也不要
   用 run 开始时那份 store。这样新增 / 撤销在下一次工具调用就生效。
4. **审批回传**：
   - `lib/permission/approval-outcome.ts` 的 union 加 `"approved-for-session"`。
   - `PendingApproval`（`lib/toolApproval.ts`）加 `sessionId: string`、`allowForSession: boolean`；
     `askUserApproval` 的输入加 `sessionId`，写挂起项时 `allowForSession: danger === undefined`。
   - `POST /api/chat/approve` body 加可选 `allowForSession?: boolean`；纯函数
     `approvalOutcomeOf({ allow, allowForSession, canAllowForSession })` 放现有
     `approval/index.ts`（测试进同目录 index.test.ts）：`!allow` → denied；
     `allow && allowForSession && canAllowForSession` → approved-for-session；其余允许 → approved。
     **danger 请求即使伪造 body 也只会拿到 approved（一次）**。
   - 工具名一律取 `pending.toolName`（挂起时写入的 `call.name`），不接受客户端传工具名；新增名单
     的入口**只有**这条「真实挂起了一项非越界审批」的路径，不另开客户端可调用的「添加」接口。
5. **落盘在哪做（成功才 resolve）**：`approve/route.ts` 先做判定；若为 approved-for-session：
   - 用**新建的** store（`createSessionStore(sessionId)`，读磁盘最新 entries）→
     `parseAllowedTools(current)` → `addAllowedTool(..., pending.toolName)` →
     `resolveSessionModel({ store })` → `store.updateSettings({ model: resolved.ref, allowedTools: next })`。
     **不能用正在跑的那个 run 的 store**：它的 entries 是 run 开始时的快照，可能把 C147 刚写的
     新 `approval` 用旧值覆盖。落盘成功后才 `pending.resolve("approved-for-session")`。
   - 写盘失败（磁盘错 / 没有模型可解析）：**降级为只放行这一次**（`resolve("approved")`），
     响应 `allowedForSession: false`，下次会再问；不假装记成功。
   - 这个写入逻辑抽成共享辅助 `rememberAllowedTool(sessionId, tool)`（放 `app/api/chat/_lib/`
     下），被 approve 路由与撤销路由共用；不两处各写一份。
6. **撤销（chip）与读回**：
   - `GET /api/chat/approval-mode` 的响应扩成 `{ mode, allowedTools: string[] }` ——
     `useApprovalMode` 本来就在加载时调它，不用多一个首屏请求。
     `POST /api/chat/approval-mode`（切模式）也把没被冲掉的 `allowedTools` 一并回给客户端，
     这样切换模式的响应就能直接更新 hook 的完整快照，不必多发一个 GET。
   - 新路由 `DELETE /api/chat/allowed-tools?sessionId=…&tool=…`：用同一个共享辅助把工具名从
     名单里删掉并返回 `{ allowedTools }`；会话不存在 404，参数非法 400。只删不加。
   - `useApprovalMode` 返回 `{ mode, allowedTools, onChange, onRevoke, refresh, error }`；
     按 sessionId 缓存 `{mode, allowedTools}`，切会话重读。点 A 成功后 page 调一次 `refresh()`
     把 chip 点亮；`onRevoke(tool)` 成功后更新为响应里的名单，失败走 error 横幅。
   - `Composer` 在 `ApprovalModeMenu` 后面渲染 chip 组（名单非空才显示）。整颗是 `<button>`：
     `bash · 本次会话已允许 ×`，点击即撤销，`title` / `aria-label` 写明
     「撤销：本次会话不再允许 bash」。样式沿用琥珀（范围更大的许可），组可换行。
7. **客户端文案（已由用户定调）**：
   - 按钮：`A` + **`本次会话允许 bash`** / **`本次会话允许 write_file`**（只在 `!outside`
     出现；`A` 快捷键同样只在 `!outside` 生效——藏按钮和拦按键两处都要做）。
   - 按钮下范围说明（琥珀）：
     - bash：`本次会话允许 bash：这个聊天里以后调用 bash 都直接执行，不再弹确认卡（按工具名，
       不只这一条命令；新开消息也不问）。输入台上会出现 bash · 本次会话已允许 ×，点 × 撤销。
       bash 可执行任意命令，也能访问工作空间之外。`
     - 其他工具（如 write_file）：`本次会话允许 write_file：这个聊天里以后调用任何 write_file
       都不再确认（按工具名，不只这个路径）。输入台上会出现可撤销的标签。`
   - `Y` 的提示：`Y 只放行这一次；下次调用 bash 还会问。`
   - 越界卡：`越界操作只能按 Y 放行这一次；「本次会话允许」不适用于越界。`
   - `ApprovalDecision` / `ApproveParams` / `run-store.approve` / `use-agent-run.ts` 的入参统一
     `{ allow: boolean; allowForSession?: boolean }`；顺手删掉 `session? / persist?` 死字段。
   - 客户端 `{ allow: true, allowForSession: true }` 只来自 A 按钮 / 快捷键。
8. **语义**：**「本次会话」= 侧栏里的这条聊天**。它在后续消息、刷新、服务端重启后都还在
   （settings 落盘）；新会话、删会话、清空会话（reset 删文件重写头）都没有这份名单。
   切 `never` 仍拦；切回 suggest 时名单仍有效（名单与模式各管各的）。撤销后下一次工具调用
   重新读 settings、立即恢复询问。
9. **继承 / 不改**：`full` 的风险确认框、越界 danger、secret 硬拦、bypass 语义、C147 的运行中
   切模式都不变。DSH 的审批只有 allowed-once——这是用户明确选择超越 DSH 的便利，不写成
   DSH 对齐。

**边界 / 坑（按新方案）**

- **`bash` 不参与路径越界判定**：允许 bash 一次 session = 整个会话里 bash 都不再问（命令访问
  工作空间外也照跑）。A 只放在普通 bash 卡（bash 本来就进不了 danger 分支），范围说明必须
  直说这一点；不能靠「危险框没有 A」来兜它。
- 名单只对需确认的（`destructiveHint`）工具有意义；只读工具不弹也不记，没声明的工具照旧直接
  放行（C83）。
- `updateSettings` 写的是完整快照：`allowedTools` 必须像 `approval` 一样在模型 / 思考 / 审批
  更新时被保留；`session.store` 与 `session.read` 两处都要有测试。撤销 / 新增之后，正在等你
  的那张卡不中途改判；下一次 `handleToolApproval` 才读新名单。
- 同一会话跨请求并发：approve 与 approval-mode 都是「每次新建 store 再整份快照」；真机里不要
  在同一瞬间并发点 A 和切模式（验收不测这个竞态）。

### 3.3 C147 —— 运行中切换权限模式

**现状（三把锁 + 一个缓存坑）**

- `app/api/chat/approval-mode/route.ts:69-78`：`runHub.hasActive(sessionId)` → **409**
  `session_busy`（HTTP 409 = 冲突）。
- `app/api/chat/route.ts:206-207`：一次 run **只读一次** `resolveApprovalMode(...)` 存成
  `const approvalMode`；`:379` 的 `getApprovalMode: () => approvalMode` 永远返回那份快照。
- `app/components/composer/index.tsx:214-218`：`<ApprovalModeMenu disabled={run.loading} />`。
- 还有个坑：`JsonlSessionStore.getLatestSettings()`（`lib/session/store/index.ts:258-278`）
  读的是这个 store 在**创建时**读进内存的 entries；另一个请求 append 的 settings 它看不见。
  所以不能只把 `approvalMode` 改成 `store.getLatestSettings()` 就完事。

**设计**

1. **解锁 UI**：`composer/index.tsx` 的 `ApprovalModeMenu` 去掉 `disabled={run.loading}`
   （textarea 的 disabled 不动；运行中输入仍不可用）。`ApprovalModeMenu` 的 `disabled`
   prop 从此没有调用方，连同组件里的 guard 一起删掉（不留死开关）；文件头
   “运行中禁止切换”的注释改掉。`use-approval-mode.ts` 为 C146 扩展 allowedTools /
   onRevoke / refresh（见 3.2b），原有 error 通道与 onChange 方式不变。
2. **解锁接口**：`approval-mode/route.ts` 删掉 `runHub.hasActive` 的 409 分支。
   同时删掉只为 409 引入的 `runHub` import、更新文件头注释（运行中允许切）。
   其它（模型 / 思考档位）路由的「运行中不可改」**保持**——只有权限模式这一条放开。
3. **真·实时读数**：在 `lib/session/read/index.ts` 新增并导出
   `readLatestApprovalState(logPath)`，一次返回 `{ mode, allowedTools } | undefined`（定义见
   3.2b 第 3 条）：
   - `stat(logPath)` 拿大小 → `linesBackward(logPath, size)` 从文件尾往前读。
   - 跳过非 `settings` 行与解析不了的坏行（尾部并发写入可能是半行）；**找到第一条
     `settings` 就停**——它是最新快照。`approval` 走 `resolveApprovalMode`（合法四档原样、
     缺失/非法回退默认档；**不要跳过缺 approval 的 settings 去找更早那条**）；
     `allowedTools` 走 `parseAllowedTools`（缺失 / 非法 → []）。
   - 整个文件没有任何 `settings`、或读失败 → 返回 `undefined`，调用方回退 run 开始时的
     `initialApprovalMode` + `initialAllowedTools`；一次读数失败不许打断工具调用。
   - 不加缓存（这正是要实时）；测试放同目录已有的 `index.test.ts`。
4. **每次工具调用前读一次**：`handleToolApproval` 的入参把 `approvalMode` 改名为
   `initialApprovalMode`，另加 `initialAllowedTools: readonly string[]`、`sessionId` 与
   `logPath`（来自 `location.logPath`）。函数开头：
   ```ts
   const latest = await readLatestApprovalState(logPath);
   const mode = latest?.mode ?? initialApprovalMode;
   const allowedTools = new Set(latest?.allowedTools ?? initialAllowedTools);
   ```
   然后 `toolContext.permits?.setUnrestricted(mode === "full")` →
   `decideToolCall(call, { ... getApprovalMode: () => mode, allowedTools, annotations })`。
   `executeChatRun` 在开头从 `store.getLatestSettings()` 取 mode 与 allowedTools 作初始值，
   `beforeToolCall` 每次把 `sessionId` 和 `logPath` 传给 `handleToolApproval`。
   **不能**只读一次快照；也不能用运行中那个 store 的 `getLatestSettings()`（见上）。
   注意 `readLatestApprovalState` 是 async 的——要在 `setUnrestricted` 与 `decideToolCall`
   之前 await 完，下一次工具调用重新读。
5. **切 full 的风险确认**：`ApprovalModeMenu` 已有的确认框（`:46-53`、`:91-129`）不动；
   `full` 的 `acknowledged` 勾选仍由 UI 把门。服务端 `POST` 仍只认合法枚举。
6. 现有 `useApprovalMode` 的 error 通道还在：万一仍失败（例如以后谁把 409 加回来），
   composer 会显示——不改。

**参考：DSH / pi / pi-web 怎么做（2026-12-25 在 `E:\agents-read\` 读的一手代码）**

- **pi 没有内置权限 / 审批系统**：`pi/README.md` 的「Permissions & Containerization」
  明说 “Pi does not include a built-in permission system…”。它只有一个示例扩展
  `pi/packages/coding-agent/examples/extensions/permission-gate.ts`：在 `tool_call` hook 里
  匹配危险命令 → `ctx.ui.select(..., ["Yes","No"])` 问一次，**没有模式状态、没有记忆**，
  所以「运行中切模式」它给不了参考。pi 的 `--approve` 是「信任项目本地文件」，不是审批模式。
- **但 pi 的 plan-mode 示例扩展是个成熟的「模式切换」参考**
  （`pi/packages/coding-agent/examples/extensions/plan-mode/index.ts`）：
  1. `/plan` 命令 / `Ctrl+Alt+P` 随时 toggle（`:129-165`）。状态 `planModeEnabled` 由
     `pi.appendEntry("plan-mode", { enabled, … })` 写进会话（`:120-142`），`session_start`
     读回（`:356-367`）→ 重启 / 恢复还在。
  2. 开 / 关立即 `pi.setActiveTools(...)` 变更工具可用性（`:108-118`）；`tool_call` hook
     每次现读 `planModeEnabled` 拦不在白名单的 bash（`:167-178`）→ 下一次工具调用就受
     新状态约束，不用等 run 结束。
  - 启示：**模式是会话里的事实（可恢复）、切换即时生效、每次调用现读**——和 DSH 同构。
- **pi-web 没有「审批模式」**（搜 `permission` / `approval` 没有这个功能）；它最接近的是
  **工具预设**（`pi-web/lib/tool-presets.ts`）：`configured` / `none`（仅聊天）/ `read-only`
  （`read,grep,find,ls`）/ `default` / `full`，选过的预设写进会话的
  `pi-web:tool-selection` 条目（`pi-web/docs/agents/tools.md:4`）。
  - 它**运行中禁止切换**：服务端 `pi-web/lib/rpc-manager.ts:380` 直接
    `if (existing.isRunning()) throw refusal("Cannot change tools while the session is running", 409)`；
    界面 `pi-web/components/ChatInput.tsx:2990` 是 `{!isStreaming && onToolPresetChange && (…)}`
    —— 跑着的时候连选择器都不渲染。
  - 原因看实现就懂：它的预设是**真换工具**（`setActiveToolsByName`），跨到「仅聊天」还会
    重建整个 session wrapper（`rpc-manager.ts:388-404`）——这会改给模型的工具表 / prompt，
    半路切会打断在跑的 run。
  - **它和我们的「审批模式」不是同一种东西**：suggest / bypass / never / full 不换工具表、
    不改 wrapper，只改「下一次工具调用要不要问人」——这恰好是 DSH 的 `approval/policy`
    （DSH 允许运行中改）。
- **DSH 有完整的权限预设（permission presets）**，代码在
  `deepseek-harness/packages/interaction/permission-presets/src/index.ts` 与
  `deepseek-harness/packages/interaction/user-approval/src/index.ts`：
  1. **状态是会话里的事件**：`permission/preset` / `sandbox/mode` / `approval/policy`
     都追加进 Session 日志；有效值由 session projection 折出来（`effectivePolicy()` /
     `approvalStateOf()`）。
  2. **每次审批请求现读**：`request()` → `decide()` 里才调 `this.effectivePolicy(session)`
     判 `never`（`user-approval/src/index.ts:294-302`）——不是 run 开始时的快照。
  3. **切换路径**：composer 的 `PermissionSelect` 调 `/permission <preset>` 命令
     （`ui-permission-presets/src/client/index.ts:122-131`）→ 服务端 append 事件 +
     `setApprovalPolicy`；`setPolicy(agent, policy)`（`user-approval/src/index.ts:212-223`）
     还会给下一步注入一条「The user changed the approval policy from … to …」用户消息。
  4. **运行中不禁用**：`PermissionSelect.tsx:188` 的 `disabled = locked || busy`，`locked`
     来自 `InputBar.tsx:150-151` 的 `disabled = removed || inert || !live || blocked`——
     **没有「正在跑」这一项**（`blocked` 是「没选模型」这类 composer 阻塞，不是 run）。
     也就是说 DSH 的权限选择器在回答进行中照样可以点。
  5. **审批只允许一次**：`allowed-once` 是唯一授权；没有「本会话允许」。
- **我们照哪几条**：① 「每次工具调用现读当前模式」——我们的 store 是每请求一份的内存
  快照、看不到别的请求 append 的 settings，所以不能照抄 `getLatestSettings()`，要按上面
  第 3 条从文件尾读 settings 条目；② 模式照旧持久化进会话 settings（已有的
  `updateSettings`，等价于 DSH 的 append 事件），新请求 / 新 run 会读到；③ UI 与接口
  不再因 `run.loading` / `hasActive` 拒绝——和 DSH 的「运行中可选」一致；
  ④ **不照搬** DSH 给模型的切换通知：我们的系统提示词本来就不告诉模型审批模式
  （它从工具结果知道被拒），没有要同步的模型可见快照。若以后要给模型看模式，再加。
- **pi-web 的教训也要记住**：它禁的是「换工具表」（要重建 session，会动给模型的工具声明）；
  我们的 C147 只改审批决策规则、不动工具表、不动 wrapper，所以照 DSH 放行；如果哪天做
  「运行中换工具集 / 换模式档位」，那是 pi-web 那种「必须等 run 结束」的场景，别混进来。

**边界 / 坑**

- 「对下一次工具调用立即生效」= 以 POST 成功、`updateSettings` 落盘后为界；**正在等你
  点头的那次**不会因为切模式而变（那时审批卡也盖住了输入台）。有个很短的窗口：点下到
  POST 写完之间如果下一轮工具调用已经进来，可能还按旧模式 —— 可接受，写进验收说明。
- 「切到 never」→ 需确认的工具 block；「切回 suggest」→ 再按（每次现读的）本次会话允许
  名单决定：名单里有的照 C146 自动放行，其余重新逐次问。
- 模式快照还会被 `_pipeline/request-view` 记进请求观察页：那是「这次请求构建时」的
  记录，不会重写历史，不需要动。
- 写 settings 的请求用一个新的 store；它会带上 `resolveSessionModel` 解析出的 model，
  与现有 POST 路径一致。

### 3.4 C148 —— grep（及同构的 find）接受文件路径

**现状**

- `lib/tools/grep/index.ts:29-33` 的 `path` 说明写「搜索起点目录」；`:52-56` 只做
  `resolveInsideWorkspace`；`:62` 直接 `listFiles(rootDir, workspaceRoot)`。
- `lib/tools/shared/index.ts:24-43` 的 `listFiles` 第一条就是 `readdir(dir)` →
  传文件时抛 `ENOTDIR`（系统错误「不是目录」）。
- 第一次 run turn 5/6/24 撞到后模型退回 `bash` + `Select-String`（又多一次审批）。
- 同构：`lib/tools/find/index.ts:28-32` 也是「搜索起点目录」+ `:48` `listFiles` —— 同样
  会在传文件时炸。本次顺带一起修（同一 helper）。

**参考：pi / DSH 怎么定义 grep 的 path（2026-12-25 读的一手代码）**

- **pi**（`pi/packages/coding-agent/src/core/tools/grep.ts`）：参数 `path` 写
  “Directory or file to search (default: current directory)”（:22）。execute 先
  `isDirectory`（:151-183，stat）再决定怎么调 ripgrep：目录 → cwd=searchPath、参数 `"."`；
  文件 → 直接把这个路径交给 rg。结果路径：目录时相对 searchPath、文件时 `basename`
  （:189-197）。
- **DSH**（`deepseek-harness/packages/fs/tool-fs-search/src/grep.ts`）：参数 `path` 写
  “File or directory to search. Defaults to the session workspace; a relative path
  resolves against it.”（:291）；`buildGrepCommand` 把它原样放到 `--` 后交给 ripgrep
  （:115-120）—— rg 本身就接受文件或目录；返回前用 `toWorkdirRelative` 统一成工作区
  相对路径（:343-345）。
- **结论**：两家的 `path` 都是「文件或目录」，是我们自己的实现只写了目录分支。
  实现照 pi 的 stat 分支 + DSH 的「路径统一按工作区相对」；不用为此改用 ripgrep
  （现有纯 JS 读文件够用）。

**设计**

1. 在 `lib/tools/shared/index.ts` 加
   `listFilesForSearch(searchPath: string, workspaceRoot: string): Promise<string[]>`：
   - `stat(searchPath)` → `isFile()`：返回 `[relative(workspaceRoot, searchPath)]`
     （单元素，格式与 `listFiles` 的条目一致，供后面 `resolve(workspaceRoot, rel)` 读）。
     显式点名的文件即使以 `.` 开头也要能搜（`listFiles` 跳隐藏项是**遍历目录**时的
     规则，不该挡「用户点名搜这个文件」）。
   - `isDirectory()`：原样走 `listFiles(searchPath, workspaceRoot)`。
   - 不存在：`stat` 的 ENOENT 照原样抛出去（不吞成「无匹配」）。
   - 其它类型（不是普通文件也不是目录）：照旧交给 `listFiles` 让 `readdir` 报错；
     不额外猜。
2. `grep` / `find` 的 execute 改调这个 helper；`path` 说明改成「搜索起点：目录（递归）
   或单个文件」。`grep` 和 `find` 的结果格式、`maxResults`、空目录 / 坏正则的既有行为
   全部不动。
3. `list_files` 仍只认目录（它的名字与说明就是目录）；只修 grep/find。
4. 为什么选「接受文件」而不是「只把报错写清楚」：ripgrep 的用法就是
   `rg pattern file`，模型的直觉是对的；接受它少一次报错 + 一次 bash 退回 = 少一次审批。

**边界 / 坑**

- 返回的 `rel` 仍走现在的形状（Windows 上可能是反斜杠路径，既有行为不改）。
- 工作空间外的文件（已获批的一次性通行证）也可作为单文件起点；`relative` 可能是
  `..\\x`，`resolve(workspaceRoot, rel)` 照样读得到。
- 空目录 / 坏正则 / maxResults 截断的原有行为不动（已有测试钉着）。

### 3.5 C149 —— 「仅已加载部分」的诚实标注

**根因（已核实）**

- `app/lib/transcript/index.ts:258-262` 的 `buildTranscript(messages)` 只看调用方给的数组；
  `foldTurn` 的 `:394-397` 用 `timeRangeOf(slice.messages)` 算 `durationMs`。
- `/api/chat/messages` 默认一页 50 条（`lib/session/read/page.ts:22`）→ 长回合被从中间切开：
  `sliceTurns` 在**没有起点的那一页**上会把第一段当成一个 prompt 为空的回合，页头
  「N 条命令 / N 个文件 / N 分 N 秒 / N 步」全部只数已加载部分。
- 实测对得上：4 分 17 秒 = 这一页 50 条消息的时间戳区间 257.36 秒。**按同一个消息时间戳
  口径**把全量 138 条喂给现在的 `buildTranscript`：13 分 47 秒（827,140ms）、137 步、
  30 条命令、25 次写类工具（18 `write_file` + 5 `edit_file` + 2 `delete_file`）。
  复盘里的「13 分 53 秒」是墙钟（从发起到结束）——比消息时间戳口径多 6 秒，两者不矛盾；
  界面显示的是后者，验收也按后者。页面只数到 15 条命令 / 10 个文件 / 45 步。
- **读数口径又拆了一次（2026-12-25 用户看原型后追加）**：原摘要的「N 步」和「写了 N 个
  文件」都不是它们字面说的东西（实测）：
  - 尾页 45 步 = **26 次工具调用**（15 bash + 6 `write_file` + 2 `edit_file` + 2
    `delete_file` + 1 `read_file`）+ 16 段思考 + 3 段过程文字。全量 137 步 = 82 次工具
    （bash 30 + 写类 25 + 读类 23 + 搜索 2 + 提问 2）+ 45 段思考 + 10 段过程文字。
  - 尾页「写了 10 个文件」= 10 次 write 类**调用**，实际只涉及 **8 个不同路径**；全量
    「写了 25 个文件」= 25 次调用、**16 个路径**。把调用数说成文件数是错的。

**设计（已定案：诚实标注 + 读数口径改对；不改服务端取数）**

> **读数口径（用户 2026-12-25 追加拍板）**：把右侧的「N 步」干掉；过程组头只报
> 「**跑了 N 条命令 · 调用了 N 次工具 · 用时**」。不再显示按类别取的摘要，所以
> 「写了 N 个文件」也一起去掉。样本：尾页 `跑了 15 条命令 · 调用了 26 次工具 ·
> 4 分 17 秒`；加载到开头后 `跑了 30 条命令 · 调用了 82 次工具 · 13 分 47 秒`。

0. **读数怎么算**：在 `app/lib/transcript/index.ts` 加纯函数
   `countToolCalls(steps): { total: number; commands: number }`：
   - `total` = `kind === "tool"` 的步数（**含** bash；不算 reasoning / text / note）。
   - `commands` = 其中 `category === "command"` 的步数（当前就是 bash）。
   - `ProcessGroup` 不再调 `processSummary` / `CATEGORY_LABEL`（都删掉，别留「写了 N 个
     文件」这句假话），改成拼「跑了 N 条命令 · 调用了 N 次工具」；非零才出现，两个都为 0
     时只显示用时（和原来 0 步只显示时长一样）。
   - 删掉 `${steps.length} 步` 那个 `processMeta` 元素及 CSS；`partial` 标签接在
     `processLabel` 后。`title` 改为完整读数（`head`），别再用旧的类别摘要。

1. `TranscriptTurn` 加可选 `partial?: boolean`（含义：**这一回合的开头不在已加载窗口里**）。
   只有被截断的那个回合带 `partial: true`；完整的回合不带这个字段（不是 `false`），
   既有的 `toEqual` 类断言才不用跟着改。
2. `buildTranscript(messages, options?: { hasEarlierMessages?: boolean })`：
   - 把现在内联的回合起点判据抽成 `isTurnStart(message)`；
   - 第一条消息**不是**回合起点、且 `hasEarlierMessages === true` → 第一个 slice 标
     `partial`。
     即：只有「上面还有页但页的第一条不在回合起点」才标；读到了开头（`olderCursor === null`）
     或第一页首条本来就是 user 消息 → 不标。
   - 实现：`isTurnStart(m)` 就是现在 `sliceTurns` 里那三个角色判据（user 且不是技能注入 /
     compactionSummary / notice）——抽出来给 `sliceTurns` 与 `buildTranscript` 共用，
     不许留两份写法；`foldTurn` 只对 `index === 0` 的那个回合加 `partial: true`。
3. `app/page.tsx:185`：
   `buildTranscript(messages, { hasEarlierMessages: chat.history.olderCursor !== null })`，
   `useMemo` 的依赖加 `chat.history.olderCursor`。
4. UI：`Transcript` 给 `ProcessGroup` 传 `partial={turn.partial === true && !live}`；
   `ProcessGroup` 加可选 `partial?: boolean`，为真时在 `processLabel` 之后渲染一个
   **独立的、始终可见的**「**仅已加载部分**」小字（`flex: none`，不跟长
   `processLabel` 一起被省略号吞掉；`title` 写清「更早的消息还没加载，这里的用时和计数
   只算已加载的部分」）。**命令数 / 工具调用数照旧只按已加载部分算**（它们是真的），
   不猜、不补。
   加载到开头后 `turn.partial` 不再为真，标注自动消失，数字变成整回合的真值（无需另存
   —— `messages` 已有全量）。视觉细节（字号 / 颜色 / 分隔符）由 HTML demo 定。
5. **为什么现在不做「服务端回合级汇总」**（这是另一个可选方案）：
   - 需要在 `/api/chat/messages` 里对页首那个回合继续向更早翻页（这次的会话单回合 138 条
     = 再多读 2 页），算完再随页带回、走客户端的新状态字段；
   - 牵动 `HistoryPageResult` / `run-store` / `RunState` / 缓存 / `buildTranscript` 的
     入参与 `ProcessGroup` 的计数覆盖，且和还没定案的 **C134（长会话按需读取）** 的
     目录 / 汇总边界打架；
   - 本批先把「显示假的总数」变成「明说只算了已加载部分」。真值显示等 C134 的汇总能力
     再做（或者以后拍板「现在就做准确汇总」）。

**边界 / 坑**

- `partial` 只影响「开头被截断的**第一个** slice」；后面的 slice 都以回合起点开头，是完整的。
- 流式中的最后一个「进行中回合」不标（它走的是实时计时器，不是 `durationMs`）；
  若加载的历史开头被截断，那个历史回合照标。
- `refreshAfterDone` 会把长 run 的完整草稿换回尾页 → 标回来；正是这次看到的现象。
- `chat.history.olderCursor` 的含义是「还有更早的页」；若它非空但第一页首条恰是 user 消息
  → 不标（实现里用 `isTurnStart` 判，不只看 cursor）。
- `compactionSummary` / `notice` 也算回合起点（与 `sliceTurns` 同一判据）。

### 3.6 实施顺序（每步都能单独跑验证）

> 原型已出且已按用户反馈改过：`workspace/prototype-session-friction.html`（C146 会话级 +
> 撤销 chip、C147 运行中解锁、C149 新读数）。用户已拍板「本次会话允许 / 直接一步到位」，
> 按这版实施；原型随后同步成最终文案。

1. **C148**（独立、最短）：`shared` 的 `listFilesForSearch` → `grep` / `find` 改调 →
   三个测试文件的用例（`shared`、`grep`、`find`）。
2. **C145**（独立）：`bash-runner` 的 `termination` → `tools/bash` 的 `normalizeBashTimeout`
   / 参数 / `bashStatusNote` / `details` → 两个测试文件；真子进程用例放
   `bash-runner/index.test.ts`。
3. **C149 纯函数**：`transcript` 的 `isTurnStart` / `partial` / `countToolCalls` + 测试
   （先不做 UI）。
4. **C146 + C147 后端**（共用一次 `handleToolApproval`，一起改、一起测）：
   - 类型与纯函数：`approval-outcome.ts`、`toolApproval.ts`、`lib/types.ts`；
     `lib/approval-mode` 的 allowedTools 解析 / 增 / 删；`session/store` 的快照保留与清除；
     `approval/index.ts` 的 `allowedTools` 分支 + `approvalOutcomeOf`；
   - 读数：`lib/session/read/index.ts` 的 `readLatestApprovalState`（mode + allowedTools）；
   - 服务端：`chat/route.ts`（每次现读）、`approve/route.ts`（pending → 落盘 → resolve）、
     `_lib/` 的共享落盘辅助、新 `DELETE /api/chat/allowed-tools`、`approval-mode` GET 扩
     allowedTools；
   - 挂起夹具：`approval/pending/index.test.ts`、`run-hub/index.test.ts` 补 sessionId /
     allowForSession。
5. **C147 解锁 + C149/C146 UI**：`approval-mode/route.ts` 删 409 与 import、
   `approval-mode-menu` 删 `disabled`、`composer` 去掉传参并加撤销 chip；
   `approval-dialog` 第三按钮 / `A` / **会话级文案** / 注释；
   `use-approval-mode.ts` + `services/chat` 接 allowedTools 与撤销；
   `page.tsx` 审批后 `approval.refresh()`；`transcript`、`process-group` 的
   `partial` 标注 + 新读数（删 `N 步` 与 `写了 N 个文件`）；`page.tsx` 传
   `hasEarlierMessages`；客户端 `types.ts` / `use-agent-run.ts` / `run-store.ts` 用
   `allowForSession`，清掉 `session? / persist?`。
6. **收尾**：4.1 全部门禁 → 真机验收（4.2）→ 详案补实测 / 写终态 → `PLAN.md` 搬去
   `7.3.7 已交付` → `check-plan` → 展示改动等确认，**不是用户的明说就不 push**。

预期改动文件（含测试）：~30 个，~700–1000 行；**不含** `lib/agent/index.ts`（红线）。

## 四、验证方案

### 4.1 每次改完必跑的门槛

| 门槛 | 命令 | 通过判据 |
|---|---|---|
| 类型 | `node node_modules/typescript/bin/tsc --noEmit --incremental false` | exit 0 |
| 相关单测 | `node node_modules/vitest/vitest.mjs run <相关文件>` | 全绿 |
| 全量单测（收尾） | `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' test` | 全绿（只允许既有 skip） |
| Lint | `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' lint` | exit 0 |
| 格式 | `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' format:check`（或对改动文件跑 prettier） | 通过 |
| 池子 | `node scripts/check-plan.mjs` | 「池子：一致 ✅」 |
| 红线自检 | `git diff --name-only` | **不出现 `lib/agent/index.ts`**（若出现：停下走 pi 对照 + 用户拍板） |

> 若 DSH 自带 pnpm 撞 store 版本（`runDepsStatusCheck` 之类），按 AGENTS 的说明用上面的
> `C:\Users\25082\AppData\Local\pnpm\pnpm.CMD`，不要 `pnpm install`。

### 4.2 逐项测试与真机验收

| ID | 自动测试（新增 / 改） | 真机验收（人眼） |
|---|---|---|
| C145 | ① `normalizeBashTimeout`：`undefined` → `config.bash.timeoutMs`；`1234.9` → `1234`；`600001` → `600000`；`0` / 负数 / `NaN` / `Infinity` / 字符串 / `null` 抛 `/正数/`。② `bashStatusNote`：`timeout + timeoutMs=30000` 精确等于 `[命令超时：运行超过 30 秒被终止]`（3_000 → 3 秒）；文本**不含**重试建议 / `timeoutMs`；`cancelled` → `[命令被用户取消]`；退出码 / pwsh 报错 / 干净三格回归。③ `execute`（spy `BashRunner.prototype.run`）：不传 → run 收到 `config.bash.timeoutMs`；传 `60000` → 收到 60000；`run` 返回 `termination: "timeout"` / `"cancelled"` → 正文对应、`details.termination` 对应；正常退出时 `details` 不带 `termination`（或 `undefined`）。④ `bash-runner` 真跑子进程：睡 5 秒 + `timeoutMs: 1000` → `termination: "timeout"`、`exitCode: null`；约 300ms 后 `AbortController.abort()` → `"cancelled"`；正常 `exit 0` → `undefined`（测试要有自己的超时 / 清理） | 发一条让模型跑「约 35 秒」命令、并在任务里点名让它传 `timeoutMs: 60000` 的消息：跑完不被砍（不传时仍按 30 秒）；再要一条 `timeoutMs: 3000` 的（或直接调工具传）→ 只报「命令超时」、不劝重试；中途点停止 → 报「命令被用户取消」；两条提示不同 |
| C146 | ① `decideToolCall`（`ApprovalContext.allowedTools`）：suggest + 需确认 + 名单含该工具 → `allow`；不含 → `request`；`never` + 已允许 → 仍 `block`；`danger` 越界 + 已允许 → 仍 `request(danger)`；`secret` 写 + 已允许 → 仍 `block`；只读工具 / bypass / full 回归。② `approvalOutcomeOf`：`allow=false` → `denied`；`allow=true + allowForSession=true + canAllowForSession=true` → `approved-for-session`；`canAllowForSession=false`（danger）→ `approved`；`allowForSession=false` → `approved`。③ `askUserApproval` 挂起项：普通请求 `allowForSession:true`、danger 请求 `allowForSession:false`，且带上了 `sessionId`；`run-hub` 的挂起夹具补字段后类型通过。④ `lib/approval-mode`：`parseAllowedTools` 只留非空字符串并去重、`addAllowedTool` 幂等、`removeAllowedTool` 只删目标。⑤ `updateSettings`：`allowedTools` 在改 approval / reasoning / model 时被保留，`[]` 能清空，`getLatestSettings` 能还原；旧 settings 没有该字段 → 默认空名单。 | 同一条会话里：第 1 次 `bash` 弹框有 `A`「**本次会话允许 bash**」，下面的范围说明如实写；点 A 后输入台出现 `bash · 本次会话已允许 ×`；下一次 `bash` 不再弹，`write_file` 仍弹。**发出下一条消息后 bash 仍不问**；刷新页面后 chip 还在、bash 仍不问。切 `never` 后 bash 被 block；切回 suggest 后名单里的仍不问。点 chip 的 × 后，下一次 bash 又弹。越界（danger）没有 A、硬发 `allowForSession` 也只按一次批准；新开一条会话 → bash 重新问。 |
| C147 | ① `readLatestApprovalState`（用真实 `JsonlSessionStore.updateSettings` 写，不手拼 JSON）：写 `approval:"bypass"` + `allowedTools:["bash"]` → 返回 `{mode:"bypass", allowedTools:["bash"]}`；再 `updateSettings({ approval:"suggest" })` → 返回 suggest 且名单还在（证明不缓存、读最新、字段不被覆盖）；再 `updateSettings({ allowedTools: [] })` → 名单为空。中间有非 settings 行（消息）也照样；无 settings → `undefined`；最新 settings 没有 approval → mode 回默认档（不是翻更早的 bypass）；尾部追加半行坏 JSON 也跳过、返回上一个完整 settings 的值；allowedTools 缺失 / 非法 → `[]`。② 现有 `approval-mode` 路由 / 组件测试（若有）全绿；409 的移除由真机验收确认 | 起一条会多次调工具的 run（suggest）；**模型还在生成/工具在跑时**打开盾牌菜单切到 bypass → 下一次工具调用直接执行、不弹框；切回 suggest → 下一次又弹（除非在 C146 的会话名单里）；切 never → block；切 full → 先过已有的风险确认框；切换中不出现「运行中不能切换」（409）的报错。再开一局：bypass 起跑、中途切 suggest，下一次确认工具立刻开始弹；full 切回 suggest 后围栏重新生效（越界不再直接放行） |
| C148 | ① `listFilesForSearch`：传目录 → 与 `listFiles` 一致（含递归、跳过隐藏项）；传单个文件 → `[该文件相对路径]`；显式传一个点开头的文件（如 `.env.example`）也能返回它；不存在的路径抛 ENOENT。② `grep({ pattern, path: "某个文件" })` 命中（含正确 `路径:行号`）；无匹配 → `(无匹配)`；未改过的「传目录递归」回归。③ `find({ pattern, path: "某个文件" })` 命中 / 无匹配 / 不匹配 basename 时为空；目录回归。④ 不存在的路径仍抛错（不吞成「无匹配」） | 让模型「只用 grep 工具在 `src/x.ts` 这个文件里找 X」→ 一次就命中，不再回 `ENOTDIR`、不再退到 bash；find 同样让它在单个文件里找一次 |
| C149 | ① `buildTranscript`：`hasEarlierMessages:true` 且第一条是 assistant / toolResult / 技能注入 → `turns[0].partial === true`；第一条是 user / compactionSummary / notice → 不带；`hasEarlierMessages:false` 或省略 → 不带；两个回合只有第一个可能带；不带 `partial` 的回合 `partial === undefined`（不是 false）。② 没有 `olderCursor` 时与现在结果全同（现有 duration / answeredAt / count 测试回归）。③ `isTurnStart` 抽出来后 `sliceTurns` 的既有边界测试全绿（user、技能注入、compaction、notice）。④ 新纯函数 `countToolCalls`：reasoning / text / note 不算；`total` 数全部工具（含 bash），`commands` 只数 command 类；空列表 0/0。⑤ 组件不再出现「N 步」「写了 N 个文件」；0 工具时只显示用时、有工具无命令时只显示工具数 | 打开 sdesign 那条长会话（`s_2026-12-25T13-34-39-664Z_1bwycw`）：尾页过程组头出现「仅已加载部分」，读数为 **跑了 15 条命令 · 调用了 26 次工具 · 4 分 17 秒**；滚动加载到开头后标注消失、读数变成 **跑了 30 条命令 · 调用了 82 次工具 · 13 分 47 秒**。页面上**没有**「N 步」和「写了 N 个文件」；普通短会话（不足 50 条）不出现标注；加载更早一页后仍是「仅已加载部分」直到 `olderCursor === null` |

### 4.3 真机验收的边界

- **UI 静态 demo 已出**（AGENTS 11.8）：`workspace/prototype-session-friction.html`（单文件，
  直接用浏览器打开）。C146 三段可切：bash / write_file / 越界（改前 vs 改后、可点按钮看
  模拟结果），第三档已按改拍写成 **本次会话允许** 并含撤销 chip 的示意；C147 运行中「建议」
  菜单 disabled → 可点（可模拟三档切换）；C149 尾页（带
  「仅已加载部分」）与已加载到开头（标注消失、整回合数字）可切；读数已按用户反馈改为
  「跑了 N 条命令 · 调用了 N 次工具 · 用时」，删掉「N 步 / 写了 N 个文件」。用户说
  「可以」后才改 `app/` 下的代码。
- 默认不自己开浏览器截图（用户明确要求时才开）。UI 最终由用户人眼看；上面「真机验收」
  列的是用户或经用户同意后我做的步骤。
- 自动测试覆盖不到「模型恰好在哪一帧切模式」「窗口多宽」等时序/视觉问题，靠真机列。

### 4.4 回归面与风险

- **不碰 `lib/agent/index.ts`**（红线；不是本批必要）。`C146` 的状态在会话 settings
  （`lib/types.ts` / store / read）与 `app/api/chat` 的审批路由；`C147` 只改读数与接口锁；
  `C145` 在 `lib/tools/bash`；`C148` 在 `lib/tools/*`；`C149` 在 `app/lib/transcript` 与
  UI 标注。预计 ~30 个文件（含测试），~700–1000 行改动（含测试与文档）。**这不是
  「一点点」**：审批链路动到 settings / types / pending / approve / route / UI 六处，C145
  动结果形状，C149 动 `buildTranscript` 的调用契约——都要求全量回归。
- 旧的 `cancelled` 字段消费者只有 bash 自身与测试（已 grep），但 `details` 会进会话
  文件/trace：旧会话里已存的 `details.cancelled` 仍在，只是新写入的形状变了，读取方不依赖。
- `run-store` 的 `approve` 类型与 `use-agent-run.ts` 的内联 `approve` 入参里各有历史死字段
  `session/persist`，一起清掉（别让旧语义混进来）。
- **C147 的 409 解锁**可能让人在 run 进行中把模式切来切去：每次切换都会往会话 append 一条
  settings（现有 `updateSettings` 语义），不是新问题，但真机要看切换很快时最后一次生效。
- **C147/C146 读最新 settings 失败时**回退 run 开始时的 mode + allowedTools，只影响当前
  这次；不要因为一次 `stat` / 读文件失败就让整个 run 抛错。`readLatestApprovalState` 的边界
  （坏行 / 无 settings / 最新 settings 缺 approval 或 allowedTools）由单测钉住。
- **C146 的会话级落盘是完整快照**：approve 路由必须新建 store 读最新 settings 再写；否则用
  run 开始时的旧 store 会把 C147 刚切的审批模式覆盖回旧值。写盘失败只放行这一次并返回
  `allowedForSession:false`，不能假记；真机不测「同一瞬间并发点 A 和切模式」。

### 4.5 实施结果（2026-12-25）

- **代码全部落地**：C145（`bash-runner` / bash tool 两个文件 + 两个测试）、C148（shared +
  grep + find + 三测试）、C149（transcript 纯函数 + ProcessGroup / Transcript + page 传
  `hasEarlierMessages` + 测试）、C147（`readLatestApprovalState` + 去掉 409 / disabled）、
  C146（`allowedTools` 进 settings / store / read / 纯决策 / approve 路由 / 新撤销接口 /
  `useApprovalMode` / 审批卡 A / 输入台 chip / 测试）。
- **自动门禁**：`tsc --noEmit --incremental false` exit 0；全量 `pnpm test` **135 files /
  1871 passed / 2 skipped**（既有 skip）；`node node_modules/vitest/vitest.mjs run
  --pool=threads` 同样全绿（135 / 1871 / 2 skipped）；`pnpm lint` exit 0；本批所有改过 / 新增的
  `.ts/.tsx/.css` 文件 `prettier --check` 通过；`node scripts/check-plan.mjs` 一致；
  `git diff --name-only` 没有 `lib/agent/index.ts`。全仓 `format:check` 仍被用户目录里的
  `.alma-snapshots/*.json` 等**与本批无关**的既有未格式化文件挡住（没有去改它们）。
- **一个与本批无关的偶发**：全量默认池跑了 6 次，其中 3 次在未改动的
  `lib/models/pi-ai-model/index.test.ts`「回放元数据」用例上偶发失败（`result.replay`
  为 undefined）；该文件单独跑通过、`--pool=threads` 全量通过、默认池随后重跑也通过。
  不是本次改动路径；记在这里备查。
- **运行时冒烟**：起着的 dev server 上建了一条临时会话后 `POST /api/chat/approval-mode`
  回 `{ok:true,mode:"bypass",allowedTools:[]}`，`GET` 同形；`DELETE /api/chat/allowed-tools`
  撤销不存在的工具回 `{allowedTools:[]}`。临时会话随后已删，没改用户现有会话。
- **真机观察 1（2026-12-25 23:46–23:51，新会话 `s_2026-12-25T15-45-31-323Z_ohz5qy`，工作目录
  `E:\work-space\sdesign`）**：
  - **A 生效、后续 bash 不再等**：第 1 次 `bash` 的消息在 23:46:21.944 生成完，接着停了
    4.92 秒；23:46:26.863 会话 settings 多出 `allowedTools:["bash"]`（model / reasoning
    保留），1 毫秒后这条 bash 开始执行。到 23:46:43.471 切 bypass 之前又有 6 次 bash，都是
    上一工具一结束 / 消息一生成完就接着执行（没有审批等待），其间没有任何 settings 写入。
    ⇒ A 按钮写盘、放行挂起项、同一 run 后续同名工具不再问，数据成立。
  - **运行中切模式生效**：23:46:43.471（run 仍在，模型正在思考）settings 变成
    `approval:"bypass"`，`allowedTools:["bash"]` 没丢；之后第一次需要审批的写类工具
    `write_file`（23:47:53.755）以及后面所有 `write_file` / `edit_file`，从消息生成完到
    开始执行的间隔都是 0–10 毫秒。没有 409。⇒ C147 成立。
  - **撤销写盘生效**：23:47:14.672 settings 去掉了 `allowedTools`，同时 `approval:"bypass"`、
    model / reasoning 都还在；会这样改的只有 chip 的 ×。**但当时是 bypass，所以
    「撤销后恢复弹框」这条没有被这次会话证明**。
  - C145：28 次 bash 里 13 次带 `timeoutMs: 300000`；最长一次 bash 24.3 秒，没有超时 / 被取消。
  - C148：这 3 次 grep / find 的 path 都是目录或默认，没有单文件用例。
  - C149：用 `/api/chat/messages` 三页核对（共 123 条）：尾页 50 条 → **13 命令 / 25 工具 /
    1 分 49 秒** + 「仅已加载部分」（首条是 assistant）；加载到 100 条 → **21 / 53 / 4 分
    38 秒**（仍部分）；加载到顶 123 条 → **28 / 67 / 4 分 58 秒**，首条是 user，标注消失。
    这是按 `buildTranscript` 的算法重算的读法。
- **还没验证**：这条会话只有 1 条用户消息，所以「下一条消息仍不问」「刷新 / 重启后还在」
  「新开会话重新问」未覆盖；切 bypass 前没有写过文件，所以「`write_file` 在 suggest 下仍要弹」
  未覆盖；`never` 仍拦、越界卡没有 A、伪造 `allowForSession` 只放一次、撤销后恢复询问也未在
  这次发生。C145 的 30 秒默认超时 / 超时文案 / 取消文案，C148 的单文件 grep / find 仍待真机。
  用户 2026-12-25 说「不验了，分批 commit 吧」：以上保持为**未覆盖项**，不再补验，直接交付。

### 4.6 每条终态（2026-12-25）

> 五条都完成。真机覆盖范围见 4.5；没被真机走到的分支由自动测试覆盖或保持为未覆盖项，
> 用户已决定不再补验。

| ID | 终态 | 交付内容 / 证据 |
|---|---|---|
| C145 | **完成** | 默认 30 秒不变；`bash` 新增可选 `timeoutMs`（上限 600000）；`BashResult.termination` 区分 timeout / cancelled，两种提示分开且超时不劝重试。自动测试全绿；真机 13 次带 `timeoutMs: 300000` 的调用未触发超时（超时 / 取消文案未真机验）。 |
| C146 | **完成** | 落成用户改拍的「本次会话允许」：审批卡 A + settings.allowedTools + 输入台可撤销 chip + `DELETE /api/chat/allowed-tools`。真机 A 后同一 run 6 次 bash 直接执行；撤销写盘成功；新消息 / 刷新后的持续性未真机验。 |
| C147 | **完成** | 去掉运行中切换的 409 与菜单 disabled；每次工具调用现读最新 settings。真机运行中切 bypass 后写类工具直接执行。 |
| C148 | **完成** | `grep` / `find` 的 `path` 接受单个文件，目录回归不变。单测覆盖；单文件真机未验（用户决定不再补验）。 |
| C149 | **完成** | 尾页「仅已加载部分」+ 新读数「跑了 N 条命令 · 调用了 N 次工具 · 用时」，删掉「N 步」「写了 N 个文件」。真机 / API 分页核对：13/25/1:49 → 21/53/4:38 → 28/67/4:58。 |

## 五、拍板记录

### 已拍（用户 2026-12-25）

| 项 | 决定 |
|---|---|
| **C145** | **默认维持 30 秒**；只加 `timeoutMs` 口子（上限 10 分钟、非法参数报错）。超时 / 取消分开回话不变。 |
| **C146** | 初拍 run 级「本轮允许」；**用户看原型后改拍为「本次会话允许」**（会话级，随会话 settings 落盘，带可撤销 chip）。详见 3.2b。 |
| **C149** | 按推荐：先做「**仅已加载部分**」的诚实标注；准确汇总留给 C134。**同日追加（2026-12-25 看原型后）**：过程组头只报「跑了 N 条命令 · 调用了 N 次工具 · 用时」，**删掉「N 步」和「写了 N 个文件」**——前者把 26 次工具 + 19 段思考 / 文字算成了「45 步」，后者把 10 次写类调用说成了 10 个文件（实际 8 个路径）。 |
| **C147** | **定案（用户 2026-12-25 确认）**：按 DSH——运行中允许切换权限模式，**每次工具调用现读**会话文件里的最新 settings；不开新工具表、不动提示词。pi-web 的「运行中禁止切工具预设」是因为它会换工具表 / 重建 wrapper，不是审批策略这条。 |

### C146 的 A / B / C（最终；B / C 已被同日改拍覆盖）

| # | 结论 |
|---|---|
| **A 包含 bash 吗** | **包含**：bash 是 55 次弹框里的大头；用户后来选会话级，所以接受「整个会话里 bash 不再问，包括访问工作空间外」；文案必须照实写；`never` 仍拦。 |
| **B 放 run 还是 session settings** | **最终放会话 settings**（初拍是 run 级，已改拍）：`allowedTools` 与 `approval` 同一条 settings 快照，后续消息 / 刷新 / 重启都还在；新会话没有。 |
| **C 要不要做 chip + 撤销** | **最终要做**（初拍不做，已改拍）：输入台 chip `bash · 本次会话已允许 ×`，点击撤销；会话级放行必须有可见的撤销口。 |

## 六、本批明确不做

- **B23（run 内上下文自保）**：不是这次复盘找到的问题（上次改无界循环时入的池），且必须动
  红线 `lib/agent/index.ts`（要先精读 pi → 对比 → 展示 → 你拍板 + 独立 commit）。不塞进本批。
- **sdesign 缺 jsdom**：那是目标仓库的依赖问题，不是 statve 的代码。
- **需求一开始太模糊 / 新会话丢上下文**：这是对话与产品层面的成本，没有本批的代码落点。
- **加回轮次上限**：不。第二次 55 轮是模型自己收敛的；这次的动作是给工具口子，不是砍腿。
- **C134 / C135**：长会话按需读取与前端虚拟滚动，未定案的大项，不在这 5 条里。
