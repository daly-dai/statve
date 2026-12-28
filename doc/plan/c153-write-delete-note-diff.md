# C153 · 轨迹里的 `write_file` 覆盖 / `delete_file` / `write_note` 也出 diff

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：Owner 2026-12-28「我只有 write_file 的轨迹 还有为什么只有 edit 可以看到差异」+ Developer 的解释（数据在 `details.diff` 里，是 v1 没接）+ Designer 2026-12-28 的三条显示规则。

---

## 一、需求（池子行原文）

| ID | 一句话 |
|---|---|
| **C153** | **轨迹里的 `write_file` 覆盖、`delete_file`、`write_note` 也出 diff**（顶层和嵌套都接，数据源是工具结果的 `details.diff`，判定复用 `stepDiffOf`） |

---

## 二、依据

### 2.1 现状（2026-12-28 代码实读）

| 事实 | 位置 |
|---|---|
| 折叠时**只有 `edit_file`** 会算 diff（v1 范围的来源），其余工具名一律不算 | `app/lib/trace-steps/index.ts:366-369`（`openTool`：`event.toolName === "edit_file" ? stepDiffOf(...) : null`） |
| `stepDiffOf` **本身已经认这三种**（`write_file` 覆盖 / `delete_file` / `write_note`），只是要拿到 `details` | `lib/line-diff/index.ts:317-342`（`stepDiffOf`）、`:307-315`（`storedDiffFor`）、`:285-291`（`storedDiffOf`） |
| `details` 就在 `tool_execution_end` 的 `result` 里：顶层事件 `result: { content, details }`；嵌套同样带整份 `result` | `lib/types.ts:231-238`；`lib/agent/index.ts:238-248`；`lib/agent/tool-call/index.ts:233-240` |
| 服务端写盘时已经算好并放进 `details.diff`（`write` 覆盖 / `delete` / `write_note` 都有） | `lib/tools/write/index.ts:59-79` · `lib/tools/delete/index.ts:63` · `lib/tools/write-note/index.ts:62` |
| 轨迹落盘**保留**整份事件（只去掉流式 `message`），所以 `details.diff` 已经在 JSONL 里 —— **不用改 trace 格式、不用重跑** | `lib/trace/index.ts:63-71`（`toStoredEvent`） |
| 折叠的 `closeTool` 只取 `resultText`，**没碰 `details`**；`OpenTool` 只存 `{ record, startedAt }`，没存 `args` / `toolName` | `app/lib/trace-steps/index.ts:393-412` · `:166` |
| `details.diff` 有字符预算（16,000），**超预算整份不存**（`clipDiffForDetails` 返回 null） | `lib/line-diff/index.ts:186-197` |
| UI 层**已经全是数据驱动**：`record.diff` 有值 → 出现「改动」tab、排第一、默认打开 | `app/components/trace-inspector/index.tsx:39-49`（`tabsFor` / `defaultInspectorTab`） |
| ⚠️ 一处注释说「现在只有 edit_file，C151」—— 要跟着改 | `app/components/trace-inspector/index.tsx:27` |

### 2.2 为什么只有 `edit_file` 能出差异（回答 Owner，记在这里）

- `edit_file` 的 `oldText` / `newText` 在 `tool_execution_start.args` 里，截获就能当场算；
- 另外三种的旧文在服务端，diff 是算好塞进 `tool_execution_end.result.details.diff` 的，而折叠只存了 `resultText`，**是没接，不是没数据**。
- ⇒ C153 的全部内容就是「把 `details` 接进折叠」。

---

## 三、详细设计

> 一句话：**在 `closeTool` 里用同一条 `stepDiffOf({ name, args, details })` 算一次**，有就挂 `record.diff`；UI 一行不改（只改注释）。

### 3.1 折叠侧（`app/lib/trace-steps/index.ts`，唯一有逻辑的改动）

- `OpenTool` 从 `{ record, startedAt }` 扩成 `{ record, startedAt, toolName, args }` —— `openTool` 时已有 `event.toolName` / `event.args`，顺手存下。
- `openTool` 里那段 `toolName === "edit_file" ? stepDiffOf(...) : null` 的**特判删掉**（diff 统一挪到 close 时算）。
- `closeTool` 末尾加：
  ```ts
  const diff = stepDiffOf({ name: open.toolName, args: open.args, details: event.result.details });
  if (diff) open.record.diff = diff;
  ```
- **为什么统一在 close 时算**：`details` 只在 end 有；`edit_file` 在 start 算的那条路保留会让「两种算法 + 两个时机」并存，下次又得记住谁在哪。代价：运行中的 `edit_file` 记录在结束前不再先显示 diff —— 可以接受（那条记录还没 `durationMs`，本来也不是完整记录）。
- **验证过的坑（如实记）**：`details` 来自 JSONL，形状不可信 —— 但 `stepDiffOf` → `storedDiffOf` 已经过 `isLineDiff`（`:233`），**不信 `details` 里来的任何东西**这条已有；本项不新增解析。
- **超预算 / 老记录**：`details.diff` 不存在（超 16,000 字符被丢、或 B24 之前的老工具结果）→ `stepDiffOf` 返回 null → `record.diff` 不加 → UI 自然不出现「改动」tab（不是空页）。

### 3.2 显示规则（Designer 2026-12-28 三条，照抄执行）

1. **「改动」tab 只在 `details.diff` 存在时出现**，排第一、默认打开；没有就**不出现这个 tab**，不留空页。（现有 `tabsFor` / `defaultInspectorTab` 已经是这个行为，不改。）
2. **`write_note` 也走同一套**：`details.diff` 形状相同，同样用 `DiffBlock`；名字统一叫「改动」，不为它单起标签。
3. **行上仍然不加 `+A −R` 标记**（C151 已明确排除）；摘要行形态不变。

### 3.3 不碰

- `lib/agent/index.ts`（红线）、`lib/trace/index.ts`（落盘形状）、`lib/line-diff/*`（判定已齐）、`app/components/trace-inspector/*`（**除注释外**不改）、`app/components/trace-viewer/*`、JSONL 格式。
- `edit_file` 的 `create` 模式、`write_file` 新建的整块绿 —— `stepDiffOf` 现成逻辑照用。

### 3.4 改动点（文件清单）

| 文件 | 改什么 |
|---|---|
| `app/lib/trace-steps/index.ts` | `OpenTool` 加 `toolName` / `args`；`openTool` 去 `edit_file` 特判；`closeTool` 调 `stepDiffOf` 挂 `record.diff`；`TraceRecord.diff` 注释改（v1 边界那句话作废） |
| `app/lib/trace-steps/index.test.ts` | §4.1 用例 |
| `app/components/trace-inspector/index.tsx` | 只改 `:27` 那句注释（「现在只有 edit_file」→ 列出四种） |

### 3.5 原型（AGENTS 11.8）

- Designer 说**不用重新设计**：最早那版 C151 原型就是「三条嵌套行 + 改动 tab」，当时按 v1 删掉了 `write_file` / `delete_file` 两条 —— 原型里把这两条加回来即可。现有 `workspace/prototype-c151-trace-diff.html` 已经能点出「改动」tab 的样子；本项不改视觉。

---

## 四、验收

### 4.1 折叠（`app/lib/trace-steps/index.test.ts`）

1. 嵌套 `write_file` 覆盖（end 的 `result.details = { path, created: false, diff: <合法 LineDiff> }`）→ `record.diff` 有值，`mode: "edit"`，`parentId` 指向父记录。
2. 顶层 `write_file` 覆盖 → 同上。
3. 嵌套 `delete_file`（`details.diff`）→ `record.diff.mode === "delete"`。
4. `write_note` 覆盖 → `record.diff` 有值，`mode: "edit"`，`path` 取 `details.path`。
5. `write_file` **新建**（`details.created === true`，没有 `details.diff`）→ 走已有的 create 分支（`mode: "create"`），不因本项改坏。
6. **超预算 / 老数据**：end 的 `result.details` 没有 `diff`（或 `result` 没 `details`）→ `record.diff === undefined`（不抛、不加空 diff）。
7. 孤儿 end（没 start）→ 照旧忽略。
8. 现有 C151 的 `edit_file` 用例（顶层 / 嵌套 / args 不全 / 无变化）**原样继续绿**（在 close 时算，结论不变）。

> 夹具规则（AGENTS 11.5 ②）：`details.diff` 夹具用**真 `buildLineDiff` 产出**（不手拼 rows）；事件形状照 `tool_execution_end`（`result: { content, details }`）。

### 4.2 组件

9. （守）带 `diff` → 「改动」tab 存在、排第一、默认打开；不带 → 只有三个 tab。现有用例已覆盖，本项不改断言。

### 4.3 人眼（Owner 真机）

> 前置检查同 C152 §4.2：先确认 3000 端口跑的是 `next dev`。

1. 打开一条**已有 `write_file` 覆盖记录**的老会话轨迹（不用重跑）→ 点开那条记录 → 检查器第一个 tab 是「改动」，看到红绿 diff。
2. 嵌套的 `write_file` 覆盖（codemode 脚本里）→ 同样有「改动」。
3. `delete_file` / `write_note` 有记录时 → 也有「改动」。
4. 新建文件（`write_file` 没覆盖）→ 没有「改动」tab 或维持原来的新建绿块行为。
5. 行摘要上仍然没有任何 `+A −R` 小标。

### 4.4 机械闸门

- `npm run type-check`
- `npm test`
- `npm run lint`
- `node scripts/check-plan.mjs`

---

## 五、实施记录（2026-12-28）

- **分支**：`feat/c150-c153-workspace-fallback-trace-diff`（与 C150 同批；Owner 2026-12-28「直接在这一批里面一起写」）。
- **改了哪几处**（对齐 §3.1）：
  - `app/lib/trace-steps/index.ts`：`OpenTool` 加 `toolName` / `args`；`openTool` 删掉 `edit_file` 特判；`closeTool` 调 `stepDiffOf({ name, args, details: event.result.details })`，非 null 才挂 `record.diff`；`TraceRecord.diff` 注释改。
  - `app/components/trace-inspector/index.tsx`：只改 `DIFF_TAB` 上方那句注释（列出四种记录）；逻辑未动。
  - `app/lib/trace-steps/index.test.ts`：C151 的两条「v1 边界」用例改为 C153 的期望（嵌套 write_file 覆盖 / delete_file / write_note 出 diff），另补顶层 write_file 覆盖、write_file 新建（create 分支）、超预算/老数据（details 没 diff）、以及给两条 edit_file 反例补上 end 事件（不然测不到 close 时的判定）。
- **实测**：拿 12-28 探针跑出来的真实轨迹 `workspace/c151-probe-nested-trace.jsonl` 过 `foldTrace` → 嵌套 `edit_file` / `write_file` / `delete_file` 三条都有 `diff`（write edit +2−2，delete −1）；顶层 codemode 没有。
- **机械闸门**：`tsc --noEmit`、ESLint、全量 vitest 1937 passed / 2 skipped、`check-plan` 一致 ✅。
- **终态**：全部完成（验收 §4.1 八条 + §4.2 组件用例 + §4.3 人眼 + §4.4 机械闸门）。
  - 人眼验收：Owner 2026-12-28 15:10「目前来看应该没啥问题」——是在 C153 验收这一轮说的，只当 C153 算确认；**C150 原型是否确认不在这句话里**（Alma 15:10 已请 Owner 另行确认），不能从中推。此前已并入 `7.3.7`（`49ea157`，合并 `aa90ccc`）。
  - §4.3 第 4 条（新建文件走 create 绿块）与第 5 条（行摘要无 `+A −R`）由既有用例与 C151 的「不加小标」决议兜底，未另行真机目验。
