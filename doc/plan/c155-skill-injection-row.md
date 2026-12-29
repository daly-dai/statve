# C155 · 技能注入卡改成与工具行同族的一行

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：`PLAN.md` 需求池 C155 行（2026-12-29 Owner 自测）+ 原型 `workspace/prototype-skill-injection-row.html`（Designer 定稿，Owner 2026-12-29 认可）+ 本文件 §2 的代码实读（每条带 file:line）。

## 一、需求（池子行原文）

**技能注入卡片（SkillCard，「上下文注入」那张卡）视觉风格与工具调用行不统一**：同一条过程里，工具行是一种样式、技能注入卡是另一种（虚线边 + 独立的 tag 色 + 自带展开/收起按钮），并排看像两套 UI。要么卡片改成与工具行同族的过程项，要么反过来统一样式 token

## 二、依据

### 2.1 现状（2026-12-29 代码实读）

两个组件**住在同一个过程组列表里、并排出场**（都从 `app/components/transcript/step-view.tsx` 出来），长得却像两个不同的控件：

| | 工具行 `tool-row` | 技能注入卡 `skill-card` |
|---|---|---|
| 行高 | `height: 24px; padding: 0`（`app/components/transcript/tool-row.module.css:9-23`） | `min-height: 40px; padding: 8px 14px`（`app/components/skill-card/index.module.css:24-35`） |
| 外框 | 无边框、无底色，悬停只变色（`tool-row.module.css:25-27`） | `1px dashed var(--line)` + `plate` 底（`skill-card/index.module.css:17-22`） |
| 行内 | 图标（`stepCat` 20px 槽）+ `stepName` + 灰色 `stepArg` + 右侧 `stepStatus`（`tool-row.tsx:106-132`） | 大写标签「上下文注入」（`letter-spacing: 0.16em`、`--pen-signal-ink`）+ 技能名 + 字符数 + 下划线「展开」（`skill-card/index.tsx:38-42` · css `:41-78`） |
| 展开触发 | 整行可点 | 只有右端「展开」二字 |
| 展开体 | `.stepBody`：左侧 2px 竖线、`recorder` 底、左缩进 28px（`tool-row.module.css:81-87`） | 顶部横线分隔、`plate` 底、12.5px 等宽正文、限高 340px（`skill-card/index.module.css:80-97`） |

- 两条都从 `StepView` 分派：工具 → `step.kind === "tool"`（`step-view.tsx:30-32`）；技能注入 → `step.note === "skill"`（`step-view.tsx:46-48`）。
- 技能注入的数据形状：`{ kind: "note", note: "skill", label, name, text }`（`app/lib/transcript/index.ts:405-412`）—— `name` 是技能名，`text` 是注入原文。
- 技能注入**不是工具调用**：它由宿主写入，`text` 是给模型的原文（信封 + 正文），不能按 Markdown 渲染。
- 工具行里 `skill` 类别用的图标就是 `SparklesIcon`（`tool-row.tsx:50`）。

### 2.2 原型（Designer 出，Owner 已认可）

`workspace/prototype-skill-injection-row.html`：改前 / 改后并排、同一份内容；改后一栏是**最终形态**。

## 三、详细设计

> 一句话：**技能注入卡不再是"一张卡"，而是过程里的一行——和「调用了 `read_file`」同族，只是这一行不真的调用工具。**

### 3.1 已定死的三个取舍（Owner 2026-12-29 确认，不再商量）

1. **「上下文注入」是灰色参数文字**（放在 `stepArg` 位），不再是琥珀色大写标签；「这是宿主注入的」由**行首图标的琥珀色**说明。
2. **行尾不放「展开」**（没有下划线文字）：整行可点，和工具行一致。
3. **展开体沿用工具行 `.stepBody`**：左侧 2px 竖线 + `recorder` 底 + 左缩进 28px；正文 11.5px 等宽、`pre-wrap`、**不做 Markdown 渲染**、限高 340px；操作只有一个「复制全文」。

### 3.2 行内结构（对齐 `ToolRow`）

| 位置 | 内容 | 对应类名 |
|---|---|---|
| 行首 20px 槽 | `SparklesIcon size={14}`，颜色 `--pen-signal-ink`（琥珀） | `.stepCat`（+ 本行专属的琥珀覆盖） |
| 名称 | `/技能名` | `.stepName` |
| 灰色参数 | `上下文注入` | `.stepArg` |
| 右侧 | `4,612 字符`（千分位） | `.stepStatus` 里放一个 span |

- 行容器：`<button type="button" className={styles.step} aria-expanded={open} onClick={…}>`，无边框无底色、24px、hover 变色。
- 展开体：`<div className={styles.stepBody}>` → 里面依次是「复制全文」按钮（`Button variant="default" size="small"`，同 `tool-row.tsx:155-157`）+ `<pre>` 原文。
- 字符数用 `payload.length.toLocaleString("en-US")`（原型写的是 `4,612 字符`）。

### 3.3 样式怎么共用（Designer 要求：不复制一份 CSS 另起名字）

- **首选**：`skill-card/index.module.css` 用 CSS Modules 的 `composes: step from "../transcript/tool-row.module.css"`（同法 `stepCat` / `stepName` / `stepArg` / `stepStatus` / `stepBody`），只保留自己的两处差异（图标琥珀、`.payload` 的字号/限高）。
  - ⚠️ 语法方向：`composes` 写在**消费方**（skill-card）的类里，不是写在 `tool-row.module.css` 上；`tool-row.module.css` 不用改（Designer 口头说的「写在 tool-row 的 `.step*` 上」若字面照做会编译不过）。形态：`.step { composes: step from "../transcript/tool-row.module.css"; }` + skill-card 自己那两行差异。
- 若 `composes` 在这套 Next 构建里走不通（仓库里目前没有先例），**退一步**：把公共那几个类抽成 `app/components/transcript/process-row.module.css`，`tool-row.module.css` 与 `skill-card/index.module.css` 各自 `composes` 或直接 import 同一份 —— **不允许**在 skill-card 里把 `.step` 那套规则抄一遍。
- 改完 `skill-card/index.module.css` 里旧的那套（`.card` / `.head` / `.tag` / `.name` / `.meta` / `.toggle` / `.body`）应删干净，别留死样式。

### 3.4 不碰

- `SkillCard` 的 props（`name` / `payload`）与 `step-view.tsx` 的分派条件（`step.note === "skill"`）—— 数据层 `app/lib/transcript/index.ts` 不动。
- 正文原样输出、等宽、`pre-wrap`、不做 Markdown 渲染。
- 仍然不进 `message-row`、不显示「你」。
- 压缩摘要卡（`compaction` note）**不在本项范围**，保持原样。
- 红线文件 `lib/agent/index.ts`（不碰）。

### 3.5 改动点

| 文件 | 改什么 |
|---|---|
| `app/components/skill-card/index.tsx` | 换成工具行那套行结构（图标 + 技能名 + 灰色「上下文注入」+ 字符数），展开体换成 `.stepBody` + 「复制全文」 |
| `app/components/skill-card/index.module.css` | 删掉卡片那套；共用工具行的 `.step*`（§3.3），只留琥珀图标与正文样式 |
| `app/components/transcript/tool-row.module.css`（或新抽的 `process-row.module.css`） | 视 §3.3 的选择，导出可共用的类 |

> 无单测：这是纯样式改动，仓库里 `app/components/**` 没有组件单测先例。

## 四、验收

### 4.1 人眼（Owner 真机）

1. 新会话里用 `/frontend-design`（或任何会注入上下文的技能）触发一次注入 —— 过程组里那一行的**行高、外框、行内排布**与紧邻的工具行看起来是同一套（24px、无边框、图标 + 名称 + 灰色参数 + 右侧信息）。
2. 点整行能展开 / 收起；行尾没有下划线「展开」。
3. 展开体：左侧 2px 竖线 + `recorder` 底；正文是原文、等宽 11.5px、不渲染 Markdown；超过 340px 时内部滚动。
4. 「复制全文」能复制，点完显示「已复制」。
5. 既有工具行、压缩摘要卡外观无变化。

### 4.2 机械闸门
`npm run type-check` · `npm run lint` · `npm test`（应无新增失败）· `node scripts/check-plan.mjs`

## 五、⚠️ 缺什么才能定案

无 —— §三（详细设计）与 §四（验收）已齐，原型已定稿并经 Owner 认可（2026-12-29）。

## 六、实施记录（2026-12-29）

### 6.1 落地内容

- `app/components/skill-card/index.module.css`：删掉旧的卡片那套（`.card` / `.head` / `.tag` / `.name` / `.meta` / `.toggle` / `.body`）；改成 `composes` 复用 `tool-row.module.css` 的 `.step` / `.stepCat` / `.stepName` / `.stepArg` / `.stepStatus` / `.stepBody` / `.stepTools`，只保留两处差异：行首图标琥珀（`.step[data-injected] .stepCat { color: var(--pen-signal-ink) }`）与正文 `.payload`（11.5px 等宽、pre-wrap、限高 340px）。
  - `composes` 语法方向按 §3.3 的提示写在消费方（skill-card）；Turbopack 编译后 JS 里 `styles.stepCat` 解析成「skill-card 的类 + tool-row 的 stepCat」两个类名，样式规则仍出自 tool-row.module.css（不复制规则）。
- `app/components/skill-card/index.tsx`：换成工具行同族结构 —— 整行 `<button className={styles.step} data-injected>`（`SparklesIcon size={14}` + `/技能名` + 灰色「上下文注入」+ 右侧 `N 字符`（千分位））；点整行展开 `.stepBody`，里面一个「复制全文」按钮（`Button variant="default" size="small"`，点完 1.2s 内显示「已复制」）+ `<pre className={styles.payload}>` 原文。行尾没有「展开」文字。
- `app/components/transcript/tool-row.module.css`：未改（没有新抽 `process-row.module.css`，首选方案走通）。
- props（`name` / `payload`）、`step-view.tsx` 的分派条件、`app/lib/transcript` 数据层：未动。红线 `lib/agent/index.ts`：未动。

### 6.2 验证

- `next build`：通过（0 errors；Turbopack 编译 CSS Modules `composes` 成功，产物里 skill-card 的 `.step*` 类由 tool-row 规则提供）。
- `tsc --noEmit`：通过；`npm run lint`：No issues found；`prettier --check`：通过；`check-plan`：一致 ✅。
- 单测：本项无新增（纯样式/组件改动，仓库 `app/components/**` 无组件单测先例）。全量 vitest 受当前机器 `TMPDIR` 指向 `~/.config/alma/scratch`（vitest 进程内 mkdtemp 报 EPERM）影响，改用 `TMPDIR=E:/work-space/.tmp-statve-test` 后：**5 failed | 1973 passed | 2 skipped（1980）**，5 条失败全部在 `app/api/repos/_lib/git/index.test.ts`（`git push -u origin main` 触发 msys `sh.exe` fatal error，环境级权限问题，与本项无关；本项未触碰该目录）。
- 人眼验收 §4.1（Owner 真机）待你确认：新会话 `/frontend-design` 注入那一行与工具行同族。

### 6.3 终态（逐条）

- §3.1 三个取舍：完成（灰色参数文字 / 行尾无「展开」/ 展开体复用 `.stepBody` + 复制全文）
- §3.2 行内结构：完成
- §3.3 样式共用：完成（`composes` 方案走通，未复制 CSS）
- §3.4 不碰：完成
- §3.5 改动点：完成（只改 `skill-card/index.tsx` 与 `skill-card/index.module.css` 两个文件）
- §4.1 人眼：待 Owner 真机确认
- §4.2 机械闸门：tsc ✅ · lint ✅ · check-plan ✅ · vitest 剩 5 条环境级失败（与本项无关）
