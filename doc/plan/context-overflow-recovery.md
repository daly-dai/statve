# C161 + C162 · 上下文溢出：工具输出上限 + 压缩切点按 token

> **状态在 `PLAN.md` 的需求池行里 —— 本文件不写状态。**
> 关联：**B23**（run 内上下文自保，另项、未做）· 本文件只定 **C161 / C162**。
> 触发：2026-12-30 Owner 报「pi-web 工作空间会话 `s_2026-12-29T08-51-22-809Z_6851k8`：工具返回的内容把上下文瞬间打到 100%，然后不会自动压缩，直接任务失败」。

## 一、需求（池子行原文）

### C161

**工具输出无上限（直接诱因）**：`list_files` 递归列出整棵树、不跳 `node_modules`（实测一次 58,351 行 / 339.6 万字符）；`find` 命中数也无上限。给两者加条数与字符上限、截断提示；`listFiles` 递归跳过 `node_modules`。`read_file` / `grep` / `bash` / `web_fetch` 已有上限

### C162

**压缩切点按 token**：`prepareCompaction` 现在在「消息条数 ≤ keepRecentMessages（默认 8）时直接放弃压缩」，且保留区按条数取——一条超大工具结果只要落在最近 8 条里就永远留在上下文。改为按 `keepRecentTokens` 预算从尾部找切点（切点只落在非 toolResult 消息上），去掉条数门槛；自动与手动 `/compact` 共用

## 二、依据（2026-12-30 实测）

> 术语：**token**（模型容量的计量单位；本项目估算按「2 个字符 ≈ 1 token」）；**上下文窗口**（模型一次请求最多能读进去的 token 数）；**自动压缩**（把旧消息交给模型写成摘要、替换原文，腾出窗口）。

### 2.1 现场（真实会话数据）

会话文件：`C:\Users\25082\.statve\sessions\--E-agents-read-pi-web--\s_2026-12-29T08-51-22-809Z_6851k8\session.jsonl`
轨迹文件：同目录 `trace.run_2026-12-30T03-50-06-460Z_2kqos8.jsonl`

| 事实 | 数值 / 位置 |
|---|---|
| 用户消息 | 「简单介绍一下这个项目吧」 |
| 模型第一轮调用 | `list_files`（path `.`）+ `read_file`（`package.json`） |
| `list_files` 输出 | **3,395,991 字符 / 58,351 行**；其中 **56,547 行** 以 `node_modules\` 开头；JSON 行 7.48MB（反斜杠转义后） |
| statve 自己的估算 | `estimateTokens`（2 字符 ≈ 1 token）= **1,699,672 tokens**；窗口 1,048,576 → 约 162%，圆环显示 100% |
| 模型服务端实际计数（第二次请求） | 请求 **1,112,222 tokens**（消息 1,099,606 + 预留输出 12,616）> 上限 1,048,576 → `400 invalid_request_error`「maximum context length」 |
| 结果 | assistant `stopReason: "error"`；会话 5 条 message、**0 条 compaction**；run 内没有任何压缩事件 |

### 2.2 为什么自动压缩一次都没发生（三层，缺一不可）

1. **时机**：`maybeCompact` 只在 `runAgentLoop` 返回之后由 pipeline 调一次（`app/api/chat/_pipeline/index.ts:241`）。工具结果在循环中间追加，下一轮模型请求之前没有任何「看一眼上下文多大了」的检查 → 直接把超限请求发出去撞 400。（这条已记在池子 **B23**，要动红线 `lib/agent/index.ts`。）
2. **门槛**：就算走到了 `maybeCompact`，`prepareCompaction` 在 `messageEntries.length <= keepRecentMessages` 时直接返回 `undefined`（`lib/session/store/index.ts:313-318`）。本会话只有 5 条消息 ≤ 8 ⇒ 不管 token 多大都判「不用压」。手动 `/compact` 走同一个函数（`lib/commands/compact/index.ts:82`），也回「没有可压缩的历史。」——**这条会话连手动都救不回来**。
3. **切点**：按「最近 N 条消息」取保留区（`lib/session/store/index.ts:344-355`）——即使消息超过 8 条，那条 7.4MB 的工具结果（第 3 条）也在「最近 8 条」里，会被原样留下，压缩完仍超窗。配置里已有 `keepRecentTokens: 20_000`（`lib/config/index.ts:102`），但压缩从未使用它。

### 2.3 各工具输出上限现状

| 工具 | 上限 | 位置 |
|---|---|---|
| `read_file` | 2000 行 / 50KB 先到先停；单行超 50KB 只回提示 | `lib/tools/read/index.ts` · `window` |
| `grep` | 默认 50 条匹配，每行 200 字符 | `lib/tools/grep/index.ts:34-37,57-60,76` |
| `bash` | 滚动缓冲 `config.bash.maxOutputChars` | `lib/tools/bash/bash-runner/index.ts:125-171` |
| `web_fetch` | 输出 200,000 字符封顶 | `lib/config/index.ts:247`, `web-fetch/render` |
| `list_files` | **无上限，且递归整棵树（只跳隐藏项）** | `lib/tools/list/index.ts:36-39` · `lib/tools/shared/index.ts:22-42` |
| `find` | **命中数无上限** | `lib/tools/find/index.ts:48-55` |

pi 对照：`ls` 只列当前一层，默认最多 500 项，输出按 50KB 截断（`E:\agents-read\pi\packages\coding-agent\src\core\tools\ls.ts:10-13,22,154`；`truncate.ts:12` `DEFAULT_MAX_BYTES = 50 * 1024`）。

### 2.4 摘要请求本身不会炸

`serializeConversation` 把每条 toolResult 截到 2000 字符（`lib/summarize/index.ts:25-26,144-151`）。所以只要切点把超大工具结果放进「待压缩区」，压缩本身是能跑的。

### 2.5 pi 的对应做法（一手对照）

- 切点按 token 预算从尾部累计（`compaction.ts:791-818`：`accumulatedTokens >= keepRecentTokens` → 在 cutPoints 里选 `>= i` 的；cutPoint 只有 user / assistant 等，**不含 toolResult**，`:353-366`）。
- `prepareCompaction` 只用 token 预算，没有「消息条数 ≤ N 不压」的硬门槛（`compaction.ts:861-925`）。
- 回合一结束 / 下一次助手回答前都会检查阈值并压缩（`agent-session.ts:892-901,3356-3358`），溢出错误还会「压缩 → 重试一次」（`:3210-3221,3278-3294`）——这部分对应 **B23**，不在本批。

## 三、详细设计

### 3.1 C161：工具输出上限

1. **`listFiles` 递归跳过 `node_modules`**（`lib/tools/shared/index.ts`）：目录名等于 `node_modules` 时不进入。显式把 `path` 指到 `node_modules` 时仍从该目录开始列（只跳过它内部的嵌套 `node_modules`）。隐藏项照旧跳过。`grep` / `find` 共用同一个 walker，因此也不再递归进依赖目录（这是预期行为）。
2. **`list_files` 封顶**（`lib/tools/list/index.ts`）：可见条目上限 `500`（对齐 pi `ls`），正文再按 `50_000` 字符截断（复用 `truncate`，超出会带「截断 N 字符」提示）。超出条目数时正文追加一句「共 N 项，只显示前 500 项；用 path 指定子目录继续看」。`details` 里带 `entries`（可见的那部分）、`total`、`truncated`；不把全量列表留在 `details` 里（否则会话文件仍会膨胀）。
3. **`find` 封顶**（`lib/tools/find/index.ts`）：命中上限 `500` + 正文 `50_000` 字符截断，同样追加可照做的提示；`details` 带可见 `hits`、`total`、`truncated`。
4. **工具说明**：`list_files` 描述补一句「递归列出，跳过隐藏项与 node_modules」；`grep` / `find` 描述补一句「递归搜索跳过 node_modules」。
5. 常量：上限值放在 `lib/tools/shared/index.ts` 导出（`MAX_LISTED_ENTRIES = 500`、`MAX_TOOL_OUTPUT_CHARS = 50_000`），两处共用一份，不各写一个数。

**影响面**：`lib/tools/shared/index.ts`（walker + 常量，`grep` / `find` / `list_files` 共同经过）、`lib/tools/list/index.ts`、`lib/tools/find/index.ts`，及各自单测。**不含红线文件**。

### 3.2 C162：压缩切点按 token

1. **签名**：`prepareCompaction` 改成对象入参（两个数值含义变了，避免调用处「第二个参数是条数还是 token」读不出来）：
   ```ts
   prepareCompaction(options: {
     maxApproxTokens: number;   // 触发阈值：tokensBefore <= 它就不压
     keepRecentTokens: number;  // 保留区预算
   }): CompactionPreparation | undefined
   ```
2. **去掉条数门槛**：只保留「`tokensBefore <= maxApproxTokens` → 不压」；去掉 `messageEntries.length <= keepRecentMessages`。
3. **按 token 预算找保留区起点**（新私有纯函数，与 pi `findProjectedCutPoint` 同构的简化版）：
   - 候选切点 = 下标在 `[summarizeStart, len)` 且消息 role **不是** `toolResult`（user / assistant 等）的消息条目；这样保留区第一条永远不会是 toolResult → 不产生孤儿 tool（(工具结果前面没有对应的助手调用)）。
   - 从尾部往前累加 `estimateMessageTokens(message)`（与 `estimateTokens` 同一把尺，含思考）；累加到 `>= keepRecentTokens` 时，取「下标 `>=` 当前 i 的第一个候选切点」，没有就取最后一个候选（同 pi 的 `find(...) ?? cutPoints[last]`）。
   - 如果累完都没到预算（整个待压段都在保留预算内）→ 返回 `undefined`（没什么可压；手动 `/compact` 也会因此返回「没有可压缩的历史。」）。
   - 切点 `<= summarizeStart`（没有可摘要的消息）→ 返回 `undefined`。
4. **配置**：`ProviderConfig` 去掉 `keepRecentMessages`、`compactKeepRecent()` 改名 `compactKeepRecentTokens()` 返回 `provider.keepRecentTokens`；`KEEP_RECENT_MESSAGES` 环境变量口子随之移除。`maybeCompact` 与 `compactNow` 都改成传对象、保留预算取 `compactKeepRecentTokens()`。
5. **摘要链路不动**：`summarizeAndCommit` / `generateSummary` / `serializeConversation` 保持原样（2.4 已确认 toolResult 会截到 2000 字符）。

**影响面**：`lib/session/store/index.ts`（`prepareCompaction` + 私有 helper）、`lib/config/index.ts`（provider 字段 / helper）、`app/api/chat/_pipeline/compact.ts`、`lib/commands/compact/index.ts`，及 `session/store`、`config`、`commands/compact` 的单测。**不含红线文件**。

### 3.3 不在本项范围

- **B23（run 内上下文自保）**：每轮工具执行后检查阈值并在 run 内压缩、以及溢出错误「压缩 → 重试一次」。要动 `lib/agent/index.ts`：按 AGENTS 红线先精读 pi（本节 2.5 已读 `prepareNextTurnWithContext` / `_compactBeforeNextAssistantResponse` / `_checkCompaction`）→ 展示对照 → 用户拍板 → 独立 commit。**本批不做**；本批的两层保证的是「单个工具输出有上限 + 手动 `/compact` 能把卡死的会话救回来」。

## 四、验收

### C161

- [x] `listFiles` 递归不进入 `node_modules`（临时目录放一个 `node_modules/x` 与一个 `src/y`，结果只含 `src/y`）；显式 `path: "node_modules"` 仍能列它自己的直接子项。
- [x] `list_files` 对 >500 项的临时目录：正文只含前 500 项 + 「共 N 项，只显示前 500 项」，`details.entries.length === 500`、`details.total === N`、`details.truncated === true`。
- [x] `list_files` 对超长路径/名字使正文 >50,000 字符：正文带截断提示，长度受控。
- [x] `find` 对 >500 个命中：只回前 500 + 总数提示，`details.total / truncated` 正确。
- [x] 既有 `list_files` / `find` / `shared` / `grep` 用例全绿（小目录仍递归、隐藏项仍跳过）。

### C162

- [x] 5 条消息、其中一条 toolResult 约 100 万估算 token：`prepareCompaction({ maxApproxTokens: 1, keepRecentTokens: 20_000 })` 返回准备结果；`messagesToSummarize` 含那条大 toolResult；`firstKeptEntryId` 不是 toolResult；`tokensToSummarize > 20_000`（验证「不再被条数门槛挡住、按 token 保留」）。
- [x] 消息很少但总量 ≤ `keepRecentTokens`：返回 `undefined`（没什么可压）。
- [x] 保留区第一条永远不是 toolResult（包含「累加跨线正好落在 toolResult 上」的用例：回退到它前面的 assistant / 更早候选，不产生孤儿 tool）。
- [x] 正常切点：10 条各 5000 字符用户消息、`keepRecentTokens: 20_000` → 压掉前 2 条、保留后 8 条；`previousSummary` 第二次压缩仍带上；第二次同样调用返回 `undefined`（待压区为空）。
- [x] `compactNow`：10 条各 5000 字符 → 成功且 `summarizedCount === 2`、`tokensSummarized === 5000`；第二次 → `null`；空会话 → `null`。
- [x] `maybeCompact` 的经济性检查（`minCompactTokens`）行为不变。
- [x] `tsc --noEmit` / 全量 ESLint / 全量 vitest / `check-icons` / `check-motion` / `check-plan` 全过。

### 真实数据复验

- [x] 用真实卡死会话 `s_2026-12-29T08-51-22-809Z_6851k8` 的副本跑一遍 `prepareCompaction({ maxApproxTokens: 1_048_576 - 16_384, keepRecentTokens: 20_000 })`：应返回准备结果（旧实现返回 `undefined`），且 `tokensToSummarize` 为大头、保留区不再包含 3.4M 字符的 `list_files` 结果。

## 五、实施记录（2026-12-30）

### 5.1 C161（完成）

- `lib/tools/shared/index.ts`：新增 `MAX_LISTED_ENTRIES = 500`、`MAX_TOOL_OUTPUT_CHARS = 50_000`；`listFiles` 遇到 `node_modules` 不再向下递归（`node_modules/` 目录条目本身保留）。`grep` / `find` 共用该 walker，一并跳过依赖目录。
- `lib/tools/list/index.ts`：`list_files` 可见条目封顶 500、正文按 50,000 字符截断，带「共 N 项，仅显示前 500 项；用 path 指定子目录继续看」与截断提示；`details` 只留可见 `entries` + `total` + `truncated`。
- `lib/tools/find/index.ts`：命中封顶 500 + 50,000 字符截断，带总数提示；`details` 为可见 `hits` + `total` + `truncated`。
- `lib/tools/grep/index.ts`：只改工具说明（递归跳过 node_modules）。
- 单测覆盖：根目录递归跳过 `node_modules`（目录条目保留、后续文件不列）、显式 `path: "node_modules"` 仍能列其子项、501/520 项截断 + 总数提示、>50,000 字符截断提示；`find` 同理。

### 5.2 C162（完成）

- `lib/session/store/index.ts`：`prepareCompaction` 改为对象入参 `{ maxApproxTokens, keepRecentTokens }`；删除「消息条数 ≤ keepRecentMessages 不压」门槛；新增私有 `findKeepFrom` 按 token 预算从尾部累计找切点，候选切点排除 toolResult；`summarized.length === 0` 也返回 `undefined`。
- `lib/config/index.ts`：删除 `ProviderConfig.keepRecentMessages` 与 `KEEP_RECENT_MESSAGES` 口子；`compactKeepRecent()` 改名 `compactKeepRecentTokens()`，返回 `provider.keepRecentTokens`。
- `app/api/chat/_pipeline/compact.ts`、`lib/commands/compact/index.ts`：两处调用点改传对象，保留预算取 `compactKeepRecentTokens()`。

提交（2026-12-30）：C162 = `2dff802`；C161 的工具改动落在 `aa44180`（与 C164 / C44 公共层同批）。两项已从 `PLAN.md` 的「当前在做」搬到「已交付」。

### 5.3 验证数字

- 定向测试（7 文件）：**100 passed**（config 7 / shared 20 / commands-compact 9 / store 25 / list 7 / find 11 / read 21）。
- 全量：`tsc --noEmit` exit 0；全量 ESLint exit 0；全量 vitest **145 passed | 1 skipped（146 文件）、2047 passed | 2 skipped（2049 条）**；`check-icons` / `check-motion` exit 0；`check-plan` 池子一致。
- 真实数据复验（原会话副本）：`tokensBefore = 1,699,673`，`prepareCompaction` 返回 defined，`tokensToSummarize = 1,699,673`，待压区 = `[user, assistant, toolResult(list_files), toolResult(read_file)]`，保留区第一条不是 toolResult。旧实现因为「5 条消息 ≤ 8」返回 `undefined`（手动 `/compact` 也走同一函数）。

### 5.4 本批未做

- **B23**：run 内每轮检查与溢出重试仍待做（红线 `lib/agent/index.ts`，须先给用户看 pi 对照并拍板）。
- **C163（2026-12-30 新入池）**：最后一条消息自身超大时，保留区会把它整条留下（实测 500 万字符 ⇒ 保留 2,500,000 token，压缩无效）；旧「保留 8 条」同样如此。不能靠 B23 单独解决。
- **外部依据（2026-12-30）**：C163 / C164 / B23 的五家（pi / opencode / codex / DSH / pi-web）源码对照见 `doc/研究/2026-12-30-上下文自保外部对照.md`。
