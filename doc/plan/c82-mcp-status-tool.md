# C82 · 给模型一把只读的 `mcp_status`

> 一句话：**模型被问「MCP 状态」时要有东西可查** —— 不是在提示词里再劝它一遍。

## ① 需求

> 池子行原文：
>
> | C82 | **给模型一把只读的 `mcp_status` 工具**：它自己就能答「MCP 现在什么状态」，不再跑去翻别家客户端的配置；提示词里一个字的警告都不加 | 2026-12-03 真机事故：0 台 server ⇒ 提示词对 MCP 一字不提 ⇒ 模型去读 `~/.claude.json` / VS Code / Copilot 的配置，答「这台机器上几乎没有 MCP 服务器在运行」。参照 DSH：能力靠**工具描述**承载（`mcp_connector_status`），不靠散文 | `doc/plan/c82-mcp-status-tool.md` | 见 ⑤ | 进行中 |

## ② 依据

### 2.1 事故现场（一手，2026-12-03）

用户会话 `s_2026-12-03T06-01-37-998Z_7tma3w`（工作空间 `E:\codeRead\zustand`）：

1. 用户问「帮我看一下 mcp 的状态」；
2. 模型**没有任何工具能回答**，于是去读 `~/.claude.json`、VS Code 的 `mcp.json`（0 字节）、Copilot 的配置；
3. 结论：「这台机器上几乎没有 MCP 服务器在运行」—— 完全不知道**自己所在的应用**就有 MCP 客户端；
4. 顺带还撞了一次审批框（YOLO 模式下 `bash` 被挡）。

真机复现确认：那天数据根里**一台都没配**（只有 `sessions/` 与 `workspaces.json`，没有 `mcp.json`、也没有 `mcp-approvals.json`）。

**根因不是"它不听话"，是它没有能回答这个问题的手**：
- 配置文件在 `<数据根>`（默认 `~/.statve/mcp.json`）—— 在**工作空间之外**，`read_file` / `bash` 都够不着；
- 连接状态只有用户敲 `/mcp` 才看得见，模型侧没有任何读口。

### 2.2 参照物（一手源码）

| 来源 | 事实 | 对我们的意义 |
|---|---|---|
| pi | `pi-coding-agent/dist/extensions/mcp/index.js` · `renderServersSection` 在列表为空时返回 `undefined`，`before_agent_start` 里 `delete sections[MCP_SERVERS_SECTION]` | pi 是**空就不写**。所以"常驻一段能力说明"**没有先例**，是本项目自己的发明 —— 而第一版发明写坏了（见 2.3） |
| pi | 同文件 `serversSectionIntro`：`MCP servers whose tools are not declared to you. Load the tools of \`tool_search\` servers with \`tool_search\`.` | 正文只讲**怎么够到工具**，没有一句"别去做 X" |
| pi | `dist/core/system-prompt.js` 的 `<docs>` 段：`Pi documentation (read only when the user asks about pi itself, its SDK, extensions…)` + 路径 | **指针型**：给位置、给读取时机；不列禁令，也不点名别家产品 |
| DSH | MCP 能力由 `mcp_connector_status` / `list_mcp_resources` 等**工具描述**承载；系统提示词里没有一句"别去翻别家配置" | 能力放**工具**，不放在提示词 |
| DSH | 归属规则（本项目 C34 已收编）：「这把工具是什么、怎么调」→ `description`；「何时用它」→ `guidelines`；跨工具的 → 系统提示词 | 把"配置在哪、只读、没启用要让用户批"全写进 `description` **符合既有规则**，不是特例 |

### 2.3 被否掉的第一版（2026-12-03，用户当场否）

我先在提示词里加了一段常量（想让它"永远非空"）：

```markdown
## MCP server

本应用可以接 MCP server。配置写在 `<数据根>/mcp.json`（默认 `~/.statve/mcp.json`）——
它在工作空间之外，**你读不到，也不要去翻别的 AI 客户端的配置文件**（Claude / VS Code / Copilot 的 MCP 配置与本应用无关）。
**连接状态和启用只能由用户敲斜杠命令**：`/mcp` 看状态 · `/mcp approve <别名>` 启用。
用户问「MCP 状态」时，让他敲 `/mcp`；你不需要（也做不到）自己去看连接状态。
```

用户原话：「这种警告的意义是啥 系统提示词 你要是不会写可以参考 pi claude，deepseek harness 你给我这种低质量的提示词干嘛」。

四条硬伤：
1. **是禁令不是能力**：在**描述失败**，不是在**给能力**；还点名三家竞品，把一次事故过拟合进提示词。
2. **一句说三遍**：「你读不到」→「不要去翻」→「你不需要（也做不到）」。
3. **没有先例**（2.2 第一条）：pi 空就不写，所以这段是凭空发明的，只能凭"我怕它再犯"往下写。
4. **治不了根**：劝一句，模型仍然**看不到**状态；用户下次问，它照样只能编。

⇒ 正解是**给工具**：有手，坏行为自己消失；提示词一个字都不加。

## ④ 详细设计

### 4.1 单一事实来源：`lib/mcp/status/`

`/mcp`（给人看）与 `mcp_status`（给模型看）**共用同一个渲染器**：

```
renderMcpStatus({ servers, problems, configPath }) → string
```

- 各写一份必然分叉；分叉之后**用户看到的和模型看到的不是一回事**，排障时两边互相打脸，而且没人会发现自己看的是旧的那份。
- 命令测试里钉了一条：`/mcp` 的输出必须**逐字符等于** `renderMcpStatus(...)`，分叉当场红。
- `McpServerReadout`（一台的读数）迁到这里 —— 它就是"要被渲染成文字的那份数据"，住在渲染处比住在运行时更贴。

### 4.2 注册点：`toolsForRequest` 里**无条件** push

```ts
tools.push(createMcpStatusTool({ configPath, read: () => renderMcpStatus({...}) }));
```

- 位置：`lib/mcp/runtime/index.ts` 的 `toolsForRequest`，在 `direct` / 激活过的工具 / `tool_search` 之后**追加** ⇒ 已有顺序不动。
- **0 台时也进** —— 它恰恰在 0 台时最要紧（事故现场就是 0 台）。
- 读数**执行时现取**：连接是活的，请求开始时还是 `connecting`，模型调工具时可能已 `ready`。`read` 是闭包，不是快照字符串。

### 4.3 门面（工具定义，全部前提写在这里）

| 字段 | 值 | 为什么 |
|---|---|---|
| `name` | `mcp_status` | MCP 远端工具是**双**下划线 `mcp__<别名>__<工具>`，单下划线不撞 |
| `parameters` | `{ type: "object", properties: {}, additionalProperties: false }` | v1 只答"整体什么状态"；按台查等有真实需求再加 |
| `annotations` | `{ readOnlyHint: true }` | 只读 ⇒ 审批层不问人（E5 判据：只有明确 `true` 才放行） |
| `description` | 查什么 · 配置路径 · 只读 · 没启用要让用户敲 `/mcp approve` | 系统提示词里关于 MCP 一个字都没有，**全部前提只能靠这段** |

### 4.4 提示词：一个字都不加

- `lib/mcp/prompt/index.ts` **保持原样**（0 台返回空串）；第一版那 6 行常量已撤销。
- 依据：C34 的归属判据 —— 文本住工具文件 = 强关联；住提示词 = 弱关联（谁都不欠它一次同步）。

### 4.5 代价（诚实记）

- 每个请求的工具列表**多一把**（描述约 160 字符），0 台时也多。
- 换来的是模型对这个子系统**始终有手感**。DSH 常驻 40+ 把工具为的就是同一件事。
- 不增加审批负担：`readOnlyHint` ⇒ 不弹框。

### 4.6 非目标

- 不做 UI 面板（C77）。
- 不做 HTTP 传输（C78）。
- 不让模型替用户**批准**（批准必须是人：显示命令、可取消）。

## ⑤ 验收

### 单测（`lib/mcp/status/index.test.ts` 7 条 + 既有用例）

1. 0 台：文本含「MCP：0 台」+ 配置路径 + `/reload`
2. 待批准：文本含 `/mcp approve <别名>`
3. 已连上：`已启用 1 / 待批准 0` + `fx：已连上 · 3 把工具`
4. 配置问题：分清「配置文件」与「某一台」
5. 工具 `name` / `readOnlyHint === true`
6. `description` 含配置路径与 `/mcp approve`
7. `execute` 现取文本（两次调用之间换状态 ⇒ 结果跟着变）
8. `lib/mcp/runtime`：**0 台时 `tools` 恰好是 `["mcp_status"]`**，且执行结果含配置路径
9. `lib/commands/mcp`：`/mcp` 输出与 `renderMcpStatus` **逐字符相同**（同源，不许各写一份）

### 真机（三态各问一遍）

| 状态 | 期望 |
|---|---|
| 0 台（当前事实） | 问「MCP 状态」→ 调 `mcp_status` → 答「0 台 + 配置在 `C:\Users\25082\.statve\mcp.json`」；**不弹审批框**；**不去翻别家配置** |
| 配了一台、没批准 | → 答「有一台 xxx 没启用，你敲 `/mcp approve xxx`」 |
| 批准并连上 | → 答「已连上，N 把工具」 |

### 真机（2026-12-03 实测 · 同一台机器、同一句问题「mcp 现在什么状态？有几台、连上没有？」）

| | 修前（旧宿主对象，没有 `mcp_status`） | 修后（`mcp_status` 就位） |
|---|---|---|
| 工具调用 | **20+ 次**：翻 `~/.claude.json`、Claude `settings.json`、VS Code `mcp.json`、`.cursor/`、DSH 的 `storages/*.json`，还扫了一遍进程列表 | **1 次**：`mcp_status` |
| 结论 | ❌「配了 3 台：`chrome-devtools` / `playwright` / `mcp-docs`」—— **那是 DSH 的连接器，不是本应用的** | ✅「MCP 当前状态：**0 台** —— 配置文件里还没有任何 server」+ 配置路径 + 下一步（`/reload`、`/mcp approve`） |
| 副作用 | 2 次被 YOLO 拦下；把 Claude 配置里的 `ANTHROPIC_AUTH_TOKEN` 读进了上下文 | 无 |
| 审批框 | — | **0 次**（`readOnlyHint: true`） |

⚠️ **改完代码后第一次跑没生效**：`getMcpHost` 的单例把**整个宿主对象**（连同闭包里的旧 `toolsForRequest`）挂在 `globalThis` 上 —— 模块重载换了新代码，槽里的对象还是旧的。本次靠"写一下 `mcp-approvals.json`（内容变 ⇒ 指纹变 ⇒ 重建宿主）"绕过，没重启 dev server。这属于 C79 的热重载分层（H2：代码层），**不是**本项要解的；重启 server 同样生效。

## ⑥ ⚠️ 缺什么才能定案

**已定案**（2026-12-03 用户拍）：方案 A · 工具名 `mcp_status` · 不新开分支（直接在当前分支 `feat/c1-mcp` 实施）· 提示词里的常量删除。

**已由真机确认**（见 ⑤ 表）：模型被问「MCP 状态」时**会主动调它**，一次就够；不再翻别家的配置文件；只读 ⇒ 不弹审批框。

仍留的两件事（都不阻塞，且不属于本项）：
1. 改代码后旧宿主对象不会自动换新 —— 归 C79 的热重载（H2）。
2. 用户问「这台机器上有什么 MCP 能装」这类**安装引导**问题，`mcp_status` 答不了（`c1-mcp` 9.11 的 G3）—— 那是配置页 / 市场的事，归 `C77`。

## ⑦ 收口补记（2026-12-07 · 已交付）

**本项交付的证据**：⑤ 的 9 条单测 + 12-03 真机（修前 20+ 次乱翻别家配置 → 修后 1 次 `mcp_status`，且 0 次审批框）。

**两条验收措辞已过期，按此理解（不改原文，免得丢掉当时的判断依据）**：

1. ⑤ 里的「**待批准**」那一态**已经不存在了** —— 2026-12-04 由 C83 删掉了"每台一次批准"那道门（配置即授权）。
   ⇒ 单测第 2/3 条与真机第 2/3 行，今天对应的现实是「**在配置里被 `enabled: false` 关掉**」与「**已连上**」两态；
   文案里的 `/mcp approve` 也随 C83 一起删了，下一步提示变成了 `/reload`。
2. **`/mcp` 命令与 `mcp_status` 工具共用同一个渲染器**（`lib/mcp/status` 的 `renderMcpStatus`）——
   单测第 9 条钉的就是这条"不许各写一份"。⇒ **数据同源，入口有两个**：`/mcp` 给人敲，`mcp_status` 给模型自查。
   这不是重复实现，是同一份事实的两个入口（C82 存在的理由就是 12-03 那天模型没有自查手段、跑去翻别家配置）。

### 7.1 前瞻约束：配置**分层**以后，这个工具不许只报一个路径

用户 2026-12-07 定：「**后面我们肯定要支持项目级和全局两种级别的，之前目前只做了全局的**」⇒ 那条落在 **C32**（项目级 `.statve/`，
含 MCP 配置），本节只记它对**本项**的约束：`renderMcpStatus` 现在接的是 `configPath: string`（单路径，
`lib/mcp/status/index.ts:51`）。**一旦出现第二个来源**：

- 输出必须**列出每个来源**（各自几台、同名谁赢），不能还写「配置写在 `<一个路径>`」——
  那只在"只有一个来源"时是真的；
- 判据（给将来实现的人）：**夹具造两份配置**（全局 1 台 + 项目 1 台同名），断言输出里
  **两个路径都出现**、且同名那条标了来源 —— 只报一个路径当场红；
- 反过来这也是"单一渲染器"的好处：改一处，人和模型**同时**看到新来源，不会一边新一边旧。

⚠️ **这条约束今天不触发**：2026-12-07 用户定「**我们当前只做全局的 mcp**，工作空间级别加到 plan 里就好」
⇒ 项目级 MCP 推迟（记在 `doc/plan/c32-project-config.md`），本项继续按"单路径"工作，不改。
