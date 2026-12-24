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

### 4.5 UI（照用户已确认的 v3 原型形态；原型文件已于 2026-12-10 清理）

- 入口：左侧栏**最底部固定**「⚙ 配置」（`app/components/session-list/` 的页脚之后，不随列表滚动）；
- 弹框：宽 `min(880px, 100%)`、高 `min(620px, calc(100vh - 64px))`（超出滚动）、左 tab 右内容（`176px | 1fr`）；
- 两个 tab：`MCP server` / `技能`（左侧下方一行小字写「以后还会有：扩展 · 模型 · 审批与沙箱 · 工作区记忆」）；
- 行：名字 + 标签 + 一句描述 + 等宽小字元信息，**右侧只有一个开关**（不配「开/关」中文，`aria-checked` 承载状态），
  关掉后整行文字变灰；行的悬停底色靠 `padding 10px + margin -10px` 外扩（文字与标题对齐、底色不贴边）；
- 失败：写盘失败 / 校验失败 → 行内一行红字，**不弹**系统 alert。

### 4.6 本批**不做**（写下来免得被当成漏了）

- **新增 / 编辑 MCP server 的表单**：它必须先有同意框（`C77` 原文的「完整命令 / 标危险 / 可取消」），
  而同意框是 `C83` 的地盘 —— 先做表单等于给用户一条"点了却连不上"的路。下一批跟 `C83` 一起做；
  ⇒ **2026-12-07 已单开一行 `C92`**（它依赖 C83 后半的审批判据，否则表单里"标危险"没有接收方）；
- **导入 zip / 手动创建技能**：等用户的安装通道接口形态定了再接（同一张弹框的 `＋` 两个按钮，先留着）；
- **卸载 / 扩展页**：`C80` 里"卸载"和 pi 扩展都要新的文件操作语义，另开。
  ⇒ **「卸载技能」已于 2026-12-07 单开一行 `C91`**（只删用户级技能根、删前二次确认）；pi 扩展仍等安装通道。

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

## ⑨ 第三次改判：用户开关**写回 `SKILL.md`**（2026-12-07，用户拍板）

用户原话：「我不想要这个 skill-state.json 帮我看看 pi 和 deepseek 他们是咋弄的」→
看完三家后拍：「按照方案C 进行吧」。

**这次推翻的是 ⑧ 结尾那条「别再提」**，所以得把话讲透：⑧ 的理由**没有变假**，
变的是「为一个将来的风险，现在就让用户多背一个他自己看不懂的文件」这笔账。

### 9.1 那个反对意见当时错在哪（不是假，是**没核过就当了结论**）

⑧ 写「安装通道会覆盖 `SKILL.md`，开关会跟着丢」。可是：

1. **那时候我们根本没有安装通道** —— 「导入本地 zip」按钮到今天还是 `disabled`
   （`config-dialog/index.tsx:365`），「手动创建技能」同理。这条风险**一次都没发生过**；
2. **我们没去看 pi-web 怎么办**。它既有安装通道（`app/api/skills/install`）又有更新检查
   （`lib/skill-updates.ts`），**照样把开关写在 `SKILL.md` 里**（见 9.2）。也就是说：
   这条风险是真实存在的，一个成熟产品**接受**了它。

⇒ 结论修正：**风险仍然存在，但它属于"将来做导入/更新时才要面对"的那一类**，
不该由它决定今天的存储形态。今天真正的成本是：数据根里多一个
`skill-state.json`，用户看不懂、要我们解释、别家 harness 也不认。

### 9.2 三家一手对照（2026-12-07 读代码）

| | 有没有「用户关掉某个技能」 | 开关住在哪 | 一手位置 |
|---|---|---|---|
| **pi** | 没有这种开关。用户级手段是 **ignore 文件** | `~/.agents/skills/.ignore` 等三个名字，扫描时 `ig.ignores()` 直接 `continue` | `pi/packages/coding-agent/src/core/skills.ts:16`、`:47`、`:211`、`:251` |
| **DSH** | 没有。两个 frontmatter 键**都是作者的**（`disable-model-invocation` + `user-invocable`），组合成四象限；用户级手段只有"不装那个技能包" | 不适用（技能来自 Cordis 插件组合：`packages/preset/agent-preset/src/index.ts:22` 的 `plugins`） | `packages/skill/skill-filesystem/src/index.ts:1016-1020`；四象限用例 `apps/web/tests/skill-invocation-policy.e2e.ts:34-55` |
| **pi-web** | **有**，而且就我们想要的形态 | **直接改 `SKILL.md` 的 `disable-model-invocation` 行**（行级手术，别的字段一个不动） | `app/api/skills/route.ts:56` → `lib/skill-frontmatter.ts:54`（`setDisableModelInvocation`） |

pi-web 的三层行为（这就是我们要抄的）：

| 层 | 关掉之后 | 位置 |
|---|---|---|
| 给模型的提示词 | **拿掉** | pi 的 `core/skills.ts:365`（`filter(s => !s.disableModelInvocation)`） |
| 配置面板 | **仍列出**，灰掉 + 状态点灭，排到末尾 | `components/SkillsConfig.tsx:83-85`（`itemsToSwitch`）、`:946-957` |
| 输入框 `/` 菜单 | **仍列出**，排到末尾（可手动敲 `/skill:name`） | `lib/composer-slash-commands.ts:144-149` |

它还有三条防护值得抄：**只许改 `.md`**（`route.ts:50`，否则 `settings.json` 头顶被写 `---` 就废了）·
**只许改允许根内的**（`route.ts:52`）· **已经是要的状态就不写盘**（`route.ts:58`，保住 mtime）。

它的软肋：更新走"重跑安装命令"（`lib/skill-updates.ts:52` 的 `buildSkillUpdateArgs`），
`skill-updates.ts` 里 grep `frontmatter|preserve|merge|overwrite` **0 命中** ⇒
**升级一次开关就没了**。它接受了这个代价（我们不假装能解决，见 9.12）。

### 9.3 数据模型：删两个字段，不再有第二本账

`lib/skill/index.ts`

| 删 | 为什么 |
|---|---|
| `Skill.userDisabled` | 不存在"用户账"了：用户的开关就是 `modelInvocable` |
| `LoadSkillsOptions`（`disabledByUser`） | `loadSkills(roots)` 回到单参数 |
| `lib/skill/state/`（整个目录，含 15 条单测） | 账本没了 |
| `lib/skill/index.ts` 的 `loadSkillsWithState` 生产调用 | 4 处回到 `loadSkills` |

**唯一的判据**：`modelInvocable === false` ⇔ `SKILL.md` 里有 `disable-model-invocation: true`。
作者写的和用户拨的**在文件里长得一样** —— 这是抄 pi-web 必须接受的合并（见 9.6 的面板文案）。

⚠️ `Skill.modelInvocable` 的注释要**重写**（`:41-47` 现在写着「⚠️ 这是**作者的**意愿，不是用户的开关」）——
改判后它就是唯一判据：**作者给的建议、用户随时能拨**。旧注释留着会把下一个人带回 ⑧ 的旧口径。

⚠️ `parseFrontmatter`（现在私有，`:255`）要**导出**：API 写完要做"写后自检"（9.4 的 R8），
自检必须用**加载器同一把尺**，不能自己再写一套正则。

### 9.4 写手：`lib/skill/frontmatter/index.ts`（新，纯函数）

```ts
export function setDisableModelInvocation(content: string, disable: boolean): string
```

规则（R1–R10），全部可在 node 里测，不碰文件系统：

| # | 规则 | 为什么 |
|---|---|---|
| R1 | 块边界 = 第 0 行 `trim() === "---"`，之后第一个 `trim() === "---"` | 与 `parseFrontmatter`（`:258-260`）**逐字相同** —— 两处判定必须同源，否则写完加载器读不到 |
| R2 | 键行 = 顶格 `/^disable-model-invocation[ \t]*:/` | 与解析器的键正则（`:268`）对齐：解析器只认顶格、只认无引号键名 ⇒ 编辑器也只认这些 |
| R3 | `disable=true` 且已有键行 ⇒ **整行替换**成 `disable-model-invocation: true` | 幂等：替换两次结果一样（R8）。⚠️ 值原本若是带引号的 `"true"`，会被写成不带引号（语义相同、格式更规范）—— 这是唯一一处"会动到原格式"的地方，写下来免得上线后以为改错了 |
| R4 | `disable=true` 且没有键行 ⇒ 在闭合 `---` **之前**插入一行 | 位置固定 ⇒ diff 可读 |
| R5 | `disable=false` 且已有键行 ⇒ **删掉整行** | 与 pi-web 一致：删键 = 回到默认（模型可用） |
| R6 | `disable=false` 且没有键行 ⇒ **原样返回**（同一个字符串实例内容） | 调用方据此**不写盘**，mtime 不动 |
| R7 | BOM（`\uFEFF`）保留；CRLF / LF 保留；**混合换行 ⇒ 抛错不改**（"换行不统一，不敢改"） | 改坏整份文件是最坏的结果；混排极罕见，拒绝比猜安全 |
| R8 | 无合法 frontmatter 块 ⇒ **抛错**，不创建 frontmatter | 我们的加载器要求 frontmatter（`:182-194`），这种文件根本不在面板里；凭空造一个不归我们管 |
| R9 | frontmatter 里出现**带引号的同名键**（`"disable-model-invocation":` / `'disable-model-invocation':`）⇒ **抛错不改** | ⚠️ 见下面「R9 为什么必须拒绝」—— 这是唯一会**弄坏别家**的情况 |
| R10 | 失败一律**抛 `Error`**，不返回 `{ok:false}` | 调用方只有 API 一处；抛错天然保证"文件一个字没动"，返回结果容易被忽略后继续写 |

**R9 为什么拒绝 —— 先说清它今天走不到（真机实测后修正过一次）**

YAML 里键名可以加引号，`"disable-model-invocation": true` 是**合法**写法。我原来写的理由是
"我们读不到它 ⇒ 会再插一行 ⇒ 真 YAML 解析器报重复键 ⇒ 别家加载失败"。**2026-12-07 真机实测发现这条路走不到**：
`parseFrontmatter` 对"顶格、但不像 `key: value`"的行**直接判坏**（`:276-280`，防假闭合那条规则）
⇒ 带引号键名的技能在**加载阶段**就被跳过、进诊断、面板里没有它 ⇒ PATCH 走闸① 直接 **404**，
根本到不了写手。

所以 R9 今天是**纯函数层的保险**，不是 API 链路上的闸。保留它的两个理由：
1. `setDisableModelInvocation` 是**模块级 API**，将来可能被别的调用点用（比如"批量修一遍所有 SKILL.md"）；
2. 将来若有人放宽解析器去支持引号键名（并非不可能），这条能挡住"插出重复键" ——
   而那个后果是**别家加载失败**，属于最难查的一类。

实测：39 个真实技能里 0 个这种写法；造一个探针验证 = **面板里没有它 + 诊断点名 + PATCH 404 + 文件不动**。

**原子写**：`tmp + rename`（同目录，跨盘 rename 会失败）。文件名 `.${pid}.SKILL.md.tmp`。
⚠️ 已知无害副作用：极端情况下（恰好在写的那 1ms 内扫描）这个临时名可能被列进
`Skill.files` 清单，下一条消息就消失。

**写后自检**（在 API 里做，不在纯函数里）：
`parseFrontmatter(新内容)` 的键值必须等于期望（`disable` ⇒ `"true"`；否则**没有这个键**）。
不符 ⇒ 500，且**不写盘**（先算后写）。这条是"编辑器与加载器分叉"的最后一道闸。

### 9.5 API：`PATCH /api/config/skills` 形状不变，语义换了

入参仍是 `{ name, enabled }`（前端不用改请求形状），`enabled=false ⇒ 写 true`。

流程：
1. `loadSkills(globalSkillRoots())` 按 `name` 找 —— 找不到 404（**名字必须真的在用户级技能根里**，
   防"随便给个名字就往文件里写"；注释里写明这是权限边界）；
2. 读 `<baseDir>/SKILL.md`；
3. `parseFrontmatter` 先校验（坏文件 ⇒ 400「这个 SKILL.md 的 frontmatter 不合法」，**不碰文件**）；
   同时按 R9 检查**带引号的同名键** ⇒ 400「这个 SKILL.md 的键名带引号，先改成不带引号再拨」；
4. `next = setDisableModelInvocation(content, !enabled)`；
5. `next === content` ⇒ 返回 `{ ok:true, changed:false }`（**不写盘**）；
6. 否则原子写；再读回来自检；
7. 返回 `{ ok, name, enabled, changed }`。

**不需要路径白名单**（pi-web 的 `route.ts:52`）：我们**只收名字、从自己的扫描结果里拿路径**，
外部塞不进路径 —— 比它少一道校验，也少一个漏点。

### 9.6 UI：删一个标签、改两段说明、菜单排序

`app/components/config-dialog/index.tsx`

| 改 | 内容 |
|---|---|
| 删 | 行内 `作者限定：只许手动` 标签（`authorManualOnly`）—— 文件里分不清谁写的，标签会说谎 |
| 改 hint | 「这个开关只管一件事：**AI 会不会自己读它**。关掉 = 在它的 `SKILL.md` 写一行 `disable-model-invocation: true` —— 提示词里不列它、`skill` 工具也拒绝；`/` 面板里还在（排到最后），你手打 `/名称` 照常能用（那是你自己叫它，不是 AI 自作主张）。**作者写的只是建议**：他写成了「关」的技能（只许手动）在这里同样显示为关，拨开它就等于放开 AI。改动下一次请求生效。」 |
| 改 foot | 「开关直接改那份 `SKILL.md` 的一行，别的字段一个不动，不另存状态。项目级技能不在本页 —— 本页只看全局。」 |
| 改开关标签 | `aria-label` 从「启用 `名字`」→「**允许 AI 自动使用** `名字`」—— 开关管的是"AI 会不会自己读"，不是"这个技能存不存在"。屏幕阅读器读到的必须和视觉语义一致 |

`app/api/config/route.ts`：`enabled: skill.modelInvocable`；**删** `authorManualOnly`。
`app/services/config/types.ts`：`ConfigSkill.authorManualOnly` 删。

**`/` 菜单排序**（`commandCatalog`）：技能组内 **开着的在前（按名）、关掉的在后（按名）** ——
抄 pi-web 的 `composer-slash-commands.ts:144-149`。⚠️ 只在"没有过滤"时生效；有查询词时
按匹配度排（原有行为不动）。

⚠️ 前端**不重排**：`app/lib/command-panel/index.ts:32-36` 的 `groupCommands` 明确保持传入顺序
（注释：「这里一重排就会错位」—— 键盘高亮的下标指的是这个顺序）。所以**服务端排好序就生效，
前端一行不改**。这是这条能做的前提，写下来免得有人去前端加 sort。

⚠️ **菜单里不给关掉的加任何标记**（2026-12-07 用户原话：「命令面板不需要展示关 这个文案」）——
不写「关」、不加角标、不加说明徽章。**唯一的信号就是"排到技能组最后"**。
理由：`/` 菜单是"我要用哪个"，不是状态面板；混进状态标签会让 39 条列表变成一堆徽章。
状态只在配置页表达（那里有开关本身）。

**剩下的唯一视觉差异是"名字淡一档"**（`--ink-faint`，与配置页关掉的行同一种灰）。
✅ **2026-12-07 用户拍：「留」** —— 排序之外留一个弱信号，与配置页的灰保持一致。
（如果哪天真觉得碍眼：删掉 `.item[data-dormant]` 那条规则即可，排序不受影响。）

⚠️ **实现上要多带一个字段**（2026-12-07 真机当场发现漏了）：`CommandDescriptor` 原本只有
`name / description / source / supportsInlineArgs`，**前端根本不知道哪个技能关了** ⇒ 淡色无从下手。
⇒ 给 `CommandDescriptor` 加 `dormant?: boolean`（只由 `toSkillDescriptor` 设），前端只读它做
`data-dormant` + 一条 CSS。**仍然不许把它渲染成任何文字**。

⚠️ 这条是 UI 行为改动，按 `AGENTS.md` 11.8 要先出静态 demo（改前/改后并排）再动 `app/`。

### 9.7 四处判据（新表，旧表作废）

| 位置 | 判据 | 变化 |
|---|---|---|
| `buildSkillCatalog`（提示词） | `modelInvocable` | 删掉 `&& !userDisabled` |
| `commandCatalog`（`/` 面板） | **不过滤**，只排序 | 原来滤 `userDisabled` |
| `lib/tools/skill`（工具） | 拒绝 `!modelInvocable` | 删掉 `userDisabled` 那条分支 |
| `findSkillInvocations`（手打 `/名字`） | **不过滤** | 原来跳过 `userDisabled` |

⇒ 关掉的技能：**模型不能用、面板/菜单还在、你仍能手动调**。这正是
`disable-model-invocation` 的既有语义（不是我们发明的），也是 pi-web 的行为。

### 9.8 删除清单（一个不留）

- `lib/skill/state/index.ts` + `index.test.ts`
- `lib/index.ts` 的导出块（`:118-126`）
- `lib/tools/skill/index.ts` 的 `userDisabled` 分支（`:78-83`）与错误文案里的 `skill-state.json`
- `app/api/chat/_pipeline/index.ts:27/97`、`app/api/chat/_pipeline/commands/index.ts:16/72-101`
- `app/api/config/skills/route.ts` 重写（不新增文件）
- `app/api/config/route.ts:25/79/103-109`
- `app/services/config/types.ts:33-41`
- `app/services/config/index.ts:27`（`setSkillEnabled` 的注释仍写着「不动 `SKILL.md`」）
- `lib/skill/index.test.ts` 5 处夹具的 `userDisabled: false`
- `app/api/chat/_pipeline/commands/index.test.ts:202-234`（"用户关掉的才不进面板"整组作废，
  改成"关掉的仍在面板里、且排后面"）

### 9.9 迁移

`~/.statve/skill-state.json` 现在的内容是 `{ "version": 1, "disabled": [] }` ⇒ **删文件即可**，
不写迁移代码。⚠️ 删之前先 `cat` 一遍确认 `disabled` 是空的（非空就得逐条写进对应 `SKILL.md`）。

### 9.10 本批不做

- **`user-invocable`**（DSH 的第二个键）：用户没要求；加进来面板会出现第四态（"对用户也隐藏"），
  而那种技能用户的唯一入口是打字 —— 没有意义。
- **批量开关**（pi-web 的 "Enable all / Disable all"）：一次一个，够用。
- **技能更新/导入**：等安装通道；届时"开关会丢"这件事要重新面对（9.12）。
- **块标量里含 `---` 行的文件**：`parseFrontmatter` 的闭合判定是 `line.trim() === "---"`（`:260`），
  缩进的 `---` 也会被当成闭合。这是**既有**行为（加载器和编辑器同一把尺），读写口径一致但都可能错。
  不属于本批 —— 修它要先决定整个解析器要不要换成真 YAML。
- **重名诊断的文案**：关掉的技能若与内置命令重名（`compact` / `clear` / `export` / `mcp` / `reload`），
  `commandCatalog` 那句「仍可用 `skill` 工具加载，或直接打 `/名字`」对它是半错的（`skill` 工具会拒）。
  今天 39 个技能里没有重名，不为一个假想场景加分支。

### 9.11 验收

**单测**

| 文件 | 用例 |
|---|---|
| `lib/skill/frontmatter/index.test.ts`（新） | R1–R10 各一条：无键插入 / 有键改 true / false 删行 / false 且无键原样 / 幂等（连拨两次字符串不变）/ CRLF 保留 / BOM 保留 / 混合换行抛错 / 无 frontmatter 抛错 / **带引号键名抛错（R9）** / **不变量：`parseFrontmatter(编辑器产物)` 的键与正文与预期一致** |
| `lib/skill/index.test.ts` | 夹具去掉 `userDisabled`；`buildSkillCatalog` 只按 `modelInvocable` 滤 |
| `app/api/chat/_pipeline/commands/index.test.ts` | 关掉的技能**在**面板里，且排在开着的后面；作者写 true 的照列 |

**真机（dev server + 浏览器）**

| # | 操作 | 期望 |
|---|---|---|
| 1 | 面板把 `ai-article` 关掉 | `~/.agents/skills/ai-article/SKILL.md` **只多一行** `disable-model-invocation: true`；其它字段、正文、换行符逐字节不变（`fc /b` 或 node 比对） |
| 2 | 同一会话发下一条消息：① 让模型调 `skill("ai-article")` ② 问它「你手上的技能里有 ai-article 吗」 | ① **拒绝**（硬证据）② 回答**没有**（软证据）。⚠️ 今天没有"请求观察"入口（C87 未做），**看不到提示词全文** —— 所以硬证据是"工具拒绝 + 单测"，模型复述只能算辅证，别把它当唯一判据 |
| 3 | 输入 `/ai` 看菜单 | `ai-article` **还在**，且排在技能组末尾 |
| 4 | 手打 `/ai-article 写一篇短文` 发送 | 仍注入 `<skill_content>`（手势路径不管作者的键） |
| 5 | 让模型调 `skill("ai-article")` | 拒绝，文案提 `disable-model-invocation`，**不出现** `skill-state.json` |
| 6 | 再拨回开 | 那一行**消失**；文件与操作前**哈希一致** |
| 7 | 连拨两次开 | 第二次 `changed:false`，文件 mtime **不变** |
| 8 | 挑一个 CRLF 的 SKILL.md 拨一次 | 换行风格不变（`Format-Hex` 核 `0D 0A` 仍在） |
| 9 | 把 `handoff` 拨开（作者原本写了 true） | 那一行被删 ⇒ 模型能用；面板不再有任何"作者限定"标签 |
| 10 | 手工把某个 `SKILL.md` 的 frontmatter 改坏（闭合行后面加一句正文） | **面板里没有它** + 诊断点名 + PATCH **404** + **文件一个字不动** |
| 11 | 看 `/` 菜单里关掉的那个技能 | **没有任何「关」标记**（无文字、无角标），只有"排在技能组最后" + 名字淡一档 |
| 12 | 造一个带引号键名的技能（`"disable-model-invocation": true`）再拨它的开关 | **面板里没有它** + 诊断点名 + PATCH **404** + 文件不动（加载器先判坏，走不到写手；R9 是纯函数层保险，见 9.4） |

**回归**：`tsc --noEmit` 0 · `eslint .` 0 · `prettier --check` clean · `node scripts/check-plan.mjs` ✅ ·
`pnpm test` 全绿（技能相关的 15 条账本单测消失，新增约 10 条）。

### 9.11.1 实测结果（2026-12-07，逐条对账）

| # | 结果 |
|---|---|
| 1 | ✅ `ai-article` 在第 **4** 行插入 `disable-model-invocation: true`（闭合 `---` 之前）；逐行 diff = **+1 行**，别处一字未动 |
| 2 | ✅ **端到端**：同一会话问模型「你清单里有没有 handoff/retro/teach、一共几个、有没有 ai-article」→ 回答「**没有这三个**」「**30 个**」「ai-article 在」。39 − 9 = 30，**数字完全对上** |
| 3 | ✅ `/` 菜单 **44 条** = 5 内置命令 + 39 技能；9 个关掉的**全部**排在技能组最后（`data-dormant=true`） |
| 4 | ⚠️ **没单独跑**：手势路径的代码这次只删了过滤（`findSkillInvocations` 不再看 `userDisabled`），行为由单测守着；为避免往用户会话里再塞一条测试消息，真机这一条略过 |
| 5 | ⚠️ **没单独跑**：`skill` 工具拒绝由 `lib/tools/skill` 的单测覆盖（`!modelInvocable` 分支没动） |
| 6 | ✅ 拨回后哈希 **== 基线**（`6017FD5A…FD070`），文件里键数 0 |
| 7 | ✅ 第二次拨"关"返回 `changed:false`，mtime 与哈希都**没变** |
| 8 | ✅ CRLF 探针：插入后 7 个 CRLF、**0 个裸 LF** |
| 9 | ✅ `handoff` 拨开 = 第 **5** 行被删；拨回后哈希 **== 基线** |
| 10 | ✅ 坏 frontmatter 探针：面板里没有它 + 诊断点名 + PATCH **404** + 文件不动 |
| 11 | ✅ 菜单里 **0 个「关」字样**；开着 = `rgb(17,19,21)`（`--ink`），关着 = `rgb(139,143,150)`（`--ink-faint`） |
| 12 | ✅ 带引号键名探针：与 10 同（404、文件不动）—— **加载器先拦，写手根本走不到** |

**那次实测还顺手证明了一件更大的事**：在面板里关掉 `ai-article` 的**同一刻**，我这边（DSH 宿主）的技能目录也把
`ai-article` 去掉了，拨回来又立刻回来 —— 这是"**这个键别家也认**"的实证（见 9.12 最后一条）。

### 9.12 代价与将来债（诚实记）

**先把语义边界钉死**（2026-12-07 用户原话：「作者的建议是作者的 具体咋用还是看用户的 只要 ai 别乱读取就好了」）——
这个开关管的是「**AI 会不会自己读**」，**不是**「这个技能存不存在」。于是两条原本被记成"代价"的东西
其实不是代价，是定义：

- **「关掉后 `/` 菜单里还在、手打 `/名字` 仍可用」不是缺陷，是定义。**
  关 = 不许 AI 自作主张；手打 = 你自己叫它，`disable-model-invocation` 这个键本来就只管前者。
- **「分不清作者写的和你拨的」不是代价。** 作者的建议就该由用户覆盖；文件里就是一个布尔值，
  谁写的并不重要 —— 面板上那个开关就是**用户的决定权**。这正是用户抱怨过的那件事
  （「我想用这几个 skill 咋办」）的 GUI 解法。

剩下三条是真代价：

1. **技术上真的分不清** ⇒ 界面**不会**有「这是作者锁的，别动」这种提示。后果：一个你从没碰过的
   技能也可能显示为"关"（作者写的）。hint 里会说这一句，不必再加第二个概念。
2. **将来做技能导入/更新时，开关会丢** —— 写进 `SKILL.md` 的代价，pi-web 同样没解决
   （`lib/skill-updates.ts` 里 grep `frontmatter|preserve|merge|overwrite` 0 命中）。
   ⇒ 那时要么"更新前把 `disable-model-invocation` 摘出来、更新后写回"，要么接受丢。
   **新功能开工时必须先回答这条**（否则会变成"用户升级一下技能，开关静默失效"）。
3. **混合换行 / 无 frontmatter 的文件不改**（抛错）。这比"猜一个"安全，但用户会觉得
   "这个技能拨不动" —— 错误信息要说到点子上（"换行不统一" / "frontmatter 不合法"）。
4. ⭐ **跨 harness 的影响是双向的（2026-12-07 实测，这一条比原来想的更强）**：⑧ 当时说"别家看不到我们的账"
   —— 现在反过来：**别家看得到，所以开关是共享的**。实测在面板里关掉 `ai-article` 的同一刻，
   DSH 宿主给我的技能目录也把它去掉了，拨回来又立刻回来。
   ⇒ 两个后果都要认：
   - **好的**：一处关掉，statve / DSH / pi / Claude Code 全都不会自动用它（这才是"别让 AI 乱读"的完整解）；
   - **要提醒的**：在别家（比如 Claude Code）里改的 `disable-model-invocation`，这里重启/重扫后也会变 ——
     **面板显示的是文件的现状，不是"你在 statve 里做过什么"**。这条**记在这里**，用户文档等这批交付后一起补
     （面板 foot 已经说明"直接改 `SKILL.md`、不另存状态"，够用户推断开关是文件级的）。

## ⑩ 「＋ 手动创建技能」= 跳一个预填好的会话（2026-12-07，用户拍板 A 方案）

用户原话：「1、手动创建A 方案 2、默认拒绝然后给他覆盖按钮。3、先做手动创建」。
（第 2 条是 **zip 导入**的规矩，本批不做，记在这里防丢：**同名默认拒绝 + 给一个「覆盖」按钮**。）

### 10.1 为什么是 A 而不是"自己的表单"

两个形态摆过（详案 4.6 留的口子）：

| | A · 跳会话 + 预填 `/skill-creator` | B · 弹框里自己写表单 |
|---|---|---|
| 要写什么 | 一次 `create()` + 一次写草稿 | 表单 + 校验（名字规则 / description 必填 / frontmatter 格式）+ 模板 |
| 谁来保证质量 | **`skill-creator` 这个技能**（它自带"先问清楚再写"的工作流） | 我们的表单（只会校验格式，教不了怎么写好） |
| 成本 | 小 | 中，而且未来每加一条校验都要跟 `skill-creator` 对齐 |

⇒ 选 A：**不重新发明一遍"怎么创建一个技能"**，复用已经装好的那个技能。

### 10.2 行为（一次点击，四步）

1. 弹框关闭
2. 新建一条会话并切过去（复用 `onCreateSession` 那条路：先丢掉当前的空会话、切回"对话"视图）
3. 在新会话的草稿里写 `/skill-creator `（**带尾空格**）
4. 用户补一句"我要做一个 XX 技能"，回车发送

**为什么预填、不自动发送**：`skill-creator` 的第一步就是问你"要做什么"，所以
一条空的 `/skill-creator` 只会换来一句反问 —— 多一轮。预填让他**补完再发**，
而且"输入框里为什么多了几个字"是**看得见**的，不需要额外解释。

**没有工作空间时按钮禁用**：会话必须挂在一个工作空间上（`cwd`），没有工作空间就建不出会话。
`title` 说「先建一个工作空间」—— 静默点了没反应是最差的那种。

### 10.3 改动点（3 个文件，全是复用）

| 文件 | 改什么 |
|---|---|
| `app/lib/use-command-menu.ts` | 暴露 `seedDraft(id, text)` —— 给**指定会话**写草稿。现有的 `setDrafts` 只认闭包里的 `sessionId`，而"刚新建的会话 id"在同一次回调里还没成为当前会话 ⇒ 必须能指定 id |
| `app/lib/use-new-skill-session.ts`（新） | 四步副作用封在这里（丢空会话 → 切视图 → 建会话 → 按 id 写草稿）；`workspaceId === ""` 时返回 `undefined`（调用方据此禁用按钮） |
| `app/components/config-dialog/index.tsx` | `ConfigEntry` / `ConfigDialog` 收 `onCreateSkill?: () => void`；**先关弹框再调回调**（见 10.5 的真机 bug）；按钮 `disabled={!onCreateSkill}` + `title` |
| `app/components/config-dialog/panes.tsx`（新，拆分） | 技能页与 `Switch` 搬出去 —— `index.tsx` 加完这批撞到 `max-lines: 500`，按 `AGENTS.md` 11.9 拆 |
| `app/page.tsx` | 接线：`useNewSkillSession({ workspaceId: groups[0]?.workspaceId ?? "", … })` |

`workspaceId` 取 `groups[0]?.workspaceId`（最近活跃的那个）；`groups` 为空 ⇒ hook 返回 `undefined` ⇒ 按钮自动禁用。
⚠️ **2026-12-24 修正：这一行是 bug（挂错工作空间），见 ⑫ —— 别照抄它。**

### 10.4 本批不做

- **B 表单**（见 10.1 的取舍）。
- **zip 导入**：形态已定（同名默认拒绝 + 覆盖按钮），但它是"安装通道"，工作量与安全面都大得多
  （路径穿越 / zip bomb / 同名冲突三关），单独一批。

  ✅ **2026-12-07 用户决定暂不做**（原话：「zip 引入这个暂时不做 有需要再做」）。
  紧接着又补一句：「zip 导入的按钮直接隐藏掉吧」⇒ 那个 `＋ 导入本地 zip` 按钮**已从界面上删掉**
  （不是 `disabled`：一个永远点不动的按钮只会让人问"为什么点不了"）。将来做的时候要把它加回来。

  ⚠️ **别把下面这份当成已定方案** —— 讨论时给过 5 条建议（任意深度找 SKILL.md / 一包多技能 /
  默认写 `~/.statve/skills` / 整目录替换 / 引一个纯 JS 的解压库 + 50MB·500 条·5MB 三个上限），
  **一条都没拍**。真正拍过的只有"同名默认拒绝 + 给覆盖按钮"这一条。将来要做，从这 5 条重新问起。
- **自动发送命令**：见 10.2。

### 10.5 验收

⚠️ 这一批**没有可单测的 seam**：改动全是 hook 调用与组件 props，没有新的纯函数
（`setDraft` 的纯逻辑已经有一组单测守着）。所以靠真机，**并如实写在这里**，不假装有测试。

| # | 操作 | 期望 |
|---|---|---|
| 1 | 有工作空间时打开配置 → 技能页 | 「＋ 手动创建技能」**可点**（鼠标变手形） |
| 2 | 点它 | 弹框关闭；左栏多出一条新会话并选中；输入框里是 `/skill-creator `，光标在末尾 |
| 3 | 在它后面打「我要做一个 XX 技能」并回车 | 正常发送；`skill-creator` 的正文被注入（轨迹里第一条是它） |
| 4 | 当前会话是**空会话**时再点一次 | 那条空会话被丢掉（不堆一串"新会话"） |
| 5 | 把工作空间全删掉再打开配置 | 按钮**禁用**，`title` 说「先建一个工作空间」 |
| 6 | 连点两次（快速） | 不会建出两条会话（`busy` 或 `create` 的幂等要挡住）—— 若挡不住，记**已知弱点** |

第 6 条是我现在说不准的一条：`create()` 没有并发保护，双击可能建两条空会话（服务端会不会清掉，见
`discardEmptySession` 的判据）。真机验到再说，**不许写成"应该没问题"**。

### 10.5.1 实测结果（2026-12-07，逐条对账）

| # | 结果 |
|---|---|
| 1 | ✅ 按钮 `disabled=false`、`cursor: pointer`、title 正确；zip 按钮仍 `disabled`（title「还没做：等安装通道」） |
| 2 | ✅ 弹框关闭 + 左栏多一条「新会话」并选中 + 输入框里是 `/skill-creator ` —— **而且它渲染成了技能 chip**（「技能 /skill-creator ×」），说明前端已经把手势认出来了 |
| 3 | ✅ 在它后面补一句「按你刚收到的技能正文，第 2 步叫什么」回车 → 模型答「第 2 步叫 **Choose invocation**」—— 与 `skill-creator/SKILL.md` 正文第 2 步**逐字对应** ⇒ **正文真的被注入了** |
| 4 | ✅ 当前是空会话时再点一次 → 会话总数 **31 → 31**（旧空会话被丢、新的建了，净 0） |
| 5 | ⚠️ **没真机**：验证它得删掉**所有**工作空间，而删工作空间会连带删名下的会话（31 条）—— 风险远大于收益。判据靠代码：`workspaceId === "" ⇒ undefined ⇒ disabled={!onCreateSkill}`，而"有工作空间时 = false"已在第 1 条验到 |
| 6 | ✅ 双击那个按钮 → 总数仍 **31**（只建一条）。机制是"点一次就关弹框"：第二下落在遮罩上 |

**真机抓到一个 bug（已修）**：第一版 `onCreateSkill` 只调了 hook，**没关弹框** —— 输入框里已经预填好了，
但弹框盖在上面，用户会以为"点了没反应"。修法：`ConfigEntry` 里包一层 `startSkillCreation = () => { close(); onCreateSkill?.(); }`，
**顺序有意义**（先让用户看见输入框）。

**一个副作用要记**：第 3 条那次真机在用户的会话里留了一条测试消息（问题 + 那句「Choose invocation」的回答）。

### 10.6 风险与已知弱点

1. **依赖 `skill-creator` 存在**：用户删了它，预填的 `/skill-creator` 就是一串普通文字
   （`findSkillInvocations` 查不中就静默），模型会当普通需求理解 —— 不会报错，但也不是那条工作流。
   不为这个加分支（它是装技能时自带的，删了说明不要）。
2. **草稿是"按会话"的**：新建会话 → 写草稿 → 用户切走再切回来，草稿还在（这是 `C59` 的既定行为，符合预期）。
3. **不自动聚焦**：新建会话后 textarea 可能还在挂载。用户看一眼就知道要打字 —— 不做自动 focus（会跟移动端键盘打架）。
4. ⚠️ **`app/page.tsx` 已经顶到 `max-lines: 500`**（这批加完正好 500）。**下一个动页面的功能必须先拆它**
   —— 最自然的切法是把"会话操作三件套"（`discardUntouched` / `create` / `forgetDraft` 的接线）抽成一个 hook。
   这条写在这里，是为了让下一个人**先拆再加**，而不是去动 `eslint-disable`。

## ⑪ 真机反馈修的四条（2026-12-07 下午）

用户在用的时候报了四条，原话照抄：

1. 「命令面板在页面刷新之后才有，`/reload` 是没有的」
2. 「咱们不是说 skill 列表禁用的排在后面吗，怎么现在排序还是很奇怪」
3. 「有一些技能描述特别的长 默认只展示两行，有需要的自己点击展开查看」
4. 「技能配置的定制写了一堆的旁白……简练一点介绍功能就好」

### 11.1 `/reload` 不刷新命令快照（真 bug，已修）

**根因**：前端的命令快照**只跟着 `sessionId` 拉一次**（`use-command-menu` 的 effect）；
`/reload` 重读的是**服务端**的静态配置，前端这份没人管 —— 于是"新建了技能文件、`/reload` 了、
面板还是没有"，只有刷新页面（重建快照）才出现。

**修法**：`submit` 里 `onRunCommand(raw)` 成功后，若命令名是 `reload` ⇒ 调 `refreshCommands()`。
只认 `reload`：其它内置命令都不改变技能清单，白拉一次没意义。

**真机**：页面加载后新建 `zzz-probe` → 打 `/` 是 **45 条、没有它** → 手打 `/reload` 回车 → 再打 `/`
是 **46 条、它在开着的组里**（index 35）。探针已删。

⚠️ 顺带记一句：`/reload` 自己的报告里写着「技能 / 斜杠命令 / 工作区记忆：本来就每次请求重新读，无需重载」
—— 这句对**服务端**成立，对**前端快照**不成立。**这就是那道缝**。

### 11.2 排序：**两处规则必须一致** —— 配置页当初漏了（已修）

用户第一次说「排序还是很奇怪」，我查了 `/` 菜单：**它对**（开着的在前、关着的在后）。
于是我把原因归结为"两处规则不同、而且 `gold-price` 自己写了 `disable-model-invocation: true`"。

**用户第二次直接点破**：「咱们之前还约定 启用的在前面，禁用的在后面 **你自己定的你忘了**」。

他对了。那条约定当时只落在 `/` 菜单（`commandCatalog` 的排序）上，**配置页从来没排过** ——
它一直是 `loadSkills` 的输出顺序（根优先 + 组内名字）。`gold-price` 住在私有根（第一层）、
又是那里唯一的技能，所以它排全表第一个，而不是像 `/` 菜单那样落到最后。

**修法**：`lib/skill` 新增 `sortSkillsForPanel(skills)`（开着的在前、关着的在后，各自按名），
`GET /api/config` 用它排完再返回。

**为什么不在 `loadSkills` 里直接这么排**：`loadSkills` 的输出顺序（根优先 + 组内名字序）是
**提示词清单**要的稳定性 —— 同样的技能永远同样的提示词。而"开着的往前放"是**面板**的产品决定。
两处需求不同，混在一起以后一定会有一方被改坏。

**真机**：`gold-price` 从 **index 0 → index 30**；40 条里前 **30** 条全开着、后 **10** 条全关着
（`firstOffIndex=30` 且"之后全是关的"）。3 条单测守着（含"字母序最前的关技能也只能落在关组开头"
和"不改传入数组"）。

配置页和 `/` 菜单现在**同一条规则**。

### 11.3 描述默认两行、点开看全文

`config-dialog.module.css` 的 `.desc`：`line-clamp: 2` + `overflow: hidden`；
`[data-expanded="true"]` 去掉 clamp。`panes.tsx` 抽出 `SkillRow` 组件（带 `useState`），
desc 从 `<div>` 改成 `<button>`（键盘能 Tab、读屏会说"按钮"）。

⚠️ 故意**不量高度**（`scrollHeight > clientHeight` 那套）：量高度要先渲染再判断，会闪一帧
"先展开再收起"。所以短描述也带 clamp（一行都没满，不生效）、也可点（点了没变化，无害）。

### 11.4 文案砍短

用户原话：「这段话是废话」—— 指的是「作者写的只是建议……改动下一次请求生效」那一段。

| 位置 | 改前 | 改后 |
|---|---|---|
| hint | 5 行（键名 / 三道闸 / "作者只是建议" / "下一次请求生效"） | **一句话**：关掉 = AI 不会自己读它；你手打 `/名称` 仍可用。 |
| foot | 3 行 | **一句话**：开关直接改 `SKILL.md` 的那一行，不另存状态。项目级技能不在本页。 |

效果：一屏从 3 行技能变成 **5 行**（`archify` 那行从 8 行屏收到 2 行）。

## ⑫ 「＋ 手动创建技能」把新会话挂错工作空间（2026-12-24 用户反馈，已修）

**用户原话**：「手动创建技能有bug 我当前选中的是A工作空间的会话 点击设置里面的新增skill 新的会话创建在第一个工作空间的第一个会话 这合理吗」

**不合理，是 bug。** 根因就在 10.3 那条接线：`workspaceId: groups[0]?.workspaceId ?? ""`。
`groups` 的组顺序是**工作空间记录 `updatedAt` 倒序**（`app/lib/session-groups/index.ts`）——
第一组只是「最近改过的那条工作空间记录」，**不是**「我正在看的会话」。
两个条件一叠就复现：用户选中 A 里的会话，而 B 的工作空间记录 `updatedAt` 更新 ⇒ 新会话被建在 B。
（原注释写的「最近活跃的那个」也不准确：组顺序跟会话活跃无关。）

**修法**：`app/lib/use-new-skill-session` 新增纯函数 `skillCreationWorkspaceId(groups, currentId)` ——
当前选中会话属于哪个组，就返回哪个组的 `workspaceId`；
只有**找不到当前会话**时（列表还没回来 / 一条会话都没有）才回退到第一组；
一个工作空间都没有返回空串（hook 返回 `undefined` ⇒ 按钮禁用）。
`app/page.tsx` 的接线从 `groups[0]?.workspaceId ?? ""` 改成 `skillCreationWorkspaceId(groups, currentId)`。

**验收**（单测 `app/lib/use-new-skill-session/index.test.ts`，夹具经真 `groupSessions` 产出）：

| # | 输入 | 期望 |
|---|---|---|
| 1 | 选中 A 里的会话、侧栏第一组是 B（`groups[0]` = B） | 返回 **A**（复现用户场景） |
| 2 | 选中的会话本来就在第一组 | 返回第一组 |
| 3 | 当前 id 为空 / 不在任何组里 | 回退第一组（不返回空串，按钮不会瞬间变灰） |
| 4 | 一个工作空间都没有 | 空串（按钮禁用） |

**为什么只测纯函数**：页面接线只有一行，仓库里没有 jsdom / 组件测试；这个纯函数就是
「选哪个工作空间」的唯一判据，接线由 `tsc` + 代码审查兜底。

**已知取舍**：没有当前会话可依据时（例如有工作空间记录但一条会话都没有）仍回退到第一组；
想让按钮在那时禁用是另一条产品决定，这次不改。

**提交**：`249572b`（判定函数 + 接线 + 4 条单测 + 本节）。
