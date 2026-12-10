# doc/plan/request-inspector —— 「请求」观察页（C87）

> 入口：`PLAN.md` 的**需求池** C87（原文照搬在 §一）。
> 提取进迭代：I6（2026-12-09）。
> **状态只住池子那一格**；本文件只放内容（需求 / 依据 / 设计 / 验收）。

---

## 一、需求

### 1.1 池子行原文（2026-12-04 入池）

> **「请求观察」页面**：把**每次请求真正发出去的东西**看见 —— 系统提示词全文、工具清单（含 schema）、上下文消息条数与首尾、模型名、审批模式。现在「轨迹」tab 只能看**发生过的动作**，看不到"模型当时被要求了什么"。

### 1.2 用户 2026-12-09 的三条拍板（本轮定案）

1. **入口**：在「对话 / 轨迹」旁边**新开一个 tab**，与轨迹**并列**。
2. **范围**：**所有能展示的都带上** —— 默认的（提示词里写死的）、注入的（来自文件 / 配置）、动态生成的（每请求算出来的）。原话：「信息越多我越可以锁定问题」。
3. **现取**：认「重启服务后**不强刷**页面也能看到新内容」这条验收（见 §4.5、§五 第 6 条）。

---

## 二、依据（一手）

### 2.1 用户原话（痛点的来源）

- 2026-12-04：「后面还需要搭建一个页面，当前 trace 看不到 系统提示词等数据 只能看到轨迹 但是系统提示词也很重要」。
- 真实排障动作（今天仍然只能这么做）：提示词某一节没生效（技能清单 / MCP 那一节 / 工作区记忆）时，只能读代码推断"它到底长什么样"；核对"模型手上到底有哪些工具"只能开 F12 抓 `POST /api/chat` 的 SSE（Server-Sent Events，服务器单向推送的事件流）`done` 帧。

### 2.2 代码事实（file:line）

1. **系统提示词只有一个装配点**：`app/api/chat/_pipeline/index.ts:187` 的 `buildSystemPrompt({...})`，五个输入分别来自：
   - 工作空间根：`toolContext.workspaceRoot`（会话头的 `cwd`）；
   - 技能清单：`buildSkillCatalog(skills, diagnostics)`（`skills` 来自 `:97` 的 `loadSkills`，**每请求只扫一遍**）；
   - 工具专属规矩：`toolRegistry.guidelines()`（`:191`，注册表收集，见 `lib/tools/index.ts:97`）；
   - 工作区记忆：`renderWorkspaceMemorySection(await readWorkspaceMemory(...))`（`:181`，每请求现读 `AGENTS.md`）；
   - MCP 那一节：`renderMcpServersSection(mcp.servers)`（`:193`）。
2. **这个返回值只进引擎，不落盘**：`:199` 交给 `runAgentLoop`；会话日志（`JsonlSessionStore`）与轨迹（`TraceRecorder`）里**没有任何字段**保存它。⇒ "事后回放"是另一项（C71，见 §4.9），本项**不做**。
3. **提示词目前没有"出处"元数据**：`buildSystemPrompt` 只是把一个字符串数组 `join("\n")`（`app/api/chat/_pipeline/prompt/index.ts:140-213`）。要在界面上分"默认 / 注入 / 动态"，必须**在拼装的地方就带上出处**，不能事后靠标题猜（`## 技能` 这种标题不是稳定的锚点）。
4. **已有一条只读装配的先例**：`GET /api/tools`（`app/api/tools/route.ts:44-60`）用 `createPipelineTools` + `host.toolsForRequest(store.buildContext())` 复现了 pipeline 的工具装配，注释自己写着「⚠️ 各写一份必然分叉，别在这条路由里另起炉灶」。它已经把 pipeline 的 4 行**复制**了一份 —— 再加一个"整份请求"接口就是**第三份**。
5. **装配里有一步会等 20 秒**：`_pipeline/index.ts:157-163` 在算工具前 `await host.manager.waitForConnected(config.mcp.readyTimeoutMs)`（默认 20s，冷启动等 MCP 连上）。⇒ 观察接口**不能等**，否则打开 tab 就卡 20 秒。
6. **算工具会"踢一脚"懒连接**：`host.toolsForRequest(...)`（`lib/mcp/runtime/index.ts:185-296`）内部 `manager.snapshot()` 会触发懒连接 —— 和 `/api/tools` 同一行为（`app/api/tools/route.ts:13-14` 有注释）。⇒ 打开 tab 看到某台 server 是 `connecting` **是如实读数，不是 bug**，界面上要能解释。
7. **模型名与审批模式都能现取**：`selectModelSafe()`（`app/api/chat/_pipeline/model.ts:22`，label 来自 `lib/config/index.ts:86` 的 `deepseek`，MOCK 模式是 `mock`）；`getApprovalMode()`（`lib/approvalMode.ts:26`，值域 `suggest | bypass | never`）。
8. **上下文就在内存里**：`store.buildContext()`（`app/api/chat/_pipeline/index.ts:139`）+ `computeContextPressure(store)`（`app/api/chat/_pipeline/context/index.ts:43`）；消息上的 `source` 字段能标出"宿主注入"（如 `/技能名` 注入的技能正文，`_pipeline/index.ts:283-287`）。
9. **MCP 读数已有形状**：`McpServerReadout`（`lib/mcp/status/index.ts:27`，含 `name / state / toolCount / enabled / description? / lastError?`）、配置问题 `McpConfigProblem`（`lib/mcp/config/index.ts:108`）、工具问题 `McpToolProblem`（`lib/mcp/tools/index.ts:48`）。**都不含** headers / env / 命令行。

### 2.3 三条反面教材（"看到的不等于真的"）

1. **2026-12-04 实测约束**（池子 C87 行原文）：服务重启后**不强刷页面**，看到的仍是旧的系统提示词 —— 而提示词其实是每请求现算的。⇒ 缓存 / 旧状态在**看它的那条链路**上。本项把这条变成硬验收（§4.5）。
2. **2026-12-09 C94 真机 500**：单例宿主挂在 `globalThis` 上，dev server 不重启时 HMR（Hot Module Replacement，热替换）只换模块代码，宿主还是**旧代码建的** —— 新路由调 `host.testServer()` 直接 TypeError（见 `lib/mcp/runtime/index.ts:491-501` 的 `HOST_SHAPE_VERSION` 注释）。⇒ 观察页必须**每次现取**，且响应带 `fetchedAt`（抓取时刻）让人能判断"这是什么时候的读数"。
3. **C86 / C82 的已知不对称**：`tool_search` 的索引是**请求开始时**的快照，`mcp_status` 是**执行时**现读的。观察页显示的同样是"装配那一刻"的事实 —— 界面上要写明，不要让读者以为它等价于"执行时"。

---

## 三、原状态格原文存档

提取前（2026-12-09）：

- 详细设计格：`—`
- 验收格：`—`
- 状态格：`未开始`

⇒ 按 `AGENTS.md` 第 10 条，本文件写出 §四 + §五 之后才允许开工。

---

## 四、详细设计

### 4.1 边界：做什么 / 不做什么

**做**：

- 新增「请求」tab（与「对话 / 轨迹」并列）。
- 新增 `GET /api/request?sessionId=`：一次返回"下一次请求会发出去的全部东西"。
- 把 `buildSystemPrompt` 改成**带出处的分块**（默认 / 注入 / 动态），输出字符串逐字节不变。
- 把 pipeline / `/api/tools` / `/api/request` 的装配收成**一处**（§4.2），不复制第三份。

**不做**（明确排除，避免范围膨胀）：

- **不落盘**、不做"事后回放某次 run"（那是 C71；它可能触红线 `lib/agent/index.ts`，单独走流程）。
- 不做历史请求之间的 diff（两次抓取的人工对比靠"复制"）。
- 不展示任何密钥 / headers / env / 命令行（§4.8）。
- 不在观察接口里等 MCP 连接（§2.2 第 5 条）。
- 不改变 `GET /api/tools` 的响应形状（§五 第 4 条）。

### 4.2 唯一装配点：把"装配"从 pipeline 里提出来

**问题**：pipeline 的 1c–1f（建注册表 → 算 MCP 工具 → 读记忆 → 装提示词）目前写在编排函数里。观察接口若照 `/api/tools` 的方式再抄一遍，就是第三份；三份里任何一份漏改，观察页就会**撒谎** —— 而观察页的全部价值就是"看到的就是真的"。

**做法**：新增 `app/api/chat/_pipeline/request-view/index.ts`，导出：

```ts
// 装配"这一代给模型的东西"（只读、无副作用地可重复调用）
export async function prepareModelRequest(input: {
  toolContext: ToolContext;
  store: JsonlSessionStore;
  skills: Skill[];
  diagnostics: SkillDiagnostic[];
  recorder: Pick<TraceRecorder, "runId">; // 只要 runId（同 GET /api/tools 的探测理由）
  send: (frame: StreamFrame) => void;
  host?: McpHost; // 测试注入；缺省 getMcpHost()
}): Promise<{
  context: AgentMessage[];
  toolRegistry: ToolRegistry;
  mcp: McpRequestTools;
  workspaceMemory: WorkspaceMemory;
  promptInput: BuildSystemPromptInput;
  blocks: PromptBlock[];
  systemPrompt: string;
}>;
```

- **pipeline**（`_pipeline/index.ts`）：保留"落盘用户消息 / 技能手势注入"（有副作用，观察接口绝不能做），然后
  `const prepared = await prepareModelRequest({...})`，接着 `runAgentLoop({ systemPrompt: prepared.systemPrompt, messages: prepared.context, tools: prepared.toolRegistry.liveDefinitions(), ... })`。
  改动前先 `await host.manager.waitForConnected(...)`（**只有 pipeline 等**），再把 `host` 传进去。
- **`GET /api/tools`**：改成调 `prepareModelRequest`，响应字段保持 `{ sessionId, workspaceRoot, tools, mcpServers, mcpProblems }` 不变。
- **`GET /api/request`**：在 `prepareModelRequest` 之上补"元数据 + 上下文摘要"（`describeRequest`）。

**为什么这样不会漂**：观察页与 pipeline 走的是**同一个函数**；分叉从"靠自觉"变成"结构上不可能"。**代价**：动了一次 pipeline（不是红线文件），必须用"固定输入 → 逐字节比对提示词"证明行为未变（§4.11 第 ① 步、§五 第 2 条）。

`describeRequest({ sessionId, host?, model?, approval? })` 额外做三件事：

1. `sessionManager.locate` + 404 判定（与既有路由同款）；
2. `selectModelSafe()` / `getApprovalMode()`（可注入，便于单测）；
3. 把 `context` 折成摘要（条数 / 字符数 / 每条 role + source + 首 80 字），并算 `prompt.hash`（sha256 前 12 位，用来判断"两次抓取到底变没变"）。

### 4.3 提示词分块：给每段打"出处"

在 `app/api/chat/_pipeline/prompt/index.ts` 内新增（**同一文件**，不另立模块）：

```ts
export type PromptOrigin = "static" | "injected" | "generated";

export type PromptBlock = {
  id: string;          // 稳定标识（"skills" / "mcp" …），前端拿来折叠
  title: string;       // 中文标题（给人看）
  origin: PromptOrigin; // 默认 / 注入 / 动态
  source: string;      // 出处：文件路径 / 配置项 / "运行时事实"
  text: string;        // 原样进入提示词的文本（可能以空行开头 —— 拼接需要）
};

export function buildSystemPromptBlocks(input?: BuildSystemPromptInput): PromptBlock[];
export function buildSystemPrompt(input?: BuildSystemPromptInput): string; // = blocks.map(b => b.text).join("\n")
```

分块清单（顺序 = 提示词顺序）：

| id | 标题 | 出处 | 来源 |
|---|---|---|---|
| `identity` | 身份 | 默认 | 写死在 `prompt/index.ts` |
| `workspace` | 工作空间 | 动态 | 会话头的 `cwd`（`:147-149`） |
| `date` | 当前日期 | 动态 | 运行时时钟 + 时区（`formatCurrentDate`） |
| `tool-principles` | 工具使用原则（通用） | 默认 | 写死（`:166-169`） |
| `tool-guidelines` | 各工具自己的规矩 | 动态 | 各工具文件自己声明（`ToolRegistry` 收集） |
| `skills` | 技能清单 | 注入 | 技能根扫描（`loadSkills`） |
| `web` | 什么时候必须联网 | 默认 | 写死（`:179-193`） |
| `citation` | 引用来源 | 默认 | 写死（`:195-199`） |
| `output` | 输出要求 | 默认 | 写死（`:201-206`） |
| `workspace-memory` | 工作区说明 | 注入 | `<工作空间>/AGENTS.md`（`readWorkspaceMemory`） |
| `mcp` | 可用的 MCP server | 注入 | `mcp.json` 里启用的 server（`renderMcpServersSection`） |

**硬约束（写成单测）**：`buildSystemPromptBlocks(input).map(b => b.text).join("\n") === buildSystemPrompt(input)`；且**每个 `id` 唯一、每个块 `text !== ""`**（空块会多插一个换行，拼接就不等了）。

**边界情况**：`mcp` 块与 `workspace-memory` 块以 `""` 开头（它们是前一节之后空一行再接上去的）。`text` 必须保留这个前导空行；**界面渲染时原样输出，不 `trim`** —— 一旦在展示层修掉它，"看到的"就不再是"发出去的"（§4.12 第 3 条）。

**为什么值得改**：不改这里，"默认 / 注入 / 动态"就只能靠读代码人工分类；而这正是用户说"信息越多我越能锁定问题"要解决的事。

### 4.4 视图数据形状（`GET /api/request` 的响应）

```ts
export type RequestView = {
  sessionId: string;
  fetchedAt: number;              // 抓取时刻（毫秒），界面必须显示
  workspaceRoot: string;
  model:
    | { label: string; model: string; contextWindow: number }
    | { error: string };          // 缺 key 时仍返回其余部分
  approval: { mode: ApprovalMode };
  prompt: {
    text: string;                 // 全文（= blocks 拼回去）
    chars: number;
    hash: string;                 // sha256 前 12 位
    blocks: PromptBlock[];
  };
  tools: {
    count: number;
    items: Array<{
      name: string;
      description: string;
      parameters: unknown;        // JSON Schema 原样
      origin: "builtin" | "mcp";
      server?: string;            // mcp__<别名>__<名> 里的别名
      guidelines: string[];       // 这把工具自己声明的规矩
    }>;
  };
  context: {
    count: number;
    chars: number;                // 引擎输入的总字符数（notice 记 0）
    pressure: { pressureTokens: number; contextWindow: number };
    /** stats()：会话文件里的累计量（≠ 本次发出去的量） */
    history: { turns: number; tools: number; tokens: number };
    compacted: boolean;
    items: Array<{
      index: number;
      role: "user" | "assistant" | "toolResult" | "compactionSummary" | "notice";
      source?: string;            // 如 "skill-invocation"
      chars: number;
      preview: string;            // 前 80 字 + 省略号（截断，见 §4.13）
      /** false = 适配器会跳过它，模型看不到（notice 就是这种） */
      sentToModel: boolean;
      /** 仅 compactionSummary：模型看到的完整摘要（bounded，不必预览） */
      summary?: string;
      tokensBefore?: number;
    }>;
  };
  skills: {
    count: number;
    items: Array<{ name: string; description: string; root: string; modelInvocable: boolean }>;
    diagnostics: Array<{ name: string; dir: string; reason: string }>;
  };
  memory: { path: string; present: boolean; bytes: number; truncated: boolean; injectedChars: number };
  mcp: {
    servers: McpServerReadout[];
    problems: Array<{ scope: "file" | "server"; server?: string; message: string }>;
    stale: boolean;
  };
};
```

**为什么这些都在**（逐项对应用户的"锁定问题"）：

- `prompt.hash` + `chars`：判断"我改了文件，提示词有没有真的变"（也顺带解释前缀缓存为什么没命中）；
- `fetchedAt`：判断"我看到的是不是旧读数"；
- `tools[].guidelines`：规矩住在工具文件里，"为什么提示词里没有这条"要能一眼查到；
- `skills.diagnostics`：坏技能不阻塞，但必须看得见（与 pipeline 的 `console.warn` 同源）；
- `context.items[].source`：`/技能名` 注入的正文是**一条 user 消息**，不标出来会以为"用户自己打的"；
- `mcp.stale`：宿主被重建时 `servers: []` 是"读不到"而不是"没配"（C94 的 P0-2）。

**不返回**：`messages` 的全文（上下文全文在「对话」tab；这里只给摘要，避免响应随会话无限变大）、工具的执行函数、任何配置里的敏感字段。唯一例外是 `compactionSummary` 的 `summary` —— 它是"模型看到的旧内容替代品"，给预览等于没给（§4.13）。

### 4.5 "每次现取"（这条是池子行自带的硬验收）

三层都要做，少一层就复发：

1. **路由**：`app/api/request/route.ts` 里 `export const dynamic = "force-dynamic"`，响应头 `Cache-Control: no-store, no-cache, must-revalidate`。
2. **客户端**：`fetch(url, { cache: "no-store" })`；**不许**进 zustand / localStorage / 模块级常量；tab 每次打开都重新请求，切会话（`sessionId` 变）也重新请求。
3. **给人看的证据**：界面显示 `fetchedAt`（本地时间）与「重新抓取」按钮。没有这个，用户无法判断"这屏是不是旧的"。

**验收场景**（§五 第 6 条）：改 `AGENTS.md` → 点重新抓取 → 内容变（不刷新页面）；重启 dev server → 旧页面不强刷 → 点重新抓取 → `fetchedAt` 更新、内容来自新进程。

### 4.6 UI（形态以静态 demo 为准，见 §4.11 第 ① 步）

- **tab**：`StageTab` 从 `"chat" | "trace"` 扩成 `"chat" | "trace" | "request"`，顺序 = 对话 / 轨迹 / 请求（`app/components/stage-tabs/index.tsx:21-27`）。新会话仍不显示 tab（沿用现有 `hidden` 判据）。
- **页面行数**：`app/page.tsx` 现在**正好 500 行**（`max-lines` 上限），加一个分支必超。⇒ 把 `tab === ...` 那个二选一（`app/page.tsx:382-400`）提成 `app/components/stage-body/index.tsx`：收 `{ tab, chat, trace, request }` 四个 ReactNode，按 `tab` 选一个渲染。`page.tsx` 只组装、不判断。
- **`RequestPane`**（`app/components/request-pane/index.tsx` + `index.module.css`）：自己 `useEffect` 拉数据（只在挂载时发，因为 tab 没选中时组件不挂载）+ 自己的错误/加载态。结构（自上而下）：
  1. **头行**：标题「请求」+ 一句说明「这一屏是**下一次请求**会发出去的东西；每次打开 / 重新抓取都重新装配」+ 右侧「重新抓取」+ `fetchedAt`。
  2. **概览条**：模型 / 审批模式 / 工作空间 / 上下文条数 / 工具数 / 提示词字符数 + hash。
  3. **系统提示词**：默认按**出处分组**（每块头：标题 + `默认 / 注入 / 动态` 徽章 + 字符数 + 出处），块可折叠；**长块（技能 / 工作区说明）默认折叠**并显示字符数，展开才挂正文。顶部两个动作：「复制全文」「按原文看」（切到无标注的纯文本）。
  4. **工具清单**：每行 `name` + 来源（内置 / `MCP · <server>`）+ description；`parameters`（JSON）**只在展开时挂 DOM**（`<details>` 的惰性渲染），不展开就不建节点。
  5. **上下文**：条数 / 字符 / 占用 + `history`（会话累计轮次，让人知道"400 轮里真正发出去多少条"）；列表每行 role + `source`（有则标）+ 80 字预览；默认只显示**首 2 条 + 尾 3 条**，「展开中间」每次只渲染 **100 条**；`compactionSummary` 默认展开全文；`notice` 标「不发给模型」。
  6. **MCP**：每台 state / 工具数 / 是否启用 / 最后错误；`problems` 与 `stale` 各一条提示。
  7. **技能与工作区记忆**：技能数 / 名字（带 root）/ 诊断；`AGENTS.md` 路径 / 字节 / 是否截断 / 注入字符数。
- **视觉约束**：只用 `app/globals.css` 已有令牌（`:23` 起）；**出处徽章不用五支笔色**（那五色在轨迹里各代表一类事件，借来标"默认/注入"会串语义），用墨色文字 + `--line` 细框。具体形态先出 `workspace/prototype-c87-request-inspector.html` 给用户看。
- **保真**：提示词 / 工具 schema 一律用 `<pre>` + HTML 转义**原样输出**（等宽、`pre-wrap`）；**不经过 markdown 渲染、不做语法高亮、不 trim、不截断**。唯一允许截断的是"上下文摘要的 preview"（80 字，末尾 `…`，同时给真实 `chars`），且界面上必须标出来（§4.12 第 3 条、§4.13）。
- **复用**：审批模式的三个中文标签目前写死在 `app/components/approval-mode-menu/index.tsx:26-46`。抽到 `app/lib/approval-modes.ts`，菜单与观察页共用一份（不复制标签，避免"两处文案漂"）。

### 4.7 错误 / 空态

| 情况 | 显示 |
|---|---|
| 会话不存在（`locate` 返回 null） | 404 + 「会话不存在：<id>」；界面不白屏 |
| 缺 API key（`selectModelSafe` 失败） | 顶部一条提示「模型不可用：<原因>」；**提示词 / 工具照常显示**（它们不依赖模型） |
| MCP 配置坏了 | `mcp.problems` 逐条显示；其余照常 |
| 宿主已重建（`stale`） | 「这份是旧快照：宿主已重建，读数可能读不到 —— 再抓一次」 |
| 正在连（`connecting`） | 如实显示状态；旁边一句「打开本页会踢一脚懒连接，看到 connecting 属正常」 |
| 请求失败 / 网络断 | 错误文案 + 「重试」按钮（保留上一次成功数据？**不保留** —— 避免旧数据被误读成当前，宁可空着） |

### 4.8 隐私：不展示什么

- 不返回 MCP 配置里的 `headers` / `env` / `command` / `args`（`McpServerReadout` 本来就不含，`/api/request` 也不新增）。
- 不返回 `DeepSeekModel` 的 apiKey / baseUrl。
- `lastError` 原样沿用 `/mcp` 面板已有字段（风险与现状一致，不在本项扩大）。
- 提示词里可能含 `AGENTS.md` 的内容（本地文件、本就发给模型）—— 这是功能本身，不是泄露。

### 4.9 与 C71 的边界

- **C87（本项）**：请求**时刻**现取 —— 回答"如果我现在发消息，模型会看到什么"。
- **C71**：run **之后**可重放 —— 回答"那一次 run 到底看到了什么"。需要落盘（或从日志重建），可能碰 `lib/agent/index.ts`（红线），必须单独走"精读 pi → 对比 → 展示 → 用户确认"的流程。
- 两者共用同一份**装配**（§4.2 的 `prepareModelRequest`）和同一套**分块**（§4.3）。C71 将来落盘时，存的应该是"blocks + 装配输入"，而不是再发明一份格式。
- ⚠️ **修正（2026-12-09）**："落盘"**不一定碰红线** —— `_pipeline/index.ts:187` 手里就有那段字符串，在那里写一份（例如 `prompt.<runId>.txt`）不经过 `lib/agent`。会碰红线的只是 pi 那种"提示词成为转录节点"的形态；C71 设计时先评估前一条。

### 4.10 文件清单（施工落点）

**新增**

- `app/api/chat/_pipeline/request-view/index.ts` + `index.test.ts`
- `app/api/request/route.ts`
- `app/components/request-pane/index.tsx` + `index.module.css`
- `app/components/stage-body/index.tsx`
- `app/lib/approval-modes.ts`
- `workspace/prototype-c87-request-inspector.html`（demo，`workspace/` 不进 git）

**修改**

- `app/api/chat/_pipeline/prompt/index.ts`（+ `index.test.ts`）：分块
- `app/api/chat/_pipeline/index.ts`：改调 `prepareModelRequest`（**非红线文件**）
- `app/api/tools/route.ts`：改调 `prepareModelRequest`，响应不变
- `app/components/stage-tabs/index.tsx`：加第三个 tab
- `app/components/approval-mode-menu/index.tsx`：改用 `app/lib/approval-modes.ts`
- `app/page.tsx`：三选一交给 `StageBody`，保持 ≤ 500 行
- `PLAN.md` · `doc/iteration-archive/i6.md` · `doc/weekly-review/2026-W50/00-过程日志.md`

### 4.11 施工切片（每步 `tsc --noEmit` 通过）

| 刀 | 做什么 | 完成判据 |
|---|---|---|
| ① | **静态 demo**（先 `frontend-design` skill，再读 `globals.css` 令牌 / 轨迹视图同族组件）| 用户看完说「可以」 |
| ② | 提示词分块（§4.3） | 固定输入下新旧输出**逐字节相等**（临时脚本比对，证据进过程日志）；单测绿 |
| ③ | `prepareModelRequest` + pipeline / `/api/tools` 改调 | 既有 1270 条测试全绿；`/api/tools` 响应不变 |
| ④ | `describeRequest` + `GET /api/request` + 单测（假 host） | 200；`no-store`；字段完整 |
| ⑤ | UI（tab / StageBody / RequestPane / 审批标签抽取） | 三 tab 可切；page ≤ 500 行 |
| ⑥ | 验收（§五） | 全过；真机证据贴 i6 |

**夹具纪律**：`describeRequest` 的单测注入假 `McpHost`（`tools: []`、`servers: []`）与假 `model` / `approval`，**不读用户真配置、不连真 server**；会话用临时目录里的 `JsonlSessionStore`（一条 user 消息 + 一条 assistant 消息即够）。

### 4.12 三个必答问题（2026-12-09 用户问，定案依据）

**① 切换技能 / MCP 开关后，系统提示词会变吗？一个会话会有多个版本吗？**

会变，而且**不需要重启**：

- 技能开关写的是 `SKILL.md` 的 `disable-model-invocation`；`loadSkills` **每请求重扫、没有缓存**（`lib/skill/index.ts:18-21`）⇒ 下一条消息的清单就变。
- MCP 的 `enabled` 写在 `mcp.json`；`getMcpHost()` **每次调用都算文件内容指纹**（`lib/mcp/runtime/index.ts:520-570`），指纹变了就重建宿主 ⇒ MCP 那一节与工具清单同时换。
- 其余会变的输入：`AGENTS.md`（每请求现读）、日期（跨天）、代码里的 `guidelines`（只有开发时）。

⇒ **同一个会话跨请求出现多个提示词版本是正常的**；但**同一轮 run 内不变**（`runPipeline` 只在开头装一次，之后多轮工具循环都用它，`_pipeline/index.ts:187-199`）。
⇒ **今天没有任何地方记录"第 N 次请求用的是哪一版"** —— 会话日志和轨迹都不存提示词（C71 的缺口）。本页只回答"**现在**再发一条会用哪一版"，并给 `fetchedAt` + `hash` 让你判断它变没变。

**② MCP 是动态的：按会话数据展示，还是永远展示最新？**

拆成三块，各自有唯一真源（`toolsForRequest` 就是这么算的，`lib/mcp/runtime/index.ts:185-296`）：

| 展项 | 来源 | 什么时候变 |
|---|---|---|
| 提示词里的 `## MCP server` 一节 | `mcp.json` 里**启用**的 server；**不含状态 / 工具数**（2026-12-08 为前缀缓存定的） | 配置变了才变 |
| 连接状态 / 工具数 | `manager.snapshot()` **现读**（不是会话数据） | 随时在变 |
| 哪些 MCP 工具被注册 | `direct` 的常驻 + **从会话消息重放**的 `[activated: …]` 标记（`collectActivatedNames`）+ `tool_search` / `mcp_status` / `mcp_connect` | 随会话激活历史 |

⇒ 既不是"固定最新"，也不是"只按会话"：**配置和状态取最新，激活取会话**；拼起来等于下一次真实请求会拿到的那一份。

⚠️ **已知差异（界面必须显示，不许假装一致）**：本页**不等 MCP 连接**，而真实请求会等最多 20s（`_pipeline/index.ts:157-163`）。所以一台 server 在 `connecting` 时，本页的工具清单可能比"真发出去时"少；提示词那一节不受影响（它本来就不写状态）。按 §4.7 显示状态 + 一句说明。

**③ 展示的是"发给 AI 的最终版本"吗？会不会被美化？比如技能不是有标签包裹吗？**

- **系统提示词就是 `buildSystemPrompt` 的返回值**，`runPipeline` 原样交给 `runAgentLoop` 的 `systemPrompt`（`_pipeline/index.ts:187-199`），中间没有加工层。本页用 `<pre>` 原样输出，只做 HTML 转义（`<` / `&` 不被浏览器当标签），**不做 markdown 渲染、不做高亮、不 trim、不截断**；分块只是同一根字符串上的**标注**，拼回去逐字节相等（§4.3 的硬约束）。
- **技能标签在消息里，不在系统提示词里**（这是关键区别）：`<skill_content>` / `<skill_resources>` / `<skill_instructions>` 是 `renderSkillContent` 产出的**信封**（`lib/skill/index.ts:520-549`），它出现在两条路径的**消息**里 —— 模型调 `skill` 工具的 toolResult，或 `/名字` 时宿主注入的那条 user 消息（`_pipeline/index.ts:270-289`）。系统提示词里只有清单行 `- \`名字\`: 描述`（`buildSkillCatalog`）。
  ⇒ 想看标签包裹的那段：去**对话 tab** 看那条用户消息，或看本页「上下文」里 `source: skill-invocation` 的那一条。本页的系统提示词里**搜不到** `<skill_content>` —— 这不是漏了。
- **再诚实的第三层：provider 载荷 ≠ 引擎输入** —— 适配器还会改三处（`lib/deepseekModel/index.ts:510-537`）：`notice` 丢弃、`compactionSummary` 改写成 `user` + 一句前缀、`reasoning` 只在同产地时回传。所以本页的定位是「**引擎输入 + 逐处标注**」，不是 provider 的原始 JSON；三处标注与量级见 §4.13。
- **诚实边界（两个时间差）**：本页在 T1 现取、真实请求在 T2 现装；T1→T2 之间若改了 `AGENTS.md` / 开关 / 跨了天，两者就不同 —— 所以必须显示 `fetchedAt` 与 `hash`，验收里也有"改完文件再抓"这条。MCP 的 20s 等待差异见 ②。

### 4.13 长会话（300~400 轮）与大数据的处理（2026-12-09 用户问）

**先分清三层，别混着说"模型看到了什么"**：

| 层 | 是什么 | 量级 / 会不会很长 |
|---|---|---|
| **历史** | 会话文件里的全部条目 | 400 轮 ≈ 800–1600 条消息，可以一直长 |
| **引擎输入** | `buildContext()` + `registry.definitions()` + `systemPrompt` | 默认窗口 **1,000,000** token（`CONTEXT_WINDOW` 可覆盖）、压缩阈值 = 窗口 − 16,384（`lib/config/index.ts:100-104`）⇒ **400 轮也不一定会触发压缩**（取决于内容长度）——"上下文就是长"必须正面处理，不能靠压缩兜底 |
| **provider 最终载荷** | 适配器改写后的 JSON | 比引擎输入**少**几样：`notice` 丢弃、`compactionSummary` 改写成 user、`reasoning` 只在同产地回传（`lib/deepseekModel/index.ts:510-537`） |

**策略（按"先保真、再控量"排）**：

1. **列表只回元数据 + 80 字预览**：`index / role / source / chars / preview / sentToModel`。**绝不回消息全文** —— 400 轮 × 平均 2–3KB 就是几 MB，一次请求把浏览器和服务端一起拖慢。
2. **截断只发生在预览，而且必须标出来**：`preview` 末尾带 `…`、`chars` 给真实长度；提示词与工具 schema **任何情况下都不截断**（它们才是"发出去的原文"）。
3. **UI 分页渲染，不是分页取数**：默认首 2 条 + 尾 3 条；「展开中间」每次只渲染 **100 条**。真正的瓶颈是 DOM 节点数（1500 个 `li` ≈ 上万节点），不是 JSON 解析。
4. **压缩摘要给全文**：`role: compactionSummary` 的那条带 `summary` 全文 + `tokensBefore`。摘要本身有界（被它替代的是旧对话），而**预览 80 字对它是无意义的**——模型看到的就是这段摘要。
5. **`notice` 必须标 `sentToModel: false`**：它进历史、进界面，但适配器**跳过**（`lib/deepseekModel/index.ts:534-536`）。不标出来，这一屏就会把"没发出去的东西"算进"发给了模型"。
6. **摘要改写也要标**：`compactionSummary` 到 provider 会变成一条 `user` 消息 + 一句前缀（`:526-531`）。前缀文案由**导出的同一个函数**生成（C87 施工时把 `:529` 那个模板串抽成 `renderCompactionForModel(summary)`，适配器与本页共用），**不许在两处各写一份**。
7. **数据量目标（本地接口）**：
   - 1500 条消息 ≈ **0.6–1MB**（`preview` 80 字；中文 UTF-8 占比 3 字节/字，别按"每条 120B"做乐观估计）；
   - prompt ≤ `AGENTS.md` 安全阀 256KB + 技能 / 规矩 / 静态 ≈ **300KB**；
   - tools ≈ 20–100KB（C69 的 tool overload 是另一条防线，不靠这个页面）；
   - 合计目标 **< 1.5MB**、打开 tab **< 2s**。超了先**把 preview 降到 40 字**（只改一个常量），**不砍字段、不截断正文**。
8. **不自动轮询**：长会话每次抓取都要读全量会话文件 + 扫技能 + 读 `AGENTS.md`；只在"打开 tab / 点重新抓取 / 切会话"时抓，**不做定时刷新**（和"现取一次"的语义一致）。
9. **并发防抖**：连点「重新抓取」时用 `AbortController` 取消上一个请求，避免同时读几份大文件。

⚠️ **一句话回答"展示的到底是不是最终版"**：系统提示词是**逐字节最终版**；上下文是「**引擎输入 + 适配器改写标注**」，不是 provider 的原始 JSON。要把 provider JSON 也摊开，是另一个更大的口子（要导出适配器的转换），本项不做 —— 但三处改写必须在界面上写清楚，见 §4.12 ③。

### 4.14 存储位置：今天**哪里都不存**（2026-12-09 用户问）

系统提示词不是"存起来再展示"的，它是**每次请求现拼的字符串**。三层各有各的位置：

| 层 | 位置 | 存了什么 |
|---|---|---|
| **文本（代码）** | `app/api/chat/_pipeline/prompt/index.ts` 的 `buildSystemPrompt` | 静态段落是字符串字面量；注入段落由调用方传入（技能清单 / `AGENTS.md` / MCP 一节 / 各工具 `guidelines`）。**没有**任何"整份提示词"的配置文件或数据库 |
| **运行时（内存）** | `runPipeline` 的局部变量 → `runAgentLoop` → 适配器 → 网络请求体 | 拼一次、发出去，函数返回后字符串就没引用了 |
| **落盘** | `<数据根>/sessions/<工作空间键>/<会话目录>/` | `session.jsonl`（会话头 + 消息）与 `trace.<runId>.jsonl`（事件流）——**两者都没有 `systemPrompt` 字段** |

```
~/.statve/sessions/<工作空间键>/<会话目录>/
  session.jsonl          ← 头（id / timestamp / cwd / title）+ 消息
  trace.<runId>.jsonl    ← 事件（message / tool / permission / error …）
  prompt.<runId>.txt     ← 今天不存在；只有做 C71 才会出现
```

**C87 的"存法"就是：不存。** `GET /api/request` 每次调用重新装配、返回 JSON；浏览器只把它放进 `RequestPane` 的组件 state，切 tab / 刷新即丢。没有 zustand、没有 localStorage、没有服务端缓存（`no-store`），`fetchedAt` 就是这份读数的时刻。
⇒ 它回答"**现在**再发一条会用哪一版"，**不回答**"上一条用的哪一版"；所以开关一切、重新抓取就变 —— 因为没有旧副本可以显示。

**多版本 / 回放不在本项**（2026-12-09 用户拍板：**第一版先不存多版本，只显示最新版本**，也不加"导出快照"按钮）。
三个候选方案（a 全文 / b 指纹 / c pi 式）与推荐顺序已搬到 **`doc/plan/prompt-replay.md`（C71）**；本项只负责"现在这一版"，不负责"那次是哪版"。

---

## 五、验收

1. **单测**：`prompt` 与 `request-view` 两处新增用例全绿；全量不低于现有 1270 条（新增只加不减）。
2. **提示词逐字节不变**：固定 `now` + 固定五路输入，用旧实现生成全文 → 新实现生成全文 → `diff` 为空（证据贴 `doc/iteration-archive/i6.md`）。
3. `tsc --noEmit --incremental false` 0；`pnpm lint` 0；`node scripts/check-plan.mjs` 一致。
4. **`GET /api/tools` 回归**：响应字段名与形状与改动前一致（`tools` / `mcpServers` / `mcpProblems` / `workspaceRoot`），打开仍能列工具。
5. **`GET /api/request` 基本**：200；响应头含 `no-store`；`prompt.text === blocks 拼接`；`tools.count === items.length`；`context.count === buildContext().length`。
6. **现取（池子那条）**：
   - ① 打开「请求」tab，看到当前提示词与 `fetchedAt`；
   - ② 在会话工作区给 `AGENTS.md` 加一行 → 点「重新抓取」→「工作区说明」块出现新行（**不刷新页面**）；
   - ③ 重启 `pnpm dev` → 旧页面**不强刷** → 点「重新抓取」→ `fetchedAt` 变新、内容来自新进程。
7. **出处标注**：技能清单 = 注入；工作区说明 = 注入；工具专属规矩 = 动态（含 `- <工具名>：…` 行）；日期 = 动态；其余静态块 = 默认。
8. **工具清单**：`tool_search` / `mcp_status` / `mcp_connect` 都在；连着的一台 MCP 的工具带 `mcp__` 前缀与 server 名；`parameters` 可展开。
9. **MCP 读数**：一台连着 + 一台 `enabled: false` → 分别显示 ready 与"关着"；打开 tab 瞬间的 `connecting` 按 §4.7 解释。
10. **上下文**：发一条 `/技能名` 后，注入的那条 user 消息带 `source: skill-invocation`；条数与会话历史一致。
11. **模型 / 审批**：模型名与会话栏一致；切换审批模式（建议 → YOLO）后重新抓取，`approval.mode` 跟着变。
12. **窄窗**：900px 宽下三 tab 不换行、长提示词与工具 schema 在容器内滚动，不撑破布局。
13. **红线**：`git diff --name-only main -- lib/agent lib/agent/index.ts` 为空；本项**没有**任何引擎文件改动。
14. **不落盘（C71 边界）**：会话目录里没有新增"提示词"文件；`grep` 会话模块无 `systemPrompt` 落盘字段。
15. **开关敏感性（技能）**：关掉一个技能 → 重新抓取：技能清单块少一行、`hash` 变，**不重启服务**；再打开 → 复原。
16. **开关敏感性（MCP）**：把 `mcp.json` 里一台改 `enabled: false` → 重新抓取：MCP 块少一行、该 server 的工具从清单消失；改回 → 复原。整个过程**不重启、会话不变**。
17. **保真**：接口返回的 `prompt.text` 与「按原文看」复制出来的文本**逐字符相等**；提示词里**搜不到** `<skill_content>`，而「上下文」里 `source: skill-invocation` 那一条能看到它（发一条 `/code-review` 之后）。
18. **时间差要诚实**：抓取后改 `AGENTS.md`、但**不**点重新抓取 → 页面仍显示旧内容、`fetchedAt` 不变（没有偷偷自动刷新）；点了才变。
19. **长会话实测（300~400 轮）**：造一个 400 轮（≥800 条消息、含 toolResult）的会话 → 接口响应 **< 1.5MB**、打开 tab **< 2s**；列表默认只渲染首 2 + 尾 3，每点一次「展开」只挂 100 条。
20. **压缩场景**：调小 `CONTEXT_WINDOW` 触发压缩 → 上下文第一条是「压缩摘要」、`compacted: true`、显示 `tokensBefore` 与 `summary` 全文；`history.turns` 仍报全量（它统计的是会话文件）。
21. **notice 场景**：执行 `/mcp` 产生 notice → 上下文出现 `role: notice` 且标「不发给模型」（`sentToModel: false`）；模型侧行为由 `lib/deepseekModel/index.test.ts:174` 的既有断言兜底。
22. **超大 `AGENTS.md`**：写到 > 256KB（`SAFETY_MAX_BYTES`）→「工作区说明」块显示截断标记 + 原始字节数 + 续读路径（`WorkspaceMemory.truncated` / `nextLine`），**不假装完整**。

---

## 六、开工前缺口（2026-12-09 已全部处置）

1. ✅ **静态 demo**：已出并确认 —— `workspace/prototype-c87-request-inspector.html`；用户 2026-12-09 回「开工」。
2. ✅ **§4.2 的结构改动**：已确认并落地 —— pipeline / `/api/tools` / `/api/request` 三处同源，靠 §五 第 2 条（逐字节相等）证明行为未变。
3. **C71 仍待定**（不影响本项）：本项只解决"请求时刻"；多版本/回放的材料在 `doc/plan/prompt-replay.md`。

---

## 七、实施补记（2026-12-09）

### 7.1 落地点（与 §4.10 的差异）

- 提示词分块在 `app/api/chat/_pipeline/prompt/index.ts`：`buildSystemPromptBlocks` + `buildSystemPrompt`（后者 = 前者拼回去）。
- 唯一装配点在 `app/api/chat/_pipeline/request-view/index.ts`：`prepareModelRequest` / `describeRequest`；wire 类型在 `app/lib/request-view.ts`（type-only）。
- pipeline 删掉 1c–1f 的 40 行，改调 `prepareModelRequest`；`/api/tools` 改调同一函数，响应键不变。
- UI：`stage-tabs` 第三个 tab + `stage-body`（三选一）+ `request-pane/`（壳 + 5 个 section）+ `page.tsx` 保持 500 行（ESLint 实测 499）。
- 审批标签抽到 `app/lib/approval-modes.ts`（菜单与观察页共用）。
- **与 §4.4 的一处差异**：`model` 用 `{ label, model, contextWindow }`，没有 `provider`（`label` 就是 provider 显示名；`model` 是模型 id）。文档已同步。
- **与 §4.6 的一处差异**：上下文"回到首 2 + 尾 3"用 `<ContextSection key={fetchedAt}>` 重挂载实现，而不是 effect 里 `setExtra(0)` —— 后者触发 `react-hooks/set-state-in-effect`（cascading render）。

### 7.2 证据

- **逐字节**：固定输入下重构前后 `buildSystemPrompt` 输出相等 —— full 1454 字符 `19131e546deea781`、minimal 1186 字符 `ef5948889303c918`；`blocks.map(text).join("\n")` 也等于全文（单测 + 临时脚本比对，脚本已删）。
- **单测**：`prompt` +5、`request-view` +5（含"每次调用重读 AGENTS.md"）；全量 **1280 通过 / 2 跳过**。
- **真机**（`localhost:3000`，会话 `s_2026-12-09T06-37-07-652Z_8tbrk1`）：
  - `GET /api/request` 200 / 58,344 B / 257ms（首编译）；
  - `cache-control: no-store, no-cache, must-revalidate`；
  - prompt 10,367 字符 / 10 块 / `#c4cbe455ffd3`；工具 17；上下文 1 条（notice）；MCP 4 台；
  - 三 tab、schema 展开、按原文看、重新抓取（`抓取于 19:19:07 → 19:20:10`）均通；
  - `/api/tools` 响应键与工具名、数量（17）与改前一致。
- **commit**：`5a3befb` 分块 / `6953c3f` 装配点 / `118412b` 接口 / `cb4ecf3` UI。
- **没跑**（见 `doc/iteration-archive/i6.md` 终态表）：6②③（改 `AGENTS.md` 后不刷新 / 重启后现取；本机该会话工作区没有 `AGENTS.md`，需要用户挑一个带记忆的空间）、15/16（技能与 MCP 开关）、19（400 轮实测）、20（压缩摘要真机）。这五条当晚按「快速路线」补跑，结果见 7.5。

### 7.3 一个环境坑（会伪装成"代码没生效"）

**用 `127.0.0.1` 打开页面时，Next 16 dev 会把 `/_next/hmr` 与 `__nextjs_font` 当跨源请求挡住（403）**，页面看起来"没水化"：按钮点了没反应、snapshot 里没有 React 键、也没有 API 请求。服务端日志原文写着要配 `allowedDevOrigins`。
⇒ **浏览器验收一律用 `http://localhost:3000`**（不是 `127.0.0.1`）。同一天先在 127.0.0.1 上排查了很久，最后是这行日志破的案 —— 记在这里，免得下次再把它当成"新代码坏了"。

### 7.4 其他记一笔

- 旧 dev server（12-08 起）已停，重启后 HMR 恢复；重启前它的客户端产物是旧的，这解释了"C94 之后一直没水化"的旧现象。
- Playwright 的剪贴板权限被拒，`复制全文` 的真机效果没验成（代码走 `navigator.clipboard`，本地 `localhost` 是安全上下文）；需要人点一次确认。
- `GET /api/tools` 现在也会读 `AGENTS.md`（因为它走同一装配）—— 多一次小文件读，换来"三处不会漂"。

### 7.5 五条遗留验收的补跑（2026-12-09 晚，用户选「快速路线」）

**判据先说清**：能自动化的一律补成**单测/合成数据**（可重复、不进用户真实配置），只有"页面里点一下才知道"的那部分才真机。下表如实标每条是**哪种证据**。

| # | 结论 | 证据 |
|---|---|---|
| 6② 改 `AGENTS.md` 后现取 | ✅ 真机（HTTP + 页面） | 临时工作空间 `%TEMP%\c87-accept` 写 `AGENTS.md`；改文件后**同一进程**再抓：hash `ff90dc4e062b` → `ec32758712de`，`memory.bytes` 114 → 134，提示词里旧句消失、新句出现。页面侧：打开后写 `UI-REFRESH-1909`，点「重新抓取」（`抓取于 19:55:35 → 19:55:50`）新句出现、旧句消失，**没有强刷** |
| 6③ 重启服务后现取 | ✅ 真机 | 先写 `重启之后写的新规矩`，再 `taskkill` 掉旧 dev server（PID 17676）→ 起新进程 → `GET /api/request`：hash `add8afe228f4`、含那句话；响应头 `cache-control: no-store, no-cache, must-revalidate` |
| 15 技能开关敏感性 | ⚠️ 单测（不是真拨用户配置） | 临时技能根 + 真 `loadSkills`；用配置弹框同一条写手 `setDisableModelInvocation` 拨到关 → 清单行 `- \`demo-skill\`: 演示用技能` 消失、`modelInvocable` true → false、`skills.count` 仍 1、hash 变 |
| 16 MCP 开关敏感性 | ⚠️ 单测（假 host 换 server 列表） | servers `[]` → `[weather]`：出现 `## MCP server` 与 `- weather`、hash 变；再 `enabled: false`：整段消失且 hash **回到**空列表那个值（停用 = 与没配逐字节相同） |
| 19 长会话 | ✅ 合成 1000 条消息（真 HTTP + 真 UI） | 会话文件 500 轮 / 1000 条：`GET /api/request` **366,913 B / 64ms**，`context.count=1000`、`chars=161,780`、`pressure=81,300`；UI 首屏 5 行（上读 "1000 条 · 161,780 字符 · 预估 81,300 / 1,000,000 tokens"）、按钮「还剩 995 条，每次 100 条」→ 点一次 105 行 / 剩 895。单测里同样 1000 条：**330,440 B / 装配 3ms**，断言 `< 1.5MB` |
| 20 压缩摘要 | ✅ 已有单测，**没有**真跑压缩 | `request-view` 用真工厂 `createCompactionSummaryMessage` 造夹具：首条 `role=compactionSummary`、`summary` 全文、`tokensBefore=12000`、`compacted=true`。真跑一次压缩要调模型、花钱，且压缩**生产者**（会话存储侧）另有测试 —— 这里不重复付那份成本 |

**今晚新发现的一个坑（值得记）**：合成会话的第一版助手消息**没带 `usage`**，`describeRequest` 直接 500 —— `Cannot read properties of undefined (reading 'totalTokens')`。原因：`computeContextPressure` 从最后一条助手消息的 `usage` 取读数。⇒ **这正是 AGENTS 11.5 ② 那条纪律的反面教材**：夹具得由真实生产者产出的形状来（真模型的助手消息一定带 usage）。补上 `usage` 后一次通过。

**顺手做的一处收编**：上下文的"首 2 + 尾 3 + 每次一页"从 `context-section.tsx` 里抽成纯函数 `app/lib/request-view-window`（+5 条单测：`<=5`、6 条起折叠、1000 条默认 5/点一次 105、`extra` 超量不重复、负数当 0）。它不是 hook（不含 React 状态），按 AGENTS 11.9 该住 `app/lib`，也就能在 node 里测。

**仍未跑**：`复制全文` 的剪贴板真机效果（Playwright 不给权限；留给用户点一次）。全量测试这一轮 **1288 通过 / 2 跳过**（90 个文件 + 1 个 integration 跳过）。
