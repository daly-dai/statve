# 使用 MCP 接入（C1）· 正常流程

> 面向"想接一个 MCP server 用起来"的人。**不需要重启进程**，也不需要改代码。
> 状态：2026-12-03 在真机上整条验收通过（配置 → 批准 → 模型调用 → 审批 → 结果）。

## 0. 前置：配置写在哪

| 东西 | 位置 |
|---|---|
| 配置 | `<数据根>/mcp.json`，默认 `C:\Users\<你>\.statve\mcp.json` |
| 批准记档 | `<数据根>/mcp-approvals.json`（**你批准过哪台**就记在这，删掉 = 全部回到待批准） |

`STATVE_HOME` 环境变量可改数据根，两个文件跟着走。

## 1. 写配置（加一台 server）

`mcp.json` 的形状（顶层键是 `mcpServers`，与 Claude Desktop / Cursor / Cline 一致，别人的文档可以直接粘）：

```json
{
  "mcpServers": {
    "fs": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "E:\\work-space"],
      "env": {},
      "exposure": "deferred"
    }
  }
}
```

| 字段 | 说明 |
|---|---|
| 键名（`fs`） | **你自己起的别名**，用来拼公开工具名 `mcp__fs__<原工具名>`。不用 server 自报的名字 |
| `command` / `args` | 起子进程的命令。第一版**只支持 stdio**；写 `url` 会明确报「只支持 stdio」 |
| `env` | 给子进程的环境变量（token 放这里）。**不是**把你整份 `process.env` 传下去——只合并一份安全白名单 |
| `cwd` | 可选。子进程的工作目录 |
| `exposure` | `deferred`（默认，工具先不给模型，靠 `tool_search` 搜出来）/ `direct`（直接平铺进工具列表，适合工具少的 server）。**另外三档没实现，写了会报错** |
| `description` | 可选。**一句「这台是干什么的」**，会进系统提示词的 MCP 那一节（形如 `- weather：6 把工具 · 天气预报与逐小时预报`）。不写时用 server 自己 `initialize` 声明的 `instructions` 第一行兜底。**写它能让模型在想"查天气"时想到这台，而不是去抓网页**（2026-12-04 真机：不写时同一句话会走 `web_search`） |
| `versionNegotiation` | 可选 `legacy`（默认）/ `auto`。现役 server 基本不用动 |

> 🧪 **想不装东西先试一遍**？用仓库里的夹具 server（只在本机有）：
> ```json
> { "mcpServers": { "fx": {
>     "command": "node",
>     "args": ["E:\\work-space\\statve\\lib\\mcp\\manager\\stdio\\fixture-server.mjs"],
>     "exposure": "direct"
> } } }
> ```
> 它有三个工具：`echo`（声明了只读）、`whoami`（**没声明**注解）、`fail`（永远失败）。

## 2. 看状态：`/mcp`

在**任意会话**的输入框里敲 `/mcp` 再回车：

```
MCP：1 台（已启用 0 / 待批准 1）

  ⏸ fx：还没批准 · 未启用 ← 敲 `/mcp approve fx`

用法：`/mcp`（列表）· `/mcp approve <别名>`（启用）· `/mcp reconnect <别名>`（重连）
```

⚠️ **已知显示问题**：命令结果目前渲染在**消息流最底部**的一行灰色小字里，多行内容会被挤掉、很容易看不见（见本文末「已知问题」）。看不到就往上滚一点点，或看 dev 终端里的 `[command/run] /mcp → success`。

**为什么有"待批准"**：装一个 server = 允许一个第三方程序在你机器上跑。所以在有人点头之前：
- 模型**看不到**它的任何工具（`visibleTools: []`）；
- 它**不会**被连上。

## 3. 批准：`/mcp approve <别名>`

```
/mcp approve fx
```

```
已批准「fx」，正在连接…（用 `/mcp` 看状态）
它跑的是：C:\Program Files\nodejs\node.exe …\fixture-server.mjs
```

> 第二行是故意的：**批准的是什么，当场给你看**（完整命令 + 参数）。规范要求的那次"可取消 / 标危险"的图形同意框还在 `C77`（配置页）里，没做之前这就是它的文字版。

再敲一次 `/mcp`：

```
MCP：1 台（已启用 1 / 待批准 0）

  ✅ fx：已连上 · 3 把工具
```

刚批准的一瞬间可能显示 `准备连接中（再敲一次看进展）` —— 连接是懒建的，再敲一次就好。

## 4. 用起来：让模型调

- `exposure: "direct"`（上面夹具这种）：工具**已经在**模型手里，直接说「调用 `mcp__fx__echo`，text 传 hello」就行。
- `exposure: "deferred"`（默认，推荐给工具多的 server）：模型先用 `tool_search` 搜（如「list directory」），命中的工具**从下一轮开始**可以直接调。

**审批行为（E5，2026-12-03 起）**：

| server 声明 | 调用时 |
|---|---|
| 声明了「只读」且非破坏性（如 `readOnlyHint: true`） | **不弹框**，直接执行 |
| 没声明注解 | **弹框**（`Y 允许` / `A 本会话允许` / `P 一直允许` / `N 拒绝`）——「缺注解就问」 |
| 声明了"可能破坏" | 弹框 |

> 这正是这套设计的取舍：**远端工具不能因为它"看起来只读"就放行**——作者说的不算数，只有明确声明才放行。

## 5. 改配置 / 排障

| 场景 | 做法 |
|---|---|
| 加一台 / 删一台 / 改参数 | 直接改 `mcp.json`，**不用重启进程**：下一个请求会按内容指纹重建宿主（连接会断一次，正常）。改动的那台会回到**待批准**（指纹绑 command/args/env/cwd） |
| 连接卡死 / 想重来 | `/mcp reconnect <别名>` |
| 配置写错了 | `/mcp` 的「配置问题」会列出：文件级（JSON 语法）或某一台（字段不对）。**坏一台不连累别的** |
| 看不到某台 | 先看它是不是"待批准"；再看 `exposure` 是不是 `deferred`（那要先 `tool_search`） |
| 改了 env 里的 token 没生效 | env 在**批准指纹**里：改了就回待批准，重新 `/mcp approve` |

## 6. 关掉 / 清理

```jsonc
// 想临时不用：把那台从 mcpServers 里删掉（或改 exposure 都没用，删才是关）
{}
```

- 删 `mcp.json` 里的条目 ⇒ 下一请求就不再有这台（已连的会被关掉）。
- 想让它回到"待批准"：删 `mcp-approvals.json` 里对应的那条，或删整个文件（= 全部重新批准）。

## 7. 已知问题（记录在案）

| # | 问题 | 状态 |
|---|---|---|
| 1 | **命令结果看不见**：`/mcp` `/reload` 的输出渲染成消息流底部的一行灰色小字，多行被挤掉 | ⚠️ **待修**（显示层；C13 老问题，被多行的新命令暴露） |
| 2 | 图形同意框 / 读数面板 | ➡️ 移交 `C77`（配置页） |
| 3 | 远程 HTTP server（`url` + `X-API-Key`） | ➡️ 池子 `C78` |
| 4 | mac / Linux 上子进程树收不干净（`taskkill` 只在 Windows 生效） | ➡️ 推广前处理（`c1-mcp` 9.14 的 G6） |
| 5 | 没有 `/reload` 命令时的替代：改配置会自动生效 | `/reload` 已在 `feat/c79-reload` 分支，合并后可用 |
| 6 | **问 agent「MCP 状态」时它去翻 Claude / VS Code 的配置**，答"本机没有 MCP" | ✅ **2026-12-03 已修（C82）**：给模型注册了一把只读工具 `mcp_status`，它被问状态时**自己就能查**（配置在哪、每台启用没有、连上没、几把工具）。**提示词里没有加任何警告** —— 那天翻车的根因是"它没有能回答这个问题的手"，不是"它不听话"。⚠️ 同一会话的历史里可能还留着旧结论 ⇒ **开个新会话再问一次** |

## 8. 一页速查

```
写 ~/.statve/mcp.json
   ↓
/mcp                    看状态（待批准？已连上？问题？）
   ↓
/mcp approve <别名>     启用它（会打印完整命令）
   ↓
跟模型说话（direct 直接调；deferred 先 tool_search）
   ↓
改配置不用重启；卡死用 /mcp reconnect <别名>
```
