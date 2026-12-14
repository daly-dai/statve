# 首页动效补齐（只加动效、不改元素）—— 详细设计

> 池子：**C106**（状态看 `PLAN.md` 那一行住在哪一节）
> 原型（用户已确认动效，落地后删除）：`workspace/prototype-homepage.html`
> 触发：用户 2026-12-14「动态效果是 ok 的」「目前页面的元素不要改变 我们这次只增加动效」「方不方便增加一个全局配置 可以关闭动画效果」
> 设计依据：用户已确认的静态原型 + `apple-design` skill（源自 WWDC《Designing Fluid Interfaces》）+ 现有 `app/` 代码
>
> ⚠️ **2026-12-14 晚二次改版**：首轮实施后用户反馈「效果一般般 没有 demo 好看」，明确点名要 **① 侧边栏白色滑块 ② 玻璃输入卡 ③ 弹簧动效**；**预备轨和大标题明确不要**，弹簧选「手写小弹簧」。因此 3.2 / 4.1 / 4.3 里与下面冲突的旧方案（「白色滑块与毛玻璃不搬」「只用 CSS、不搬 JS 弹簧」）**已被第八节取代**，实现与验收以第八节为准。

---

## 一、需求（池子行原文）

> C106｜**首页动效与视觉补齐（按已确认原型）**：给现有首页加动效；按原型补侧栏白色滑块 + 玻璃输入卡 + 手写弹簧动效；并加全局关闭动效的配置（`STATVE_ANIMATIONS=off`）与防绕过规则（AGENTS 11.11 + `app/lib/motion` 唯一出口 + `scripts/check-motion.mjs`）

---

## 二、依据

### 2.1 用户原话（2026-12-14）

- 「咱们先做 页面样式优化吧 我感觉里面不少的动画做的蛮好的 就是 demo 里面没有展示出来」
- 「动态效果是 ok 的」
- 「目前页面的元素不要改变 我们这次只增加动效」
- 「方不方便增加一个全局配置 可以关闭动画效果」
- 「新增规则是否在我们的实施方案里面」⇒ 规则、唯一出口、检查脚本已纳入 C106（M8，见 4.6）；AGENTS 11.11 已写入

⇒ 已确认的只有**动效**（含一个全局关闭开关）；原型里的视觉改版（新元素、新颜色、新布局）都不在本次范围内。

### 2.2 已读的现有设计输入（AGENTS 11.8）

| 来源 | 读到的内容 | 本次怎么用 |
|---|---|---|
| `app/globals.css` | 设计令牌（CSS 变量：一组命名的颜色 / 尺寸）：`--plate/--paper/--recorder`、`--ink*`、五支通道色、`--hit: 34px`、`--r/--r-lg`；共享动画只有 `lamp` 与 `caret`；最后一条是 `@media (prefers-reduced-motion: reduce)` 全局关闭动画与过渡 | 只新增**动效令牌**与 3 个入场关键帧；不碰任何颜色 / 尺寸令牌；减少动效沿用这一条全局规则 |
| `app/components/empty-hero/` | `.hero`（空态品牌行）、`.brand` | 只加 CSS 入场动画 |
| `app/components/composer/` | `.consoleFrame`（输入卡）、`:focus-within`、`.consoleSend` / `.consoleStop`（34px 圆钮） | 只加 CSS 入场、聚焦过渡与按下反馈 |
| `app/components/nameplate/`、`session-list/`、`workspace-group/`、`config-dialog/` | 左栏的 `.brand` / `.sidebarHead` / `.sessionItem` / `.group` / `.head` / `.chevron` / `.entry` 等 | 只加过渡与入场；分组折叠加包裹层 |
| `lib/config/index.ts` | 全项目配置唯一入口（环境变量 + 默认值，`config` 是模块级常量） | 加 `config.ui.animations` 全局开关（`STATVE_ANIMATIONS=off` 关） |
| `app/layout.tsx` | 根布局（服务端组件），`<html lang="zh-CN">` | 读 `config.ui.animations`，关掉时在 `<html>` 上加 `data-motion="off"` |
| `app/components/trace-viewer/index.tsx` | 唯一一处 JS 平滑滚动（`scrollIntoView({ behavior: "smooth" })`） | 全局开关或系统减少动效时改传 `"auto"` |
| `doc/plan/ui-design.md`、`doc/plan/chat-surface-dsh-alignment.md` | 已拍板的视图决策：中性壳、当前会话整行色带、输入卡 81px、`⋯`/`＋` 悬停才现、`--hit` 34px、路径 / 令牌不重造 | **全部继承**，本次一项都不改 |

#### 继承 / 改动 / 不搬

- **继承（不改）**：现有白底黑字中性壳；`--recorder` 侧栏底与 1px 结构线；全宽 `--feed-selected` 选中色带；输入卡的 `--line-strong` 1px 边框、`--r-lg` 圆角、81px 高度、`--col` 列宽；34px 命中区；系统字体栈；五支通道色；既有 `⋯` / `＋` hover 才现；`prefers-reduced-motion` 全局规则。
- **改动（只动「怎么动」，不动「长什么样」）**：入场的时间与位置变化（`opacity` / `transform`）；已有交互反馈的过渡时长（边框、阴影、背景）；发送 / 停止钮按下缩到 90% 再回弹；工作空间分组的收起 / 展开改为限时高度过渡；新增一个**全局关闭动效**的服务端配置（默认开）。
- **不搬（原型里有、这次不做）**：见 3.2。

---

## 三、范围（严格）

### 3.1 本次要做的 8 项

| # | 动效 | 触发 | 作用在哪个现有元素 |
|---|---|---|---|
| M1 | 入场编排 | 首次渲染 / 空态重新出现 | `EmptyHero` 的 `.hero`；`Composer` 的 `.consoleFrame`；`Nameplate` 的 `.brand`；`SessionList` 的 `.sidebarHead`；`WorkspaceGroup` 的 `.group` |
| M2 | 输入卡聚焦过渡 | 点进 / 离开输入框 | `Composer` 的 `.consoleFrame`（`border-color` + `box-shadow`） |
| M3 | 发送 / 停止钮按下反馈 | `pointerdown`（按下那一刻） | `Composer` 的 `.consoleSend` / `.consoleStop` |
| M4 | 左栏交互过渡 | hover / 选中 | `.sessionItem`、`.sidebarAdd`、`.head`、`.iconButton`、`.entry` |
| M5 | 分组折叠 / 展开 | 点组头（整行已可点） | `WorkspaceGroup` 的 `.body`，经 `.collapse` / `.collapseInner` 包裹 |
| M6 | 减少动效适配 | 系统 / 浏览器开 `prefers-reduced-motion: reduce` | 沿用 `app/globals.css` 的全局规则，不自建媒体查询 |
| M7 | 全局关闭动效配置 | `.env.local` 里 `STATVE_ANIMATIONS=off`（默认 `on`） | `lib/config` 的 `ui.animations` → `app/layout.tsx` 的 `<html data-motion="off">` → `globals.css` 一条属性选择器；外加唯一一处 JS 平滑滚动 |
| M8 | 防绕过规则 + 机器检查 | 每个新页面 / 组件、每次提交前的闸门 | `AGENTS.md` 11.11 + `app/lib/motion/`（JS 动效唯一出口）+ `scripts/check-motion.mjs`（扫 `app/`，例外按名列死） |

### 3.2 原型里有、这次明确不搬的

| 原型里的东西 | 为什么不搬 | 以后去哪 |
|---|---|---|
| 预备轨（4 站圆点 + 光标 + 状态文案）、大标题 / kicker / sub | 全是**新元素 / 新文案**，违反「元素不要改变」 | 另立一个视觉改版项；`workspace/prototype-homepage.html` 留作它的视觉依据直到被替换 |
| 侧栏材质 `#f5f5f7`、选中会话的**白色圆角滑块**（`.session-highlight`） | ⚠️ 二次改版已改判：用户点名要，见第八节 | 第八节已实现 |
| 毛玻璃输入卡、`backdrop-filter`、18px 圆角、新阴影、焦点光晕、36px 发送钮、工作空间 chip | ⚠️ 二次改版已改判：用户点名要玻璃输入卡，见第八节 | 第八节已实现 |
| 顶部分段控件滑块、动效试玩按钮、示例句、自动演示、减少动效开关 | 只是原型外壳，不是产品元素 | 不搬 |
| 拖拽的动量投影 / 橡皮筋边界 | 首页没有拖拽手势 | 将来做可拖拽侧栏 / 抽屉时再议 |
| 原型用 JS 写的弹簧引擎（`requestAnimationFrame` 驱动：`createSpring` / `animate` / `cursorXFor` / 像素量测的 pill） | ⚠️ 二次改版已改判：手写小弹簧已搬进 `app/lib/motion/`（服务白滑块与发送钮），见第八节；预备轨 / 分段滑块仍不做 | 第八节已实现 |

### 3.3 明确不碰

- 不改任何颜色 / 字号 / 间距 / 圆角 / 命中区 / 线宽 / 图标 / 文案 / 布局 / 可见 DOM 结构（M5 的包裹层除外，见 4.4）。
- 不改数据与状态逻辑：`useAgentRun`、`run-store`、会话 / 工作空间接口全部不动。
- 不碰 `lib/agent/index.ts`（红线文件）；只新增 `app/lib/motion/`（唯一 JS 动效出口 + 单测）；不加依赖（不引动画库）。
- 不加内联 `<svg>`，不动 `app/components/ui/icons/`（AGENTS 11.10）。

---

## 四、详细设计

### 4.1 实现路线：只用 CSS 动效，**不搬原型的 JS 弹簧引擎**

原型的动效分两类：

1. **JS 弹簧驱动**（`createSpring` + rAF 循环）：预备轨光标、分段滑块、选中白卡片、发送钮 0.9→1 的弹性回弹。
2. **CSS 过渡 / 动画**：入场、hover、聚焦、分组高度。

本次保留的 8 项里，前 6 项落在**现有元素的入场 / 过渡 / 按下反馈**上，M7 只是服务端读配置后在 `<html>` 上写一个属性，M8 是规则与检查；**没有一项需要 JS 动画引擎**：

- 入场是挂载一次的 CSS `@keyframes`（关键帧动画）；
- 聚焦 / hover / 按下是 CSS `transition`（过渡）；
- 分组折叠是 CSS `grid-template-rows: 1fr ↔ 0fr` 过渡（浏览器负责从当前值插值，中途反向点会从当前高度折返）；
- `prefers-reduced-motion` 已经由 `app/globals.css` 的全局 `!important` 规则兜底。

⇒ **React（项目的 UI 框架，组件 = 返回 JSX 的函数）这一侧只改三处 JSX**：M5 的包裹层（唯一改可见 DOM 结构的地方）、M7 里 `app/layout.tsx` 的一个 `data-motion` 属性、以及 `trace-viewer` 的一处 `behavior` 传参（经 M8 的 `app/lib/motion`）。全部是声明式 / 条件值，**不加 `useState` / `useEffect` / rAF / ref**。所有动效是声明式的 CSS，天然 SSR 安全（服务端渲染：先在服务器出一份 HTML 再交给浏览器水合），也不会引入「效应里同步 setState」这类现有 lint 护栏。

**取舍（写清楚）**：CSS `transition` 更简单，但中途反向时只保证位置连续、**不携带速度**（失去弹簧的速度延续）。本次没有拖拽 / 甩动这类「有动量」的手势，所以这个代价不成立；将来真要弹簧（预备轨等）再单独做。

**为什么本次不引入「React 动效库」**：
- React 本体**没有自带**动画包；常见的是第三方库：`motion`（原 Framer Motion）、`react-spring`、`react-transition-group` 等。
- 本次的动效部分（M1–M6）全部能用 CSS 表达（入场 / 过渡 / 按下 / 折叠 / 开关），M7 / M8 是配置与规则、不涉及动画库；引入库 = 多一个依赖 + 更多打包进前端的代码（bundle），而且库的 JS 动画会**绕过**现有的 CSS 全局关闭规则（例如 `motion` 的 `<MotionConfig reducedMotion>`），还必须额外把全局开关接进它的配置。
- **触发条件（以后出现再评估）**：需要手势驱动（拖拽 / 甩动 / 橡皮筋）、共享元素过渡（例如原型里的选中滑块）、复杂的退出编排，或 CSS 表达不了的弹簧动效时。届时先改 4.6 的规则：库的全局 reducedMotion 配置必须接到我们的 `motionAllowed` 上，检查脚本也要能识别库的 API。

### 4.2 全局动效令牌与关键帧（`app/globals.css`）

在 `:root` 现有令牌表末尾新增（**只新增，不改旧值**）：

```css
/* 动效（C106）：只用于现有元素，不改任何静态外观 */
--motion-dur-enter: 420ms;
--motion-dur-ui: 160ms;
--motion-dur-collapse: 280ms;
--motion-dur-press: 90ms;
--motion-ease-out: cubic-bezier(0.22, 1, 0.36, 1); /* 进场减速：起步快、落位稳 */
--motion-ease-press: cubic-bezier(0.34, 1.56, 0.64, 1); /* 松手轻微回弹 */
```

> 说明：`cubic-bezier`（三次贝塞尔曲线：用两个控制点描述变速曲线）里 `1.56` 的控制点让值略微冲过终点再回来，对应原型里发送钮松手的那一点回弹。不是弹簧物理，只有这一个瞬时过冲。

在现有 `lamp` / `caret` 旁边新增三个共享关键帧（CSS Modules 不会给关键帧改作用域 —— 见 `globals.css` 里已有注释）：

```css
@keyframes rise-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}

@keyframes rise-card {
  from { opacity: 0; transform: translateY(10px) scale(0.985); }
  to { opacity: 1; transform: none; }
}

@keyframes fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
```

只动 `opacity` 与 `transform`（`transform` / `opacity` 是只触发合成、不触发布局的属性，不会引起 CLS 布局偏移）。

### 4.3 逐项：原型 → 现有元素 → React / CSS 改法

#### M1 入场编排

**原型做法**（`workspace/prototype-homepage.html`）：
- `.frame[data-mode="after"] .hero > *` / `.rail`：`rise-in` 错峰（0 / 0.05 / 0.1 / 0.16s）
- `.composer`：`materialize`（模糊 + 缩放 + 上移，0.22s 延迟）
- `.brand` / `.ws-head` / `.group`：`fade-in`（0 / 0.05 / 0.1 / 0.16s）

**现页面落点**（对应关系见下表；**都是 CSS，不改 TSX**）：

| 原型里的 | 现在的元素（组件 / 文件 / 类名） | 改成什么 |
|---|---|---|
| hero 入场 | `EmptyHero` · `app/components/empty-hero/index.module.css` 的 `.hero` | `.hero { animation: rise-in var(--motion-dur-enter) var(--motion-ease-out) both; }` |
| composer 入场 | `Composer` · `app/components/composer/index.module.css` 的 `.consoleFrame` | `.consoleFrame { animation: rise-card var(--motion-dur-enter) var(--motion-ease-out) 60ms both; }` |
| 侧栏品牌行 | `Nameplate` · `app/components/nameplate/nameplate.module.css` 的 `.brand` | `.brand { animation: fade-in var(--motion-dur-enter) ease-out both; }` |
| 侧栏头 | `SessionList` · `app/components/session-list/session-list.module.css` 的 `.sidebarHead` | `.sidebarHead { animation: fade-in var(--motion-dur-enter) ease-out 40ms both; }` |
| 工作空间分组 | `WorkspaceGroup` · `app/components/workspace-group/index.module.css` 的 `.group` | `.group { animation: fade-in var(--motion-dur-enter) ease-out both; }`，前两组 `:nth-of-type(1)` / `:nth-of-type(2)` 延迟 `80ms` / `120ms` |

**React 一侧的行为**：
- CSS 动画在元素**挂载**时自动播放，不需要 `useEffect` / 定时器 / 状态。
- `EmptyHero` 现在由 `visible` 决定返回 `null` 或内容（`app/components/empty-hero/index.tsx`）⇒ 每次回到空会话都会重播一次入场；不回空会话不重播。
- `Composer` 在会话舞台里常驻（切会话不卸载）⇒ 入场只在页面首次挂载时播一次。
- `WorkspaceGroup` 在会话列表数据回来后挂载 ⇒ 组数据出现时淡入；新增工作空间会多一个组，新组也会淡入。
- `Nameplate` / `SessionList` 在整个页面生命周期里常驻 ⇒ 只在首次加载淡入。
- `both`（`animation-fill-mode`：动画前保持首帧、之后保持末帧）保证延迟期间不先闪出元素；动画开始前元素是 `opacity: 0`，`prefers-reduced-motion` 下全局规则把动画设为 `none`，元素按默认 `opacity: 1` 直接可见。
- **不加** `will-change`（提前让浏览器建合成层的提示）—— 只在 `opacity` / `transform` 上动几帧，实测不需要。

> 原型里 composer 的「材料化」带 `backdrop-filter`（背景模糊）；它属于**视觉材质改变**，本次不搬，只保留 `rise-card` 的位移 / 缩放 / 透明度三样。

#### M2 输入卡聚焦过渡

**现状**：`app/components/composer/index.module.css` 的 `.consoleFrame` 与 `.consoleFrame:focus-within` 只改 `border-color` / `box-shadow`，属性是瞬变的。

**改法**（只加 `transition`，终点值与现在完全相同）：

```css
.consoleFrame {
  /* …现有声明不动… */
  transition:
    border-color var(--motion-dur-ui) ease,
    box-shadow var(--motion-dur-ui) ease;
}
```

`:focus-within` 规则一个字不改。React 侧不需要任何东西 —— 焦点进出由浏览器伪类处理。

#### M3 发送 / 停止钮按下反馈

**原型做法**：JS 弹簧把 `scale` 按到 0.9，松手回 1 时阻尼比 0.6 轻微回弹。

**现元素**：`Composer` 的 `.consoleSend`（`app/components/composer/index.module.css:107`）与 `.consoleStop`（`:132`），都是 34px 圆钮。

**改法**（纯 CSS 近似原型的「按下即缩 + 松手轻微回弹」，不改 DOM / 事件）：

```css
.consoleSend,
.consoleStop {
  /* …现有声明不动… */
  transition:
    background-color var(--motion-dur-ui) ease,
    opacity var(--motion-dur-ui) ease,
    transform var(--motion-dur-collapse) var(--motion-ease-press);
}

.consoleSend:active:not(:disabled),
.consoleStop:active:not(:disabled) {
  transform: scale(0.9);
  transition:
    background-color var(--motion-dur-press) ease,
    opacity var(--motion-dur-press) ease,
    transform var(--motion-dur-press) ease-out;
}
```

读法：
- **按下**（`pointerdown` 到 `:active`）走 90ms `ease-out`，立刻缩到 90% —— 反馈发生在按下那一刻，不等松手。
- **松手**回到基础规则：280ms + 带 `1.56` 过冲的 `cubic-bezier`，视觉上就是那点回弹。
- 禁用态用 `:not(:disabled)` 排除，点上去不会动。
- React 侧不变：发送 / 停止仍是两颗不同 `button`，由现有 `SubmitButton` 根据 `run.loading` 切换；无需 JS 读指针。

#### M4 左栏交互过渡

**原型做法**：侧栏行 / 头 / 滑块有过渡；选中滑块是 JS 弹簧（不搬）。

**现元素与改法**（全部只在目标 CSS Module 里加 `transition`；**终点颜色值一个都不改**）：

| 文件 / 选择器 | 加什么 |
|---|---|
| `app/components/session-list/session-list.module.css` · `.sessionItem` | `transition: background-color var(--motion-dur-ui) ease;`（hover 与 `.is-current` 的整行色带淡入淡出） |
| 同文件 · `.sidebarAdd` | `transition: background-color var(--motion-dur-ui) ease, color var(--motion-dur-ui) ease;` |
| 同文件 · `.sessionMenu` | **已有** `transition: opacity 0.12s ease`，不动 |
| `app/components/workspace-group/index.module.css` · `.head` | `transition: background-color var(--motion-dur-ui) ease;` |
| 同文件 · `.iconButton` | `transition: background-color var(--motion-dur-ui) ease, color var(--motion-dur-ui) ease;` |
| 同文件 · `.actions` | **已有** `opacity 0.12s ease`，不动 |
| 同文件 · `.chevron` | **已有** `transform 0.12s ease`（箭头收起 / 展开），不动 |
| `app/components/config-dialog/config-dialog.module.css` · `.entry` | `transition: background-color var(--motion-dur-ui) ease, color var(--motion-dur-ui) ease;` |
| `app/components/approval-mode-menu/approval-mode-menu.module.css` · `.trigger` | **已有**颜色 / 背景过渡，不动 |

**React**：无改动。选中态的 `is-current` 类名仍由页面当前会话 id 决定；只是浏览器把背景色的切换补成 160ms 的过渡。**不是**原型里的白色滑块（那需要新元素，见 3.2）。

#### M5 工作空间分组的折叠 / 展开（**唯一改可见 DOM 结构的 TSX 项**）

**原型做法**：JS 弹簧驱动 `height`；`.chev` 由 CSS 转角度。

**现状**：`app/components/workspace-group/index.tsx:218` 是条件渲染 —— 收起时直接不渲染：

```tsx
{collapsed ? null : (
  <div className={styles.body}>
    {children}
    {sessionFooter}
  </div>
)}
```

条件渲染下 DOM 直接消失，没有可过渡的中间状态。要加动效，必须把 `.body` 保持挂载，交给 CSS 过渡隐藏 / 显示；用 `inert`（HTML 属性：让下面所有内容不可聚焦、不可点击、对读屏软件不可见）替代原来的「卸载即不可达」。

**改法（TSX）**：

```tsx
<div
  className={styles.collapse}
  data-collapsed={collapsed ? "true" : undefined}
  inert={collapsed}
>
  <div className={styles.collapseInner}>
    <div className={styles.body}>
      {children}
      {sessionFooter}
    </div>
  </div>
</div>
```

- React 19.2.8 原生支持 `inert` 布尔属性（`@types/react` 的类型检查已确认有 `inert?: boolean`，`node_modules/@types/react/index.d.ts:2863`）。
- 不新增 state / props / 回调：`collapsed` 还是 `SessionList` 传下来的同一个 prop；`onToggleCollapse` 仍挂在组头整行；`aria-expanded` 的现有逻辑不动。
- `collapsed` 为 `true` 时 DOM 仍在，但 `inert` 让 Tab 跳过、鼠标点击落空、读屏软件不读（与原「整块消失」在可达性上等价）。

**改法（CSS · `app/components/workspace-group/index.module.css`）**：

```css
.collapse {
  display: grid;
  grid-template-rows: 1fr;
  transition: grid-template-rows var(--motion-dur-collapse) var(--motion-ease-out);
}

.collapse[data-collapsed="true"] {
  grid-template-rows: 0fr;
}

.collapseInner {
  min-height: 0;
  overflow: hidden;
}
```

读法：
- 展开时轨道 `1fr` = 内容自然高度；收起时 `0fr` + `.collapseInner` 的 `min-height: 0; overflow: hidden` 把高度收到 0；浏览器对 `grid-template-rows` 本身做过渡，**不需要 JS 量高度**。
- 过渡进行到一半再点组头：浏览器从**当前计算值**反向插值（外观连续，不跳）；代价见 4.1（不带速度）。
- `.body` 现有样式（`display: flex; flex-direction: column; padding: 2px 0 2px 12px`）一个字不改；它现在住在 `.collapseInner` 里，视觉排布不变。
- 折叠时 `.chevron` 的旋转沿用现有 `.head[aria-expanded="false"] .chevron { transform: rotate(-90deg); }` + `transition: transform 0.12s ease`。
- 旧浏览器若不支持 `grid-template-rows` 的过渡，退化成**和今天一样瞬间收起 / 展开** —— 功能不受影响。

**必须守住的边界**：
1. 收起后 Tab 不能进入被隐藏的会话行 / 组内按钮（由 `inert` 保证）；展开后正常。
2. 折叠 / 展开不影响组内的重命名、删除确认、`展开其余 N 个`、会话行 `⋯` 菜单（它们都还在 `.body` 里，只是被轨道裁掉）。
3. 收起态下折叠区不可点（`.collapseInner` 高度 0 且 `overflow: hidden` + `inert`）；组头行本身仍可点。
4. 不用 `display: none` —— 否则没有过渡；也不把整段 `children` 挪出 React 树（那会丢掉 SessionRow 的本地订阅与行内状态）。
5. 折叠态下 `.body` 仍会挂载 —— 组内 `SessionRow` 的订阅仍在（数量 = 已折叠组的会话数，通常几十条以内）；这是本项最明确的成本，记在这里。

#### M6 减少动效

**现状**：`app/globals.css:421` 已有

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
  }
}
```

本次新增的全部是 `animation` 或 `transition`，所以**自动**被这条规则关掉：
- 入场直接显示（默认 `opacity: 1`、无位移）；聚焦环 / hover 直接到位；发送钮按不下去；分组折叠瞬间完成。
- 状态变化本身仍保留（焦点在哪、选中哪条、分组是开是合、aria-expanded 的值）—— 减少动效 ≠ 去掉反馈。
- 不需要新增任何组件级媒体查询，也不需要为这些 CSS 动效在 JS 里 `matchMedia`（媒体查询别名：浏览器里查询用户偏好的接口）；唯一需要读偏好的地方是 M7 的 JS 平滑滚动（见下）。

#### M7 全局关闭动效配置（`lib/config` + 根布局 + 一条 CSS）

**需求**：用户 2026-12-14「方不方便增加一个全局配置 可以关闭动画效果」。
**做法**：做在项目现有的全局配置入口 `lib/config/index.ts`（环境变量 + 默认值），**不新增任何页面元素、不改左下角配置弹框**（那是 C7 设置页的 UI；若你要的是弹框里点开关，见第六节）。

**① 配置（`lib/config/index.ts`）**：在 `config` 对象里加 `ui` 段（与 `approval` / `bash` 并列）：

```ts
  /** 界面行为（2026-12-14 C106） */
  ui: {
    /**
     * 动效总开关：默认开；`STATVE_ANIMATIONS=off` 关闭全站 CSS 动画与过渡。
     * 用 `!== "off"` 而不是 `=== "on"`：没写 / 写错时保持「开」，不让拼写错误把动效关掉。
     */
    animations: env("STATVE_ANIMATIONS", "on") !== "off",
  },
```

`.env.local.example` 补一行注释说明（`# STATVE_ANIMATIONS=off`），与现有可选变量写法一致。

**② 根布局（`app/layout.tsx`）**：它是服务端组件；把开关写成 `<html>` 上的数据属性（`data-*` = 自由命名的数据属性，CSS 用属性选择器匹配）。改完后的根节点长这样：

```tsx
import { config } from "@/lib/config";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="zh-CN"
      data-motion={config.ui.animations ? undefined : "off"}
    >
      <body>
        <McpWarmUp />
        {children}
      </body>
    </html>
  );
}
```

- 服务端直出属性 ⇒ 首帧就是关的，**没有闪烁**（不需要客户端 effect 再补）。
- 不改客户端 JS；水合前后属性一致，无 hydration 警告。
- `lib/config` 是模块级常量（启动时读 env）⇒ 改 `.env.local` 后要**重启 dev server** 才生效（与 `DEEPSEEK_MODEL` / `MOCK_MODE` 一致）。

**③ CSS（`app/globals.css`）**：在现有 `prefers-reduced-motion` 规则旁边加同款属性规则：

```css
/* C106：全局关闭动效（config.ui.animations=false ⇒ <html data-motion="off">） */
html[data-motion="off"],
html[data-motion="off"] *,
html[data-motion="off"] *::before,
html[data-motion="off"] *::after {
  animation: none !important;
  transition: none !important;
  scroll-behavior: auto !important;
}
```

效果与系统「减少动效」一致：M1–M5 的入场 / 过渡 / 回弹全部关闭，状态照常变化；**不依赖媒体查询**（系统没开也能关）。系统偏好与配置两条规则可以同时成立，互不冲突。

⚠️ 两个容易漏掉的细节（写在这里防以后改坏）：
- 选择器要带上 `html[data-motion="off"]` 本身 —— 只写 `html[...] *` 匹配不到根元素自己；以后若有人把过渡写在 `html` / `:root` 上就会漏掉。
- 原 `prefers-reduced-motion` 块只有 `animation` / `transition`，**顺手补上 `scroll-behavior: auto !important`**（CSS 里将来若有人写 `scroll-behavior: smooth`，目前会被漏掉）；`scroll-behavior` 不改变任何静态外观。

**④ 唯一一处 JS 平滑滚动（`app/components/trace-viewer/index.tsx` 的 `jumpToNextError`）**：`scrollIntoView({ behavior: "smooth" })` 不受 CSS 规则影响。2026-12-14 全仓 grep `requestAnimationFrame` / `behavior: "smooth"`：`app/` 里只有这一处是 JS 驱动的平滑滚动（`use-input-trigger.ts:119` 的 rAF 只用于量弹出面板的位置，不是动画）。改成走 M8 的唯一出口：

```ts
import { readMotionEnv, scrollBehaviorOf } from "@/app/lib/motion";

// …jumpToNextError 里：
node?.scrollIntoView({
  block: "center",
  behavior: scrollBehaviorOf(readMotionEnv()),
});
```

`readMotionEnv()` / `scrollBehaviorOf()` 的定义与测试见 4.6（M8）；它在客户端事件处理函数里读一次，不在渲染期，不触犯 React 的渲染纯度规则。

**不做**：不在配置弹框里加开关（需要另定持久化位置与接口，属 C7 设置页）；不存 localStorage —— 全局配置只认 `.env.local` 一份真相。

---

### 4.4 修改点清单（文件级）

| 文件 | 改什么 | TSX 改动？ |
|---|---|---|
| `app/globals.css` | 加 6 个 `--motion-*` 令牌 + `rise-in` / `rise-card` / `fade-in` 三个关键帧 + `html[data-motion="off"]` 关闭规则（含 `scroll-behavior: auto !important`）；现有 `prefers-reduced-motion` 块补 `scroll-behavior` | 否 |
| `app/components/empty-hero/index.module.css` | `.hero` 加入场 `rise-in` | 否 |
| `app/components/composer/index.module.css` | `.consoleFrame` 加入场 `rise-card` + 聚焦 `transition`；`.consoleSend` / `.consoleStop` 加按下与松手 `transition` / `:active` | 否 |
| `app/components/nameplate/nameplate.module.css` | `.brand` 加入场 `fade-in` | 否 |
| `app/components/session-list/session-list.module.css` | `.sidebarHead` 加入场；`.sidebarAdd` / `.sessionItem` 加交互 `transition` | 否 |
| `app/components/workspace-group/index.module.css` | `.group` 加入场（+前两组错峰）；`.head` / `.iconButton` 加 `transition`；新增 `.collapse` / `.collapseInner` | 否 |
| `app/components/workspace-group/index.tsx` | 条件渲染 → 恒挂载的 `.collapse` + `.collapseInner` 包裹；加 `data-collapsed` 与 `inert` | **是（可见 DOM 结构改动）** |
| `app/components/config-dialog/config-dialog.module.css` | `.entry` 加交互 `transition` | 否 |
| `lib/config/index.ts` | 加 `ui.animations`（`STATVE_ANIMATIONS=off` 关） | 否（TS） |
| `app/layout.tsx` | `<html data-motion={config.ui.animations ? undefined : "off"}>` | 是（一个属性） |
| `app/components/trace-viewer/index.tsx` | `jumpToNextError` 改走 `scrollBehaviorOf(readMotionEnv())` | 是（改传参） |
| `.env.local.example` | 加注释说明 `STATVE_ANIMATIONS=off` | 否 |
| `app/lib/motion/index.ts` + `index.test.ts` | 新增唯一 JS 动效出口：`motionAllowed` / `scrollBehaviorOf` / `readMotionEnv` + 纯函数单测 | 否（TS + test） |
| `scripts/check-motion.mjs` | 新增防绕过检查脚本（扫描 `app/` 的 rAF / `.animate(` / `startViewTransition` / `behavior: "smooth"`，按 API 维护例外清单） | 否（脚本） |
| `AGENTS.md` | 新增 11.11 动效规则（**已写入**） | 否（文档） |

**明确不改**：`app/page.tsx`、`app/page.module.css`、`app/components/ui/icons/`、`app/lib/**`（除新建 `app/lib/motion/`）、`lib/**`（除 `lib/config/index.ts`）、`package.json` / lockfile、`app/globals.css` 里的旧令牌与已有规则（只追加）。

**落地后清理**：删除 `workspace/prototype-homepage.html`（AGENTS 11.8：原型不保留，形态结论已写进本文件 + 代码注释）。本文件补记实施记录与每条终态。

### 4.5 为什么 React 侧几乎不用写逻辑

| 关注点 | 结论 |
|---|---|
| 状态从哪来 | 现有 state 就够：`collapsed`（父组件传的 prop）→ `data-collapsed` / `inert`；选中态 → 现有 `is-current` 类名；焦点 → CSS `:focus-within`；按下 → CSS `:active` |
| 全局开关 | 服务端：`app/layout.tsx` 读 `config.ui.animations` 写 `<html data-motion>`；客户端无状态；CSS 属性选择器生效 |
| 要不要 `useEffect` / `useRef` / rAF | 不要。入场与过渡都由 CSS 驱动，挂载 / 类名变化自动触发 |
| 水合（hydration：React 把服务端 HTML 接管为可交互）风险 | 无。JSX 里没有读 `window` / 时间 / 随机值；`inert` 与 `data-collapsed` 两端一致 |
| 测试 | 新纯函数在 `app/lib/motion/index.ts`，按 AGENTS 6.5 同目录 `app/lib/motion/index.test.ts` 补测（`motionAllowed` 四组合 + `scrollBehaviorOf` 两组合）；`readMotionEnv` 只做浏览器读取、不单测；其余动效是 CSS，不加测试 |
| CSS Modules | 类名由 CSS Modules 按文件加哈希隔离；`animation` 引用的是 `globals.css` 里的全局关键帧名（沿用现有 `lamp` / `caret` 的做法）；`var(--motion-*)` 从 `:root` 继承 |
| lint 红线 | 不碰 `eslint` 豁免；不新增 inline style；不新增 `<svg>` |

### 4.6 防止未来动效绕过开关（已纳入实施 · M8）

**先回答「会不会过时」**：只要动效走 CSS，开关**不会过时** —— `html[data-motion="off"] *` 是对全站的 `!important` 覆盖，以后**任何**新增的 CSS `animation` / `transition` 都自动被关，新页面 / 新组件不需要记得写判断。唯一会绕过的是**不走 CSS 的动效**：

| 未来可能出现的写法 | 开关自动生效？ | 处置 |
|---|---|---|
| CSS `animation` / `@keyframes` / `transition` | ✅ 自动（`!important` 也压过普通内联样式） | 默认通道，无需额外动作 |
| CSS `scroll-behavior: smooth` | ✅ 自动 —— 前提是规则里带 `scroll-behavior: auto !important` | 已补进 M7 规则 |
| JS `requestAnimationFrame`（逐帧动画）、`element.animate()`（Web Animations API）、`document.startViewTransition()`（View Transitions） | ❌ 不归 CSS 管 | 必须走唯一出口（见下） |
| JS `scrollIntoView({ behavior: "smooth" })` | ❌ | 现在唯一一处已在 M7 处理；以后一律按规则走 |
| canvas / WebGL / SVG SMIL / 视频 / iframe / shadow DOM 内部动画 | ❌ 全局 CSS 到不了 | 引入前单独说明并提供关闭路径；不要静默加 |
| 第三方动画库 / CSS-in-JS | CSS 部分被兜住；JS 驱动部分不会 | 本项不引依赖；将来引入需过规则评审 |

**已写进 `AGENTS.md` 11.11 的硬规则**：*`app/` 里的动效默认只能用 CSS `animation` / `transition`；`requestAnimationFrame`、`element.animate()`、`document.startViewTransition()`、`behavior: "smooth"` 只能在 `app/lib/motion/` 里直接出现；业务组件要用 JS 动效，必须走它（`motionAllowed()` / `scrollBehaviorOf()`）。*

本项要落地的三件（对应 4.4 清单）：

**① 唯一出口 `app/lib/motion/`（新建）**

```ts
// app/lib/motion/index.ts
export type MotionEnv = {
  /** <html data-motion> 的值（未设置 = 默认开） */
  dataMotion: string | undefined;
  /** 系统偏好 prefers-reduced-motion: reduce */
  prefersReduced: boolean;
};

/** 动效是否允许：配置关掉 或 系统要求减少动效 ⇒ false */
export function motionAllowed(env: MotionEnv): boolean {
  return env.dataMotion !== "off" && !env.prefersReduced;
}

/** 平滑滚动该用哪种 behavior：不允许动效时退回 "auto" */
export function scrollBehaviorOf(env: MotionEnv): ScrollBehavior {
  return motionAllowed(env) ? "smooth" : "auto";
}

/** 浏览器里读当前偏好；只在事件处理 / effect 里调用，不在渲染期 */
export function readMotionEnv(): MotionEnv {
  if (typeof document === "undefined") {
    return { dataMotion: undefined, prefersReduced: false };
  }
  return {
    dataMotion: document.documentElement.dataset.motion,
    prefersReduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}
```

- 单测：`app/lib/motion/index.test.ts` 按 AGENTS 6.5 同目录。测 `motionAllowed` 四个组合（`dataMotion: "off" | undefined` × `prefersReduced: true | false`）+ `scrollBehaviorOf` 两个结果（`"auto"` / `"smooth"`）。夹具就是这两个字的入参，直接构造；`readMotionEnv` 做 DOM 读取，不单测（不需要 jsdom）。
- `trace-viewer` 按 M7 ④ 改成 `scrollBehaviorOf(readMotionEnv())`，这是它唯一消费者；规则要求以后新增 JS 动效也走这里。

**② 检查脚本 `scripts/check-motion.mjs`（新建，仿 `scripts/check-icons.mjs`）**

- 扫描 `app/**/*.{ts,tsx}`，匹配**调用形式**（带 `(` 的写法；只提 API 名、不带括号的注释不会命中；注释里若写了 `requestAnimationFrame(` 仍会误报 —— 改措辞或按例外清单处理）：
  `requestAnimationFrame\s*\(` · `\.animate\s*\(` · `startViewTransition\s*\(` · `behavior:\s*["']smooth["']`
- **例外按 API 列死**（不是按文件一把全免，清单写进脚本并带理由）：

  | API | 允许出现的位置 | 理由 |
  |---|---|---|
  | `requestAnimationFrame(` | `app/lib/use-input-trigger.ts` | 量弹出面板的位置，不是动画（AGENTS 11.11 目前唯一例外） |
  | `.animate(` / `startViewTransition(` | `app/lib/motion/index.ts` | 唯一出口；本项不写 WAAPI，位置先占住，要用只能加在这里 |
  | `behavior: "smooth"` / `'smooth'` | `app/lib/motion/index.ts` | 唯一出口；业务组件一律用 `scrollBehaviorOf` |

- 违规 → 打印文件名 + 命中行 → 退出码 1；全过 → 输出「动效路线 ✅（例外 N 处）」→ 退出码 0。新增例外必须改脚本清单（人来审）—— 判据从「记得同步」变成「跑一下就报」。

**③ 验收清单加两条**（以后每个新页面 / 组件）：① 在 `STATVE_ANIMATIONS=off` 下点一遍新交互，确认没有残余动效；② 系统 `prefers-reduced-motion` 下同样。

> **已纳入 C106**（用户 2026-12-14 追问「新增规则是否在我们的实施方案里面」后确认）；`AGENTS.md` 11.11 已写入。将来若引入第三方动画库（如 `motion`），也必须把库的 reducedMotion 配置接到这里的 `motionAllowed` 上，并按 AGENTS 11.11 改规则 / 例外 —— 否则要么绕过开关、要么过不了检查。

---

## 五、验收

### 5.1 机械检查（每步可运行）

1. `node node_modules/typescript/bin/tsc --noEmit` → 退出码 0。
2. `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' lint` → 退出码 0（如脚本 pnpm 版本报错，按 AGENTS「常用命令」换本地 pnpm 路径，不改 `node_modules`）。
3. `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' test` → 现有单测全绿，含新加的 `app/lib/motion/index.test.ts`（`motionAllowed` 四组合 + `scrollBehaviorOf` 两组合）。
4. `node scripts/check-plan.mjs` → 池子：一致。
5. `git diff --name-only` → 只出现 4.4 列出的文件 + `PLAN.md` + 本文件；**不出现 `lib/agent/index.ts`**；`package.json` / lockfile 无改动。
6. `node scripts/check-motion.mjs` → 退出码 0；无新依赖、无新图标（`node scripts/check-icons.mjs` 仍通过）。

### 5.2 人眼验收（按用户约定，AI 不主动截图；由用户看）

**静态对照（先确认元素没变）**
- 不触发交互时，页面每一处颜色 / 字号 / 间距 / 边框 / 圆角 / 图标 / 文案与改前一致；页面没有新增可见元素或空白。

**逐项动效**
1. **M1 入场**：刷新 / 首次打开首页 → 左栏品牌、工作空间头、分组先淡入；空会话的品牌行上移淡入，输入卡上移 + 轻微缩放入场；无可见跳动（内容位置不发生位移），无横向滚动条。
2. **M2 聚焦**：点进输入框，边框变蓝、柔光环出现的过程是渐变（约 160ms），不是瞬跳；离开输入框恢复。
3. **M3 按下**：鼠标按住发送钮（有字时）/ 停止钮（运行中）→ 立刻缩到 90%；松手回位带轻微回弹；禁用态（无字时）按住不动。
4. **M4 左栏**：hover / 离开会话行、组头、＋、配置入口 → 背景变化是渐变的；切换当前会话 → 旧行色带淡出、新行色带淡入；`⋯` 菜单、行内重命名 / 删除确认仍正常。
5. **M5 折叠**：点组头 → 分组高度平滑收起 / 展开（约 280ms）；中途再点会从当前高度反向；收起后按 Tab 跳过隐藏的会话行 / 按钮、点击隐藏区域无反应；展开后会话可点、组内 `展开其余 N 个` 正常；箭头旋转与 `aria-expanded` 同步；收起 / 展开不影响其他组的会话与菜单。
6. **M6 减少动效**：在浏览器 DevTools 或系统打开「减少动态效果」→ 上述动效全部关闭（元素直接显示、分组瞬间收放、按钮不缩放），功能与状态仍正常。
7. **M7 全局关闭配置**：在 `.env.local` 加 `STATVE_ANIMATIONS=off` 并重启 dev server → 打开页面，`<html>` 上出现 `data-motion="off"`；刷新后所有入场 / 过渡 / 回弹消失（元素直接可见、分组瞬间收放、hover 瞬时），状态仍正常；轨迹页点「下一个错误」是立即跳转（不是平滑滚动）。把值改回 `on`（或删掉）并重启 → 动效恢复；没设这个变量时 `<html>` 上没有 `data-motion`。系统 `prefers-reduced-motion` 与它任意一个为「关」即无动效。
8. **M8 规则与检查**：`node scripts/check-motion.mjs` 退出码 0；临时在某个业务组件里写一行 `requestAnimationFrame(() => {})`（不在白名单文件里）→ 脚本应报红并退出码 1（验完删掉）；确认业务组件里没有 `behavior: "smooth"` / `.animate(` / `startViewTransition(`；`app/lib/motion/index.test.ts` 的 6 个用例全绿。

**回归**
- 新建 / 切换 / 重命名 / 删除会话、新建 / 重命名 / 删除 / 打开工作空间、发送消息、停止运行、命令面板、配置弹框打开关闭都不受影响。
- 首次进入有历史会话的页面：输入卡只在首次挂载时入场一次，切会话不重播；消息区滚动位置 / 输入内容不丢（现有约束不破）。

### 5.3 终态（2026-12-14 实施后填写）

- [x] M1 入场 —— 完成：`empty-hero` / `composer` / `nameplate` / `session-list` / `workspace-group` 五个 CSS Module 加入场；不动 TSX 结构。
- [x] M2 聚焦过渡 —— 完成：`.consoleFrame` 加 `border-color` / `box-shadow` 的 `transition`，`:focus-within` 终点值不变。
- [x] M3 按下反馈 —— 完成（二次改版）：改由 `useSpring` 驱动 0.9 → 1 的真弹簧（damping 0.6），不再用 CSS `:active`；见第八节。
- [x] M4 左栏过渡 —— 完成：`.sessionItem` / `.sidebarAdd` / `.head` / `.iconButton` / `.entry` 加背景 / 颜色 `transition`；颜色值未改。
- [x] M5 分组折叠 —— 完成：`WorkspaceGroup` 恒挂载 `.collapse` / `.collapseInner` + `inert`；`grid-template-rows` 过渡；可见元素不变（DOM 多两层，见第六节第 1 条）。
- [x] M6 减少动效 —— 完成：沿用现有全局 `prefers-reduced-motion` 规则（补了 `scroll-behavior`）；无需组件级媒体查询。
- [x] M7 全局关闭配置 —— 完成：`lib/config` 的 `ui.animations`（`STATVE_ANIMATIONS=off`）+ `app/layout.tsx` 的 `<html data-motion>` + `app/globals.css` 关闭规则；`trace-viewer` 的平滑滚动改走唯一出口。
- [x] M8 防绕过规则 + 检查脚本 —— 完成：`AGENTS.md` 11.11 + `app/lib/motion/`（含 6 个单测）+ `scripts/check-motion.mjs`（4 类 API，例外按 API 列死）。
- [x] 原型删除 —— 完成（2026-12-14 用户说「commit 然后合并」后删除 `workspace/prototype-homepage.html`）
- [x] 池子行搬到 `7.3.7` —— 完成（`plan-move.mjs C106 --to done --write`）

---

## 六、需要拍板 / 已知取舍

1. **M5 的 DOM 结构**：折叠动画要让 `.body` 恒挂载并加 `.collapse` / `.collapseInner` 两层包裹（**可见元素不变**，但 DOM 里多两层 div、收起的会话行仍在 React 树里）。如果你要求「连 DOM 结构也不能动」，把 M5 从本项砍掉，其余 7 项照做；砍掉后折叠恢复成现在的瞬间显示 / 隐藏。
2. **入场重播边界**：`EmptyHero` 每次回到空会话都会重新入场一次；分组在会话列表数据回来时才淡入；`Composer` 只在页面首次挂载时入场一次。若你想换成「每次切到空会话都入场」或「只播一次」，改的是 `EmptyHero` 的挂载方式，不是 CSS —— 先按现状（组件挂载即播）做。
3. **弹簧保真度**：本项用 CSS `cubic-bezier` 近似原型的发送钮回弹；不搬 rAF 弹簧引擎（原型里需要它的三个元素都不在本次范围）。如果验收时觉得回弹不够 / 太过，改的是 `--motion-ease-press` 一个令牌，不动结构。
4. **不做的视觉改版**：预备轨、大标题、侧栏新材质 / 白色选中滑块、毛玻璃输入卡等全部留待另一个视觉项；原型文件在这项落地后会被删除（如需保留视觉依据，先把它搬进另一项的详案或另存）。
5. **全局开关的形态**：当前设计走项目现有配置入口 `lib/config`（`.env.local` 里 `STATVE_ANIMATIONS=off`，改完需重启 dev server），**不新增 UI 元素**。如果你想要的是左下角配置弹框里点开关（即时生效），需要先定持久化位置（localStorage / `~/.statve/ui.json`）与读取 / 写入接口，建议并入 C7 设置页或另立一项；本项先不做。
6. **防绕过规则已纳入本项（M8）**：`AGENTS.md` 11.11（已写入）+ `app/lib/motion/`（唯一 JS 出口 + 单测）+ `scripts/check-motion.mjs` + 新页面验收两条一起交付。若以后觉得检查脚本太紧，只能改脚本的例外清单并同步 AGENTS 11.11（人来审），不能在业务组件里绕。

---

## 七、实施记录（2026-12-14 · 分支 `feat/c106-home-motion`）

### 7.1 改了什么（逐文件）

| 文件 | 改动 |
|---|---|
| `app/globals.css` | 6 个 `--motion-*` 令牌；`rise-in` / `rise-card` / `fade-in` 三个关键帧；`html[data-motion="off"], html[...] *` 全局关闭规则（含 `scroll-behavior: auto !important`）；现有 `prefers-reduced-motion` 块补 `scroll-behavior` |
| `app/components/empty-hero/index.module.css` | `.hero` 加 `rise-in` 入场 |
| `app/components/composer/index.module.css` | `.consoleFrame` 加 `rise-card` 入场 + 聚焦 `transition`；`.consoleSend` / `.consoleStop` 加 `transition` 与 `:active` 90% 缩放（松手回弹） |
| `app/components/nameplate/nameplate.module.css` | `.brand` 加 `fade-in` |
| `app/components/session-list/session-list.module.css` | `.sidebarHead` 加 `fade-in`；`.sidebarAdd` / `.sessionItem` 加背景 / 颜色 `transition` |
| `app/components/workspace-group/index.module.css` | `.group` 加 `fade-in`（前两组错峰 80 / 120ms）；`.head` / `.iconButton` 加 `transition`；新增 `.collapse` / `.collapseInner`（`grid-template-rows: 1fr ↔ 0fr`） |
| `app/components/workspace-group/index.tsx` | 条件渲染 → 恒挂载包裹；`data-collapsed` + `inert`（React 19 原生支持） |
| `app/components/config-dialog/config-dialog.module.css` | `.entry` 加背景 / 颜色 `transition` |
| `lib/config/index.ts` | 新增 `ui.animations = env("STATVE_ANIMATIONS", "on") !== "off"` |
| `app/layout.tsx` | `<html data-motion={config.ui.animations ? undefined : "off"}>` |
| `app/lib/motion/index.ts` + `index.test.ts` | 新建唯一 JS 动效出口：`motionAllowed` / `scrollBehaviorOf` / `readMotionEnv`；6 个纯函数单测 |
| `app/components/trace-viewer/index.tsx` | `jumpToNextError` 改走 `scrollBehaviorOf(readMotionEnv())` |
| `scripts/check-motion.mjs` | 新建防绕过检查（rAF / `.animate(` / `startViewTransition(` / `behavior: "smooth"`；例外按 API 名单） |
| `AGENTS.md` | 新增 11.11 动效规则（用户在实施前要求立规则） |
| `.env.local.example` | 注释说明 `STATVE_ANIMATIONS=off` |
| `PLAN.md` | C106 入池并搬到 `7.3.1`（实施中）；交付后搬 `7.3.7` |
| `doc/plan/home-motion.md` | 本文件 |

**没改**：`app/page.tsx`、`app/page.module.css`、`app/components/ui/icons/`、任何旧颜色 / 字号 / 间距 / 圆角 / 文案 / 图标、`lib/agent/index.ts`（红线）、`package.json` / lockfile。

### 7.2 机械验证（2026-12-14 实测）

| 检查 | 结果 |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm format:check` | exit 0（先对 `app/layout.tsx`、`app/lib/motion/index.ts` 跑过 prettier） |
| `pnpm test` | **100 passed / 1 skipped（1431 passed / 2 skipped）**，含新加 `app/lib/motion/index.test.ts`（6 用例） |
| `node scripts/check-motion.mjs` | exit 0（例外 5 条：`use-input-trigger.ts` 的 rAF + `app/lib/motion/index.ts` 的 4 条） |
| `node scripts/check-icons.mjs` | exit 0 |
| `node scripts/check-plan.mjs` | exit 0（C106 在 `7.3.1`，等验收后搬 `7.3.7`） |

### 7.3 实施中确认的几点

- **React 19 的 `inert` 类型可用**（`@types/react` 有 `inert?: boolean`）；不需要 `inert=""` 之类的绕法。
- **CSS Modules 的 `animation` 关键帧名是全局的**：三个新关键帧住 `globals.css`，各模块按名字引用（沿用 `lamp` / `caret` 的既有做法）。
- **`use-input-trigger.ts:119` 的 rAF** 只量位置、不是动画；已按 API 记入 `check-motion.mjs` 的例外，不改成 helper。
- **入场 `animation-fill-mode: both`**：动画前 `opacity: 0`；`prefers-reduced-motion` / `data-motion="off"` 下 `animation: none`，元素按默认 `opacity: 1` 直接可见（已经由 `check` 与全局规则保证，无需 JS 兜底）。
- **两处 Prettier 修正**：`app/layout.tsx` 的 `<html>` 换行、`app/lib/motion/index.ts` 的一行 `matchMedia` 换行。
- **人眼验收（5.2）留给用户**（按用户 2026-12-14 约定：AI 不主动截图/开浏览器）。

### 7.4 收尾（已完成 2026-12-14）

1. 用户确认实施结果后说「commit 然后合并」。
2. 已删除 `workspace/prototype-homepage.html`；5.3 全部填写；`node scripts/plan-move.mjs C106 --to done --write` 搬到 `7.3.7`；过程日志写入 `doc/weekly-review/2026-W51/00-过程日志.md`；按分支流程 commit → `merge --no-ff` 回 `main`（未 push）。

---

## 八、二次改版（2026-12-14 晚）：侧栏白色滑块 + 玻璃输入卡 + 手写弹簧（**以本节为准**）

> 触发：首轮实施完成后用户反馈「效果一般般 没有 demo 好看」，并明确回答要 **① 侧边栏的白色滑块 ② 玻璃输入卡 ③ 弹簧动效**；**预备轨、大标题「都不要」**；弹簧选 **手写小弹簧**（不引第三方库）。本节记录第二轮的实际改动，**与 3.2 / 4.1 / 4.3 的旧方案冲突时以本节为准**。

### 8.1 改了什么（相对第七节首轮）

| 项 | 最终实现 | 文件 |
|---|---|---|
| 侧栏材质 | 新增 `--chrome #f5f5f7`、`--chrome-line`；左栏 / 侧栏 / 品牌行 / 配置入口底色换成 chrome | `app/globals.css`、`app/page.module.css`、`nameplate.module.css`、`session-list.module.css`、`config-dialog.module.css` |
| 侧栏白色滑块 | 选中从「满宽 `--feed-selected` 色带」改为**内缩 8px 的白色圆角卡片**（`.highlight`，绝对定位）；行背景透明、`z-index: 1`；`ResizeObserver` 盯分组高度 → 卡片跟着布局走；选中组收起或被「先 5 条」折掉时 `data-hidden` 淡出 | `session-list/index.tsx`、`session-row.tsx`（新增 `rowRef`）、`session-list.module.css`、`workspace-group/index.module.css`（组体去左缩进、`.showMore` 对齐） |
| 滑块弹簧 | 新建 `useSelectionPill`：x / y / w / h 四个弹簧（response 0.3 / damping 1.0），初始 snap，切会话 / 折叠展开时从当前位置继续 | `app/lib/motion/use-selection-pill.ts` |
| 玻璃输入卡 | `.consoleFrame` 改半透明（`--surface-glass`）+ `backdrop-filter: blur(24px) saturate(1.5)` + 18px 圆角 + 柔投影 + 聚焦光晕（`--ring-focus`）；`prefers-reduced-transparency` 时退回纯白去模糊；输入区 16px / min-height 52；发送钮 34 → 36px + 投影 | `app/components/composer/index.module.css`、`app/globals.css` |
| 输入卡内工作空间行 | `.wsRow` 改为轻 chip（无下划线）；`▸` 换 `FolderIcon`（走 `ui/icons`，未新增内联 svg） | `app/components/composer/index.tsx`、`index.module.css` |
| 舞台底色 | `.stage` 由纯白改为极淡的径向渐变（中心白、四周 `#f6f6f8`）—— 给玻璃卡一点可透的背景 | `app/page.module.css` |
| 发送钮真弹簧 | 新建 `useSpring`（rAF + `stepSpring`，每帧只写 DOM，不 setState）；`SubmitButton` 在 pointerdown 缩到 0.9、松手回 1（response 0.3 / damping 0.6）；删除 CSS `:active` 与 transform transition | `app/lib/motion/use-spring.ts`、`app/components/composer/index.tsx`、`index.module.css` |
| 弹簧纯物理 | `stepSpring` / `isSpringSettled` 加入 `app/lib/motion/index.ts`；新增 3 条物理测试（临界阻尼不过冲、欠阻尼过冲、settled 判定） | `app/lib/motion/index.ts` + `index.test.ts`（共 9 个用例） |
| 检查脚本 | AGENTS 11.11 的「唯一出口」从单文件放宽为**整个 `app/lib/motion/` 目录**（hook 里也有 rAF）；`check-motion.mjs` 按目录放行 | `scripts/check-motion.mjs` |

**没有做（用户明确不要）**：预备轨、大标题 / kicker / sub；顶部分段滑块仍是原型外壳，没有搬。
**仍需注意**：分组折叠仍是 **CSS `grid-template-rows` 过渡**（不是 JS 弹簧）；选中滑块靠 ResizeObserver 跟着它走。若以后要折叠也变成真弹簧高度，另开一项改，不在本次假装有。

### 8.2 React 是怎么实现的（弹簧这部分）

- **纯物理**：`stepSpring`（半隐式欧拉：`ω = 2π / response`，`k = ω²`，`c = 2·damping·ω`）放在 `app/lib/motion/index.ts`，node 可测；`useSpring` / `useSelectionPill` 只负责「什么时候跑 rAF、把值写到哪个 DOM 属性」。
- **不 setState**：每帧只写 `style.transform / width / height`（`use-spring.ts` 的 `onFrame`、`use-selection-pill.ts` 的 `paint`）—— 60fps 改 React state 会触发整棵子树重渲。
- **可打断**：`to(target)` 只改 `targetRef`，循环里每次都从「当前 state + 当前 velocity」继续走 `stepSpring`，所以连点切换会话 / 按钮中途松手/按下都不会跳；`snap(value)` 用于初始定位与「减少动效」。
- **减少动效**：每帧先查 `motionAllowed(readMotionEnv())`；关掉动效时直接 `snap(target)`（CSS 规则同时把过渡关掉）。不会出现「CSS 关了但 JS 还在动」。
- **布局跟随**：`useSelectionPill` 用 `ResizeObserver` 观察 `.sessionList` 的每个直接子分组 + `window resize`，每次渲染后也重测；初始一次 `snap` 防跳。折叠时选中组直接 `data-hidden`（opacity 0）。
- **生命周期**：两个 hook 都在卸载时 `cancelAnimationFrame`；`useSpring` 把最新 `onFrame` / `config` 放进 ref（effect 里更新），事件处理不会拿到旧回调。
- **约束**：这两个 hook 和物理都在 `app/lib/motion/` 里，满足 AGENTS 11.11 的「JS 动效唯一出口」；`check-motion.mjs` 通过（不再因为 hook 里有 rAF 报红）。

### 8.3 机械验证（2026-12-14 二次改版后）

| 检查 | 结果 |
|---|---|
| `tsc --noEmit` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm format:check` | exit 0（修了 `app/lib/motion/index.ts` 的格式） |
| `pnpm test` | **100 passed / 1 skipped（1434 passed / 2 skipped）**，`app/lib/motion/index.test.ts` 9 个用例全绿 |
| `node scripts/check-motion.mjs` | exit 0（唯一出口 `app/lib/motion/`，额外例外 `use-input-trigger.ts` 的 rAF） |
| `node scripts/check-icons.mjs` | exit 0 |
| `node scripts/check-plan.mjs` | exit 0 |
| `node scripts/check-feedback-tokens.mjs` | ❌ 2 处**主分支既有**（`config-dialog.module.css:163/493` 的 `--plate` / `--recorder`），本次未触碰；不是本项引入，留待原项处理 |

### 8.4 状态

- 实现：完成；用户说「commit 然后合并」后走收口（删原型 / 填终态 / 搬池子 / 写日志 / commit → merge）。
- 如果还要「和 demo 一模一样」：仍需用户拍板预备轨 + 大标题（目前明确不要）；另外折叠高度目前是 CSS 过渡而非 JS 弹簧（如实记录，见 8.1）。
