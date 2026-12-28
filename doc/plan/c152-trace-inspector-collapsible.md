# C152 · 轨迹详情面板：默认收起、选中才开、可手动关

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：Owner 2026-12-28「目前轨迹详情是一直在右侧打开的 然后点击切换 我现在先搞做轨迹详情可关闭 选中再展示，默认是关闭的 也可以手动关闭」+ 代码实读（每条带 file:line）。
> 从 C151 的追加需求里拆出来（PM / Developer / Alma 2026-12-28 一致同意）：C151 只管「嵌套 edit_file 的 diff」，本项只管「面板开 / 关」——**两件事互不依赖**。

---

## 一、需求（池子行原文）

| ID | 一句话 |
|---|---|
| **C152** | **轨迹详情面板默认收起**：现在面板常驻右侧（没选也显示最后一条）；改成默认关、选中某条记录才开、能手动关 |

---

## 二、依据

### 2.1 Owner 原话（2026-12-28）

「ui没问题 就是我想改一下 目前轨迹详情是一直在右侧打开的 然后点击切换 我现在先搞做轨迹详情可关闭 选中再展示，默认是关闭的 也可以手动关闭」

### 2.2 现状（2026-12-28 代码实读）

| 事实 | 位置 |
|---|---|
| 面板**常驻**：`selected = (selectedId ? recordsById.get(selectedId) : undefined) ?? latest` —— 没选也落到「最后一条记录」 | `app/components/trace-viewer/index.tsx:71-73` |
| 面板**总是渲染**（没有条件、没有关闭入口） | `app/components/trace-viewer/index.tsx:221-231` |
| **`activeRun` / `activeWindow` 从 `selected` 派生**（`:83-87`），而 **`TraceOverview`（顶部「指令 / 输出 / 工具」三条时间泳道）只在 `activeWindow` 有值时渲染**（`:184-192`）——**不能只把 `?? latest` 删掉**：那样一进轨迹 tab 泳道总览会一起消失 | `:83-87` · `:184-192` |
| `TraceOverview` 的 `selectedId` 本来就是可选的（`selectedId?: string`）—— 没选中就不画「当前位置」那根虚线 | `app/components/trace-overview/index.tsx:26-30`（props）· `:45-49`（`needleLeft`） |
| `selectedId` 已经是组件状态（`useState<string \| null>(null)`） | `app/components/trace-viewer/index.tsx:46` |
| `selectRecord(id, opts)` 已经在每次选中时设 id、设默认 tab（`defaultInspectorTab`）、展开祖先、可选滚动 | `app/components/trace-viewer/index.tsx:103-128` |
| 跳转入口都走 `selectRecord`：错误跳转（`jumpToNextError` `:130-136`）、泳道点色块 `onPick`（`:188-190`）、检查器 `onGoto`（`:228-230`）、列表行 `onSelect`（`:203`） | 同左 |
| 检查器头部没有关闭按钮；`TraceInspector` 的 props 只有 `record / runWindow / childRecords / activeTab / onTabChange / onGoto` | `app/components/trace-inspector/index.tsx:41-47` |
| 现有单测**写了「检查器默认跟着最后一条记录」**（会因本项而失败，要跟着改） | `app/components/trace-viewer/index.test.tsx:3` · `:94` · `:124-127` |

---

## 三、详细设计

> 一句话：**开 / 关 = `selectedId` 是不是 `null`**（已有状态，不加布尔）；`?? latest` 兜底去掉；`activeWindow` 改成不与 `selected` 绑定，让泳道总览照常显示。

### 3.1 开 / 关只有一处真相

- **不加第二个 `open` 布尔**：`selectedId === null` ⇔ 面板关着；`selectedId !== null` ⇔ 面板开着。
  - 两个状态会不同步（关了但还记着「上一条」= 再开时冒出旧记录）。
- `const selected = selectedId ? recordsById.get(selectedId) : undefined` —— **去掉 `?? latest`**（`:71-73`）。
- 面板：`{selected ? <TraceInspector … onClose={…} /> : null}`（`:221` 的那一处加条件；关着时不渲染，列表区自然占满宽度）。

### 3.2 泳道总览 / 高亮（**决定**：总览保留，只在高亮上跟选中）

- `activeRun` 改成 **`selected?.runIndex ?? latest?.runIndex`**（选中优先，没选中就是最后一次运行）——`activeWindow` 仍由它派生，所以**泳道总览一进来就在**（和今天一样，不会因为面板收起而消失）。
- 传给 `TraceOverview` 的 `selectedId` 照旧是 `selected?.id`：**没选中 → `undefined` → 不画那根「当前位置」虚线**；选中某条 → 虚线出现（`trace-overview` 的 `selectedId` 本来就是可选的）。
- 结论：**泳道总览不依赖面板开不开**；高亮 = 选中才有（今天默认会有一条「最后一条」的虚线，改完就是没有）。

### 3.3 三个动作

| 动作 | 怎么做 | 结果 |
|---|---|---|
| **默认关** | 挂载时 `selectedId = null`（`:46` 已经如此，去掉兜底即可） | 进轨迹 tab：只有列表 + 泳道总览，右边没有面板 |
| **选中才开** | `selectRecord(id)`（已有，`:103`） | 面板出现、显示那条；默认 tab 照旧按 `defaultInspectorTab` |
| **手动关** | ① 检查器头部加 × 按钮 → `onClose()` → `setSelectedId(null)`；② **再点一次已选中的那一行 = 收起**；③ **Esc 键 = 收起**（焦点在轨迹视图里时）（`onSelect` 里：`id === selectedId` → `setSelectedId(null)`，否则 `selectRecord(id)`） | 面板消失；再点任意一行 → 又出现 |

- **② 只在「列表行点击」这一条路上做 toggle**（`TraceList` 的 `onSelect`，`:203`）——`selectRecord` 本身**不改**：`onGoto` / `jumpToNextError` / `onPick` 必须**总是打开面板**（它们不是「点同一行」，而是「跳过去看」）。否则「下一个错误」跳到已选中的那条会把面板关掉，那是 bug。
- **Esc** 在轨迹视图容器上监听（`onKeyDown` / 文档 keydown 二选一，以原型为准）：面板开着才响应，`selectedId !== null` → 置空；**只负责关闭**（不退出轨迹 tab、不改别的状态）；不抢输入框里的 Esc（`event.target` 是 input/textarea 时不处理）。
  - ⚠️ 原型里 Esc 是**关掉详情**，不是退出轨迹 tab。
- **× 按钮**：`TraceInspector` 加一个 `onClose: () => void` prop，放在头部（`kindLabel / 标题` 那一行的右侧）；`aria-label="关闭详情"`。
- 面板关着时 **不重置** `activeTab`（下次选中会由 `selectRecord` 按记录重设，不需要清）。

### 3.4 受影响的行为（要说清，不能悄悄改）

1. **新记录到达：展开的保持、收起的弹不回来**（PM 2026-12-28 补）——不再有 `?? latest` 兜底，`selectedId` 不受 `fold.records` 影响：
   - 面板关着 → 新记录到达**不自动弹开**（live 时也不弹）；
   - 面板开着（选中了某条）→ **继续保持那条**，不跟随到最新、tab 不变。
   - 原行为是「最后一条永远被选中」，改完两条都没有了。这是本项要的结果。
2. **泳道总览仍在**（3.2 的决定），只是「当前位置」虚线只在选中时画。
3. **跳转入口全部照旧打开面板**（`selectRecord` 被调用 → `setSelectedId(id)`）。
4. **现有单测要改**：`app/components/trace-viewer/index.test.tsx:3 / :94 / :124-127` 写死了「检查器默认跟着最后一条记录」——改成「默认没有面板」并补「点开 / 关闭 / 再点一行又开」的新用例（见 4.1）。

### 3.5 不碰

- `lib/agent/index.ts`（红线）、`lib/agent/tool-call/*`、JSONL、trace 文件格式、`app/lib/trace-steps/*`（折叠）、`app/lib/transcript/*`、`TraceList` 的内部布局。
- 不新增状态、不改 `selectRecord` 的语义。

### 3.6 改动点（文件清单）

| 文件 | 改什么 |
|---|---|
| `app/components/trace-viewer/index.tsx` | 去 `?? latest`（`:71-73`）；`activeRun` 改 `selected?.runIndex ?? latest?.runIndex`（`:83`）；面板加条件渲染 + 传 `onClose`（`:221`）；`onSelect` 加 toggle（`:203`） |
| `app/components/trace-inspector/index.tsx` | 加 `onClose` prop + 头部 × 按钮（`:41-47`、`:84-100` 的 head 区） |
| `app/components/trace-viewer/index.test.tsx` | 改「默认跟着最后一条」的断言（`:3`、`:94`、`:124-127`）+ 新用例 |

### 3.7 原型（AGENTS 11.8，动手前）

- [prototype-c151-trace-diff.html](alma://file/my2lrnhasm1fo70duiq/workspace/prototype-c151-trace-diff.html)（Designer 在原 C151 原型上追加了开关流程，未另起文件）：**改前 vs 改后并排** —— 左：进轨迹 tab 面板常驻（最后一条被选中）；右：进轨迹 tab 没有面板（泳道总览还在、没有虚线）→ 点一条 → 面板出现（有 ×）→ 点 × / 再点同一行 / Esc → 收起 → 再点一行 → 又出现。
- 看过点头再动代码。

---

## 四、验收

### 4.1 组件（`app/components/trace-viewer/index.test.tsx`，改 + 新）

1. 首屏（没有任何选中）→ **不渲染检查器**（没有 `aria-label="记录检查器"`），但**泳道总览仍在**（`aria-label="时间泳道总览"`）。
2. 首屏 → 泳道里**没有**「当前位置」标记（`selectedId` 为 `undefined`）。
3. 点列表里一条记录 → 检查器出现、显示那条；tab 是它该有的默认 tab。
4. 检查器头部有 × 按钮（`aria-label="关闭详情"`）；点它 → 检查器消失。
5. 面板开着时点**另一条** → 内容切换、仍开着。
6. 再点一次**已选中的同一行** → 收起。
6b. 面板开着时按 Esc → 收起（`selectedId` 置空）；在输入框里按 Esc → 不关。
7. 「下一个错误」/ `onGoto` / 泳道点色块——即使目标是当前已选中的那条，也**打开**面板（不是 toggle 掉）。（守 3.3 的例外）
8. 新记录到达（`fold.records` 变长）而面板关着 → 仍关着（不弹开）。
8b. 新记录到达而面板开着（选中了某条旧记录）→ 选中的仍是那条、面板保持展开、tab 不变（不跟随到最新）。

### 4.2 人眼（Owner 真机）

> ⚠️ **前置检查（2026-12-28 加，Owner 真机验收前先跑）**：先 `netstat -ano | findstr :3000` 拿到占用 3000 端口的 PID（进程号），再沿它的「父亲链」往上找，看是 `next dev` 还是 `next start` —— 监听 3000 的进程本身只显示 `start-server.js`，看不出 dev / start，所以必须往上找：
>
> ```powershell
> powershell -NoProfile -Command '$p=(Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object -First 1).OwningProcess; while($p){$q=Get-CimInstance Win32_Process -Filter "ProcessId=$p"; "$p  $($q.CommandLine)"; if($q.CommandLine -match "next\s+(dev|start)"){break}; $p=$q.ParentProcessId}'
> ```
>
> 输出里出现 `next dev` 才算过；出现 `next start`（跑的是 `.next` 里旧的构建产物，不热更新）⇒ **先停掉它、在 3000 上起 `next dev`，再验收**。
> 为什么写进验收：2026-12-28 实测踩过——分支上的代码是对的，但 3000 上跑着 12-24 起的 `next start`、服务 12-22 的构建产物，Owner 看到的还是旧界面。

1. 打开轨迹 tab → 右侧没有详情面板，列表占满；顶部泳道总览还在。
2. 点任意一条记录 → 面板出现；点 × → 消失；再点任意一条 → 又出现。
2b. 面板开着时按 Esc → 收起。
3. 面板开着时点另一条 → 切换内容；再点同一条 → 收起。
4. 「下一个错误」按钮 → 面板打开到那条错误。
5. 跑一个 live run：面板关着时新记录进来 → 不自动弹开；面板开着（选了一条旧的）时新记录进来 → 还停在原来那条。
6. 切换离开轨迹 tab 再回来 → 面板是关的（重挂载的初始态）。

### 4.3 机械闸门

- `npm run type-check`
- `npm test`
- `npm run lint`
- `node scripts/check-plan.mjs`

### 4.4 开工前

- 原型已看过并点头（Owner 2026-12-28 14:38「ui没问题 相关功能 一起做掉吧」）—— 原型在 [prototype-c151-trace-diff.html](alma://file/my2lrnhasm1fo70duiq/workspace/prototype-c151-trace-diff.html)（3.7）。
- 从 `main` 拉分支 `feat/c151-c152-trace-diff` —— **C151 + C152 同批、一条分支**（Owner 2026-12-28 定「两个 plan 一起做」）。

---

## 五、⚠️ 缺什么才能定案

- 没有阻塞项：状态（`selectedId`）、选中入口（`selectRecord`）、泳道总览的 props（`selectedId?`）都在。
- 唯一的事：**原型形态**（3.7）要 Owner 看过才动代码（AGENTS 11.8）。
- 一句话待 Owner 确认（我在这里先拍）：**泳道总览保留、只是不画虚线**（不是把总览一起藏掉）—— 见 3.2。


---

## 六、实施记录（2026-12-28）

- **分支**：`feat/c151-c152-trace-diff`（与 C151 同批）。
- **改了哪几处**（对齐 §3.6）：
  - `app/components/trace-viewer/index.tsx`：`selected` 去掉 `?? latest`（`selectedId === null` ⇔ 面板关）；`activeRun = selected?.runIndex ?? latest?.runIndex`（泳道总览照旧在，只是没选中就不画 needle）；列表行 `onSelect` 做 toggle（再点已选中行 → 收起），`selectRecord` 本身不动（「下一个错误」/ 泳道 `onPick` / 检查器 `onGoto` 仍总是打开）；Esc 用 `document` 的 `keydown` 监听（面板开着才挂，`@/app/lib/keys` 的 `isEditableTarget` 让输入框里的 Esc 不被抢）；检查器改为 `{selected ? <TraceInspector … onClose={() => setSelectedId(null)} /> : null}`；`.body` 挂 `data-inspector` 属性。
  - `app/components/trace-viewer/index.module.css`：`data-inspector="closed"` → 单列栅格、列表右边框去掉；≤800px 的栅格同步。
  - `app/components/trace-inspector/index.tsx` + `index.module.css`：新 `onClose` prop + 头部 × 按钮（`aria-label="关闭详情"`，24px，hover 底色用 `--feed-hover`）。
  - `app/components/trace-viewer/index.test.tsx`：文件头 `// @vitest-environment jsdom`；原「检查器默认跟着最后一条」的断言反转为「默认不渲染」；新增 8 条真挂载用例（§4.1 的 1–8b）。
  - `package.json` / `pnpm-lock.yaml`：新增 devDependency **`jsdom`**——§4.1 的点击 / Esc 用例要 DOM；vitest 配置未动，按文件头 pragma 切环境。
- **单测**：§4.1 的 1–8b 全部落地（`TraceViewer —— C152 详情面板开 / 关`）。jsdom 缺的 `HTMLElement.prototype.scrollTo` / `Element.prototype.scrollIntoView` 在 `beforeEach` 里补空实现；底部 `ServiceActivity` 的 `fetch` stub 成永不返回（它的 async setState 会冒 act 警告，本文件不测它）。
- **机械闸门**：`tsc --noEmit`、ESLint 全仓、全量 vitest 1933 passed / 2 skipped、`check-plan` 一致 ✅。
- **终态**：§4.2 的人眼验收留 Owner 真机点；§4.4 的「原型点头」已满足（Owner 2026-12-28 14:38「ui没问题 相关功能 一起做掉吧」）。

