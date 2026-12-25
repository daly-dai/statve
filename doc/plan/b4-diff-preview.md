# B4 · 文件 diff 预览（材料 · B4b 已定案）

> 状态住 `PLAN.md` 需求池那一行 —— 本文件不写状态。
> **B4b（转录里的 diff）已定案**：详细设计见 §七、验收见 §八，两格齐（开工前仍要用户对原型点头，见 §八.4）。
> **B4a（审批前的 diff）仍 ⛔ 未定案**：见 §九，不许开工。
> （`check-plan` 对 B4 的「还标着 ⛔」提示是 §九 的 B4a 引起的；B4b v1 已定案、已搬入 7.3.1 开工。）
> 2026-12-25 建：第一次攒材料（现状 + DSH 一手 + pi 一手 + 待拍板）。

## 一、需求（池子行原文）

| # | 做什么 | 依据 | 详细设计 · 验收 |
|---|---|---|---|
| B4 | **文件 diff 预览**：edit/write 前生成 diff（红绿视图） | Cline / DSH DiffBlock | — |

## 二、我们今天的现状（一手）

- **审批弹窗只渲染参数 JSON。** `app/components/approval-dialog/index.tsx:63-99`：只有 `bash` 把 `command` 单独提出来；其余工具一律 `JSON.stringify(request.args, null, 2)`。
  `edit_file` 的 args 是 `{ path, oldText, newText }` → 两段长文本混在一坨 JSON 里（转义 + `\n`），**没有红绿、没有行号**，`newText` 为空 = 删除也看不出来。
- **审批帧里就有 args**：`app/api/chat/_pipeline/approval/pending/index.ts:76-83` 发 `tool_permission_request`，带 `args: call.arguments`。前端拿到的是同一个对象。
- **工具执行后也只回一句话**：`lib/tools/edit/index.ts:73-76` → `已在 <path> 中替换 1 处。` + `details: { path }`；`lib/tools/write/index.ts:53-56` → 只回路径。**转录里事后也看不到「改了什么」**。
- **没有 diff 依赖**：`package.json` 无 `diff`；`lib/` 与 `app/` 里没有 `structuredPatch` 之类的调用。
- **两个工具的参数形状不同**：
  - `edit_file` = `{ path, oldText, newText }` —— 预期改动**能从参数直接算**（不需要读文件）。
  - `write_file` = `{ path, content }` —— 整份新内容，**参数里没有旧文**；要看 diff 得先读一次磁盘上现有文件（不存在 = 新建，无删除侧）。

## 三、各家怎么做（一手）

### 3.1 DSH（deepseek-harness）· DiffBlock

- 组件：`packages/client/ui-primitives/src/client/DiffBlock.tsx`；设计笔记：`.agents/notes/archived/feature/2026-07-30-web-diff-card.zh.md`
- **输入是纯数据**：`DiffHunk = { path, oldText: string | null, newText: string }`（`DiffBlock.tsx:15-22`）。`oldText: null` = 新建，没有删除侧。
- **单栏**（不是并排）：旧侧每行 `- ` 用 error 色，新侧每行 `+ ` 用 success 色；`white-space: pre` + 横向滚动，**不折行**（源码靠缩进读）。
- **自己算 hunk**：`structuredPatch('', '', old, new, undefined, undefined, { context: 3, maxEditLength: 256 })`（`DiffBlock.tsx:77-79`），超限退化成「整块替换」。
- **高度上限 16 行**（`DEFAULT_DIFF_MAX_LINES = 16`）：超了显示头 `ceil(max/2)` 行 + 尾，中间一个「展开 N 行」按钮（`DiffBlock.tsx:12, 32`）。
- 页脚 `└ +A -R · N file(s)`（按去重路径计）+ 复制按钮。
- 渲染在两个点：**chat 工具行内联**（上限 8 行） + **详情面板 Output 区**（上限 16 行）。
- 机制是「**渲染意图**」：`edit`/`write` 工具声明 `card: 'diff'` —— call 侧给「从参数推导的预期改动」（`packages/fs/tool-fs/src/edit.ts:166`、`write.ts:136`），result 侧给「已应用的 hunk」（`packages/fs/tool-fs/src/diff.ts`），结算后 **result 侧是权威**。
- 被否掉的方案：并排双栏（太窄）、git 式行号槽（要改后端约定，推迟）、复用 CodeBlock（会折行、没有 `+/-` 角色）。

### 3.2 pi · TUI diff

- `apps/p2/src/tui/components/diff.ts`：用 `diff` 包的 `diffWords` 做**词级**高亮（行内哪几个词变了）。
- 行格式带行号：`+123 content` / `-123 content` / ` 123 content`。

### 3.3 Cline

- 本地 `E:\agents-read` 下**没有 Cline 源码** —— 本文件未核；PLAN 依据那格写的「Cline / DSH DiffBlock」里，Cline 这一半是陈的。

## 四、⚠️ 缺什么才能定案

1. **位置**：只做「edit/write 前」的审批弹窗（池子行原话），还是也做 DSH 那种「转录里工具行 + 详情面板」？前者最小、直接对着需求，后者是顺带。
2. **write_file 怎么办**：参数里没有旧文 —— 审批时要不要由服务端读一次当前文件来算 diff（文件不存在 = 新建）？还是 write 先不动、只做 edit？
3. **依赖**：`diff` 包（DSH / pi 都用它）还是自己写行级 LCS（仓库目前零 diff 依赖；package.json 里也没有）？
4. **「红绿视图」的粒度**：整行红绿（DSH）就够，还是要 pi 那种词级高亮？
5. **行号**：要不要（DSH 专门为它推迟过——要动后端约定；我们这边是纯前端从 oldText/newText 算，行号是本地偏移，可给）。
6. **要不要顺手做「转录里事后可见」**：今天 edit_file 只回「已替换 1 处」，事后翻记录看不出改了啥（`lib/tools/edit/index.ts:73-76`）。
7. **UI 规范**：`AGENTS.md 11.8` 纯 UI 要先出静态 demo（改前 vs 改后并排），确认后才写 `app/`。
8. **组件落点**：`app/components/ui/` 还是 `transcript/` / `approval-dialog/` 同族 —— 要按 §10.6 / §10.9 的组件规矩定。

---

## 五、2026-12-25 重评：旧前提「edit/write 前生成 diff」已过时

> 用户原话：「edit/write 前生成 diff 这个是很早之前定下的规矩 咱们已经迭代了很久了 codemode都支持了 所以这个有点过时了 需要按照目前的状态重新评审」。
> 这一节只记录"现在是什么样"，把过时的假设标出来。⛔ 仍然是未定案。

### 5.1 旧前提隐含的三个假设，今天都不成立了

| 旧假设（写 B4 时） | 今天的事实 | 一手出处 |
|---|---|---|
| 只有 `edit_file` / `write_file` 能改文件 | 声明 `destructiveHint: true` 的内置工具有 **5 把**：`bash`、`delete_file`、`edit_file`、`write_file`、`write_note`；**MCP 工具**和**扩展工具**也可以自己声明 destructiveHint | `lib/tools/edit/index.ts:22`、`write/index.ts:19`、`delete/index.ts:18`、`write-note/index.ts:22`、`bash/index.ts:111`；`lib/mcp/manager/*` |
| 每次改动都会弹审批框 | 审批有四档模式（`suggest` / `bypass` / `never` / `full`）：只有 `suggest` 会弹；`bypass` 直接放行、`full` 连围栏都解开、`never` 直接拒绝 | `lib/approval-mode/index.ts` 的 `ApprovalMode`；`app/api/chat/_pipeline/approval/index.ts` 的 `decideToolCall` |
| 审批框是看见改动的唯一时机 | **codemode** 里脚本调 `tools.edit_file(...)` 是**嵌套调用**，同样走 `beforeToolCall` → `decideToolCall` → `askUserApproval`，每个嵌套调用各弹一次 | `lib/tools/codemode/index.ts` 头部注释；`lib/agent/tool-call/index.ts:179-240` |

补充两条与旧设计相关的现状：

- **审批框收到的只有 `args`**（`tool_permission_request` 帧字段 = `toolCallId` / `toolName` / `args` / 可选 `danger`），**不带 parentToolCallId** ⇒ 框里看不出「这是 codemode 脚本里的第几步」。
- **审批是一次性的**：C1 之后删掉了「本会话允许 / 一直允许」的记忆，每次都要问（`approval/index.ts` 文件头）。

### 5.2 今天各把工具「能不能算 diff」

| 工具 | 入参 | 审批时能否算 diff | 说明 |
|---|---|---|---|
| `edit_file` | `{ path, oldText, newText }` | ✅ 纯参数可算 | 不用读盘；但没有文件内行号（要知道行号得在文件里定位 oldText） |
| `write_file` | `{ path, content }` | ⚠️ 要读盘 | 参数里只有新全文，旧内容得服务端读一次现有文件；文件不存在 = 新建 |
| `delete_file` | `{ path }` | ⚠️ 要读盘 | 旧内容得读一次，清一色红行 |
| `write_note` | `{ fileName, content }` | ⚠️ 同上 | 写的是笔记 |
| `bash` | `{ command }` | ❌ | 命令里改了什么静态看不出 |
| MCP / 扩展工具 | 任意 | ❌（除非它自己给） | 只有 `destructiveHint` 这一个声明；没有 diff 数据 |

### 5.3 「前」和「后」变成了两件事

- **前（审批框里的 diff）**：只在 `suggest` 模式出现；`bypass` / `full` 下永远看不到。能覆盖 edit_file / write_file（+ 读盘的 delete/write_note），也覆盖 codemode 里的嵌套 edit。
- **后（转录里的 diff）**：今天 `edit_file` 只回一句「已在 x 中替换 1 处。」，`write_file` 只回路径；`details` 里也只有 `{ path }`。工具行展开后是 `args` 的 key→value + 输出原文（`app/components/transcript/tool-row.tsx:60-140`）。**所有模式**下都能看，`bypass` / `full` 下是唯一能看见改了什么的地方；会话 JSONL 里 `toolResult.details` 有落盘（`details` 字段实测 808/851 条存在），**但里面没有 diff 数据**。
- 用户提的第三个形态（会话底部汇总 + 侧栏）是「后的汇总视图」，要新 tab（现在只有 对话 / 轨迹 / 请求）、要存每个会话的累计改动 — 是另一件事。

### 5.4 重评后待拍的问题（替换 四、里的 1~2 条）

1. **B4 的「目的」到底是哪个**：批准前看得清（安全）／事后翻得到（可观测）／两个都要？
2. **如果是「前」**：`suggest` 才有的框，值不值得做？要不要顺带把 codemode 嵌套调用在框里标出「来自脚本第几步」（现在的帧没有 parentToolCallId）？
3. **如果是「后」**：diff 数据从哪来 —— 工具执行后把 diff 放进 `details` 落盘（会话里可回放，转录直接读），还是前端用 args 现算（edit_file 可以，write_file 不行）？
4. **工具范围**：只做 edit_file，还是读到盘的就都做（edit / write / delete / write_note）？bash 与 MCP/扩展工具怎么办（不做，还是至少提示「此工具无法预览」）？
5. **要不要把 B4 拆成两行**：`B4a 审批前 diff` / `B4b 转录里 diff`（各自的依据/详案/验收）—— 一行装不下两个目的地。

---

## 六、2026-12-25 定案：B4b v1（转录里 diff）

> 用户看完原型 `workspace/prototype-b4-transcript-diff.html` 确认形态；PM 拍板范围，⛔ 仍未定案（详细设计 / 验收待 Planner 补）。

### 6.1 决定

| 项 | 决定 |
|---|---|
| 先做哪条 | **B4b 转录里 diff**（B4a 审批框 diff 不在 v1 范围） |
| 数据源 | 前端直接取同一条 `toolCall` 的 `arguments`（`ToolCallContent.arguments`，`lib/types.ts:32`，JSONL 原样落盘）计算 diff；**不往 `details` 写 `oldText`/`newText`**（避免同一条记录存两遍、JSONL 膨胀） |
| 老会话 | 直接可看 —— `arguments` 本来就在 JSONL 里，不区分新旧会话 |
| v1 覆盖 · `edit_file` | 顶层调用；`oldText`/`newText` → 红绿 diff；工具行显示 `+x −y`，展开为 diff 块（上限折叠，同原型） |
| v1 覆盖 · `write_file` 新建 | 只在这一种情况下顺带做：「文件本来不存在」→ 参数里 `content` 直接画整块绿。**工具需返回 `details.created: boolean`**（写盘前 `stat` 一次，`ENOENT` 才算新建，其余错误照常抛），否则前端无法区分新建/覆盖，会把覆盖误画成纯绿 |
| 缺 `created` 的老记录 | **`created === true` 才画整块绿**；缺字段／`false` 一律退回现状（key→value 展开），不得推测为新建 —— 该字段只对新写入的会话生效 |
| 暂不做（记入 B4b-2） | `write_file` **覆盖已有文件**、`delete_file`、`write_note`、`bash`／MCP／扩展工具、codemode 嵌套调用 |
| 依赖 | 不使用 `diff` 包；前端从 `oldText`/`newText` 自算行级 diff（原型已实现） |

### 6.2 为什么 `write_file` 覆盖要留到 B4b-2

参数里只有新全文，没有旧文 → 要么服务端读盘、要么往 `details` 存旧文，两者都有体积和截断分叉（大文件、文件不存在、读盘失败）。v1 不做。真要做时原则：**`details` 只存 diff 行（带长度上限）**，不存旧文全文。

### 6.3 交给 Planner

按 6.1 补详细设计 + 验收：组件落点（`app/components/`）、行级 diff 算法与折叠阈值、`write_file` 返回 `created` 的服务端改动（含单测：新建 / 覆盖 / stat 非 ENOENT 失败）、工具行 `+x −y` 汇总的展示规则（无 diff 数据的工具保持现状）。
（已补 → §七 详细设计、§八 验收）

---

## 七、详细设计 · B4b v1（转录里的 diff）

> 依据 §6.1 的决定写。范围一句话：**工具行展开时，把 edit_file 的「改前/改后」画成红绿单栏 diff；write_file 新建画整块绿。** 不落盘、不加包、不改引擎。

### 7.1 数据链路（现状 → 要补的三处）

| # | 现状 | 出处 | 改动 |
|---|---|---|---|
| 1 | 助手消息的 `toolCall` 块 → `buildTranscript` → `ProcessStep.args` | `app/lib/transcript/index.ts:290-305` | 不动 —— edit_file 的 diff 只要这个 |
| 2 | `toolResult.details`（JSONL 里已有，实测落盘） | `lib/types.ts:100-108` 定义；`app/lib/transcript/index.ts:344-347` 折叠时**只留了 {status, result}** | 透传：`ProcessStep` 加 `details?: unknown` |
| 3 | `write_file` 的 details 只有 `{ path }` | `lib/tools/write/index.ts:55` | 加 `created: boolean`（写盘前 stat 一次） |

为什么 details 要从消息里进 ProcessStep：v1 里只有 `write_file 新建` 用得上它（`created === true` 才画）。edit_file 不依赖 details。

### 7.2 改动 A · `write_file` 返回 `created`

`lib/tools/write/index.ts`，在 `mkdir` / `writeFile` **之前**、`isDirectory` 拦截之后：

```ts
let created = false;
try {
  await stat(filePath);
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  created = true;
}
```

- 返回改为 `details: { path: relative(workspaceRoot, filePath), created }`；`content` 文案不动。
- 只有 ENOENT 算新建；权限之类的 stat 失败照常抛（§6.1 原话）。
- 存在的文件 = `false`；重跑同一个 write 仍然是 `false`。

### 7.3 改动 B · 转录透传 details

`app/lib/transcript/index.ts` 三小处：
1. `ProcessStep` 的 `kind: "tool"` 分支加 `details?: unknown`（注释：老消息没有这个字段）。
2. `foldTurn` 里的 `results` Map：值的类型加 `details?: unknown`，收集时 `details: message.details`。
3. `pushBlock` 的 toolCall 分支：`details: result?.details`。

其余字段 / 折叠规则 / 回合边界一律不动。

### 7.4 改动 C · 纯函数 `app/lib/line-diff/index.ts`（新）

**seam = 这两个导出函数**（单测只打它们 + 两个工具/转录的透传）：

```ts
export type DiffRow =
  | { kind: "ctx"; oldNo: number; newNo: number; text: string }
  | { kind: "del"; oldNo: number; text: string }
  | { kind: "add"; newNo: number; text: string }
  | { kind: "gap"; count: number };

export type LineDiff = { rows: DiffRow[]; added: number; removed: number };

/** 行级 diff；太大或没改动 → null（调用方退回老样式，不编造） */
export function buildLineDiff(oldText: string, newText: string): LineDiff | null;

export type StepDiff = { path: string; mode: "edit" | "create"; diff: LineDiff };

/** 从一步工具调用决定「能不能画 diff」；不能 → null */
export function stepDiffOf(input: {
  name: string;
  args: Record<string, unknown>;
  details?: unknown;
}): StepDiff | null;
```

`buildLineDiff` 规则：
- **归一**：`\r\n` → `\n`；末尾换行不算一行；空串 = 0 行。
- **守卫**：`old 行数 + new 行数 > 400` → 返回 null（在前端主线程上，不给大 DP 机会）。
- **无改动**（added + removed === 0）→ null。
- 算法：行级 LCS（照搬原型 `diffLines()`：DP 表 + 回溯，hunk 内 add/del/ctx 顺序稳定）；前后各取 **3 行**上下文；被跳过的段合成一条 `gap`（首尾的 gap 也照画，同原型）。
- 行号 1-based，**片段内**的行号（oldNo = oldText 的第几行，newNo = newText 的第几行），不是文件里的行号。

`stepDiffOf` 判定（按表从上到下，先中先得）：

| 条件 | 返回 |
|---|---|
| `name === "edit_file"` 且 `path / oldText / newText` 都是 string | `{ path, mode: "edit", diff: buildLineDiff(oldText, newText) }`；build 回 null 就 null |
| `name === "write_file"` 且 `path / content` 是 string，且 `details` 是对象且 `details.created === true` | `{ path, mode: "create", diff: buildLineDiff("", content) }` |
| 其他：`created` 缺失 / `false`、write_file 覆盖、`delete_file`、`write_note`、bash、MCP / 扩展工具 | null → 界面跟今天一模一样 |

### 7.5 改动 D · 界面

**新组件 `app/components/transcript/diff-block.tsx` + `diff-block.module.css`**（与 tool-row 同族）
- props = `StepDiff`（`path / mode / diff`）。
- 头部：路径（mono，省略号）· `+A`（绿）· `−R`（红）；`mode === "create"` 时只画 `+A` + 一枚「新建」文字标（原型如此）。
- 体：逐行 = 行号槽（宽 38px、右对齐、净色）· 符号槽（`+` / `−` / 空）· 原文；`white-space: pre`，容器 `overflow-x: auto`，**不折行**。
- 颜色：add 行底色 `--diff-add-bg`、文字 `--diff-add`；del 行底色 `--diff-del-bg`、文字 `--diff-del`；ctx 行文字 `--ink`；行号净色 `--ink-faint`。
- 折叠：`rows.length > 16` 时只画头 **9** 行 + 尾 **7** 行（= `ceil(16/2)+1`，同原型），中间一枚按钮 `⋯ 展开 N 行`（N = rows.length − 16），点击本地展开全部（不再折回；再点工具行收的是整个展开体）。
- `gap` 行：`⋯ N 行未改`（净色，占一整行，不可点）。
- 不设纵向限高；外层转录已经有滚动。
- 不画 diff 复制按钮、不画 footer 的 `└ +A −R · path`（头部已经给了同一个数，原型里的 footer 是重复）。

**`app/components/transcript/tool-row.tsx`**
- `const diff = useMemo(() => stepDiffOf(step), [step.name, step.args, step.details])` —— 依赖取 `args / details` 的**引用**：流式每一帧 `buildTranscript` 都会重建 ProcessStep，但 `arguments` 对象是消息里同一个引用；不 memo 就是每帧跑一遍 DP。
- 折叠行：有 diff 时在状态标记前加 `+A` `−R` 两枚数字（`stepDiffAdd` / `stepDiffDel`，颜色同 diff token）；没有 diff → 行与今天一字不差。
- 展开体：
  - 有 diff：`<DiffBlock {...diff} />` **代替** `Object.entries(step.args)` 的 key→value 列表；「原始 JSON」「复制全文」两个按钮保留（原始参数仍看得到）。
  - 出参 `<pre>`：`status === "ok"` 时**不渲染**（edit_file 那句「已…替换 1 处」跟 diff 重复）；`status === "error"` 时照旧渲染（失败原因必须看得见）。
  - 没有 diff：今天的展开体，一字不改。

**`app/components/transcript/tool-row.module.css`**：加 `.stepDiffAdd` / `.stepDiffDel` 两条。
**`app/globals.css`**：token 表加 4 个 diff 专用色（值取自已批准的原型；单独起名、不复用 `--pen-model` / `--pen-error`，语义不同）：
`--diff-add: #0b6857` · `--diff-add-bg: rgba(11, 104, 87, 0.08)` · `--diff-del: #a32d1f` · `--diff-del-bg: rgba(163, 45, 31, 0.07)`。

### 7.6 文件级改动清单

| 文件 | 改动 | 约几行 |
|---|---|---|
| `lib/tools/write/index.ts` | stat 判新建，details 加 `created` | +10 |
| `lib/tools/write/index.test.ts` | 新建 = true / 覆盖 = false / stat 非 ENOENT 照常抛 | +15 |
| `app/lib/transcript/index.ts` | `ProcessStep.details?` + 透传 | +6 |
| `app/lib/transcript/index.test.ts` | 透传 / 缺省 undefined | +20 |
| `app/lib/line-diff/index.ts` + `index.test.ts` | 新（纯函数；LCS 从原型搬） | ~110 + ~140 |
| `app/components/transcript/diff-block.tsx` + `.module.css` | 新 | ~90 + ~80 |
| `app/components/transcript/tool-row.tsx` | memo + 行上数字 + 展开体分支 | +30 |
| `app/components/transcript/tool-row.module.css` | 两个数字色 | +8 |
| `app/globals.css` | 4 个 diff token | +6 |

`tool-row.tsx` 现在 ~140 行，加完 ~170，离 500 的线还远。引擎红线（`lib/agent/index.ts`）**不碰**。

### 7.7 明确不做（v1）

- `write_file` 覆盖已有文件、`delete_file`、`write_note` 的 diff（要旧文，另说 —— 到 B4b-2 时 details 只存 diff 行、带长度上限，不存旧文全文）。
- codemode 里的嵌套 `edit_file`：它不是 `toolCall` 块，转录里**根本没有工具行**（args 只落在 `trace.<runId>.jsonl` 的 `tool_execution_start` 里）；要先把它接进转录，另一件事。
- 审批弹窗里的 diff（B4a，见 §九）。
- 词级高亮 / 并排双栏 / diff 复制 / 侧栏累计改动汇总 / 折叠状态持久化。
- 已知且记着的两处「不完美」：edit_file 的 diff 是**意图**（args）不是落盘后的实况 —— 改失败时 diff 仍会画，下面同时显示失败原因；行号是片段内行号，不是文件行号（要文件行号得读盘定位 oldText）。

### 7.8 实现补记（2026-12-25 · Developer）

**落地清单**（与 §7.6 一致，只有行数出入）：

| 文件 | 实际改动 |
|---|---|
| `lib/tools/write/index.ts` | `stat` 判新建（只有 `ENOENT` 算新建，其余照常抛）→ `details: { path, created }` |
| `lib/tools/write/index.test.ts` | +4 条（新建 / 覆盖 / 同路径两次 / stat 非 ENOENT） |
| `app/lib/transcript/index.ts` | `ProcessStep.details?` + `results` Map + `pushBlock` 三处透传 |
| `app/lib/transcript/index.test.ts` | +2 条（透传同一个引用 / 老记录 `undefined`）；原有 34 条全绿 |
| `app/lib/line-diff/index.ts`（新） | `buildLineDiff` / `stepDiffOf` + 类型；229 行（含注释，§7.6 估的 ~110 偏乐观） |
| `app/lib/line-diff/index.test.ts`（新） | 13 条（§8.1 的 1–13，一条一个 `it`）；161 行 |
| `app/components/transcript/diff-block.tsx` + `.module.css`（新） | 单栏 diff 块；92 + 141 行 |
| `app/components/transcript/tool-row.tsx` + `.module.css` | `useMemo` + 行上数字 + 展开体分支 + 两个色类 |
| `app/globals.css` | 4 个 `--diff-*` token |

**三处与 §7.4 / §7.5 措辞的偏差**（口径没写死，按同一条原则补齐，记在这里）：

1. **折叠行上的 `−R` 在 `mode === "create"` 时不画** —— §7.5 写「有 diff 时加 `+A` `−R` 两枚数字」，
   但 §8.4 定了「`write_file` 新建只画 `+N`（不画 `−0`）」。合起来的读法：**create 模式没有删除侧，
   头部与折叠行都不写 `−0`**（写个 0 只是噪音）；edit 模式两处都画 `+A −R`。
2. **`added` / `removed` 在折叠 gap 之前数**（数 LCS 出来的完整 op 列表）。与原型「数画出来的行」
   等价 —— gap 只吞 ctx 行，改动行永远在保留区里；先数更不容易被将来的折叠规则改动带偏。
3. **`toLines` 的边界**：`"\n"` 这样只有换行的文本算 1 个空行；只归一 `\r\n`，**不**处理孤立 `\r`
   （§7.4 只要求 CRLF）。两侧行数合计**正好 400 照算**（守卫是 `> 400`，不是 `≥`）。

**一处测试写法**：「stat 报非 ENOENT」在真 fs 上凑不出稳定样本（Windows 下 `a.txt/child.txt` 的
`stat` 也只是 `ENOENT`），所以用 `vi.mock("node:fs/promises")` 只对 `denied.txt` 这一个路径抛
`EACCES`，其余调用照旧走真 fs；断言 = 抛 `EACCES` 且文件没落盘（`readFile` 报缺文件）。
它同时钉住了「不许把 stat 的其它失败当成新建」。

**没碰 / 没做**：`lib/agent/index.ts`（红线）零改动；不引 `diff` 包、不落盘、不往 JSONL 加字段；
§7.7 列的那些（write_file 覆盖、delete_file、write_note、bash / MCP / 扩展、codemode 嵌套、
词级高亮、并排双栏）一条都没做。

---

## 八、验收 · B4b v1

### 8.1 单测（`npm test` 绿；断言只打 7.4 的两个函数 + 透传）

**`app/lib/line-diff/index.test.ts`**
1. 改一行 → 1 条 del + 1 条 add，`added === 1 && removed === 1`；行号是片段内的 1-based。
2. 上下文只给 3 行：改动上/下各超 3 行时，远处未改行收成 `gap`（`count` 对）。
3. 文本一样 → null。
4. 两侧行数合计 > 400 → null。
5. 一边 CRLF 一边 LF（同一份文本）→ 不算整份替换。
6. 末尾有换行 vs 没有 → 不算多一行。
7. `oldText = ""` → 全是 add（新建路径）。

**`stepDiffOf`**
8. edit_file 三个字段齐、无 details → `mode: "edit"`。
9. edit_file 的 oldText 不是 string → null。
10. write_file + `details: { created: true }` → `mode: "create"`、`removed === 0`、全部 add。
11. write_file + `details: { created: false }` → null。
12. write_file + 无 details（老记录）→ null（**不许猜成新建**）。
13. `delete_file` / `bash` / 没见过的扩展工具名 → null。

**`lib/tools/write/index.test.ts`** 14. 新建 → `details.created === true`；覆盖已有文件 → `false`；stat 报非 ENOENT 时照常抛（这条用 mock 或只验前两条）。

**`app/lib/transcript/index.test.ts`** 15. toolResult 带 `details: { created: true }` → 对应 step 的 details 是同一个对象；16. 不带 details → `step.details === undefined`；且原有 16 条用例全绿（折叠规则没动）。

### 8.2 人眼（用户看；默认不截图）

1. 新会话里 edit_file 改一处 → 折叠行带 `+A −R`；展开是红绿单栏 diff，头部是路径 + 计数；改动外 3 行上下文，远段 `⋯ N 行未改`。
2. 改动超过 16 行 → 默认头 9 尾 7 + `⋯ 展开 N 行`，点了展开全部。
3. write_file 新建 → 头部有「新建」、整块绿；write_file 覆盖已有文件 → 展开还是老样式（不出现假绿）。
4. 打开 2026-12-25 之前的旧会话 → edit_file 也出 diff；write_file 老记录仍是老样式。
5. edit_file 失败（oldText 不存在）→ diff 下方看得到失败原因。
6. bash / read_file / 其他工具，以及没有 diff 的 edit_file（如 oldText 很大被守卫拒了）→ 展开和今天一样。
7. 边流式边滚：diff 行不折行、长行横向可滚。

### 8.3 机械闸门

- `npm run type-check`（tsc --noEmit）
- `npm test`
- `npm run lint`（含 .tsx ≤ 500 行）
- `node scripts/check-plan.mjs`

#### 8.3.1 结果（2026-12-25 · Developer）

| 闸门 | 结果 |
|---|---|
| `npm run type-check` | ✅ 无输出（exit 0） |
| `npm test` | ✅ `Test Files 135 passed \| 1 skipped (136)` · `Tests 1823 passed \| 2 skipped (1825)` |
| `npm run lint` | ✅ `ESLint: No issues found`（含 `app/**/*.tsx` ≤ 500 行；`tool-row.tsx` 172 行 / `diff-block.tsx` 92 行） |
| `node scripts/check-plan.mjs` | ✅ `池子：一致`（B4 那行仍在 §7.3.1，⚠️ 提示里的 B4 那条是 B4a 的 ⛔，见文件头） |

§8.1 的 16 条落地位置：①–⑦ 与 ⑧–⑬ 共 13 条在 `app/lib/line-diff/index.test.ts`；
⑭ 的三种走向在 `lib/tools/write/index.test.ts` 的 `write_file：details.created` 四条；
⑮⑯ 在 `app/lib/transcript/index.test.ts` 的 `buildTranscript：details 透传（B4b v1）` 两条。
**§8.2 那 7 条人眼验收没跑、不算通过** —— 留给用户点。

### 8.4 开工前的那一句点头（AGENTS 11.8）

原型 `workspace/prototype-b4-transcript-diff.html` 用户已经看过。**动 `app/` 之前，要用户明确一句「可以」**。和原型的已知差异两处（以用户为准）：展开体不画 footer 的 `└ +A −R · path`（头部同一组数）；`write_file` 新建只画 `+N`（不画 `−0`）。

---

## 九、B4a（审批前的 diff）· ⛔ 未定案

不跟 B4b 一起做。位置是 suggest 模式的审批弹窗（`app/components/approval-dialog/index.tsx:63-99`），只有那一个模式看得到。定它之前要另拍：

- 只在一个模式出现的框值不值得做（bypass / full 下不存在这个时机）；
- codemode 嵌套调用的审批帧不带 `parentToolCallId`（`app/api/chat/_pipeline/approval/pending/index.ts:76-83`），框里看不出「这是脚本第几步」；
- `write_file` 的审批要读盘旧文才算得出 diff。

详细设计 / 验收：**未写**。


---

## 十、2026-12-25 新增候选：B4c「每轮改动清单 + 整文件 diff 侧栏」· ⛔ 未定案

> 来源：Owner 2026-12-25 16:28 原话——「会话最后一行追加一个文件模块，本次改动涉及哪些文件、各改了多少行，点文件展开侧边看具体改动，像看 git 提交差异一样」。
> 与 B4b v1 分开记：B4b 是事后逐条展开工具行；B4c 是每轮一张摘要卡 + 侧栏整文件对比。共用同一个 diff 组件与颜色 token。
> 本节只记候选方案与待 Owner 拍板的问题，详案 / 验收待定；不进 7.3.1。

### 10.1 数据为什么需要新东西

JSONL 里每个 `edit_file` 只有它自己那一段 `oldText`/`newText`，没有改动前的整份文件（Developer 16:28 指出）。所以「像 git 那样整文件对比」拼不出来，只能得到独立 hunk。
Planner 的候选办法：服务端在某个文件**于一轮里第一次被写入之前**读一次原文件作为 before，回合结束时再读一次作为 after，两份算一次整文件 diff，每轮存一条「改动集」记录（带长度上限，大文件退化策略待定）。

### 10.2 待 Owner 拍板

1. **粒度**：每轮回答末尾一张卡（PM 建议，翻旧记录和对话对得上），还是整个会话一张累计卡？
2. **`bash` 改的文件算不算**：PM 建议 B4c v1 **不算**。扫 mtime 会把与对话无关的改动也带进来、成本高；B4c v1 只认 `edit_file` / `write_file` / `delete_file` 这几个已知路径的工具。要更全的话另立一条。
3. **侧栏形态**：新开「改动」tab（Developer 建议浮层抽屉从右滑出、不动现有三个 tab）——待确认。
4. **顺序**：建议 B4b v1（已定案、改动小）先落地，B4c 复用它已有的 diff 组件；B4c 的详案与验收另起。

### 10.3 PM 已定的边界（除非 Owner 另有说法）

- 「before」在**每轮里该文件第一次被写入前**取一次；「after」在**每次写入成功后**更新为该次的新内容（不依赖「回合结束」这个时点 —— 会话不会结束、也可能被中止，靠结束钩子会丢数据）。
- 没有快照的老会话：不出改动卡，或退回按 `arguments` 的 hunk 视图（走 B4b 路径），不现读磁盘假造 before。
- 失败的编辑不进清单；`write_file` 新建文件 before 视为空。

---

## 十一、终态 · B4b v1（2026-12-25 交付）

> 代码提交：`0e394b4`（feat(transcript): 工具行展开显示红绿 diff（B4b v1）），分支 `feat/b4b-transcript-diff`。
> 每条都有终态 —— 完成 / 明确不做 + 理由，不留 `—`。

| 条目 | 终态 | 说明 / 位置 |
|---|---|---|
| 7.2 `write_file` 返回 `created` | ✅ 完成 | `lib/tools/write/index.ts`：写盘前 `stat`，只有 `ENOENT` 算新建，其余错误照常抛 |
| 7.3 转录透传 `details` | ✅ 完成 | `app/lib/transcript/index.ts` 三处（类型 / results 表 / pushBlock）；老消息 `undefined` |
| 7.4 纯函数 `line-diff` | ✅ 完成 | `app/lib/line-diff/index.ts`：`buildLineDiff` + `stepDiffOf`，不引 `diff` 包 |
| 7.5 界面 | ✅ 完成 | 新增 `transcript/diff-block.tsx` + `.module.css`；`tool-row.tsx` 接 diff（行上 `+A −R`、展开体分支、ok 时不出参）；`globals.css` 4 个 `--diff-*` token |
| 8.1 单测 16 条 | ✅ 16/16 | line-diff 13 条（①–⑬） + `write_file` `created` 4 条（⑭） + transcript 透传 2 条（⑮⑯） |
| 8.2 人眼 7 条 | ⏳ 未验收 | **没跑**，留给用户点；未由 AI 截图自测 |
| 8.3 机械闸门 | ✅ 4/4 | 见 §8.3.1 |
| 8.4 原型点头 | ✅ | 用户 2026-12-25 16:31「开工吧」 |
| B4a 审批前的 diff | ⛔ 未定案 · 明确不做 | 详案 §九；只有 suggest 模式的审批框看得到，另评 |
| B4b-2（`write_file` 覆盖 / `delete_file` / `write_note` / codemode 嵌套调用） | ⛔ 未定案 · 明确不做 | 详案 §7.7：覆盖要旧文；嵌套调用在转录里没有工具行 |
| B4c（每轮改动清单 + 整文件 diff 侧栏） | ⛔ 未定案 · 明确不做 | 详案 §十：独立候选，依赖本批的 `diff-block` 复用 |

> ⚠️ 8.2 人眼验收未跑 —— 搬到 7.3.7 之前需要用户照 8.2 的 7 条点一遍。
