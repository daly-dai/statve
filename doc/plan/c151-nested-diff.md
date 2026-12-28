# C151 · codemode 嵌套调用里的改动出 diff（轨迹视图）

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：B24 终态表 §十五 把「codemode 嵌套调用」划为「未定案 · 明确不做」（`doc/plan/b4-diff-preview.md` §13.9）+ 用户 2026-12-28「要不要把他纳入进来 正好我们一起测」+ PM 2026-12-28 定的 v1 范围 + 代码实读（每条带 file:line）。

---

## 一、需求（池子行原文）

| ID | 一句话 |
|---|---|
| **C151** | **codemode 嵌套调用里的 `edit_file` 也出 diff**：嵌套调用在转录里没有工具行（只在轨迹里按 `parentToolCallId` 折叠可见）——**在轨迹视图的检查器里给它画 diff** |

---

## 二、依据

### 2.1 为什么是「另立一条」

- B24（B4b-2）的 §13.9 把「codemode 嵌套调用」划出范围：**转录里没有嵌套调用那一行**（它不是 `toolCall` 块）；终态表那一格写的是「未定案 · 明确不做 · 另立一条」。B24 已交付（`main` 的 `53db98f`），所以这里另开一条、不并回 B24。

### 2.2 v1 范围（PM 2026-12-28 定）

- **只接 `edit_file`** —— 它的 `oldText` / `newText` 就在 `tool_execution_start.args` 里，当场算，**不读 `details`、不新增字段、不落盘**。
- 嵌套的 `write_file` / `delete_file` / `write_note` **这次不动**（就算 trace 里有 `details.diff` 也不在 v1 范围里，另立一条）。
- 转录里的 `codemode` 行保持摘要，不动。

### 2.3 现状（2026-12-28 代码实读）

| 事实 | 位置 |
|---|---|
| 嵌套调用（**codemode** = 脚本编排：模型写一段 JS，在脚本里用 `tools.xxx(…)` 再调工具）发 `tool_execution_start` / `tool_permission` / `tool_execution_end`，三条都带 **`parentToolCallId`**（父调用的 id） | `lib/agent/tool-call/index.ts:210` / `:224` / `:240` |
| 子调用 id = `${父id}#序号` | `lib/agent/tool-call/index.ts:200` |
| **嵌套调用的结果回脚本、不进消息历史**（所以转录里根本没有这条工具行） | `lib/agent/tool-call/index.ts:182`（注释原文「结果回脚本、不进消息历史」） |
| 轨迹（`trace.<runId>.jsonl`）原样存这三个事件：`tool_execution_start.args` 是完整参数；`tool_execution_end.result` 是完整 `ToolResult` | `lib/trace/index.ts:68-83`（`toStoredEvent`）· `lib/types.ts:227-240` |
| 折叠（**折叠** = 把事件流收成一条条记录的纯函数 `foldTrace`）折出的 **`TraceRecord`**（轨迹里的一条记录）：`label = toolName`、`argsText`（压成一行的 JSON）、`resultText`（出参文本）、`parentId`（父记录 id） | `app/lib/trace-steps/index.ts:351-375`（openTool）· `:378-399`（closeTool）· `:68-72`（`parentId`） |
| 轨迹视图按 `parentId` 建树，嵌套行缩进画在父行下面 | `app/components/trace-viewer/index.tsx:239-242`（`childrenByParent`） |
| 轨迹检查器（选中一条记录后的右侧面板）的工具 tab 只有三个：参数 / 结果 / 计时（加上正文是四个） | `app/components/trace-inspector/index.tsx:21-28`（`TOOL_TABS`） |
| 折叠在服务端做、按 run 缓存（字节数没变就不重折），结果 JSON 发给前端 | `app/api/traces/_lib/session-view/index.ts:64` |
| **`stepDiffOf({ name, args, details })`**（B24 已有；转录用的就是它）决定一步工具调用能不能画 diff | `lib/line-diff/index.ts:327-342` |
| **`DiffBlock`**（画 diff 的组件）只要 `{ path, mode, diff }`（**`StepDiff`**） | `app/components/transcript/diff-block.tsx:62` · 类型 `lib/line-diff/index.ts:172-177` |
| 实测嵌套调用在真实轨迹里的形状：`toolCallId` 形如 `call_…#1`、带 `parentToolCallId`、`args` 完整 | `~/.statve/sessions/--E-work-space-sdesign--/s_2026-12-21T06-15-51-798Z_seswbs/trace.run_2026-12-21T06-16-15-403Z_2jvsby.jsonl` |

→ 结论：**数据都在轨迹里**（`tool_execution_start.args`），缺的只是「折的时候算一下」和「检查器画出来」。

### 2.4 原型数据（2026-12-28 实跑）

- 假模型驱动真实引擎跑出的探针轨迹：`C:\Users\25082\.config\alma\scratch\c151-probe-nested-trace.jsonl`（零 token），里面有带 `parentToolCallId: "call-top"` 的嵌套 `edit_file`、`write_file` 覆盖、`delete_file`。
- ⚠️ 在 `scratch` 里随时可能被清 —— **出原型时拷一份到 `workspace/`** 当样例，别引用 `scratch` 路径。

---

## 三、详细设计

> 一句话：**diff 挂在轨迹的工具记录上** —— `foldTrace` 给 `edit_file` 的工具记录算一个 `diff`（判定用 B24 已有的 `stepDiffOf`），轨迹检查器里多第五个 tab「改动」画 `DiffBlock`。**转录不动。**

### 3.1 范围

| 场景 | 能不能出 diff | 怎么来 |
|---|---|---|
| 轨迹里的**嵌套** `edit_file` | ✅ v1 | `tool_execution_start.args` 里的 `oldText` / `newText` → `stepDiffOf` 当场算 |
| 轨迹里的**顶层** `edit_file` | ✅ 顺带 | 同一条路径（`stepDiffOf` 只认 `args`） |
| 轨迹里的嵌套 `write_file` 覆盖 / `delete_file` / `write_note` 覆盖 | ❌ **v1 不做**（另立一条） | 它们要 `result.details.diff`；PM 2026-12-28 定：v1 只接 `edit_file` |
| 轨迹里的顶层 `write_file` / `delete_file` / `write_note` | ❌ v1 不做 | 同上；v1 的判定只看 `edit_file` |
| 转录里的 `codemode` 行 | ❌ 不做 | 转录只读会话消息，嵌套调用不在会话里（`lib/agent/tool-call/index.ts:182`） |
| 轨迹列表行上的 `+A −R` 小标 | ❌ 不做 | 只在检查器里加 tab，不动列表布局 |
| 老 run 的 `edit_file` | 照样能算 | 参数里有 `oldText` / `newText`（和转录一样） |
| `bash` / MCP / 扩展工具 | ❌ 不出 | 不出 diff |

### 3.2 数据：`TraceRecord` 加一个可选字段

```ts
// app/lib/trace-steps/index.ts
export type TraceRecord = {
  …
  /** 这一步能不能画 diff；不能就没有这个字段（B24 的 stepDiffOf 判的） */
  diff?: StepDiff;   // { path: string; mode: "edit"; diff: LineDiff }
};
```

- 复用 `lib/line-diff` 的 `StepDiff` / `LineDiff` —— 不新造类型。
- 上限沿用 B24：**`buildLineDiff` 400 行**（`lib/line-diff/index.ts:45`）—— 不新增阈值、不截半份。
- v1 只有 `mode: "edit"`（`edit_file` 从参数算出来的一定是 edit）。

### 3.3 改动 A · `app/lib/trace-steps/index.ts`

- `openTool` 已经有 `event.args`：**在 openTool 里**（而不是 closeTool）就能算 —— `event.toolName === "edit_file"` 时 `stepDiffOf({ name: "edit_file", args: event.args })`，非 null 写进 `record.diff`。
- 工具名直接用 `event.toolName`（`label` 是显示名，别借它）。
- **不新增判定分支、不看 `details`**：判定全交给 `stepDiffOf`（B24 已有 8 条单测兜着）。import 写法同 `app/components/transcript/tool-row.tsx:16`：`from "@/lib/line-diff"`。
- 注意：`stepDiffOf` 对非 `edit_file` 名字会走 `details` 那几条（`write_file` / `delete_file` / `write_note`）；v1 在调用处**先判 `event.toolName === "edit_file"`** 再调用，这样嵌套 write/delete 不在 v1 范围也不会漏出来。

### 3.4 改动 B · `app/components/trace-inspector/index.tsx`

- `InspectorTab` 增 `"diff"`；**第五个 tab** 「改动」（放在「参数」之前，成为工具记录的第一个）。
- 只有记录带 `diff` 时才出现这个 tab；**没有 `diff` 的记录，tab 列表和今天一模一样**（参数 / 结果 / 计时）。
- 新 `DiffTab({ record })`：`<DiffBlock {...record.diff} />`（复用转录的 `DiffBlock`，不新写组件、不新造颜色）。
- `defaultInspectorTab`（默认打开的 tab）：
  - 有 `diff` 的工具记录 → `"diff"`（默认打开「改动」）；
  - 没有 `diff` 的工具记录 → `"params"`（照旧，不改变现有轨迹的查看习惯）；
  - 非工具记录 → `"text"`（照旧）。
- 界面不显示「第 N 次调用」：子调用的序号只活在 id（`父id#1`）里，视图靠缩进与行序表达顺序；v1 不为它新算一个字段。

### 3.5 不碰

- `lib/agent/index.ts`（红线）、`lib/agent/tool-call/*`、JSONL 结构、trace 文件格式、`app/lib/transcript/*`（转录）。
- trace-viewer 的**布局**不动（不断言不碰：3.7 要改它的选中状态）

### 3.6 改动 C · 轨迹详情面板「默认可关」（Owner 2026-12-28 追加）

> 原话：「目前轨迹详情是一直在右侧打开的 然后点击切换 我现在先搞做轨迹详情可关闭 选中再展示，默认是关闭的 也可以手动关闭」

- **现状**：面板常驻右侧 —— 没选时用 `?? latest`（`app/components/trace-viewer/index.tsx:72-73`）兜底选中「最后一条记录」，所以一进轨迹 tab 面板就开着，且没有关掉的办法。
- **改成**：
  1. **默认关闭**：组件挂载时 `selectedId = null`，**去掉 `?? latest` 兜底**（不自动选中任何记录）。进轨迹 tab → 只有列表，右边没有面板。
  2. **选中才展示**：点列表里任意一条记录 → 面板打开、显示那条（`selectRecord` 已经有）。
  3. **手动关闭**：面板头部加一个关闭按钮（×）→ `selectedId = null`、面板消失；再点任意一条 → 又开。
  4. **点另一条**：面板保持开着、内容切换（和今天一样）。
- **一个状态，不新增布尔**：开 / 关 = `selectedId` 是不是 `null`（`trace-viewer/index.tsx:46` 已有的状态）。不新增 `open` 布尔 —— 两个状态会不同步（关了但还记着上一条 = 下次点开是旧记录）。
- **对现有行为的影响（要报出来，不是顺手改）**：
  - 「最后一条记录被自动选中」没了 —— 新 record 到达**不再自动弹开**面板（live 时也不弹）。
  - 面板关着时**不渲染** `TraceInspector`（`trace-viewer/index.tsx:221`），列表区占满宽度（布局回流，就是它的自然表现）。
  - **「跳转」入口要重新打开面板**：`onGoto`（计时 tab 的跳转链接 / 错误跳转 / `selectRecord`，`:113` 会 `setSelectedId(id)`）→ 本来就会把 id 设上、面板随之打开 —— 这把「跳过去却看不到详情」的坑堵住了。验收要覆盖。
  - 切换 tab 再回来仍是关闭（组件重挂载 → 初始值）。
  - **动到 `app/components/trace-viewer/index.tsx`**（`?? latest` 那两行 + 传 `onClose`）与 `trace-inspector/index.tsx`（关按钮）。**不碰红线 `lib/agent/index.ts`**；不动任何数据。

### 3.7 原型（AGENTS 11.8，动手前）

- `workspace/prototype-c151-trace-diff.html`：轨迹检查器里「改动」tab 的**改前 vs 改后并排**（用探针轨迹里真实那条嵌套 `edit_file` 调用；显示 tab 条多出来的「改动」+ `DiffBlock` 展开的样子；再看一条没有 diff 的记录：tab 条仍只有原来的三个）。
- 跑的数据样例拷贝到 `workspace/` 下（别引用 `scratch`）。
- **加上 3.6 的形态**：进轨迹 tab 默认只有列表（右边**没有**面板）→ 点 `edit_file` 那条才打开 → 点 × 关掉 → 再点另一条又开；没有 `diff` 的记录点开后仍是三个 tab。
- 看过点头再动代码。

---

## 四、验收

### 4.1 单测（`app/lib/trace-steps/index.test.ts` 新增）

1. 顶层 `edit_file`（args 齐）→ `record.diff`：`mode: "edit"`，`added` / `removed` 对得上。
2. 嵌套 `edit_file`（`tool_execution_start` 带 `parentToolCallId`、`tool_execution_end` 配得上）→ `record.diff` 非空，`parentId` 指向父记录。
3. 嵌套 `edit_file` 但 `oldText` / `newText` 有一边不是字符串 → `record.diff === undefined`（不抛）。
4. 嵌套 `edit_file` 但 `oldText` 与 `newText` 相同 → `record.diff === undefined`（`buildLineDiff` 不改也就没有 diff）。
5. **v1 边界**：嵌套 `write_file` 覆盖（`result.details` 带 `diff`）→ `record.diff === undefined`（v1 只接 `edit_file`，不因 details 漏出）。
6. **v1 边界**：嵌套 `delete_file` / `write_note` → `record.diff === undefined`。
7. `bash` / 未知工具 → `record.diff === undefined`。
8. 没配对的 end（孤儿）→ 照旧不造记录、不抛。

> 夹具规则（AGENTS 11.5 ②）：用真 `foldTrace` 的输入形状（`tool_execution_start` / `tool_execution_end` 事件）；夹具不超过十来行；**不手造「真实数据里不存在的状态」**。

### 4.2 组件（`app/components/trace-viewer/index.test.tsx` 新增 —— 3.6 可关闭）

9. 刚进轨迹 tab（没有任何选中）→ **没有面板**（`TraceInspector` 不渲染）—— 去掉 `?? latest` 兜底。
10. 点列表里一条记录 → 面板出现、显示那条；点 × → 面板消失；再点一条 → 面板又出现。
11. 面板开着时点另一条 → 内容切换、面板保持开着。
12. 跳转入口（`onGoto` / 错误跳转）→ 面板打开到目标记录（不是关了还看不见）。
13. 新记录到达（`fold.records` 变长）而面板关着 → **不会自己弹开**。

### 4.3 组件（`app/components/trace-inspector/index.test.tsx` 新增）

9. 记录带 `diff` → tabs 里有「改动」；点开渲染 `DiffBlock`（能看到 `+` / `−` 行）。
10. 记录带 `diff` → **默认打开「改动」**（`defaultInspectorTab` 返回 `"diff"`）。
11. 记录没有 `diff` → 没有「改动」tab，且默认仍是 `"params"`（现有查看习惯不被改坏）。

### 4.4 人眼（Owner 真机）

1. 跑一个 codemode 会话，脚本里 `tools.edit_file(…)` 改一处 → 打开轨迹 tab → 点开那条嵌套子行 → 默认落在「改动」tab，看到红绿 diff。
2. 一条没有 diff 的工具记录（`bash` / 嵌套 `write_file`）→ tab 条和今天一致，没有「改动」。
3. 顶层 `edit_file` 在轨迹里看到的 diff 和转录里一模一样。
4. 老 run 的嵌套 `edit_file` 照样出 diff。
5. 轨迹列表 / 时间轴没有变化（没加新行、没改布局）。
6. 进轨迹 tab → 右侧**没有**面板，列表占满宽度；点任意一条 → 面板出现；点 × → 面板消失；再点一条 → 又出现。
7. 关着面板时新记录进来 → 不会自己弹开。

### 4.5 机械闸门

- `npm run type-check`
- `npm test`
- `npm run lint`
- `node scripts/check-plan.mjs`

### 4.6 开工前

- 先画 `workspace/prototype-c151-trace-diff.html` → 用户看一眼点头 → 才动 `app/`。
- 从 `main` 拉分支 `feat/c151-trace-nested-diff`（一批一分支）。

---

## 五、⚠️ 缺什么才能定案

- 没有阻塞项：数据（`tool_execution_start.args`）、判定（`stepDiffOf`）、画（`DiffBlock`）、挂载点（轨迹检查器 tab）都已就位。
- 唯一的事：**原型形态**（3.6）要 Owner 看过才动代码（AGENTS 11.8）。
