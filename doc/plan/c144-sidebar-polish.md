# C144 · 侧边栏视觉打磨（只动样子，不动行为）

> 状态在 `PLAN.md` 需求池。**2026-12-24 用户看过 `workspace/prototype-sidebar.html` 后确认方案，并追加两条修改**（相对时间、右侧时间 / ⋯ 同格互换）——本文件已按追加意见更新。
> 本文件只管侧边栏视觉；B15 自动命名见 `doc/plan/b15-auto-session-title.md`。

## 一、需求（池子行原文）

> **侧边栏视觉打磨（只动样子）**：用户 2026-12-24 原话「顺便帮我优化一下侧边栏样式 目前的有点丑丑的」。只动侧边栏这一列的排版 / 字体 / 留白 / 选中态 / 底部配置入口；不改数据、不改交互语义。

**用户 2026-12-24 看过 demo 后的追加（原话）**：

> 「ui这边我有一些更改 不要展示具体时间主要是展示 会话时间距离当前相差多少 一天以内使用小时 一小时，2小时，15小时，超过一天就用天 1天，3天，10天。侧边栏右侧不要流出空白 目前是默认隐藏了操作按钮 hover展示，需要改成时间到操作按钮的位置 然后hover之后展示操作按钮隐藏时间」

## 二、依据（已读的既有输入）

按 `AGENTS.md` 11.8 的顺序读过：

1. **形态基准**：历史原型文件已于 2026-12-10 清理；同族组件现状 = `app/components/session-list/index.tsx` + `session-row.tsx` + `session-list.module.css`、`app/components/workspace-group/index.tsx` + `index.module.css`、`app/components/nameplate/*`、`app/components/config-dialog/*`。
2. **token 表**：`app/globals.css:154-175`（`--chrome #f5f5f7` / `--plate #fff` / `--ink` / `--ink-mid` / `--ink-faint` / `--feed-hover` / `--shadow-pill` …）。**不新增色相**。
3. **同族组件**：`app/components/ui/icons/index.tsx`（24 网格 / 1.75 线宽 / ISC 署名）、`ui/button`、`ui/menu`。
4. **已拍板的视图决策**：
   - `doc/plan/home-motion.md` 第八节：侧栏材质 `--chrome`；选中 = **内缩 8px 的白色圆角滑块**（`.highlight` + `useSelectionPill` 弹簧）；**预备轨 / 大标题明确不要**。
   - `doc/plan/session-sidebar-ux.md`：34px 单行会话；时间靠右；状态点绝对定位不参与排版；组间不画线（`doc/plan/session-sidebar-ux.md` 的 2.3 / 三 / 八·补·二）。
   - `doc/plan/c103-message-time-copy.md:255`：C56 原定侧栏时间显示 `17:06:03` 带秒 —— **2026-12-24 用户改判为「相对时间」**（以本节之后的设计为准；旧决策不再适用）。
   - `doc/plan/workspace.md:81`：侧栏**不显示工作空间路径**；同名靠重命名区分。
   - `doc/plan/ui-design.md` 10.7：纸感退役，走中性壳。
   - `AGENTS.md` 11.10：新增 / 修改图标必须走 `ui/icons`，禁止业务组件内联 `<svg>`；新增图标要按 lucide-static v1.75.0 抄、留 ISC 署名。

## 三、详细设计（逐条标「继承 / 改动」）

### 3.1 继承（不动）

- 264px 宽；`--chrome` 冷灰底；右缘 1px `--chrome-line`。
- 34px 单行会话、标题超出省略；时间仍常驻右侧（**内容改成相对时间**、与 ⋯ 同格互换，见 3.2 第 2 / 3 条）。
- 选中仍是 `.highlight` 白色圆角卡片（绝对定位 + JS 弹簧），不是色带；行透明、z-index 在卡片之上。
- 组间不画线；actions（⋯ / ＋）平时不显示，hover / focus-within 才现身；行内重命名 / 删除确认条不改。
- 状态点四态 + 断线态的语义、颜色、位置相对行首的关系不改；**语义不动**。
- 不新增色相、不做预备轨 / 大标题；不改 `page.module.css` 的 264px 列宽。

### 3.2 改动（视觉）

| # | 改什么 | 改前 | 改后 | 为什么 |
|---|---|---|---|---|
| 1 | 会话标题 / 工作空间名换 sans | mono 13px / mono 12.5px 600 | **sans 13px** / **sans 12px 600** | 汉字的等宽字距被拉匀、长句很「机器味」；人写的名字用 sans，机器读数（时间、品牌、计数）留 mono —— 一眼两层 |
| 2 | 时间改「距现在多久」（用户定） | `formatClock` 的 `HH:mm:ss`、mono 12px | 新纯函数 `formatSessionAge`：**不足 1 小时 → `刚刚`；1–23 小时 → `N小时`；≥ 24 小时 → `N天`**（向下取整：2h59m → `2小时`；24h → `1天`）。mono 11px、tabular、字距 -.02em | 用户 2026-12-24：「不要展示具体时间…一天以内使用小时 一小时，2小时，15小时，超过一天就用天 1天，3天，10天」；`刚刚` 是为了避免「0小时」（用户没规定 <1h，作最小合理补全） |
| 3 | 右侧一格：时间 ⇄ ⋯ 互换（用户定） | 行内顺序：时间（flex，自带宽度约 57px）+ ⋯ 占流里 24px（永远占位，opacity 0）→ 右侧有 24px 空白 | `.sessionTail` = 44px 网格；`.sessionTime` 与 `.sessionMenu` 同处 `grid-area: 1/1`；平时时间可见（`pointer-events:none`）；`row:hover` / `:focus-within` 时时间 opacity→0、菜单 opacity→1 + 可点 | 用户 2026-12-24：「右侧不要流出空白 … 时间到操作按钮的位置 … hover之后展示操作按钮隐藏时间」；去掉常驻 24px 占位，标题更宽 |
| 4 | 统一 32px 左对齐线 | 组头名字从 26px 起；会话标题从 40px 起；状态点槽 32px | **组头与行都内缩 8px**：组头名字 / 会话标题都从 **32px** 起；状态点槽收到 24px（点 6px 在行内 left 10；转圈 10px 在 left 8） | 去掉行首那 14px 的悬空，标题与工作空间名成一条竖线；点与标题仍隔 8px |
| 5 | 组头 hover 面收进 | `.head` 满宽、padding 0 4 0 8 | `.head` margin 0 8、height 30、padding 0 6、radius 8 | 与行的 hover / 选中面同宽（内缩 8px），看起来是一张卡片上的行 |
| 6 | 选中行加「墨迹刻度」 | 只有白卡 + 常规字重 | 白卡内左缘 2×12px 竖线（`::before`，left 4px、radius 2px、`--ink`）；当前标题 `font-weight: 600`；若该行有 `.sessionDot` 则不画刻度 | 白卡是既有决定；一笔竖线呼应 `PenMark`，回答「现在停在哪一笔」；有状态点时让位 |
| 7 | 品牌行加白色小印面 | 18px 笔迹直接放在 chrome 上；字距 .32em | 26×26px 白底圆角 8px + 现有 `--shadow-pill`，内放 16px 笔迹；字距 **.26em**、12.5px | 品牌有一个稳的落点；不换 logo、不改 path |
| 8 | 底部「配置」入口 | 通栏 40px、`border-top: 1px solid var(--line)`、字符 `⚙` | 内缩 8px 的 **34px 圆角入口**（radius 8、透明底、padding 0 10）；图标换 **lucide `settings`**（走 `ui/icons` 的 `SettingsIcon`，15px）；hover 用 `--feed-hover` | 去掉全侧栏最硬的一条线和一个字形齿轮；和列表行同一套尺寸 / 反馈 |
| 9 | 组间留白 / 展开行 | `+group padding-top 4`；展开行 padding-left 32 | `+group padding-top 8`；展开行 padding `6px 8px 6px 24px`（标题仍从 32px 起） | 不画线的前提下让分组更清楚；展开行对齐同一条竖线 |
| 10 | 分组标签「工作空间」 | mono 12px、letter-spacing .1em、`--ink-mid` | **sans 11px 600**、letter-spacing .1em、`--ink-faint` | 它是栏目标签，不是标题；降一档让位给 work space 名 |
| 11 | 空的提示语 | 13px sans、padding 14 8 | 12.5px sans、padding 14 16、line-height 1.7 | 与新的内缩节奏对齐（不改文案） |

### 3.3 文件级改动清单

| 文件 | 改什么 |
|---|---|
| `app/components/session-list/session-list.module.css` | 行 / 列表 / header：`.sidebarHead`（padding 0 10 0 16、`.sidebarTitle` sans 11/600/faint/字距 .1em）、`.sessionItem`（margin 0 8 1、padding 0 8 0 24、min-height 34）、`.sessionTitle` sans 13、current 600、墨迹刻度 `::before`、`.sessionDot` left 10 / running & offline left 8、`.sessionTail`（44px 网格）、`.sessionTime` grid 1/1 + 11px + hover 隐藏、`.sessionMenu` 同格 + hover 显示、`.sessionRenameInput` sans、`.sessionEmpty`、`.highlight` .96 等 |
| `app/components/session-list/session-row.tsx` | 右侧加 `.sessionTail` 包裹 `.sessionTime` 与 `<Menu>`（时间从 rowBody 挪进 tail）；新增 `now` prop；`formatClock` → `formatSessionAge`；逻辑 / 菜单项 / 状态点不变 |
| `app/components/session-list/index.tsx` | `useMinuteNow()` + 给每行传 `now`；顶部新增工作空间按钮图标 18→16 |
| `app/lib/session-age/index.ts` + `index.test.ts` | 新增纯函数 `formatSessionAge(updatedAt, now)` + 边界单测（刚刚 / 1小时 / 2小时 / 15小时 / 1天 / 3天 / 10天、未来时间、NaN） |
| `app/lib/use-minute-now.ts` | 新增共享 60s 时钟（`useSyncExternalStore`；server snapshot 0；订阅清零即停）——相对时间会自己走，不只在刷新页面时算 |
| `app/components/nameplate/index.tsx` | 包 `.markTile` 白色印面（18px → 16px 笔迹）；仍无内联新图标 |
| `app/components/workspace-group/index.module.css` | `.head`（margin 0 8、height 30、padding 0 6、radius 8）、`.name` sans 12/600、`+group` padding-top 8、`.showMore` 对齐 24、`.body` padding 1 0 4、`.renameInput` 字体跟随 |
| `app/components/nameplate/nameplate.module.css` | `.brand` padding 0 12、gap 10；新增 `.markTile`（26×26 白卡 + shadow-pill）；字距 .26em / 12.5px；**SVG 仍留在 `PenMark`（品牌 logo，AGENTS 11.10 明示例外）不动** |
| `app/components/config-dialog/config-dialog.module.css` | **仅 `.entry`**：margin 4 8 10、height var(--hit)、padding 0 10、radius 8、去 border-top、透明底、hover；`.entryIcon` 字符样式删掉，改 `> svg`；不动弹框本体 |
| `app/components/config-dialog/index.tsx` | 把 `<span className={styles.entryIcon}>⚙</span>` 换成 `<SettingsIcon size={15} />`（import 自 `../ui/icons`） |
| `app/components/ui/icons/index.tsx` + `index.test.tsx` | 新增 `SettingsIcon` 并加进 `STROKE_ICONS` 规格表：路径抄自 **lucide-static v1.75.0 `icons/settings.svg`**；保留 ISC 署名；不加依赖 |

**不碰**：`app/page.tsx` 的布局 / 列宽、`session-row.tsx` 的标题取值（`title ?? preview ?? 新会话`）/ 菜单项 / 状态点逻辑、`useSelectionPill`（它量行矩形，行仍内缩 8px ⇒ 无需改）、`ui/button`、`ui/menu`、任何数据接口。

### 3.4 新增 `SettingsIcon` 的来源（照 AGENTS 11.10 四步）

- 来源：`lucide-static@1.75.0` → `icons/settings.svg`（2026-12-24 从 unpkg 取到原文，路径两条：外圈齿轮 path + `<circle cx="12" cy="12" r="3">`）。
- 写法：`StrokeIcon` 包两条路径；不加属性、不改 `d`；文件头已经有 `lucide-static v1.75.0 / ISC` 声明，无需再改版本号。
- 业务组件只 import `SettingsIcon`，**不留内联 `<svg>`**（`node scripts/check-icons.mjs` 会兜底）。
- demo 里的齿轮是静态 HTML 的内联 svg（独立文件，不进 `app/`，不受该规则约束；落地时才换组件）。

### 3.5 静态 demo

`workspace/prototype-sidebar.html`（单文件、内联 CSS/JS、双击可看）：

- 左右并排「改前 · 现在」vs「改后 · 提案」，两边 264px、同一套真实文案；改后右侧显示 `刚刚 / 2小时 / 15小时 / 1天 / 3天 / 10天`，悬停一行时间消失、⋯ 出现在同一格。
- 可点任意会话行切换选中（两边各自）；悬停行 / 工作空间名可看 `⋯` / `＋` 的真实 hover 反馈。
- 下方两栏写「继承（已拍板不动）」与「改动（为什么）」（已加用户两条修改）。
- **用完即弃**；形态结论已回写本文件与代码注释（AGENTS 11.8）。

### 3.6 明确不做

- 不加日期 / 具体时刻 / 分钟；只显示「距现在多久」。**不显示「这次 run 跑了多久」**（C56 第二轮已撤过，仍不做）。
- 不加计数徽标；不加工作空间路径；不加文件夹图标进组头（保持 chevron + 名字）。
- 不重做图标库，不引入 lucide 运行时依赖；只新增 `settings` 一个图标。
- 不动选中滑块的弹簧实现 / 动效参数；不新增 JS 动画（只新增一个 60s 时间心跳，不是动效）。
- 不改手机窄屏布局（`@media (max-width:900px)` 的 30vh 会话栏是骨架级，原样保留）。
- 不动会话列表的排序 / 展开逻辑。

## 四、验收

### 4.1 视觉（以用户人眼为准；默认不截图）

1. 用户 2026-12-24 看过 `workspace/prototype-sidebar.html` 确认方案 + 追加两条修改；demo 已同步成「刚刚 / 2小时 / 15小时 / 1天 / 3天 / 10天」与 hover 互换。
2. 落地后用户看真实页面：侧栏气质与 demo 一致 —— sans 标题 / 相对时间等宽 11 / 组头与行同宽 / 选中行墨迹刻度 / 白印面品牌 / 底部圆角配置入口。
3. 用户可能异议的点（可单独回退、不影响其它）：墨迹刻度（第 6 条）、白色小印面（第 7 条）、`刚刚` 这一档（第 2 条的补全）——若不认可，按条移除。

### 4.2 回归（行为不变）

- 切换会话：白色滑块仍跟到当前行（`useSelectionPill` 未改；行仍 margin 0 8 && min-height 34）。
- 行 hover / 键盘 focus-within：时间淡出、`⋯` 在同一格现身且点得开；移开后时间回来。菜单打开时（焦点在菜单里）`⋯` 保持可见。组头 ＋ / ⋯ 仍只在 hover 出现。
- 相对时间：`1小时`（1h–1h59）、`23小时`、`1天`（24h 起）、`10天`；不足 1 小时 → `刚刚`；没有具体 `HH:mm:ss` 残留；页面停留超过 1 小时，文案会随每分钟心跳变化。
- 重命名 / 删除确认条仍正常显示（输入框字体可能有变化，布局不坏）。
- 状态点：running 转圈 / waiting 黄 / done 蓝 / error 红 / offline 虚线圈，位置仍不挤标题（新：left 10 / running left 8；验证圆心 = 13px，与 left 10 的 6px 点中心 13 对齐）。
- 配置弹框能从新入口打开；Tab 聚焦入口有可见焦点（focus-visible）。

### 4.3 机械闸门

- `node node_modules/typescript/bin/tsc --noEmit` → exit 0
- `node node_modules/vitest/vitest.mjs run --pool=threads` → 全绿（含新增 `app/lib/session-age/index.test.ts`；图标规格测试自动覆盖 `SettingsIcon`）
- `pnpm lint` → exit 0
- `node scripts/check-icons.mjs` → exit 0（新增 `SettingsIcon` 走 ui/icons；无内联 svg 残留）
- `node scripts/check-motion.mjs` → exit 0（未新增 JS 动效）
- `node scripts/check-plan.mjs` → 池子一致

## 五、定案记录

- 2026-12-24：用户看过 demo 后确认方案，并追加两条修改（相对时间、右侧同格互换）；已按追加意见更新 demo 并落地 `app/`。
- 无未决问题；`刚刚` 是不足 1 小时的补全（避免 `0小时`），若用户要改成别的文案只需动 `app/lib/session-age/index.ts` 一处 + 单测。

## 六、实施记录与终态（2026-12-24）

### 实际改了哪些文件

| 文件 | 内容 |
|---|---|
| `app/lib/session-age/index.ts` + `index.test.ts`（新） | `formatSessionAge(updatedAt, now)`：`<1h → 刚刚`、`<24h → N小时`、`≥24h → N天`（floor）；13 条用例（11 个时间档 + 未来时间 + NaN） |
| `app/lib/use-minute-now.ts`（新） | `useMinuteNow()`：`useSyncExternalStore` + 共享 60s 心跳；server snapshot = 0；订阅清零即停 |
| `app/components/session-list/index.tsx` | 订阅 `useMinuteNow()` → 给每行传 `now`；新增工作空间图标 18→16 |
| `app/components/session-list/session-row.tsx` | 加 `now` prop；右边改 `.sessionTail`（时间 + Menu 同格）；`formatClock` → `formatSessionAge` |
| `app/components/session-list/session-list.module.css` | 全部新规则（字体 / 内缩 / 点位置 / 刻度 / tail 网格 / hover 互换 / `highlight` .96 等） |
| `app/components/workspace-group/index.module.css` | 组头 / name / 间距 / showMore / renameInput |
| `app/components/nameplate/index.tsx` + `nameplate.module.css` | `.markTile` 白印面；笔迹 18→16；字距 .32→.26em |
| `app/components/config-dialog/index.tsx` + `config-dialog.module.css` | `⚙` → `SettingsIcon size=15`；`.entry` 内缩圆角；删 `.entryIcon` 规则 |
| `app/components/ui/icons/index.tsx` + `index.test.tsx` | 新增 `SettingsIcon`（lucide-static v1.75.0 `settings` 路径原文，ISC 已留）+ 加入 `STROKE_ICONS` |

### 验证（本机，2026-12-24）

- `tsc --noEmit` → exit 0
- ESLint（改动文件）→ exit 0；Prettier 已跑
- 全量 vitest：**134 文件通过 / 1 跳过；1804 passed / 2 skipped**（新增 `session-age` 等用例；图标规格测试自动覆盖 SettingsIcon）
- `check-plan` / `check-icons` / `check-motion` → exit 0；`git diff --check` 干净（提交前再跑）
- **未做**：用户真机人眼验收（按规则不自己截图；等用户刷新真实页面看）。已知可能的主观点：墨迹刻度、白印面、`刚刚` 文案——按条可退。
- 行为验证：hover 互换靠 `.sessionTail` 同一 grid 单元 + `pointer-events` 归属（时间始终不接点击；菜单未 hover 不接点击），菜单打开后焦点在面板内所以 `:focus-within` 保持显示；`useSelectionPill` 未改（行仍 margin 8 / min-height 34）。

### 终态

| 条目 | 终态 |
|---|---|
| 侧栏排版 / 字体 / 留白 / 选中态 / 品牌 / 配置入口 | **完成**（代码已改；待用户真机看） |
| 相对时间（刚刚 / N小时 / N天） | **完成**（纯函数 + 单测 + 60s 共享心跳） |
| 右侧时间 ⇄ ⋯ 同格互换、无 24px 空白 | **完成**（DOM 包 `.sessionTail` + grid 叠放） |
| 时间格式旧决定（`HH:mm:ss` 带秒） | **被 2026-12-24 用户新要求取代**；不再渲染具体时刻 |
| 计数徽标 / 工作空间路径 / 文件夹图标进组头 / 手机窄屏改动 | **明确不做**（见 3.6） |

### 交付后补修

- 2026-12-24：用户反馈「标题过长展示省略号的时候 鼠标移上去没有展示全部」→ `.sessionTitle` 加原生 `title={fullTitle}`（完整标题；无标题时回退 preview / 新会话），与既有工作空间名的 `title={title}` 同一手法；不引入自定义 tooltip。
