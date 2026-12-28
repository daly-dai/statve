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

#### 8.2.1 人眼验收记录（2026-12-25 22:06 · Owner）

- 用户原话：「新增的我看了一下好像是可以了 你可以看一下这个项目 sdesign的工作空间最新的一条」。
- Planner 核对 `~/.statve/sessions/--E-work-space-sdesign--/s_2026-12-25T13-34-39-664Z_1bwycw/session.jsonl`（13:34Z 起，140 条；用户提问「帮我优化一下 二次确认的组件 现在感觉还是不好用」）：这一步是**真实任务**跑过 v1 的会话 —— 18 次 `write_file` 的 `details` 全带 `created`（新代码）；5 次 `edit_file`（old→new 行数 4→7 / 6→18 / 6→13 / 4→6 / 2→2，都 < 400 ⇒ 会画 diff）；6 次 `created=true`（18–40 行 ⇒ 整块绿，其中 >16 行的会折叠）、12 次 `created=false`（老样式，没画假绿）；2 次 `delete_file`（不在 v1 范围，老样式）。全部 `isError=false`。
- 结论：8.2 的 1 / 2 / 3 / 6 有该会话的数据旁证，4 / 5 / 7 用户看过界面认可；**人眼验收通过**。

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
| 8.2 人眼 7 条 | ✅ 2026-12-25 22:06 用户看过 | 用户「新增的我看了一下好像是可以了」+ Planner 核对 sdesign 最新会话（§8.2.1） |
| 8.3 机械闸门 | ✅ 4/4 | 见 §8.3.1 |
| 8.4 原型点头 | ✅ | 用户 2026-12-25 16:31「开工吧」 |
| B4a 审批前的 diff | ⛔ 未定案 · 明确不做 | 详案 §九；只有 suggest 模式的审批框看得到，另评 |
| B4b-2（`write_file` 覆盖 / `delete_file` / `write_note` 覆盖） | ➡️ 另立 **B24**（详案 §十三 · 验收 §十四；codemode 嵌套不做） | 详案 §7.7 的「明确不做」只对 v1 有效 |
| B4c（每轮改动清单 + 整文件 diff 侧栏） | ⛔ 未定案 · 明确不做 | 详案 §十：独立候选，依赖本批的 `diff-block` 复用 |

> 8.2 人眼已由用户 2026-12-25 22:06 看后认可（§8.2.1）⇒ B4b v1 收口，B4 行可搬 7.3.7。B4b-2 = B24。

---

## 十二、2026-12-25 定案：B4b-2（= B24）· 详细设计 §十三 · 验收 §十四

> Owner 2026-12-25 22:05 原话：「B4b-2 感觉可以实施了」。本节是 PM 定的切法与边界；Planner 已按它补出 §十三（详细设计）与 §十四（验收）。

### 12.1 建议的切片（v2）

| # | 场景 | 旧文从哪来 |
|---|---|---|
| 1 | `write_file` **覆盖已有文件**（`created === false`） | 服务端在写盘前读一次原文件 |
| 2 | `delete_file` | 同上；新内容视为空 → 整块红 |
| 3 | `write_note` 覆盖 | 同 1 |
| 不做 | codemode 嵌套调用 | 它不是 `toolCall` 块，转录里没有工具行；接进转录是另一件事（含 B4c 之后再说） |
| 不做 | bash / MCP / 扩展工具 | 算不了 |

### 12.2 旧文怎么带（2026-12-25 22:05 定为：服务端算 hunk，存 `details.diff`）

- 服务端在写盘前读一次旧文，算好 hunk 放进 `details.diff`（不存全文）；行数、字符数双上限，超了不写 hunk → 前端退回老样式。
- `app/lib/line-diff` 纯函数移到 `lib/` 共用，不留两份实现（会改 v1 的 import 路径，计入工作量与验收）。
- `write_note` 实际写盘是 `${content}\n`，删除侧要以实际写入文本为准，否则多一个假删除行。
- `delete_file` 整块红：`StepDiff.mode` 增第三种取值，不复用 `create`。
- `write_file` 覆盖看 `details.diff` 是否存在，**不沿用 `created`**。
- 不存整文件基线、不改 JSONL 已有字段。
- codemode 嵌套调用不在 B4b-2：转录里没有它的工具行，要先接进转录，另列一条。

### 12.3 前置

- ~~B4b v1 还在 `7.3.1`（§8.2 七条人眼验收未跑）~~ → 2026-12-25 22:06 用户看过认可，v1 收口（B4 → 7.3.7）。**B4b-2 以 B24 进池（7.3.2）。**
- `feat/b4b-transcript-diff` 分支现已并入「无界 while」的提交，B4b-2 另开分支，不叠在这条上。

---

## 十三、详细设计 · B4b-2（B24）

> 依据：§十二（PM 定的切法与边界）+ Developer 2026-12-25 22:06 的四条核对。一句话：**旧文在服务端写盘 / 删除前读一次，用同一套 `buildLineDiff` 算好 hunk 塞进 `details.diff`；前端照旧读 `details` 画图。** 不存旧文全文、不改 JSONL 结构、不碰红线。

### 13.1 范围

| 场景 | 能不能画 diff | 怎么来 |
|---|---|---|
| `write_file` 覆盖已有文件（`created === false`） | ✅ 新做 | 写盘前读旧文 → `buildLineDiff(oldText, content)` |
| `delete_file` | ✅ 新做 · 整块红 | 删除前读旧文 → `buildLineDiff(oldText, "")` |
| `write_note` 覆盖已有笔记 | ✅ 新做 | 写盘前读旧文 → `buildLineDiff(oldText, 实际写入文本)`（= `content + "\n"`） |
| `write_note` 新建 / `write_file` 新建 | 同 v1 | write_file 新建走 v1 的 `created === true`；write_note 新建无旧文 → 老样式 |
| `edit_file` | 同 v1 | 从 `arguments` 算，不看 `details` |
| 老记录（无 `details.diff`） | 退老样式 | 不猜、不读盘补 |
| `bash` / MCP / 扩展工具 / codemode 嵌套调用 | ❌ 不做 | 见 13.9 |

### 13.2 数据形状（`details.diff`）

```ts
// details = { path: string; created?: boolean; diff?: LineDiff }
export type LineDiff = {
  rows: DiffRow[];   // ctx / del / add / gap —— 与 v1 同一个类型
  added: number;     // LCS 出来 add 的条数（折叠前数，同 v1）
  removed: number;
};
```

- **只存算好的 hunk（`rows` 已经带好 ±3 行上下文与 `gap`）**，不存 `before` / `after` 全文 —— 这是 §6.1「不存旧文全文」的延续。
- 复用 v1 已有的 `LineDiff` 类型和 `diff-block` 组件，**没有新类型**（只给 `StepDiff.mode` 加第三个值）。
- `details` 在 `ToolResultMessage` 上是 `unknown`（`lib/types.ts:105`）、转录已经透传（v1 做的）⇒ 前端拿到的是同一个对象。

### 13.3 改动 A · `line-diff` 挪到 `lib/`

- `git mv app/lib/line-diff/index.ts lib/line-diff/index.ts`、`index.test.ts` 同理（`vitest.config.mts` 的 `lib/**/*.test.ts` 已经收得到）。
- 两个前端引用改路径：`app/components/transcript/tool-row.tsx` 与 `diff-block.tsx` 的 `../../lib/line-diff` → `@/lib/line-diff`。
- 文件内容本身是纯函数（不 import node 模块），挪过去即可，不改逻辑。

### 13.4 改动 B · 新纯函数（加在 `lib/line-diff/index.ts`）

```ts
/** details 里存 diff 的字符预算：rows 里 text 字符合计，超了 → null */
export const DETAILS_DIFF_MAX_CHARS = 16_000;
export function clipDiffForDetails(diff: LineDiff | null): LineDiff | null;

/** details.diff 是不是一份合法的 LineDiff（前端拿到的是 unknown，必须验形状） */
export function isLineDiff(value: unknown): value is LineDiff;
```

- `clipDiffForDetails`：`null` 进 `null` 出；`rows.reduce((n, r) => n + (r.kind === "gap" ? 0 : r.text.length), 0) > 16_000` → `null`（不截断成半份 diff —— 半份会骗人）。
- `isLineDiff`：`rows` 是数组、每项 `kind` ∈ `ctx/del/add/gap` 且字段类型对、`added`/`removed` 是有限数字；不合法 → `false`。**不信 `details` 里来的任何东西**（它来自 JSONL / 模型时代的老数据）。

### 13.5 改动 C · 读旧文的共用 helper（`lib/tools/shared/index.ts`）

```ts
/** 读旧文用于算 diff；缺文件 / 不是文件 / 读失败 / 太大 → null（调用方就当算不了） */
export async function readOldTextForDiff(
  filePath: string,
  maxBytes = 256 * 1024,
): Promise<string | null>;
```

- `stat` 一下：`size > maxBytes` → `null`（**不读**）；`isDirectory()` → `null`；`ENOENT` / 其它错 → `null`（工具自己的报错逻辑照旧，不在这里抢）。
- `readFile(filePath, "utf8")` → 字符串。**所有失败只回 `null`、不抛** —— 算不了 diff 不是工具失败的理由。

### 13.6 改动 D · 三个工具出 `details.diff`

**`lib/tools/write/index.ts`**（`stat` 判完 `created` 之后、`writeFile` 之前）
```ts
const oldText = created ? null : await readOldTextForDiff(filePath);
const diff =
  oldText === null ? null : clipDiffForDetails(buildLineDiff(oldText, content));
...
details: { path: rel, created, ...(diff ? { diff } : {}) },
```
- 覆盖且**内容没变** → `buildLineDiff` 回 `null` → 没 diff（老样式），不画空 diff。
- 新建（`created === true`）→ 不读旧文、不带 `diff`（前端走 v1 的 `created` 分支）。

**`lib/tools/delete/index.ts`**（`stat` / 目录检查之后、`rm` 之前）
```ts
const oldText = await readOldTextForDiff(filePath);
const diff = oldText === null ? null : clipDiffForDetails(buildLineDiff(oldText, ""));
details: { path: rel, ...(diff ? { diff } : {}) },
```
- 新文本 = 空串 ⇒ 整块红（全是 `del`）；前端 `mode: "delete"`。
- **> 400 行（`old + 0 > 400`）或 > 256KB 的文件，`buildLineDiff` 直接回 `null` ⇒ 删大文件不出 diff（老样式）**，如实记着。

**`lib/tools/write-note/index.ts`**（`mkdir` / `writeFile` 之前）
```ts
const newText = `${content}\n`;           // 必须和 writeFile 写进去的**同一个串**
const oldText = await readOldTextForDiff(notePath);
const diff = oldText === null ? null : clipDiffForDetails(buildLineDiff(oldText, newText));
details: { path: rel, ...(diff ? { diff } : {}) },
```
- 实际写入是 `content + "\n"`；旧文也带结尾换行。`toLines` 的归一让「`"hi"\n` 与 `"hi"` 等价」⇒ 同内容重写**不会**多出一个假删除行（Developer 提醒的那条）。
- 新建笔记 `oldText === null` → 无 diff（老样式）—— v2 不做 write_note 的绿块。

### 13.7 改动 E · 前端 `stepDiffOf`（`lib/line-diff/index.ts`）与类型

`StepDiff.mode` 由 `"edit" | "create"` → `"edit" | "create" | "delete"`。

判定表（自上而下，先中先得；**不看名字就认**的 `details.diff` 一律过 `isLineDiff`）：

| # | 条件 | 返回 |
|---|---|---|
| 1 | `name === "edit_file"`，`path/oldText/newText` 都是 string | `{ path, mode: "edit", diff: buildLineDiff(oldText, newText) }`（v1，不读 details） |
| 2 | `name === "write_file"` 且 `details.created === true`，`path/content` 是 string | `{ path, mode: "create", diff: buildLineDiff("", content) }`（v1） |
| 3 | `name === "write_file"` 且 `isLineDiff(details.diff)` | `{ path: details.path ?? args.path, mode: "edit", diff: details.diff }` |
| 4 | `name === "delete_file"` 且 `isLineDiff(details.diff)` | `{ path: details.path ?? args.path, mode: "delete", diff: details.diff }` |
| 5 | `name === "write_note"` 且 `isLineDiff(details.diff)` | `{ path: details.path, mode: "edit", diff: details.diff }` |
| 6 | 其余（没 `details.diff` 的老记录、bash、MCP / 扩展、未知工具） | `null` → 老样式 |

- 第 3–5 行的 `path` 先取 `details.path`（`write_note` 用 `fileName` 拼的真实相对路径，比 args 准）；`details.path` 不是 string 才退 `args.path`（第 5 行没有就 null）。

### 13.8 改动 F · 界面（两处小改，**先补原型再动 `app/`**）

- `diff-block.tsx` 头部：`create` → 「新建」+ 只画 `+A`；**`delete` → 「删除」+ 只画 `−R`**（不画 `+0`，同 v1 的 create 规则）；`edit` 照旧 `+A −R`。
- `tool-row.tsx`：现在 `diff.mode === "edit"` 才画 `−R` → 改成 `diff.mode !== "create"`（edit / delete 都画 `−R`）。
- **新增的视觉只有「删除」那枚 tag + 整块红**：按 AGENTS 11.8，先出静态原型再看代码。⚠️ 2026-12-28 核实：v1 的原型 `workspace/prototype-b4-transcript-diff.html` 已随 2026-12-10 那批清理删掉（`workspace/` 下只剩三个别的原型）⇒ **重画一份** `workspace/prototype-b24-diff.html`（单文件，含 delete_file 整块红 + 头部「删除」、write_file 覆盖、write_note 覆盖三个场景），用户看过点头再改 `app/`。

### 13.9 明确不做（B24）

- codemode 嵌套调用（不是 `toolCall` 块、转录里没有工具行 —— 要先接进转录，另立一条）。
- `bash` / MCP / 扩展工具。
- `write_note` 新建的绿块、`write_file` 的「覆盖」tag。
- 不存整文件基线（B4c 的事）、不改 JSONL 已有字段、不引 `diff` 包。
- 超过任一条守卫（行数合计 > 400 / 旧文 > 256KB / diff 文本 > 16,000 字符）→ 不出 diff，老样式（**宁可不画，不画半份**）。
- 已知边界：diff 仍是「意图」—— 读盘的 `before` 是那一刻的文件内容；写入失败时 diff 照画、失败原因照显示（同 v1）。

### 13.10 文件级改动清单

| 文件 | 改动 | 约几行 |
|---|---|---|
| `app/lib/line-diff/*` → `lib/line-diff/*` | `git mv`（含 13 条测试） | 移文件 |
| `lib/line-diff/index.ts` | `clipDiffForDetails` / `isLineDiff` / `StepDiff.mode="delete"` / `stepDiffOf` 判定表 3–5 行 | +60 |
| `lib/line-diff/index.test.ts` | 新单测（§14.1） | +60 |
| `lib/tools/shared/index.ts` + test | `readOldTextForDiff` | +30 |
| `lib/tools/write/index.ts` + test | 覆盖 → `details.diff` | +15 |
| `lib/tools/delete/index.ts` + test | → `details.diff` | +10 |
| `lib/tools/write-note/index.ts` + test | → `details.diff` | +12 |
| `app/components/transcript/tool-row.tsx` | import 路径 + `−R` 条件 | +3 |
| `app/components/transcript/diff-block.tsx` | import 路径 + `delete` 头部 | +10 |
| `workspace/prototype-b24-diff.html` | 新画（delete 整块红 + 覆盖写两个场景；先给用户看） | 新文件 |

不碰：`lib/agent/index.ts`（红线）、`app/lib/transcript/`（details 已透传）、JSONL 结构。

---

## 十四、验收 · B24（B4b-2）

### 14.1 单测（`npm test` 绿）

**`lib/line-diff/index.test.ts`（新）**
1. `clipDiffForDetails`：预算内原样返回；超 16,000 字符（一条超长行即可）→ null；null 进 null 出。
2. `isLineDiff`：合法 `LineDiff` → true；`null` / `{}` / `rows` 里有 `kind: "x"` / `added` 不是数字 → false。
3. `stepDiffOf`：`write_file` + `{ created: false, path, diff }` → `mode: "edit"`、diff 就是那份。
4. `stepDiffOf`：`write_file` + `{ created: true }`（无 diff）→ 仍走 `mode: "create"`（v1 不回退）。
5. `stepDiffOf`：`delete_file` + `{ path, diff }` → `mode: "delete"`、`added === 0`。
6. `stepDiffOf`：`write_note` + `{ path, diff }` → `mode: "edit"`。
7. `stepDiffOf`：`write_file`（`created: false`、无 diff）/ `delete_file`（无 diff）/ `write_note`（无 diff）→ **null**（老记录退老样式）。
8. `stepDiffOf`：`details.diff` 非法（`{ rows: "x" }`）→ null，不抛。

**`lib/tools/write/index.test.ts`（新）**
9. 覆盖已有文件 → `details.created === false` 且 `details.diff` 有 `added` / `removed` / `rows` 且数字对得上。
10. 覆盖但内容没变 → `details.diff === undefined`。
11. 新建 → `details.created === true`、`details.diff === undefined`。
12. 旧文 > 上限（> 256KB；用 `vi.spyOn` 或一个大文件夹具）→ `details.diff === undefined`，写盘照常成功。
13. 旧文读得了但 diff 文本超 16,000 字符 → `details.diff === undefined`。

**`lib/tools/delete/index.test.ts`（新）**
14. 删除带内容的文件 → `details.diff`：`removed === 行数`、`added === 0`、rows 全 `del`。
15. 文件不存在 → 仍抛「文件不存在」（原有行为），无 details。
16. 超过 400 行 → `details.diff === undefined`。

**`lib/tools/write-note/index.test.ts`（新）**
17. 覆盖已有笔记 → `details.diff` 存在，`removed` / `added` 合理。
18. 同内容重写（不含 / 含结尾换行）→ `details.diff === undefined`（没有假删除行）。
19. 新建笔记 → `details.diff === undefined`。

**`lib/tools/shared/index.test.ts`（新）**
20. `readOldTextForDiff`：缺文件 → null、目录 → null、正常文件 → 内容、超字节上限 → null。

原有全部用例（v1 的 16 条 + 全套）继续绿；挪路径后 `app/` 里不再有对 `app/lib/line-diff` 的引用（`grep` 一下）。

### 14.2 人眼（用户看；默认不截图）

1. `write_file` 覆盖一个已有文件 → 行上 `+A −R`，展开是和 `edit_file` 一样的红绿 diff。
2. `write_file` 新建 → 仍是 v1 的整块绿（`created` 分支没被改坏）。
3. `delete_file` → 行上 `−N`，展开整块红、头部「删除」。
4. `write_note` 覆盖已有笔记 → 出 diff。
5. 打开老会话 / 老记录 → 仍老样式（没有 `details.diff`，不猜）。
6. 覆盖超大文件（> 256KB 或 > 400 行）→ 老样式，界面不卡、不报错。
7. `write_note` 同内容重写 → 不出 diff。
8. 顺带回看：v1 的 `edit_file`、v1 的 write_file 新建 / 覆盖旧样式，全都没变。

### 14.3 机械闸门

- `npm run type-check`
- `npm test`
- `npm run lint`（含 `.tsx ≤ 500`）
- `node scripts/check-plan.mjs`

### 14.4 开工前

- 先画 `workspace/prototype-b24-diff.html`（delete 头部「删除」+ 整块红、write_file 覆盖、write_note 覆盖）→ 用户看一眼点头 → 才动 `app/`（AGENTS 11.8）。v1 的旧原型已删，不能在上面补。
- 新开分支（`feat/b24-b4b2-diff`，不叠在 `feat/b4b-transcript-diff` 上——那条已并入无界 while 的提交）。

---

## 十五、终态 · B24 / B4b-2（2026-12-28 交付）

> 代码提交：`31bb5f9`（feat(diff): write_file 覆盖 / delete_file / write_note 也出 diff（B24）），分支 `feat/b24-b4b2-diff`（从合完 v1 的 `main` 拉出，前置合并提交 `7ef48a1`）。
> 每条都有终态 —— 完成 / 明确不做 + 理由，不留 `—`。

| 条目 | 终态 | 说明 / 位置 |
|---|---|---|
| 13.3 `line-diff` 挪到 `lib/` | ✅ 完成 | `git mv app/lib/line-diff → lib/line-diff`；`diff-block.tsx` / `tool-row.tsx` 的 import 改 `@/lib/line-diff` |
| 13.4 `clipDiffForDetails` / `isLineDiff` | ✅ 完成 | `lib/line-diff/index.ts`；16,000 字符上限（超了整份不存）；`isLineDiff` 拆出 `isDiffRow` 过 complexity |
| 13.5 `readOldTextForDiff` | ✅ 完成 | `lib/tools/shared/index.ts`：缺文件 / 目录 / 读失败 / 超 256KB → null，从不抛 |
| 13.6 三个工具出 `details.diff` | ✅ 完成 | `write`（覆盖时）、`delete`（新文本为空，整块红）、`write-note`（对比 `content + "\n"`）；新建 / 无改动 / 超守卫都不带 diff |
| 13.7 `stepDiffOf` 判定表 | ✅ 完成 | v1 两条（edit_file / write_file 新建）不变；新增 write_file 覆盖、delete_file、write_note 三条只认 `details.diff`（验形状）；其余 null |
| 13.8 界面 | ✅ 完成 | `diff-block` 头部：delete → 「删除」标 + 只画 `−R`；`tool-row` 行上：delete 不画 `+A`、create 不画 `−R`（edit 两个都画） |
| 14.1 单测 20 条 | ✅ 20/20 | line-diff 8 条（`clipDiffForDetails` / `isLineDiff` / `stepDiffOf` 新判定）+ write 5 条 + delete 3 条 + write-note 3 条 + shared 4 条（`readOldTextForDiff`） |
| 14.2 人眼 8 条 | ⏳ 未验收 | **没跑**，留给用户点；原型看过（2026-12-28 用户「ui没问题」） |
| 14.3 机械闸门 | ✅ 4/4 | tsc / ESLint / vitest 136 文件通过 1913 passed / check-plan 一致 |
| 14.4 原型 + 分支 | ✅ | `workspace/prototype-b24-diff.html` 已画且用户确认；分支 `feat/b24-b4b2-diff` |
| codemode 嵌套调用 / bash / MCP / 扩展工具 | ⛔ 未定案 · 明确不做 | §13.9：转录里没有工具行，另立一条 |
| write_note 新建绿块、write_file 覆盖 tag | ⛔ 未定案 · 明确不做 | §13.9：v2 不做，宁可不画不画半份 |

