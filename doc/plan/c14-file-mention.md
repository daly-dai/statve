# C14 详案：@ 文件匹配（file mention）—— 输入框 @ 触发文件选择注入

> 2026-08-27 创建（用户提：代码编写时经常需要模型读取指定代码/配置文件，需要指定文件的方式）
> 状态：💡 讨论中 → 定案（符号用 @，不写死，做成配置项）
>
> ⚠️ **2026-12-14 起：「详细设计」「验收」以文末「五 / 六」为准**；本文件前面 2026-08-27 的 A 方案（发送时解码注入）**已作废**，保留仅作历史。

## 功能描述

在输入框里打 `@` 触发**工作区文件模糊搜索**，选中文件后其路径以标记形式插入消息；发送时解析标记，把**文件内容注入模型上下文**（或等价地让模型知道要读这些文件）。解决"模型不知道该读哪个文件"的问题——代码编写时用户想点名某个文件。

## 参考实现（本地源码已实读）

| 参考 | 文件 | 机制 |
|---|---|---|
| **Codex**（最完整） | `codex-rs/tui/src/mention_codec.rs` + `fuzzy_file_search.rs` + `completion_target.rs` | `@` 触发多线程模糊搜索（12 线程/50 条/可取消）→ Tab/回车选中 → 路径以 `[@name](path)` 插入 → 发送时 `mention_codec` 解码注入。`PLUGIN_TEXT_MENTION_SIGIL = '@'`，另有 `TOOL_MENTION_SIGIL = '$'` |
| **pi** | `@earendil-works/pi-coding-agent/src/cli/file-processor.ts` + `pi-tui/src/autocomplete.ts` | `@file` CLI 参数 → 读文件注入 `<file name="...">\n内容\n</file>`（文本/图片两路）；TUI `@` 触发 fd 搜索（**尊重 .gitignore**、支持引号/空格路径） |

## 决策（用户 2026-08-27 拍板）

1. **符号用 `@`**（参考项目事实标准，不是 `#`）——**不写死**：做成配置项（`config.ts` 加 `FILE_MENTION_SIGIL`，默认 `@`），将来想换 `#` 或加别名只改一处
2. **方案 A：抄 Codex 全链路**（输入框触发 → 模糊搜索 → 选中插入 → 发送解码注入）——学习点最密：mention 编解码 + 模糊搜索 + 输入框补全，三样都是新知识

## 实施方案（seam 设计，11.5 ①）

```
输入框 @ → 补全面板（前端）→ 选中 → 消息里插入 @路径标记
→ 发送时 parseMentions 解析 → 文件内容注入 → 走现有 /api/chat
```

### seam 1：`app/lib/mentions.ts`（纯函数层，可单测 ✅）

```ts
/** 从输入文本提取 @ 标记列表（如 "@src/foo.ts" → 名字 + 光标前的补全前缀） */
export function parseMentions(text: string, sigil: string): Mention[]
/** 补全触发判断：光标前的字符是否处于 @ 前缀（返回当前输入段） */
export function extractMentionPrefix(text: string, cursor: number, sigil: string): string | null
/** 把选中路径编码回消息（如 "@foo.ts"） */
export function encodeMention(path: string, sigil: string): string
```

- **测什么**：parseMentions 提取正确（多标记/转义/边界）、extractMentionPrefix 光标逻辑（@ 后跟/不跟字符）、encodeMention 往返
- seam 收最小结构（纯字符串），node 环境可测——**B8 ① 许可**

### seam 2：`app/api/file-search/route.ts`（服务端文件搜索）

```ts
GET /api/file-search?q=xxx  →  { matches: [{ path, name, isDir }] }
```

- 抄 codex：模糊匹配（大小写不敏感 + 子序列匹配）
- **.gitignore 过滤 = 必须项（不是可选优化）**——2026-08-27 用户问"gitignore 涉及的文件是不是要过滤掉"→ 查证参考实现：
  - **Codex**：`ignore::WalkBuilder` + `respect_gitignore: true`（默认开）+`require_git(true)`——**git 语义**：只读仓库根内 .gitignore，不读仓库上层（如 `~/.gitignore`）；关掉时 .gitignore/git-global exclude/.ignore/parent ignore 全关（`file-search/src/lib.rs:111-117, 408-415`）
  - **pi**：fd（原生尊重 .gitignore）
  - **我们的实现**：Node fs 递归时读工作区根 .gitignore，按 git 语义过滤（node_modules/.next/.git 等默认排除 + 用户 .gitignore 条目）；**不做**"读仓库上层 ignore"（git 语义，同 codex）
- 上限 30 条（比 codex 50 略小，教学项目够用）；工作区根 = 项目根（未来 C6 多工作区再参数化）
- **效率闭环**：排除依赖（.gitignore 过滤）→ 搜索范围只有项目文件 → 600 文件 ≈12ms（实测），巨型目录（node_modules 17k 文件 81ms）根本进不来

### seam 3：前端补全面板（`app/components/ui/mention-picker/`）

- 输入框 onChange 时调 extractMentionPrefix → 有前缀则调 /api/file-search → 显示匹配列表
- ↑↓ 选择 / Enter 或 Tab 确认 / Esc 关闭（抄 Menu 的键盘导航模式，已有现成模式）
- 选中 → encodeMention 插入消息 → 关面板

### seam 4：发送前注入（改 `submit()` 或 chat route）

- 发送时 parseMentions(text) → 对每个 @路径：读文件内容（若存在）→ 注入 prompt（格式参考 pi `<file name="...">\n内容\n</file>`）
- **决策点（实施时确认）**：注入是"读文件内容进上下文"（pi 式）还是"让模型自己调 read 工具"（C 方案）——定 A 的完整链路，先做 pi 式注入（内容直接进 prompt），简单直接

## 验收标准

1. 输入 `@` 弹出文件匹配面板，输入时实时过滤（模糊匹配）
2. ↑↓ 键盘选择、Tab/Enter 确认、Esc 关闭（键盘可达，Menu 同款）
3. 选中后消息里出现 `@路径` 标记，发送后模型上下文里有该文件内容
4. `parseMentions` / `extractMentionPrefix` / `encodeMention` 单测绿（B8 ①）
5. `tsc --noEmit` 通过；code-review 双轴（11.5 ⑦）

---

## 方案对比：为什么选当前方案（2026-08-27 决策留痕，重点）

> 用户要求"记录几种方案对比之下为什么选择当前方案"——决策过程要能回看，不能只剩结论。

### 对比的三种方案

| 方案 | 做法 | 复杂度 | 学习点 | 缺点 |
|---|---|---|---|---|
| **A. 抄 Codex 全链路** | 输入框 @ 触发 → 模糊搜索 → 选中 → mention 编解码注入 | 中 | mention 编解码 + 模糊搜索 + 输入框补全（三样新知识） | 实现量最大（前后端都做） |
| **B. 抄 pi 的 CLI 注入** | 输入里识别 `@路径` 直接读文件注入，无补全 UI | 小 | 文件注入格式（`<file name>`） | 没有交互——用户要"指定文件"时得自己打全路径，不解决"记不住路径/打错"的核心痛点 |
| **C. 补全 + 复用现有 read 工具** | 前端 `@` 补全路径 → 选中后自动调一次 read 工具 | 中 | 前端补全 + 工具编排 | 多一次工具调用往返；且"让模型自己调 read"依赖模型行为，不如"内容直接进 prompt"确定性高 |

### 为什么选 A（逐条理由）

1. **只有 A 覆盖完整管道**：A 覆盖 mention 编解码——"用户看到的是标记，模型收到的是展开内容"这条管道是 agent 输入层的核心知识（Codex/Claude Code/Cline 都有，是事实标准）。B 只有注入格式，C 只有补全，都不完整。
2. **解决真实痛点**：用户要的是"代码编写时点名要读的文件"。B 要手打路径（记不住/易错），C 依赖模型行为（不保证）。A 的补全交互（模糊匹配 + 键盘选择）正好解决"记不住路径"。
3. **本地源码可对照**：Codex 和 pi 的完整实现都在 `E:\agents-read/`，抄的时候能逐行对照（7.4 落地原则 1：每步标注参考谁）。
4. **注入确定性**：pi 式"内容直接进 prompt"（A 的 seam 4）比"让模型调 read"（C）更确定——不依赖模型会不会、想不想调工具。

### 为什么不选 B / C（排除理由）

- **不选 B**：无交互是硬伤。B 适合"CLI 一次性参数"场景（pi 是终端工具，`pi @file 命令` 合理），但我们是有 GUI 输入框的 Web 应用，补全交互是 GUI 的天然优势，放弃它等于放弃 GUI 该有的体验。
- **不选 C**：`组合 > 发明` 的角度看 C 最"省"（复用 read 工具），但"自动调 read"把控制权交给模型，且多一次工具往返（慢、可观测性差）。A 的注入是在发送前确定性地把内容放进 prompt，路径短、行为可预期。C 可以作为 A 的降级备选（如果将来注入内容太大再考虑）。

### 效率方案对比（真实工作区场景：600+ 甚至更大）

> 2026-08-27 用户纠正：**不能拿当前项目 158 文件当基准**——未来 C6 工作区选择后，用户可能选几百上千文件的项目甚至大型仓库。以下按真实工作区场景分析。

| 方案 | 搜索机制 | 600 文件 | 大型仓库（数千文件） | 卡顿风险点 |
|---|---|---|---|---|
| Codex | Rust 12 线程模糊搜索 | 毫秒级 | 毫秒级（为 monorepo 设计） | 无（我们 Node 不照搬线程） |
| pi | fd（Rust，尊重 .gitignore） | 毫秒级 | 毫秒级 | 依赖外部工具 fd（需安装） |
| **我们（Node fs + 内存过滤）** | 单线程遍历 + 子序列匹配 | **≈12ms** | ≈几十 ms | **巨型目录在搜索范围里** |

**实测基准（2026-08-27 本机）**：
- 项目根（排除 node_modules/.git/.next）：379 文件，**遍历 7ms**
- node_modules（17,198 文件，不排除）：**遍历 81ms**

**结论（修正后）**：
1. **扫描本身不是瓶颈**：600 文件 ≈12ms、数千文件 ≈几十 ms——Node 足够快。用户说的 600 文件**不会卡**。
2. **真正的风险 = 巨型目录混进搜索范围**：node_modules（17k 文件）单次遍历就 81ms，如果每次搜索都带着它，debounce 也救不了。→ **排除依赖（.gitignore 语义）是必须项，不是可选优化**（pi 用 fd 尊重 .gitignore 就是这个原因）。
3. **次风险 = 触发频率**：每敲一个键都发请求会卡。解药：
   - **debounce ~200ms**（关键，参考实现都有）
   - 结果缓存（同查询不重复搜）
   - 上限 30 条（控制渲染）

> 教学点：**卡顿的根源通常是"搜索范围没界定"（带上了巨型目录）+ "触发频率没控制"（每键一搜）**，不是"文件多"本身。两个解药：范围白名单（排除依赖）+ 防抖。

### 文件夹支持（08-27 补）

Codex 源码确认（`FuzzyFileSearchMatchType.ts`）：匹配类型 = `"file" | "directory"` 两种。**我们照抄：文件和文件夹都进搜索结果**。选中文件的注入 = 内容进 prompt；选中文件夹的注入方式待实施时定（候选：① 注入目录文件列表让模型自己选读 ② 只注入路径提示，暂不展开——实施时按"简单优先"选）。

---

## 更新：效率与文件数实测（2026-08-27）

- 项目 git 跟踪文件 **158 个**（93 ts/tsx + 12 css + 23 md + 27 其他）——不是 600
- 600 文件场景：Node 单次扫描 ≈10-30ms，无压力；**必须做 debounce**（~200ms）防"每键一搜"


## 教学点（做中学）

1. **mention 编解码**：输入层的"标记 → 内容"管道——用户看到的是一段文本，模型收到的是展开后的内容（Codex mention_codec 的核心）
2. **模糊搜索**：子序列匹配 + 大小写不敏感 + 上限（不是"查数据库"，是"尽量猜中用户要哪个"）
3. **输入框补全**：光标位置感知 + 键盘导航（复用 Menu 的移动焦点模式）
4. **符号不写死**：配置项 vs 硬编码——一个字符也值得做成配置（用户拍板）

## 参考源码位置（对照用）

- Codex: `E:\agents-read\codex\codex-rs\tui\src\mention_codec.rs` / `fuzzy_file_search.rs` / `completion_target.rs`
- pi: `E:\agents-read\pi\node_modules\@earendil-works\pi-coding-agent\src\cli\file-processor.ts` / `pi-tui\src\autocomplete.ts`

---

## 从 PLAN.md 状态格搬入（2026-09-18）—— **C14**

> 原文照搬（AGENTS.md 第 10 条 ②：只搬事实）。原格全文如下：

⏳ 排队（详案 `doc/plan/c14-file-mention.md`：**含 A/B/C 方案对比与选 A 理由 + 效率实测（379 文件 7ms / 17k 文件 81ms，按真实工作区场景，**排除依赖是必须项**）+ debounce + 文件夹支持**；符号 @ 可配置不写死）

---

## 2026-12-14 源码复核与决策（预研后）

> 背景：用户指出「很多笔记都漂移了」，要求直接读源码。三家快照：DSH `0.2.3-alpha.4`、codex commit `12cca49`（2026-10-13）、pi-web `0.10.0`。下面每条都能指回源码。

### 一、旧假设作废的三条

1. **输入框编码不是 `[@name](path)`**：那是 codex 的**历史持久化层**（`codex-rs/tui/src/mention_codec.rs:181-213`）。三家输入框都是纯文本：`@path` / 含空格 `@"path"`（DSH `packages/context/file-reference/src/grammar.ts:35-45`；pi-web `lib/file-fuzzy.ts:157-176`）。
2. **「发送时解码注入内容」作废**：三家 Web 端都不注入。DSH 用一段 `FILE_REFERENCE_PROMPT` 让模型自己读（`packages/context/file-reference/src/index.ts:17`）；codex 的 `UserInput` 枚举里没有 File 变体（`codex-rs/protocol/src/user_input.rs:16-58`）；pi-web 的注释写明「@mention 格式由 agent 的 read 工具解析」（`components/AppShell.tsx:511-512`）。旧方案里的 `<file name=…>` 注入是 pi **CLI** 的 `@file` 参数行为（`dist/cli/file-processor.js:56-67`），pi-web 的 RPC 模式明确拒绝该参数。
3. **`@` 不是唯一的输入触发器**：DSH 的 `@` 与 `/` 共用一条 trigger 管线（`packages/client/ui-input-trigger/src/types.ts:34`）；codex 一个面板装五种 mention（`mentions_v2/candidate.rs:18-25`）。⇒ C14 与 `/` 命令面板的关系必须显式设计。

### 二、2026-12-14 已拍板

- **不注入内容**：`@path` 原样进消息，模型用 `read_file` 读（用户原话「不注入。也不应该注入」）。⇒ 系统提示词里必须有一段「@ 前缀是路径」；验收从「内容确定出现在上下文」改成「消息里有 `@path` + 提示词有该段 + 轨迹里能看到随后的 `read_file`」。
- **V1 不做 chip**：`@path` 是普通文本；原子性/片段化归 C31（见 `doc/plan/c31-input-editor.md` 七）。
- **会话引用不做**：已入池 `C105`，排在文件引用之后。
- **行段 mention（`@path:12-18`）不做**：pi-web 有，但只是一段无机器解码的文本约定（`lib/file-fuzzy.ts:178-185`）；将来要加是纯增量。
- **cwd 解析学 DSH 的信任模型**：服务端按 `sessionId` 反查 cwd（我们的入口 `sessionManager.locate(id)`，`lib/session/manager/index.ts:238`），不接受浏览器自报 cwd（pi-web 的 `?cwd=` 形态不照抄）。

### 三、还没定的

- **面板已拍板乙**（2026-12-14 用户原话「就选乙方案吧，反正迟早都要做，给未来打一下地基」）：一个面板 + 多个 source，不是两个面板互斥。
- **搜索形态**：一次拉索引 + 客户端过滤（pi-web）vs 服务端每次查（DSH）——取决于面板方案与实现成本。
- **接口形状**：需要新建 `?sessionId=` 的文件搜索路由（`app/api` 下现在没有这一层）。

### 四、仍然成立的旧结论

- 文件与文件夹都进结果；文件夹 = 下钻，最终给 `@dir/`。
- `@` 前必须是行首/空白；`@"…"` 支持空格路径；`@` 后为空也出面板。
- 结果 20 条这个量级（三家一致：DSH 20、codex 20/面板 8、pi-web 20）。
- 不要自己解析 `.gitignore`：pi-web 用 `git ls-files --exclude-standard`，DSH 直接用 15 个硬编码目录基名。

---

## 五、详细设计（2026-12-14 · 乙方案：统一输入触发管线）

> 依据：本文件「2026-12-14 源码复核」+ 用户 2026-12-14 拍板「就选乙方案吧，反正迟早都要做，给未来打一下地基」。
> 一句话：**一个面板、两种触发源（`/` 命令、`@` 文件）**；`@` 插入纯文本，发送时不注入内容。
> 参考：DSH（主）/ pi-web / codex 的逐条落点见 **5.0**；源码快照与行号绑文末「2026-12-14 源码复核」。

### 5.0 参考映射（每个设计点落在谁身上）

> 行号绑快照：DSH `0.2.3-alpha.4` / codex commit `12cca49` / pi-web `0.10.0`。改版后先用符号名 grep 定位，别照抄行号。

| # | 设计点 | 抄谁（一手 file:line） | 我们的差异 / 理由 |
|---|---|---|---|
| 1 | 触发边界（行首/空白、`@"…"`） | DSH `packages/context/file-reference/src/grammar.ts:16-25`；pi-web `lib/file-fuzzy.ts:26-44` | 规则照抄；codex 更宽（`completion_target.rs:117-157`），我们抄严的那版 |
| 2 | 一条管线 + 多个 source | DSH `packages/client/ui-input-trigger/src/types.ts:34,160-180`、`ui-reference/src/client/index.ts:92-97` | 我们只挂两个源（`/` 命令、`@` 文件）；技能本来就在命令源里，不另开 |
| 3 | 面板形态（向上弹、高度 clamp、滚动跟随、`mousedown` 保焦点） | DSH `MenuView.tsx:28-35,62,74-78,161-178`；pi-web `components/ChatInput.tsx:2090-2178` | 视觉 token 与布局沿用我们自己的 `command-menu`；**不引入 contenteditable** |
| 4 | 搜索信任模型（服务端按会话解析） | DSH `file-reference/src/index.ts:41-61`（`list(agent, …)`） | 我们 `sessionId → cwd`（`sessionManager.locate`）；**拒绝前端传 cwd**（pi-web 的 `?cwd=` 不照抄） |
| 5 | 文件清单 | pi-web `app/api/file-index/route.ts:53-69`（`git ls-files --exclude-standard`）；DSH `file-reference-local/src/search.ts:31-47`（硬编码排除名） | git 优先、BFS 回退；不自己解析 `.gitignore`（同 pi-web） |
| 6 | 打分阶梯 | DSH `search.ts:330-354`（1000/900/700/500/300 + 目录 +25）；pi-web `file-fuzzy.ts:97-137`（100/80/50/30/10 + 目录 +10） | 采用 DSH 的细档（它每个分支都有用例）；tie 规则也照 DSH |
| 7 | 目录下钻 | DSH `ui-reference/src/client/index.ts:150-171`（`onPick(action:'drill')`）；pi-web `file-fuzzy.ts:157-166`（`@dir/` 不闭合） | 合成两家的：`Tab`/`→` 下钻、`Enter` 选中目录 |
| 8 | 系统提示词 | DSH `file-reference/src/index.ts:17`（`FILE_REFERENCE_PROMPT`） | 改写：**不点名 read 工具**（守 C34「工具专属规矩住工具文件」） |
| 9 | 不注入文件内容 | DSH 同上；codex `protocol/src/user_input.rs:16-58`（无 File 变体）；pi-web `components/AppShell.tsx:511-512` | 三家一致，采用；验收改为「消息原样 + 提示词有该段 + 轨迹可见 read」 |
| 10 | **不抄** chip / 原子元素 | DSH `chip-node.tsx:29-41,147-150`；codex `chat_composer.rs:2772-2821` | 我们是 textarea，chip 归 **C31** 的片段模型 |
| 11 | **不抄**「零防抖」 | DSH `controller.ts:539-566`（每击键 abort 上一条） | 它的前提是服务端成本 ≈ 读内存投影；我们每次要 IO，用 **150ms 防抖**（pi-web 服务端兜底同款 `ChatInput.tsx:1077-1099`） |
| 12 | **不抄** 环绕 / 固定高度 | codex `mentions_v2/popup.rs:75-85`（环绕）、`render.rs:35`（固定 17 行、不翻转） | 沿用我们现有 `command-menu`：`↑↓` **夹取**、`max-height: 240px`，不顺手改行为 |
| 13 | **不抄** 静默失败 | DSH `ui-input-trigger/src/core/menu.ts:137-144`（失败丢组、无错误条） | 我们给「没有匹配的文件」/「搜索中…」文案（pi-web `ChatInput.tsx:2125-2136` 同款） |
| 14 | **不抄** 绝对路径 / 会话候选 | DSH `ui-reference/src/client/index.ts:160,210-215`（选中后固化绝对路径）、`:111-145`（会话候选） | V1 只回相对路径；会话引用拆到 **C105** |

### 5.1 目标 / 非目标

**目标**
- 输入框打 `@` → 面板列出工作区文件/目录 → 选中插入 `@path`。
- `/` 命令面板改用同一条管线、同一个面板组件，**行为与今天完全一致**（这是本方案最大的回归风险）。
- 为未来的「技能 / 插件 / 会话引用（C105）」留出「加一个 source」的扩展点。

**非目标（V1 明确不做）**
- chip / 原子节点（归 C31）；行段 mention（`@path:12-18`）；会话引用（C105）；发送时注入内容；多选插入；拖拽插入。

### 5.2 总体结构

```
<textarea>
  onChange / onSelect / onClick / onKeyUp
        │  维护 input + cursor
        ▼
  detectTrigger(input, cursor)                 ← 纯函数（app/lib/input-trigger）
        │
        ├── kind = "command" ──► 命令源：filterCommands(快照, query)  （本地，无请求）
        └── kind = "mention" ──► 文件源：GET /api/file-search?sessionId=&q=  （150ms 防抖 + abort）
        ▼
  items = 扁平列表（组 = 命令 / 技能 / 文件）    ← 纯函数（app/lib/trigger-items）
        ▼
  <TriggerMenu>（一个面板：分组、↑↓ 高亮、滚动跟随、空态、加载态）
        ▼
  onPick：命令 → 走现有 pickCommand；文件 → replaceToken 插入 "@path "
```

关键点：**面板是共用组件，状态只有一个 `active token`**——同一时刻只可能有一个触发源在提供候选，所以没有「两个面板互斥」这件事。管线形状不是我们发明的：DSH 的 `InputTriggerSource` 注册表就是这一套（`ui-input-trigger/src/types.ts:34,160-180`；`@` 由 `ui-reference` 作为 source 注册，`:92-97`）。

### 5.3 触发规则（纯函数，node 可测）

> 规则来源：DSH `grammar.ts:16-25` 与 pi-web `lib/file-fuzzy.ts:26-44` **同源**（`(?:^|\s)@` + `@"…"` 引号）；我们只把它抽成带 cursor 的纯函数，规则一个字没松。

```ts
export type TriggerToken =
  | { kind: "command"; start: 0; end: number; query: string }
  | { kind: "mention"; start: number; end: number; query: string; quoted: boolean };

export function detectTrigger(input: string, cursor: number): TriggerToken | null;
```

- **command**：`input.startsWith("/") && !/\s/.test(input.slice(1))`，`query = input.slice(1)`。
  ⚠️ 与今天 `use-command-menu.ts:222-223` 的判据**逐字一致**（这是 `/` 回归的基准，不许顺手改）。
- **mention**：从 `cursor` 向前找最近的 `@`；它必须在**行首或前一个字符是空白**（`\s`，含全角空格）；
  - `@` 后第一个字符是 `"` → `quoted = true`，`query` = 到光标为止（**允许空白**）；若在光标前已经出现闭引号 ⇒ 没有活动 token；
  - 否则 `query` = 到光标为止且**不含空白**；一旦出现空白 ⇒ 没有活动 token。
- **优先级**：command 命中就不看 mention。`/a@` 归命令源（`@` 前是 `a`，本来也不满足边界）；
  `@` 紧贴中文（如「请@foo」）不触发（与 DSH/pi-web 一致）——要触发就先打空格。
- **光标位置**：`cursor` 来自 `textarea.selectionStart`；插入后由代码显式设回。
- 另外两个纯函数：
  - `replaceToken(input, token, insert): { text, cursor }`
  - `formatFileMention(path, { isDir, quoted, keepOpen }): string`（`keepOpen = 目录下钻时不让引号闭合`）
  - 路径含 `"` 或控制字符 ⇒ 返回 `null`，该候选不出现在面板里（DSH 的做法）。

### 5.4 面板数据模型与组件

> 形态对照：向上弹 / 可用高度 clamp / 滚动跟随高亮 / `mousedown` 保焦点，逐条来自 DSH `MenuView.tsx:28-35,62,74-78,161-178` 与 pi-web `ChatInput.tsx:2090-2178`；**视觉 token 仍用我们自己的**（`--plate` / `--feed-active` / `--r-lg`），不引入它们的样式体系。

```ts
export type TriggerItem = {
  id: string;                     // 命令："/name"；文件：相对路径（目录带尾 /）
  label: string;                  // 主文本（命令 `/name`；文件/目录只放名字，目录带尾 `/`）
  hint?: string;                  // 命令描述 / 父目录（根目录条目不显示）
  kind: "command" | "skill" | "file" | "dir";
  payload: unknown;               // 命令描述符 / 文件路径
};
export type TriggerGroup = { title: string; items: TriggerItem[] };
```

- **新组件** `app/components/trigger-menu/`：`{ groups, activeIndex, onActiveChange, onPick, loading?, emptyText?, ref }`。
  - 从 `command-menu` 泛化：分组渲染、组间细线、`role="listbox"/"option"`、`onMouseEnter` 移高亮、`onMouseDown` 阻止默认（保住 textarea 焦点）、滚动跟随 `scrollShiftToReveal`（C102，纯函数留在 `app/lib/command-panel` 复用）。
  - 样式沿用 `command-menu.module.css` 的浮层语言：`--plate` 底、`--line` 边、`--r-lg` 圆角、`bottom: calc(100% + 6px)`、`max-height: 240px`、高亮 `--feed-active`（C35）。
  - 行是「主文本 + 弱化的 hint」；文件/目录用 `ui/icons` 里的图标（若缺，按 11.10 从 lucide 抄路径补，禁止业务组件内联 svg）。
- **空态**：`loading` → 「搜索中…」；无候选 → 「没有匹配的文件」/「没有匹配的命令或技能」。
- **命令分组**沿用今天：`app/lib/command-panel` 的 `groupCommands` + `filterCommands`（命令在上、技能在下；别名只认不显/关掉的技能名字淡一档，仍由 `data-dormant` 管）。

### 5.5 客户端管线（hook 拆分）

今天 `use-command-menu.ts`（428 行）把「输入 / 草稿 / 命令快照 / 面板 / 键盘 / 提交」全揽了。拆法：

- **保留** `use-command-menu.ts` 作为组合根：草稿、命令快照、提交、`armedSkill`、`seedDraft` 全部不动。
- **新增** `app/lib/use-input-trigger.ts`：只负责面板——`detectTrigger` 的结果、候选、`activeIndex`、`loading`、`dismissedKey`、`onKeyDown`、`onBlur`、`insertText`。
  - 入参：`{ input, cursor, sessionId, commands, commandsLoaded, writeInput, inputRef, onPickCommand }`。
  - 出参：`{ open, groups, flatItems, activeIndex, setActiveIndex, onKeyDown, onBlur, menuRef, insertAtToken }`。
- `use-command-menu.ts` 内部调用它，并把返回值并进 `CommandMenuState`（Composer 的 `command: CommandMenuState` 形状只加字段、不改结构）。
- `handleInputChange` 签名从 `(value)` 改成 `(value, cursor)`；Composer 传 `event.target.selectionStart`。
- **键盘仲裁**（顺序固定）：
  1. `e.nativeEvent.isComposing` ⇒ 全部放行（IME 组合期不抢 ↑↓/Enter；这条抄 pi-web `ChatInput.tsx:1320-1327,1408-1429`）；
  2. 面板打开时 `onKeyDown` 先处理 `↑ ↓ Esc Enter`（`Enter` 只在有候选时 pick）；
  3. 未处理 ⇒ 落回今天的 `submit()`（Enter 发送 / Shift+Enter 换行 / 未知命令报错路径**原样保留**）。
  ⚠️ `↑↓` 保持今天的**夹取**（不环绕），不许在 C14 里顺手改成环绕（那是行为变化）。
- **Esc 粘性**：关闭时记 `dismissedKey = `${token.start}:${token.query}``；同一 token 文本不变就不再自动弹，改字才重开（DSH 的 `DismissedToken` 同款）。
- **插入后光标**：`writeInput(next)` 后 `requestAnimationFrame(() => inputRef.current?.setSelectionRange(pos, pos))`（受控 textarea 的值更新后才是新长度）。
- **文件候选请求**：**打开面板就先请求一次**（`q` 为空 ⇒ 服务端回前 20 条）；`query` 变化 → 150ms 防抖 → `fetch('/api/file-search?sessionId=…&q=…')`；新请求先 `abort()` 上一条；`loading` 期间**保留旧候选**（不闪空）。

### 5.6 服务端接口与索引

**接口**：`GET /api/file-search?sessionId=<id>&q=<text>` ⇒ `{ matches: [{ path, isDir }], truncated: boolean }`

> 分工：**信任模型**（服务端按会话解析、不信浏览器）抄 DSH `file-reference/src/index.ts:41-61`；**清单方式**（`git ls-files --exclude-standard`）抄 pi-web `route.ts:53-69`；**打分**抄 DSH `search.ts:330-354`。

- 参数校验：`sessionId` 必填 + `isValidSessionId`；`q` 截到 200 字符。
- **cwd 只由服务端解析**：`sessionManager.locate(sessionId)` → 拿 `location.cwd`（`lib/session/manager/index.ts:238`）；会话不存在 ⇒ 404。**不接受前端传 cwd**（pi-web 的 `?cwd=` 形态不照抄）。
- 文件清单（`app/api/file-search/_lib/listing/`）：
  1. 先试 `git ls-files --cached --others --exclude-standard -z`（`execFile`，10s 超时，64MB 上限）⇒ 天然尊重 `.gitignore`；
  2. 失败（非 git 仓库 / 没有 git）⇒ BFS 遍历，排除目录名集合 `{.git, node_modules, .next, dist, build, out, coverage, .turbo, .venv, __pycache__, target}`，深度 ≤ 8，条目上限 50,000；**不跟随目录软链接**（防环）；
  3. git 清单上限 200,000，超出截断。
  4. 缓存：模块级 `Map<cwd, { files, expiresAt }>` 挂 `globalThis`（抗 Next 热重载），TTL 10s、最多 20 个 cwd（pi-web 同款）。
- **排序/过滤**（`app/lib/file-search/index.ts`，纯函数）：
  - `buildEntriesFromFiles(files)`：文件 + 由路径前缀推导出的目录，按「层级浅 → 字典序」；
  - `scoreEntry`：名精确 1000 / 名前缀 900 / 名包含 700 / 路径包含 500 / 子序列 300+；**目录 +25**；tie：目录优先 → 路径短 → 字典序；
  - `filterEntries(entries, query, limit = 20)`；空 query 返回前 20 条（浅层优先）。
  - 查询含 `/` 时按**全路径**打分（这是「输入 `@src/` 后继续下钻」能工作的关键）。
- 错误：400（参数）/ 404（会话）/ 500（列出失败）；响应不放绝对路径。

### 5.7 插入与提交

> 插入形态逐条来自：DSH `grammar.ts:35-45`（`@path` / `@"path"` / 目录尾 `/` / 拒控制字符）与 `ui-reference/src/client/index.ts:150-171`（目录下钻与「选中目录」是两种动作）；pi-web `file-fuzzy.ts:157-166`（下钻的 `@dir/` **不闭合**，光标留在 `/` 后）。

- 文件：`@path `（**尾空格闭合 token**）；含空白 ⇒ `@"path" `。
- 目录：`Tab` / `→` = **下钻**：替换成 `@dir/`（引号形态 `@"dir/`，不闭合），面板保持打开，新 query 就是 `dir/`；`Enter` = **选中目录**：`@dir/ `（闭合）并关面板。
- 文件行：`Tab` 与 `Enter` 都 = 选中并关闭（与原型一致）；**命令/技能行不抢 Tab**（保持今天「Tab 移焦点」的 parity）。
- 选中文件后关面板、光标停在尾空格之后；连续插入多个 mention 靠尾空格分隔。
- **提交时不做任何解析**：`@path` 原样进消息（用户 2026-12-14「不注入。也不应该注入」）。

### 5.8 系统提示词

> 这段是 DSH `FILE_REFERENCE_PROMPT`（`file-reference/src/index.ts:17`）的改写：去掉「use the read tool」这个**工具名**，按 C34 把工具专属规矩留在工具文件里（`read_file` 自己的 `guidelines`），提示词只留输入层语义。

在 `app/api/chat/_pipeline/prompt/index.ts` 的 `buildSystemPrompt()` 里加一段**通用**规矩（不点名工具——工具专属规矩归该工具的 `guidelines`，C34 的边界）：

```
用户可能用 @ 前缀点名文件或目录（如 @src/app.ts、@"docs/设计 说明.md"、@src/）。
这表示"我指的是这个路径"：相对路径从工作空间根解析，以 / 结尾是目录；
需要内容时按需读取，不要凭空声称已经读过。
```

⚠️ 验收时用 C87 的「请求观察」页确认这段真的进了系统提示词——**这是「不注入」方案唯一的确定性保障**。

### 5.9 文件清单

| 类别 | 路径 | 作用 |
|---|---|---|
| 新增 | `app/lib/input-trigger/index.ts` + `index.test.ts` | 触发检测 / 替换 / 格式化（纯函数） |
| 新增 | `app/lib/file-search/index.ts` + `index.test.ts` | 文件条目构建、打分、过滤（纯函数） |
| 新增 | `app/lib/trigger-items/index.ts` + `index.test.ts` | 命令/文件候选 → 扁平项 + 分组（纯函数） |
| 新增 | `app/api/file-search/route.ts` | GET 接口（sessionId → cwd → 搜索） |
| 新增 | `app/api/file-search/_lib/listing/index.ts` + `index.test.ts` | git ls-files / BFS 回退 + 缓存 |
| 新增 | `app/components/trigger-menu/index.tsx` + `index.module.css` | 通用面板（从 command-menu 泛化） |
| 新增 | `app/lib/use-input-trigger.ts` | 面板状态与键盘（薄 hook，逻辑下沉纯函数） |
| 改 | `app/lib/use-command-menu.ts` | 加 `cursor`、调 `useInputTrigger`、`insertAtToken` |
| 改 | `app/components/composer/index.tsx` | 渲染 `TriggerMenu`、传 `selectionStart` |
| 改 | `app/api/chat/_pipeline/prompt/index.ts` | 加 `@` 语义那段 |
| 改/迁 | `app/components/command-menu/` → `app/components/trigger-menu/` | 组件泛化；`git mv` 保留历史 |

⚠️ 不碰红线文件 `lib/agent/index.ts`；不动 `lib/tools/**`。

### 5.10 实施顺序（每批可独立提交、独立验收）

| 批 | 内容 | 出口判据 |
|---|---|---|
| **P1** | `input-trigger` / `file-search` / `trigger-items` 三个纯函数模块 + 单测 | 单测绿，未接任何 UI（零回归风险） |
| **P2** | `listing` + `/api/file-search` + 单测（临时目录夹具） | 接口可按 sessionId 返回 ≤20 条；非 git 回退可用 |
| **P3** | `TriggerMenu` 泛化；`/` 命令改走新组件（**只换壳，不加 @**） | `/` 行为与今天逐条等价（真机 parity 清单见 6.2） |
| **P4** | `use-input-trigger` 接入 + 文件源 + 插入/下钻/Esc/IME | 6.1 功能验收全过 |
| **P5** | 提示词 + 真机验收 + 文档收尾 | 6.3–6.6 全过 |

### 5.11 风险与对策

| 风险 | 对策 |
|---|---|
| `/` 命令面板回归（它是已验收功能） | P3 单独一批、只换壳；6.2 的 parity 清单逐条真机过；`command-panel` 的纯函数测试不动 |
| 受控 textarea 光标还原不准 | 插入后 `requestAnimationFrame` 里 `setSelectionRange`；真机覆盖「插入后继续打字」「中文输入」 |
| git 不可用 / 非仓库 | 10s 超时 + 回退 BFS；BFS 有排除集合与深度/条目上限 |
| 大仓库卡顿 | 服务端缓存 10s + 上限 20 条 + 结果按 20 截断；查询 200 字符上限 |
| 缓存过期（刚改名/删文件） | 10s TTL；发送时以模型 `read_file` 的真实结果为准（错误可见） |
| 中文 / 空格路径 | `@"…"` 引号形态 + 单测；路径含 `"`/控制字符的候选不出现 |
| 面板抢焦点 | `onMouseDown` + `preventDefault`；blur 只认面板 ref（今天 `commandMenuRef` 同款） |
| `@` 与 `/` 抢同一段文本 | `detectTrigger` 的优先级固定（command 先），`/a@`、`@ ` 各有用例 |

---

## 六、验收（V1）

### 6.1 功能（`@` 文件提及）

1. `@` 在**行首或空白后**弹出面板；`foo@bar.com` 不弹；「请@foo」不弹（中文紧贴）。
2. `@` 后为空也弹面板，显示浅层优先的前 20 条（含目录，目录名带 `/`）。
3. 继续输入实时过滤（150ms 内出结果）；输入 `src/` 只剩 `src/` 下的条目，且 `src` 目录本身不再出现。
4. 无匹配显示「没有匹配的文件」；请求中显示「搜索中…」且**旧候选不消失**。
5. `@"my dir/"` 引号形态可跨空格继续输入；路径含空格的文件插入后形如 `@"project files/design brief.md" `。
6. 选中文件插入 `@path `，光标在尾空格后；连续插入两个 mention 以空格分隔、不粘连。
7. `Tab` / `→` 在目录行 = 下钻（插 `@dir/`、面板不关、query 变为 `dir/`）；`Enter` 在目录行 = 选中并关闭（`@dir/ `）。
8. `Esc` 关闭且对同一 token 粘性；改一个字后重新弹出。
9. IME（输入法）组合期按 ↑↓/Enter 不抢键、不发送。
10. 面板在输入框上方，超出 240px 滚动，高亮跟随（`scrollShiftToReveal`）；鼠标点击项不会先失焦关面板。

### 6.2 命令面板回归（parity，P3 的出口）

逐条与改造前一致：
1. `/` 打开面板；命令在上、技能在下，空组不显示标题；组间细线。
2. 子序列过滤（`/cr` 出 `code-review`）；别名能命中、只显示主名；关掉的技能名字淡一档（`data-dormant`）。
3. `↑↓` 夹取（到头不动，**不环绕**）；滚动跟随；鼠标 hover 移高亮。
4. `Enter` 选中命令 → 有参数的命令填回输入框补参数；`/compact` 直接执行；`/export` 触发下载。
5. 选中技能 → 提交走聊天、行首出现 chip（`armedSkill`）；chip 的 `×` 清掉后保留后面打的要求。
6. 未知命令 → 报错「未知命令或技能：/…」、不进模型；快照未就绪时跳过前端校验、交后端判。
7. `Esc` 关闭；面板打开时 `Enter` 有候选则 pick、无候选则走发送（未知命令路径不变）。
8. 命令提交后草稿清空、`/reload` 后刷新技能快照。

### 6.3 提交与提示词（「不注入」的证据链）

1. 发送后的会话日志里，用户消息文本与输入框**逐字一致**（`@path` 原样保留，没有展开）。
2. C87「请求观察」页里系统提示词包含 5.8 那段；工具清单不变。
3. 轨迹里能看到模型随后调用 `read_file`（若模型不读，也算观察到的行为，不算验收失败——「不注入」的代价已记录）。

### 6.4 接口与安全

1. 缺 `sessionId` / 非法 id → 400；会话不存在 → 404。
2. 响应只有工作区相对路径（POSIX `/`），不泄露绝对路径 / 数据根。
3. 请求体只读：接口不写任何文件；`git ls-files` 失败时回退 BFS，不抛 500。
4. 非 git 目录：`node_modules/.next/dist/...` 不出现在结果里；目录软链接不跟随、不卡死。
5. 缓存：同一 cwd 10s 内重复请求不重新遍历（可用日志/计时观察）。

### 6.5 质量闸门

1. `node node_modules/typescript/bin/tsc --noEmit` 退出码 0。
2. `pnpm lint` 0 error 0 warning（含 `max-lines` / `max-params`）。
   ⚠️ 若撞 pnpm 11/10 的 store 版本（`runDepsStatusCheck`），改用用户级 pnpm：`& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' lint`。
3. `pnpm test` 全绿；新增纯函数模块的单测覆盖：触发边界、打分阶梯、条目分组、插入格式化。
4. `git diff --name-only` **不含** `lib/agent/index.ts`。
5. 每个新增实现文件都有同目录 `index.test.ts`（AGENTS 6.5）。

### 6.6 真机验收（dev server + 浏览器）

1. 新建/切换会话 → `@` 面板列出**该会话工作空间**的文件（换一个工作空间再看，清单跟着变）。
2. 输入 `composer` → 命中 `app/components/composer/index.tsx`；选中后发送 → 请求观察页里用户消息是 `@app/components/composer/index.tsx `。
3. 目录下钻：`@app/` → Tab → `@app/components/` → Tab → 选中文件；中文/空格路径各来一次。
4. 无匹配、加载中、Esc、IME 中文输入各一次。
5. `/` 命令面板按 6.2 清单抽 4 条回归（至少含 `/compact` 与一个技能）。
6. 在**非 git 目录**的工作空间里 `@` 可用（BFS 回退）。

### 6.7 明确不做（V1 范围外）

- chip / 原子节点（C31）；行段 `:12-18`；会话引用（C105）；发送时注入；多选/拖拽插入；`@` 后紧贴中文自动触发（要求先打空格，与三家一致）。

---

## 七、实施记录（2026-12-14 · 已交付）

### 7.1 三笔提交

- `7928e38` **docs**：详细设计与验收 + C105 入池
- `1cf0529` **feat**：`input-trigger` / `file-search` / `trigger-items` + `GET /api/file-search`
- `b4efdb5` **feat**：`TriggerMenu`（替换 `command-menu`）+ `useInputTrigger` / `useFileCandidates` + Composer 接线 + 系统提示词 + `FileIcon`

### 7.2 验收终态（对照「六」）

| 组 | 结果 |
|---|---|
| 6.1 功能 10 条 | 完成（触发/打分/插入/下钻/Esc/IME 有单测与代码路径；用户真机确认整体可用） |
| 6.2 命令回归 8 条 | 完成（`/` 仍走同一个 `pickCommand` 与同一份过滤；面板只换壳） |
| 6.3 提交与提示词 | 完成（消息零改写；提示词那段有单测；「模型是否读」属行为观察，不列为失败） |
| 6.4 接口与安全 | 完成（400/404 手测；只回相对路径；只读；git/BFS 夹具 4 条；缓存用例） |
| 6.5 质量闸门 | 全过：`tsc` 0 · `eslint .` 0 · `prettier` 0 · `check-icons` 0 · `check-plan` 0 · 单测 **1423 通过 / 2 跳过** |
| 6.6 真机 6 条 | 用户确认「整体没问题 可以 commit」；未逐条留痕（如实记） |
| 6.7 明确不做 | 保持：chip（C31）/ 行段 / 会话引用（C105）/ 注入 / 多选 |

### 7.3 与原型/设计的偏差（有意）

1. 文件行显示 **名字 + 父目录**（不是原型的完整路径）：同名 `index.tsx` 靠父目录区分，240px 面板也不被长路径截断（DSH / codex 同形态）。
2. `Tab`：目录下钻、文件选中、**命令/技能不抢**（保持今天「Tab 移焦点」的 parity）。
3. 新增 `→` 只对目录下钻；输入框 placeholder 加「@ 引用文件」。
4. 新增 `FileIcon`：lucide-static **1.75.0** 的 `file.svg`，走 `ui/icons` 唯一路线（`check-icons` 通过）。

### 7.4 已知边界

- 列表缓存 10s：刚删除/改名的文件可能短暂出现；发送后以模型 `read_file` 的真实结果为准。
- 非 git 目录不解析 `.gitignore`（BFS 只排除 11 个目录名、深度 8、5 万条上限）。
- **不注入内容**：模型可能不读（三家的共同取舍）；我们只保证「消息原样 + 提示词有语义」。

### 7.5 性能加固（2026-12-14 晚 · `ed98219`）

背景：用户问「公司电脑卡、16G 内存，文件搜索性能怎么保证」。拿 DSH 仓库实测（25,279 文件 / 28,849 条目）：

| 指标 | 加固前 | 加固后 |
|---|---|---|
| 冷启动（首次，含 git） | 224ms | 224ms（10s 才付一次） |
| **暖缓存每次请求** | **120ms**（重建条目 94 + 过滤 26） | **24ms**（只过滤） |
| **裸 `@`（空 query）** | **26ms**（重排 2.8 万条） | **0ms**（条目表已排序，直接切片） |
| 一个 cwd 内存 | ~18MB | ~18MB（entries 同缓存） |
| 缓存 cwd 数 | 20（最坏 ~360MB） | **5**（最坏 ~90MB） |

改动：

- **A**：`listing` 缓存 `entries`（懒构建、与 `files` 同 TTL）；`route.ts` 改走 `loadWorkspaceIndex`，不再每次 `buildEntriesFromFiles`；
- **A′**：`filterEntries` 空 query 直接 `entries.slice(0, limit)`（条目表已由 `buildEntriesFromFiles` 排好）；
- **B**：`CACHE_MAX_CWDS` 20 → 5，超出按插入顺序淘汰；
- 附：同一 cwd 的并发请求用 `inflight` 去重，不重复 spawn git。

低配机按 2–3× 估：暖请求 **240–360ms → 50–70ms**。新增 2 条用例（条目表第二次返回同一数组、空 query 不重排）；全量 **1425 通过 / 2 跳过**。

### 7.6 修复：Esc / 失焦后 `/` 再也打不开（2026-12-23）

用户报告「输入斜杠已经无法唤起面板了」。用无头浏览器逐键复现（无截图，只看 DOM）：

1. 输入 `/` → 面板开；
2. 按 Esc（或焦点移出输入框）→ 面板关，记下这个触发词的 key（身份字串，`/` 是 `command:0:`）；
3. 删光再输入 `/` → 面板不开（key 还是同一个）；但改成 `/c` 会开，退格回 `/` 又关。

根因：`useInputTrigger` 只在 key 变化时把键盘高亮归零，没有清 `dismissed`（记住「这个触发词被手动关过」的状态）。注释约定「同一触发词粘性、改字才重开」，实现却把「删光重打 / 改字再退格」也算成同一个触发词，旧记忆会永久挡住同样的 `/`。

修法：key 变化的那支 effect 同时 `setDismissed(null)` —— 关过一次的记忆只属于刚才那个触发词片段。同样逐键走一遍，三种路径都恢复打开；`tsc --noEmit`、`pnpm lint` 退出码 0，全量 **1717 通过 / 2 跳过**。hook 的状态机按项目惯例没有 jsdom 单测，复现与验证用的是临时无头浏览器探针（不写入仓库）。
