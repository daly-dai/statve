# C69 · MCP 工具过载治理

> **状态在 `PLAN.md` 需求池那一格 —— 本文件不写状态。**
> **素材来源**：① 用户 2026-11-30「pi 更新到 1.0.0 之后新增了 MCP 支持，其次新增了 comode 模式」② 同日读一手源码。
>
> **锚点（写死，别漂）**：本地检出 `E:\agents-read\pi`，**HEAD `7614cdf46`（2026-11-30，`git describe` = `v1.7.0-205-g7614cdf46b`）**。**本文所有路径 / 行号绑定 HEAD 这一版。**
>
> ⚠️ **别把 1.0.0 当基准**（用户 2026-11-30 提醒：「最新的都已经 1.7.0 了，没必要死盯着 1.0.0」）。1.0.0（2026-10-01）只是**引入点** —— codemode / MCP / exposure / `tool_search` 都在 `8562bcf66a`（2026-09-29）那一个提交里进来；之后 1.1 → 1.7 又补了 `reachesTools`、`prepareLoadout`、项目级 MCP 覆盖，并**修了至少 5 个跟"暴露 / 召回 / resume"有关的 bug**（见 2.11）。**读 1.0.0 会读到一堆后来被推翻的形态。**

## 一、需求（池子行原文）

**MCP 工具过载治理**：接多台 MCP server 后，工具定义会**一次**进来 200 把 / 100+KB 并常驻每一次请求 —— 后果是模型**选不准工具**，以及任一台 server 的列表一变就**废掉整段前缀缓存**。要在「暴露哪些工具、什么时机暴露、怎么保证顺序稳定」上定方案。

## 二、依据

### 2.0 先确认量级（2026-11-27 我们自己的实测）

`createToolRegistry().definitions()` 序列化后 **8,594 字节 / 14 把工具** ⇒ **614 字节/把**。200 把按此外推 ≈ **120KB**。MCP 的 schema 通常更啰嗦，实际可能更高。

### 2.1 ⚠️ pi 干的是三件不同的事，别混成一件

| 件 | 干什么 | 打的是哪个膨胀 |
|---|---|---|
| **codemode**（代码模式） | 把工具放进 QuickJS（一个小型 JS 引擎，编译成 WebAssembly）沙箱，模型写 JS 调它们 | **结果侧**：嵌套调用的中间结果根本不进 LLM 上下文 |
| **exposure**（暴露等级）+ **tool_search** | 工具**默认不声明**给模型，需要时才激活 | **声明侧**：定义不占每一次请求 |
| **`mcp_servers` 系统提示词段** | 只列**服务器名 + 一句话描述**，4KB 封顶 | **系统提示词侧** |

我们 C69 里愁的是后两个；第一个是额外的收益。

### 2.2 五档 exposure（`core/extensions/types.ts:544`）

```ts
export type ToolExposure = "direct" | "model-only" | "codemode" | "deferred" | "hidden";
```

| 值 | 含义 |
|---|---|
| `direct` | 正常声明给模型（现有的行为） |
| `model-only` | 只给模型看，脚本里调不到（`tool_search` 自己就是这个） |
| `codemode` | **不声明给模型**，只能从 codemode 脚本里调；脚本里用 `searchTools()` 找 |
| `deferred` | **不声明给模型**，等 `tool_search` 把它加载进来，之后模型**直接调用**（不需要 codemode） |
| `hidden` | 注册了但谁都够不到 |

⭐ 关键句（同文件 `:542`）：**「激活的工具集合（`getActiveTools` / `setActiveTools`）就是声明给模型的那一批」** —— 所以"哪些工具在提示词里"是**可变的运行时状态**，不是一个静态列表。

**两个容易漏的字段**（`core/extensions/types.ts`）：

- `defaultActive?: boolean`（`:652-657`）：注册即激活吗？**`direct` / `model-only` 默认 true，其余 exposure 默认 false**。
- ⭐ **`hiddenDeclarations`（`:591-600`）—— 这是第三态，别把它和 `deferred` 混**：
  > 「Declared tools whose declarations requests leave out. They **stay active and callable**, and **the transcript still declares them**, so the active set survives `/tree` and resume.」
  > ⇒ **"活跃" ≠ "声明"**。一个工具可以：在活跃集合里（转录记录着）、可被调用、**但它的定义不发给 provider**。`deferred` 是"没活跃也没声明"；`hiddenDeclarations` 是"活跃但声明被藏起来"。

### 2.3 MCP 的 exposure 是**服务器级配置**，默认 `codemode`（`core/mcp-servers.ts:52-94`）

```ts
/** Default: `codemode`. */
exposure?: McpExposure;              // "codemode" | "deferred" | "direct" | "hidden"
toolExposure?: Record<string, McpExposure>;  // 单工具覆盖，支持 * 通配
```

四点值得抄：

1. **默认值是 `codemode`** —— 也就是说，pi 1.0.0 **默认状态下 MCP 工具一把都不在提示词里**。
2. 有**逐工具覆盖**，且 `"exposure": "hidden"` + 几条覆盖 = **只暴露你点名的几把**（黑名单反过来用成白名单）。
3. `codemode-deferred` 是旧名，**保留为别名**并在校验时归一化 —— 配置的向后兼容做法。
4. 服务器还有 `description`（一句话说明它提供什么），**这一个字段同时喂三处**：`mcp_servers` 段、`tool_search` 的排序、codemode 的 `describeNamespace()`。

### 2.4 `mcp_servers` 段：250 字符/服务器，整段 4096 字符（`extensions/mcp/index.ts:156-219`）

```ts
const MAX_SERVER_DESCRIPTION_CHARS = 250;   // 单台服务器的描述上限（"as Codex allows"）
export const MAX_SERVERS_SECTION_CHARS = 4096;  // 整段上限
```

降级是**两级**的（`renderServersSection`）：

1. 描述**按比例缩**（`Math.floor((4096 - size) / kept) - 2`），缩到 0 就不写描述；
2. 还是放不下 ⇒ **从后往前丢服务器**，末尾补一行「`- … N more servers; find their tools with searchTools()`」。

⭐ **这一段的语义**：模型知道"**有这些服务器**"，但**不知道它们有什么工具**。工具靠 `tool_search` 或脚本里的 `searchTools()` 现找。

### 2.5 `tool_search`：BM25 排序 + 激活即"下轮声明"（`extensions/tool-search/tool.ts`）

- 排序器 = **Okapi BM25**（一种按"词频 + 逆文档频率"打分的检索算法），`DEFAULT_TOOL_SEARCH_LIMIT = 8`（`:22`）
- 三个加权（`:191-208`）：名字命中 **×3**、命名空间命中 **×0.5**、描述命中按 BM25；**整个本地名命中查询**再给一个满额加成；**查询正好等于工具名**排第一
- 分词器（`:78-93`）：NFC 归一 + 驼峰拆词 + 英文停用词 + 粗暴单数化；**只对非纯 ASCII 走 `Intl.Segmenter`**（中文无空格需要它，而它比 `split` 慢约 15 倍 —— 注释里写了）
- 命中后 `setActiveTools([...active, ...matches])`（`:309`）⇒ **下一轮模型调用才声明这些工具**
- ⭐ **激活被记录进转录**（`:296-299`）：「like any tool change and survives `/tree`, resume, and fork on that branch」—— 不加这句，resume 之后模型就看不见自己加载过什么

### 2.6 ⭐ 两个"防前缀缓存抖动"的细节 —— 正好是 C69 担心的那件事

1. **`tool_search` 的描述故意不含任何工具名 / 服务器名**（`:316-320`）：
   > 「It does not list the searchable tools or their namespaces, so **it stays the same while tools are registered, for example when MCP servers connect**.」
   ⇒ 接一台新 server，这一格**一个字节都不变** ⇒ 前缀缓存不废。
2. **`mcp_servers` 段是"变了才追加"的**（`extensions/mcp/index.ts:1174-1181`）：备注写着「Pi appends the section to the conversation when it changed, for example after a server connected」—— 也就是说这一段**变化本身是一次可记录的事件**，不是每轮重新计算的静默差异。

⇒ 答案不是"让工具列表稳定"，是**让工具列表根本不进提示词**。

### 2.7 codemode 的声明是 TypeScript，不是 JSON Schema（`packages/codemode/src/declarations.ts`）

`renderDeclarations()` 把工具的 JSON Schema 渲染成 **TypeScript 类型声明**塞进**一个工具的 description**：

```ts
declare const tools: {
  /** Read a file */
  read(args: {
    path: string;
  }): Promise<string>;
};
```

- 属性描述变成 `//` 注释，类型表达不了的约束变成 `// @integer @minimum 1 @default 20` 标签
- **单个工具的输入类型上限 `DEFAULT_INPUT_SCHEMA_MAX_CHARS = 16_000` 字符**（`:10`），超了直接渲染成 `unknown`
- `MAX_REF_EXPANSIONS = 32`（`:12`）：本地 `$ref` 展开次数上限，"防止共享定义把输出撑爆"
- `MAX_TAG_CHARS = 80`（`:31`）：太长的标签（大段 default、长正则）直接不写
- 沙箱里给模型的发现接口：`ALL_TOOLS`（全量 `{name, description}`）+ `searchTools(query)`（`:254`）+ `describeNamespace()`

### 2.8 还顺带解决了两个我们会撞上的坑

| 坑 | pi 的做法 | 位置 |
|---|---|---|
| **工具名撞车 / 超 64 字符**（provider 限制） | `mcp__<server>__<tool>`，非法字符改 `_`、截到 64、**重名加哈希后缀** | `packages/mcp/README.md:108`（`createMcpToolName`） |
| **单个 MCP 工具输出过大** | 限 `MCP_OUTPUT_MAX_BYTES`（**20KB**），**切掉中间**保留头尾；可选**把全文存成文件、把路径给模型** | 同上（`limitMcpContent`） |

### 2.9 压下来多少（估算，不是实测）

| 形态 | 200 把工具在提示词里的占位 |
|---|---|
| `direct`（全声明） | ≈ **120KB** |
| `codemode`（默认）+ `mcp_servers` 段 | ≈ **4KB 段** + codemode 工具定义（几 KB，只含服务器命名空间，**不含那 200 把工具的声明**） |
| `deferred` + `tool_search` | ≈ 4KB 段 + `tool_search`（≈0.6KB）+ **被激活的那几把** |

⇒ **量级差约 20 倍。** 而模型的"工具选不准"问题同时被消掉了 —— 因为它压根看不到那 200 个选项。

### 2.10 它没解决什么 / 我们要自己想的

1. **BM25 是概率召回**：工具描述里没写你用的词，就搜不到。pi 自己在 `:38` 留了口子：「a hybrid ranker with embeddings can replace it」。**召回失败是静默的** —— 模型只会看到 "No matching tools found."
2. **codemode 需要真沙箱**（QuickJS WASM + worker / Durable Object）。这是**安全边界**，不是省事的技巧；`InlineCodemodeSandbox` 甚至会阻塞调用线程。真做不便宜。
3. **激活状态是会话级、必须进转录**，否则 resume / fork 后丢失（pi 明确做了）。
4. **模型得会写 JS**。对我们这种"做中学"的项目，这既是门槛也是收获 —— 但要摆在明处。

### 2.11 编排型工具（codemode / tool_search）自己的接缝（★ 1.0.0 之后才长全）

| 东西 | 干什么 | 位置（`core/extensions/types.ts`） |
|---|---|---|
| `ToolLoadout` | 给"编排型工具"看的三份视图：`declared`（发给模型的）/ `callable`（`ctx.executeTool()` 够得到的）/ `registered`（全部注册的），外加 `getExposure` / `getNamespace` / `getPromptGuidelines` | `:577-589` |
| **`prepareLoadout(loadout)`** | ⭐ **活跃工具集合一变就被调用**，让工具**改写自己的描述、或藏掉别人的声明**。codemode 用它把自己的描述写成"当前可调的工具有哪些" | `:659-664` |
| `ToolLoadoutChanges` | `descriptions`（按工具名替换描述）+ `hiddenDeclarations`（藏声明） | `:591-600` |
| `reachesTools(input)` | 这次调用**可能够到哪些工具**（`"all"` 或输入里的词）。用处是**注册晚了的 server**（还在连）能在 `tool_call` 阶段补注册好再执行 —— 解决"模型调了一个还没连上的工具"这个竞态 | `:640-647` |
| `constrainedSampling` | 让 provider 做**语法约束解码**（constrained decoding：按给定文法生成，保证输出合法）。codemode 用它约束脚本输入（`CODEMODE_SOURCE_GRAMMAR` 是一份 Lark 文法） | `:618-619` |
| `promptSnippet` | 一行"可用工具"摘要进系统提示词；**不给就整条不进** | `:612-613` |
| `promptGuidelines` | 该工具活跃时才追加的规矩条目；**声明被藏起来的工具，它的规矩也跟着不进系统提示词** | `:614-615` |

### 2.12 ⭐ 1.0.0 → 1.7.0：它踩过、我们也必踩的坑

一手来源：`packages/coding-agent/CHANGELOG.md`（下表的冒号数字是它的行号）。

| 坑 | 它怎么改的 |
|---|---|
| **`codemode` 的描述会随 MCP server 连接而变** ⇒ 每次接 server 都废前缀缓存 | **把 server 从 codemode 描述里整个拿掉**，只列命名空间、工具靠脚本里 `searchTools()` 找（`:836-837`；原话「no longer includes deferred tools, tool counts, or MCP server instructions, so it **no longer changes when MCP servers connect**」） |
| **第一次提示要等所有 MCP server 连上** | 没有 `direct` 工具的 server **后台连**，等 codemode 脚本真去调它时才等（`:838`） |
| **`tool_search` 加载的工具在 resume / `/reload` 后丢了** | 修了**两次**（`:150`、`:811`）⇒ 「激活状态必须进转录」这件事**真的会漏**，不是一次能写对的 |
| **BM25 分词器只吃 ASCII ⇒ 中文 / 日文 / 泰文查询一条都搜不到** | 非 ASCII 改走 `Intl.Segmenter` 分词（`:399`） |
| **按 `$ref` 里的属性名 / 描述搜不到**（MCP 的 input schema 大量用 `$ref`） | 先解析本地 `$ref` 再建索引（`:279`） |
| **只在别人描述里被提到名字的工具，排到了本尊前面** | 加大名字权重（现在名字命中 ×3，`extensions/tool-search/tool.ts:191`）（`:398`） |
| **系统提示词还在点名被 `prepareLoadout` 藏掉的工具** | 藏声明时把它的 `promptGuidelines` 一起藏（`:686`） |
| **项目级只改暴露策略**（用户级定义 server） | `.pi/mcp.json` 里**不带 `command` / `url` 的条目 = 只覆盖 `enabled` / `exposure` / `toolExposure`**（`:732`、`:741`） |

⭐ **对我们最要紧的是第 4 条**：我们是中文项目。**照抄 BM25 而不测中文召回，这个功能一上线就是残的** —— 而且残得很安静（模型只会看到 "No matching tools found."，然后以为没有这个能力）。

### 2.13 ⭐ codemode 动了 pi 自己的循环内核 —— 这才是抄它的真实门槛

（2026-11-30 核实。起因：用户在对话里质疑「pi 自己的核心动了吗 我们的 code 就是抄的 pi 啊」，查证结果：**动了**。）

codemode 与 MCP 引入的那一个提交 `8562bcf66a` 里，`packages/agent`（**循环内核**，对应我们的 `lib/agent/index.ts`）被改了：

| 文件 | 变化 |
|---|---|
| `packages/agent/src/agent-loop.ts` | **+63 / −23** |
| `packages/agent/src/types.ts` | **+31 / −2** |
| `packages/agent/test/agent-loop.test.ts` | **+112 / −2** |

新增的是公开函数 `runToolCall`（`agent-loop.ts:814`），注释原话（`:804-808`）：

> 「Run one tool call through the same steps as a model-issued call: argument preparation, schema validation, `beforeToolCall`, execution, and `afterToolCall`. Emits no events and adds no messages. **Tools that call other tools use this so the hooks (for example permission checks) apply to those calls too.**」

⭐ **这段话就是整件事的答案**：pi 不是"绕过审批让脚本调工具"，而是**把"一次工具调用"抽成一个可复用的公开函数**，让工具内部发起的调用**走同一条流水线**，审批照跑。

对照我们：

- **我们已经有这一步** —— `lib/agent/index.ts:96` 的私有 `executeToolCall`（`:326` 在循环里调用它）
- 差的只是**它没被导出、够不到工具**

⇒ **抄 codemode 的真实门槛不是沙箱，是先把 `executeToolCall` 变成"工具也能用"的公开能力。** 那是一次**独立的、要按红线流程走**的内核演进（精读 pi → 对比 → 展示 → 用户拍板），**不是顺手改**。

⚠️ 但它**不该现在做**：今天没有任何工具需要调别的工具。按「接缝由需求逼出来」的原则，等真有需求时，**这个接缝是唯一正确的实现** —— 因为另一条路（工具自己实现一套审批）等于造第二条审批路径，那条路一条能过、一条能绕，**它不会报错，只会在某天被绕过时你才发现**。

### 2.14 ⭐ 2026-11-30 结论：codemode 不值得为它大动干戈，但要分清哪些"邻座"资产要留

（起因：用户问「codemode 呢 值得我们抄吗」→ 追问「也就是说 codemode 暂时是不值得我们大动干戈的 但是里面相关的部分功能值得我们借鉴的」。这节是那次讨论的落地版。）

#### 不抄 codemode 本体的四条理由（按真实权重排）

| # | 理由 | 一句话 |
|---|---|---|
| 1 | **今天没有需求** | 14 把工具、链路 1–3 步、每把工具的输出已经各自封顶（`read_file` 50KB / `bash` 64K 字符 / `web_fetch` 1MiB）。codemode 解决的是"几十上百把工具 + 多步编排"，我们**还没有**这个问题 |
| 2 | **净增量窄** | `bash` 已经覆盖了"写一段代码解决"的大半；codemode 独有的只有「批量抓 20+ 个网页再聚合」这类 —— 而这条路被 `web_fetch` 的 SSRF（服务端请求伪造：骗服务器去访问它本不该访问的地址）防护 + HTML 转文本挡着，进脚本里反而更差 |
| 3 | **可观测性退化** | 脚本内部是黑箱：一次 `codemode` 调用在轨迹里只有**一个**节点，中间调了哪些工具、哪个失败全看不见。**而这一段正是我们最想让人看见的**（教学项目，轨迹是作品的一部分） |
| 4 | **两条审批路径 = 最坏形态** | 工具内部调工具时若各写一套审批，就出现"一条能过、一条能绕"；它**不会报错，只会在某天被绕过时你才发现**。pi 的解法是 `runToolCall`（见 2.13），但那要先动内核 |

#### ⚠️ 撤回一条我看错的：`renderDeclarations`（JSON Schema → TypeScript 声明）**用不上**

我一度以为它"可以单独抄、不依赖沙箱"。**错了**：它省 token 的前提是「声明塞进**一个工具的 description 字符串**里」—— provider 看到的只是"一个叫 `codemode` 的工具，参数是个字符串"。

而**我们的 14 把工具必须走 provider 的 `tools` 字段，那个字段只吃 JSON Schema**（DeepSeek / OpenAI 的 function calling 不认 TypeScript）。⇒ **没有 codemode，就没有"把声明渲染成 TS"这个位置。这个借鉴项绑死 codemode。**

#### 真正要留的，按"什么时候能动"分四档

| 档 | 东西 | 归属 | 现在能动吗 |
|---|---|---|---|
| ① 已进本文档 | `exposure` 五档 / `deferred` / `tool_search` 的 BM25 / 命名与 64 字符 / `mcp_servers` 段 4KB 两级降级 / 两个防抖动细节 | **C69（MCP 工具暴露）** —— 不是 codemode 的发明 | ✅ 已在 2.2 / 2.4 / 2.5 / 2.6 / 2.8，等 C1 前用 |
| ② 记着的接缝 | `runToolCall`（工具调工具时审批照跑的**唯一安全通道**） | 引擎（`lib/agent/index.ts`，红线） | ⏸ 等第一个「工具要调工具」的需求，**不预挖**（接缝由需求逼出来） |
| ③ 一条判据 | **工具输出上限 = 上下文预算的第一道闸**（见下） | 通用 | ✅ 零成本，可原地立 |
| ④ 明确不借 | 沙箱本体 / 确定性重放（`start()` + seed）/ `store`+`load` / 语法约束解码 | codemode 独有 | ❌ |

⭐ **于是准确的说法是**：不是「codemode 里有部分值得借鉴」，而是「**codemode 隔壁那两个包值得借鉴，codemode 本身只留下一条接缝**」。

#### ③ 那条判据为什么值得单独立

今天我们的输出上限是**分散的约定**：`lib/tools/read/window/index.ts:16` 的 `MAX_BYTES = 50 * 1024`、`lib/config/index.ts:191` 的 `maxOutputChars = 64 * 1024`、`web-fetch` 的 1 MiB —— 三个数、三个地方，**没有任何一句话说"新加的工具也得有"**。判据要立的正是这句。

⚠️ **但这条判据今天仍有一个缺口**：**一次 turn 的工具输出总量没有上限** —— 5 次调用各 50KB 就是 250KB（≈6 万 token）。今天不疼（前缀缓存 + 1M 窗口），所以**只记着，不排期**；等真出现"一个 turn 读了几十份文件"的场景再说。codemode 那边对应的就是 `MAX_OUTPUT_CHARS` / `MAX_OUTPUT_ITEMS`（16Mi / 100,000 条上限）。

**落地位置未定**：候选是 `AGENTS.md`（工具设计约定）或 `lib/tools/index.ts` 的 `ToolContext` 注释。**等用户拍板**，本文档不擅自改规范文件。

#### 改动量排序 —— 这才是"值不值得大动干戈"的真实答案

| 改动面 | 量级 | 说明 |
|---|---|---|
| 沙箱（新包 + 新执行面） | ████ **大** | QuickJS-WASM 一类的东西，外加一条**永久**的安全面（模型写的代码在我们进程里跑） |
| 引擎接缝 | ██ 中 | `executeToolCall` 抽成公开能力 ≈ 70 行重组，**走红线流程**（精读 pi → 对比 → 展示 → 用户拍板） |
| 工具协议 | █ 小 | `exposure` 字段 + 检索，约 6 行、两个文件 |
| trace | · **≈零** | trace 是**事件消费者**（`lib/trace/index.ts:8-9` 明写"引擎零改动"）；嵌套调用不发事件 ⇒ 不用改，但**会看不见** —— 要补只能靠工具自己往 `details` 里塞（`details` 已经流到 `lib/agent/index.ts` 的 `executeToolCall`） |

⇒ **红线不是否决理由，沙箱才是。** 之前我把"要动红线"当成了主要成本，**排错了序** —— 真正的成本顺序是 **沙箱 ≫ 内核 > 工具协议 > trace ≈ 0**。

### 2.15 ⭐ 2026-12-04 决策更新：codemode **要做**（推翻 2.14 的"不值得"结论）

（起因：用户原话「如果不使用codemode 就默认使用方案A」「我们这次使用方案A 后面我们会开发codemode」。）

**决策**：
1. **本批先做 A1**（修 `deferred` 档"搜到调不通"的 bug，见 `c86-tool-search-activation.md`）；
2. **codemode 列为后续必做项**，不再是 2.14 里那个"不抄"的结论。

**为什么 2.14 的结论能被推翻、又没有被完全推翻**：那四条理由说的是"**当时**不该大动干戈"，它们今天依然成立，只是**权重变了** ——

| 2.14 的理由 | 今天怎么看 |
|---|---|
| ① 今天没有需求 | 仍然成立（工具 15 把），但用户已明确要做 ⇒ 从"否决项"降为"排期项" |
| ② 净增量窄 | 仍然成立 ⇒ **v1 保持窄**（不贪确定性重放 / store / TS 声明） |
| ③ 可观测性退化 | **升级为硬约束**：脚本内每次调用必须发事件（见 4.5，对应 C75） |
| ④ 两条审批路径 = 最坏形态 | **升级为硬约束**：脚本内 `callTool` 必须走同一条审批（见 4.5） |

**与 A1 的关系（正交，互不阻碍）**：

- A1 修的是 **`deferred` 档**（模型搜到 → 注册进列表 → 调）；
- codemode 是 **第三档**（工具根本不进模型列表，脚本里调）；
- 两者共用同一个数据源（`runtime.toolsForRequest` 里的真工具数组），A1 只是多接一个"激活"消费者，**不改变 `deferredTools` 的形状**。
- codemode **不强制**引擎改造（B 方案）：脚本调用不经过模型可见的工具列表，所以 4.7 那条"引擎静态 tools 不用改"成立。

⚠️ **一处必须同时改的地方**：`tool_search` 的索引要**排除 codemode 档**（见 4.2）—— 否则模型会同时看到"搜工具"和"跑脚本"两条路，行为会飘。

## 三、原状态格原文存档

（无 —— C69 是 2026-11-27 新入池，没有从池子搬过旧状态位。）

## 四、详细设计（2026-12-04 起骨架 · **仍 ⛔ 未定案**：沙箱选型未拍）

> 为什么只到"骨架"：门禁是「④详细设计 + ⑤验收 写完才算定案」，而这一项有**一个架构级未知**（沙箱怎么隔离执行，见 4.4）。把未知写清、标明它卡住哪几步，比假装写完有用。

### 4.1 目标与非目标

- **目标**：① 接的 server 再多，模型可见的工具定义**不随数量线性膨胀**；② 多步编排可以"写一段代码"完成；③ **轨迹里能看见每一步**（教学项目的底线）。
- **非目标（v1）**：确定性重放（`start()` + seed）、`store`/`load` 跨调用状态、TS 声明渲染、脚本内并行。

### 4.2 三档分流（改哪里）

现状（`lib/mcp/runtime/index.ts` 的 `toolsForRequest`）：

```
directServers = servers.filter(exposure === "direct")
directTools   = tools.filter(server ∈ directServers)
deferredTools = tools.filter(server ∉ directServers)   ← 现在"非 direct 即 deferred"
```

三档之后：

| 档 | 进 `tools`（模型可见） | 进 `tool_search` 索引 | 进脚本可调用集合 |
|---|---|---|---|
| `direct` | ✅ 平铺 | ❌ | ✅（顺带） |
| `deferred` | ❌（激活后 ✅） | ✅ | ✅ |
| `codemode` | ❌ | **❌ 必须排除** | ✅（这是它的主路径） |

⚠️ "`tool_search` 索引排除 codemode"是本项**最容易漏**的一行 —— 漏了就是两条路同时可用，模型行为会飘，而且不报错。

### 4.3 模型看到的那把工具

- **名字**：`codemode`（与 pi 对齐）还是 `execute`？**待定**（见 ⑥）。
- **参数**：`{ code: string }`，可选 `{ timeoutMs }`。
- **description**：说明"这是一段 JS，可以 `searchTools(query)` 找工具、`callTool(name, args)` 调它们"，**不塞工具清单**（清单交给 `searchTools`；把 200 把工具的声明塞进 description 正是我们要避免的膨胀）。

> 为什么不做 pi 的 `renderDeclarations`（JSON Schema → TS 声明塞进 description）：见 2.14 的撤回条目 —— 那依赖"模型直接读声明"，而我们已经让 `tool_search` 承担"发现"。

### 4.4 沙箱 ⛔（卡住 ④ 的那一步）

- **必须满足**：① 模型写的代码碰不到 `fs` / `net` / `process`（除非我们显式给）；② 可中断（run 级 abort → 立即停）；③ 输出与内存有上限；④ 启动开销可接受（每次调用起一次）。
- **候选**（**未评估，不写结论**）：`node:vm`（**不是安全边界**，只隔离作用域）、QuickJS-WASM（pi 那条路）、子进程 + 收紧权限。
- **判据先立、方案后选**：上面四条就是选型判据；**哪条候选满足不了①，直接出局**。

### 4.5 嵌套调用的审批与轨迹（复用现有接缝，不新造）

- **审批**：脚本里的 `callTool` 必须走**同一条**审批（`beforeToolCall`，判据 `toolRegistry.annotationsOf(name)` 不变）。⚠️ 这是 2.14 第 4 条那个"最坏形态"的正面解法：**不许在 codemode 里自带一套同意逻辑**。
- **轨迹**：脚本内每一次 `callTool` 都要**发事件**（C75）。今天引擎只在"模型直接调用"时发事件；脚本内部是黑箱 ⇒ codemode v1 **必须**把嵌套调用写成事件，否则"最想让人看见的那一段"没了。

### 4.6 与现有部件的接口

| 现有部件 | codemode 怎么用 |
|---|---|
| `RegisteredTool.execute(args)` | 脚本的 `callTool` 直接调它（**不动引擎**） |
| `toolsForRequest` 的分流 | 加第三支（4.2） |
| `tool_search`（C86 的 A1 修完） | 仍是 `deferred` 档的发现路径；`codemode` 档不走它 |
| E5 注解审批 | `callTool` 前查 `annotationsOf`，规则不变 |
| C82 `mcp_status` | 不用改（它答的是"server 状态"，不是"工具怎么调"） |
| 引擎静态 `tools` | **v1 不需要改**（脚本调用不经过模型工具列表）⇒ codemode **不强制** B 方案 |

### 4.7 上限（对齐 C72 那条判据）

单次脚本：**超时**、**输出字符上限**、**最多工具调用次数**（防脚本里死循环调工具）。
⚠️ 具体数字**未定**，要跟 4.4 的沙箱选型一起拍（沙箱不同，"能承受多大输出"差很多）。

### 4.8 v1 明确不做

确定性重放 / seed / `store`+`load` / TS 声明渲染 / 脚本内并行 / 脚本间共享状态。

### 4.9 实施顺序（切片，每片能独立验收）

| # | 切片 | 能不能先做 |
|---|---|---|
| 1 | **exposure 三档分流**：`codemode` 成为独立一支，先"明确报未实现"（不静默降级成 deferred） | ✅ 不依赖沙箱 |
| 2 | **脚本执行器 + 最小沙箱**（只支持 `searchTools`，还不能调工具） | ⛔ 卡 4.4 |
| 3 | **接工具调用** `callTool` → `RegisteredTool.execute` + 审批复用 | ⛔ 依赖 2 |
| 4 | **嵌套调用发事件**（C75） | ⛔ 依赖 3 |
| 5 | **上限与取消**（超时 / 输出 / 次数 / abort） | ⛔ 依赖 2 |

⇒ **切片 1 可以现在就做**（不碰沙箱），其余等 4.4 拍板。

## 五、验收（行为级 · 不绑实现）

> 写成"行为"而不是"接口"，是因为沙箱选型还没定；换沙箱不该换验收。

1. 配 3 台 server（1 `direct` / 1 `deferred` / 1 `codemode`）⇒ 模型可见工具里：`direct` 的平铺、**`codemode` 的工具一个都不出现**、`tool_search` 索引里**只有 `deferred` 那台**
2. 模型调用 codemode 工具跑一段脚本 ⇒ 脚本里 `searchTools("weather")` 能拿到 `codemode` 档 server 的工具
3. 脚本里 `callTool` ⇒ **真的执行**（不是假成功），返回值回到脚本
4. 脚本里调一个声明 `destructiveHint: true` 的工具 ⇒ **弹审批**（走同一条路径，不是绕开）
5. 轨迹里能看到脚本内部**每一次** `callTool`（名字 + 成败 + 耗时）
6. 死循环脚本 ⇒ 超时被停；输出超上限 ⇒ 截断且有明确提示（不许静默）
7. run 级取消（停止按钮）⇒ 脚本立即停，不留悬空
8. 提示词里**不出现** codemode 档的工具名（出现就等于泄露了"被隐藏"的那一档）

**真机**：
1. 用真实 server（weather）跑一次"批量查 N 个城市天气"的脚本，一次调用完成
2. 轨迹能复盘（教学演示用）
3. 数据根恢复原样、无残留子进程

**回归**：`direct` 与 `deferred` 两档行为不变；C86 的 A1 用例全绿。

## 六、⚠️ 缺什么才能定案

1. **沙箱怎么做**（"做不做"已由 2.15 拍板：**要做**；剩下的是选型 + 判据，见 4.4）。codemode 的前提是一个真沙箱（隔离执行的边界）—— 这属于**架构决策**，不是实现细节；而且它会引入一条新的安全面（模型写的代码在我们进程里跑）。
2. **我们只做 `deferred` + `tool_search`，不做 codemode 行不行。** 这条要一手对比才能答：codex / opencode / Claude Code 各自怎么处理多 MCP server 的工具暴露，**只有 pi 一家的一手结论，不许当"行业共识"**。
3. **`exposure` 是我们的通用概念，还是 MCP 专属概念。** pi 把它做成了 `ToolDefinition` 上的通用字段（本地工具也能标 `deferred`）。
4. **和 `C1`（MCP 接入）的边界**：哪些属于"接入"（连接 / 认证 / 协议），哪些属于"暴露策略"（等级 / 检索 / 命名）。**结论是 `exposure` 属于 C1 的配置面** —— 所以 C69 不是 C1 之后的优化，是 C1 的设计输入。
5. **量级要以谁的数为准**：我们自己的 614 字节/把只是本地 14 把的平均，MCP 的 schema 更啰嗦。要真数得先接一台真的 server 量一次。
6. ⭐ **中文召回的判据怎么定**：pi 的 BM25 分词器一开始**只吃 ASCII，中文查询全落空**（1.1→1.7 才改成 `Intl.Segmenter`）。我们要抄就必须先立一条判据：「**用中文提问，必须能搜到名字是英文的工具**」—— 因为 MCP 生态里工具名和 description 大多是英文，而我们的用户用中文提问，**这是最容易漏测、且漏了最安静的那一格**。

7. **脚本 API 的最终形状**（2026-12-04 新增）：模型看到的那把工具叫 `codemode` 还是 `execute`？脚本里是 `searchTools()` / `callTool()` 两个函数，还是一个 `mcp` 对象？（影响提示词里那段说明怎么写）
8. **`exposure` 的配置语法**（2026-12-04 新增）：server 级 `"exposure": "codemode"` + 工具级 `toolExposure` —— 必须与 C1 现有配置（`loadMcpConfig`）同一处，不新增第二个概念。
9. **与 C86 的 A1 / B 方案的关系**（2026-12-04 已答）：**codemode 不强制 B** —— 脚本调用不经过模型可见的工具列表，所以引擎的静态 `tools` v1 不用改。A1 与 codemode 正交，互不阻碍（见 2.15）。
10. **超时 / 输出 / 调用次数的具体数字**（2026-12-04 新增）：等 4.4 沙箱选型后才好拍。
11. **中文召回必须在 codemode 之前或同时修**（2026-12-04 加粗）：`tool_search` 现在是 ASCII 分词 ⇒ **用中文提问搜不到英文工具名**（我们自己的兜底文案就写着"换成英文关键词"）。`codemode` 的 `searchTools` 用的是同一套索引 ⇒ 不修的话 **deferred 与 codemode 两条路一起踩**。
