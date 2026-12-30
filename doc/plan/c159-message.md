# c159-message —— antd message 形态的轻提示组件（C159）

> 需求池行在 `PLAN.md`；界面原型是 `workspace/prototype-message.html`（2026-12-30 用户看过并确认：「可以 开始实施吧 就在这个分支上就行 这个分支要用到」）。
> 用户随后明确：「你只需要封装好这个组件就好了 后面的由其他会话接手」 ⇒ 本次只交付组件 + 图标 + 测试；**不挂根布局、不改任何页面、不动配置弹框里已有的旧 toast**。

## ① 需求（池子行原文）

**封装 antd message 形态的轻提示组件 `ui/message`**：静态方法 `message.success / error / warning / info / loading / open / destroy / config`；默认 3 秒自动消失、`duration: 0` 不自动关、悬停或焦点暂停、同 key 更新、`maxCount` 限制；颜色用项目语义 token，图标走项目唯一图标体系；不引入 antd。**只封装组件** —— 根布局挂载与页面接入由后续会话接手。

**术语先说清**：

- **antd**（Ant Design，常用的 React 网页组件库）；**message** 是它的「轻提示」（在页面顶部弹一条小回执，几秒后自己消失，不打断当前操作）。
- **toast**（浮在页面上方、会自己消失的提示）：配置弹框里已经有一套局部的 toast，本项不动它。
- **token**（预先定义好的设计变量，比如颜色 `--pen-model`、圆角 `--r-lg`）：组件只引用，不自己造色值。
- **ReactNode**（React 能渲染的东西：文字、元素、组件、片段）。
- **duration**（显示时长，单位秒）；**key**（一条提示的「身份证」，同一个 key 再来是更新它而不是新增）；**maxCount**（同一屏最多显示几条）。
- **z-index**（层叠顺序，数字越大越压在上面）；**aria-live**（给读屏软件的实时播报区域）。
- **jsdom**（在 Node 里模拟浏览器页面，用来跑「会动 DOM」的测试）。

## ② 依据与现状

- statve 没有安装 antd，也没有通用的轻提示组件；配置弹框里有一套局部 toast（`app/components/config-dialog/toast.tsx`，C94，带「看三段证据」、失败 8 秒、可手动关），只有配置弹框在用。本项按用户 2026-12-30 的指示**不替换、不合并**它。
- antd 源码（**5.22.4**，`E:\npm\sdesign\node_modules\antd\es\message\`）实读：
  - 默认位置与时长：`useMessage.js:21-22`（`DEFAULT_OFFSET = 8`、`DEFAULT_DURATION = 3`）；`useMessage.js:68` 里 `top` 缺省用 8。
  - 默认不显示关闭按钮：`useMessage.js:87`（`closable: false`）；顶部贴边：`useMessage.js:154`（`placement: 'top'`）。
  - 五种快捷方法：`useMessage.js:181`（`info / success / warning / error / loading`）。
  - 入参形状与返回：`interface.d.ts` 的 `ArgsProps`（`content / duration / type / onClose / icon / key / style / className / onClick`）、`TypeOpen(content, duration?, onClose?)`、`MessageType`（既可当函数调用关闭，也能 `then`）。
  - 外观：`style/index.js:52-68` —— 容器 fixed、顶部居中；卡片 `padding: contentPadding`（`9px 12px`）、白底、8px 圆角、三层阴影、14px 正文；`PurePanel.js` 按类型配图标。
  - 悬停暂停：`rc-notification` 的 `Notice.js:16-17`（`pauseOnHover` 默认 `true`），暂停按「已过时间从剩余时长里扣掉」算。
- 原型 `workspace/prototype-message.html` 已确认的取舍：
  - 几何照搬 antd：距顶 8px、白卡片、8px 圆角、三层阴影、`9px 12px` 内边距、14px 正文、图标 16px 在文字左侧；默认 3 秒自动消失、悬停暂停、默认无关闭按钮。
  - 颜色不照搬 antd 的亮色，换成项目语义 token：成功 `--pen-model`、失败 `--pen-error`、警告 `--pen-signal-ink`、信息 / 加载 `--pen-user`。
  - 图标走项目唯一图标路线（`app/components/ui/icons/index.tsx`，lucide 描边、24 网格、线宽 1.75），不引入 `@ant-design/icons`。
  - 先只做静态方法这一组；**不做** antd 的 `useMessage` 和 `ConfigProvider` 主题（本项目没有 antd 的上下文）。
- 项目约束：新组件放 `app/components/ui/<组件>/`；有单测就必须同目录、叫 `index.test.tsx`；动效只用 CSS（全站已有 `data-motion="off"` + `prefers-reduced-motion` 的全局兜底）；图标只能从 `ui/icons` 走；不动 `lib/agent/index.ts`。

## ③ 原状态格存档

无（新增项，无旧的「详细设计 / 验收」状态格可存档）。

## ④ 详细设计

### 4.1 模块与导出

新增 `app/components/ui/message/`：

| 文件 | 职责 |
|---|---|
| `store.ts` | 模块级的提示队列与计时（`openMessage` / `closeMessage` / `pauseMessage` / `resumeMessage` / `destroyMessages` / `setMessageConfig`），以及 `subscribe` 给 React 读 |
| `index.tsx` | `"use client"`；`MessageHost`（把队列画出来的出口）、`message`（静态 API）与类型导出 |
| `index.module.css` | 卡片 / 浮层 / 动画样式（只用 CSS 动画） |
| `index.test.tsx` | jsdom + 假时钟，覆盖计时 / 暂停 / 关闭 / 同 key / maxCount 等语义 |

`app/components/ui/icons/index.tsx` 新增四个 lucide 路径（v1.75.0，原样抄）：`CircleCheckIcon`（circle-check）、`CircleXIcon`（circle-x）、`InfoIcon`（info）、`LoaderCircleIcon`（loader-circle）；警告态复用已有的 `AlertTriangleIcon`。`icons/index.test.tsx` 的描边图标表同步加入。

### 4.2 对外接口（对齐 antd）

| 方法 | 行为 |
|---|---|
| `message.success / error / warning / info / loading(content, duration?, onClose?)` | `content` 可以是 ReactNode，也可以是完整的参数对象；返回 `MessageHandle` |
| `message.open(args)` | `args` 含 `content`、`type?`、`duration?`、`key?`、`icon?`、`onClose?`、`onClick?`、`className?`、`style?` |
| `message.destroy(key?)` | 传 key 只关那一条；不传全关（与 antd 一致） |
| `message.config({ top?, duration?, maxCount? })` | 改全局默认；只影响之后新开的提示 |

- `MessageHandle`：可以直接当函数调用关掉这条；也可以 `await` 它，真正移除时得到 `true`。
- **有 key 且队列里已有同 key**：原地更新内容 / 类型 / 图标 / 样式 / 时长并重新计时，不多出一条；之前的 key 仍指向同一条。
- **暂不做**（原型已说明）：`useMessage`、`ConfigProvider` 主题、`getContainer`、`prefixCls`、`rtl`、`transitionName`。`message.config` 只做 `top / duration / maxCount`。
- **语义细节**：`duration` 缺省用 `config.duration`（默认 3 秒）；`0` = 不自动关；`loading` 同样默认 3 秒，想一直挂着请显式传 `0`（和 antd 一致）。`icon: null` 表示不要图标；不传用类型图标；传别的就原样渲染。
- 对入参的判定比 antd 多一条 `!isValidElement(value)`：一个带 `content` 属性的 React 元素不会被误当成参数对象。

### 4.3 生命周期与计时

- 计时放在 `store.ts` 而不是 React 组件里：同 key 更新要重启计时，悬停 / 焦点暂停要按剩余时间续，不能被重渲染打断。
- 关闭分两拍：先标 `leaving` 播 200ms 退场动画（CSS），到点才从队列移除；**`onClose` 与 `Promise` 都在真正移除时才触发**。
- 悬停（`mouseenter/mouseleave`）与焦点（`focus/blur`，React 合成事件会从内容里冒上来）暂停：把已过时间扣掉、清掉定时器；移开按剩余时间续上，不是重新给满。
- `maxCount`：超过上限时先把最旧的（不含正在退场的）送去退场；不设 = 不限制（antd 默认也是不限制）。
- `MessageHost` 常驻渲染一个空的 `aria-live="polite"` 区域（空队列也在），每条按类型给 `role`：`error / warning` → `alert`，其余 → `status`。

### 4.4 样式

- 浮层：`position: fixed`、`top: 8px`（可被 `config.top` 覆盖）、左右 0、`z-index: 100`（压在弹框 40、菜单 / 触发菜单 60、模型选择器 80 之上）、居中、纵向 8px 间距、`pointer-events: none`（卡片自己 `auto`）。
- 卡片：白底 `--plate`、8px 圆角、三层阴影（用项目墨色调整过 alpha 的 antd 同构阴影）、`9px 12px` 内边距、14px 正文、`line-height: 1.5715`；长内容可换行（`overflow-wrap: anywhere`）。
- 图标：16px；成功 / 失败 / 警告 / 信息 / 加载分别用 `--pen-model` / `--pen-error` / `--pen-signal-ink` / `--pen-user` / `--pen-user`。
- 动效：进入 `messageEnter`（300ms，`translateY(-10px) scale(0.98)` + 透明度）、退场 `messageLeave`（200ms）、转圈 `messageSpin`（1s 线性）。全部是 CSS 动画；全局 `html[data-motion="off"]` 与系统「减少动效」会一并关掉。

### 4.5 接入边界（留给后续会话）

- 本项**不改** `app/layout.tsx`；后续会话若要使用，在根布局挂一次 `<MessageHost />`，之后任何客户端组件里 `import { message } from "@/app/components/ui/message"` 直接调即可。
- 调用前如果 `<MessageHost />` 还没挂上，消息只会躺在队列里（计时已经开始）；所以正常做法是先把出口挂好。
- 本项**不改**任何页面保存行为，也不替换 `config-dialog/toast.tsx`（C94）。

## ⑤ 验收

1. `app/components/ui/message/` 下 `index.tsx`、`store.ts`、`index.module.css`、`index.test.tsx` 齐全；导出 `MessageHost`、`message` 及类型；没有引入 antd 或新依赖。
2. 静态 API 按 4.2 工作：五种类型 + `open` 都返回可调用 / 可 `await` 的 handle；`destroy(key?)`、`config({ top, duration, maxCount })` 生效；同 key 原地更新并重新计时。
3. 计时语义按 4.3：默认 3 秒自动消失（先退场 200ms 再移除）；`duration: 0` 不自动关；悬停 / 焦点暂停且按剩余时间继续；`onClose` 只在真正移除时调用一次；`maxCount` 超限先挤最旧的。
4. 标记语义：常驻 `aria-live="polite"` 区域；`error / warning` 为 `role="alert"`，其余 `role="status"`；五种类型的默认图标都在（描边规格由 `icons` 测试守）。
5. 外观保持原型 / antd 几何（8px 圆角、9px 12px、三层阴影、顶部 8px、14px 正文），颜色用项目 token，动效纯 CSS，跟随全局关闭动效开关。
6. 单测通过；`tsc --noEmit`、改动文件的 ESLint / Prettier、`node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`、`node scripts/check-plan.mjs` 通过。
7. 明确不做：不挂根布局、不改任何页面、不动 `config-dialog/toast.tsx`、不做 `useMessage` / `ConfigProvider`、不引入 antd、不碰 `lib/agent/index.ts`。
8. 收尾：本文件补实施记录与每条验收终态；`PLAN.md` 中 C159 搬到「已交付」。

## ⑥ ⚠️ 缺什么才能定案

无。原型已由用户确认，接口、样式、范围与验收都在本文件写清。后续若要接入页面、替换 C94 的旧 toast，或要 `useMessage` / 主题，另开需求，不塞进本项。

## ⑦ 实施补记与终态（2026-12-30）

### 7.1 实际落地

- 新增 `app/components/ui/message/store.ts`：队列、订阅、计时 / 暂停 / 续时、同 key 更新、`maxCount` 挤旧、`destroy`、`config`；`resetMessageStore()` 只给测试用。
- 新增 `app/components/ui/message/index.tsx`：`MessageHost`（`useSyncExternalStore` 读队列）+ `message`（`success / error / warning / info / loading / open / destroy / config`）+ 类型。
- 新增 `app/components/ui/message/index.module.css`：antd 几何 + 项目语义色 + CSS 动效。
- 新增 `app/components/ui/message/index.test.tsx`：jsdom + 假时钟 + React 自带 `act`（不引 @testing-library），14 条。
- `app/components/ui/icons/index.tsx`：新增 `CircleCheckIcon` / `CircleXIcon` / `InfoIcon` / `LoaderCircleIcon`（lucide v1.75.0 原路径），并把「11 个图标」的旧注释改成「全站描边图标」；`icons/index.test.tsx` 的描边表同步加四个。
- 未改：`app/layout.tsx`、任何页面 / API、`config-dialog/toast.tsx`、`lib/agent/index.ts`、`package.json` / lockfile。

### 7.2 实现中确认的取舍

- **计时器放 store，不放组件**：同一条可能被同 key 更新重启计时；放组件里会被 React 重渲染 / 卸载打断。组件只负责画和把鼠标 / 焦点事件转给 store。
- **关闭先退场再移除**：`leaving` 只是标记，200ms 后才真正出队；`onClose` 与 handle 的 `await` 都在出队时兑现，保证「回调里再开一条」不会撞上半死状态。
- **`maxCount` 的挤旧也是走退场动画**：超限那一刻 DOM 里会短暂看到 `maxCount + 1` 条（最旧那条在淡出），200ms 后回到上限。单测断言了这个中间态。
- **aria-live 区域常驻**：`MessageHost` 空队列时也渲染一个空浮层，读屏软件能稳定拿到这个播报区；卡片再按类型给 `status / alert`。
- **`icon: null` 关闭图标**、自定义 `icon` 原样渲染；类型图标来自项目图标表，不引 `@ant-design/icons`。
- **已知限制（写下来，后续接手的人不用猜）**：`message.config` 不能把 `maxCount` 清回「不限制」（`undefined` 会保留旧值）；`duration` 负数 / 非数字被归一成 `0`（不自动关）；调用前必须先挂 `<MessageHost />`，否则提示只在队列里、计时照走。

### 7.3 验收终态（逐条对第 ⑤ 节）

1. **完成**：四个文件齐全；导出与 4.1 一致；未引入 antd / 新依赖。
2. **完成**：静态 API 全部落地；同 key 原位更新并重新计时；handle 可调用可 `await`（单测覆盖）。
3. **完成**：默认 3 秒、`duration: 0`、悬停暂停按剩余时间续、焦点暂停、`onClose` 仅移除时一次、`maxCount` 挤旧 —— 全部有单测。
4. **完成**：常驻 `aria-live="polite"`；`error / warning` 为 `alert`，其余 `status`；五种类型默认图标都在；图标规格由 `icons` 测试守。
5. **完成（代码层）**：几何 / 阴影 / 字号按原型与 antd 默认值；颜色用项目 token；动效只有 CSS 动画（`check-motion` 通过）。**真实浏览器观感未截图验收**（按项目默认规则，用户未要求截图），由用户在真页面看。
6. **完成**：见 7.4 的验证证据（全量 ESLint 当前被 C157/C158 在途改动里的 3 个 API 文件挡住，不是本项文件；本项改动文件 ESLint 全绿）。
7. **完成**：未改根布局、页面、旧 toast、`lib/agent/index.ts`；未装 antd。
8. **完成**：本文件已补记；C159 搬到 `PLAN.md` 的「已交付」。

### 7.4 验证证据（2026-12-30 开发机）

- `node node_modules/vitest/vitest.mjs run app/components/ui/message/index.test.tsx --pool=threads`：**1 文件 / 14 条通过**。
- `node node_modules/vitest/vitest.mjs run app/components/ui/icons/index.test.tsx app/components/ui/message/index.test.tsx --pool=threads`：**2 文件 / 45 条通过**（图标 31 + 消息 14）。
- `node node_modules/vitest/vitest.mjs run --pool=threads`：**140 文件通过、1 文件跳过；1995 条通过、2 条跳过**。
- `node node_modules/typescript/bin/tsc --noEmit`：退出码 0。
- `node node_modules/eslint/bin/eslint.js app/components/ui/message app/components/ui/icons/index.tsx app/components/ui/icons/index.test.tsx`：退出码 0。
- `node node_modules/prettier/bin/prettier.cjs --check …`（六个改动文件）：通过。
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`：通过。
- 全量 `eslint .`：实现当时有 6 个 error，全部在 **C157/C158 在途改动的** `app/api/config/models/...` 三个文件里（复杂度 / 嵌套深度），不属于本项；这些在途改动后来被其他会话修掉，2026-12-30 提交前复跑全量 `eslint .` 已通过（退出码 0）。
- `node scripts/check-plan.mjs`：池子一致 ✅（C159 只出现一次，已在 `PLAN.md` 的「已交付」）。
- **还没验的**：真实浏览器里的观感与动效（用户看页面确认）；没跑 `next build`（本项不改构建配置，类型检查 + 单测已覆盖模块加载）。

### 7.5 收尾状态

- 改动文件：`app/components/ui/message/`（新增 4 文件）、`app/components/ui/icons/index.tsx` + `index.test.tsx`、`doc/plan/c159-message.md`、`PLAN.md`（C159 行）。
- 当前分支：`feat/c157-c158-model-config-keys-delete`（用户 2026-12-30 指示就在这个分支做，不另开）。
- 提交：与 C160 同一次 `feat(ui)` commit 提交（只含本项文件：`ui/message`、本项图标改动、本详案、`PLAN.md` 的 C159 行）；**未 push**。
- C159 终态：**组件封装完成**；根布局挂载、页面接入、是否替换 C94 旧 toast —— 按用户指示留给后续会话。

### 7.6 后续接入（2026-12-30，C158 会话）

- `app/layout.tsx` 已挂一次 `<MessageHost />`；`app/components/models-removal/` 在「有会话正在运行、不能删除模型 / 供应商」时调用 `message.error(...)`。
- C159 组件本身未改；`config-dialog/toast.tsx`（C94 的三段证据 toast）仍未替换。
