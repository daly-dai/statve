# C83 · MCP 信任模型重做：删掉批准门，危险动作才问

> 一句话：**「每台 server 批准一次」这道门挡不住任何真实威胁，只是替自己加了一次点击。**
> 换成：配置即授权（直接连）+ 用户真正需要的**开关** + 调用审批**只问危险动作**。

## ① 需求

> 池子行原文（2026-12-03 改写后）：
>
> | C83 | **MCP 信任模型重做**：删掉「每台一次 `/mcp approve` + 改配置就重批」这道门 —— 配置即授权，直接连；用户真正需要的是**开关**（`/mcp disable <别名>`）；调用审批收窄成「**只有明确声明破坏性的工具才问人**」，只读/未声明的不再弹框 | 用户原话见 2.1；一手对照 pi-web（`E:\work-space\pi-web-build`） | `doc/plan/c83-mcp-trust.md` | 见 ⑤ | 未开始 |

## ② 依据

### 2.1 用户原话（2026-12-03，两次）

1. 「说实话 approve weather 这个本身就是对用户的负担」
2. 「所以我感觉没必要什么 approve 这玩意一点用没有 单纯添加心智负担 还有就是 可以借鉴一下 pi-web 他如果调用 mcp 是怎么操作的」
3. 拍板（问「调用时还要不要弹框」）：「第二个」= **要，但只在危险动作上**（破坏性/写操作问一次，只读不问）。

### 2.2 pi-web 怎么做（一手代码 · 2026-12-03 实读）

仓库 `E:\work-space\pi-web-build`。

| 环节 | 做法 | 一手位置 |
|---|---|---|
| 配置 | Settings › MCP 面板。有一个**粘贴框**：URL、命令行、`pi \| claude \| codex \| gemini mcp add …`、Claude / Cursor / VS Code / Zed / opencode 的 JSON、Cursor / VS Code 的 install link，全部转成自己的 `mcp.json` | `lib/mcp-import.ts`（纯函数：浏览器预览 + 服务端复验） |
| 连接 | **没有「批准」这一步。** 每台一个开关（`enable` / `disable`）、可整组开关、可只在某个项目里启用（`set-in-project`）、有「测一下」（`test`）、OAuth 的 `sign-in` / `sign-out` | `app/api/mcp/route.ts` 的 action 分支、`components/McpConfig.tsx` |
| 信任边界 | 在**项目**，不在每台 server：不受信任的项目，`.pi/mcp.json` **整份忽略** | `lib/project-trust.ts`、`components/ProjectTrustDialog.tsx` |
| 调用 | 模型直接调 `mcp__<server>__<tool>`，**不问人**。唯一拦截是一条 `tool_call` 策略：会话处于**只读档**（工具选择里没有 `bash`/`edit`/`write`）且工具没标 `readOnlyHint: true` ⇒ **直接 block**（把原因回给模型），不弹框 | `lib/mcp-read-only-policy.ts` |

它自己把这条策略的边界写在文件头注释里，值得原样记住：

> The hint comes from the server: the policy keeps the model from writing through a tool by mistake, **it does not defend against a malicious server**.

⇒ 连 pi-web 都不假装"注解 = 安全"：**注解防误操作，不防恶意服务**。我们的批准门也没有防住恶意服务（见 2.4）。

### 2.3 我们自己现在有多重（实测计数）

- 每台 server：一次 `/mcp approve <别名>`（还得先知道有这个命令）。
- **改一个 `env` 值 / 换一个包版本** ⇒ 指纹（把 `command+args+env+cwd` 哈希成一串）变 ⇒ 回到 `pending`，**再批一次**。
- 调用时：`needsHumanConfirm` 现在的判据是「**缺注解就问**」⇒ 绝大多数 MCP server 不声明注解 ⇒ **每次调用都弹框**。
- 今天 weather 的实操：写配置 → 敲 approve → 连上；如果明天改 `WEATHER_UNITS`，全套重来。

### 2.4 为什么「连接前批准」挡不住任何真实威胁

判据只有一条：**能改 `<数据根>/mcp.json` 的人，本来就能在这台机器上执行任意命令** —— 那个文件的内容就是一条要跑的命令（`npx -y @dangahagan/weather-mcp@latest`）。所以这道门拦不住攻击者，只拦得住**用户自己手滑**。

而"手滑"最真实的场景是**AI 替用户写配置**（C84）——那时该问的是「AI 写的这份，你要不要」，而不是「你刚才自己写的这份，要不要再点一次」。

## ③ 原状态格存档

原 C83 = 「给模型一把写 MCP 配置的工具」。那条**没有消失**，它是同一个信任问题的另一半（**谁写的配置决定要不要问**），已拆成 `C84` 独立一项。

## ④ 详细设计

### 4.1 删掉什么（清单，一处不漏）

| 位置 | 现在 | 之后 |
|---|---|---|
| `lib/mcp/approvals/` | 指纹记档 + `isApproved` / `saveApproval` / `loadApprovals` | **整个模块删除**（被 4.2 的 state 取代） |
| `lib/mcp/runtime/index.ts` | `approvedNames` 过滤、`onApprovalsWritten` 回调、两文件指纹比较、`approve()` | 只剩**一份** state 文件；`approve()` → `setEnabled()` |
| `lib/mcp/manager/index.ts` | `pending` 状态、`approve(name)` | `stopped`（= 用户停用）与 `idle` 两种静止态；`setEnabled(name, bool)` |
| `lib/commands/mcp/index.ts` | `/mcp approve <别名>` | `/mcp disable <别名>` / `/mcp enable <别名>` |
| `app/api/mcp/approve/route.ts` | 临时脚手架 | 删除（`servers` 路由保留） |
| `lib/mcp/prompt/index.ts` | 「已配置但未启用」那节（提醒用户去批准） | 「已停用」那节（提醒用户敲 `/mcp enable`） |
| `app/api/chat/_pipeline/approval/index.ts` | 缺注解就问 | 只有明确破坏性才问（4.3） |

⚠️ **红线不动**：`lib/agent/index.ts` 一行都不碰（审批在管线层，引擎不认识"问不问"）。

### 4.2 换成什么：一个开关，不是一道门

新状态文件 `<数据根>/mcp-state.json`（取代 `mcp-approvals.json`）：

```json
{
  "version": 1,
  "disabled": ["weather"],
  "seen": { "weather": "e4c69efb21cede54…" }
}
```

- `disabled`：用户**停用**了哪几台（等价 pi-web 的开关）。
- `seen`：上一次见到的**指纹**。它不再是门，只用来标「＋ 新增」/「✎ 刚变过」（也就是"可见性"，见 4.4）。

命令：

```
/mcp                      列状态（已连上 / 已停用 / ＋新增 / ✎刚变过 / 配置问题）
/mcp disable <别名>       停用它（下次请求就不给工具了）
/mcp enable <别名>        恢复
/mcp reconnect <别名>     关掉重连（连接卡死时用）—— 保留
```

**为什么不把 `enabled` 写回 `mcp.json`**：那会重写用户手写的文件（丢格式、丢注释、可能丢未知字段）。状态住 state 文件，用户配置永远只由用户/AI 写。

### 4.3 调用审批：判据只剩"明确的破坏性"

| 工具的注解 | 问不问 | 为什么 |
|---|---|---|
| `readOnlyHint: true` | 不问 | 声明只读 |
| `destructiveHint: true` | **问** | 声明的破坏性动作（删/覆盖/执行） |
| 什么都没声明（含 MCP 常见情况） | 不问 | 用户拍板「只在危险动作上」；代价用 4.4 的可见性补 |
| 同时声明 readOnly + destructive | **问** | 自我声明自相矛盾 ⇒ 按最坏处理，不许静默放行 |

**内置工具已审计**（2026-12-03 实读，收窄后行为不变）：`bash` / `write` / `edit` / `delete` / `write-note` 都声明了 `destructiveHint: true`；`read` / `find` / `grep` / `list` / `tool-search` / `todo` / `skill` / `ask-user` / `web-fetch` / `web-search` 都声明了 `readOnlyHint: true`。⇒ 收窄只**放宽了没声明的 MCP 工具**，内置工具的弹框一个都不会少。

### 4.4 可见性替代阻塞

"删门"不等于"不告诉你"。三处照旧/加强：

1. `/mcp` 与 `mcp_status` 的输出里，新增的标 `＋`、指纹变了的标 `✎`（依据 `seen`）—— 用户随时能看出"多了什么"。
2. 连上时把**完整命令 + 参数**打出来（原来 approve 才打印的东西，现在连接时自动打印一次）。
3. 轨迹里每个 MCP 工具调用都能看到来源 server（已有）。

### 4.5 迁移

- 旧 `mcp-approvals.json`：**代码不再读，也不删**（用户数据，擅自删是越权）；`/mcp` 第一次运行时在输出里提一句"旧批准记档已失效，可自行删除"。
- 语义变化要在使用文档写清：**"批准"这个概念从产品里去掉了**。

### 4.6 明确不做

- 不做 `enabled` 字段进 `mcp.json`（跨机迁移的诉求等真有用户提再说）。
- 不做项目级信任（pi-web 那套）—— 我们的会话已经绑定工作空间，没有"项目配置"这一层。
- 不动 `openWorldHint` 的语义（用户没要求，且它不决定问不问）。

### 4.7 风险与缓解（诚实记）

| 风险 | 缓解 |
|---|---|
| 配置被脚本/AI 悄悄加一台 ⇒ 自动起进程（`npx -y` 会拉陌生代码） | 4.4 的 `＋` / `✎` 标注必须显眼；C84 落地后，**AI 写的配置必须用户确认** |
| 没声明注解的 MCP 工具静默执行 | 这是用户明确拍板的取舍；`/mcp` 里标出"该 server 没有声明任何注解"，让用户知道自己在信谁 |
| 删代码面大（7 处 + 一批测试） | 红灯（`tsc` + 单测）为门；分两步提交：① 删批准门 + 开关 ② 收窄审批判据 |

## ⑤ 验收

### 单测

1. `mcp.json` 里有一台新 server ⇒ `toolsForRequest` **直接**给它工具（不再等批准）
2. `/mcp disable weather` ⇒ 下一请求**没有**它的工具，状态显示"已停用"
3. `/mcp enable weather` ⇒ 回来
4. state 文件里的 `disabled` 持久化：重建宿主后仍然停用
5. `seen` 指纹变了 ⇒ `/mcp` 输出带 `✎`；新 server 带 `＋`
6. 审批判据：`readOnlyHint: true` ⇒ 不问；`destructiveHint: true` ⇒ 问；**缺注解 ⇒ 不问**；两者同时声明 ⇒ 问
7. `/mcp approve` 已不存在 ⇒ 报"不认识的参数"（不是静默当成 server 名）
8. 内置工具行为不变（bash/write 仍然弹框）—— 这条是回归防线

### 真机

1. 往 `~/.statve/mcp.json` 加一台新 server ⇒ **不敲任何命令**，下一次请求就带上它的工具（或 `/mcp` 显示"正在连接/已连上"）
2. `weather` 改一个 `env` 值 ⇒ 不出现"待批准"，直接重连
3. `/mcp disable weather` ⇒ 模型侧确实拿不到那 6 把工具（问它"weather 有什么工具"，它答不出来）
4. 声明 `destructiveHint: true` 的 MCP 工具调用 ⇒ 弹框；没声明的 ⇒ 不弹框
5. 数据根恢复原样、无残留子进程

## ⑥ ⚠️ 缺什么才能定案

**已定案**：删批准门（用户拍板）、开关取代（用户拍板"负担"）、调用只问危险动作（用户拍板"第二个"）、state 文件而非写回 `mcp.json`。

仍待定的两件事（都不阻塞本项）：
1. **"＋/✎ 告知条"的 UI 形态**依赖 C85（命令结果区块：输出住哪、回车语义）—— 本项先用 `/mcp` 的输出文本承载，C85 决定后再搬。
2. **旧 `mcp-approvals.json` 是删是留**：本项只做到"不读、不删"，是否要一个清理提示/开关，等 C85 的提示区定了一起做。

## ⑦ 补记（2026-12-04 —— 4.2 / 4.6 被实现推翻，改判）

> 时间线：原 4.2 定「另开 `mcp-state.json`，`enabled` 不写进 `mcp.json`，开关走 `/mcp disable|enable` 命令」
> → 2026-12-04 用户让对照 pi-web 的落点（`lib/mcp-config-read.ts:425` 的 `enabled`、`lib/skill-frontmatter.ts:54`）
> → 用户原话「**按照这个定**」
> → 随后用户看穿「**第二批的删除 我是不是可以理解成 我们已经有启用停用的入口了 以前设计的很多其实没必要了**」
> → 「**不留（`/mcp disable|enable`）没啥太大作用**」。

**改判四条（覆盖 4.2 / 4.6，原文保留不动，以本条为准）**

1. **状态住 `mcp.json` 的 `enabled`**，不建 `mcp-state.json`（4.6 那条「不做 `enabled` 字段进 `mcp.json`」**作废**）。
   4.2 反对写回 `mcp.json` 的理由是「会重写用户手写的文件（丢格式、可能丢未知字段）」——
   这条已经由 `lib/mcp/config-write` 的写手接住了：只改目标键、未知键全保留、原子写、解析失败拒绝写。
   代价照认：**整份重排**（`args` 会从一行展开成多行），见 `c77-c80-config-dialog.md` ⑦-2。
2. **`seen` / `＋新增` / `✎刚变过` 这套标注，第一批不做**（4.4 第 1 条暂缓）。它原本靠 state 文件活；
   没有状态文件之后，为两个标注再开一个文件不划算。留作单独一条（等 `C85` 的命令结果区块定了一起看）。
3. **开关的唯一入口 = 配置弹框**（`C77` 已落地）。**`/mcp disable|enable` 不做** ——
   用户 2026-12-04：「不留 没啥太大作用」。终端 / 无浏览器场景就是手改 `mcp.json`（写 `enabled: false`），
   反正写手和界面用的是同一个键。
4. **`/mcp` 只剩一条子命令都不剩**：`approve` 随批准门删；`disable` / `enable` 没做（用户「不留 没啥太大作用」）；
   **`reconnect` 也删了**（用户 2026-12-04 追加：「**reconnect 也没啥用的 咱们不是有 reload 吗**」）。
   ⇒ `/mcp` = **只列状态**，要它重新来一次就 `/reload`（`resetMcpHost()` 关连接 + 按磁盘内容重建，
   "连接卡死"和"配置改了"两种场面它都覆盖）。**代价（诚实记）**：`/reload` 会重建**全部** server
   —— 十几台时只想救一台会想把它加回来；那时先问"是不是该让 `/reload` 支持只重连一台"。
   `manager.reconnect()` 这个方法也一起删了（没有调用方了，留着就是死代码）。

**这让 C83 更小，不是更大**：状态文件 + 迁移 + 两条新命令 + `seen` 全部退出范围 ⇒ 本项实质是
**一次净删除**（删批准链路 ≈ −400 行 / +100 行）。⑤ 的验收也要照此改写（见 ⑧）。

**我第一批留的尾巴（必须在本项一起收）**：界面标签里的「待批准」这一档、`McpServerReadout.approved`
字段、`app/services/config` 的 `approved` —— 删门之后它们都没有来源了，跟着删。

## ⑧ ⑤ 验收的修订版（2026-12-04 起，以此为准）

**单测**

1. `mcp.json` 里有一台新 server ⇒ `toolsForRequest` **直接**给它工具（没有"批准"这个前置了）
2. `enabled: false` ⇒ 下一请求**没有**它的工具、读数里 `enabled: false`、提示词两节都不出现
   （这条第一批已验，见 `c77-c80-config-dialog.md` ⑤）
3. `enable` 回来 ⇒ 工具回来（同样靠配置内容指纹，不重启）
4. `lib/mcp/approvals` **不存在**了；`/mcp approve` 报"不认识的参数"（不能静默当成别名）
5. 审批判据（4.3）：`readOnlyHint: true` ⇒ 不问；`destructiveHint: true` ⇒ 问；缺注解 ⇒ 不问；两者同时 ⇒ 问
6. 内置工具行为不变（`bash`/`write` 仍然弹框）—— 回归防线
7. 旧 `mcp-approvals.json` 存在时：**不读、不报错、不删**

**真机**

1. 手往 `~/.statve/mcp.json` 加一台 server ⇒ 不敲任何命令，下一次请求就带上它的工具
2. 配置弹框关掉一台 ⇒ 模型侧立刻拿不到它的工具（不重启）；再打开 ⇒ 回来
3. 改 `env` 一个值 ⇒ 直接重连（没有"待批准"这一档）
4. 声明 `destructiveHint: true` 的 MCP 工具调用 ⇒ 弹框；没声明的 ⇒ 不弹框
5. 数据根恢复原样、无残留子进程

## ⑨ 后半（调用审批收窄）实施记录（2026-12-07 · 已交付）

分支 `feat/c83-approval-narrowing`。这一半只改**一个判据**，但它连带改了**别处 11 处描述旧策略的注释**
（注释写错比没注释更坏：下一个人会照着错的那份改代码）。

### 9.1 代码：一个函数，从"三问"收成"一问"

`app/api/chat/_pipeline/approval/index.ts`：

```ts
// 前（2026-12-03 ～ 12-07）：缺注解 ⇒ 问 / 不是只读 ⇒ 问 / 说破坏 ⇒ 问
if (!annotations) return true;
if (annotations.readOnlyHint !== true) return true;
if (annotations.destructiveHint === true) return true;
return false;

// 后（4.3）：只剩一条
return annotations?.destructiveHint === true;
```

同步纠正了描述旧策略的注释：`approval/index.ts`（文件头 / `ApprovalContext.annotations` / 函数文档）、
`lib/tools/types.ts`、`lib/tools/index.ts`、`lib/tools/index.test.ts`、`lib/mcp/tools/index.ts`、
`lib/mcp/tools/index.test.ts`、`lib/mcp/manager/index.ts`、`lib/mcp/manager/stdio/index.ts`、
`app/api/chat/route.ts`、`app/api/chat/_pipeline/index.ts`。

### 9.2 测试：先红后绿，红得**比预期多**

先改 6 条契约用例 ⇒ `6 failed | 30 passed`。实现改完再跑却发现 **另有 9 条红** ——
它们过去靠"缺注解就问"**蒙对了结论**（`bash` / `write_file` 的用例压根没传注解）。
⇒ 修法不是改断言，是**让夹具贴合真实注册表**：新增 `DESTRUCTIVE` / `READ_ONLY` 两个常量，
涉及内置工具的 9 条用例显式给注解。**这条教训值得记**：判据一改，"以前绿"不证明测试有效。

### 9.3 真机（两条对照，同一台机器、`suggest` 为初始模式）

| # | 场景 | 期望 | 实测 |
|---|---|---|---|
| A | `suggest` 模式问「东京今天天气」→ 走 `tool_search` → 调 weather | **不弹审批框**（它没声明注解；旧契约会弹） | ✅ `tool_execution_start` 2 次（`tool_search` + `mcp__weather__get_weather_summary`）、`tool_permission_request` **0 次** |
| B | `never` 模式让它「用 bash 跑 echo hi」 | 内置 `bash` 仍**拒绝**（放宽只影响外部工具） | ✅ `bash` 执行 0 次；`tool_permission` 1 条 `action: "block"`、理由「当前审批模式为 never：需人工确认的工具直接拒绝」 |

跑完审批模式已还原 `suggest`、临时会话已删。

### 9.4 三条连带后果（必须记住，别当成"没变"）

1. **`never` 模式对"缺注解的工具"现在是放行**（以前拒绝）。`never` 的语义一直是
   "**需要问的**一律拒绝"，缺注解 ⇒ 不需要问 ⇒ 照常执行。这条有专门用例钉着，改动它要连"never 的定义"一起改。
2. **注册表里没有的工具名 ⇒ allow**（以前 request）。安全性由执行侧兜：`toolRegistry.execute` 抛
   `Tool not found`，副作用落不到。
3. **只声明 `readOnlyHint: false`（单独出现）⇒ 不问**。4.3 的表只列了四行、没有这一行，
   按"只有明确破坏才问"的字面推导得出。⇒ 将来想让它问，**先改 4.3 的表**，别只改代码。

### 9.5 回归数字

`tsc --noEmit` 0 · `eslint .` 0 · 全量单测 **86 文件 / 1225 条通过**（2 skipped；较前 +2 条净新增）·
`git diff` 不含 `lib/agent/index.ts`（红线零改动）。
