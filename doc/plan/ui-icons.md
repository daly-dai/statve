# doc/plan/ui-icons —— 图标治理（C63）

> 池子行原文照搬（2026-11-18 用户定「方案 B」）：
> **图标治理**：把 `app/` 下 13 个内联 `<svg>` 收进 `app/components/ui/icons/`，规格统一为 24 网格 / stroke 1.75 / `currentColor` / 圆角端点；缺的图标**按需从 lucide 抄路径**（ISC 许可，注释署名），**不装依赖**。

**状态**：**已定案（2026-12-14）**，可开工。三个待拍板已拍（§六）；lucide 1.75.0 实际包已下载核实（§四.5）。

---

## 一、需求（人话）

现在图标不齐，看起来像「缺」，其实一半是「每张图都长在它自己的坐标系里」。

实测（2026-11-18，`app/` 全扫）：

| 维度 | 现状 |
|---|---|
| 数量 | **13 个** 内联 `<svg>`，散在 **8 个文件** |
| viewBox（画布坐标系） | **6 种**：24×24（4 个）· 16×16（2）· 14×14（1）· 13×13（1）· 12×12（2）· 10×10（2） |
| 描边粗细（stroke-width） | **9 种**：1.2 / 1.3 / 1.4 / 1.5 / 1.6 / 1.7 / 1.8 / 2，外加一个纯填充矩形（无描边） |

⇒ 每个图标单独看都没错，并排放在同一条工具栏上就散了。**目标不是"加更多图标"，是"先让已有的看起来是同一套"**。

## 二、依据（一手）

**① 我们自己的清单**（逐个，含现状规格；**2026-12-14 复核：13 个 svg 的位置与规格已逐个读代码确认**）：

| # | 文件:行 | 是什么 | 现在 | lucide 1.75.0 对应 |
|---|---|---|---|---|
| 1 | `app/components/approval-dialog/index.tsx:84` | 审批弹框的警告三角 | 24 网格 / sw 2 | **`triangle-alert`** |
| 2 | `app/components/composer/index.tsx:194` | 停止按钮的实心方块 | 10 网格 / 纯 `rect` 填充 | **`square`**（但我们要保持填充，见 §四） |
| 3 | `app/components/composer/index.tsx:209` | 发送（向上箭头） | 16 网格 / sw 1.8 | **`arrow-up`** |
| 4 | `app/components/directory-browser/index.tsx:110` | **路径输入框的铅笔（编辑）** | 13 网格 / sw 1.2 | **`pencil`** |
| 5 | `app/components/directory-browser/index.tsx:203` | 目录行的右向箭头 | 12 网格 / sw 1.3 | **`chevron-right`** |
| 6 | `app/components/directory-browser/index.tsx:292` | 文件夹 | 16 网格 / sw 1.2 | **`folder`** |
| 7 | `app/components/session-list/index.tsx:207` | 新增工作空间（文件夹+加号） | 24 网格 / sw 1.6 | **`folder-plus`** |
| 8 | `app/components/transcript/answer-actions.tsx:50` | 复制 / 已复制（同一个 svg 两态） | 24 网格 / sw 1.8 | **`copy`** / **`check`** |
| 9 | `app/components/transcript/process-group.tsx:115` | 过程组头的展开箭头 | 12 网格 / sw 1.6 | **`chevron-down`** |
| 10 | `app/components/workspace-group/index.tsx:131` | 组头折叠箭头（两态靠旋转） | **10 网格** / sw 1.4 | **`chevron-down`**（与 #9 共用） |
| 11 | `app/components/workspace-group/index.tsx:225` | 新建会话的加号 | 24 网格 / sw 1.7 | **`plus`** |
| 12 | `app/components/context-meter/index.tsx:137` | 上下文占用圆环 | **14 网格 / 两个 circle** | **例外**：数据可视化，不是图标 |
| 13 | `app/components/nameplate/index.tsx:31` | 品牌「笔迹」标记 `PenMark` | 24 网格 / sw 1.5 | **例外**：品牌 logo，不是操作符 |

> ⚠️ **2026-12-14 更正三处旧描述**（数量与网格/线宽都对，是"是什么"写串了）：
> - 旧写「面包屑分隔箭头 13 网格 / sw 1.2」→ 实际是 **#4 路径输入框的铅笔**；面包屑分隔是字符 `›`，**不是 svg**。
> - 旧写「盘符 16 网格 / sw 1.2」→ **盘符图标不存在**（`DriveBar` 只渲染盘符文字）；16 网格那支是 **#6 文件夹**。
> - 旧写「文件夹 12 网格 / sw 1.3」→ 12 网格那支是 **#5 目录行右箭头**。
> - 实测口径：`grep -rn "<svg" app --include=*.tsx` = **13 处**，`.ts/.js/.jsx/.mjs` 里 0 处，`dangerouslySetInnerHTML` 0 处。

**② 主参考怎么做**：pi-web **不装图标库**，自己写了四个文件 —— `components/SidebarIcons.tsx`（7,992 B）、`FileIcons.tsx`（3,310 B）、`ProviderIcon.tsx`（3,398 B）、`ThinkingIcon.tsx`（772 B）。按领域分文件、手写。pi 本体是 TUI（终端界面），用不到图标。

**③ 取材来源（lucide）**：`lucide-react@1.75.0` —— 许可 **ISC**（宽松：可商用、可再分发，保留版权声明）；peerDeps `react ^16.5.1 || ^17 || ^18 || ^19`（我们 React **19.2.8**、Next **16.3.0** 都在范围内）。它的规格是 **24 网格 / stroke 2 / 圆角端点 / `currentColor`**，和我们现有的大多数已经很像 —— 所以我们**抄它的路径**（ISC 允许，注释里署名），**但不装依赖**。

**为什么是 B（抄路径）而不是 A（装依赖）**：

| | B（本方案） | A（装 lucide-react） |
|---|---|---|
| 依赖 | 0 | +1 |
| 「不齐」什么时候消失 | 收编时一次修好 | 同样一次修好 |
| 和主参考的关系 | 同构（pi-web 也手写） | 分道，需要单独理由 |
| 以后想换 A | 改一个文件（`ui/icons/index.tsx`） | —— |
| 成本 | 手工统一 11 个（半天量级） | 装包 + 同样要改 11 处引用 |

⇒ B 不堵死 A。这是关键：**先集中，再决定要不要库**。

## 三、详细设计 · 规格（动工前要拍板的都标了 ⚠️）

```
24 × 24 网格
fill="none" · stroke="currentColor"
stroke-width: 1.75        ✅ 2026-12-14 拍板（lucide 原版是 2；我们取 1.75 —— 比现在的 1.6 略实、改完不变重）
stroke-linecap / linejoin: round
尺寸靠 width/height 覆盖（**不再用网格本身表达大小**）
```

**四条硬约束**：

1. **图标不进无障碍树**：每个图标组件默认 `aria-hidden="true"`，语义由按钮的 `aria-label` 承载。现在 13 个里只有 2 个带了 label，其余靠外层按钮 —— 收编时把这条变成默认，不再每个地方各写一次。
2. **大小与网格分离**：网格只有 24 一种，20px 的图标就是同一个组件加 `width={20}`。现在「10 网格的箭头」和「24 网格的箭头」是两份不同的东西，收编后只有一份。
3. **例外要列名，不许口头豁免**：见下面的例外清单。
4. ~~**本次不新增功能图标**：只收编现有 11 个。想加新图标另开一行，避免"顺手扩范围"。~~ **⚠️ 2026-12-14 用户改口**：「放在 c63 里面吧 一次性做完，再开新的 plan 浪费时间」+「我还是喜欢甲方案」⇒ **范围扩到"过程行首的类别标记"**：`tool-row` 那 9 个汉字（读/搜/写/令/取/问/计/技/·）与 `reasoning-row` 的「思考」一起换成图标（**甲 = 图标替代汉字**）。新增 10 个图标见 §四.5 下半。

## 四、详细设计 · 迁移清单（13 → 11 进库 + 2 例外）

| 现处 | 归到 | 备注 |
|---|---|---|
| 审批弹框警告三角 | `<AlertTriangleIcon />` | 同形（lucide `triangle-alert`） |
| 目录浏览 · 路径输入框的铅笔 | `<PencilIcon />` | 13 网格 → 24（lucide `pencil`） |
| 目录浏览 · 目录行右箭头 | `<ChevronRightIcon />` | 12 网格 → 24（lucide `chevron-right`） |
| 目录浏览 · 文件夹 | `<FolderIcon />` | 16 网格 → 24（lucide `folder`） |
| 会话列表 · 新增工作空间 | `<FolderPlusIcon />` | lucide `folder-plus` |
| 转录稿 · 过程组头箭头 | `<ChevronDownIcon />` | 展开/收起靠 CSS `rotate(180deg)`，**不换两个图标**（lucide `chevron-down`） |
| 转录稿 · 复制 | `<CopyIcon />` / `<CheckIcon />` | 成功态换图标，不是给同一个图标换色（lucide `copy` / `check`） |
| 工作组头 · 折叠箭头 | `<ChevronDownIcon />` | 10 网格 → 24，与上面**共用同一个组件** |
| 工作组头 · 加号 | `<PlusIcon />` | 与 `FolderPlus` 区分：一个是「新建会话」，一个是「新建工作空间」（lucide `plus`） |
| 发送 | `<ArrowUpIcon />` | 16 网格 → 24（lucide `arrow-up`） |
| 停止 | `<StopIcon />` | **填充型**（lucide `square` 是描边；我们**保持实心**，见 §四.5 的二次拍板） |

**两处不进库（要在代码里写明原因）**：

| 留在原地 | 为什么 |
|---|---|
| `app/components/context-meter` 的圆环 | 它不是图标，是**数据可视化**（`strokeDasharray` 按百分比画） |
| `app/components/nameplate` 的 `PenMark` | 它是**品牌标记（logo）**，属于「身份」不属于「操作符」；logo 跟图标混在一起，以后每次调整图标规格都会牵连品牌 |

### 四.5 lucide 路径（**2026-12-14 按实际包核实**，实现时逐字照抄）

**取材方式**：`npm pack lucide-static@1.75.0` 下来解包（**0 依赖**，包内 `package/icons/*.svg` 共 **2403** 个；不装进仓库，也不进 `package.json`）。下面 11 个名字都在这份包里**逐文件确认存在**，路径是文件原文（只去了外层 `<svg>` 包装）。

| 组件 | lucide 名 | 路径（逐字） |
|---|---|---|
| `AlertTriangleIcon` | `triangle-alert` | `<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" />` |
| `PencilIcon` | `pencil` | `<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /><path d="m15 5 4 4" />` |
| `ChevronRightIcon` | `chevron-right` | `<path d="m9 18 6-6-6-6" />` |
| `FolderIcon` | `folder` | `<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />` |
| `FolderPlusIcon` | `folder-plus` | `<path d="M12 10v6" /><path d="M9 13h6" /><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />` |
| `CopyIcon` | `copy` | `<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />` |
| `CheckIcon` | `check` | `<path d="M20 6 9 17l-5-5" />` |
| `ChevronDownIcon` | `chevron-down` | `<path d="m6 9 6 6 6-6" />` |
| `PlusIcon` | `plus` | `<path d="M5 12h14" /><path d="M12 5v14" />` |
| `ArrowUpIcon` | `arrow-up` | `<path d="m5 12 7-7 7 7" /><path d="M12 19V5" />` |
| `StopIcon` | `square`（**只借形状，不改填充**） | 原文是 `<rect width="18" height="18" x="3" y="3" rx="2" />`（描边）。我们**保持实心**，并且**占满 24 网格**：`<rect width="24" height="24" rx="3.6" fill="currentColor" stroke="none" />`。⚠️ **12×12 居中是量错了**：原来那支是 10 网格里占满 10×10 / rx1.5、渲染 10px；24 网格占满渲染 10px ⇒ 仍是 10×10、圆角 1.5，**逐像素一致**。若按 12×12 居中写，渲染出来只有 5px（小一半） |

> **ISC 署名块**（照抄进 `ui/icons/index.tsx` 顶部）：
> `取自 lucide v1.75.0（ISC，Copyright (c) 2021 Lucide Contributors）—— 只抄了路径，没有装依赖。`
> ⚠️ 路径里的 `m21.73 18-8-14…` 这种**小写命令 + 省略空格**是官方原文，**不要为了好看重排**（重排容易改错数字）。

### 四.6 过程行首标记的 10 个图标（2026-12-14 扩范围，**甲方案**，路径同样取自实际包）

| 组件 | lucide 名 | 用在哪 |
|---|---|---|
| `BookOpenIcon` | `book-open` | `read`（读文件） |
| `SearchIcon` | `search` | `search`（搜内容） |
| `FilePenIcon` | `file-pen` | `write`（写/改文件） |
| `TerminalIcon` | `terminal` | `command`（bash 等） |
| `GlobeIcon` | `globe` | `fetch`（联网取） |
| `MessageCircleQuestionIcon` | `message-circle-question` | `ask`（反问用户） |
| `ListChecksIcon` | `list-checks` | `plan`（待办/计划） |
| `SparklesIcon` | `sparkles` | `skill`（技能） |
| `DotIcon` | `dot` | `other`（没归类，不是"没图标"） |
| `LightbulbIcon` | `lightbulb` | 「思考」行（`reasoning-row`） |

- **路径不在本文件重复**（体积大且容易抄错第二遍）：实现里已逐条照包内文件写入 `ui/icons/index.tsx`，名字与包内文件名一一对应；核对命令见 `AGENTS.md` 11.10。
- **无障碍**：`reasoning-row` 的「思考」两个字被灯泡替代后，旁边补了一个 `sr-only` 的「思考」——**屏幕阅读器读到的仍是词，不是图形**；工具行首的图标 `aria-hidden`，语义由同一行的**工具真名**承载。

## 五、验收（都能一次跑出来）

1. **机器判据**：`grep -rn "<svg" app --include=*.tsx` 在下面这份**例外清单**之外命中 = **0**（由 `scripts/check-icons.mjs` 判，脚本里把清单写成常量，不靠人记）：
   - `app/components/ui/icons/`（新家）
   - `app/components/context-meter/index.tsx`（数据可视化圆环，**留原地**）
   - `app/components/nameplate/index.tsx`（`PenMark` **品牌 logo**，留原地）
2. **规格判据**：`ui/icons/index.tsx` 内每个图标 `viewBox="0 0 24 24"`、`strokeWidth={1.75}`（或统一在容器上给）、`stroke="currentColor"`、`linecap/linejoin=round`；一条正则能查。
3. **同族检查（人眼）**：1440 宽下四处截图并排看 —— 工具栏（发送/停止/圆环旁边）、会话行（⋯/＋）、审批弹窗（警告）、目录浏览（文件夹/箭头）：粗细与圆角看着是一家人。
4. **行为不变**：图标只换形状，**按钮尺寸、命中区、`aria-label` 一律不动**；改动前后 DOM 里按钮的 `getBoundingClientRect()` 一致。
5. 静态四件套：`tsc` 0 / `eslint` 0 / `prettier --check` 0 / 全量单测绿；`check-plan` 0。
6. **可访问性**：图标全部 `aria-hidden="true"`；有图标的按钮都有可读的 `aria-label`（用 `npx @axe-core/cli` 或手工 Tab 走一遍）。

## 六、已拍板（2026-12-14 用户三项全定，本项可开工）

1. **线宽 = `1.75`**（lucide 原版 2；我们取 1.75 —— 比现在的 1.6 略实、切过去不变重）。原型 `workspace/prototype-icons.html` 上可切 1.75 / 2 对比。
2. **三处例外全认**：`PenMark`（logo）与 context-meter 圆环（数据可视化）**留原地**；**停止按钮进库但保持实心**（`square` 的形状 + 我们自己的填充矩形）。三者在验收第 1 条的例外清单里**按名字列出**。
3. **先用脚本**：`scripts/check-icons.mjs`（与 `scripts/check-plan.mjs` 同一路线：跑一下就报）。**不写 ESLint 自定义规则** —— 等真的需要"提交就拦"再升级。

> 取材按用户 2026-12-14 的要求走"**先下载实际包、照包里的文件抄**"：`npm pack lucide-static@1.75.0`（0 依赖）→ 逐文件确认 11 个名字存在 → 路径见 §四.5。**不装依赖、不进 `package.json`**。

## 七、施工顺序（定案后照这个走）

1. 建 `app/components/ui/icons/index.tsx`（11 个组件 + 顶部规格注释 + ISC 署名块；路径照 §四.5 **逐字抄**）
2. 逐文件替换引用（**一次一个文件**，每步 `tsc` 绿；先视觉差异最大的：`workspace-group` 的 10 网格箭头）
3. 删掉旧的内联 `<svg>`，留两处例外并**就地写一句"为什么不进库"**
4. 写 `scripts/check-icons.mjs`（例外清单**按名字列出**），跑验收 1–6，截图存档
5. 补本文件终态 + W51 过程日志（迭代文件已退役，别再往 `doc/iteration/` 写）

## 八、收尾记录（2026-12-14）

### 8.1 交付了什么

| 东西 | 位置 |
|---|---|
| **21 个图标组件**（11 收编 + 10 扩范围）+ 规格常量 + ISC 署名块 | `app/components/ui/icons/index.tsx`（`ICON_STROKE = 1.75`，`StrokeIcon` 外壳只写一次规格；`StopIcon` 是唯一实心） |
| 规格判据（**22 条**） | `app/components/ui/icons/index.test.tsx` —— `renderToStaticMarkup` 在 node 里断言 24 网格 / 1.75 / currentColor / 圆角 / `aria-hidden` / `size` 生效 / 实心方块的 `rx=3.6` |
| 机器兜底 | `scripts/check-icons.mjs`（例外 3 处**按文件名列死**；`node scripts/check-icons.mjs` → ✅/❌） |
| 迁移 **10** 个业务文件 | approval-dialog（警告三角 18）· composer（停止 10、发送 15）· directory-browser（铅笔 13、行箭头 12、文件夹 16）· session-list（18）· answer-actions（复制/已复制 11）· process-group（12）· workspace-group（折叠箭头 10、加号 15）· **tool-row（9 个类别图标 14）** · **reasoning-row（折叠箭头 12 + 灯泡 13，汉字换图标）** |
| 两处例外就地注释 | context-meter（数据可视化）· nameplate（品牌 logo） |
| 测试配置 | `vitest.config.mts` 增加 `app/components/**/*.test.ts(x)` —— 注释写明"`.tsx` 只是因为要写 JSX，不是 jsdom；要测会动的组件得在文件头加 `@vitest-environment jsdom`" |

### 8.2 三条"顺手修掉的口径错误"

1. **停止图标的尺寸**：详案原写"24 网格里居中 12×12"—— 渲染 10px 时只有 **5px**（小一半）。改成**占满 24 网格 + rx 3.6** ⇒ 渲染 10px 仍是 10×10 / 圆角 1.5，**逐像素等于原来那支**。
2. **工作组头折叠箭头**：原来**同时**换路径 + 让 CSS `rotate(-90deg)`，两下一叠加收起时是**向上的箭头**。现在单一 `ChevronDownIcon`，方向只由 CSS 决定（收起 -90° ⇒ ▶、展开 0° ⇒ ▼）。
3. **过程行首的「▾ / ▸」也是文字**：`reasoning-row` 原来用两个字符当折叠箭头，同一类问题一起换成 `ChevronDownIcon` + 旋转（与工作组头同一手法）。

### 8.3 验证

- **机器判据**：`node scripts/check-icons.mjs` → ✅（例外 3 处）；全站 `<svg` 只剩这三处。
- **规格单测**：**22 条**全绿（含"size 传到渲染层"）。
- **闸门**：`tsc` 0 · `eslint` 0 · `prettier` 0 · 全量 **1353 通过 / 2 跳过**（原 1331 + 22）· `check-plan` 0 · 红线零改动。
- **真机（半自动）**：dev server 上 `GET /` 的 HTML 里已是被迁移的图标 —— `viewBox="0 0 24 24"` + `stroke-width="1.75"` + `aria-hidden`；旧网格（10/12/13/16）残留 **0**。
- **人眼**（用户 2026-12-14：不截图，按下列四处自己看）：发送/停止按钮 · 会话行「＋」· 审批弹窗警告三角 · 目录浏览（铅笔 / 文件夹 / 行箭头）；**扩范围后加一处**：跑一轮有工具调用的对话，看过程行首的类别图标 + 思考行的灯泡。

### 8.4 明确不做

- 组标题粘顶那种"顺手加视觉"：与本项无关，要做另开一行。
- `lucide-react` 依赖：**方案 B 拍板不装**；要改先动 `AGENTS.md` 11.10 与池子行。
