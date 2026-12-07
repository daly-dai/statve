# C78 · MCP 远程 HTTP 传输（streamable HTTP）

> 2026-12-04 落地。触发是用户原话：「帮我添加 `https://mcp.parallel.ai/mcp`、`https://mcp.deepwiki.com/mcp` 这两个 mcp」
> —— 而这两台都是**远程 HTTP**，被当时的「第一版只支持 stdio」直接挡住。

## ① 需求（`PLAN.md` 需求池原文）

> **C78** MCP 远程 HTTP 传输（C1 第二版）：接 `StreamableHTTPClientTransport`，配置支持 `url` + `headers`（如 `X-API-Key`）

## ② 依据

| 来源 | 事实 |
|---|---|
| 池子行的原依据（2026-12-02） | C1 场景冒烟时「装 GroundAPI MCP」被 `<第一版只支持 stdio>` 挡住；SaaS 类 MCP **绝大多数是 HTTP** |
| 官方包 | `@modelcontextprotocol/client` 2.4.0 已导出 `StreamableHTTPClientTransport`（`options.requestInit.headers` 就是放 key 的地方）—— **不用自研传输** |
| 真机探活（2026-12-04） | 两台都用官方传输连上了，**都不需要 API key**：deepwiki 3 把工具、parallel 7 把工具 |

## ③ 详细设计

### 3.1 配置形状：`url` 就是远程，`command` 就是本地

**不新增 `transport` 字段给用户写** —— 判据是"写没写 `url`"，与 Claude Desktop / Cursor / Cline / pi 的约定一致，别人文档里的配置粘过来就能用。

```jsonc
{
  "mcpServers": {
    "deepwiki": {
      "url": "https://mcp.deepwiki.com/mcp",   // ← 有 url = 远程
      "description": "DeepWiki：GitHub 仓库的 AI 文档问答",
      "exposure": "deferred"
    }
  }
}
```

| 规则 | 为什么 |
|---|---|
| `url` + `command` 同时写 ⇒ **报错** | 一个条目是远程还是本地要能一口说清；猜一个就会静默连错地方 |
| 两个都没写 ⇒ 报错并同时点出 `command` 与 `url` | 老文案只说 command，写远程的人会以为"我写了 url 啊" |
| `url` 必须是 `http(s)://` | `mcp.deepwiki.com/mcp`（少 scheme）会被 fetch 报一个难懂的错 |
| `type: "sse"` ⇒ **明确拒绝**并告诉他"去掉 type、只留 url" | 那是 2024-11 的旧传输；静默当 http 会让人以为接上了 |
| 远程那条**没有 `env`**，凭据只放 `headers` | 这条路不起进程，没有环境变量可传 |
| `headers` 头名**不校验** | `X-API-Key` / `Authorization` 各家不一样，认死一个反而挡人 |

类型上做成**联合**（`McpStdioConfig | McpHttpConfig`，由 `transport` 区分）：这样 `server.command` 在 HTTP 那支上**编译期就不存在** —— 不会出现"远程条目读到 undefined 的 command"。

### 3.2 传输选择只在一处

```ts
// lib/mcp/runtime/index.ts
function connectionFor(server: McpServerConfig): Promise<McpConnection> {
  return server.transport === "http"
    ? createHttpConnection(server)
    : createStdioConnection(server);
}
```

manager 不知道有几种传输 —— 加第三种时只动这一行。

### 3.3 两条连接的"失败方式"分开写

`lib/mcp/manager/http/index.ts` 与 `../stdio` 是兄弟文件，不复用。因为诊断完全不同：
stdio 起不来要抓 **stderr 尾巴**；http 连不上要看 **HTTP 状态 / 网络错误**（`transport.onerror` 拿到的比 `connect()` 那句 "Connection closed" 具体得多）。
混在一个文件里，两套诊断会互相污染。

`pid()` 对 HTTP 返回 `null` —— 它不是进程，manager 的杀进程树逻辑会自动跳过。

### 3.4 界面

配置弹框那一行末尾的等宽小字：stdio 显示 `命令 + 参数`，http 显示 `url`（`/api/config` 统一吐一个 `endpoint` 字段）。
`/api/config` 的响应因此多了 `transport`、少了 `command`/`args`。

## ④ 验收

**单测（默认跑，离线可绿）**

1. 只写 `url` ⇒ `transport: "http"`、`headers: {}`；`types` 对得上
2. `url` + `headers` ⇒ 原样保留（含 `X-API-Key`）
3. `url` 不是 http(s) / 两个都写 / 两个都没写 / `headers` 形状不对 ⇒ 各自一条 server 级问题
4. `type: "sse"` ⇒ 拒绝且提示"去掉 type、只留 url"
5. 上面这些**不影响别的 server**（坏一台不连累）

**集成（显式开关，默认跳过）** —— `lib/mcp/manager/http/index.integration.test.ts`

```powershell
$env:MCP_HTTP_IT = "1"; node node_modules/vitest/vitest.mjs run lib/mcp/manager/http
```

- deepwiki：握手 → 列工具 → **真调 `read_wiki_structure`** ⇒ 拿到真内容（不是空壳）
- parallel：握手 → 列工具 → **真调 `web_search`** ⇒ 拿到搜索结果
- 为什么默认跳过：它要外网、且依赖别人家的服务今天开着 —— 放进默认套件，"断网 clone 就跑红"的红跟代码无关。

**真机（2026-12-04 实测通过）**

| 检查 | 结果 |
|---|---|
| `~/.statve/mcp.json` 加这两台后 `/api/config` | 3 台全在，`problems: 0`，两台 `transport: "http"` |
| `/api/mcp/servers` | `deepwiki: ready · 3 把工具`、`parallel: ready · 7 把工具`、`weather: ready · 6 把工具` |
| 配置弹框 | 三行都显示「已连接」，远程那两行末尾是 `url`，本地那行是 `npx …` |
| 默认 `visibleTools` | `tool_search` + `mcp_status`（两台远程是 `deferred`，靠 `tool_search` 取，与设计一致） |

## ⑤ 明确不做

- **HTTP+SSE 旧传输**（`type: "sse"`）：明确拒绝，不做。
- **OAuth 登录流程**：官方传输支持 `authProvider`，但我们要的头部 key 就够；真有 OAuth 需求另开一条。
- **代理 / 超时配置**：`StreamableHTTPClientTransport` 有 `fetch` 注入点，需要时再加。
- **`listChanged` 订阅**：与 stdio 一样不订阅（`C90` 的事，两条路子都没做）。
