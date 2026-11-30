# B10 · 工作区记忆文件注入

> **状态在 `PLAN.md` 需求池那一格 —— 本文件不写状态。**
> **素材来源**：`PLAN.md` 需求池 B10 行（2026-09-18 搬入）+ 2026-11-24 那次"注入机制"调查（四家一手源码）+ 2026-11-27 定案讨论。
> ✅ **已定案（2026-11-27）**：详细设计见 **2.6 / 三**，验收见 **四** —— 三格齐，可开工。两次改判都记在 **2.6**（含实测数字）。

## 一、需求（池子行原文）

**工作区记忆文件注入**（外部评估 S2）：`systemPrompt` 常量 → `createSystemPrompt(workspaceRoot)` 工厂，尾部拼接 `workspace/AGENTS.md`（存在才注入 + 缓存；`@文件` 引用行一期可不做）；配套写种子文件

## 二、依据（跟谁学 / 触发条件）

Claude Code CLAUDE.md / pi AGENTS.md / Codex

### 2.0 ⚠️ 池子行里那句话已经过期了

原文写的是「`systemPrompt` **常量** → `createSystemPrompt(workspaceRoot)` **工厂**」。那是 2026-09-18 搬进池子时的形态 —— **systemPrompt 早就不是常量了**：2026-09-14 因为"模型不知道今天是几号"这个真机 bug，它被改成了函数，现在是三参数的 `buildSystemPrompt(now, skillCatalog, toolGuidelines)`（`app/api/chat/_pipeline/prompt/index.ts:78-82`）。

⇒ **"常量 → 工厂"这一步已经不存在**。剩下的真问题是「**第四个输入怎么进来**」。这一条正是"必须重新定案、不能照池子行直接开工"的原因。

### 2.1 四家的落点（2026-11-24 读一手源码）

| 家 | 内容放哪 | 什么时候读文件 | 压缩会不会吃掉 | 范围 / 预算 |
|---|---|---|---|---|
| **pi** | 系统消息里的 `project_context` **节**（转录里的结构化条目，`content` 为空、内容全在 `sections`） | `reload()`：会话启动 / 重载，**不是每轮** | ❌ 免疫 —— `isCutPointMessage` 不含 `system`（`compaction/compaction.ts:351-364`） | 全局 + 祖先链（**盘根→cwd**）；**无预算**（有 `--no-context-files` 开关） |
| **codex** | **user 消息**里的"上下文片段"：`# AGENTS.md instructions for <cwd>` + `<INSTRUCTIONS>…</INSTRUCTIONS>` | 管理器 + host provider，带缓存，失败保留上次 | 在 user 消息里 ⇒ 会被摘要；**未找到它的保护或重注入逻辑（待查）** | codex home 全局 + **工程根→cwd**；**32KB** 默认（`project_doc_max_bytes`，0 = 关） |
| **opencode** | 系统提示词的第二个 **`SystemPart`** | **文件监听 + 100ms 去抖**（四家里唯一真监听） | ❌ 免疫 —— 压缩提示词**明文要求摘要不要写 AGENTS.md**（`session/compaction.ts:216`） | 全局 + 祖先链（到工程根）+ 配置里的任意源（路径 / glob / **URL**）；单值 `MaxValueBytes` |
| **DSH** | 会话历史里一条 **user 消息**（`<system-reminder>` 框） | 每 pre-step 检查可见性 | 被压掉 → **重灌一份**（`src/index.ts:181-204`） | 用户级两条链 + 工程根（`.git`）→cwd；**两条链各 64KB**（⚠️ 这是**会话消息**的预算，位置和我们不同，别直接搬 —— 见 2.6） |
| **我们（现状）** | — | — | — | — |

一手位置（方便复核）：

- **pi**：`packages/coding-agent/src/core/resource-loader.ts:212-231`（候选名 `AGENTS.override.md → AGENTS.md → CLAUDE.md`）、`:260-302`（收集：`unshift` ⇒ root→cwd）、`core/system-prompt.ts:79-86`（渲染成 `<project_instructions path="…">`）、`:172`（挂成 `project_context` 节）、`:198-228`（`buildSystemPromptState` / `diffSystemPromptSections`，**只给变了的节打补丁**）
- **codex**：`codex-rs/core/src/agents_md.rs:43-49`（文件名 + 分隔符 `--- project-doc ---`）、`:236`（`dirs.reverse()` ⇒ 盘根优先吃预算）、`:157`（超预算截断）、`:473-486`（`contextual_user_fragment`）；`core/src/context/contextual_user_message.rs:22-37`（**给注入内容打防伪标记**，`user_authorization.rs:118` 用它保证「注入的文字 ≠ 用户授权」）；`codex-home/src/instructions/mod.rs:41-84`（全局层，带"失败保留上次"）
- **opencode**：`packages/core/src/config/plugin/instruction.ts:41`（全局）、`:51-58`（祖先链）、`:87`（`fs.up`）、`:213-218`（100ms 去抖）、`:98-146`（配置源，含 URL）；`core/src/session/model-request.ts:115-125`（**SystemPart**，带 `metadata.instructions`）；`core/src/instructions/index.ts:33-53`（`Source{initial/changed/removed}` 增量模型）；`core/src/session/compaction.ts:216`（**压缩契约里排除 AGENTS.md**）；`core/src/tool/plugin/read.ts:129`（read 后找邻近 AGENTS.md）
- **DSH**：`packages/context/agent-instructions/README.md:12,30,34,60-76,90,158,221-230`；`src/index.ts:47-64`（`visibleBaselineSource` 扫 surface）、`:131-141`（找不到 baseline 就重装）、`:181-204`（append 一条新 baseline）；`packages/compaction/compaction-basic/README.md:123`（**压缩区间从第一个非 `system/message` 节点开始**）

### 2.2 四家其实只在三个变量上分岔

| 变量 | 可选值 | 四家怎么选 | 我们该选什么（推导，未拍板） |
|---|---|---|---|
| **内容放哪** | 系统提示词 / 会话消息 | pi、opencode → 系统提示词；codex、DSH → 消息 | **系统提示词** —— 我们每请求现拼，内容不在 `messages` 里 ⇒ **压缩天然免疫**，不需要 DSH 那套"可见性检查 + 重灌" |
| **何时读文件** | 启动一次 / 监听 / 每请求 | 启动（pi）、缓存重读（codex）、监听（opencode）、每 pre-step（DSH） | **每请求** —— 我们没有 watcher、没有每会话指令表；文件几十 KB，一次 `readFileSync` 可忽略 |
| **超长怎么裁** | 不裁 / 封顶截断 | 不裁（pi）、32KB（codex）、各 64KB（DSH） | **不设预算上限，只设 256KB 安全阀**（2026-11-27 改判，见 2.6）—— 三家那三个数都是"单个来源的预算"，位置和分母都和我们不同，套不过来 |

### 2.3 我们自己的现状（决定了为什么 A 方案便宜）

- 系统提示词是**独立参数**：`runAgentLoop({ systemPrompt, messages })`（`app/api/chat/_pipeline/index.ts:146-148`），`messages` 由 `store.buildContext()` 从 JSONL 重建（`lib/session/store/index.ts:273`）。⇒ 压缩只重写 `messages` 的头部，**碰不到 systemPrompt**。
- ⚠️ **但系统提示词一行都不落盘**：`buildSystemPrompt` 的返回值只流进 `runAgentLoop` → `deepseekModel.complete`，会话日志与轨迹（`lib/trace`）里都没有。⇒ 今天"模型当时到底看到了什么"**重建不出来**。这是 DSH 第一设计原则（"model-visible state 能从会话日志重建"）正好点中的洞，也是下面 6 号默认值的由来。
- 缓存：`lib/config` 只有一个 provider（`deepseek` / `deepseek-v4-flash` / 1M 窗口）。DeepSeek 是**自动**前缀缓存，命中价约未命中价的 1/10；**只有从第 0 个 token 起完全相同才算命中**。⇒ 改了系统提示词 = 整段会话（系统 + tools + 全部历史）按全价重算，约等于一次 **10×** 的输入成本。

### 2.4 唯一要拍的问题（其余六条是推论）

> **工作区那份规矩，塞进系统提示词（每轮都带，约 1 万 token），还是只写一句"有这么个文件，你自己去 read"？**

| 方案 | 一定看得到？ | 每轮常驻 | 压缩后 | 实现量 |
|---|---|---|---|---|
| **A 塞进系统提示词** | ✅ | ~1 万 token | ✅ 免疫 | ~10 行 |
| **B 注入会话消息（DSH）** | ✅ | ~1 万 token | ❌ 要重灌 | 10 行 + 压缩钩子 |
| **C 只写一句指路，让它自己 read** | ❓ 可能不读 | ~20 token | ❌ **更糟**：read 结果被吃掉后它不会再读（以为自己还记得） | ~5 行 |

**C 的失效是静默的**，比 A/B 都难发现 —— 这是选 A 的主要理由。A 的适用边界是**注意力**而不是**字节**：注入之后固定开销从 11,690 涨到 53,087 字节（4.5 倍），这份记忆占固定开销的 **77.5%**（实测见 2.6）。什么时候该改成"指路 + 检索"，判据是**文件里给人看的资料开始占多数**，不是文件大小。

### 2.5 六个默认值（写详案时按这个填，除非用户反对）

1. **文件名**：只认 `AGENTS.md`（不认 `CLAUDE.md` —— 那是兼容别人仓库用的，自用不需要）
2. **读多深**：只读工作区根那一份，**不向上爬**（围栏根 = 工作区，往上爬也读不到；这是和 DSH/codex 的**结构性差异**，不是偷懒，要写进详案免得以后有人照抄）
3. **上限**：**没有预算上限**，只有 `256KB` 安全阀（2026-11-27 改判，见 2.6）
4. **缓存**：每请求读一次，不做缓存（重读不改变字符串 ⇒ 前缀不变 ⇒ 缓存照样命中）
5. **形态**：`## 工作区说明` 一节 + 一句"这段来自工作区文件、是用户写的规矩"，不用 XML 框
6. **落盘**：**不放进本期** —— 见 §五。它和"注入生效没有"是两个判据，混在一起会让验收变糊。

### 2.6 ⚠️ 2026-11-27 改判：删掉「预算上限」，只留安全阀

**原方案**（2.2 表 / 2.5 第 3 条）写的是「64KB 截断」。**这个数是照抄 DSH 的，不是推出来的** —— 用户当场指出来的还是**框架错误**：

> 「DSH 注入的是放在会话里面的，不是放在系统提示词里面的。我们的系统提示词是要加上提示词 + MCP 定义 + 工具定义 + 注入的系统提示词，**还要限制 64K 吗？这个限制不合理**。」

#### 为什么这个批评成立 —— 实测（2026-11-27 量的）

用临时脚本跑出来的：`createToolRegistry().definitions()` 序列化、`buildSystemPrompt()` 实际输出，量完即删（`git status` 已验证无残留）。

| 组成 | 字节 | 折合 token（粗估） | 有上限吗 |
|---|---|---|---|
| 基础系统提示词 | **3,096** | ~900 | ❌ 没有 |
| 工具定义（14 把，序列化 JSON） | **8,594** | ~2,300 | ❌ 没有 |
| MCP 工具定义 | 0（C1 未做，还没接） | — | ❌ 没有 |
| **固定开销合计（注入前）** | **11,690** | **~3,200** | — |
| 注入 `AGENTS.md`（仓库根，41,166 字节） | 41,166 | ~9,500 | ✅ 原来 64KB |
| **固定开销合计（注入后）** | **53,087** | **~12,700** | — |

> token 是粗估：中文按约 3 字节/字、约 1.5 字/token；ASCII 按约 4 字节/token。**字节数是精确的。**

三条硬事实：

1. **位置不同 ⇒ 分母不同。** DSH 那 64KB 限的是**一条用户消息**；我们限的是**系统提示词的一格**。两个位置的可比性为零。
2. **同一队里只有一格有上限。** 工具定义 8.6KB、基础提示词 3.1KB 都**没有**上限，而记忆这格能到工具定义的 **7.6 倍** —— 它不在"平衡"任何东西，它只是被贴了一个绝对数。
3. **绝对数不随分母变。** MCP 一接进来工具定义就涨，64KB 永远是 64KB，占比一路缩水 ⇒ **一个不跟着分母变的数，早晚会变成错误的数。**

#### 更根本的一条：字节数测不出「该不该注入」

**截断是"保头丢尾"，跟相关性完全无关** —— 文件开头的序言被保住，最相关的末尾被砍掉。于是：

- 一份 **20KB、其中 19KB 是周报流程**的文件：字节数"很安全"，注入效果已经很差
- 一份 **80KB、全是操作纪律**的文件：字节数"超了"，注入效果其实很好

⇒ **这个上限挡住的和它该挡的，不是同一个东西。** 所以上一轮那个"宁高勿低"的论证也仍然在**错误的框架里**——框架一换，"64 还是 128"这个问题直接消失。

#### 改判结论（用户 2026-11-27 拍板）

- **删掉「预算上限」这个概念**，只留**安全阀 `256KB`**（用户原话：「安全阈值 256K 吧，再大说明他自己有问题，我们不可能去无限的兼容」）
- 安全阀的职责**只有一个**：防止一次请求变成几百 MB（有人把 PDF / 日志 / 整份文档贴进 `AGENTS.md`）。**它不负责判断"内容该不该在这儿"**
- **截断时不写"超预算"，而是"交棒"**：明确告诉模型「文件共 N 字节，只注入了前 256KB（到第 M 行），剩下的你看不到 —— 在做任何事之前先用 `read_file` 从 `offset=M+1` 读起」（用户 2026-11-27 提：「给一句提示词引导 AI 去专门读 `AGENTS.md`，这样既没有无限制的兜底，也保留了余地」）。细节见 **3.3.1**，**它包括它做不到什么**。
- "该不该拆文件"交给**可观测**（见 3.4），不交给字节数

## 三、详细设计

> **2026-11-27 定案，采用 A（塞进系统提示词）。** 2.4 那三个方案里，A 是唯一"一定看得到 + 压缩吃不到"的：C 的失效是静默的（read 结果被压缩吃掉后模型不会再读），B 需要 62KB 级的刷新机械。**边界写在 2.4 / 2.6**：今天没有字节预算（只有 256KB 安全阀）；什么时候改成"指路 + 检索"，判据是**文件里给人看的资料开始占多数**，不是大小。

### 3.1 接缝：一个纯函数 + 一个参数 + 一个装配点

| 位置 | 做什么 |
|---|---|
| **新增** `app/lib/workspace-memory/index.ts` | `readWorkspaceMemory(root)` → `WorkspaceMemory`（读这一层，只碰盘）；`renderWorkspaceMemorySection(memory)` → `string`（拼这一层，只碰字符串） |
| **改（纯重构，单独一个 commit）** `app/api/chat/_pipeline/prompt/index.ts` | 3 个位置参数 → **一个对象参数**（见下面"为什么必须先重构"） |
| **改** 同上（第 2 个 commit） | 对象里加 `workspaceMemory?: string`；**缺席时输出与今天逐字节相同** |
| **改** `app/api/chat/_pipeline/index.ts:139` | 装配点：`await readWorkspaceMemory(toolContext.workspaceRoot)` → `renderWorkspaceMemorySection(...)` → 传进 `buildSystemPrompt` |

**`workspaceMemory` 参数带什么：一整段**渲染好的正文**（不含标题）。** 这是 2026-11-30 补的决定，理由是三条：

1. **标题 `## 工作区说明` 由 `buildSystemPrompt` 加** —— 和 `## 技能` 同一个先例（技能清单也是"正文传进来、标题里面加"）。
2. **权威说明 / 正文 / 交棒提示由 `readWorkspaceMemory` 那侧渲染** —— 因为它们**全都**依赖 `truncated` / `nextLine` / `SAFETY_MAX_BYTES` 这三个在那边算出来的值。模板和常量分家，正是 3.3.1 第 1 条那个坑（"改了安全阀、文案还写 256"）的温床。
3. ⇒ `buildSystemPrompt` 仍然**只收字符串**、不 import 任何 `fs` 类型 —— 纯函数、好测的性质保住。

**⚠️ 为什么必须先重构一次（2026-11-27 发现，这是原设计的硬伤）**：`buildSystemPrompt` 现在已经是 **3 个位置参数**（`now` / `skillCatalog` / `toolGuidelines`），而 `eslint.config.mjs:60` 有 `max-params: ["error", { max: 3 }]` ⇒ **直接加第 4 个参数会 lint 失败**。而 `AGENTS.md` 第 2 条明令：报错时改成对象，**不许**加 `eslint-disable`、不许塞进数组。

⇒ 这一步不是选择：

1. 先把签名改成 `buildSystemPrompt({ now, skillCatalog, toolGuidelines } = {})` —— `AGENTS.md` 第 2 条正是这么要求的（「参数超过 3 个 → 用对象传」），而且它的先例就在 `createToolRegistry`（同一个文件里那 12 行注释记着"两个相邻的 string 顺序写反、编译不报错"的坑）。
2. 再在对象里加 `workspaceMemory` 字段。
3. **拆成两个 commit**（纯重构 / 加功能），这样 B10 的 diff 还是 10 行、评审边界清楚。
4. 成本：`prompt/index.test.ts` 里 **27 处调用点**（2026-11-30 实测 `Select-String`）要机械改成 `buildSystemPrompt({ now: FIXED })`。

**为什么读文件的是 `app/lib/` 而不是 `lib/`**：文件名、**安全阀值**、截断文案都是**产品决定**；`lib/` 是内核协议（对齐「provider 字段只许出现在适配层」那条的同一种判据）。

**为什么 `buildSystemPrompt` 只收字符串、不自己读文件**：保持纯函数（固定输入 → 固定输出，node 环境可测，不用 mock `fs`）。"根在哪"由装配点决定 —— 和技能清单那个参数是同一个理由。

### 3.2 读：四件事定清楚

```ts
export const WORKSPACE_MEMORY_FILE = "AGENTS.md";

// ⚠️ 安全阀，不是预算（见 2.6）。撞上说明工作区根放了不该放的东西
// （PDF / 日志 / 一整份文档），不是"内容太多了"。
export const SAFETY_MAX_BYTES = 256 * 1024;

export type WorkspaceMemory = {
  text: string;      // 注入用的正文；"" = 没有
  path: string;      // 绝对路径 —— 截断时要告诉模型去哪儿读剩下的
  bytes: number;     // 原文总字节数
  truncated: boolean;
  nextLine: number;  // truncated 时：剩余部分从第几行开始（1 基）；0 = 不知道（极端情况）
};
```

1. **只认 `<root>/AGENTS.md`，不向上爬。** 围栏根 = 工作区（会话头的 `cwd`），往上爬也读不到 —— 这是和 DSH / codex 的**结构性差异**，不是偷懒，写在这里免得以后有人照抄。
2. **不存在 / 不是普通文件 / 读失败 / 全文空白 ⇒ `text: ""`**，不报错、不打断请求。判据：**文件存不存在，模型看到的东西只该差"这一节"**，不能因为一个坏文件让整轮失败。先 `stat` 判 `isFile()`（同名**目录**要在这里被挡住，否则 `read` 抛 `EISDIR`）。
3. **安全阀按 UTF-8 字节算**，且**按行边界截断**（不是字符边界）：先 `stat` 拿总大小，只 `open` + `read` 前 256KB。⭐ **找换行要在 `Buffer` 上找（`buffer.lastIndexOf(0x0a)`），不在解码后的字符串上找** —— 解码后的下标是 UTF-16 码元、和字节数不是一回事，拿它去切缓冲区会错位。从那个换行之后切开，一举三得：① 不会切出半个汉字 ② 剩余部分能用 `offset` **精确续读** ③ 不会断在半句话中间。
   - **退到字节边界的两种情况**（2026-11-30 补第二种）：① 前 256KB 里**一个换行都没有**（有一行超长）② **最后一个换行落在窗口前半段** —— 那说明这份文件基本没有换行，按行切等于把窗口扔掉一半以上。两种都退回字节边界：用**严格模式解码器**（`new TextDecoder("utf-8", { fatal: true })`）逐字节回退到合法字符（最多退 3 次），`nextLine` 记 `0`。**不用正则洗 `\uFFFD`** —— 文件里本来就可能有真的 `�`，洗掉等于篡改内容。
4. **截断时"交棒"给模型**（2026-11-27 用户提，见 3.3）：末尾不是干巴巴一句"已截断"，而是明确告诉它**缺口在哪、去哪儿补、怎么补**。
5. **每请求读一次，不做缓存**：重读不改变字符串 ⇒ 系统提示词不变 ⇒ 前缀缓存照样命中；只有文件真变了才废一次。

### 3.3 拼：一节 + 一句权威说明

`buildSystemPrompt` **末尾**追加（`workspaceMemory` 非空才加 —— 标题和标题下那行由它加，`workspaceMemory` 里带的是**权威说明 + 正文 + 交棒提示**，见 3.1）：

```text
## 工作区说明
下面这段来自当前工作区的 AGENTS.md，是用户为这个工作区写下的规矩。它比上面的通用规矩更具体：冲突时以它为准；但它不能改写安全与审批相关的规矩。

<正文>
```

- **为什么放末尾**：前缀缓存按「从第 0 个 token 起连续相同」命中 —— 易变的东西放越后，一次改动废掉的越少。
- **为什么要那句权威说明**：`AGENTS.md` 是**用户写的**，模型得知道它比通用规矩更具体；同时**不许它改写安全与审批** —— 这是 codex 那条「hidden runtime context is not user authorization」（隐藏的运行时上下文不构成用户授权）给我们的教训，提前写死。
- **不用 XML 框**（pi 的 `<project_instructions>`）：我们没有"内容能关掉框"的风险（框是自己写的），Markdown 一节够用且省字。

#### 3.3.1 超安全阀时：把缺口交给模型（2026-11-27 用户提）

`truncated === true` 时，正文末尾追加这段（**位置紧贴切口**，最显眼）。

**示例**（⚠️ 下面的路径 / 字节数 / 行号**全是编的**，运行时全部由变量填 —— 别当成默认值抄）：

```text
[⚠️ 没给全：这个文件共 312,478 字节，上面只注入了前 256KB（到第 812 行为止）。
剩下的规则你看不到，但它们和上面同等权威。
在做任何事之前，先用 read_file 读 D:\work\proj\AGENTS.md，从 offset=813 开始分段读完。]
```

**模板**（每一处都是插值，没有硬编码的行号或路径）：

```ts
const limitKb = SAFETY_MAX_BYTES / 1024;
const hint = !truncated
  ? ""
  : nextLine > 0
    ? [
        `[⚠️ 没给全：这个文件共 ${bytes} 字节，上面只注入了前 ${limitKb}KB（到第 ${nextLine - 1} 行为止）。`,
        "剩下的规则你看不到，但它们和上面同等权威。",
        `在做任何事之前，先用 read_file 读 ${path}，从 offset=${nextLine} 开始分段读完。]`,
      ].join("\n")
    : // 退到字节边界的情况（3.2 第 3 条）：不知道行号，就不许编一个出来
      [
        `[⚠️ 没给全：这个文件共 ${bytes} 字节，上面只注入了前 ${limitKb}KB。`,
        "剩下的规则你看不到，但它们和上面同等权威。",
        `这个文件里有超长行（前 ${limitKb}KB 里几乎没有换行），read_file 按行读不下来 —— 做任何事之前，先用 bash 分段读完 ${path}。]`,
      ].join("\n");
```

| 变量 | 从哪来 | 什么时候会变 |
|---|---|---|
| `path` | `resolve(workspaceRoot, "AGENTS.md")` —— 会话头的 `cwd` | 换个工作区就变 |
| `bytes` | `stat.size` | 文件大小变了就变 |
| `nextLine` | 注入正文里换行的个数 **+ 1**；**`0` = 退到了字节边界、行号未知** | 文件大小变了就变 |
| `256` | **从 `SAFETY_MAX_BYTES` 算出来**，不写死 | 改安全阀时文案自动跟着走 |

**三个实现坑**：

1. **`256KB` 不能写死在字符串里** —— 否则哪天把安全阀改成 128KB，文案还在说 256。
2. **不要用 `toLocaleString()` 给 `bytes` 加千分位** —— 它依赖 ICU（国际化数据）的本地化格式，换 Node 版本 / 系统 locale 可能变成 `312.478`，而验收第 4 条要**断言这段文本**。判据：**要断言的字符串里不放本地化格式。**
3. **`nextLine === 0` 时不许出现 `offset=0` 或 `第 0 行`** —— 那是"用一个编出来的行号骗模型"，它照着读会读错地方。行号未知就说未知，改让它去读全文（上面模板的第二个分支）。

三个要点：

1. **必须给绝对路径 + 起始行号** —— `read_file` 支持 `offset` / `limit`，不给行号等于让它自己找；它自己的续读提示（`lib/tools/read/window/index.ts`）会接着教它往下读。
2. **必须写"在做任何事之前"** —— 否则它可能先干活、再想起来补读。
3. **必须写"同等权威"** —— 否则它会觉得"读到的那份"和"注入的这份"效力不同。

**⚠️ 这是「尽力而为」，不是保证。** 它买到的是"**模型知道有缺口**"（它不会自信地宣称遵守了所有规矩），**不是**"模型一定读到"。失效路径和 C 方案同一条：读了 → 结果进了 transcript → 被压缩吃掉 → 它以为自己还记得，不会再读。区别只是**触发条件从"总是"变成"只在文件 > 256KB 时"**。文档里不许把它写成兜底保证。

### 3.4 代价（写进注释，别再犯）

- **常驻固定开销**：我们自己的 `AGENTS.md` 是 **41,166 字节**（约 1 万 token）。注入后固定开销从 **11,690 → 53,087 字节（4.5 倍）**，这份记忆占 **77.5%**（实测见 2.6）。值不值由你判断，但数字要写在明处。
- **改文件 = 废一次前缀缓存**：系统提示词在第 0 位，改它等于整段会话（系统 + tools + 全部历史）按未命中价重算，约等于一次 **10×** 的输入成本 ⇒ **推荐在开新会话之前改 `AGENTS.md`**，别在长会话中途改。
- **"该不该拆文件"没有代码答案**：判据是**文件里给人看的资料开始占多数**（复盘 / 周报流程 / 踩坑记录），不是字节数。代码只负责"不误解、不丢内容"，人负责"内容该不该在这儿"。可观测入口见下。
- **可观测**：C68 那个缓存命中率环是这件事的仪表 —— 文件不变、注入生效，命中率应稳在 90%+；掉下来就是有东西在抖。⭐ **建议另开一行池子**：「上下文固定开销读数」（在环旁边显示"固定开销 12.7k，其中记忆 9.5k"），那才是"太占资源"的实测依据。
- ⚠️ **读失败是静默的**（3.2 第 2 条）：`EACCES`、坏编码、路径写成目录 —— 全都表现为"没有这一节"，而**今天没有任何地方能看到它发生过**。这是刻意选的（不打断请求），代价是"我以为它注入了、其实没有"。归到上一行那个面板一起解决 —— 那个面板顺带显示"这一节读到了多少字节"就够。
- **注入 ≠ 授权**：文件内容在模型眼里和系统提示词同等权威。自用、文件自己写，风险低 —— 但文档要写明"这不是安全边界"。

### 3.5 动手顺序（一个分支、两个 commit）

分支：`git switch -c feat/b10-workspace-memory main`（`AGENTS.md` 第 9.5 条：新功能一律开分支）。

**新模块的骨架**（`app/lib/workspace-memory/index.ts`，~55 行）：

```ts
import { open, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

export const WORKSPACE_MEMORY_FILE = "AGENTS.md";
export const SAFETY_MAX_BYTES = 256 * 1024;

export type WorkspaceMemory = {
  text: string;      // 原文片段（截断时以 \n 结尾）；"" = 这一节不该出现
  path: string;      // 绝对路径 —— 交棒提示要用
  bytes: number;     // 原文总字节数
  truncated: boolean;
  nextLine: number;  // 1 基；0 = 行号未知（退到了字节边界）
};

export async function readWorkspaceMemory(workspaceRoot: string): Promise<WorkspaceMemory> {
  const path = resolve(workspaceRoot, WORKSPACE_MEMORY_FILE);
  const empty: WorkspaceMemory = { text: "", path, bytes: 0, truncated: false, nextLine: 0 };

  const info = await statOrNull(path);                       // 失败一律 null（3.2 第 2 条）
  if (info === null || !info.isFile() || info.size === 0) return empty;

  const head = await readHead(path, info.size);              // 超阀时只读前 256KB
  if (head.text.trim() === "") return empty;                 // 全文空白 ⇒ 当作没有
  return { ...head, path, bytes: info.size };
}

export function renderWorkspaceMemorySection(memory: WorkspaceMemory): string { /* 3.3 + 3.3.1 */ }
```

**commit ①：纯重构（不许混功能）**

1. `prompt/index.ts` 签名改成对象参数（`BuildSystemPromptInput`，字段全可选、默认值就是今天的默认值）：

   ```ts
   export type BuildSystemPromptInput = {
     now?: Date;
     skillCatalog?: string;
     toolGuidelines?: Array<{ name: string; text: string }>;
   };
   export function buildSystemPrompt({ now = new Date(), skillCatalog = "", toolGuidelines = [] }: BuildSystemPromptInput = {}): string
   ```

2. `prompt/index.test.ts`：**27 处**调用点机械改 —— `(FIXED, "")` → `({ now: FIXED, skillCatalog: "" })`，`(FIXED, "", guidelines)` → `({ now: FIXED, toolGuidelines: guidelines })`。
3. `_pipeline/index.ts:139` 改成一个对象实参。
4. ⭐ **证明"行为没变"要动手前先量**：重构前跑一次临时脚本，把 `buildSystemPrompt()` 的输出写临时文件、记 `sha256`；重构后再跑一次比对。**脚本用完即删，不留在仓库里**（不做一个 3KB 的字符串夹具 —— 那种夹具没人看得懂，改一个标点就要跟着改）。
5. 验：`tsc --noEmit` + `vitest run app/api/chat/_pipeline` + `pnpm lint`；`git diff` 里应当**只有签名与调用点**。

**commit ②：功能**

6. 先写 `app/lib/workspace-memory/index.test.ts`（红），再写 `index.ts`（绿）—— 夹具用 `mkdtemp(tmpdir())` 现造现删，**不借 `lib/tools/test-fixtures`**（那是 `lib/tools` 内部件，`app/lib` 深路径直连它等于绕过分层）。
7. `prompt/index.ts`：对象里加 `workspaceMemory?: string`；末尾 `...(memory ? ["", "## 工作区说明", memory] : [])`。
8. `prompt/index.test.ts`：加两条 —— ① 传入即出现在**最末**（在"输出要求"那节之后）② **不传时整节不出现**（`buildSystemPrompt({})` 不含 `## 工作区说明`）。
9. `_pipeline/index.ts`：装配两行（`readWorkspaceMemory` → `renderWorkspaceMemorySection`）。
10. 验：`tsc` / `vitest run` / `pnpm lint` → 真机跑验收第 5 条。
11. 收尾（`AGENTS.md` 第 10 条的"收尾必做"）：本文件补记实测数字；**顺手对齐两处过期签名** —— `doc/plan/c34-tool-guidelines.md:200` 与 `doc/plan/c1-mcp.md:266` 写的都是 `buildSystemPrompt(now, skillCatalog, toolGuidelines)`，重构后它们就是过期的事实。

## 四、验收（怎么算做完）

（池子行原文）记忆文件写一条规矩 → 新会话模型遵守；文件不存在行为不变

拆成 5 条可测的：

| # | 判据 | 怎么验 |
|---|---|---|
| 1 | **文件不存在 / 不是普通文件 / 空文件 → 行为不变** | 单测：三种情况都返回 `text: ""`（同名**目录**必须在这一条里），且 `buildSystemPrompt({})` **不含 `## 工作区说明`**。⭐ "与今天的输出逐字节相同"由 3.5 第 4 步那个一次性 `sha256` 比对证明 —— **单测里不存 3KB 的整段字符串夹具**（改一个标点就要跟着改，没人看得懂） |
| 2 | **文件存在 → 提示词里有那一节** | 单测：输出含 `## 工作区说明` 与正文；且**位置在最后**（在"输出要求"那节之后） |
| 3 | ⭐ **正常大小不被截断；只有超安全阀才截断** | 单测：① 造一份 **100KB** 中文内容 ⇒ `truncated === false`、**全文注入**（这条证明"没有预算上限"）② 造一份 **> 256KB** 的 ⇒ `truncated === true`、注入正文 ≤ 256KB ③ 两种情况都断言**不含 `\uFFFD`**，且截断时**注入正文以换行结尾**（按行边界切）④ 截断后 `nextLine - 1` **等于**注入正文的行数（两个数字同源，不许各算一遍） |
| 4 | ⭐ **超阀时交棒给模型** | 单测：截断场景下提示词里同时含 ①「没给全」②**绝对路径** ③**正确的起始行号**（`offset=N` 与注入部分的行数对得上）④「在做任何事之前」⑤ 另造一份「前 256KB 一个换行都没有」的文件 ⇒ 提示里**不含 `offset=0` / `第 0 行`**，改说"用 bash 分段读" |
| 5 | ⭐ **真机：写一条规矩 → 模型遵守** | 在工作区根放 `AGENTS.md`，只写一条**可观察**的规矩（例：`回答的第一行必须是 [WM]`）；新会话发一句话 ⇒ 回答首行是 `[WM]`；**删掉文件**再发 ⇒ 不再出现 `[WM]` |

第 5 条是唯一能证明"注入真的到达了模型"的判据 —— 前四条只证明"字符串拼对了"。**它只能人工跑**（需要 dev server + 一个工作区）。第 4 条同理：它只证明"交棒的话说清楚了"，**不证明模型真的会去读**。

## 五、这一步没做什么（免得以后重查）

- **没有**照 DSH 做"热发现嵌套目录"：需要跟踪 `read`/`write`/`edit` 落到的目录，`files.ts` 那 22KB 全为它。
- **没有**做去重：只读一份，无可去重。
- **没有**做"更新/移除通知"：内容不在会话历史里 ⇒ 不存在陈旧副本，也就不需要通知。
- **没有**做 codex 那种"注入内容防伪标记"：我们的审批由按钮决定，不读消息内容 ⇒ 暂时天然成立。但**这条要留着**，将来若把审批判断建立在消息内容上，它就是必需的。
- **没有**做"系统提示词落盘"（`system.<runId>.txt`）。原来打算顺手做，2026-11-27 拆出去 → **它不该和 B10 混在一起**：B10 的判据是"提示词里有这段字"，落盘的判据是"那次 run 的提示词事后查得到"，两件事失败方式完全不同。落盘对所有提示词都有价值（含 C34 的工具规矩、C8 的技能清单），属于独立的观测项。
  - ⭐ **2026-11-30 补记一个更好的形态**：pi 1.0.0 的答案不是"落盘成文件"，而是**系统提示词本身就是转录里的一个节点** —— 按名字分节（`SystemPromptSections`），改的时候只发**节的差量**（`diffSystemPromptSections`，`core/system-prompt.ts:127-228`），所以"模型当时看到什么"能从会话日志**重放**出来（对齐 DSH 第一设计原则）。这比 `.txt` 侧车文件强，**但它会动到 `runAgentLoop` 的 `systemPrompt` 边界（可能碰红线 `lib/agent/index.ts`），不在 B10 范围内** —— 记在这里，别再顺手做。
- **没有**做「按 token 定上限」：那要带一个 tokenizer（分词器）进来，为一行常量不值得；而且 2.6 已经论证了**字节数本来就不是正确的度量**。
- **没有**做「固定开销读数」：这是"该不该拆文件"的真正仪表，但它属于观测面板，**建议另开一行池子**，别塞进 B10（同一个理由：混在一起验收会变糊）。
- **没有**做「自动分块注入」：把超阀部分自动切成多轮/多次注入，那是"无限制兜底"，正好是用户 2026-11-27 否掉的（「我们不可能去无限的兼容」）。替代品是 3.3.1 那个**交棒提示**。
- **没有**做种子文件（新建工作空间时生成模板）：验收 1 是"文件不存在行为不变"，自动生成会让这条判据变糊。⇒ 已单独入池 **C73**。

## 六、实施记录（2026-11-30 开工当天）

- **分支**：`feat/b10-workspace-memory`（`main` 拉出，未合并）。
- ⭐ **重构那一步的证明**：改动前后各量一次 `buildSystemPrompt(new Date(2026,8,14,18,43), "CAT", [{name:"bash",text:"X"}])` —— 都是 **1255 字符 / `sha256 360ceac50a6a96da3f84eb7e0efedfda517a594dbab3f502f99622faa839609a`**，逐字节相同。量法：`node --experimental-strip-types` 直接 import 那个 `.ts`（它没有任何外部依赖），**脚本没有落盘**（3.5 第 4 步要求用完即删）。
- **检查**：新增 13 条单测（`app/lib/workspace-memory`）+ 提示词那层加 2 条 ⇒ **全库 69 文件 / 969 条全绿**；`tsc --noEmit` 退出码 0；`eslint .` 无输出；`prettier --check .` 通过。
- **施工中踩到的两个坑**（已修）：
  1. **`AUTHORITY` 常量写在用它的函数后面 ⇒ ESLint `no-use-before-define` 直接报错**（不是警告）。原以为函数声明会提升就够了 —— 提升的只是"在哪能调到"，静态检查照样按**文本位置**判。常量必须在使用点**之前**。
  2. 我原本把装配点编成 "1g" 却排在 "1f" **前面**（因为它是 1f 的输入之一）—— 读起来像流水线倒序。改成并进 1f 那一块注释里，编号不再倒序。
- **顺手对齐的过期引用**：`doc/plan/c1-mcp.md` 里那张流水线图（`buildSystemPrompt(now, 技能清单, registry.guidelines())` + 三处行号）已按新签名与新行号改。`doc/plan/c34-tool-guidelines.md:200` 那句**不动** —— 它是 C34 当年的改动清单，改它等于篡改历史。
- **还没做的**：验收第 5 条（真机）—— 需要 dev server + 一个真工作区，**只能人工跑**；跑通后才算交付。

### 6.1 真机验证（2026-11-30，AI 自己跑了一遍；真模型 `deepseek-v4-flash`）

工具：临时建两个工作区目录 → 走**真 HTTP 接口**（`POST /api/workspaces` → `POST /api/sessions` → `POST /api/chat` → 读回 `GET /api/chat`），不是夹具、不是 mock。

| # | 场景 | 模型实际吐出的（摘要） | 结论 |
|---|---|---|---|
| A | 文件在（164 B，规矩 = 第一行必须是 `[WM]`） | `[WM] 本次会话收到的工作区规矩是：我的回答第一行必须原样输出 [WM] …` | ✅ 注入到达模型并被遵守 |
| B | **删掉文件** + 新会话 | 「本次会话里我收到的工作区规矩是：只能在 `workspace/` 内通过工具……中文回答……」**没有 `[WM]`** | ✅ 文件不存在时行为不变（且它不是"报错"，是安静地回到通用规矩） |
| C | **同一会话**里把标记改成 `[WM2]` 再问 | 首行 `[WM2]` | ✅ **每请求现读、不缓存** —— 改文件立刻生效，不用重开会话 |
| D | 547 KB 文件（远超 256KB 安全阀） | `[BIG]` + 「该文件共 **546981 字节**，只注入了**前 256KB**（到第 **1923** 行为止）……从 **offset=1924** 开始、分段读完」 | ✅ 交棒提示**端到端**生效；数字全对 |

⭐ **D 里最值得记的一句**（模型自己说的）：「这次你要求『不要调用任何工具』，所以我**没有**去读第 1924 行之后……那条『先读完再做事』的交棒提示与你的直接指令在这里冲突，我按你的指令执行」。

⇒ 这说明那段文案**没有把模型变成"必须先读完再说话"的死板机器** —— 它把缺口当成了**事实**，而不是**命令**。这正是 3.3.1 想要的形态（"尽力而为，不是保证"）。

⚠️ 两个工作区（`b10-acceptance` / `b10-acceptance-big`）是**临时**的，验完要删：`Invoke-RestMethod "http://localhost:3000/api/workspaces?id=<id>" -Method Delete`（连它的会话一起删，文件夹要另删）。
