# B1 审批升级三步 —— 详案

> 状态：⏳ 排队（2026-08-26 定案，待用户确认后开工）
> 参考：Reasonix `internal/permission/bash_readonly.go` + `internal/shellsafe/*.go`；CodeWhale `crates/execpolicy/src/approval_mode.rs` + `crates/tui/src/approval_log.rs`

## 一、功能描述

现在 bash 和所有写操作**全量弹框**（`app/api/chat/route.ts` 的 `TOOLS_NEEDING_CONFIRM`）。三步升级：

1. **① 只读命令放行**：`Get-Content foo.txt` / `git status` / `dir` 这类只读命令不再弹框，直接执行（写操作照旧弹框）
2. **② 分级模式**：审批从"二元（弹/不弹）"升级为信任档位（suggest 默认 / bypass 全放 / never 全拒），env 可切
3. **③ 审批日志**：每次弹框 + 用户决定落 JSONL（审计 + 复盘），成对校验防日志损坏

## 二、参考对照与取舍

### ① 只读命令放行（核心教学点：静态命令分析）

**抄 Reasonix shellsafe** 的设计：

- `readOnlyCommands`（单命令表）：cat/head/tail/ls/find/grep/echo/pwd/whoami/wc/stat/ps/diff/man/… + **PowerShell 观察性 cmdlet**（get-childitem/get-content/get-item/get-location/get-process/select-string/…）——Reasonix 已为 pwsh 列了窄表，我们直接适配
- `readOnlyPrefixes`（子命令表）：`git log/status/diff/show/tag/blame/grep/ls-files/rev-parse/…`、`go vet/doc/list`、`npm ls/view` 等——**子命令不在表里 = 不自动放行（fail-closed）**：`git push`、`git branch`（无 list 旗标）都不放行
- **fail-closed 规则**（关键安全底线）：
  - 命令含 shell 语法特征（`|` `&` `;` `<` `>` `$` `"` `'` 反引号 等）→ **不自动放行**（管道/重定向/替换可走私写操作）
  - 危险参数拦截（Reasonix `nestedReadOnlyArgsSafe`）：`find -exec/-delete`、`sort -o`、`git diff --output`、`sed -i` 等"只读命令带写参数"→ 不自动放行

**取舍（诚实交代）**：Reasonix 用 Go 的 `mvdan.cc/sh/v3` 完整 bash AST 解析器（能精确处理管道/替换/重定向）；我们 JS/TS **没有同等解析器**，方案用**词法近似**：

- 取命令首词（trim → split 空白 → 去引号）→ 查只读表
- 含任何 shell 语法特征 → 直接 fail-closed（弹框）
- **后果**：`Get-Content a.txt` 放行，`Get-Content a.txt | Select-String x` 弹框（保守）——**宁可多弹框，不可漏放行**。这是安全边界，不是可用性妥协。

### ② 分级模式（信任档位）

**抄 CodeWhale `approval_mode.rs` 四档**：Suggest（默认）/ Auto（自动审查）/ Bypass（YOLO）/ Never。

我们做**三档**（Auto 暂不做，见"为什么不做"）：

| 档位 | 行为 | 用途 |
| --- | --- | --- |
| `suggest`（默认） | 现状 + ①只读放行 | 日常 |
| `bypass` | 除 secret 硬拦截外全部 allow | 调试/教学演示（YOLO） |
| `never` | 需确认工具全部 block | 演示/保险 |

- 配置：`lib/config.ts` `approval.mode`，env `APPROVAL_MODE` 覆盖（对齐现有 env 口子风格）
- **Shift+Tab 循环切换**（CodeWhale 交互）：**本次不做**，后端模式接口就位、前端 UI 留给用户自己调

### ③ 审批日志（审计 + 复盘）

**抄 CodeWhale `approval_log.rs` 核心**：

- `ApprovalReceipt`：`{ phase: "asked" | "decided", approvalId, toolCallId, toolName, outcome?, createdAt }`
- JSONL **append-only** 追加（`<id>.approval.jsonl`，放会话 JSONL 同目录 `.sessions/`）
- **成对校验**（抄 `ApprovalReplay`）：asked 必须有唯一匹配 decided、id 不重复、approvalId == toolCallId——日志损坏能发现，不静默
- 不做的：锁文件（我们单进程无并发写竞争，CodeWhale 的 8 线程竞争测试场景我们用不上）

## 三、实施方案

### 新增文件

| 文件 | 内容 |
| --- | --- |
| `lib/permission/readonly.ts` | 只读命令表 + `isReadOnlyBash(command)` 纯函数（词法拆分 + fail-closed） |
| `lib/permission/readonly.test.ts` | 只读判定单测（表覆盖 + fail-closed 各形态） |
| `lib/permission/approval-log.ts` | `appendApprovalReceipt` / `loadApprovalReceipts` / 成对校验 |
| `lib/permission/approval-log.test.ts` | 追加/读回/成对校验单测 |

### 修改文件

| 文件 | 改动 |
| --- | --- |
| `lib/config.ts` | `approval.mode: "suggest" \| "bypass" \| "never"`（env `APPROVAL_MODE`，默认 suggest） |
| `app/api/chat/route.ts` | `handleToolApproval`：bash 分支先查 `isReadOnlyBash` → 放行；按 mode 分支；弹框记 asked、决定记 decided |

### 验收标准

1. `Get-Content foo.txt`、`git status`、`dir` → **不弹框**直接执行
2. `Set-Content`、`git push`、`rm` → 仍弹框
3. 含管道/重定向/变量/引号的命令（`Get-Content a \| Select-String x`、`git status > out.txt`）→ 仍弹框（fail-closed）
4. `APPROVAL_MODE=bypass`：写命令不弹框直接执行；`=never`：写命令直接拒绝
5. 每次弹框 + 决定落 `.approval.jsonl`，成对完整；重启后能读回
6. `tsc --noEmit` + vitest 全绿

## 四、为什么不做（讨论结论记录）

- **不做完整 shell 解析器**：JS 无 mvdan/sh 等价物，词法 + fail-closed 已守住安全底线；完整解析器是"精确度"不是"安全性"（fail-closed 下两者都安全，只是弹框率不同）
- **Auto 档暂不做**：与 suggest 行为等价（都是"自动审查 + 弹框"），做了是空档，等有"危险分级"需求再补
- **Shift+Tab 循环 UI 不做**：用户 UI 自己调，后端接口就位即可
- **日志锁文件不做**：单进程追加无并发竞争，CodeWhale 的多线程场景我们用不上

## 五、教学点（做完复盘用）

1. **静态命令分析的信任边界**：词法近似 vs 完整 AST——精确度取舍 + fail-closed 原则（安全底线不靠猜）
2. **审批 = 信任模型**：二元弹框 → 信任档位（suggest/bypass/never），Bypass/Never 是学习环境的调试工具
3. **审计日志设计**：append-only JSONL + 成对校验——简单可靠，日志损坏能发现
4. **为什么"只读放行"安全**：放行的不是"命令"而是"已证明无副作用的行为"（Known + 零写入 + 无语法走私）

---

## 六、实现后补记（2026-08-26 完成，实测 + 用户反馈）

> 按 AGENTS.md 第 10 条：同功能演进记在一个文件，保持时间线。

### 实际实现与方案的差异（决策变更）

1. **④ 前端面板：方案"UI 留给用户" → 实际做了**。用户期望 B1 增强包含前端（Reasonix 的确认面板有三档选项），且我最初的设计被用户否了两次：
   - 第一版"小尺寸居中模态 + 三档递进填充"→ 用户嫌**小家子气**
   - 第二版抄 Reasonix 布局（**内嵌消息流卡片**，非模态）：header 警告图标 + subject（工具+参数）+ actions 按钮带快捷键徽标（Y/A/P/N）→ 用户认可
   - 用户追加三点修正：① 卡片出现要 scrollToEnd（否则贴输入框像"浮在上面"）② **按钮独占一行**（全宽纵向）③ **bash 命令从 JSON 壳提取单独渲染**（大字代码样式，其他工具才渲染 JSON）
2. **② 模式切换：方案"env 切" → 实际加运行时切换**。用户指出前端没配置入口；查证 pi/codex/DSH/CodeWhale/Reasonix **全部有运行时切换入口**（/settings、/permission、Shift+Tab）——三档模式不是自创（pi 的 ask/always/never 与我们一一对应）。新增 `lib/approvalMode.ts`（globalThis 可变）+ `/api/chat/approval-mode` 接口 + 前端三档控件（建议/YOLO/禁止，语义色实心）
3. **outcome 扩展**：`"approved" | "approved-session" | "approved-persist" | "denied" | "timeout"`——日志里能区分用户选了三档里的哪一档（审计信息量）
4. **记忆实现**：session = globalThis 内存 Map（`Map<sessionId, Set<toolName>>`，跨 worker 可见）；persist = `.sessions/approval-rules.json`（`{ tools: [...] }` 排序数组）。**存储位置 = 信任有效期**（内存=本会话，磁盘=跨会话）
5. **判定顺序**（信任成本从便宜到贵）：一直允许（磁盘）→ 本会话允许（内存）→ 只读静态分析（fail-closed）→ 弹框
6. **面板位置再改（2026-08-26，用户要求"像 askUser 悬浮在输入框位置"）**：审批卡从"消息流内嵌"挪到**底部决策区**（与 askUser 卡共用 `decisionBar` 容器，输入框隐藏、卡片占据其位置，钉在底部永远可见）。触发原因：内嵌在消息流里要滚动才能看到；askUser 卡钉在输入区不用找。连带：`scrollToEnd` 依赖去掉 pendingApproval（卡不在消息流里了）、`.askBar` 更名 `.decisionBar`（提问卡/审批卡共用）。**保留了原设计的非模态与快捷键 Y/A/P/N**——只是位置变了

### 踩过的坑（下次别踩）

- **测试描述里的中文引号**（`"记住后跨"读取"可见"`）被 TS 当成字符串边界 → TS1005。测试文案避免嵌套引号
- **卡片"浮在输入框上"**：不是布局 bug，是 `pendingApproval` 变化没触发 `scrollToEnd`——卡片出现在视口底部。滚动依赖要加 `pendingApproval`
- **bash 参数是 `{ command: "..." }` JSON 壳**：直接渲染 JSON 用户看不清命令，要提取 `args.command` 单独渲染
- **按钮横向一排**用户不接受，要**独占一行全宽**（操作台大档位感）

### 单元测试审查（2026-08-26，vitest 方法论：枚举分支对照覆盖）

**发现 4 处实现缺陷（测试没兜住）**——同一类："子命令表只读、但参数能走私写操作"，对照 Reasonix `nestedReadOnlyArgsSafe` 参数级检查逐条核对才暴露：

| 命令 | 原判定 | 修复 |
| --- | --- | --- |
| `git tag v1.0`（创建 tag） | 误放行 | 拦截（只在列出时只读） |
| `go env -w GOBIN=x` | 误放行 | 拦截（env -w/-u） |
| `npm audit fix` | 误放行 | 拦截（audit fix） |
| `cargo check/doc` | 误放行 | cargo 整表去掉 → fail-closed |

**教训**：fail-closed 的底线是"宁可多弹框，不可漏放行"，这 4 处全是**漏放行**方向；补测试要靠对照参考源码的参数级检查清单，不是凭感觉。另补：decided 必须带 outcome（审计核心信息）、损坏 JSON fail-closed、脏数据空集兜底、append 重复 ask 拒绝。

**补测后**：readonly 22 + approval-log 14 + approval-memory 10 = 46 用例（permission 目录），全量 20 文件 164 用例全绿。

### 参考项目查证结论（回答"三档是不是自创"）

| 项目 | 档位 | 切换入口 |
|---|---|---|
| pi | ask / always / never | /settings |
| codex | on-request / never | CLI |
| DSH | workspace-write(ask) / danger-full-access(never)，outcome 有 yolo | /permission + UI |
| CodeWhale | Auto / Bypass / Suggest / Never | Shift+Tab |
| Reasonix | yolo / auto 等 | 模式命令 |

→ 信任档位是参考项目普遍设计，运行时切换入口也是标配——都做了。

---

## 补记（2026-11-11）：审批侧车 `approval.jsonl` 已删除（C52）

**删了什么**：`lib/permission/approval-log/`（模块 + 20 条测试）· `app/api/chat/route.ts` 里的两处 `appendApprovalReceipt` · `SessionManager.delete` 里的侧车删除。

**为什么**：审计价值被轨迹覆盖 —— 审批决策本来就作为 `tool_permission` 事件进轨迹（`lib/agent/index.ts:271`，带 `action` / `reason` / 改写前后参数）；而侧车**只有人写、没人读**（`loadApprovalReceipts` / `replayApprovalReceipts` 的调用者只有它自己的测试）。保留它 = 多一个文件、一条路径、141 行模块陪跑。

**后果（写进已知限制）**：不再有"独立成表"的审批史。要查「这个会话批准过什么」，去翻它目录下的 `trace.*.jsonl`，按 `tool_permission` 事件筛。

**顺带**：`ApprovalOutcome` 类型从被删模块搬到 `lib/permission/approval-outcome.ts` —— 因为 `lib/toolApproval.ts` 还在用它，而 lib 不许依赖 app。

---

## 补记（2026-12-08）：三个模式的**现状**一页说清

> 为什么写这一节：**改变过太多轮**（四档弹框 → 两档、名字白名单 → 工具自声明 → 判据再收窄、MCP 批准门删除），
> 到 2026-12-08 用户原话：「**咱们改了好多版了 好多东西我都忘了**」。
> ⇒ 本节是**现状快照**，不是历史。历史见下一节的时间线。

### 一、它们在哪、怎么切

- 页面左下角「审批 建议 / YOLO / 禁止」；接口 `GET|POST /api/chat/approval-mode`（带 `sessionId`）
- 状态住 `globalThis.__approvalModes`（`lib/approval-mode/index.ts`）——**每个会话各一份、互不影响**（2026-12-21 改）；内存态，切会话 / 刷新保留，服务重启恢复默认
- 默认值来自 `config.approval.mode`（`APPROVAL_MODE` 可配），默认 `suggest`

### 二、判定顺序（三种模式共用同一条链）

```
① 硬性策略：写 secret / 秘密 的文件  → block（永不弹框，连问的机会都没有）
② 越界（文件工具，PATH_TOOLS）       → 按模式：建议=弹危险框 / YOLO=block / 禁止=block
③ 模式                              → YOLO=放行
④ 注解判据 + never                   → never 且"需要确认"= block
⑤ 需要确认？                         → 需要=弹框（建议模式）
⑥ 默认                              → 放行（+ list_files 缺 path 时补 "."）
```

**"需要确认"的判据只有一条**（C83 4.3，2026-12-07 起）：`annotations.destructiveHint === true`。

### 三、总表（2026-12-08 的真相）

| 情况 | 建议 `suggest` | YOLO `bypass` | 禁止 `never` |
|---|---|---|---|
| 只读工具（`read`/`grep`/`find`/`list`/`todo`/`skill`/`web_fetch`/`web_search`/`tool_search`/`ask_user`） | 放行 | 放行 | 放行 |
| 破坏性内置（`bash`/`write`/`edit`/`delete`/`write_note`） | **弹框** | 放行 | **拒绝** |
| MCP 工具，server **没声明注解**（常态） | **放行** ← 2026-12-07 改的 | 放行 | **放行** ← 连带后果 |
| MCP 工具，声明 `destructiveHint` | 弹框 | 放行 | 拒绝 |
| 文件工具**越界**（工作空间外） | **弹危险框**：按钮是「仍要执行」+ 列绝对路径 | **拒绝** | 拒绝 |
| 软链指向工作空间外 | 拒绝 | 拒绝 | 拒绝 |
| 写文件名含 `secret`/`秘密` | 拒绝 | 拒绝 | 拒绝 |
| `bash` 的命令内容 | **不分析**，一律弹框 | 放行 | 拒绝 |
| 弹框里能选 | `Y` 允许 / `N` 拒绝（`Esc` 也算拒绝） | —（不弹） | —（不弹） |
| 审批超时 | 默认 **5 小时**（`APPROVAL_TIMEOUT_MS`），超时=拒绝 | — | — |

### 四、变更时间线（为什么变成今天这样）

| 日期 | 改了什么 | 为什么 |
|---|---|---|
| 2026-08-26 | B1 四步：分级模式 + 四档弹框（Y 允许 / A 本会话 / P 一直 / N 拒绝）+ 审批日志 | 初版 |
| 2026-11-11 | 删审批侧车 `approval.jsonl`（C52） | 只写不读；轨迹里的 `tool_permission` 已覆盖 |
| 2026-11-17 | **删审批记忆**：四档 → 两档；`bash` 不再"只读命令自动放行" | 按工具名记"允许"太粗——人当时看的是那个路径/那条命令，记住的却只是名字 |
| 2026-11-18 | （**否掉**）C65 bash「本会话允许」：实现后当天撤回 | 用户：「这个影响太大了」——bash 不参与越界判定，放行≈YOLO 的 bash 部分 |
| 2026-12-01 | MCP 工具一律弹框（`mcp__` 前缀补丁） | 名字白名单对**运行期**出现的工具必然失效 |
| 2026-12-03 | 删名字白名单 → 每个工具**自己声明**（`annotations`） | 同上；判据从"名字"换成"声明" |
| 2026-12-04 | C83 前半：删「每台 MCP server 批准一次」的门 + `enabled` 开关 | 用户：「approve 这玩意一点用没有，单纯添加心智负担」 |
| **2026-12-07** | **C83 后半：判据收窄成「只有明确声明破坏性才问」** | 用户：「只在危险动作上弹框」；MCP 工具大多不声明注解 ⇒ 每把都问 |
| 2026-12-08 | 本节 + 更正 `lib/config` 里那段过期说明 | 用户：「改了好多版了，好多东西我都忘了」 |

### 五、三个仍在的不一致 / 坑（别当成"设计"）

1. **`bash` 不在越界判定里**（`lib/permission/tool-escape` 的 `PATH_TOOLS` 只有文件工具）——
   因为命令里的路径没法静态解析。⇒ **YOLO 下 bash 事实上没有围栏**（能 `cat` 任何文件），
   而文件工具越界仍被拒绝。**同一件事两种行为**；要不要统一是一条待拍板（见 `PLAN.md` 池子）。
2. **`never` 对"缺注解的工具"是放行**（C83 的连带后果）。`never` 的语义一直是
   "**需要问的**一律拒绝"，不是"拒绝一切"；缺注解 ⇒ 不需要问 ⇒ 照常执行。
3. ~~**模式是进程级、不是会话级**：切一次，所有会话一起变。~~（2026-12-21 随 C27 多会话验收已改为按会话独立，见文末补记。）

（另：`list_files` 缺 `path` 时补 `"."` 的改写只发生在"建议"分支；`bypass`/`never` 不补 ——
但 `list` 工具自己也会兜底默认 `"."`，所以**没有实际影响**，这里只是解释得清。）

### 六、代码地图

| 住哪 | 管什么 |
|---|---|
| `lib/approval-mode/index.ts` | 模式状态（`globalThis` 下按 sessionId 各存一份）+ 默认值解析 |
| `app/api/chat/_pipeline/approval/index.ts` | **判据**（纯函数 `decideToolCall`，全部决策在这一处） |
| `app/api/chat/route.ts` 的 `handleToolApproval` | **副作用**：推 `tool_permission_request` 帧、挂起 Promise、发一次性凭据、越界获批补审计 |
| `lib/permission/tool-escape` | 越界判定（`PATH_TOOLS` 名单 = 只有文件工具） |
| `app/components/approval-dialog` | 弹框（两档；越界时按钮文案变「仍要执行」） |
| `app/components/approval-mode-menu` | 三段切换器 |
| `lib/permission/approval-outcome.ts` | `approved` / `denied` / `timeout` |

### 补记（2026-12-21，随 C27 多会话验收）：审批模式改为每个会话独立

- **触发**：用户验收 C27 时发现“一条会话选了 YOLO，切到别的会话也像 YOLO”——旧设计是进程级一份，在多会话并行下会串。
- **现在的语义**：服务端 `sessionId → ApprovalMode`（存 `globalThis` 的 Map，不写盘）；没设过的会话取 `config.approval.mode` 默认（通常是「建议」）。切会话、刷新页面保留各会话自己的值；服务重启全部恢复默认。`GET|POST /api/chat/approval-mode` 必须带 `sessionId`；工具审批决策按该 run 的 `sessionId` 读取。
- **前端**：`useApprovalMode(currentId)` 按会话读写；请求观察页显示的也是该会话自己的模式。
- **顺带修正**：`lib/approvalMode.ts` 迁到 `lib/approval-mode/index.ts` 并补单测（实现与测试同目录）。上面“设计 / 代码地图”里旧的进程级描述是当时的历史，以此补记为准。
