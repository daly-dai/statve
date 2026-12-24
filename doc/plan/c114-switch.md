# c114-switch —— antd 形态的 Switch 独立组件（C114）

> 状态：**详细设计 + 验收已定案（2026-12-24）**。界面原型是 `workspace/prototype-antd-switch.html`，用户看过并确认「没问题，开始封装吧」。本次只做开关；「测试连接」按钮保持现状，原 C114 的按钮部分另记 **C139**。

## ① 需求（PLAN 池子原文）

> **C114 配置弹框的开关换成 antd 形态，并独立成组件**：按 2026-12-24 已确认 demo，封装 `app/components/ui/switch`：Ant Design 5 Switch 外观（44×22 胶囊 + 18px 圆钮，选中蓝 `#1677ff`，可选小号 28×16），受控 `checked`；`disabled`、`loading`、`label`（给读屏的名字）；替代 `config-dialog` 里的本地 `Switch`。只做开关，测试连接按钮保持现状。

用户原话：

- 2026-12-24：「封装一个antd 开关样式的组件 先出demo」
- 2026-12-24 看过 `workspace/prototype-antd-switch.html`（默认「官方蓝 + 标准 44×22」）后：「没问题 开始封装吧」

**术语先说清**：Ant Design 是常用的网页组件库，简称 antd；CSS 是管网页外观的样式语言；`loading` 在本组件里表示「提交中，暂时不能拨」；`label` 是给读屏软件读的名字，不是画面上的可见文字。

## ② 依据与现状

- 开关现住在 `app/components/config-dialog/panes.tsx`（`Switch`，`:176-203`），样式在 `app/components/config-dialog/config-dialog.module.css` 的 `.sw` / `.swTrack` / `.swKnob`（`:519-578`）：36×18 直角轨道 + 12px 方钮，开是黑底白方钮，关是白底灰方钮。
- 两个调用点：`config-dialog/index.tsx` 的 MCP server 行（`:384`）与 `config-dialog/panes.tsx` 的 `SkillRow`（`:152`）。两处都只用「开关」一件事：`checked`、`disabled`、`label`、`onToggle`；`busy` 来时整页的开关都禁用。
- 2026-12-17 曾另有一版 30×18 黑色胶囊的候选（写进旧 C114 行），但这次用户明确要「antd 开关样式」，以 2026-12-24 原型为准；旧方案已被取代，见第 ③ 节存档。
- antd 的规格来自其 5.27.3 的 Switch 源码（`es/switch/style/index.js`、`theme/themes/seed.js`、`theme/util/alias.js`）：
  - 默认高 22、内边距 2、圆钮 18、宽 44；小号高 16、圆钮 12、宽 28。
  - 选中 `#1677ff`、悬停 `#4096ff`；关闭底色 `rgba(0,0,0,0.25)`、悬停 `rgba(0,0,0,0.45)`；禁用 / 加载中透明度 `0.65`。
  - 圆钮阴影 `0 2px 4px 0 rgba(0, 35, 11, 0.2)`；按住时圆钮会向一侧拉长（`-30%`）。
- 原型还确认了「项目墨色」「标准 / 小号」两个探索维度；用户同意按推荐档 **官方蓝 + 标准 44×22** 落地。小号是 antd 自带尺寸，组件保留 `size="small"`；「项目墨色」只是原型对照，不进入组件接口（没有消费者要它）。
- 仓库约束：组件放 `app/components/ui/<组件>/index.tsx` + `index.module.css`；有单测就必须同目录、叫 `index.test.tsx`；单文件 500 行上限；动效只用 CSS（全局已有 `data-motion="off"` 与 `prefers-reduced-motion` 兜底）；不碰 `lib/agent/index.ts`。

## ③ 改判前的旧方案（原文存档，仅考古）

> 2026-12-17 的 C114 行：「**配置弹框的开关与「测试连接」按钮视觉重做，并独立成组件**：按 2026-12-17 demo——开关 30×18 胶囊 + 12px 圆钮（无描边、选中黑底白钮）；测试按钮 28px 高、圆角 5px、横向 10px padding；把两者从 `config-dialog` 抽成独立组件。**通用 Button 组件先不急**：先做配置专用按钮，等出现第二个同规格消费者再升为通用」

- 为什么改：2026-12-24 用户带来新的视觉指令「antd 开关样式」，原型里按 antd 5 的规格重画，用户确认。30×18 黑色胶囊不再实施。
- 测试按钮：本次保持现状，不顺手改；原需求另记 C139（见 `PLAN.md`）。

## ④ 详细设计

### 4.1 模块与导出

新增 `app/components/ui/switch/`：

- `index.tsx`：`"use client"`；导出 `Switch`（只做开关的受控组件）和类型 `SwitchProps`、`SwitchSize`。
- `index.module.css`：组件样式；CSS 变量只在本组件作用域内，颜色和尺寸按 antd 5.27.3 的默认值写定，不污染全局 token。
- `index.test.tsx`：在 Node 环境用 `renderToStaticMarkup` 验证渲染出的语义属性（项目没有 jsdom，不引新依赖）。

**接口（只有当前两个调用点真正需要的，加 antd 自带的小号）**：

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `checked` | `boolean` | 必填 | 现在是开（true）还是关（false），由调用方持有 |
| `onChange` | `(checked: boolean) => void` | 必填 | 用户拨动后回调「拨完应该是开还是关」；组件不自己记状态 |
| `label` | `string` | 必填 | 给读屏软件的名字（`aria-label`）；画面不显示「开 / 关」字样 |
| `disabled` | `boolean` | `false` | 不可拨；画面透明度降到 65% |
| `loading` | `boolean` | `false` | 提交中：同样不可拨，圆钮里转圈；原生 `disabled` 同时生效 |
| `size` | `"default" \| "small"` | `"default"` | 标准 44×22，或小号 28×16 |

**行为**：

- 渲染原生 `<button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled || loading} aria-busy={loading || undefined}>`。键盘的 Enter / 空格由原生按钮负责；读屏读到的就是「开关 + 开/关 + 名字」。
- 点击（且未禁用、未加载）才调用 `onChange(!checked)`；没有内部 state、没有副作用、不读写配置。点击 / 禁用 / 加载的守卫在组件里，业务结果留在调用方。
- 圆钮内只在 `loading` 时出现一个装饰用的转圈（`aria-hidden`）。

### 4.2 样式（对齐已确认原型）

- 轨道：宽 44、高 22、内边距 2、两端全圆；关底色 `rgba(0,0,0,0.25)`，关悬停 `rgba(0,0,0,0.45)`；开 `#1677ff`，开悬停 `#4096ff`。
- 圆钮：18px 白圆，阴影 `0 2px 4px 0 rgba(0,35,11,0.2)`；关在左（2px），开在 `calc(100% - 18px - 2px)`，过渡 0.2s。
- `data-size="small"`：宽 28、高 16、圆钮 12、转圈 8。
- 按住（`:active`）圆钮向伸出的方向拉长 30%；键盘聚焦用 `:focus-visible` 画 2px 外圈（颜色跟随选中色）；`:disabled` 与加载中透明度 0.65、`cursor: not-allowed`。
- 动效全部是 CSS `transition` / `animation`；全局 `html[data-motion="off"]` 与系统「减少动效」的 `!important` 规则会一并关掉，不需要组件单独判断。转圈在关闭动效时静止，仍保留「提交中」的视觉。
- 颜色：组件作用域内的 CSS 变量（`--switch-on` 等）；圆钮白与阴影取 antd 默认值。是否把 `#1677ff` 升为全局 token，等有第二个蓝调组件再谈，不提前造公共接口。

### 4.3 接入两个调用点（只换开关，业务不动）

- `app/components/config-dialog/index.tsx`：删掉从 `./panes` 导入的 `Switch`，改从 `@/app/components/ui/switch` 导入；MCP 行：
  - `checked={server.enabled}`
  - `disabled={busy !== null}`
  - `loading={busy === key}`（`key = \`mcp:${server.name}\``；提交中的那一行转圈，其余行由 `disabled` 锁住）
  - `label={\`启用 ${server.name}\`}`
  - `onChange={() => onToggle(server)}`
- `app/components/config-dialog/panes.tsx`：
  - 删掉本地 `Switch` 实现与导出；引入新组件；`SkillRow` 的入参增加 `loading: boolean`，`SkillsPane` 里按该技能的 `busy` 键是否命中传入；`disabled` 继续是 `busy !== null`；`onChange={input.onToggle}`。
  - 文件头注释与不再成立的“只有两个 pane 用它所以住在 panes”说明更新（开关已搬家）。
- `app/components/config-dialog/config-dialog.module.css`：删掉 `.sw` / `.swTrack` / `.swKnob` 及对应的 `prefers-reduced-motion` 块（`:519-578`）；旧开关的 `cursor: progress` 行为由新组件的禁用态 + 提交中转圈接替。
- 不动：任何 API 路由、服务端读写、测试连接按钮、`lib/agent/index.ts`；不增加 antd 依赖。

### 4.4 单测接缝

- 在 Node 里用 `renderToStaticMarkup` 验标记：`role="switch"` / `type="button"` / `aria-checked` / `aria-label` / `data-size`；`disabled` 与 `aria-busy` 只在对应状态出现；加载时有转圈标记、无加载时无。
- 组件是无 hook 的纯函数组件：直接拿返回元素的 `props.onClick` 调用，验 `onChange` 收到翻转后的布尔值；`disabled` / `loading` 时守卫不回调。这两个值是现有调用方唯一依赖的事件语义。
- 为什么不用 jsdom（在 Node 里模拟浏览器页面的测试环境）：项目没装它；为一个小开关加一套浏览器模拟依赖不划算。真实点击 / 键盘行为由原生 `button` 提供，最终由用户在页面上人眼确认。

## ⑤ 验收

1. `app/components/ui/switch/index.tsx` + `index.module.css` + `index.test.tsx` 存在；导出 `Switch`；接口只有第 4.1 节的六个参数且都按约定工作。
2. 默认渲染为 `<button type="button" role="switch">`，`aria-checked` 跟随 `checked`、`aria-label` 跟随 `label`；点击一次回调传入 `!checked`；`disabled` 或 `loading` 时按钮在标记里是 `disabled`，手动调用点击守卫也不回调。
3. `loading` 时 `aria-busy="true"` 且圆钮内有转圈；平时没有 `aria-busy` 与转圈。`size="small"` 带 `data-size="small"`；默认带 `data-size="default"`。
4. 样式对齐原型/antd：标准 44×22、圆钮 18；小号 28×16、圆钮 12；颜色、阴影、悬停、激活拉长、聚焦外圈、禁用/提交中 65% 透明均落地；没有可见的「开 / 关」文字。
5. 配置弹框的 MCP 行与技能行都改用新组件（`panes.tsx` 不再有自己的 `Switch`）；旧的 `.sw` 样式删净；提交中只有当前那一行转圈、所有行禁用；行关闭后文字变淡的旧行为保持。
6. `npx vitest run app/components/ui/switch/index.test.tsx` 通过；全量 `tsc --noEmit`、ESLint（项目脚本）、`node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`、`node scripts/check-plan.mjs` 通过。
7. 明确不做：不改测试连接按钮、不动后端/服务端配置读写、不引入 antd、不新增颜色选择 prop、不碰 `lib/agent/index.ts`。
8. 收尾：本文件追加实施与每条验收终态；`PLAN.md` 中 C114 搬到「已交付」；C139（测试按钮后续）在未开始池子里。截图自测默认不做，界面由用户看真实页面拍板。

## ⑥ ⚠️ 缺什么才能定案

无。界面已由 `workspace/prototype-antd-switch.html` 确认；接口、样式与验收都在本文件写清。后续若要加「项目墨色」或改测试连接按钮，另开需求，不塞进本项。

## ⑦ 实施补记与终态（2026-12-24）

### 7.1 实际落地

- 新增 `app/components/ui/switch/`：`index.tsx`（受控开关 + 类型）、`index.module.css`（antd 5.27.3 规格）、`index.test.tsx`（8 条 Node 渲染测试，未引新依赖）。
- `app/components/config-dialog/index.tsx`：MCP 行改从 `@/app/components/ui/switch` 导入；`onToggle` 换成 `onChange={() => onToggle(server)}`；`loading={busy === key}`，其余行仍由 `disabled` 锁住；测试连接按钮没动。
- `app/components/config-dialog/panes.tsx`：删掉本地 `Switch`；`SkillRow` 多收一个 `loading`（调用点按 `busy === "skill:" + skill.name` 算出的布尔值传入）；技能行也换成新组件。
- `app/components/config-dialog/config-dialog.module.css`：旧开关的 `.sw` / `.swTrack` / `.swKnob` 与对应减少动效块已删（-61 行）。
- `PLAN.md`：C114 的旧「开关 + 测试按钮」拆开——C114 只保留开关并改为 antd 方向；按钮另记 **C139**（未开始，详细设计格为 `—`）。C114 已从工程优化待办搬到已交付。

### 7.2 实现中确认的取舍

- `loading` 不只是展示：组件里 `disabled={disabled || loading}` 且点击守卫再挡一次；调用点中全部行仍锁住，只有触发写入的那一行显示转圈。这样不改变写盘期间「防连点」的旧语义，又能看出是哪一行在提交。
- 组件不引入 antd，也不把 `#1677ff` 升成全局色板；在组件作用域用 CSS 变量保留 antd 默认值。`size="small"` 只作为 antd 自带尺寸的可选值，当前两个调用点都用默认标准尺寸。
- 组件样式变量只在 `.switch` 作用域；`.switch` 的 `:focus-visible` 优先于 `app/globals.css` 的全局墨蓝焦点圈，规则顺序不依赖加载先后。
- 动效没有新增 JS（`requestAnimationFrame` / `element.animate` 等）：只写 CSS transition / animation，全局 `data-motion="off"` 与系统减少动效规则会覆盖。转圈在关闭动效时静止，仍能看出这是提交中的那一行。

### 7.3 验收终态（逐条对第 ⑤ 节）

1. **完成**：组件、样式、测试三文件齐全；六个参数按 4.1 约定实现（检查了实际导出与调用点）。
2. **完成**：单测固定 `type="button"`、`role="switch"`、`aria-checked`、`aria-label`、`disabled`，以及点击回调收到 `!checked`、`disabled` / `loading` 时守卫不回调。真实指针与 Enter / 空格行为由原生 button 提供，留给用户人眼验收。
3. **完成**：单测覆盖 `data-size="default"` / `"small"`、`aria-busy="true"`、加载时多一个转圈标记、禁用无 `aria-busy` 无转圈。
4. **完成（代码层）**：CSS 采用 antd 默认尺寸 / 颜色 / 阴影 / 悬停 / 按住拉长 / 聚焦圈 / 65% 禁用透明度，无可见「开 / 关」文字（单测断言按钮内文本为空）。**未做浏览器截图验收**（按项目默认规则，用户未要求截图），实际视觉与动效待用户看页面拍板。
5. **完成（代码层）**：两处调用点都改用新组件，旧 `.sw` 系列删净；`loading={busy === key}` 只让当前写入行转圈，所有行仍 `disabled`；行关闭时文字变淡的 CSS 未动。当前没有这两页的交互单测，此项按调用点 diff 与类型检查确认。
6. **完成**：见 7.4 的自动闸门结果。
7. **完成**：未改测试连接按钮、服务端读写与 `lib/agent/index.ts`；未安装 antd；未加颜色 prop；未改 `package.json` / lockfile。
8. **完成**：本文件已补记；C114 搬到已交付；C139 已入池；截图验收按规则交给用户。

### 7.4 验证证据（2026-12-24 开发机）

- `node node_modules/vitest/vitest.mjs run app/components/ui/switch/index.test.tsx --pool=threads`：**1 文件 / 8 条通过**。
- `node node_modules/vitest/vitest.mjs run --pool=threads`：**129 文件通过、1 文件跳过（130 个）；1726 条通过、2 条跳过（1728 条）**。
- `node node_modules/typescript/bin/tsc --noEmit`：退出码 0（无输出）。
- `eslint .` 全量通过；改动文件的 `prettier --check`：通过；`git diff --check`：通过。
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`：通过。`node scripts/check-plan.mjs`：C114 搬到已交付后「池子：一致 ✅」，当前在做只剩 C137 / C138。
- `git diff --name-only`：`lib/agent/index.ts` 未出现在改动里。
- **还没验的**：真实浏览器里的悬停 / 按住回弹 / 转圈 / 明暗观感（按约定由用户看）；没跑 `next build`（本项不改构建配置，类型检查 + 单测已覆盖模块加载）。这两点不当成已证实。

### 7.5 收尾状态

- 代码与文档改动已提交（`e1100b5` 为主提交，另有 docs 收尾提交）；**未 push**。本批条目与 hash 见 `doc/weekly-review/2026-W53/00-过程日志.md`（12-24 · C114）。
- C114 终态：**完成**（开关组件 + 两处接入 + 验收留档）。C139 终态：**未开始**（原按钮需求保留在池子，等用户以后决定）。
- 分支沿用当前的 `feat/extensions-admin`（C137 + C138 同批在途；C114 是这批管理页会复用的开关原语），未另开新分支、未动在途 C137 计划内容。

## ⑧ 后续改色记录（2026-12-24，C141「方案 B · 项目墨」）

- 用户看过四方案对比原型 `workspace/prototype-button-tone.html` 后说「官方蓝总觉得和我们的主题有点不搭」，随后选定 **方案 B · 项目墨**，并开始全站 Button 封装 / 替换（C141）。
- `app/components/ui/switch/index.module.css`：`--switch-on` 从 `#1677ff` 改为 `var(--ink)`、`--switch-on-hover` 从 `#4096ff` 改为 `var(--ink-hover)`；尺寸（44×22 / 小号 28×16）、18px 白圆钮、65% 禁用透明度、转圈与全部语义 / 单测不变。
- 因此第 4.2 节写的「选中蓝 #1677ff」与 7.3/7.4 中提到的官方蓝，均已被本次改色取代；C114 的接口、接入与验收终态仍成立。C141 的 Button 与这次 Switch 改色统一在方案 B 之下。
