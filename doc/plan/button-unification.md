# button-unification —— antd Button 封装 + 全站普通操作按钮替换（C141）

> 状态：**详细设计 + 验收已定案（2026-12-24）**。用户先选定「方案 B · 项目墨」：antd 的形，主色用项目墨 `#111315`；随后明确「这次是打算想封装按钮组件，然后开始全站组件替换」。静态对比原型是 `workspace/prototype-button-tone.html`。验收中用户指出小号与标准号像两套比例，又看过 `workspace/prototype-button-consistency.html` 并选方案 A：圆角 / 字号统一，只保留 24px 高度差（见 7.2）。

## ① 需求与定案

用户原话：

- 2026-12-24：「主题使用方案B，然后我们这次是打算想封装按钮组件 然后开始全站组件替换」
- 前一轮确认：官方蓝和主题不搭；在并排对比后选「方案 B · 项目墨」。

这次要交付两件事：

1. 新增通用 `Button` 组件，外观按 antd Button 的形（高度 / 圆角 / 边框 / 状态），颜色用项目现有墨色体系；同时把 Switch 的选中色从官方蓝改回项目墨。
2. 把全站**普通操作按钮**替换为新的 `Button`；不把展开 / 收起、标签页、选项、菜单项、纯图标按钮、链接式小字和专用确认卡片硬改成 Button。

**术语先说清**：antd 是常用的网页组件库 Ant Design；这里的「形」指高度、圆角、边框、间距与状态反馈，不是引入整套库；项目墨是 `app/globals.css` 已有的 `--ink`（#111315）与 `--ink-hover`（#2b2f36）。

## ② 依据与现状

- 全站盘点（脚本扫 `app/**/*.tsx`，不含测试）：**90 个原生 `<button>`，分布在 42 个文件**。按语义粗分：菜单项 2、纯图标 13、展开 / 折叠 17、标签 / 选项 10、其余 48（其中 35 个是普通操作按钮，其余是行 / 选项 / 链接式或专用控件）。
- 普通操作按钮现状分散：至少 25 个含 button / btn / action 的样式类；尺寸有 24 / 26 / 27 / 28 / 30 / 32 / 34 / 36 / 42；主按钮多数为墨底白字（目录选择「加为工作空间」、模型页「＋ 添加模型」、添加模型「保存」等），但用户确认过「用户笔」深靛 `#2f4b99` 用于提问提交、焦点圈、回答确认。官方亮蓝 `#1677ff` 只存在于刚封装的 Switch（C114），与其余界面不是一套。
- 对比原型 `workspace/prototype-button-tone.html` 的四方案：现状混搭 / 官方蓝 / 项目墨（推荐）/ 用户笔蓝。结论：**用项目墨**。antd 的辨识度来自形与状态，颜色沿用现有主按钮不会变成「两套系统」。
- 形状参数最初参考 antd 5.27.3 Button：默认高 32、圆角 6、1px 边框、图标与文字间距 6；小号高 24、圆角 4、12 字。**验收时改为**：小号仍 24 高、左右内边距 10，但圆角 6、字号 13、间距 6 与标准号共用（2026-12-24 用户定，选方案 A）。颜色改为项目 token：主按钮 `--ink`（悬停 `--ink-hover`）、默认按钮 `--plate` + `--line`、文字按钮透明；危险色用 `--pen-error`；整体不再使用 `#1677ff`。
- 当前 Switch（C114）是受控组件、样式在 `app/components/ui/switch/index.module.css`，选中色只在组件作用域的几个 CSS 变量里（`--switch-on` / `--switch-on-hover`），改回墨色不影响结构、尺寸与行为。
- 影响面：这是**一批较大的 UI 重构**，会触及约 19 个现有组件文件（35 个按钮），但不碰服务端、配置读写、agent 内核或任何 API；红线文件 `lib/agent/index.ts` 不在改动范围。
- 流程约束：先有静态 demo（已完成并经用户选色）→ 才写 `app/` 代码；无 jsdom，新增组件用 Node 服务端渲染标记测试 + 直接回调验证；动效只用 CSS，全局减少动效规则生效。

## ③ 改判记录

- C114（2026-12-24 早些时候）按 antd 官方蓝落地了 Switch；本轮用户明确「官方蓝和主题不搭」并选方案 B，所以 **C114 的选中色从 `#1677ff` / `#4096ff` 改为 `--ink` / `--ink-hover`**，在 `doc/plan/c114-switch.md` 追加 7.6 补记，不改动其尺寸、接口与业务行为。
- C114 的「测试连接按钮视觉重做」曾拆为 C139；本轮全站按钮替换会把它一并换成新 Button（不再是专用测试按钮组件），C139 的剩余范围按已并入 C141 处理（在池子记录）。

## ④ 详细设计

### 4.1 新增 `app/components/ui/button/`

- `index.tsx`：`"use client"`；导出 `Button`、`ButtonProps`、`ButtonVariant`、`ButtonSize`。
- `index.module.css`：形与全部状态；颜色只用全局 token（`--ink` / `--ink-hover` / `--plate` / `--paper` / `--line` / `--line-strong` / `--line-soft` / `--feed-hover` / `--feed-active` / `--pen-error` / `--r`）。不在组件里硬编码一个「新主色」。
- `index.test.tsx`：Node 环境渲染标记 + 回调守卫测试；不装 jsdom / 测试库。

**接口（只覆盖当前需要的，不抄 antd 全套）**：

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `variant` | `"primary" \| "default" \| "text"` | `"default"` | 主按钮 / 默认描边 / 无边框文字 |
| `size` | `"default" \| "small"` | `"default"` | 32px / 24px 两档 |
| `danger` | `boolean` | `false` | 危险动作：主按钮变实心错误红，描边 / 文字按钮用错误红字与边 |
| `loading` | `boolean` | `false` | 提交中：按钮不可点 + 圆钮前转圈对勾；`aria-busy="true"` |
| `disabled` | `boolean` | `false` | 不可点，透明度 0.45 |
| `icon` | `ReactNode` | 无 | 文字前的图标；继续用项目 `ui/icons`，不引 `@ant-design/icons` |
| 原生属性 | 继承 `ButtonHTMLAttributes<HTMLButtonElement>` | — | `type` 默认 `"button"`，`onClick` / `aria-label` / `title` / `className` 等继续透传 |

- `variant` 用 `data-variant`、`size` 用 `data-size` 驱动 CSS 变量，避免多个 class 名的优先级 / 顺序问题。
- 点击、提交和 disabled / loading 由原生 `button` + 内部守卫双保险；`loading` 时自动 `disabled`，图标被转圈替代；`children` 原样渲染，不改文案、不自动改中文空格。
- 点击波纹（wave）不做：它通常是脚本驱动的，不符合项目「CSS 动效 + 全局关闭」的规则；保留 CSS 背景 / 边框 / 透明度过渡与转圈。

### 4.2 视觉规格（方案 B · 项目墨）

- **基础**：`display: inline-flex`、高 32、padding 0 14、gap 6、圆角 `var(--r)`（6）、1px 边框、无衬线 13px、行高 1、`white-space: nowrap`、`flex: none`。
- **default**：白底、`--line` 边框、`--ink` 字；悬停 `--feed-hover` 背景 + `--line-strong` 边框；禁用 `opacity: .45`。
- **primary**：`--ink` 底 / 边、白字，字重 500；悬停 `--ink-hover`；禁用同上。与现有「＋ 添加模型」「保存」等主按钮同色。
- **text**：透明底 / 透明边、`--ink-mid` 字、padding 内缩到 8；悬停 `--feed-hover` + `--ink` 字；用于行内文字按钮。
- **danger**：主按钮为 `--pen-error` 实心（悬停 `filter: brightness(1.08)`）；default / text 为错误红文字与边框。
- **small**：高 24、padding 0 10；圆角 `var(--r)`（6）、13px 字、gap 6 与标准号共用（不沿用 antd 小号的圆角 4 / 12 字）；转圈由 12 缩到 10。
- **焦点**：沿用 `app/globals.css` 的全局 `:focus-visible` 深靛外圈，不再像 Switch 那样写蓝圈。
- **动效**：只有 CSS transition 与 spin keyframes；系统 `prefers-reduced-motion` 和 `html[data-motion="off"]` 已全局兜底。

### 4.3 Switch 改回项目墨

`app/components/ui/switch/index.module.css`：

- `--switch-on: var(--ink)`、`--switch-on-hover: var(--ink-hover)`，删掉 `#1677ff` / `#4096ff`。
- 其余 44×22 / 18px 圆钮 / 小号 28×16 / 禁用 65% / 转圈不变；`index.tsx` 与测试不改（除非注释需要更新）。
- 同步在 `doc/plan/c114-switch.md` 加 7.6 改色记录；C114 的其余终态不变。

### 4.4 全站替换清单（35 个普通操作按钮 / 19 个文件）

按「是否是普通操作按钮」判：有明确主要 / 次要动作、显示为通栏 / 矩形按钮的才换成 Button；其余继续用原生 `<button>`，只保留语义与布局。

| 文件 | 替换（数量） | 映射 |
|---|---|---|
| `approval-mode-menu/index.tsx` | 取消、启用完全权限（2） | 取消 = default；启用 = primary（`disabled={!acknowledged}`） |
| `ask-user-card/index.tsx` | 上一题、跳过、提交答案（3） | 前两个 default；提交 = primary（disabled 规则不变） |
| `config-dialog/index.tsx` | 测试连接（1） | default small + `loading={loading}`；父层仍是「测试中…」文案 |
| `config-dialog/panes.tsx` | ＋ 手动创建技能（1） | primary（与模型页「＋ 添加模型」同一页头主操作；`disabled` / `title` 保持）——2026-12-24 用户指正后从 default small 调整 |
| `connection-notice/index.tsx` | 重试连接（1） | default（保留 `margin-left: auto` 布局） |
| `directory-browser/index.tsx` | 取消、加为工作空间（2） | default / primary |
| `models-add-dialog/builtin-fields.tsx` | 验证并获取模型（1） | default + loading / disabled |
| `models-add-dialog/custom-fields.tsx` | ＋ 添加模型（1） | default |
| `models-add-dialog/index.tsx` | 取消、保存（2） | 取消 = default；保存 = primary，保持 `type="submit"` |
| `models-pane/index.tsx` | ＋ 添加模型、取消、删除（3） | primary / default small / default small + danger |
| `request-pane/context-section.tsx` | 展开中间（1） | default small |
| `request-pane/index.tsx` | 重试（1） | default |
| `request-pane/prompt-section.tsx` | 复制 / 按原文看（2） | default small；视图切换用 `variant={raw ? "primary" : "default"}`，保留 `aria-pressed` |
| `request-pane/summary.tsx` | 重新抓取（1） | default（loading 文案保持） |
| `session-list/session-row.tsx` | 取消、删除（2） | default / primary + danger |
| `transcript/tool-row.tsx` | 原始 JSON、复制全文（2） | default small |
| `workspace-group/index.tsx` | 重命名的保存 / 取消、删除确认的取消 / 删除（4） | 重命名 = text small；确认 = default small / primary small + danger |
| `repos/page.tsx` | 全部更新、行内更新、详情更新（3） | primary / text small（保留负 margin 布局）/ default |
| `trace-viewer/index.tsx` | 只看错误、下一个错误（2） | 只看错误 = 默认 / 开启时 primary；下一个错误 = default |

**明确不换成 Button 的（继续原生，或另开需求）**：

- 展开 / 收起类（`aria-expanded` / `aria-haspopup`）：配置弹框入口、模型厂商折叠、工具调用步骤、提示词块、技能卡等。
- 标签页 / 选项 / 菜单项 / 选择 chip：配置左 tab、阶段 / 轨迹 tab、模型和思考选项、模型添加多选 checkbox、批准模式菜单、自定义厂商预设 chip。
- 纯图标按钮：关闭 ×、新增 +、发送 / 停止、⋯、复制图标、清单箭头、面包屑与列表行等。
- 专用确认卡片：工具审批的 Y / N 选项（大块卡片 + 快捷键 + 说明）、提问卡的选项行。
- 链接式小字：`historyRetry` 下划线重试、`showMore` 展开其余会话、`childLink` 内部调用跳转、`linkButton` 提示词块展开、代码块浮层复制等——它们靠文字 / 行位置表达动作，硬套 Button 会破坏密度。
- `approval-dialog` 的审批选项若需要统一，等单独评估（有快捷键与领域语义，不属于普通 Button）。

### 4.5 接入方式与清理

- 所有调用点 `import { Button } from "@/app/components/ui/button";`；一律显式写 `variant`，只有默认描边可省略；`size` 只有 small 才写。`type="button"` 仍是默认，但保存按钮保留 `type="submit"`。
- 保持事件处理函数、`disabled` / `loading` 条件、`aria-label` / `title` / 键盘触发与文字不变（如 `保存中…`、`测试中…`、`更新中…` 仍由父层按状态给文案）。
- 只删被替换按钮专用的旧 CSS；仍被其它原生控件或布局使用的类保留（如 `.foot` 布局、`.confirmActions`、`.rowActions`、`.stepTools`、`.childLinks` 等）。
- 不在本轮顺手重构按钮以外的布局 / 业务；若样式交接处出现视觉密度变化，记录在详案而不是塞进其它改动。
- 目标：全站普通操作按钮都从同一个 `Button` 出；原生 `<button>` 只服务语义不同的控件。

## ⑤ 验收

1. `app/components/ui/button/` 三文件齐全；接口只有 4.1 的约定，且 `variant` / `size` / `danger` / `loading` / `disabled` / `icon` / `type` 全部有单测或调用点覆盖；默认 `type="button"`，保存按钮能 `type="submit"`。
2. `button` 的基础样式：默认 32 / 圆角 6 / 13px；小号 24 / 圆角 6 / 13px（只比标准号矮一档，2026-12-24 验收修正）；primary 为墨底白字，悬停 `--ink-hover`；text 透明底无边框；danger 为错误红；禁用 45% 透明；loading 有 CSS 转圈、`aria-busy`、禁止点击；无 `#1677ff` / 无新依赖。
3. Switch 选中色改为项目墨，44×22 / 18px 圆钮 / 小号 / 禁用 / 转圈 / 键盘语义与测试都保持；全仓库 app 代码中不再出现 `#1677ff` / `#4096ff`。
4. 4.4 表中的 35 个按钮 / 19 个文件全部改用 `Button`（通过搜索确认旧 `<button>` 不再出现在这些位置）；所有 `onClick` / `disabled` / `loading` / `type` / `aria-label` 行为保持；删除只属于被替换按钮的旧 CSS，无编译 / 类型错误；未列入的专用 button 类保持原样。
5. 自动闸门：新 Button 单测通过；全量 `vitest run --pool=threads`、`tsc --noEmit`、全量 `eslint .`、改动文件 `prettier --check`、`git diff --check`、`check-icons`、`check-motion`、`check-plan` 通过。
6. `lib/agent/index.ts` 未出现在 diff 中；未引入 antd / 新依赖 / 新测试库；未改服务端 API、配置读写和业务逻辑；未做浏览器截图验收（按约定留用户看页面）。
7. 文档：`doc/plan/c114-switch.md` 追加 7.6 改色记录；C141 终态与验证结果补在本文件；C139 只保留「已被 C141 吸收 / 不做」的口径；完成后 C141 搬到已交付，过程日志在提交时补记。

## ⑥ ⚠️ 缺什么才能定案

无。颜色（方案 B · 项目墨）与范围（普通操作按钮全站替换）都已由用户确认；未列出的专用控件保留原生，不阻塞本批。若后续要把纯图标 / 文本链接式按钮也纳入 Button，另开增量，不在本轮硬改。

## ⑦ 实施补记与终态（2026-12-24）

### 7.1 实际落地

- 新增 `app/components/ui/button/index.tsx`、`index.module.css`、`index.test.tsx`（9 条 Node 渲染 / 回调测试）；接口按 4.1 实现，`ButtonProps` 继承 `ComponentPropsWithRef<"button">`，因此 `ref` 可透传（会话删除确认的 `cancelRef` 依赖它）。
- `app/components/ui/switch/index.module.css` 改为方案 B：`--switch-on: var(--ink)`、`--switch-on-hover: var(--ink-hover)`；C114 的其余尺寸 / 状态 / 接口 / 测试不变，`doc/plan/c114-switch.md` 已追加第 ⑧ 节改色记录。
- 4.4 表里的 **35 个普通操作按钮 / 19 个文件**全部换成 `Button`；用 `<Button` 引用计数核对为 35 处，与清单一致；被替换位置旧的 `<button>` 已不存在。
- 只删除已无引用的旧样式（含 `.btn`、`.ghost`、`.primary` 等各模块里的专用类）；仍被原生控件使用的 `.foot`、`.confirmActions`、`.stepTools`、`.showMore` 等都保留。`connection-notice` 的 `.retry` 只留 `margin-left: auto`，`repos` 的 `.rowUpdateBtn` 只留布局，颜色 / 边框 / 悬停由 Button 出。
- 替换后全站原生 `<button>` 从 90 降到 **55**（不含 `ui/button` 自己的 `<button>`；含它则 56），剩下的就是明细表里排除的类别：展开 / 标签 / 选项 / 菜单项 / 纯图标 / 链接式小字 / 审批与提问的专用卡片。
- `PLAN.md`：C141 已搬到已交付；原 C139 的「测试连接按钮」被本批全站 Button 替换吸收，按规则记录为「已并入 C141」。

### 7.2 实现取舍与已知变化

- `variant` / `size` 走 `data-variant` / `data-size`，`danger` 走 `data-danger`；主色全部读全局 token，不新增一个组件私有主色。Button 里没有任何 `#1677ff` / `#4096ff`，Switch 里的官方蓝也已移除。
- `loading` 时由 Button 自己 `disabled` + `aria-busy` + 转圈，点击守卫再挡一次；调用方继续提供「测试中… / 保存中…」文案。`type="submit"` 仍显式传给保存按钮。
- 形变成统一的 antd 尺寸，会带来可预见的密度变化：原 30 / 34 / 36 / 42px 的普通按钮统一为 32px（大号审批卡片等专用控件没换），原 27px 的模型删除确认按钮变为 24px 小号；小号配置 / 提示词 / 工具行按钮统一为 24px。这是「统一成形」的代价，实际页面观感留给用户看。
- 保留 `Button` 的 `ref` 透传（React 19 的 ref 作为 prop）；`text` 按钮用于行内文字动作；`workspace` 的重命名保存 / 取消从专用按钮变 `text small`。
- `ask-user-card` 的「提交答案」从原来的用户笔深靛改为方案 B 的项目墨 primary——这是用户选色调的预期结果；全局焦点圈仍走 `globals.css` 的用户笔色，未改。
- **2026-12-24 验收中修正**：用户指出技能页的「＋ 手动创建技能」和模型页「＋ 添加模型」差太多——两者同为页头主操作，之前却把前者写成 `default small`、后者是 `primary` 标准尺寸。已把「＋ 手动创建技能」改成 `primary` 标准 32px，与「＋ 添加模型」同款；行内的「测试连接」/「取消」/「删除」仍是有意区分的次要小号（24px default），不跟主操作抢层级。
- **2026-12-24 验收中修正（圆角与字号统一）**：用户指出「`default small` 和 `primary` 风格相差也很大啊，按钮的圆角都不一样大」。查得旧值同时照搬了 antd 两档：标准号 32 高 / 圆角 6 / 13 字，小号 24 高 / 圆角 4 / 12 字。出并排静态 demo `workspace/prototype-button-consistency.html`（现状 / 方案 A：同圆角同字号、只矮一档 / 方案 B：取消小号、全部 32 高），用户选 **A**。落地：`.button[data-size="small"]` 只保留 `height: 24px; padding: 0 10px;`，不再覆盖 `border-radius` / `font-size` / `gap`——圆角 `var(--r)`（6）、字号 13、gap 6 全与标准号一致；标准号与 primary / default / text / danger、Switch 等一律不变。只改 1 个 CSS 文件与注释，未动任何调用点布局（13 处 `small` 调用点的高度仍 24，宽度约 +2～4px）。

### 7.3 验收终态（逐条对第 ⑤ 节）

1. **完成**：`ui/button` 三文件齐全，默认 `type="button"`、保存按钮 `type="submit"`，9 条单测覆盖 variant / size / danger / loading / disabled / icon / 回调守卫。
2. **完成（代码层）**：Button CSS 按 4.2 落地；默认 / 小号高度、primary 项目墨、text 无边框、danger 错误红、45% 禁用、CSS 转圈与 `aria-busy` 均已写；未做浏览器截图，实际手感留用户验收。
3. **完成**：Switch 选中色改成 `var(--ink)` / `var(--ink-hover)`；44×22 / 小号 / 禁用 / 转圈 / 无障碍语义与 8 条测试保持；app 代码里已无 `#1677ff` / `#4096ff`。
4. **完成（代码层）**：35 处 `<Button>` 与 4.4 清单一一对应；`onClick` / `disabled` / `loading` / `type` / `aria` 与文案保持；旧按钮 CSS 清理后 `tsc`、ESLint 无报错；原生 button 剩 55 个，均为明确排除的语义类别。
5. **完成**：见 7.4；`check-plan` 绿（C141 搬走后当前在做回到 C137 / C138）。
6. **完成**：`git diff --name-only` 无 `lib/agent/index.ts`；`package.json` / lockfile 未改；无新依赖 / 无 antd / 无 jsdom；无浏览器截图。
7. **完成**：`c114-switch.md` 已补第 ⑧ 节；本文件已补实施与终态；C139 已并入 C141 并搬到已交付；C141 搬到已交付；过程日志已补在 `doc/weekly-review/2026-W53/00-过程日志.md`（12-24 · C141）。

### 7.4 验证证据（2026-12-24 开发机）

- `node node_modules/vitest/vitest.mjs run app/components/ui/button/index.test.tsx app/components/ui/switch/index.test.tsx --pool=threads`：**2 文件 / 17 条通过**（Button 9 + Switch 8）。
- 全量 `node node_modules/vitest/vitest.mjs run --pool=threads`：**130 文件通过、1 文件跳过（131）；1735 条通过、2 条跳过（1737）**。
- `node node_modules/typescript/bin/tsc --noEmit`：退出码 0；`node node_modules/eslint/bin/eslint.js .`：通过；改动 app 文件的 `prettier --check`：通过；`git diff --check`：通过。
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`、`node scripts/check-plan.mjs`：通过。`app/` 中搜索 `#1677ff` / `#4096ff`：无命中；`lib/agent/index.ts` 未改。
- **还没验的**：真实浏览器里的新 Button 视觉、悬停、按压、转圈、与现有行高 / 列宽的实际观感（按项目约定，UI 由用户看真实页面）；没跑 `next build`（不改构建配置）。`Button` 的视觉证明目前是代码规格 + 用户此前看过的选色原型，不等于每条页面已逐页人眼验收。

### 7.5 收尾状态

- 已按用户「分批commit」分三批提交：`056fbf6`（Button + Switch 改墨）、`c132ffd`（35 处调用点）、本 docs 提交（详案 + 过程日志）。**未 push**；分支保留。
- 分支仍是 `feat/extensions-admin`（沿用当前在途分支）；C137 / C138 的计划文档随后单独提交、未混入本批；C140 未动。C141 终态：**完成**（普通操作按钮 35 处 / 19 文件 + Button + Switch 改墨）；C139：**已并入 C141**。
- 明确不在本批：纯图标按钮、展开 / 标签 / 选项 / 菜单项、链接式小字、审批 Y/N 与提问选项卡片、Markdown 代码块复制浮层；如果以后要把它们也统一成一个 Button 外观，另开增量评估，不要以「全站替换」名义顺手硬改。
