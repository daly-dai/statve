# c160-select —— antd Select 形态的下拉选择框（C160）

> 需求池行在 `PLAN.md`；界面原型是 `workspace/prototype-select.html`（2026-12-30 用户看过并确认：「开始封装吧」）。
> 用户同日先选了范围：**B · 单选 + 搜索 + 分组**，外观 **跟项目现有输入框**（不是 antd 的 32px/亮蓝）。
> 沿用上一条的边界：**只交付组件本身**；把页面里的原生下拉换掉、业务接入留给后续会话。

## ① 需求（池子行原文）

**封装 antd Select 形态的下拉选择框 `ui/select`**：单选 + 输入搜索（`showSearch`）+ `options` 分组；`value/defaultValue/onChange`、`placeholder`、`disabled`、`allowClear`、`loading`、`size`、`filterOption`、`onSearch`、`optionRender/labelRender`、`notFoundContent`；外观跟项目输入框（34px / 12.5px / 6px 圆角 / 墨色聚焦），浮层照 antd（8px 圆角、白底、最多 256px 高、挂 body 防裁切、部分遮挡时自动翻上方）；键盘与读屏语义齐全；不引入 antd。**只封装组件** —— 页面替换与业务接入由后续会话接手。

用户原话：

- 2026-12-30：「我想再封装一个select下拉框组件 可以抄一下 antd的select」
- 2026-12-30 选范围：「B · 单选 + 搜索 + 分组」；外观选「跟项目现有输入框（推荐）：34px 高 / 12.5px 字 / 6px 圆角 / 灰边框 / 聚焦墨色」。
- 2026-12-30 看过 `workspace/prototype-select.html` 后：「开始封装吧」。

**术语先说清**：

- **Select**（下拉选择框）：点开后出现一列选项，点一项就选中的输入控件；**combobox** 是「可以输入 / 可以选」的输入框的读屏角色名。
- **分组**（optgroup / group）：下拉里先显示一行小号标题（例如「DeepSeek」），它下面放这一组的选项。
- **portal**（传送门）：把浮层渲染到页面最外层的 `body` 下，而不是留在原组件里面 —— 这样放在弹框 / 滚动容器里不会被 `overflow: hidden` 裁掉。
- **z-index**（层叠顺序，越大越压在上面）；**aria-***（给读屏软件读的无障碍属性）。
- **IME**（输入法编辑器）：中文输入法正在打拼音、还没选字的那段「组合」状态；这期间按回车应该只是确认候选字，不能误把当前项选掉。
- **jsdom**（在 Node 里模拟浏览器页面，用来跑「会动 DOM」的测试）；**act**（React 提供的测试工具：把状态更新 / 副作用跑完再断言）。

## ② 依据与现状

### 2.1 仓库现状

- 现在有两处原生 `<select>`（浏览器自带的那种）：
  - `app/components/models-add-dialog/builtin-fields.tsx` 的「入口」下拉（选供应商，配合 `<label htmlFor="model-entry">`）。
  - `app/components/models-pane/index.tsx` 的「默认模型」下拉 —— 已经用了 `<optgroup>` 按入口分组（`entry.name` 为组标题、`entry.models` 为选项）。
- 另有 `app/components/models-add-dialog/provider-select.tsx` 的供应商自定义下拉（带品牌图标与徽标，形状更特殊）；**本项不动它**，也不动上面两处原生下拉 —— 只把新组件放好，换不换、怎么换由后续会话决定。
- 同族组件：`ui/button`、`ui/switch`、`ui/message` 都是「照 antd 形态 + 项目 token + 不引 antd」，本项沿用同一路线。

### 2.2 从 antd Select 抄了什么（5.22.4，`E:\npm\sdesign\node_modules\antd\es\select\`）

- **形状**：白底、1px 边、6px 圆角、右侧向下小箭头；默认 32px 高 / 14px 字（`style/index.js` 的 selector 规则；`style/token.js` 的 `optionPadding`、`optionHeight`）。
- **浮层**：8px 圆角、`padding: 4px`、三层阴影、`max-height: 256px`、`listHeight = 256`（`style/dropdown.js`、`index.js`）；宽度跟触发框。
- **选项**：选中项浅底 + `font-weight: 600`、不改文字色；悬停浅底；禁用变灰、`cursor: not-allowed`；分组标题用小号浅灰（`style/dropdown.js` 的 `option-selected` / `option-active` / `option-disabled` / `group` 规则）。
- **图标**（`useIcons.js`）：默认向下箭头；`loading` 时换转圈（优先于一切）；`showSearch` 且打开时换放大镜；`allowClear` 时悬停显示圆形 ✕，并盖住箭头。
- **搜索的形态**（rc-select 14.16.4 的 `Selector/SingleSelector.js`）：输入框叠在选中文字上；没输入时显示选中项，输入了就把选中项藏起来（`visibility: hidden`）；不是浮层里多一个搜索框。
- **键盘 / 读屏**：↑↓ 移动、回车选中、Esc 关闭、点外面关闭；`role="combobox" / "listbox" / "option"`、`aria-expanded`、`aria-active-descendant`（`interface.d.ts` 的 API 形状、`useFilterOptions.js` 的过滤逻辑）。

### 2.3 和 antd 有意不同的地方（原型里写明、用户确认）

- **尺寸 / 颜色**：默认 34px 高 / 12.5px 字（small 30px / 12px / 4px 圆角），边框 `--line`、悬停 `--line-strong`、聚焦墨色外框、占位文字 `--ink-faint`；选中背景 `--feed-active`（不是 antd 亮蓝 `#e6f4ff`）。这样和配置弹框里的输入框并排一致。
- **浮层**：照 antd 几何（8px 圆角、4px 内边距、256px 上限），但阴影用项目 `--shadow-glass` 并加 1px `--line` 细边（antd 只有阴影）。
- **选项行高**：30px / 12.5px 字（跟触发框字号），不是 antd 的 32px / 14px。
- **搜索匹配的文字**：默认按**选项文字**（`label`，读不出文字时按 `searchText` / `value`）包含匹配；rc-select 对 `options` 的默认行为是按 `value` 匹配。原型确认了「按看得见的文字搜更直觉」，这里有意偏离。
- **分组标题也能被搜到**：搜索词命中组标题时整组都显示（与 rc-select 的分组过滤口径一致）。
- **图标体系**：用项目 `ui/icons`（lucide 描边、24 网格、1.75 线宽）：`ChevronDownIcon` / `SearchIcon` / `CircleXIcon` / `LoaderCircleIcon`；没有新增图标，也不引 `@ant-design/icons`。
- **清除按钮可键盘到达**：聚焦时它可见、可 Tab 到达、回车清空（antd 的清除是鼠标点击的 span）；其余时机与 antd 一致（悬停 / 打开 / 聚焦才出现）。

### 2.4 项目约束

- 组件放 `app/components/ui/select/`；有单测就同目录、叫 `index.test.tsx`；动效只用 CSS（全站 `html[data-motion="off"]` / `prefers-reduced-motion` 会关掉）；图标只能走 `ui/icons`；`app/**/*.tsx` 单文件 ≤ 500 行、函数复杂度 ≤ 20（`.ts` ≤ 15）；不动 `lib/agent/index.ts`。

## ③ 原状态格存档

无（新增项）。

## ④ 详细设计

### 4.1 模块与文件

| 文件 | 职责 |
|---|---|
| `index.tsx` | `"use client"`；`Select` 组件本体（事件、受控值、浮层开关、把各部分拼起来）；导出类型 |
| `types.ts` | 对外类型：`SelectProps`、`SelectOption`、`SelectOptionGroup`、`SelectOptionInput`、`SelectValue`、`SelectLabelRender`、`SelectOptionRender`、`SelectFilterOption` |
| `options.ts` | 纯函数：选项分组归一化、搜索过滤、扁平化、可见 index 编号、默认高亮 / 上下移动 |
| `derive.ts` | 纯函数：受控值合并、找选中项、算当前高亮、显示内容、空态文案、是否可清除 |
| `keyboard.ts` | 键盘规则：↑↓ / 回车 / 空格 / Esc / Tab；IME 期间回车不触发；根节点兜底 Esc / Tab |
| `dropdown.tsx` | 浮层（listbox / group / option / 空态）的画法 |
| `use-dropdown-position.ts` | 浮层的 fixed 坐标：按触发框 `getBoundingClientRect()` 算，随 resize / 滚动更新，空间不够翻上方 |
| `index.module.css` | 触发框 / 浮层 / 选项 / 图标 / 动效样式 |
| `index.test.tsx` | jsdom + React 自带 `act`，17 条交互测试 |

### 4.2 对外接口

| 参数 | 默认 | 说明 |
|---|---|---|
| `options` | 必填 | 平铺项 `{label, value, disabled?, searchText?}` 或分组 `{label, options, searchText?}`，可以混写 |
| `value` / `defaultValue` | — | 受控 / 非受控；`value={null}` 表示明确没选 |
| `onChange(value, option)` | — | 选中时回调新值与选项对象；清空时 `(undefined, undefined)` |
| `placeholder` | `"请选择"` | 没选时显示 |
| `disabled` | `false` | 禁用：不能打开、不能改值；禁用时自动收起浮层 |
| `allowClear` | `false` | 有值时悬停 / 打开 / 聚焦显示圆形 ✕ |
| `loading` | `false` | 右侧换转圈；不影响选择能力 |
| `showSearch` | `false` | 触发框内可输入过滤；打开时箭头换放大镜 |
| `onSearch(search)` | — | 搜索词变化时回调（远程搜索可用） |
| `filterOption` | 默认按选项文字 | `false` 不过滤；函数 `(input, option) => boolean` 自己判断 |
| `labelRender` / `optionRender` | — | 选中项 / 下拉项的自定义画法 |
| `notFoundContent` | — | 空态文案；不传时：加载中「加载中…」> 有搜索词「没有匹配的选项」> 否则「暂无选项」 |
| `size` | `"default"` | `default` = 34px / 12.5px；`small` = 30px / 12px / 4px 圆角（对齐「默认模型」那一行） |
| `id` | `useId()` | 落在内部输入框上，配合外部 `<label htmlFor>` |
| `aria-label` | — | 给读屏软件的名字（没有外部 label 时传它） |
| `className` / `style` | — | 挂在外层容器上 |

**不做的**：多选、`mode="multiple" / "tags"`、虚拟滚动、`<Select.Option>` / `<Select.OptGroup>` 子元素写法、表单校验状态色、`labelInValue`、`prefix`、`status`、`getPopupContainer` 等。都留给真有需求时再加。

### 4.3 受控 / 非受控（关键取舍）

- 采用 antd 同款的「合并值」：`value` 有值就用它；`value` 为 `undefined` 时用内部值（初始 `defaultValue`）。`value={null}` 明确当作「没选」。
- **无论受控与否，选中 / 清空都把内部镜像同步到最新值**。原因：常见的受控写法是 `const [value, setValue] = useState<string>(); <Select value={value} onChange={setValue}/>` —— 一开始 `value` 是 `undefined`，选一次后变成受控；点清除时 `onChange(undefined)` → 父组件 `value` 又变回 `undefined`，这时合并值会落到内部镜像。如果不镜像，内部还留着上次选中的值，画面就清不掉。**单测专门守着这个场景。**
- 受控时父组件不更新 `value`，画面就不变（只回调）；这就是受控的意思。

### 4.4 行为规则

- **打开 / 关闭**：点触发框打开；再点触发框（箭头 / 空白处）关闭；点搜索输入框本身（已打开时）保持打开，因为那是要去输入；点页面别处关闭；Esc / Tab 关闭；选中一项后关闭并把焦点还给输入框。
- **搜索**：`showSearch` 时输入框叠在选中文字上；输入内容后隐藏选中文字、显示输入；关闭时清空搜索词并恢复显示选中项。默认按选项文字（`label` / `searchText`）不区分大小写包含匹配；命中分组标题时整组显示；`filterOption: false` 不过滤；函数型按调用方判断。输入时 `onSearch` 收到原始输入。关闭时不额外调 `onSearch("")`。
- **键盘**：关着时 ↑ / ↓ / 回车（空格仅非搜索模式）打开并高亮；打开时 ↑↓ 在可用项间移动、跳过禁用项、到两端绕回；回车选中当前高亮项；Esc 关闭并 `stopPropagation()`（避免把外层弹框也关掉）；Tab 关闭但不拦默认行为（让焦点正常走开）。中文输入法组合期间（`isComposing` / `compositionstart` 之后）回车不选中。
- **清除**：`allowClear` + 有值 + 未禁用才出现；点击回 `onChange(undefined, undefined)`；不强制关闭已经打开的浮层；焦点回到输入框。
- **禁用**：输入框 `disabled`；点击不开；清除按钮不渲染；`disabled` 变 `true` 时自动收起已打开的浮层。
- **加载**：只换右侧图标为转圈；已有选项照常显示、可选；空列表时默认文案「加载中…」。
- **选中项找不到**：受控值不在当前 `options` 里时，当作没选显示 `placeholder`（不擅自清空调用方的值）。
- **长文字**：触发框与选项都单行省略（`text-overflow: ellipsis`），选中项 `title` 挂纯文字 label。

### 4.5 浮层定位与层级

- 浮层 `createPortal` 到 `document.body`；`position: fixed`；`z-index: 90` —— 在弹框（40）、菜单 / 触发菜单（60）、模型选择器（80）之上，轻提示（100）之下。
- 坐标：`left = rect.left`、`width = rect.width`；下方空间 ≥ 160px 就往下（`top = rect.bottom + 4`），否则若上方更宽裕就翻到上方（`bottom = innerHeight - rect.top + 4`）；`maxHeight = clamp(可用空间, 96, 256)`。
- 打开期间监听 `resize` 与所有滚动（`scroll` capture）更新坐标；关闭时清掉坐标，下次打开不会闪到旧位置。
- 悬浮层内部 `overflow-y: auto`、`overscroll-behavior: contain`；滚动条拖动不会让输入框失焦（关闭判断只看 `pointerdown` 是否落在触发框 / 浮层之外）。

### 4.6 无障碍语义

- 输入框：`role="combobox"`、`aria-haspopup="listbox"`、`aria-expanded`、`aria-controls`（打开时指向 listbox）、`aria-activedescendant`（打开且有高亮时指向可见选项的 id）、`aria-label`（调用方传）；`id` 供外部 `<label htmlFor>`。
- 浮层：`role="listbox"`；分组 `role="group" aria-labelledby` 指向组标题；选项 `role="option"`、`aria-selected`、`aria-disabled`；禁用项不参与键盘高亮。
- 清除按钮是真 `<button type="button" aria-label="清除选择">`，可用键盘 Tab / 回车；浮层打开时焦点留在输入框上，选项 `onMouseDown` 阻止默认，避免点选项时输入框失焦。

### 4.7 样式要点

- 触发框：同项目输入框 —— 高 34（small 30）、字号 12.5（small 12）、`--r` 6px 圆角（small 4px）、`1px solid var(--line)`、悬停 `--line-strong`、打开 / 聚焦 `1px solid var(--ink)` + `outline: 2px solid var(--ink)`（`outline-offset: 1px`）；禁用底色 `--recorder`、`cursor: not-allowed`。
- 浮层：白底 `--plate`、`1px solid var(--line)`、8px 圆角、`padding: 4px`、`--shadow-glass`；打开时 CSS `selectDropIn`（120ms，从上方 -4px 淡入；翻到上方时 `selectDropInUp` 从下方 +4px）。
- 选项：`min-height: 30px`、`padding: 5px 9px`、4px 圆角、12.5px 字；悬停 `--feed-hover`，选中 `--feed-active` + 500 字重；禁用 `--ink-faint`、`not-allowed`；分组标题 11px `--ink-faint`。
- 图标尺寸：箭头 / 放大镜 / 转圈 12px，清除 14px；颜色 `--ink-faint`，悬浮 / 聚焦时清除 `--ink-mid`；转圈 1s 线性。
- 动效只有 CSS；全局「关闭动效」开关自动生效。

### 4.8 接入边界（留给后续会话）

- 本项**不改** `app/components/models-add-dialog/builtin-fields.tsx`、`app/components/models-pane/index.tsx`（两处原生下拉）、`provider-select.tsx`、任何 API / 服务端、`lib/agent/index.ts`。
- 后续把原生 `<select>` 换成 `<Select>` 时注意：
  - 「入口」原来的 `onChange={e => onProvider(e.target.value)}` 改成 `onChange={(next) => onProvider(String(next))}`；`<label htmlFor="model-entry">` 的 `id` 传给 `Select` 的 `id`。
  - 「默认模型」原来的 `<optgroup>` 直接映射为 `options` 分组（`entry.name` → 组 `label`，`entry.models` → 子 `options`；value 保持 `entry.key::model.id` 形式）；`aria-label="默认模型"` 继续传；小号用 `size="small"`；`disabled` 继续传 `busy || !data || data.configured.length === 0`。
  - 「未设置默认模型」是原来没有选中值时显示的 `<option value="">`；换成 `Select` 后用 `placeholder="未设置默认模型"` + `value` 为 `null/undefined` 即可，不要再造一个空值选项。

## ⑤ 验收

1. `app/components/ui/select/` 下文件齐全；导出 `Select` 与类型；**未引入 antd**、未新增依赖、未新增图标。
2. 接口按 4.2 工作：`options` 支持平铺 / 分组 / 混写；`value/defaultValue/onChange` 受控与非受控都对；`value={null}` / 清除回 `undefined`；`placeholder/disabled/allowClear/loading/showSearch/size/id/aria-label/className/style` 都生效。
3. 搜索：`showSearch` 打开时可输入过滤（不区分大小写、`label` / `searchText`）；分组标题命中整组显示；`filterOption=false` 不过滤；函数型收到原始输入与选项；`onSearch` 收到每次输入；无匹配显示空态（默认「没有匹配的选项」）；`loading` 空列表显示「加载中…」；`notFoundContent` 优先。
4. 键盘：↑↓ 移动并跳过禁用项、到两端绕回；回车选中；Esc 关闭且不冒泡到外层（用 document keydown 的测试守住）；Tab 关闭；中文输入法组合期间回车不选中。
5. 浮层：挂 body；打开时 `role=listbox` / `option` / `group` 语义与 `aria-expanded` / `aria-activedescendant` 正确；空间不够翻到上方；点外面关闭；点搜索框保持打开。
6. 清除按钮 `aria-label="清除选择"`，点击回 `undefined` 并显示 placeholder；受控的「先选再清」也回到 placeholder。
7. `disabled`：输入框禁用、点击不开、没有清除按钮、浮层自动收起；`loading` 时图标换成转圈。
8. 样式按 4.7：触发框跟项目输入框（34 / 30px、12.5 / 12px、6 / 4px、`--line` / 墨色聚焦），浮层 8px 圆角 + `--shadow-glass` + 1px 细边，选中 `--feed-active`，动效纯 CSS；`check-motion` / `check-icons` 通过。
9. 单测通过；`tsc --noEmit`、本项文件的 ESLint / Prettier、`check-*` 脚本通过。
10. 明确不做：不改任何页面 / 两处原生下拉 / `provider-select` / 后端 / `lib/agent/index.ts`；不做多选 / tags / 虚拟滚动 / children 写法 / 表单校验态 / labelInValue。
11. 收尾：本文件补实施记录与每条终态；`PLAN.md` 中 C160 搬到「已交付」。

## ⑥ ⚠️ 缺什么才能定案

无。原型已由用户确认，范围、接口、样式、验收都在本文件写清。后续若要换掉页面里的原生下拉、替换 `provider-select`，或要更多模式（多选 / 远程搜索 / 虚拟滚动），另开需求，不塞进本项。

## ⑦ 实施补记与终态（2026-12-30）

### 7.1 实际落地

- 新增 `app/components/ui/select/`：`index.tsx`、`types.ts`、`options.ts`、`derive.ts`、`keyboard.ts`、`dropdown.tsx`、`use-dropdown-position.ts`、`index.module.css`、`index.test.tsx`（17 条）。
- 复用现有图标（`ChevronDownIcon` / `SearchIcon` / `CircleXIcon` / `LoaderCircleIcon`），没有改 `ui/icons`。
- 未改：`app/components/models-add-dialog/builtin-fields.tsx`、`app/components/models-pane/index.tsx`、`provider-select.tsx`、任何 API / 服务端、`lib/agent/index.ts`、`package.json` / lockfile。**没有新建新的根布局挂载**（Select 是普通组件，不需要常驻出口）。

### 7.2 实现中确认的取舍

- **内部值始终镜像**（见 4.3）：单测「受控的常见写法：value 由父状态提供，先选再清也能回到 placeholder」守着。
- **拆文件而不是一个大组件**：第一版 527 行、`Select` 复杂度 45、`handleInputKeyDown` 复杂度 21，超过 ESLint 的上限；拆出 `dropdown` / `keyboard` / `derive` / `use-dropdown-position` 后全部通过（`index.tsx` 约 370 行）。这既是机器门禁，也让「键位 / 坐标 / 显示计算 / 画法」分开读。
- **Esc / Tab 由根节点兜底**：焦点在清除按钮上时也能关闭；输入框里的 Esc 会 `stopPropagation()`，单测确认 document 上的 keydown 收不到（弹框不会跟着关）。
- **`isComposing` 与 composition 事件双重判断**：单测通过 `compositionstart` → 回车 → `compositionend` → 回车，确认组合期间不选中、结束后才选中。
- **`disabled` 切换自动收起浮层**：用 `useEffect`；ESLint 的 `react-hooks/set-state-in-effect` 被显式带理由豁免一行（外部状态变化导致浮层必须收）。
- **搜索过滤口径**：默认按选项文字（`label` / 读不出时 `searchText` / `value`）而不是 rc-select 的默认 `value`；分组标题命中整组显示。这是原型确认过的有意差异，已写在 2.3。
- **浮层翻上方的阈值**：下方空间 < 160px 且上方更宽裕才翻，避免短列表因「放不下 256」而被无谓上翻；`maxHeight` 夹在 96–256px。
- **已知限制**：`select` 的 `value` 传入一个不在 `options` 里的值时，画面显示 placeholder（不自动清掉调用方的值）；关闭时不会额外调用 `onSearch("")`；不做受控的 `open`（没有 `open`/`onOpenChange` 属性）。

### 7.3 验收终态（逐条对第 ⑤ 节）

1. **完成**：文件齐全；只导出 `Select` 与类型；未引 antd / 新依赖 / 新图标。
2. **完成**：见 4.2 与 17 条单测（基础渲染、受控 / 非受控、清除、禁用、loading、大小、id / aria-label、自定义渲染）。
3. **完成**：搜索相关单测覆盖 `showSearch` 直接打字、`onSearch`、无匹配空态、分组标题、`filterOption=false`、函数型 `filterOption`、`searchText`。
4. **完成**：↑↓ 跳过禁用项并选中、打开默认高亮已选项、空选项回车不选、Esc 不冒泡、Tab 关闭、IME 组合期间回车不选 —— 都有单测。
5. **完成**：挂 body、翻上方 + 坐标断言；`role` / `aria-*` 断言；点外面关、点搜索框保持开头。
6. **完成**：清除按钮回 `undefined`、显示 placeholder；受控「先选再清」有专门单测。
7. **完成**：禁用 / 清除按钮不渲染 / 点击不开；loading 图标路径断言。
8. **完成（代码层）**：样式按 4.7 落地，`check-motion` / `check-icons` / Prettier 通过。**真实浏览器观感未截图验收**（按项目默认规则，用户未要求截图），由用户看页面确认。
9. **完成**：见 7.4。
10. **完成**：未改页面 / 原生下拉 / provider-select / 后端 / 红线文件；未做多选 / tags / 虚拟滚动 / children 写法 / 校验态 / labelInValue。
11. **完成**：本文件已补记；C160 搬到 `PLAN.md` 的「已交付」。

### 7.4 验证证据（2026-12-30 开发机）

- `node node_modules/vitest/vitest.mjs run app/components/ui/select/index.test.tsx --pool=threads`：**1 文件 / 17 条通过**。
- `node node_modules/typescript/bin/tsc --noEmit`：退出码 0。
- `node node_modules/eslint/bin/eslint.js app/components/ui/select`：退出码 0。
- `node node_modules/prettier/bin/prettier.cjs --check app/components/ui/select`：通过。
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`：通过。
- **全量单测**：带上本项测试时连跑 4 次（3 次 `--pool=threads` + 1 次默认池），每次都有 1–2 条 5 秒超时 —— `lib/mcp/event-log/index.test.ts` 的滚动用例、`app/api/repos/_lib/git/index.test.ts` 的增量与 `getHeadCommit`；这两个文件单独跑都通过（5/5、9/9），且**把本项测试文件排除后**的 `--pool=threads` 全量是 **143 文件 / 2015 passed / 2 skipped，全绿**。看下来是仓库在 145 个测试文件并行时「不少用例落在 5 秒超时线附近」的余量问题（当时其他会话也在改仓库），不是 Select 逻辑失败；本项 17/17 稳定通过。没有在本项里改无关测试，记录供后续单独处理。
- `node scripts/check-plan.mjs`：池子一致 ✅（C160 只出现一次且已在「已交付」）。
- **还没验的**：真实浏览器里的观感与动效（用户看页面）；没有把组件接进任何页面；没跑 `next build`（本项不改构建配置，类型检查 + 单测已覆盖模块加载）。

### 7.5 收尾状态

- 改动文件：`app/components/ui/select/`（新增 9 文件）、`doc/plan/c160-select.md`、`PLAN.md`（C160 行）。未动图标文件、页面、API、红线文件。
- 当前分支：`feat/c157-c158-model-config-keys-delete`（沿用用户 2026-12-30 的「就在这个分支上」指示）。
- 提交：与 C159 同一次 `feat(ui)` commit 提交（只含本项文件：`ui/select`、本详案、`PLAN.md` 的 C160 行）；**未 push**。
- C160 终态：**组件封装完成**；替换两处原生下拉、替换 `provider-select`、任何业务接入留给后续会话。

### 7.6 后续接入（2026-12-30，C158 会话）

- 已替换 `app/components/models-pane/index.tsx` 的「默认模型」原生 `<select>`：`Select` + `size="small"` + 按供应商分组的 `options`，placeholder 为「未设置默认模型」。
- 已替换 `app/components/models-add-dialog/builtin-fields.tsx` 的「入口」原生 `<select>`（`id="model-entry"` 继续配合 `<label htmlFor>`）。
- `provider-select.tsx`（品牌图标 / 提示的供应商自定义下拉）经 Owner 确认**暂不替换**。
- 两处接入后全量闸门（第二轮）：`tsc --noEmit` exit 0、全量 ESLint exit 0、全量单测 **145 文件：144 passed / 1 skipped；2039 条：2037 passed / 2 skipped**、`check-icons` / `check-motion` / `check-plan` 通过。
