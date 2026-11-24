# B10 · 工作区记忆文件注入

> **这是「攒材料」阶段的需求文件**（`AGENTS.md` 第 10 条 ②）。**状态在 `PLAN.md` 需求池那一格 —— 本文件不写状态。**
> **素材来源**：`PLAN.md` 需求池 B10 行（2026-09-18 搬入）+ 2026-11-24 那次"注入机制"调查（四家一手源码）。
> ⚠️ **「详细设计」与「验收」仍然是空的 —— 没定案就不许开工。**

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
| **DSH** | 会话历史里一条 **user 消息**（`<system-reminder>` 框） | 每 pre-step 检查可见性 | 被压掉 → **重灌一份**（`src/index.ts:181-204`） | 用户级两条链 + 工程根（`.git`）→cwd；**两条链各 64KB** |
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
| **超长怎么裁** | 不裁 / 封顶截断 | 不裁（pi）、32KB（codex）、各 64KB（DSH） | **64KB 截断**并写明"已截断" —— 我们自己的 `AGENTS.md` 是 **40592 字节**，用 codex 的 32KB 第一天就砍掉自己 1/5 |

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

**C 的失效是静默的**，比 A/B 都难发现 —— 这是选 A 的主要理由。A 的适用边界是**预算**：64KB（约 1 万 token）以内划算；记忆长到几十万字时，必须改成"指路 + 检索"。

### 2.5 六个默认值（写详案时按这个填，除非用户反对）

1. **文件名**：只认 `AGENTS.md`（不认 `CLAUDE.md` —— 那是兼容别人仓库用的，自用不需要）
2. **读多深**：只读工作区根那一份，**不向上爬**（围栏根 = 工作区，往上爬也读不到；这是和 DSH/codex 的**结构性差异**，不是偷懒，要写进详案免得以后有人照抄）
3. **上限**：64KB，超了截断并在节标题里写"已截断"
4. **缓存**：每请求读一次，不做缓存（重读不改变字符串 ⇒ 前缀不变 ⇒ 缓存照样命中）
5. **形态**：`## 工作区说明` 一节 + 一句"这段来自工作区文件、是用户写的规矩"，不用 XML 框
6. **落盘**：把每次 run 的 `systemPrompt` 写进会话目录（`system.<runId>.txt`），否则"改了文件导致行为变了"查不出来

## 三、详细设计

> ⛔ **未定案。** 待 2.4 那个问题拍板后补本节 +「验收」才能进迭代（`PLAN.md` 的开工门禁）。
> **本节现在只允许写"推荐方案"，不许写成既定设计** —— 用户 2026-11-24 明确说「先挂着」。

## 四、验收（怎么算做完）

（池子行原文）记忆文件写一条规矩 → 新会话模型遵守；文件不存在行为不变

**将来拆成可测的三条**（定案时搬进迭代）：

1. 文件不存在 → `buildSystemPrompt` 输出与今天**逐字节相同**
2. 文件存在 → 提示词里出现那一节，且含文件正文
3. 超上限 → 出现"已截断"字样，正文长度 ≤ 预算

## 五、这一步没做什么（免得以后重查）

- **没有**照 DSH 做"热发现嵌套目录"：需要跟踪 `read`/`write`/`edit` 落到的目录，`files.ts` 那 22KB 全为它。
- **没有**做去重：只读一份，无可去重。
- **没有**做"更新/移除通知"：内容不在会话历史里 ⇒ 不存在陈旧副本，也就不需要通知。
- **没有**做 codex 那种"注入内容防伪标记"：我们的审批由按钮决定，不读消息内容 ⇒ 暂时天然成立。但**这条要留着**，将来若把审批判断建立在消息内容上，它就是必需的。
