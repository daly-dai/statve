# doc/plan/c77-c80-config-dialog —— 配置弹框：MCP 与技能的启用 / 禁用

> 一份文件覆盖两行池子（C77 = MCP 那一节，C80 = 技能那一节）：它们是**同一张弹框**的两个 tab，
> 单独做会被对方重写一遍（同 `observability.md` 一个文件住多项的先例）。

## ① 需求（`PLAN.md` 需求池原文，两行照搬）

> **C77** 配置页面里的 MCP 管理：设置页（C7）里加一节 —— 列 server（别名 / 状态 / 工具数 / `exposure`）· 添加 / 编辑 / 启用 / 禁用 · 同意框（完整命令 / 标危险 / 可取消）· 读数面板 · 写回 `~/.statve/mcp.json`

> **C80** 配置页面里的技能与扩展管理：列已装技能 · 启停 · 卸载；将来同一张页面容纳 pi 扩展 —— 与 `C77`（MCP 那一节）是一张页面的不同小节

**2026-12-04 用户改口径（原话）**：「配置的入口放在**左侧最底部 固定**」「弹框的高度是固定的超出的滚动」「**tab 放在左侧**，tab 和内容左右布局。我们以后还会有很多配置」「**不是单独的页面是弹框**」。

## ② 依据

### 2.1 一手代码：pi-web 的状态存在「它本来就在读的那个文件」里

用户 2026-12-04 指名对照 pi-web（`E:\agents-read\pi-web`，`@agegr/pi-web` v0.9.1）。

**MCP 的启用 / 禁用** —— 没有单独的状态文件，就是 `mcp.json` 每条 server 自己的 `enabled` 字段：

| 环节 | 位置 | 事实 |
|---|---|---|
| 读 | `lib/mcp-config-read.ts:425` | `enabled: config.enabled !== false` ⇒ **没写这个键 = 开** |
| 写 | `lib/mcp-config-file.ts:111-128` | `enabled: false` 才落盘；`enabled: true` 时**把键删掉**（默认值不落盘，`mcp-config-file.ts:24` 的注释） |
| 文件 | `lib/mcp-config-read.ts:69` | 全局 `<agentDir>/mcp.json`，`agentDir` 默认 `~/.pi/agent`（`lib/http-dispatcher.ts:63`） |
| 写纪律 | `lib/mcp-config-file.ts:19-35` | 解析 → 只改目标项 → 按原文缩进整份重写 + 末尾换行；**不认识的键全保留**；临时文件 + rename 原子替换；解析失败**拒绝写、原文不动** |

**技能的启用 / 禁用** —— 同样没有状态文件，就是逐个 `SKILL.md` 的 frontmatter 键 `disable-model-invocation: true`：

| 环节 | 位置 | 事实 |
|---|---|---|
| 语义 | `lib/skill-frontmatter.ts:4` | 键存在 = 「不许模型自己喊」；**`/名称` 手动触发照样能用**（和我们 `find-skills` 那个 tag 是同一个键） |
| 写 | `lib/skill-frontmatter.ts:54` | **逐行外科手术式**改，绝不整份重排 YAML（否则块标量 `|` 之类会变形 —— 我们 `lib/skill/index.ts` 刚踩过同一个坑） |
| 边界 | 同上 `:63-95` | 已存在 `false` 原地改 / 无 frontmatter 就新建 / BOM 与 CRLF 都保住 |
| 接口 | `app/api/skills/route.ts:62` | `PATCH /api/skills`，按 **`filePath`**（一个技能一份文件，**不按名字**）；批量时逐文件独立成败 |

⇒ **决定（用户 2026-12-04「按照这个定」）**：我们也**不新增状态文件**；MCP 用 `mcp.json` 的 `enabled`，
技能用 `SKILL.md` 的 `disable-model-invocation`。

### 2.2 我们这边的现状（改动落点）

- `lib/mcp/config` 现在**没有** `enabled`（池子 C77 那格记的「`mcp.json` 没有 `enabled` 字段」仍然成立）；
- `lib/mcp/runtime` 已经按**配置内容指纹**决定是否重建宿主（`index.ts:293-330`）⇒ 写盘 = 下一次请求自动生效，
  **不需要**额外做热加载（`/reload` 都不用敲）；
- 批准指纹只覆盖 `command + args + env + cwd`（`lib/mcp/approvals/index.ts:39-49`）⇒ 改 `enabled` / `description`
  **不会**把已批准的 server 打回待批准；
- 技能侧已经**在读**这个键：`lib/skill/index.ts:201` 的 `modelInvocable`。本项只是补"写"。

## ③ 原状态格原文存档（C80 那格写过「不能写回 SKILL.md」）

> ⚠️ **难点**：技能是**用户手写文件**（`~/.agents/skills/<名>/SKILL.md`），"启用/禁用"**不能写回 `SKILL.md`**（下次覆盖就丢），需要一份**独立的覆盖记录**……

**这条已被推翻，理由要留档**：那个担心是「覆盖就丢」，但 pi-web 一手的做法就是写 `SKILL.md`
（`lib/skill-frontmatter.ts`），而且 pi 生态里**别家客户端也认这个键** ⇒ 写在 `SKILL.md` 里不但不丢，
反而是**唯一大家都看得懂的位置**。反过来"独立覆盖记录"是新造一份只有我们自己认的真相 —— 多一份状态、多一处会分叉。
（代价照单收下：要碰用户手写文件的格式，所以写手必须做行级编辑 + 拒绝不认识的形态，见 4.3。）

## ④ 详细设计

### 4.1 数据形状（新增 / 改动）

`mcp.json`（**形状不变，只多认一个键**）：

```json
{
  "mcpServers": {
    "weather": {
      "command": "npx",
      "args": ["-y", "@dangahagan/weather-mcp@latest"],
      "description": "天气预报与逐小时预报",
      "enabled": false
    }
  }
}
```

- `enabled` 缺省 = `true`；不是布尔 ⇒ 一台一条问题（`McpConfigProblem`，**不静默降级**）；
- `McpServerConfig` 加必填 `enabled: boolean`（读出来的**已归一一**值，不是 `undefined | boolean`）。

`SKILL.md`（**只多认一个键**，没有新增字段）：

```yaml
---
name: find-skills
description: 帮你发现并安装技能
disable-model-invocation: true
---
```

### 4.2 只读层：`enabled` 怎么影响模型侧

| 消费者 | 关掉的 server |
|---|---|
| `manager`（连接 / 状态机） | **不进去** ⇒ 不 spawn、不占连接名额 |
| 工具列表（`direct` / `deferred` / `tool_search`） | **不出现** |
| 系统提示词的「可用的 MCP server」 | **不出现**（`renderMcpServersSection` 显式跳过，靠 `enabled === false`，不靠"恰好 `toolCount` 是 0"这种巧合） |
| `mcp_status` / `/mcp` 读数 | **出现，但标明「已关闭」** —— 否则 `renderMcpStatus` 会答「0 台（还没有配置任何 server）」，而配置文件里明明有一台 ⇒ **假话**。这是本项目最恨的失败形态 |

读数类型改动：`McpServerReadout` 加必填 `enabled: boolean`；`renderMcpStatus` 的表头计数从
「N 台（已启用 X / 待批准 Y）」改成「N 台（启用 X / 已关闭 Z / 待批准 Y）」，关掉的那行写
`⏸ weather：在配置里关掉了（enabled: false）—— 要用就让用户在配置弹框里打开`。

### 4.3 写入层：两个写手（都是纯函数 + 注入路径，都能在 node 里测）

**① `lib/mcp/config-write/`（新模块）** —— 只做一件事：`setServerEnabled`。

- 入参对象：`{ configPath, name, enabled }`（`AGENTS.md` 第 2 条：超过 3 个一律对象）；
- 返回值用**联合类型**、不用 throw（"文件坏了"是要显示的状态，不是异常，同 `lib/mcp/config` 的风格）：
  `{ ok: true } | { ok: false, reason: "missing-file" | "unparsable" | "invalid-shape" | "server-missing" | "server-not-object", message }`；
- 写规则（抄 pi-web 的写纪律，`lib/mcp-config-file.ts:19-35`）：
  - 解析原文 → **只改目标条目的 `enabled`** → 按原文缩进整份序列化 + **末尾一个换行**；
  - `enabled: true` ⇒ **删键**（默认值不落盘），`enabled: false` ⇒ 写键；
  - 不认识的键（`headers` / `toolExposure` / 将来 pi 的键）**一律保留**；
  - **原子写**：同目录临时文件 + `renameSync` 覆盖（不跨盘、不留半截文件）；
  - 解析失败 / 顶层形状不对 ⇒ **拒绝写，原文一个字节不动**。
- 顺手把名字校验复用 `lib/mcp/naming`（别名不合法就别让它进文件）。

**② `lib/skill/toggle/`（新模块）** —— `setModelInvocable`。

- 入参 `{ skillFile, invocable }`；`invocable` **正向**（界面上的"开"），内部映射成"删键 / 写 `true`"
  —— 界面说"启用"，文件里是"禁止模型调用"，**语义相反**，所以转换只在这一处，调用方碰不到反义键；
- 行级编辑：只在 frontmatter 块内找**顶格**的 `disable-model-invocation:` 那一行 →
  替换成 `disable-model-invocation: true` / **整行删掉**（含它的换行，不留空行）；找不到就插在收尾 `---` 之前；
- 保留：BOM、CRLF、其它键的原始写法、正文里的同名文字（正文不动）；
- 拒绝：frontmatter 表里该键**带缩进**（嵌套形态，我们读不到就不装作能写）⇒ `{ ok: false, reason }`；
  读不到 `SKILL.md` ⇒ 同样拒绝。

### 4.4 API（薄路由，逻辑全在 lib）

| 路由 | 作用 |
|---|---|
| `GET /api/config?sessionId=` | 一次拿齐两页数据：`{ mcp: { servers, problems, configPath }, skills: { skills, diagnostics } }`。MCP 那段来自 `loadMcpConfig`（**含** disabled 的），技能那段来自 `loadSkills(resolveSkillRoots(...))`（四层根） |
| `PATCH /api/config/mcp` | `{ name, enabled }` → 调写手。成功后**不用**自己刷宿主：文件指纹变了，下一次请求自动重建 |
| `PATCH /api/config/skills` | `{ skillFile, invocable }` → 调写手 |

- 写者**只允许**写数据根里的 `mcp.json` 与四层技能根里的 `SKILL.md`：`skillFile` 必须先过
  `isInside(根)` 校验（复用 `lib/permission/tool-escape`），否则 403 —— 这是把"界面"变成一个
  **能写用户家目录的入口**，护栏必须先于功能存在；
- 生效方式：MCP 靠内容指纹（已有）⇒ 下一次请求；技能本来就每次请求重读（`lib/skill` 无缓存）⇒ 立即；
  界面写完后**重新 GET 一次**（`C87` 的约束：视图不缓存，永远重取）。

### 4.5 UI（照 `workspace/prototype-config-dialog-v3.html`，已用户确认）

- 入口：左侧栏**最底部固定**「⚙ 配置」（`app/components/session-list/` 的页脚之后，不随列表滚动）；
- 弹框：宽 `min(880px, 100%)`、高 `min(620px, calc(100vh - 64px))`（超出滚动）、左 tab 右内容（`176px | 1fr`）；
- 两个 tab：`MCP server` / `技能`（左侧下方一行小字写「以后还会有：扩展 · 模型 · 审批与沙箱 · 工作区记忆」）；
- 行：名字 + 标签 + 一句描述 + 等宽小字元信息，**右侧只有一个开关**（不配「开/关」中文，`aria-checked` 承载状态），
  关掉后整行文字变灰；行的悬停底色靠 `padding 10px + margin -10px` 外扩（文字与标题对齐、底色不贴边）；
- 失败：写盘失败 / 校验失败 → 行内一行红字，**不弹**系统 alert。

### 4.6 本批**不做**（写下来免得被当成漏了）

- **新增 / 编辑 MCP server 的表单**：它必须先有同意框（`C77` 原文的「完整命令 / 标危险 / 可取消」），
  而同意框是 `C83` 的地盘 —— 先做表单等于给用户一条"点了却连不上"的路。下一批跟 `C83` 一起做；
- **导入 zip / 手动创建技能**：等用户的安装通道接口形态定了再接（同一张弹框的 `＋` 两个按钮，先留着）；
- **卸载 / 扩展页**：`C80` 里"卸载"和 pi 扩展都要新的文件操作语义，另开。

## ⑤ 验收

**单测（node 环境，`index.test.ts` 与实现同目录）**

1. `lib/mcp/config`：`enabled` 缺省 true / `false` 读到 false / 非布尔 ⇒ 一条 server 级问题且**其余照常加载**；
2. `lib/mcp/config-write`：
   - 写 `false` ⇒ 文件里出现 `"enabled": false`，**其它键与缩进风格保留**；
   - 再写 `true` ⇒ 键被删掉（不是写成 `true`）；
   - 目标不存在 ⇒ `server-missing`，**原文件字节不变**；
   - 文件不是 JSON ⇒ `unparsable`，**原文件字节不变**；
   - 写完文件仍以**一个**换行结尾；写入走临时文件 + rename（临时文件不残留）；
3. `lib/mcp/runtime`：一台 `enabled: false` 的 server **不会**被交给 `connect`、不出现在 `tools` 里；
   但 `servers` 读数里有它且 `enabled === false`；
4. `lib/mcp/status`：0 台仍在、关掉的那台出现在列表里且措辞是"在配置里关掉了"、表头计数正确；
5. `lib/mcp/prompt`：`enabled: false` 的 server 两节都不出现（哪怕它的 `toolCount > 0`）；
6. `lib/skill/toggle`：
   - 关 ⇒ 文件里多出 `disable-model-invocation: true`，**再用真 `loadSkills` 回读** ⇒ `modelInvocable === false`；
   - 开 ⇒ 键被删掉，回读 `modelInvocable === true`；
   - 原来的 `name` / `description` / 正文**逐字节不变**；CRLF 文件保持 CRLF；BOM 保住；
   - 已有 `disable-model-invocation: false` ⇒ 原地改成 `true`（不新增重复键）；
   - 没有 frontmatter ⇒ 新建一段，正文不动；
   - 键带缩进（嵌套形态）⇒ 拒绝且文件不变。

**集成 / 真机**

7. `tsc --noEmit` 0、`pnpm lint` 0、`pnpm test` 全绿；
8. 真机：dev server 里打开配置弹框 → 关掉 `weather` → **同一个会话**发「北京天气怎么样」⇒ 模型不再拿到 MCP 工具、
   `/mcp` 显示「1 台（启用 0 / 已关闭 1）」；再打开 ⇒ 下一次请求工具回来（**不重启**）；
9. 真机：关掉一个技能 ⇒ 同一会话的系统提示词里它消失、`/名称` 仍能手动触发（`findSkillInvocations` 不看这个键）；
10. `git diff --name-only` 里**没有** `lib/agent/index.ts`（红线自检）。

## ⑥ ⚠️ 缺什么才能定案

- **无阻塞项**：上面每一条都有 ② 的一手依据或用户原话。
- 唯一推迟的：安装通道的接口形态（用户「我们正在做一个安装通道」）—— 那是 4.6 的下一批，不影响本批定案。

## ⑦ 落地补记（2026-12-04 实测，第一批：状态读写 + 弹框）

**实现清单**（第一个 commit 的内容）

| 层 | 文件 | 做了什么 |
|---|---|---|
| 读 | `lib/mcp/config/index.ts` | 认 `enabled`（缺省 true / 非布尔报一条 server 级问题）；顺手把 `versionNegotiation` 抽成函数压住圈复杂度 |
| 写 | `lib/mcp/config-write/index.ts` | 新模块：`setServerEnabled`（原子写、删默认键、保留不认识的键、拒绝时原文不动） |
| 接线 | `lib/mcp/runtime/index.ts` | 关掉的那台**不交给 manager**；读数里仍列（`enabled: false`）；`mcp_status` 与 `/mcp` 共用同一份 |
| 展示 | `lib/mcp/status/index.ts` · `lib/mcp/prompt/index.ts` | 关掉的一台在读数里说「在配置里关掉了」、在提示词里**两节都不出现** |
| 写 | `lib/skill/toggle/index.ts` | 新模块：`setModelInvocable`（行级编辑 frontmatter，BOM / CRLF / 块标量 / 引号与缩进形态全部守住） |
| 接口 | `app/api/config/route.ts` · `app/api/config/mcp/route.ts` · `app/api/config/skills/route.ts` | GET 一次拿齐两页；两个 PATCH 各管一个开关；技能写手前面加"只认用户级技能根 + 必须是 SKILL.md"的护栏 |
| 界面 | `app/components/config-dialog/` | 弹框 + 左 tab；入口挂在 `.leftColumn` 的第三行（`grid auto`）→ 不会跟着会话列表滚 |
| 客户端 | `app/services/config/` | 三个语义化函数（GET / 两个 PATCH） |

**真机验收（逐条对应 ⑤）**

- ⑤-3/⑤-4/⑤-5：`/api/config` 里 `weather.enabled === true`；关掉后 `/api/mcp/servers` 返回
  `state: "stopped" · enabled: false · toolCount: 0`，而**可见工具只剩 `mcp_status`**（`tool_search` 也不出现）；
  再打开 ⇒ `visibleTools: tool_search, mcp_status`。**全程没有重启**（配置内容指纹那一层自己重建了宿主）。
- ⑤-6：拿一个临时技能（`zz-toggle-probe`，`description` 用块标量 `|`）走真管道 —— 关掉后
  **它从技能目录里消失了**（提示词那一段的目录是 `loadSkills` 算的，`modelInvocable: false` 就不列），
  文件里只多一行 `disable-model-invocation: true`，块标量、正文、`name` 逐字节不变；
  再打开 ⇒ 那一行被删掉，**文件回到最初的字节**，技能也回到目录里。验收后临时技能已删除。
- ⑤-7：`tsc` 0 · `eslint .` 0 · `prettier --check` 通过 · `vitest` **1232 通过 / 86 文件**（比开工前 +30）。
- ⑤-10：`git diff --name-only` 里没有 `lib/agent/index.ts`。

**三个实测发现（写给下一次的自己）**

1. **改完 `lib/mcp/**` 曾经必须重启 dev server —— 已修掉这条数据路径上的那一半**（2026-12-04 当天修）。
   根因不是"配置没热更新"，而是**这一页读错了源**：第一版 `GET /api/config` 从 `getMcpHost().servers` 取清单，
   而宿主是**旧代码建出来的**（单例挂在 `globalThis` 上，热重载之后还是那一个，`servers` 是**建它那一刻**的快照）。
   现场症状很迷惑：`/api/config` 返回的 server 对象**没有 `enabled` 字段**（`JSON.stringify` 把 `undefined` 丢掉），
   界面上开关全显示"开着"。
   **修法**：配置**从文件读**（`loadMcpConfig(defaultMcpConfigPath())`），宿主只出连接状态那半边。
   真相永远是文件 —— 宿主快照过期不会让配置显示错。
   ⚠️ **残留（诚实记）**：改的是 `lib/mcp/runtime` 的**行为**（不是数据形状）时，旧宿主仍按旧逻辑跑，
   要等一次配置变动或重启才换 —— 开发期才有，产品运行期不存在。
2. **写 `mcp.json` 会整份重排**：原来 `"args": ["-y", "..."]` 写在一行，写完变成逐项展开。
   结构、键序、缩进宽度都不变，但 `git diff` 会有格式噪音 —— 这是 4.3 第 3 条写下的已知代价，实测确认。
   要"零格式噪音"只有一条路：**纯文本行级插入**（像技能写手那样），代价是得在文本里找对象边界 ——
   等真觉得吵了再换，现在不值当（pi-web 的官方 SDK 写手也是整份重排）。
3. **技能清单只在打开弹框时读一次**：弹框开着的时候新装的技能不会自己冒出来，关掉重开就有。
   这是约束 ①（视图不缓存）的直接结果，不是 bug；要不要"切 tab 也重取"留给第二批判断。

**「关掉」以后，`/名称` 手动触发还真的可用吗（用户会问，先自己验）**

- 技能侧有两条读法，必须分开看：**系统提示词的目录**（`buildSkillCatalog`）**跳过** `modelInvocable: false`
  （`lib/skill/index.ts:424`，C8 起就有这条，测试在 `lib/skill/index.test.ts:405`）；
  **斜杠命令面板**（`commandCatalog`）**不过滤**（`app/api/chat/_pipeline/commands/index.ts:81`）⇒ 手动触发照旧。
- 真机验过：临时技能关掉 ⇒ `/api/config` 里 `modelInvocable: false`，但
  `GET /api/chat/commands` 里**它仍然在**（关前 1 条 / 关后 1 条）。两边的差异正是设计意图，不是漏改。

**接口护栏（不只单测，真机打过）**

| 请求 | 结果 |
|---|---|
| 拿工作空间里的 `PLAN.md` 当技能文件 | **403** 只能改用户级技能 |
| 缺 `invocable` | **400** invocable 要是 true / false |
| 关一台不存在的 server | **409** 文件里没有叫 "no-such-server" 的 server |
| `enabled: "false"`（字符串） | **400** enabled 要是 true / false |

**第二批（还没做，写在 4.6 的两条 + 一条新观察）**

- 新增 / 编辑 MCP server 的表单 —— 必须先有同意框（`C83`），否则用户点完"添加"会得到一台
  「待批准」的 server，然后不知道下一步该干嘛；
- 导入 zip / 手动创建技能 —— 等安装通道；
- 新观察：**「关掉」和「没批准」是两件事，界面上却都长成"用不了"**。现在靠 tag 文字区分
  （已关闭 / 待批准），下一批做表单时要一起想清楚"用户点开一台待批准的 server 该看到什么"。

## ⑧ 技能的「关掉」改判两次（2026-12-04，同一晚）

这条要单独记，因为它连改两次，而且**第一次是错的**。

**第一版**：技能开关写 `SKILL.md` 的 `disable-model-invocation: true`（照 pi-web）。
理由写得很足：不新增状态文件、pi 生态通用、我们本来就在读那个键。

**用户第一次质疑**：「我把 `ai-article` 这个技能禁用了 为什么输入框命令面板还能展示」
⇒ 当时的答案是"那个键的语义是只禁模型自动调、手动 `/名字` 仍可用"，并给了三个选项。
用户拍：「**面板当然也要过滤啊**」⇒ 我把面板过滤成 `modelInvocable === false` 就不列。

**用户第二次质疑（关键）**：「作者声明的『只许手动』…… 我想用这几个 skill 咋办 面板上也没有 我咋手动」
—— 一句话戳破：`handoff` / `retro` / `teach` / `writing-*` 这 9 个技能是**作者**写的那个键，
手动是它们**唯一**的入口；按第一版的口径过滤，等于把它们废掉。

**用户最终定的口径**：「**我们要过滤的是我们自己禁用的 skill**」
⇒ 两种意图必须分开，而且**不能让用户理解第二层概念** —— 界面只有一个开关。

**现在的实现（以此为准）**

| | 存在哪 | 谁写 | 效果 |
|---|---|---|---|
| 作者声明「只许手动」 | `SKILL.md` 的 `disable-model-invocation` | **作者**（我们只读不写） | 不进提示词、`skill` 工具拒；**面板照列**（手动入口），界面标「作者限定：只许手动」 |
| 用户开关「我不要它」 | `<数据根>/skill-state.json` 的 `disabled` | **我们**（配置弹框） | **四处全关**：提示词 · `/` 面板 · `skill` 工具 · 手打 `/名字` |

四处判据：`buildSkillCatalog`（两种都滤）、`commandCatalog`（**只滤用户关的**）、
`lib/tools/skill`（两种都拒）、`findSkillInvocations`（只滤用户关的）。

**迁移**：`ai-article` 的 `SKILL.md` 里那一行是我们上一版写进去的，已摘掉；
它的状态改成 `skill-state.json` 里的一条。

**代价（诚实记）**：`skill-state.json` 是 **statve 私有**的账 —— 别的 harness（DSH、pi、Claude Code）
读的是 `SKILL.md`，看不到我们的开关。所以在这里关掉的技能，在别家那里仍是"开着"的。
这正是"两种意图分开"的代价，换回来的是：**面板不再被误伤、用户只有一个开关要理解**。

**被否掉的那条更省事的方案（别再提）**：把开关写成 `SKILL.md` 里我们自己的键
（如 `user-disabled: true`）—— 能省掉整个状态模块、还能沿用按路径的写手。
否掉的理由只有一条，但它是硬的：**安装通道会覆盖/更新 `SKILL.md`，开关会跟着丢**。
所以开关必须住在**技能包外面**。
