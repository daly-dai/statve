# C167 · 前端二次确认与报错提示统一

> 状态见 `PLAN.md`（状态 = 那一行住在哪一节，这里不写）。
> 依据：2026-12-31 Owner 反馈；代码实读（2026-12-31）；原型 `workspace/prototype-confirm-message-unify.html`（Owner 已确认“按照你的推荐”）。
> 本项只动前端 UI / 前端状态，不改后端接口语义，不碰 `lib/agent/index.ts`。

## 一、需求

2026-12-31 Owner 原话：

> 帮我整理一下当前项目前端所有需要二次确认的操作 需要整体进行统一一下 全部使用model弹框 有不少历史遗留的 二次确认还有 报错提示 都是顺便找了个地方展示的

两件事：

1. **所有需要二次确认的破坏性操作，统一用现成的 `ui/modal`（居中确认弹框）**，不再用行内确认条。
2. **所有“一次操作失败”的提示，统一用现成的 `ui/message`（顶部居中轻提示）**，不再散落在侧栏顶部、输入框上方、配置行下、自建 toast 里。

“统一”不等于“所有红字都变 toast”：表单校验、加载失败、阻止确认的检查、持续状态必须留在原地，否则用户会失去可读性和重试入口。

## 二、依据 / 现状（代码实读）

### 2.1 二次确认盘点

| 操作 | 入口 | 现状 | 落点 |
| --- | --- | --- | --- |
| 删除会话 | 会话行 `⋯ → 删除` | 居中 `Modal`（C166 已改） | `app/components/session-list/index.tsx` |
| 删除工作空间 | 工作空间组头 `⋯ → 删除工作空间` | **行内确认条**（仅剩的旧形态） | `app/components/workspace-group/index.tsx:187`；状态由 `SessionList` 持有 |
| 删除模型 / 供应商 | 模型行删除、供应商 `⋯ → 删除` | 居中 `Modal` | `app/components/models-removal/index.tsx` |
| 删除模型（编辑弹框内） | 编辑弹框里删模型 → 保存时二次确认 | 同一个 `Modal` 流程 | `app/components/models-add-dialog/index.tsx` → `models-removal` |
| 卸载扩展 | 扩展详情 → 卸载 | 居中 `Modal`（叠在配置弹框上） | `app/components/config-dialog/extensions-pane.tsx:244` |
| 启用完全权限 | 权限模式菜单选「完全权限」 | 居中 `Modal` + 风险勾选（特殊确认） | `app/components/approval-mode-menu/index.tsx:85` |
| 清空会话 `/clear` | `/clear` 命令面板选中 / 手打后回车 | **无确认，直接清空全部历史消息** | `app/lib/use-command-menu/index.ts`（`pickCommand` / `submit` → `runCommandAndRefresh`） |

说明：

- 全仓库 `app/` 里没有 `window.confirm` / `window.alert` / `window.prompt`；所谓“历史遗留”主要是行内确认条。
- 切换模型 / 权限、停止运行、启停 MCP / 技能 / 扩展、重命名：可逆或本身就是明确操作，不新增确认。
- `/clear` 不是“旧确认方式”，是**缺确认**；是否补要 Owner 拍板（见 §五 D1）。
- 审批卡 / 提问卡是“运行暂停，等用户决定”，不是二次确认；不搬进 Modal。

### 2.2 报错提示盘点

| 位置 | 触发 | 现状 | 建议 |
| --- | --- | --- | --- |
| `useSessions` | 重命名 / 删除失败 | `message.error`（C166 已改） | 保持 |
| `useWorkspaces` | 新建 / 重命名 / 删除 / 打开文件夹失败 | 统一存进 `error`；只有新建时 `DirectoryBrowser` 显示，其余动作失败实际看不到 | **全部改 `message.error`**；删掉 `error` / `setError` 状态 |
| `DirectoryBrowser` | 浏览目录失败 | 对话框内红字，保留上一层列表 | 留原地（上下文状态） |
| `ConfigDialog` 加载 | GET 配置失败 | 弹框内 `loadError` | 留原地 |
| MCP / 技能开关 | 写入失败 | 行下 `rowErrors` | **改 `message.error`** |
| MCP 测试连接 | 成功 / 失败 | 自建 `config-dialog/toast.tsx`（第二套 toast） | 待拍板 D2；建议并入 `ui/message` |
| 扩展列表加载 | GET 失败 | 弹框内红字 + 重试 | 留原地 |
| 扩展开关 | 写入失败 | 行下 `rowErrors` | **改 `message.error`** |
| 扩展卸载 | 删除失败 | 确认弹框内 `uninstallError` | **改 `message.error`**（弹框保持打开） |
| 扩展检查结果 | 检查成功 / 失败 | 详情内结果面板 | 留原地（这是“检查结果”，不是一次操作失败的回执） |
| `ModelsPane` 加载 | GET 模型配置失败 | 页内顶部 `error` | 留原地（拆成 `loadError`） |
| `ModelsPane` 改默认模型 | 保存失败 | 写进同一个 `error`，显示在页内顶部 | **改 `message.error`** |
| 添加 / 编辑模型弹框 | 表单校验、验证连接、保存失败 | footer 内 `error` | 留原地（表单上下文；不把“请填写 Base URL”搬到顶部） |
| 模型删除弹框 | 查使用情况失败 | 弹框内 `checkError` + 确认禁用 | 留原地（阻止确认的原因必须在眼前） |
| 模型删除弹框 | 确认删除失败（非运行中） | 弹框内 `error` | **改 `message.error`**（弹框保持打开） |
| 模型选择器 | 切换模型 / 改思考强度失败 | 面板内 `panelError` / `reasonError` | **改 `message.error`** |
| 模型选择器 | 加载失败 / 当前模型不可用 | 面板内 / 输入框上方状态条 | 留原地（持续状态） |
| `RequestPane` | 请求视图加载失败 | 整页空白 + 错误 + 重试 | 留原地 |
| 转录稿历史 | 加载历史 / 更早消息失败 | 顶部小字 + 重试 | 留原地 |
| `page` 运行失败 | 本轮 run 失败 | 输入框上方红横幅“运行失败 + 原因” | 待拍板 D3；建议保留 |
| 命令未知 | 未知命令或技能 | 复用同一个红横幅，标签却写“运行失败” | **改 `message.error`**（修掉误标） |
| 权限模式切换失败 | 写 settings 失败 | 输入框上方 `modelNotice` 同款红条 | **改 `message.error`** |
| 模型不可用 | 当前模型不可用 | 输入框上方 `modelNotice` | 留原地（持续状态） |
| 连接中断 / 重连 | 断流 | `ConnectionNotice` | 留原地（持续状态） |
| 仓库更新页 | 更新失败 | 详情区 `resultError` | **改 `message.error`**（可选；本项顺带收口） |

## 三、详细设计

### 3.1 统一规则（判据）

1. **需要确认的破坏性操作 → `ui/modal`**
   - `size="confirm"`、标题写对象（`删除工作空间「sdesign」？`）、正文写后果（删几个会话 / 是否可恢复）。
   - 底部 `取消`（默认聚焦，回车不误删） + 危险主按钮。
   - Esc / 遮罩 / ✕ 只关闭，不执行。
2. **一次操作失败 → `ui/message`**
   - `message.error("<动作>失败：<原因>")`；所有入口共用根布局里唯一的 `<MessageHost />`。
   - 不新增第二套 toast；不再把失败写进页面自己的 `error` 状态再随便找个地方画。
3. **以下留在原地**
   - 表单校验：该填的字段不合格 → 留在表单里。
   - 加载失败：内容没出来 → 原地写原因 + 重试。
   - 阻止确认的检查：`检查使用情况失败` → 留在确认弹框里并禁用确认。
   - 持续状态：模型不可用、连接中断、运行失败（若 D3 保留） → 原地状态条。
4. **不新增确认**：可逆 / 非破坏性动作不因为“统一”而被加确认。

### 3.2 删除工作空间改 Modal（必做）

- `SessionList` 把 `deletingWorkspaceId: string | null` 改成 `pendingWorkspaceDelete: Workspace | null`（和已有的 `pendingDelete: SessionSummary | null` 并列）。
- 复用同一个 `Modal` 模式：`size="confirm"`、`title` 写 `删除工作空间「<title>」？`、正文 `会连它名下的 <count> 个会话一起删除，不可恢复。`、`取消`（默认聚焦）与 `删除`。
- `WorkspaceGroup` 删除 `confirmingDelete` / `onConfirmDelete` / `onCancelDelete` 三个 props 和行内确认条 DOM；`session-list.module.css` / `workspace-group/index.module.css` 删除对应的旧样式。
- 调用关系不变：确认后仍由 `SessionList` 调页面传入的 `onDeleteWorkspace(workspace)`；不在这里发请求。

### 3.3 `/clear` 确认（待 D1）

若拍板要做：

- 在 `use-command-menu` 的 `runCommandAndRefresh` 统一入口前加确认闸门，面板选中与手打回车两条路径都覆盖。
- 暂存 `pendingClear: { sessionId, line } | null`；只有弹框「清空」才真正调用 `onRunCommand`；取消则不清草稿、不清消息。
- 弹框标题 `清空会话「<标题>」？`，正文 `全部历史消息会被清空，不可恢复。`。
- 组件落点：`app/components/clear-session-confirm/`（独立组件）+ `use-command-menu` 暴露状态与回调；不塞进 `page.tsx`（已经 499 行，`max-lines` 500）。

### 3.4 操作失败迁 `message`（必做）

- `use-workspaces`：`create` / `rename` / `remove` / `open` 的 catch 改 `message.error`；移除 `error` / `setError`；`DirectoryBrowser` 去掉 `error` prop（保留自己的 `loadError`）。
  - 文案示例：`添加工作空间失败：…` / `重命名工作空间失败：…` / `删除工作空间失败：…` / `打开文件夹失败：…`。
  - 返回语义不变（`create` 返回 null、`remove` 返回 null 等），页面仍按原逻辑决定关不关弹框。
- `ConfigDialog`：`toggleMcp` / `toggleSkill` 的失败不再写 `rowErrors`，改 `message.error("启用/停用 … 失败：…")`；删除 `rowErrors` 与 `McpPane` / `SkillsPane` 的 `error` props 及对应 CSS。
- `ExtensionsPane`：开关失败、卸载失败改 `message.error`；删除 `rowErrors` / `uninstallError` 及对应 props / CSS；`loadError` 与检查结果面板保留。
- `ModelsPane`：加载失败改名 `loadError` 留原地；改默认模型失败改 `message.error`。
- `ModelPicker`：`pick` / `pickReasoning` 失败改 `message.error`；删除 `panelError` / `reasonError` 状态与面板内红字样式；加载 / 不可用状态保留。
- `ModelsRemoval`：确认删除失败（非运行中）改 `message.error`；`checkError` 留原地；弹框保持打开。
- `use-approval-mode`：切换 / 允许 / 撤销失败统一 `message.error`；删掉 `errors` 状态与 Composer 的 `approval.error` 红条。
- `page`：`useCommandMenu` 的 `onError` 从 `setError` 改为 `message.error`；未知命令不再显示成“运行失败”。
- `use-approval-mode` / `use-workspaces` 若补单测：按 AGENTS 6.5，实现迁进 `index.ts` 文件夹；不出现 `xxx.ts` + `xxx/index.test.ts` 半拉子形态。
- `repos/page.tsx`：更新失败改 `message.error`（去掉 `UpdateState.error` 的详情区渲染）；这是独立路由，全局 `MessageHost` 已在根布局。
- 删除旧的自建 toast（仅当 D2 拍板并入选）：`app/components/config-dialog/toast.tsx` + `toast.module.css`；测试连接结果改 `message.success` / `message.error`，失败内容保留「三段证据」可展开文本。
  - 若保留：则本项结束前至少不再新增第二个 toast 落点；在 `docs/plan` 记下“为什么这里例外”。

### 3.5 不动的部分

- 不改 `ui/modal` 的默认尺寸 / 焦点 / Esc / Tab 圈定。
- 不新增 icon；需要图标时走 `ui/icons`。
- 不改 `lib/agent/index.ts`、工具审批、SSE、会话存储、模型删除接口。
- 不把审批卡 / 提问卡 / 任务面板 / 轨迹视图改成 Modal。
- 不给“停止运行 / 切换模型 / 重命名”等可逆动作加确认。

## 四、验收

- [x] 工作表 `⋯ → 删除工作空间` 打开居中 `Modal`；默认焦点在 `取消`；Esc / 遮罩 / ✕ 只关闭不删除；点 `删除` 才调用原有删除逻辑。
- [x] 工作空间删除确认文案报出会连带删掉的会话数；`WorkspaceGroup` 不再渲染行内确认条。
- [x] `useWorkspaces` 四个动作失败都出现顶部 `message.error`，成功路径返回值 / 刷新行为不变；`DirectoryBrowser` 创建失败时弹框不关、错误在顶部可见。
- [x] 配置弹框：MCP / 技能 / 扩展开关失败只出 `message.error`，行下不再出现红字；加载失败仍留在原地；扩展卸载失败弹框保持打开。
- [x] 模型选择器：切换模型 / 思考强度失败出 `message.error`；当前模型不可用 / 加载失败仍在原面板显示。
- [x] 模型删除：查使用情况失败仍在确认弹框内并禁用确认；确认删除失败（非运行中）出 `message.error`。
- [x] 未知命令 / 权限模式切换失败不再显示成“运行失败”红横幅；真正的 run 失败横幅保持原样。
- [x] 仓库更新失败出 `message.error`，详情区不再出现错误条。
- [x] `/clear` 选中与手打两条路径都先弹确认；取消不清空、不丢草稿；确认后才清空。
- [x] MCP 测试连接成功 / 失败走 `message`，失败可展开三段证据；仓库里不存在第二套 toast。
- [x] `node node_modules/typescript/bin/tsc --noEmit` 通过。
- [x] 相关单测（`use-sessions` / `use-workspaces` / `use-approval-mode` / `models-removal` / `use-command-menu` 等）全过；新增用例覆盖“失败走 message、成功不弹”。
- [x] `node node_modules/eslint/bin/eslint.js .` + `node scripts/check-plan.mjs` + `check-icons` + `check-motion` 通过。
- [ ] 真机点一遍（需要 dev server 时由用户确认；默认不截图自测）。这一条留给用户。

## 五、已拍板（2026-12-31，Owner 原话：“按照你的推荐”）

- **D1 · `/clear` 清空会话补确认：做。** 面板选中与手打回车都先弹居中 Modal，取消不清草稿。
- **D2 · MCP「测试连接」的自建 toast 并入 `ui/message`：做。** 三段证据保留为可展开内容；接受不再有手动 ✕（成功 2.5s / 失败 8s，悬停暂停）。
- **D3 · 运行失败的红横幅：保留。** 它仍是失败原因唯一的位置；只迁移未知命令 / 权限模式切换等瞬时报错。

## 六、实施记录与终态

### 6.1 实施记录（2026-12-31）

- **改了什么**：
  - `app/components/session-list/index.tsx` + `app/components/workspace-group/index.tsx` + 两份 CSS：删除工作空间改居中 `Modal`（默认聚焦取消、报会话数），移除 `WorkspaceGroup` 行内确认条与三个确认 props。
  - `app/lib/use-workspaces/`（从平铺文件迁入文件夹）+ `app/components/directory-browser/index.tsx` + `app/page.tsx`：新建 / 改名 / 删除 / 打开失败统一走 `message.error`，移除页面级 `error` / `setError` 与 `DirectoryBrowser` 的 `error` prop。
  - `app/components/config-dialog/index.tsx` + `panes.tsx` + `extensions-pane.tsx` + `config-dialog.module.css` + `extensions-pane.module.css`：MCP / 技能 / 扩展开关失败、扩展卸载失败迁 `message.error`；删除行内 `rowErrors` / `uninstallError` 状态与相关 CSS。
  - 新增 `app/components/config-dialog/mcp-test-message.tsx` + `.module.css`：MCP 测试结果改 `message.success` / `message.error`，三段证据可展开；删除 `config-dialog/toast.tsx` + `toast.module.css`。
  - `app/components/ui/message/index.tsx`：内容容器由 `span` 改为 `div`，让 message 能承载证据块（`details`）这类块级内容。
  - `app/components/models-pane/index.tsx`：拆出 `loadError`（留原地），改默认模型失败走 `message.error`。
  - `app/components/models-removal/index.tsx`：确认删除失败（非运行中）走 `message.error`；`checkError` 仍留弹框并禁用确认。
  - `app/components/model-picker/index.tsx` + CSS：切换模型 / 修改思考强度失败走 `message.error`；加载失败 / 当前模型不可用仍留面板。
  - `app/lib/use-approval-mode/index.ts` + `app/components/composer/index.tsx`：移除页面级 `errors` 与输入框上方红条，切换 / 撤销 / 刷新失败走 `message.error`。
  - `app/page.tsx`：未知命令的错误从 `setError`（运行失败红横幅）改为 `message.error`。
  - `app/repos/page.tsx` + CSS：仓库更新失败走 `message.error`，移除详情区错误条。
  - `app/lib/use-command-menu/index.ts` + 新增 `app/components/clear-session-confirm/` + `app/components/composer/index.tsx` + `app/page.tsx`：`/clear` 手打与面板选中两条路径先弹确认；取消保留草稿、切会话自动失效、确认才清空。
  - 测试：新增 `app/lib/use-workspaces/index.test.tsx`；扩展 `use-command-menu`（3 条）、`use-approval-mode`（1 条）、`models-removal`（1 条）。
- **继承 / 改动**：
  - **继承**：`ui/modal` 的 440px 居中 / 遮罩 / Esc / Tab 圈定 / 默认聚焦取消；`ui/message` 的顶部居中 / 悬停暂停 / 同 key / 时长；表单校验、加载失败、`checkError`、运行失败横幅的原地形态。
  - **改动**：确认与“一次操作失败”的落点统一到两个出口；不再保留第二套 toast；不新增 icon / token。
- **测了什么（数字）**：
  - `node node_modules/typescript/bin/tsc --noEmit` → exit 0。
  - 全量 `vitest run --pool=threads` → **2159 passed / 2 skipped**（159 个文件通过，1 个跳过）。
  - `node node_modules/eslint/bin/eslint.js .` → exit 0。
  - `node scripts/check-plan.mjs` / `check-icons.mjs` / `check-motion.mjs` → 通过。
  - 对改动文件跑 Prettier `--check` → 通过（3 个文件已按 Prettier 格式化）。
- **终态**：
  - 删除工作空间改居中 Modal：**完成**。
  - `useWorkspaces` / 配置 / 扩展 / 模型 / 选择器 / 权限 / 仓库更新的操作失败迁 `message`：**完成**。
  - MCP 测试连接并入 `ui/message`、自建 toast 删除：**完成**。
  - `/clear` 补确认弹框：**完成**。
  - 运行失败红横幅：**保留**（按 D3；只迁走未知命令 / 权限切换）。
  - 表单校验 / 加载失败 / `checkError` / 持续状态留原地：**保留**（按统一规则）。
  - 真机浏览器点一遍：**待用户**（默认不截图自测；需要 dev server）。
  - 提交 / 合并：**未做**（等用户看改动清单并明确确认；不 push）。

### 6.2 分支说明

当前工作分支为 `feat/c165-session-state-per-id`。这一批原本就带着 C165 / C166 的未提交改动；
C167 依赖 C166 的 `ui/message` 接入与居中确认模式，沿用同一批分支继续，不另开分支、不把它们混进
一个未经确认的 commit。提交时按改动分组展示后再由用户确认。

- 原型：`workspace/prototype-confirm-message-unify.html`（已于 2026-12-31 在 Alma 侧栏浏览器打开，Owner 已确认按推荐执行）。
