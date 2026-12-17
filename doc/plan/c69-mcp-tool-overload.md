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

### 2.16 ⭐ 2026-12-15 预研：三家 code mode 对照 + 选 C 方案（只取引擎，自己组装）

> **参考基准（2026-12-15 更新）**：pi 仓库已切到最新 —— 本地 `E:\agents-read\pi` HEAD `e5f16d57a36b477ccdb2b3b7f835a511d65628ec`（branch `main`）；`packages/codemode` 版本仍 1.10.0（其 CHANGELOG 的 `[Unreleased]` 为空），`coding-agent` 的 `[Unreleased]` 有其它改动。本次读到的 codemode 行为以这个快照为准；1.9.0 的 discovery 层（`api()` / `searchTools` / `describeTool` / `describeNamespace` / `CODEMODE_DESCRIPTION` / `codemodeSection`）与 1.10.0 的 pending namespaces 是最新值得参考的两块。

（起因：用户问「codemode 是不是可以开始预研了」→「沙箱工程量大不大」→「参考 pi / DSH / codex 呢」→「初版只需要 Windows + Node，Bun 等暂时不支持」→「我们代码也不是和 pi 百分百相同，照抄没必要；pi 更新太频繁」→ 用户定 **C 方案**：**「省掉中间商，自己拿到核心工具自己组装成我们需要的成品，还可以借鉴他们踩过的坑，更自主一些」**。）

**一手事实（2026-12-15 读本地快照 `E:\agents-read\`）**：

- **pi**：codemode 已是独立包 `@earendil-works/pi-codemode` 1.10.0（MIT 许可；README 原话「It has no pi dependencies and can be used on its own」）。唯一运行时依赖 `quickjs-wasi` 3.6.2（MIT；`quickjs.wasm` 622KB，整包约 1.5MB）。要求 Node ≥22.19.0（本机 v22.22.0）。
  - Node/Bun 后端 = `CodemodeSandbox`：**每次执行起一个 worker thread（工作线程）**，里面跑 QuickJS-WASI（QuickJS JS 引擎编译成的 WebAssembly 版本）；另有 `InlineCodemodeSandbox`（在调用线程里跑、会阻塞）与 `RemoteCodemodeSandbox`（Cloudflare Durable Object，Cloudflare 的可持久化执行对象）。
  - 脚本环境只有 `tools.<名字>(args)` / `ALL_TOOLS` / `text()` / `image()` / `exit()` / `store()` / `load()`；README 明写「no timers, fetch, process, require, modules, or WebAssembly」。带 `timeoutMs` / `signal` / `memoryLimitBytes`；取消/关闭 = 直接终止 worker。README 还写：**打包后的宿主必须显式传 `wasm` 与 `workerUrl`**。
  - 量：源码 19 文件 / 4,286 行 / 179KB；测试 10 文件 / 2,907 行；dist 70KB。另有接进 pi 自己 agent 的扩展层 `coding-agent/src/extensions/codemode/` 共 1,432 行（`execute.ts` 944 / `tool.ts` 253 / `renderer.ts` 156 / `index.ts` 71），接的是 pi 的注册表与 `runToolCall`，**不通用**。
- **DSH**：`code-runtime` 接缝 + `worker-thread` 后端：每次跑一个 fresh worker，堆上限用 `resourceLimits.maxOldGenerationSizeMb`，并测事件循环忙时（`computeMs`）与墙钟（`wallTime`）预算，终止能停同步死循环。⚠️ **它自己写明这不是安全边界**（`packages/code-runtime/code-runtime-worker-thread/lib/index.js:452-457`）：「This is containment, not a security boundary: model code has bash-equivalent trust despite an empty environment, a heap cap, measured event-loop busy-time and wall-time budgets, and termination that also stops synchronous loops.」真正的隔离在另一个包 `packages/sandbox`（Linux 用 bwrap（bubblewrap：Linux 的进程隔离工具）/ Landlock（Linux 内核沙箱机制），macOS 用 Seatbelt（macOS 的沙箱机制），Windows 用受限令牌/ACL）——那是**给子进程（shell）的 OS 级沙箱**，不是 JS VM。
- **codex**：`codex-rs/code-mode-{host,protocol,runtime}`（共 4 个 crate）；`code-mode-runtime/Cargo.toml` 依赖 `v8`（Chrome 用的 JS 引擎；开了 `v8_enable_sandbox`）与 `deno_core_icudata`，是 V8 + 独立 host/protocol 协议层。Rust 栈搬不过来。它的 `sandboxing` / `linux-sandbox` / `windows-sandbox-rs` / `mxc-sandbox` / `network-proxy` 是给 shell 命令的 OS 级沙箱（= C2 那一层），**不是 codemode 的 JS 沙箱**。

**决策（2026-12-15，用户）**：**C 方案** ——

1. **只依赖 `quickjs-wasi` 3.6.2**（钉精确版本；**不**加 `@earendil-works/pi-codemode`，也不抄 pi 源码）。
2. **自己写薄执行器**（估 500–1,000 行，含测试）：worker thread 生命周期 + QuickJS 设内存上限/中断/异步宿主桥 + 最小脚本环境（`tools.<名字>(args)` / `api(...)` / `searchTools(...)` / `text()` / 返回值）+ 超时 / abort / 输出与调用次数上限。**不做**：`store`/`load`、TS 声明渲染、`@options` 文法、inline / remote / Cloudflare 后端、Bun 适配、跨平台承诺。
3. **平台范围 v1 = Windows + Node（≥22.19.0）**；macOS / Linux / Bun / Cloudflare 不做也不承诺。
4. **pi 只作参考**（读它的坑与测试场景清单，不搬源码；它更新不影响我们）；DSH 借「预算 + 诚实声明信任模型」的口径；codex 只借「宿主/运行时分离」的形状，v1 不引入多进程 / gRPC（Google 的远程过程调用协议）。
5. **版本纪律**：依赖钉精确版本 + 锁文件一起提交；升级是单独的决定并跑验收。我们的承诺只有 §五 的行为级验收（条数以该节为准）。
6. **安全边界仍靠 QuickJS**（脚本里没有 Node 的 `fs` / `net` / `process`）；worker thread 只负责「能杀掉死循环、不阻塞主线程」，**不是安全边界**（对齐 DSH 的实话）。

**还没验证、留给探针的**：① Next.js 服务端打包后能否加载 wasm 与 worker 文件；② `quickjs-wasi` 四处 API（内存上限 / 中断 / 异步宿主函数 / 加载 wasm）在本机 Windows + Node 22 的实测；③ 启动开销读数（用来定 4.7 的数字）。

### 2.17 探针结果（2026-12-17）

环境：Windows、Node **v22.22.0**、`quickjs-wasi@3.6.2`（内含 QuickJS 0.17.0）；只加载核心 `quickjs.wasm`（637,405 字节），没有加载任何 `.so` 扩展。探针脚本是临时文件，跑完即删。

#### P1 · Next.js 生产构建能加载 wasm 与 worker

- 在仓库的一个隔离副本里放了一条临时 Route Handler（路由处理函数：`app/api/.../route.ts` 里导出 `GET` 的 HTTP 接口），用**与仓库相同的 Next.js 16.5.0（Turbopack）**跑 `next build`：退出码 0；再用 `next start` 起服务，`GET /api/codemode-probe` 返回 **HTTP 200**。
- 走通的加载方式：主线程用 `createRequire(join(process.cwd(), "package.json"))` 解析 `quickjs-wasi` 的入口与 `quickjs.wasm` 路径；主线程读 wasm 并 **`WebAssembly.compile` 一次**；每次脚本调用用 `new Worker(source, { eval: true, workerData: { ... } })` 起一个 Node 工作线程（worker thread：同一进程里的另一个 JS 线程，能单独杀掉，不会卡住主线程）；**把编译好的 `WebAssembly.Module` 通过 `workerData` 传进 worker**（12/12 次成功，证明可结构化克隆）；worker 里用**文件 URL 动态 `import()`** 加载包入口，再用这个 Module 建 QuickJS。worker 的源码是内联字符串，**不用 Turbopack 静态打包 worker 文件或 wasm 资源**。
- 这次 Route 的读数：解析路径 0.74ms、主线程编译 wasm 1.59ms、worker 启动到返回 `1+2` 39.57ms、整个 GET 45.20ms。访客里 `typeof require` 与 `typeof process` 都是 `"undefined"`。
- ⚠️ 边界：只验证了「`next start` 的工作目录 = 项目根、`node_modules` 在项目根旁边」这一种形态；**没有验证** `output: "standalone"`、cwd 不是项目根、或部署到另一台机器后 `node_modules` 被搬走的情况。v1 的本地 Windows + 仓库内 `next start` 在这个范围内；以后要部署到别的形态，要重跑这一条。

#### P2 · 四处 API（本机实测）

| 能力 | 实测 | 备注 |
|---|---|---|
| 加载 wasm | 从 `wasm` 字节创建（create）一次约 8.37–9.64ms；**复用编好的 `WebAssembly.Module`**：create 中位数 **0.87–1.00ms**（范围 0.68–2.16ms），首次 eval 中位数 0.04–0.06ms，create + eval 中位数 0.93–1.10ms（15 次） | 主线程可只编译一次，每次调用只创建 VM（虚拟机实例：这里指一份 QuickJS 实例，含自己的全局对象与堆）。 |
| 内存上限 | `memoryLimit: 8 MiB` 时，循环分配大字符串触发 **`JSException` / InternalError `out of memory`**；异常后同一 VM 仍能算 `40 + 2` → 42 | 异常前 `mallocSize` 75,128 字节；异常后 8,186,588 / 8,388,608 字节（**几乎顶满**，只剩约 200KB 余量，给错误整理/回传用的空间也要算进去）。 |
| 中断 | `interruptHandler` 在 `performance.now() - start > 100` 时返回 true ⇒ `while(true){}` 在 **100.24 / 100.33ms** 被停，抛 `JSException` / InternalError `interrupted`；之后同一 VM 算 `6 * 7` → 42 | 每秒约多少次回调没测；文档说大约每条字节码指令调用一次，handler 要快。 |
| 异步宿主函数 | 宿主 `newFunction` 返回 `vm.newPromise()`，Node 定时器 250ms 后 `deferred.resolve(...)` + `vm.executePendingJobs()`；访客 `await` 两次，120ms 预算下**成功**返回 `{ first: "result:weather", second: "result:time" }` | 实测算计算时间 **1.78ms**、墙钟 **527.54ms**：中间约 526ms 是等宿主，没被算进 120ms 预算。验证了「脚本超时只算 QuickJS 计算时间」的时钟模型可行（跨每次 `evalCode` / `executePendingJobs` 分片计时）。 |
| 隔离表面 | 新建 VM 里 `require` / `process` / `fetch` / `fs` / `WebAssembly` / `setTimeout` 全是 `undefined`；`require('fs')` 抛 `ReferenceError: require is not defined` | 只加载核心 wasm、不装任何扩展。隔离性还需要更完整的专门用例（见验收第 9 条）。 |

⚠️ 两个脚本形状的坑：① **顶层 `return` 不是合法脚本**（`SyntaxError: return not in a function`）；② 用 `EvalFlags.ASYNC` 也只是允许顶层 await，并不会让 `return` 合法。实现要把用户脚本包进 `(async () => { <用户脚本> })()`，再把调用返回的 Promise 交给宿主等待。探针里的异步成功用例就是包成这个形状跑的。

#### P3 · 启动开销与内存

- **纯 Node worker 端到端**（起 worker → 动态 import → QuickJS.create → `evalCode("1+2")` → 回消息，12 次）：传编好的 Module 中位数 **41.03ms**（39.89–56.91ms）；传 wasm 字节（worker 里每次重新编译）中位数 **42.79ms**（39.63–47.56ms）。worker 内 `import + create` 的中位数分别 12.12 / 13.46ms；其余约 29ms 是 worker 自身启动与消息往返。
- **Next 生产路由里**的 worker 段 39.57ms、整条 GET 45.20ms（见 P1）——与纯 Node 的 41ms 同一量级。
- **内存**：4 个 worker 同时存活时，主进程 RSS（Working Set，进程实际占用的物理内存）从约 54.7MB 涨到约 107.2MB，平均 **约 13.1MB / worker**；terminate 后回到约 60.5MB。QuickJS 自身 `mallocSize` 空载约 75,128 字节（32MiB 上限下）。⇒ 设计默认值时，**限制并发 worker 数比限制单个 VM 的内存更直接影响整机占用**。

**探针带来的实现决定（技术默认，2026-12-17）**：每次 `codemode` 调用起一个新 worker；主线程缓存编译好的 `WebAssembly.Module` 并传进去；worker 用文件 URL 动态 import 包入口；路径解析用项目根的 `createRequire`。**每次调用约 40ms 启动开销可接受**；同时能跑的脚本数要有上限（每个 worker 约 13MB RSS，不能按调用次数无限起 worker）。具体超时 / 输出 / 调用次数 / 并发数字在切片 2 写执行器时落成常量并补进下文。

## 三、原状态格原文存档

（无 —— C69 是 2026-11-27 新入池，没有从池子搬过旧状态位。）

## 四、详细设计（2026-12-17 定案；沙箱路线 2026-12-15 已拍 C，见 2.16）

> 2026-12-17：用户确认设计并开始实施。详细设计 + 验收已齐；尚余**探针验证**与**具体上限数字**（§六 1 / 5 / 10）作为实施前的技术验证项，不阻塞不依赖沙箱的切片。

### 4.1 目标与非目标

- **目标**：① 接的 server 再多，模型可见的工具定义**不随数量线性膨胀**；② 多步编排可以"写一段代码"完成；③ **轨迹里能看见每一步**（教学项目的底线）。
- **非目标（v1）**：确定性重放（`start()` + seed）、`store`/`load` 跨调用状态、TS 声明渲染、脚本内并行、**Bun / macOS / Linux / Cloudflare 兼容**（平台范围 = **Windows + Node ≥22.19.0**，见 2.16）。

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

**默认档 = `codemode`（2026-12-16 拍，对齐 pi）**：没写 `exposure` 的 MCP server 按 `codemode`；`direct` / `deferred` 保留为**显式 opt-in**（需要给模型直接调的 server 自己配）。⚠️ 这是相对现状（默认 `deferred`）的行为变更：旧配置没写 `exposure` 的 server 升级后工具不再直接出现在模型清单，只能在脚本里调；想保留旧行为要显式写 `"exposure": "deferred"`。

**适用范围（2026-12-16 拍 A，见决策 ⑱）**：`exposure` 只给 MCP server 配置用；内置工具始终可见、可直接调。底层的可见 / 隐藏注册机制是通用的，但 v1 不暴露成内置工具的配置。

### 4.3 模型看到的那把工具

- **名字**：**`codemode`**（2026-12-16 拍，与 pi 对齐；不用 `execute`）。
- **参数**：`{ code: string }`，可选 `{ timeoutMs }`。
- **description**：说明"这是一段 JS，可以用 `api(...)` / `searchTools(query)` 找工具名和参数、再用 `await tools.<名字>(args)` 调它们；每次调用返回固定的 `{ text, details?, isError }` 对象"，**再加一句引导**：脚本最后 `return` 尽量返回精简、结构化的结果（别把大段原始输出直接丢回来）——只是引导，不强制。**不塞工具清单**（清单交给 `api()` / `searchTools`；把 200 把工具的声明塞进 description 正是我们要避免的膨胀）。

> 为什么不做 pi 的 `renderDeclarations`（JSON Schema → TS 声明塞进 description）：见 2.14 的撤回条目 —— 那依赖"模型直接读声明"，而我们已经让 `tool_search` 承担"发现"。

### 4.4 沙箱（2026-12-15 拍 C：只取 `quickjs-wasi`，自己写薄执行器）

- **必须满足**：① 模型写的代码碰不到 `fs` / `net` / `process`（除非我们显式给）；② 可中断（run 级 abort → 立即停）；③ 输出与内存有上限；④ 启动开销可接受（每次调用起一次）。
- **路线（见 2.16）**：依赖 `quickjs-wasi` 3.6.2（钉精确版本），自己写薄执行器：worker thread + QuickJS（内存上限 / 中断 / 异步宿主桥）+ 最小脚本环境 + 超时 / abort / 输出与次数上限。**不用** pi-codemode 整包、**不抄** pi 源码。
- **判据地位**：上面四条仍是验收判据（不是可选项）——满足不了①的直接出局；`node:vm` 只隔离作用域、**不是安全边界**，已排除。
- **安全边界在哪**：QuickJS 里没有 Node 的 `fs` / `net` / `process`；worker thread 只是「能杀掉死循环」的执行线程，**不是安全边界**（DSH 原话见 2.16）。
- ⚠️ **别顺带加载 `quickjs-wasi` 的可选扩展**：这个包附带 `url` / `encoding` / `crypto` / `structured-clone` 等扩展（`.so` 文件）；薄层只加载核心 `quickjs.wasm`，**一个扩展都不加载**（多一个扩展 = 多一个能力面）。

### 4.5 嵌套调用的审批与轨迹（复用现有接缝，不新造）

- **审批**：脚本里的嵌套工具调用（`await tools.<名字>(args)`）必须走**同一条**审批（`beforeToolCall`，判据 `toolRegistry.annotationsOf(name)` 不变）。⚠️ 这是 2.14 第 4 条那个"最坏形态"的正面解法：**不许在 codemode 里自带一套同意逻辑**。
- **轨迹**：脚本内每一次嵌套工具调用都要**发事件**（C75）。今天引擎只在"模型直接调用"时发事件；脚本内部是黑箱 ⇒ codemode v1 **必须**把嵌套调用写成事件，否则"最想让人看见的那一段"没了。

### 4.6 与现有部件的接口

| 现有部件 | codemode 怎么用 |
|---|---|
| `RegisteredTool.execute(args)` | 脚本里的 `tools.<名字>(args)` 最终调它（**不动引擎**）；前面包一层公共调用流水线，见 4.10 |
| `toolsForRequest` 的分流 | 加第三支（4.2） |
| `tool_search`（C86 的 A1 修完） | 仍是 `deferred` 档的发现路径；`codemode` 档不走它 |
| E5 注解审批 | 嵌套调用前查 `annotationsOf`，规则不变 |
| C82 `mcp_status` | 不用改（它答的是"server 状态"，不是"工具怎么调"） |
| 引擎静态 `tools` | **v1 不需要改**（脚本调用不经过模型工具列表）⇒ codemode **不强制** B 方案 |

> ⚠️ **2026-12-15 补查**：上面这张表低估了工具层。脚本里的 `tools.<名字>(args)` **不能**只调 `RegisteredTool.execute` —— 审批、改写/拦截、错误包装、轨迹事件现在都长在**引擎的循环里**（`lib/agent/index.ts:96-129` 的 `executeToolCall`、`:276-353` 的 `decideToolCall` + 事件），注册表自己不知道审批（`app/api/chat/_pipeline/index.ts:173-177` 才把 `beforeToolCall` 交给引擎）。详见 4.10。

### 4.7 上限（对齐 C72 那条判据）

单次脚本：**超时（计算预算，2026-12-16 拍 B）**、**输出字符上限**、**最多工具调用次数**（防脚本里死循环调工具）。
**脚本超时是脚本的，审批超时是审批的**：脚本的 `timeoutMs` **只累计代码在 QuickJS 里执行的时间**；等审批、等工具返回**不计入**——审批归审批自己的 5 小时（`APPROVAL_TIMEOUT_MS`），工具等待归工具自己的超时。**run 级取消**（停止按钮的 AbortSignal）另算：立即终止脚本并杀掉 worker，同时清理挂起的审批与未返回的嵌套工具调用，不留悬空。
⚠️ 具体数字**未定**，等 2.16 的探针给出 `quickjs-wasi` 的启动开销 / 内存实测后再拍。
另有两个待定的运行约束（2026-12-15 补查）：**同时能跑几个脚本**（并发上限）；**worker 的清理**——正常结束 / 超时 / 取消 / 请求结束时都要 terminate，不能留悬空线程。

> **2026-12-17 已落成常量**：脚本计算预算默认 **30s**、最多 **120s**；内存上限 **64 MiB**；输出上限 **20,000 字符**；每次脚本最多 **50 次工具调用**；同时最多 **4 个脚本**。`api()` 单次最多 **6,000 字符**；`searchTools()` 默认最多 6 条、最多 50 条。实现与测试见「实施记录」。

### 4.8 v1 明确不做

确定性重放 / seed / `store`+`load` / TS 声明渲染 / 脚本内并行 / 脚本间共享状态。

### 4.9 实施顺序（切片，每片能独立验收）

| # | 切片 | 能不能先做 |
|---|---|---|
| 1 | **exposure 三档分流**：`codemode` 成为独立一支，先"明确报未实现"（不静默降级成 deferred） | ✅ 不依赖沙箱 |
| 2 | **脚本执行器 + 最小沙箱**（只支持 `searchTools` / `api`，还不能调工具） | 等 2.16 探针（Next 打包 / 四处 API）通过即可做 |
| 3 | **接工具调用** `tools.<名字>(args)` → 公共调用流水线（4.10） | 依赖 2 |
| 4 | **嵌套调用发事件**（C75） | 依赖 3 |
| 5 | **上限与取消**（超时 / 输出 / 次数 / abort） | 依赖 2 |

⇒ **切片 1 可以现在就做**（不碰沙箱），可与探针并行；切片 2 等探针验证后开始。

⚠️ **2026-12-15 补**：还有一条交叉前置——**4.10 的工具系统地基**（隐藏注册 + 公共调用流水线 + 嵌套 id），它同时被切片 2/3/4 需要，排在它们前面。

### 4.10 工具系统要改什么（2026-12-15 补查）

> 起因：用户问「codemode 不止需要这些改造吧，tools 是不是也需要改造」。**不是逐把改 `execute`**（每个工具的 `execute(args, options)` 契约不变），改的是**工具怎么被登记、怎么被调用**。

1. **`ToolRegistry`：要能区分「可被脚本调」和「可给模型看」**（`lib/tools/index.ts:48-59`）。
   - 现在 `register()` 同时写调用表（`tools` Map）和模型可见列表（`view`），`liveDefinitions()` 直接返回 `view`。
   - codemode 档的工具必须 **脚本能调、模型看不见、`tool_search` 搜不到、`guidelines` / 提示词里不出现名字**（验收第 8 条）。
   - `annotationsOf()` 仍要能查到隐藏工具（审批不能漏）；`guidelines()` / 提示词只收可见的。
   - **2026-12-16 已拍 A**：注册表加「不进 `view` 的隐藏注册」（形态例如 `register(tool, { visible: false })`）——仍进可调用 `tools` Map，但不进模型可见列表；`liveDefinitions()` / `definitions()` / `guidelines()` 只暴露可见的，`execute()` / `annotationsOf()` 照样找得到。脚本可调用集合 = 注册表 `tools` 里除 `codemode` 自身外的全部，**不另存一份名单**。**配套硬闸门见下方决策 ⑩**。
2. **「调一次工具」的完整流水线要能被脚本复用**（最影响工期的一条）。
   - 审批+改写/拦截+错误包装+事件：引擎 `lib/agent/index.ts`（**红线**）的 `executeToolCall`（`:96-129`）与循环（`:276-353`）；审批实现 `app/api/chat/route.ts:287-343` 的 `handleToolApproval`（推送帧、挂 `toolApprovals` Map、发一次性凭据）。
   - 脚本里的工具调用（`tools.<名字>(args)`）必须走**同一条**审批（2.14 第 4 条「两条审批路径 = 最坏形态」）。干净做法是把「一次工具调用」抽成公共函数（pi 的 `runToolCall` 形态，见 2.13）——**会碰红线 `lib/agent/index.ts`**，按红线流程走 + 单独 commit。不想动内核就得在 pipeline 侧复制一份（不推荐，会出现两条审批路径）。
   - ⚠️ 2.15 说的「codemode 不强制改引擎」只解决了**工具列表**那一半（脚本调用不经过模型可见工具列表）；**审批 + 事件**仍在引擎循环里。
3. **结果转换（2026-12-16 拍 B：固定对象）**：脚本里 `await tools.<名字>(args)` 一律返回 **`{ text: string; details?: unknown; isError: boolean }`** —— `text` 是工具返回文字（多个文字块用换行拼）；`details` 原样带（各工具形状可不同、可缺省）；失败**不抛到脚本**，而是返回 `isError: true`（统一由公共调用流水线兜住），脚本自己检查。转换只在这一处公共适配层做，**各内置工具的 `execute` 返回结构不改**（内部现有的 `ToolResult` 已是统一的 `content` + `details`）。脚本自己的 `return` 不断言形状，只在 `codemode` description 里引导精简、结构化；流式（`onChunk`）与截断细节另行定。
4. **嵌套调用的事件与 ID（C75，必须同批；2026-12-16 已拍 A，见决策 ⑲）**：脚本里每次嵌套工具调用都要发事件（现在只有模型直接调用才发）；**复用现有事件** `tool_execution_start` / `tool_execution_end`（审批的 `tool_permission` 照旧），不新造事件类型。**子 id = 父 id + `#` + 调用序号**（`call_a#1`、`call_a#2`…）；事件多带可选字段 `parentToolCallId`（父调用的 id；顶层调用没有）。审批挂起表（`toolApprovals` 以 `call.id` 为键，`app/api/chat/route.ts:384`）与 `app/lib/trace-fold.ts` / 轨迹视图按子 id、父 id 走，能折叠展示；`AgentEvent` 联合（`lib/types.ts:176-227`）补可选父 id 字段。**嵌套调用只发事件、不进消息历史**；嵌套结果回到脚本仍是 `{ text, details?, isError }`。
5. **`mcp_connect` 的分流会泄漏**：`toolsForRequest` 的 `activateToolsOf` 现在**无条件**把 `generated.tools` 通过 `onActivate` 注册进模型可见列表（`lib/mcp/runtime/index.ts:281-304`；`lib/tools/mcp-connect/index.ts:37`）。三档之后，`codemode` 档 server 连上时不能走 `onActivate`（否则工具进模型清单，第 8 条破），要改成刷新脚本目录。
6. **配置面有两处写死两档**：`app/services/config/types.ts:14` 的 `exposure: "direct" | "deferred"`、`app/components/config-dialog/index.tsx:388` 的分支、`app/api/config/route.ts:65` 的透传；`lib/mcp/config/index.ts:41` 的 `IMPLEMENTED_EXPOSURES` + 校验文案 + 默认值（现在默认 `deferred`，`:477`）。加 `codemode` 要一起改，**并把默认值改成 `codemode`**（决策 ⑪）；三档都保留给用户显式选（配置弹窗的 exposure 说明按 2026-12-17 决策 ㉒ 整句删掉，客户界面不出现内部词）。
7. **观察页 / 只读接口（2026-12-16 已拍 A，见决策 ㉑）**：`prepareModelRequest` 是唯一装配点（`app/api/chat/_pipeline/request-view/index.ts:69`），隐藏工具不能出现在 `definitions()` / `/api/request` 的工具清单里；`toToolView` 的 `origin` 保持 builtin/mcp 两类（`:267-283`）；`codemode` 归 `origin: "mcp"` 且没有 server，界面显示「MCP · 宿主」（与 `tool_search` / `mcp_status` / `mcp_connect` 同类）；不新增 origin 类型、不改界面。
8. **检索**：`tool_search` 与脚本的 `searchTools` 目录必须分开（`tool_search` 排除 codemode 档），但共用检索实现；中文分词（`lib/mcp/search/index.ts:177-180`）现在把整段中文当一个 token，**修法见 2026-12-16 决策 ⑧**；**2026-12-16 拍 A：v1 索引只覆盖 name + description**，不补参数名 / 参数描述 / `$ref` 解析（拆进需求池 **C113**，见决策 ⑳）。
9. **激活标记能被 codemode 输出伪造（2026-12-15 补查；2026-12-16 已拍 B，见决策 ⑭）**：`lib/mcp/activation/index.ts:35-49` 扫的是**所有** `toolResult` 的文本；codemode 的结果也是一条 toolResult ⇒ 脚本输出 `[activated: 某工具名]`，下一次请求就会把 deferred 工具拉进模型可见列表（绕过 `tool_search`，行为会漂）。**修法（B）**：不再解析任何文本标记，只读 `toolName === "tool_search"` 结果的 `details.activated` 结构化数组（`lib/tools/tool-search/index.ts:196-203` 已产出），并补一条"其他工具输出同样文本不生效"的反证用例。
10. **系统提示词里的 MCP 节写死了 `tool_search` 一条路**（`lib/mcp/prompt/index.ts:71-73`： "下面这些 server 的工具不在工具列表里。要用的时候先 `tool_search`…"）。加 codemode 档后这句对 codemode 档 server 不成立 —— 它的工具**不进 `tool_search` 索引**，要在脚本里用 `api(...)` / `searchTools` 查工具、再用 `tools.<名字>(args)` 调。要改：
    - **2026-12-16 拍 A：按档分组** —— `deferred` 组写清「先用 `tool_search` 搜到并激活，之后直接调」；`codemode` 组写清「只能在 codemode 脚本里调：先 `api()` / `searchTools()` 查，再 `tools.<名字>(args)`」；`direct` 组写清「工具已在工具列表里，直接调，不用搜」。每组下只列该档的 `- server · 描述` 行；
    - 让模型**知道 codemode 这个方法存在** —— `codemode` 工具自己的 description 要写明「脚本里 `api(...)` / `searchTools(query)` 查工具名和参数、`tools.<名字>(args)` 调」；
    - 服务器名 + 一行描述仍在（`McpPromptServer` 只有 `name` / `enabled` / `description`，`:32-49`），它不随连接状态变（`:6-12` 的理由仍成立）；
    - 脚本的 `searchTools` 也应支持「按 server 列出全部工具」（对齐 `tool_search` 的 `server` 参数），模型看到 server 名就能列出工具，不依赖查询词语言。
11. **模型怎么知道「有哪些工具、参数长什么样」（2026-12-15 补查，直接来自用户的追问）**：4.3 写了「description 不塞工具清单」、4.8 写了「TS 声明渲染不做」——那模型生成脚本时就**不知道** codemode 档工具的名字与参数。这是设计里没填的一格。三种做法：
    - **pi 1.0（旧）**：`renderDeclarations` 把 JSON Schema 渲染成 TypeScript 声明塞进 codemode 工具的 description（见 2.7）；
    - **pi 1.10（现行）**：codemode 工具 description 固定（只讲脚本怎么写）；工具**激活时**往系统提示词加一节 `codemode`（`coding-agent/src/extensions/codemode/index.ts:55-73`），按 token 预算列命名空间 / 工具名 / 声明（`createCodemodeSection`，`tool.ts:166-203`）；脚本内 `ALL_TOOLS` / `api()` / `searchTools()` / `describeTool()` 也带声明（`execute.ts:562-566`）；
      ⚠️ **默认设置是 `codemode: { mode: "on", inlineBudget: 0 }`**（`coding-agent/src/core/settings-defaults.ts`）⇒ 默认提示词节里**不内联声明**，只有工具名 / 命名空间行；完整签名靠脚本里 `api()` 看（`CODEMODE_DESCRIPTION` 原话：「Before first use, `return await api(...)` shows APIs」）。
    - **只有脚本内发现（最省）**：提示词只列 server 名+一行描述；模型先跑一小段脚本调 `searchTools` / `describeTool` 把参数打出来，下一轮再写真正的调用（多一轮往返）。
    ⚠️ 中间的 pi 1.10 做法与**验收第 8 条「提示词里不出现 codemode 档的工具名」冲突**（它会在 `codemode` 节里列出工具名与声明）——要么改验收第 8 条的措辞（从「不出现工具名」改成「不进工具列表 / `tool_search` 索引」），要么选「只靠脚本内发现」。

**2026-12-15 决策（用户）**：

- ① **抽公共调用流水线**（动红线 `lib/agent/index.ts`，按红线流程走；**不**在 pipeline 复制）。
- ② **脚本可调用集合** = 注册表里所有可调用工具，**含 `tool_search`**；只排除 `codemode` 自身（自己调自己 = 递归）。用户原话：「tool_search 为啥排除，感觉都可以纳入进去」。
  - ⚠️ 纳入 `tool_search` 的已知效果：脚本调用它会让 deferred 工具进模型可见列表（与模型直调相同，视为允许）；但 **4.10 第 9 条的激活标记伪造必须修**，否则任意脚本输出都能做这件事。
- ③ **codemode 工具注册时机**：只要配置里存在任意 `exposure: "codemode"` 的 server 就注册（连接中 / 失败也注册）；没有就不注册。`mcp_connect` 按 exposure 分流（4.10 第 5 条）。
- ④ **中文召回（2026-12-16 拍）**：选 **方案 A**（详见下方 ⑧）。
- 其余仍待定项见 §六。
- ⑤ **模型怎么知道工具（2026-12-16 拍）**：选 **A** —— 照 pi 1.10 默认：codemode 工具 description 固定；系统提示词的 `codemode` 节只列命名空间名（带 server 描述），**默认不内联工具声明**；具体工具名与参数由模型在脚本里 `return await api("weather")` / `searchTools` 查。v1 不做 B（预算内联）也不做 C（全塞 description）。
  - ⚠️ **压缩的影响（2026-12-16 补）**：`api()` 查到的签名住在某条 `codemode` 的 toolResult 文本里；压缩时旧消息被摘要替代、toolResult 进摘要模型前还会被截到 2000 字符（`lib/summarize/index.ts` 的 `TOOL_RESULT_MAX_CHARS`）⇒ **签名知识可能被压掉**。但系统提示词的 `codemode` 节每次请求从当前配置重建，模型重调一次 `api("weather")` 就能拿回来，**能力不丢、只多一轮**。对比：`deferred` 档的激活标记住在 toolResult 文本里，压缩吃掉后工具会从模型工具列表消失，要重新 `tool_search`（`lib/mcp/activation/index.ts` 已知限制），两者行为不同。
  - **压缩模板不动的决定（2026-12-16）**：用户判「加不加都行，不加也能用」⇒ v1 不改摘要模板（不加 MCP 工具签名那一节），压缩后重查一次 `api()`；将来真嫌麻烦再加 `Known MCP Tools` 节。
- ⑥ **脚本调用形态（2026-12-16 拍）**：选**方案 1（pi 风格）** —— 脚本里用 `await tools.<名字>(args)` 调所有可调用工具（内置工具与 MCP 工具同一写法；非法标识符按 pi 的做法转成 `_`，也支持 `tools["原始名"]`）；不用 `callTool(name, args)`。用户原话：「方案1 整齐一点」。
- ⑦ **脚本发现/输出辅助（2026-12-16 拍）**：选**方案 A（pi 风格最小集）** —— 脚本除 `tools.<名字>(args)` 外提供 `api(...)`（命名空间 / 工具签名 / 搜索）、`searchTools(query, { limit?, server? })`、`text(...)`、`return`；v1 **不做** `describeTool` / `describeNamespace` / `ALL_TOOLS` / `store` / `load` / `image` / `exit` / `models`。未做项已按用户要求拆进 `PLAN.md` 需求池：**C107–C111**。
- ⑧ **中文召回（2026-12-16 拍）**：选 **方案 A** —— 修中文分词（用 `Intl.Segmenter`，按语言规则把连续中文切成词；现状 `lib/mcp/search/index.ts:177-180` 把整段中文当一个 token），让**中文描述的工具**能被中文查询搜到；**不承诺**中文查询直接命中纯英文描述 —— 不加中英词典（如 天气→weather）、不做翻译或语义检索。跨语言靠提示词引导兜底：告诉模型可以把需求翻成英文关键词再搜，或按 server 列举全部工具（`tool_search` / `searchTools` 都支持 `server` 参数；见 4.10 第 10 条）。**"中文提问" ≠ "搜索词必须是中文"**：模型夹在中间，可以翻成英文再搜。
  - **验收（取代 §六 6 的旧判据）**：(a) 中文描述的工具用中文词能搜到（分词用例）；(b) 用户中文提问时，模型按提示词用英文关键词或按 server 列举能找到纯英文描述的工具（端到端）。**不写**「中文 query 必须直接命中英文描述」的用例。
- ⑨ **时钟模型（2026-12-16 拍 B）**：**脚本超时是脚本的，审批超时是审批的**。脚本的 `timeoutMs` 是**计算预算**——只累计在 QuickJS 里执行的时间；等审批、等工具返回不计入。审批倒计时归审批自己的 5 小时（`APPROVAL_TIMEOUT_MS`），工具等待归工具自己的超时。用户原话：「脚本超时是脚本 审批时间是审批的 用户隔了五分钟再审批 你总不能只能说人家超时吧」。**run 级取消**另算：停止按钮的 AbortSignal 立即终止整个脚本（杀 worker），同时清理挂起的审批和未返回的嵌套工具调用，不留悬空。
- ⑩ **隐藏工具的硬闸门（2026-12-16 拍）**：选**加**。**模型顶层 `tool_call` 只允许调用当前可见清单（`view`）里的工具**；对隐藏工具（codemode 档等）直接发起的顶层调用要拒绝，返回 `isError`（说明这把工具只能通过 codemode 调用）；脚本内 `tools.<名字>(args)` 仍可调隐藏工具（只要求在注册表里）。**为什么要加**：引擎 `executeToolCall` 只查注册表 `tools` 表、不看 `view`（`lib/agent/index.ts:105-108`；`lib/tools/index.ts:113-117`），只隐藏不拦的话，模型从 `api()` / `searchTools` 知道名字后直接发 `tool_call` 照样能执行——「只能通过 codemode」只是提示词约定。检查放在已决定抽取的公共调用流水线里（按调用来源区分：模型直调 / 脚本嵌套），随红线改动一起走红线流程。用户原话：「加上这个闸门……」。
  - **用户指出的设计收益（2026-12-16）**：codemode 档工具只有这一条入口 ⇒ 可以针对性加安全防护（限额、审计、审批策略）；也能在出处上与内置工具区分开。v1 具体采用哪些额外防护待定，不在本拍内自行加。
- ⑪ **默认 exposure 与档位保留（2026-12-16 拍）**：**默认档从 `deferred` 改成 `codemode`**（对齐 pi）；**`direct` / `deferred` 保留**，作为用户按 server 显式配置的 opt-in 档 —— 保留 pi 那样的灵活性。用户原话：「加上吧 我感觉pi的这个做法更灵活一些 也得给客户一定的灵活性」。即：`direct` ⇒ 直接平铺进模型工具列表；`deferred` ⇒ 先 `tool_search` 激活、后直接调；`codemode`（默认）⇒ 永远不进模型清单，只能脚本调。⚠️ 旧配置没写 `exposure` 的 server 会从原来的 `deferred` 变成 `codemode`（破坏性变更）；要保留旧行为请显式写 `"exposure": "deferred"`。
- ⑫ **工具名（2026-12-16 拍）**：模型看到的这把工具叫 **`codemode`**（对齐 pi），不用 `execute`。用户原话：「codemode」。
- ⑬ **逐工具 `exposure` 覆盖（2026-12-16 拍）**：v1 只做 **server 级** `exposure`（三档都保留）；同一台 server 内个别工具换档的 `toolExposure` v1 **不做**，按用户「按照你的建议」拆进需求池 **C112**（触发：真出现「同一台 server 想混搭档位」时）。
- ⑭ **激活标记防伪造（2026-12-16 拍 B）**：重放激活状态时**不再解析任何文本标记**；只读 `toolName === "tool_search"` 的 toolResult 里的结构化字段 `details.activated` 数组（`lib/tools/tool-search/index.ts:196-203` 已产出）。其他工具（含 codemode）输出 `[activated: …]` 文本一律不生效；补反证用例。用户原话：「B」。
- ⑮ **系统提示词 MCP 节按档引导（2026-12-16 拍 A）**：按 `exposure` 分三组写——`deferred` 组「先用 `tool_search` 搜到并激活，之后直接调」；`codemode` 组「只能在 codemode 脚本里调：先 `api()` / `searchTools()` 查，再 `tools.<名字>(args)`」；`direct` 组「工具已在工具列表里，直接调，不用搜」。每组下只列该档的 server（名字 + 描述）。不再写死一条 `tool_search` 路线。用户原话：「A方案吧」。
- ⑯ **脚本看到的工具结果（2026-12-16 拍 B：固定对象）**：`await tools.<名字>(args)` 一律返回固定对象 **`{ text: string; details?: unknown; isError: boolean }`**。**内置工具的返回结构不动**——内部 `ToolResult` 已经是统一的 `{ content: TextContent[]; details?: unknown }`；脚本看到的是公共适配层的投影（`content` 拼成 `text`，异常转 `isError`），不用逐个改内置工具。**失败不抛进脚本**，按 `isError: true` 返回，脚本自己检查。`codemode` 的 description 加引导：脚本最后尽量 `return` 精简、结构化的结果（不强制）。用户原话：「我也理解成 脚本是随机的但是我们需要他返回的结构是固定的」「内部先统一 然后再codemode的描述加上引导词」。⚠️ 固定的只是外层三个字段：`details` 的**内容形状**各工具不同（如 `find` 的 `hits`、`read_file` 的 `path`）。
- ⑰ **上下文里的脚本（2026-12-16 拍）**：**v1 不过滤**——codemode 的脚本和所有工具调用的参数一视同仁：未压缩时留在模型上下文里；压缩时随通用摘要规则离开（我们的摘要序列化只留工具名 + 参数键名）。不新增 codemode 专属的历史改写逻辑。用户原话：「不过滤吧 咱们上下文还是蛮充足的」。
- ⑱ **`exposure` 的适用范围（2026-12-16 拍 A）**：**v1 `exposure` 只用于 MCP server 配置**；内置工具（`read_file` / `bash` / …）永远可见、可直接调（脚本里也能调）。底层 `ToolRegistry` 的「可见 / 隐藏注册」机制本身是通用的，将来想让内置工具也带档位不用重写，但 v1 不提供内置工具的 exposure 配置，也不承诺这种用法。用户原话：「A」。
- ⑲ **嵌套调用的 ID 与轨迹（2026-12-16 拍 A）**：**复用现有工具事件**（`tool_execution_start` / `tool_execution_end`，审批 `tool_permission` 照旧），不新增事件类型。子 id = 父 id + `#` + 调用序号（`call_a#1`、`call_a#2`…）；事件多带可选 `parentToolCallId`（顶层调用没有）。审批挂起表 / 轨迹折叠 / 前端按父子关系走，能展开折叠看每次的名字、参数、成败、耗时。**嵌套调用只发事件、不进消息历史**（模型上下文里只有 codemode 的最终结果）；结果回脚本仍是 `{ text, details?, isError }`，审批 / 错误包装 / 重写拦截走公共流水线。用户原话：「A」。
- ⑳ **检索索引覆盖范围（2026-12-16 拍 A）**：v1 只索引**工具名 + 描述**；不索引参数名 / 参数描述，不解析 `$ref`（JSON Schema 里“引用别处定义”的写法）。模型仍可按 server 列举（`searchTools(query, { server })` / `api("server")`）看完整工具与参数。参数级检索拆进 `PLAN.md` 需求池 **C113**（pi 1.1→1.7 修过 `$ref` 属性名搜不到，2.12 的坑）。用户原话：「按照你的建议」。
- ㉑ **观察页里 codemode 的来源标签（2026-12-16 拍 A）**：观察页（「请求」面板）只展示模型实际可见的工具；codemode 档的隐藏工具**不出现**在工具清单里。`codemode` 这把工具标成 **MCP · 宿主**（底层 `origin: "mcp"`、没有 server ⇒ 界面显示「MCP · 宿主」，与 `tool_search` / `mcp_status` / `mcp_connect` 同类）；不新增 origin 类型、不改界面。用户原话：「A」。
- ㉒ **配置弹窗不向客户展示 exposure 说明（2026-12-17 拍 B）**：客户很多不会编程；每行 server 只显示名字、描述、命令/地址（+ 测试按钮、开关），**不再显示 `direct` / `deferred` / `codemode` / `tool_search` / `工具列表` 这类内部词**。原始配置值仍可在 `mcp.json` 查。用户先选 A（人话版），看 demo 后改选 B（整句删）。

### 4.11 成本重估（2026-12-15，粗估）

| 块 | 人日 |
|---|---|
| 沙箱执行器（quickjs-wasi 薄壳 + worker + 限额 + 测试） | 2–3 |
| 工具系统：隐藏注册 + 公共调用流水线（含红线流程）+ C75 事件 | 2–4 |
| exposure 三档 + runtime/config/界面 + 检索与中文分词 | 1.5–2.5 |
| 验收、真机、文档收口 | 1–2 |
| **合计** | **约 7–11 人日** |

> 之前 2.16 记的 5–8 人日是少算了工具系统这一块；**这是预研粗估、不是承诺**，实施中按实测调整。

## 五、验收（行为级 · 不绑实现）

> 写成"行为"而不是"接口"：换沙箱实现不该换验收（平台范围 v1 = Windows + Node，见 2.16）。

1. 配 3 台 server（1 `direct` / 1 `deferred` / 1 `codemode`）⇒ 模型可见工具里：`direct` 的平铺、**`codemode` 的工具一个都不出现**、`tool_search` 索引里**只有 `deferred` 那台**
2. 模型调用 codemode 工具跑一段脚本 ⇒ 脚本里 `searchTools("weather")` 能拿到 `codemode` 档 server 的工具
3. 脚本里 `await tools.<名字>(args)` ⇒ **真的执行**（不是假成功），返回值回到脚本
4. 脚本里调一个声明 `destructiveHint: true` 的工具 ⇒ **弹审批**（走同一条路径，不是绕开）
5. 轨迹里能看到脚本内部**每一次**嵌套工具调用（名字 + 成败 + 耗时）
6. 死循环脚本 ⇒ 计算预算超时被停；输出超上限 ⇒ 截断且有明确提示（不许静默）
7. run 级取消（停止按钮）⇒ 脚本立即停，挂起的审批和未返回的嵌套调用一并清理，不留悬空
8. 提示词里**不出现** codemode 档的工具名（出现就等于泄露了"被隐藏"的那一档）
9. 脚本里访问 `require` / `process` / `fetch` / `fs` ⇒ **拿不到或报错**（隔离性有专门用例，不能只靠"没报错"）
10. 中文召回（方案 A）：中文描述的工具能被中文搜索词命中；中文提问时模型能用英文关键词或按 server 列举找到纯英文描述的工具（不要求中文词直接命中英文描述）。
11. 审批等待不算脚本超时：脚本超时 30 秒，审批弹窗等了 5 分钟才点允许 ⇒ 脚本继续执行；审批自己按审批超时处理。
12. 隐藏工具硬闸门：模型直接发 `tool_call` 调 codemode 档的隐藏工具 ⇒ **不执行**，返回 `isError` 并说明只能通过 codemode 调用；同一把工具在 codemode 脚本里用 `tools.<名字>(args)` 调用 ⇒ 照常执行（审批不变）。
13. 默认 exposure：没写 `exposure` 的 server 按 `codemode`（工具不进模型可见列表 / 不进 `tool_search` 索引，只能脚本调）；显式写 `deferred` / `direct` 的 server 分别按「搜到激活后直调」/「直接平铺」走 —— 三档都保留。
14. 激活标记防伪造（方案 B）：codemode 脚本输出 `[activated: 某个 deferred 工具名]` ⇒ 下一轮该工具**仍不出现**；正常 `tool_search` 结果里的 `details.activated` ⇒ 照常激活。
15. 提示词按 exposure 分组（方案 A）：三组各自写清怎么用（`direct` 直接调；`deferred` 先 `tool_search`；`codemode` 脚本里 `api()` / `searchTools()` 查 + `tools.<名字>` 调）；每组下列出属于该档的 server，不把 `codemode` 档 server 说成要走 `tool_search`。
16. 脚本拿到的工具结果固定为 `{ text, details?, isError }`：成功时 `isError: false`、`text` 为工具文字；工具失败时脚本收到 `isError: true`（不抛到脚本）；`details` 保留工具给的结构化数据（可选）。内置工具逐个不改返回结构。
17. 上下文不特殊处理脚本：未压缩时下一轮请求里仍能看到上一轮的 codemode 脚本（与 bash 等工具调用参数一样）；压缩后由已有摘要规则替代旧消息，无 codemode 专属过滤。
18. `exposure` 只作用于 MCP：内置工具（如 `read_file` / `bash`）始终出现在模型工具列表里、可直接调；没有内置工具的 exposure 配置项。
19. 嵌套调用的轨迹（方案 A）：脚本里每调一次工具 ⇒ 轨迹里出现对应 `tool_execution_start` / `tool_execution_end` 事件，子 id 形如 `call_a#1`、`call_a#2`，带 `parentToolCallId = call_a`；轨迹视图能按父子关系展开折叠，显示名字、成败、耗时。这些嵌套调用**不进消息历史**（模型上下文中没有中间调用）。
20. 检索索引只覆盖工具名 + 描述（v1）：按参数名 / 参数描述搜不保证命中（例：`city` 只在参数里 ⇒ 搜不到）；仍可用 `server` 列举或 `api()` 看完整参数（这是已拍范围，不是回归）。
21. 观察页的 `codemode` 工具标为「MCP · 宿主」；codemode 档的隐藏 MCP 工具不出现在工具清单里。
22. 配置弹窗不出现 exposure 档位说明或内部词（`direct` / `deferred` / `codemode` / `tool_search` / `工具列表`）：server 行只显示名称、描述、命令/地址、测试按钮和开关。
23. 会话转录里 `codemode` 的工具行用花括号（Braces）类别图标；回合摘要说「执行了 N 段脚本」，不再落到 `other` 的圆点 / 「调了 N 个工具」。

**真机**：
1. 用真实 server（weather）跑一次"批量查 N 个城市天气"的脚本，一次调用完成
2. 轨迹能复盘（教学演示用）
3. 数据根恢复原样、无残留子进程

**回归**：显式配成 `direct` 与 `deferred` 的两档行为不变；C86 的 A1 用例全绿。默认档由 `deferred` 改成 `codemode` 是已拍变更（不是回归）。

## 六、⚠️ 缺什么才能定案

1. **沙箱怎么做** —— **2026-12-15 已拍 C 方案**（2.16：只依赖 `quickjs-wasi`，自己写薄执行器；Windows + Node）；剩下的是探针验证（Next 打包 / 四处 API / 启动开销），**不是选型**。
2. **我们只做 `deferred` + `tool_search`，不做 codemode 行不行** —— 2.15 已答：**codemode 要做**；此问不再阻塞定案。
3. **`exposure` 是我们的通用概念，还是 MCP 专属概念。**（**2026-12-16 已拍 A**，见 4.10 决策 ⑱）：v1 只用于 MCP server 配置；内置工具永远可见、可直接调。pi 把它做成 `ToolDefinition` 上的通用字段（本地工具也能标 `deferred`）；我们底层注册表保留通用的可见 / 隐藏机制，但 v1 不提供内置工具的 exposure 配置。
4. **和 `C1`（MCP 接入）的边界**：哪些属于"接入"（连接 / 认证 / 协议），哪些属于"暴露策略"（等级 / 检索 / 命名）。**结论是 `exposure` 属于 C1 的配置面** —— 所以 C69 不是 C1 之后的优化，是 C1 的设计输入。
5. **量级要以谁的数为准**：我们自己的 614 字节/把只是本地 14 把的平均，MCP 的 schema 更啰嗦。要真数得先接一台真的 server 量一次。
6. ⭐ **中文召回（2026-12-16 已拍方案 A）**：只修分词（`Intl.Segmenter`，让中文描述能被中文搜到）+ 提示词引导模型用英文关键词或按 server 列举；**不承诺**中文 query 直接命中纯英文描述，不加中英词典、不做翻译/语义检索。旧判据「用中文提问，必须能搜到名字是英文的工具」已拆成两条：中文描述可被中文搜索命中；中文提问端到端能找到工具。细节与验收见 4.10 决策 ⑧、§五 第 10 条。

7. **脚本 API 的最终形状**（2026-12-04 新增；**2026-12-16 已拍**）：调用形态选 pi 风格 `tools.<名字>(args)`，不用 `callTool`（4.10 决策 ⑥）；发现/输出辅助选方案 A：`api(...)` / `searchTools(query, { limit?, server? })` / `text(...)` / `return`（决策 ⑦）；模型看到的工具名拍为 **`codemode`**（决策 ⑫）。
8. **`exposure` 的配置语法**（2026-12-04 新增；**2026-12-16 已拍**）：v1 只做 **server 级** `"exposure": "direct" | "deferred" | "codemode"`（默认 `codemode`），与 C1 现有配置（`loadMcpConfig`）同一处。逐工具的 `toolExposure` 覆盖 **v1 不做**（用户 2026-12-16 按建议选 A），拆进 `PLAN.md` 需求池 **C112**；pi 的形态留作备忘（精确名字 / `*` 通配、精确优先）。
9. **与 C86 的 A1 / B 方案的关系**（2026-12-04 已答）：**codemode 不强制 B** —— 脚本调用不经过模型可见的工具列表，所以引擎的静态 `tools` v1 不用改。A1 与 codemode 正交，互不阻碍（见 2.15）。
10. **超时 / 输出 / 调用次数的具体数字**（2026-12-04 新增）：等 2.16 探针给出 `quickjs-wasi` 的启动开销 / 内存实测后再拍。
11. **中文召回必须在 codemode 之前或同时修**（2026-12-04 加粗；修法 2026-12-16 已拍方案 A，见 4.10 决策 ⑧）：`tool_search` 现在是 ASCII 分词 ⇒ 中文描述的工具也搜不到（我们自己的兜底文案就写着"换成英文关键词"）。`codemode` 的 `searchTools` 用的是同一套索引 ⇒ 不修的话 **deferred 与 codemode 两条路一起踩**。
12. **工具系统地基**（2026-12-15 新增；**2026-12-16 已拍**）：审批/事件走「抽公共流水线（动红线）」——用户选**抽**，不复制（见 4.10 决策）；隐藏注册选 A（注册表加「不进 `view`」的隐藏注册，仍进可调用表），并加硬闸门（模型顶层 `tool_call` 只准调可见清单里的工具，隐藏工具只能经 codemode 脚本调）——见 4.10 决策 ⑩。
13. **脚本可调用集合的范围**（2026-12-15 新增，**当日已拍**）：**所有已注册工具，含 `tool_search`**；只排除 `codemode` 自身（用户：「tool_search 感觉都可以纳入进去」）；交互类工具的等待由 §六 14 的时钟模型兜住（2026-12-16 已拍 B）。pi 的 `getCodemodeCallableTools` 是「除 codemode 自身外全部」（`coding-agent/src/extensions/codemode/tool.ts:161-164`）。
14. **人工审批等待 vs 脚本超时**（2026-12-15 新增；**2026-12-16 已拍方案 B**，见 4.10 决策 ⑨）：脚本超时只算 QuickJS 里的计算时间；等审批、等工具返回不计入，审批归审批自己的 5 小时（`APPROVAL_TIMEOUT_MS`，`route.ts:285`）、工具等待归工具自己的超时；run 级取消立即停脚本并清理挂起的审批/未返回嵌套调用。
15. **中途接入的 codemode server**（2026-12-15 新增，**当日已拍**）：按推荐——配置里存在任意 `exposure: "codemode"` 的 server 就注册 codemode 工具（连接中 / 失败也注册）；`mcp_connect` 按 exposure 分流（4.10 第 5 条）。
16. **配置默认值与界面**（2026-12-15 新增；**2026-12-16 已拍**，见 4.10 决策 ⑪）：默认 exposure 改成 **`codemode`**（对齐 pi）；`direct` / `deferred` 保留为显式 opt-in（用户：「pi 更灵活，也得给客户一定灵活性」）。旧配置没写 exposure 的会从 `deferred` 变 `codemode`（破坏性变更），要保留旧行为需显式写 `"exposure": "deferred"`。配置弹窗**不显示 exposure 档位说明**（2026-12-17 决策 ㉒：客户多不会编程；server 行只留名称、描述、命令/地址）；原始值在 `mcp.json` 里可查。
17. **嵌套调用的 ID 与轨迹**（2026-12-15 新增；**2026-12-16 已拍方案 A**，见 4.10 决策 ⑲）：复用现有工具事件 + 可选 `parentToolCallId`，子 id = 父 id + `#` + 序号；`AgentEvent`、`trace-fold.ts` 与轨迹视图支持父子折叠；只发事件不进消息历史（C75）。
18. **工具结果到脚本的转换**（2026-12-15 新增；**2026-12-16 已拍 B**，见 4.10 决策 ⑯）：固定对象 `{ text, details?, isError }`（4.10 第 3 条）；内置工具返回结构不改，由中央适配层投影；工具失败返回 `isError: true` 而不抛进脚本；脚本自己的 `return` 仅在 description 引导精简结构化（不强制）。`onChunk` 流式与大输出截断细节留待实现前定。
19. **观察页与 `/api/request`**（2026-12-15 新增；**2026-12-16 已拍方案 A**，见 4.10 决策 ㉑）：隐藏工具不出现在工具清单；`codemode` 工具标为「MCP · 宿主」（`origin: "mcp"`、无 server，与 `tool_search` 等同类）；不新增 origin 类型。
20. **检索细节**（2026-12-15 新增；**2026-12-16 已拍 A**，见 4.10 决策 ⑳）：v1 索引只覆盖 name + description，不覆盖参数名 / 参数描述 / `$ref`（拆进需求池 **C113**）；中文分词按 4.10 决策 ⑧ 用 `Intl.Segmenter`，用例按方案 A 写（中文查中文描述；中文提问经英文关键词 / 按 server 列举命中）—— **不写**「中文查英文工具名」的用例。
21. **激活标记防伪造**（2026-12-15 新增；**2026-12-16 已拍方案 B**，见 4.10 决策 ⑭）：重放不再读文本标记，只读 `tool_search` 结果的 `details.activated`；其他工具（含 codemode）打印 `[activated: …]` 不生效。
22. **系统提示词 MCP 节的发现路径要按档引导**（2026-12-15 新增；**2026-12-16 已拍方案 A**，见 4.10 决策 ⑮）：按 `exposure` 分三组写（`direct` 直接调 / `deferred` 先 `tool_search` / `codemode` 脚本里 `api()` / `searchTools()` 查 + `tools.<名字>` 调），每组列该档 server；`codemode` 工具的 description 也要写清这个方法存在。
23. **模型怎么知道工具名与参数**（2026-12-15 新增，见 4.10 第 11 条；**2026-12-16 已拍 A**）：照 pi 1.10 默认——提示词只列命名空间，参数靠脚本里 `api()` / `searchTools` 查；验收第 8 条可以保留。压缩后签名可能丢，但命名空间节每次重建、重查一次即可。

## 七、决策分工备忘（2026-12-17 回顾）

> 用户要求先记下这轮回顾；具体的实施复盘等功能做完再写。

**结论**：这轮讨论有意义，但约 2/3 的决策属于**技术默认**，不该逐条占用用户；真正需要人的是投入、兼容、安全底线、对外承诺、范围优先与验收签字。技术默认由 AI 依据源码 / 原则决定并写进详案，用户有异议再改。

- **必须人拍的（已拍）**：做 codemode 与投入 7–11 人日；沙箱走 C 方案（只依赖 `quickjs-wasi` 3.6.2、自写薄执行器、v1 只 Windows + Node）；三档保留 + 默认 `codemode`（旧配置行为改变）；硬闸门 + 隐藏工具只经 codemode；范围裁剪（C107–C113 入池）；对外承诺（中文召回方案 A、返回固定对象等验收范围）；是否跑探针。
- **AI 可自定的（已按推荐落盘）**：公共流水线、隐藏注册形状、工具名 `codemode`、脚本 API 最小集、时钟模型 B、激活标记防伪造 B、提示词按档分组、嵌套轨迹复用事件、固定返回对象适配层、索引只覆盖名字 + 描述、观察页把 `codemode` 标「MCP · 宿主」等。
- **用户高质量介入（靠质疑，不靠选 A/B）**：
  1. 「按我们的注册方式，其实 AI 是可以直接调用的吧」→ 发现执行层不看可见清单 → 补上硬闸门（模型顶层调用只准用可见清单里的工具）。
  2. 「codemode 的价值不是省上下文吗，pi 也不过滤吗」→ 查证 pi 默认也不过滤、我们的压缩已只留参数键名 → 不做 codemode 专属过滤。
  3. 「所有 MCP 都是额外风险 / direct 像个高优先级口子」→ 安全 vs 灵活性放上台面；最终默认 `codemode` + 保留显式 `direct` / `deferred`。
  4. 「tool_search 为啥排除」「现在不做不代表没用」→ 脚本可调用集合纳入 `tool_search`、C107–C113 入池。
  5. 「脚本是随机的，但需要它返回的结构是固定的」→ 固定返回对象 + 描述里的引导。
- **流程教训**：AI 曾把「AI 不能直接调隐藏工具」「不必过滤脚本」说过头，都是用户追问后才查源码 / 走查代码纠正。以后技术断言先自查、能给依据再讲；技术默认直接定稿并告知，只把真正取舍带给用户。

## 八、实施记录

### 2026-12-17 · 开工

- 记录复盘与分工（见七）；`C69` 从 `7.3.4` 搬到 `7.3.1`（`node scripts/plan-move.mjs C69 --to doing --write`）；从 `main` 拉分支 **`feat/c69-codemode`**。
- **第一刀：`ToolRegistry` 隐藏注册（4.10 第 1 条的前半）**：`register(tool, { visible: false })` 仍写可调用的 `tools` 表（`execute` / `annotationsOf` 读得到），但不进 `view`；`definitions()` / `liveDefinitions()` 不列它；`guidelines()` 只收可见工具；同名工具可在隐藏 ↔ 可见间切换（不会出现两份）。单测 3 条（`lib/tools/index.test.ts` 19 passed）、`tsc --noEmit`、ESLint 通过。
- **第二刀：exposure 三档（后端）**：`lib/mcp/config` 接受 `codemode`、默认改 `codemode`（显式 `direct` / `deferred` 保留为 opt-in）；`lib/mcp/runtime` 把 `codemode` 档工具排除出模型清单和 `tool_search`，暂以 problem 明确说「脚本执行器还没实现（C69 后续切片）」；`mcp_connect` 对 `codemode` 档不再走可见激活；`app/services/config/types.ts` 的 exposure 联合类型加上 `codemode`。全量单测 **1439 passed / 2 skipped**、`tsc --noEmit`、ESLint 通过。
- **第三刀：提示词按 exposure 分组（4.10 决策 ⑮ / 第 10 条）**：`McpServerReadout` 增加 `exposure`（来自配置，不是连接状态）；`lib/mcp/prompt` 按 `direct` / `deferred` / `codemode` 三组渲染，每组带一句调用引导（direct 直接调；deferred 先 `tool_search`；codemode 脚本里 `api()` / `searchTools()` 查 + `tools.<名字>(args)` 调），每组只列该档 server；页脚 `mcp_status` 与「描述来自外部 server」两句在整节 4096 上限内也保留。新增分组单测 2 条，全量单测 **1441 passed / 2 skipped**、`tsc --noEmit`、ESLint 通过。
- **第四刀：配置弹窗去掉 exposure 档位说明（2026-12-17 拍 B）**：按 AGENTS 11.8 先读 `frontend-design`、token 与现有组件，产出静态 demo `workspace/prototype-codemode-exposure-label.html`；用户先选 A（人话版）后看 demo 改选 B（「用户很多都是不会编程的」）——删掉 `app/components/config-dialog/index.tsx` 里的档位说明 `span`，server 行只留名称、描述、命令/地址；不动布局、按钮、开关与后端配置。全量单测 **1441 passed / 2 skipped**、`tsc --noEmit`、ESLint 通过。
- **第五刀：codemode 的会话图标（2026-12-17）**：`toolCategoryOf` 改为表驱动（新增 `code` 不超 ESLint 圈复杂度 15）；`ToolCategory` / `CATEGORY_ORDER` 加 `code`；`tool-row.tsx` 的 `CATEGORY_ICON.code = BracesIcon`；`process-group.tsx` 摘要加「执行了 N 段脚本」。`BracesIcon` 走 `app/components/ui/icons/index.tsx` 唯一出口（`npm pack lucide-static@1.75.0` 里的 `icons/braces.svg`，ISC 署名沿用文件头，未装 `lucide-react`）；icons 测试表补 `BracesIcon`，transcript 测试补 `codemode → code`。demo 见 `workspace/prototype-codemode-icon.html`。全量单测 **1442 passed / 2 skipped**、`tsc --noEmit`、ESLint、`check-icons` 通过。
- 第一刀已提交 `cc84109`；第二刀已提交 `a96e822`；第三刀已提交 `d625b21`；第四刀已提交 `612155d`；第五刀已提交 `a1c2f68`。

### 2026-12-17 · 探针 P1–P3 通过

- 装好钉死版本的依赖：`package.json` / `pnpm-lock.yaml` 增加 **`quickjs-wasi: 3.6.2`**（用本地 pnpm 10.34.4 安装；首次 `pnpm add` 卡在连 npm registry 的元数据请求，改 `--offline --ignore-scripts` 后完成）。没有装 `@earendil-works/pi-codemode`，也没有装任何扩展。
- 按 2.16 的三个问题跑了临时探针（P1 生产构建 + `next start` 实调；P2 创建 / 内存 / 中断 / 异步宿主；P3 worker 启动与内存），细节和读数写进 **2.17**。**三条都通过**：Next 生产构建可以起 worker 加载 QuickJS；`memoryLimit`、中断、异步宿主函数都可用；worker 启动约 40ms、每个 worker 约 13MB RSS。
- 同时确认了两个实现约束：用户脚本要包成 `(async () => { ... })()`（顶层 `return` 非法）；`memoryLimit` 触发后 VM 虽可重用但余量很小（8MiB 上限时只剩约 200KB）。
- 探针文件都写在仓库外 / 隔离副本，读数落盘后已删除；不提交这些临时文件。
- 下一步（切片 2）：写 `lib/codemode/` 薄执行器（worker + QuickJS 生命周期、最小脚本环境 `searchTools` / `api` / `text` / `tools.*` 的宿主桥、限额、取消）。公共调用流水线 + 硬闸门仍要按红线流程停一次，先精读 pi → 对比 → 展示 → 你确认。

### 2026-12-17 · 切片 2–5 落地并收尾

- **检索与激活防伪（`c96418a`）**：中文分词改用 `Intl.Segmenter`（浏览器 / Node 自带的按词切分接口），中文描述的工具能按中文词搜到；不承诺中文查询直接命中纯英文描述（按已拍方案 A，靠英文关键词或按 server 列举）。激活重放不再扫描文本里的 `[activated: …]`（codemode 脚本也能打印它），只读 `tool_search` 结果的结构化 `details.activated`。
- **沙箱执行器（`8d03574`）**：`lib/codemode/` 用 worker thread + `quickjs-wasi` 3.6.2 跑脚本；只加载 QuickJS 核心，不加载扩展。脚本里有 `api()` / `searchTools()` / `text()` / `tools.<名字>(args)`，结果统一转成 `{ text, details?, isError }`（`details` 原样保留；工具失败返回 `isError: true`，不抛进脚本）。只有 `api()` / `searchTools()` 能发现工具；脚本看不到 `codemode` 自身。
- **接入装配与隐藏注册（`7e01788`）**：`toolsForRequest` 把 `codemode` 档工具有效地注册为隐藏（模型看不见、`tool_search` 搜不到、`guidelines()` 不收，但 `execute` / `annotationsOf` 找得到）。只要有一台启用的 `codemode` 档 server（连接中 / 失败也算），就注册 `codemode` 工具；脚本的工具目录在执行时从 `ToolRegistry.allTools()` 现取（包含内置工具、隐藏 MCP 工具，只排除 `codemode`），所以运行期 `mcp_connect` 连上的工具也能立刻看到。`mcp_connect` 对 `codemode` 档只做隐藏注册、不写 `[activated: …]`。观察接口不在工具清单里泄漏隐藏工具，`codemode` 标成 `origin: "mcp"`、没有 server（界面显示「MCP · 宿主」）。
- **公共调用流水线（`22a09be`）与红线接入（`29c04f9`，独立 commit）**：`lib/agent/tool-call/` 的 `runToolCall` 统一做工具查找、审批、执行、错误包装，本身不发事件、不写消息；它接收一份「本次调用允许的工具清单」。顶层调用传模型可见清单，嵌套调用传 `allTools()`；因此隐藏工具只能经 codemode 脚本调用，顶层直接发 `tool_call` 会在 `beforeToolCall` 之前被拒绝并回 `isError`。`lib/agent/index.ts` 的改动先对照 pi 的 `runToolCall` 形态、展示给用户确认后再落，沿用原有顶层事件顺序。
- **取消清理（`88aae66`）**：把挂起审批的逻辑抽到 `app/api/chat/_pipeline/approval/pending/index.ts`（独立可测）；run 级取消时清掉挂起审批、计时器和监听器，不留悬空。嵌套审批 / 参数改写带 `parentToolCallId`，与顶层走同一条公共流水线。
- **嵌套轨迹（`3c655ca` → `8de62c6` → `325ffae`）**：子工具记录用 `openTools` 找回父记录 id，写入 `TraceRecord.parentId`（嵌套审批信号同样带父 id；顶层没有）。布局层按 `parentId` 建森林，只认排在当前之前的父记录（坏数据里的环退化成顶层，不丢整棵树）；「只看错误」保留出错记录的所有祖先；`run.shown` 按可见节点计。视图递归渲染子记录（`#1 / #2 …`、分支轨），父行正文显示「↳ 内部调用 N 次 · M 失败」（只数工具记录，不数审批信号）；「下一个错误」先展开所有祖先 `<details>` 再滚动。
- **观察页验收测试**：`app/api/chat/_pipeline/request-view/index.test.ts` 新增一条真实组件渲染用例 —— 隐藏的 codemode 档工具不进工具清单、不出现在系统提示词里；`codemode` 的 `origin` 是 `mcp` 且没有 `server`；真实 `ToolsSection` 渲染出「MCP · 宿主」且不含隐藏工具名。
- **验证**：全量单测 `node node_modules/vitest/vitest.mjs run --maxWorkers=4` → **1504 通过 / 2 跳过**；`node node_modules/typescript/bin/tsc --noEmit`、受影响文件 ESLint / Prettier、`node scripts/check-icons.mjs`、`node scripts/check-motion.mjs` 通过。默认并发全量曾在既有的 `request-view`「1000 条消息」用例 5 秒超时；单文件跑和 `--maxWorkers=4` 全量通过，判为既有 timing flake（测试时序抖动），与本次改动无关。

#### 真机与验收

- **真实 weather MCP 冒烟（不经真实模型）**：从用户配置复制 `weather` 到临时目录，起真实 `@dangahagan/weather-mcp`；6 把工具全部隐藏注册，脚本一次查北京、上海当前天气，两个嵌套调用的 `isError` 都为 `false`。审批钩子收到顶层 `codemode` + 2 次 `mcp__weather__get_current_conditions`；嵌套事件 `call_weather#1` / `#2` 各有 start/end、`parentToolCallId` 正确；总耗时约 16.8s。`host.dispose()` 后无新增 weather 子进程，临时测试文件已删除。
- **真实模型 + 页面数据（weather）**：sdesign 工作空间会话 `s_2026-12-17T07-35-47-739Z_4ksp64`，问首尔→东京明天的天气和穿搭。1 次运行、5 轮、31.4s；顶层 4 次 `codemode`，嵌套 6 次 `mcp__weather__get_forecast`，0 错误。轨迹折叠出 16 条记录（1 指令 + 5 输出 + 10 工具）：第 1 条 `codemode` 只是 `api("weather")` 列工具、没有子调用；后三条各挂 2 个子调用，名字、入参、出参、耗时都在。`Promise.all` 两个孩子结束顺序与开始顺序相反时仍按 id 正确配对。最终回答给出了两城真实预报与分层穿搭建议。用户确认「目前来看的话 应该是满足预期的」。
- **真实模型回归（内置工具不受影响）**：sdesign 会话 `s_2026-12-17T07-59-59-277Z_b83a3g`，让模型介绍项目、讲亮点与不足。19 轮、64 次顶层工具调用（`read_file` 55 / `bash` 8 / `list_files` 1），0 次 `codemode`、0 条嵌套事件、0 错误；轨迹折叠出 1 次运行 / 19 轮 / 84 条记录（1 指令 + 19 输出 + 64 工具），无 `parentId`。`/api/request` 现算的可见工具 18 把（含 `codemode`），weather 的 6 把不在清单里，提示词里按档列 server。这符合「内置工具始终可见、可直接调」的验收第 18 条；也说明 codemode 只是可选项、不是所有任务的默认路径。代价是读 55 个文件使最后一次请求输入 58,925 tokens、19 轮累计输入约 64.3 万 tokens —— 这是本地读文件的开销，不属于 C69 治理的 MCP 工具定义膨胀。
- **验收终态**：设计、五个切片、行为级 23 条验收均落地；自动用例覆盖 1–23 的主路径，真机覆盖 weather 双城（脚本 → 工具调用 → 嵌套轨迹）与 sdesign 项目分析（内置工具直调回归）。审批弹窗、取消、超时、改写等边界由单测覆盖，未在真实模型会话里逐条手验。明确不做的项（确定性重放、TS 声明渲染、脚本内并行、跨调用状态等）按设计保留；拆出的 C107–C114 已入 `PLAN.md` 需求池。
