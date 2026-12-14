# C104 —— 侧栏会话：分批展开（每次 10 条）+ 收起

> **池子行原文**（`PLAN.md` §7.3.3，2026-12-14 入池）：
> **侧栏会话的分批展开 + 收起** —— 现在只有「展开其余 N 个」一次全展开、**没有收起**；改成每次展开 10 条、全部露完后底部变「收起」，收起回到前 5 条；组内 ≤5 条时两个按钮都不出现。
>
> 状态只在池子那一格，这里不写。设计 + 验收两节齐了才算定案（`AGENTS.md` 第 10 条）。

---

## 一、需求

### 1.1 用户原话（2026-12-14）

> 本次还要做一个功能 就是侧边对话 目前只有展开 没有收起的功能 这个也要规划一下  每次点击展开的时候 默认展开10条  展示完全部之后  底部展示收起按钮，点击收起 默认只展示当前会话的前五条  当时会话不找过五条  展开收起都不展示  先需求澄清

（"当时" = "当组"，"不找过" = "不超过" —— 按语义理解，下面是澄清过的版本。）

### 1.2 澄清（同一日，四问四答）

| 问题 | 用户的选择 |
|---|---|
| 展开的步长 | **每点一次多露 10 条**（5 → 15 → 25 → … 直到全部）—— ⚠️ 2026-12-14 第二遍原话修正了先前的"第一次到 10 条"，见 1.2.1 |
| 「收起」出现的位置 | **全部展示完后，出现在列表底部、替换掉「展开」按钮**（同一位置、两种状态） |
| 收起的影响范围 | **只收起被点的那一组**，其他组各管各的 |
| 状态记多久 | **只在本次页面里记住**（切会话保留，刷新回 5 条；不落盘） |

### 1.2.1 第二遍更正（同日，看到文案开关之后）

> 展开其余N条，我们展开按钮的N条只会展示还有多少条没有展示，点击展开默认加载10条。然后 展开按钮变成N - 10条

⇒ 两件事被定死（**以这条为准**，上面表里"第一次到 10 条"作废）：

1. **按钮文案只有一种**：`展开其余 N 个`（N = 还没露出的数量，不写"这次露 10 个"）。
2. **点的步长**：每点一次多露 **10 条**，所以 N 每次减 10 —— 26 条那组：21 → 11 → 1 → 收起。
   - ⚠️ 先前那一版是 5 → 10 → 20（第一次只多 5 条、N 只减 5），与"N - 10"对不上，**作废**。

### 1.3 判据

| # | 判据 | 备注 |
|---|---|---|
| R1 | 组内会话 **≤ 5 条**：「展开」「收起」**都不出现** | "不找过五条" |
| R2 | 组内 > 5 条：初始只露 **5 条**，底部出现「展开」 | 与现状一致 |
| R3 | 点「展开」：**每点一次多露 10 条**，直到全部 | 5 → 15 → 25 → …（不是"第一次到 10"） |
| R3b | 按钮**始终**写「展开其余 N 个」，**N = 还没露出的数量**；点一次 N 减 10 | 26 条：21 → 11 → 1（三次露完） |
| R4 | 全部露完后，底部按钮**变成「收起」** | 同一位置替换；不出现两个按钮并存 |
| R5 | 点「收起」：这一组**回到前 5 条**，其他组不动 | 按更新时间倒序的前 5 条（与默认一致） |
| R6 | 展开/收起状态**只在页面内**：切会话保留、组头折叠后保留、刷新回 5 条 | 不落盘 |
| R7 | 「展开 / 收起」的**文字左沿 = 会话标题左沿**（同一条竖线） | 用户 2026-12-14：「展开收起 和会话的标题对齐」 |

---

## 二、依据

### 2.1 现状（代码事实）

| 事实 | 出处 |
|---|---|
| 每组默认露 5 条：`INITIAL_VISIBLE_SESSIONS = 5` | `app/lib/session-groups/index.ts:16-17` |
| 折叠只有**两态**（展开 = 全给 / 不展开 = 前 5 条），一次给全部 | `app/lib/session-groups/index.ts:68-84`（`foldGroup(sessions, expanded: boolean, limit)`） |
| 界面状态是「哪些组展开过」的集合，没有"露到第几条"，也没有收起 | `app/components/session-list/index.tsx:63-69`（`expandedGroups: Set<string>`）、`:93-95`（`showMore`） |
| 按钮是列表底部一行**文字**（不是按钮面）：12px、`--ink-mid`、padding `4px 8px`、hover `--feed-hover` | `app/components/workspace-group/index.tsx:193-205` + `index.module.css:120-138`（`.showMore`） |
| 组头那个 ▼ 是**折叠整个工作空间组**（另一个功能，不动它） | `app/components/workspace-group/index.tsx:82-97`（`onToggleCollapse`） |
| 会话行是单行 34px（标题 + 右侧时间），C56 定的形态 | `app/components/session-list/session-list.module.css:94-141` |

### 2.2 历史决策（别翻案）

- **C49**：「每组先渲染 5 条 + `展开其余 N 个`」—— 本次保留"5 条"这个默认值，只把"展开 = 全展开"改成分批。
- **C56**：会话行单行 34px、时间靠右；本次不动行形态，只在组尾加/换一个按钮。
- **组级状态住 `SessionList`**（不是 `WorkspaceGroup`）—— 见 `index.tsx:14-16` 的注释：组级状态放组组件里会让"刷新后记住"这类需求无处安放。本次沿用同一处。

### 2.3 参考项目（诚实记录：**没有可抄的**）

- DSH `packages/client/ui-workspace/src/`：grep `展开 / showMore / slice` 只命中一个文件名截断逻辑，**侧栏没有分批展开**。
- pi-web `components/`：grep `Load more / Show more / See all / 展开` **零命中**。

⇒ 这个交互是**我们自己定的**（依据就是用户的三条规则），不要写成"抄某某"。分批阈值（10）与默认值（5）都是产品决定，不是参考值。

---

## 三、详细设计

### 3.1 纯函数（判据全住这里，`app/lib/session-groups/index.ts`）

```ts
export const INITIAL_VISIBLE_SESSIONS = 5;   // 已有，不动
export const EXPAND_STEP = 10;               // 新增：每次多露 10 条

/** 下一档可见条数：5 → 15 → 25 → 35 …（每次 +10，封顶 total；已经是全部就原样返回） */
export function nextVisibleCount(current: number, total: number): number

/** 折叠：给定"露到第几条"，算可见列表与剩余数（越界自动夹住） */
export function foldGroup<T>(sessions: T[], visibleCount: number): {
  visible: T[];
  hiddenCount: number;
}
```

- `foldGroup` 的第二参数从 `expanded: boolean` **改成数字**（可见条数）—— 布尔表达不了"露到 20 条"。⚠️ 这是**破坏性签名变更**：现有 3 条 `foldGroup` 用例要改写（§5.1），`SessionList` 一处接线跟着改。
- 夹取规则：`visibleCount < INITIAL_VISIBLE_SESSIONS` 时按 `INITIAL_VISIBLE_SESSIONS` 算（界面不该能传更小）；`visibleCount > total` 时按 `total` 算（删会话之后会撞到）。
- 底部按钮的显示条件**不从函数里返回**，由界面用两个数判：`hiddenCount > 0` ⇒ 展开；`hiddenCount === 0 && total > INITIAL_VISIBLE_SESSIONS` ⇒ 收起。这样"≤5 条两个都不出现"是 R1 的直接推论，不需要第三个布尔。

### 3.2 状态（`app/components/session-list/index.tsx`）

`expandedGroups: Set<string>` → `visibleCounts: Map<string, number>`（组 key → 露到第几条；没有条目 = 默认 5）。

- `showMore(key)`：`setVisibleCounts(prev => new Map(prev).set(key, nextVisibleCount(prev.get(key) ?? INITIAL, total)))`
- `collapseSessions(key)`：`prev` 里 **删掉**这一条（删掉即回默认 5 条，少存一个"5"）
- 状态仍在组件里 ⇒ 切会话保留、刷新回默认（R6），与现状同一套机制。

⚠️ **命名**：新增的回调叫 `onCollapseSessions`，**不要**叫 `onCollapse` —— 组头已有 `onToggleCollapse`（折叠整个工作空间），两个"collapse"放一起必然读错。

### 3.3 组件（`app/components/workspace-group/index.tsx`）

`hiddenCount` / `onShowMore` 之外新增 `onCollapseSessions`；按钮区（列表最后一行，二选一）：

```jsx
{hiddenCount > 0 ? (
  <button className={styles.showMore} type="button" onClick={onShowMore}>
    展开其余 {hiddenCount} 个
  </button>
) : count > INITIAL_VISIBLE_SESSIONS ? (
  <button className={styles.showMore} type="button" onClick={onCollapseSessions}>
    收起
  </button>
) : null}
```

- 样式**复用 `.showMore`**（一行文字、不是按钮面）—— 收起与展开是同一个位置的同一类东西，不该长得不一样。
- 文案**只有一种**：`展开其余 N 个`。N 是"还剩多少条没露"，点一次减 10（用户 2026-12-14 第二遍原话）；**收起**就两个字。

#### 3.3.1 几何：为什么是这几个数（R7）

先看现在两边的左沿各在哪（`app/lib/session-groups` 之外，全是 CSS 的事）：

| 元素 | 算式 | 文字左沿（离侧栏左沿） |
|---|---|---|
| 会话标题 | 组体缩进 12 + 行 `padding-left: 32` − 行 `margin-left: -12` | **32px**（`session-list.module.css:100-101`） |
| 现在的「展开其余 N 个」 | 组体缩进 12 + 按钮 `padding-left: 8` | **20px** ← 比标题左 12px，这就是"没对齐" |
| 定案 | `margin-left: -12` + `padding-left: 32` | **32px** ✅ |

```css
/* workspace-group/index.module.css —— .showMore（展开 / 收起共用） */
.showMore {
  /* 负边距吃掉组体的 12px 缩进：悬停色带像会话行一样从侧栏左沿开始
     （只把文字挪过去、色带还缩进着，看着更怪） */
  margin: 2px 0 4px -12px;
  /* 32 = 会话标题的左沿；右 10 与会话行的 padding-right 对齐 */
  padding: 4px 10px 4px 32px;
  /* 其余不变：12px / --ink-mid / 无边框 / hover --feed-hover */
}
```

⚠️ 这条**只改观感、不改行为**：不改按钮的文案、命中区（34px 由行高 + padding 撑住）、也不动会话行自己的 padding。

### 3.4 边界（逐条想清楚，别到时候现场发明）

| 场景 | 行为 | 理由 |
|---|---|---|
| 组内刚好 5 条 / 更少 | 只有 5 条（或更少），**没有按钮** | R1 |
| 组内 6–10 条 | 初始 5 条 +「展开其余 N 个」→ 点一次露到全部（≤15）→ 底部变「收起」 | R3 / R4 |
| 组内 11 条 | 5 →「展开其余 6 个」→ 11（一次露完）→「收起」 | R3 |
| 组内 26 条 | 5 →「展开其余 21 个」→ 15 →「展开其余 11 个」→ 25 →「展开其余 1 个」→ 26 →「收起」 | R3 / R3b |
| 全部展开后又**新建**了会话 | 总数变大、可见条数不变 ⇒ 展开按钮重新出现（还有 1 个） | 数字是"露到第几条"，不记"我想全看"这个愿望；重新出现比"悄悄不显示新会话"诚实 |
| 删掉会话导致 `visibleCount > total` | 夹到 `total`，按钮按新总数重算 | 3.1 的夹取 |
| 折叠组头（整个工作空间）再展开 | 组内可见条数**保留** | 组头折叠是另一个开关（R6） |
| 刷新页面 | 全部回 5 条 | R6（状态不落盘） |
| 多个组同时处于不同档位 | 互不影响 | R5（用户选"只收起那一组"） |

### 3.5 明确不做

- 不动组头折叠（▼ 那件事）。
- 不动会话行形态（34px / 单行 / 时间靠右）。
- 不做"记住展开状态"（不落盘、不加 localStorage）—— 用户选了页面内。
- 不做"展开全部"一键（那正是这次要去掉的行为）。
- 不做滚动懒加载（IntersectionObserver）—— 用户要的是按钮，不是无限列表。

### 3.6 施工顺序

1. 纯函数 + 单测先红：`nextVisibleCount`（四档 + 封顶）、`foldGroup` 新签名（夹取）。
2. `SessionList` 状态换成 `Map`，接 `onShowMore` / `onCollapseSessions`。
3. `WorkspaceGroup` 渲染二选一的按钮（复用 `.showMore`），并把它挪到与会话标题同一条竖线（§3.3.1）。
4. 闸门：`tsc --noEmit` · 全量单测 · `pnpm lint` · `node scripts/check-plan.mjs`。
5. 真机：拿一个 >10 条的组逐档点一遍（§5.3）。

分支：与 C103 **同一条**分支（用户 2026-12-14：「两个一起做吧 我懒得拆成两个分支了」）——`feat/c103-c104-message-meta-session-expand`，从 C63 那条分支的 HEAD 拉（C103 要 C63 新建的图标目录）。

---

## 四、原型

`workspace/prototype-session-expand.html`（改前 / 改后并排，按钮**可点**，用三个真实规模的组：26 条 / 7 条 / 3 条）。

**已确认（2026-12-14）**：文案只用 `展开其余 N 个`；步长 +10（见 §1.2.1）。原型里的"文案开关"是讨论用具，不再代表选项 —— 落地后原型即可丢（`AGENTS.md` 11.8）。

---

## 五、验收

### 5.1 单测（`app/lib/session-groups/index.test.ts`）

| # | 判据 | 夹具 |
|---|---|---|
| 1 | ≤5 条：全露、`hiddenCount: 0`（按钮不出现的依据） | 5 条、3 条各一次 |
| 2 | 6 条：`nextVisibleCount(5, 6) === 6`（一次露完） | 数字直接算，不造对象 |
| 3 | 8 条：`nextVisibleCount(5, 8) === 8` | 同上 |
| 4 | 15 条：5 → 15（一次露完） | `nextVisibleCount(5, 15) === 15` |
| 5 | 26 条：5 → 15 → 25 → 26（第三点封顶） | 连点三次，断言三次结果 |
| 6 | 已经是全部：`nextVisibleCount(26, 26) === 26`（按钮已变收起，但函数要幂等） | 纯数字 |
| 7 | `foldGroup(sessions, 20)` 夹取：总数 8 时给 8 条、`hiddenCount 0` | 8 条会话 + 20 档 |
| 8 | `foldGroup(sessions, 3)` 下限：认为至少 5 条（多传小值不塌） | 8 条会话 + 3 档 |

已有 3 条 `foldGroup` 用例（`index.test.ts:151-181`）随签名改写，**不是删掉**。

### 5.2 闸门

- `node node_modules/typescript/bin/tsc --noEmit` 0
- 全量单测绿（本条 +8 左右）
- `pnpm lint` 0 error 0 warning；`pnpm format:check` 0
- `node scripts/check-plan.mjs` 0

### 5.3 真机（浏览器）

| # | 场景 | 期望 |
|---|---|---|
| 1 | 3 条的组 | 没有「展开」也没有「收起」 |
| 2 | 7 条的组 | 5 条 + 「展开其余 2 个」→ 点 → 7 条 + 「收起」 |
| 3 | 26 条的组 | 5（按钮写「展开其余 21 个」）→ 15（「展开其余 11 个」）→ 25（「展开其余 1 个」）→ 26 →「收起」 |
| 4 | 点「收起」 | 这一组回 5 条；**旁边 26 条那组维持原状** |
| 5 | 切到别的会话再切回来 | 展开档位还在（页面内记住） |
| 6 | 刷新 | 全部回 5 条 |
| 7 | 折叠组头再展开 | 档位保留 |
| 8 | 组内刚好 5 条 / 6 条 | 5 条：无按钮；6 条：点一次全露 → 收起 |
| 9 | 量左沿（R7） | 「展开其余 N 个」/「收起」的文字左沿与会话标题**同一条竖线**（截图比像素：离侧栏左沿 32px）；悬停时色带从侧栏左沿开始，与会话行一致 |

---

## 六、⚠️ 缺什么才能定案

1. **无待拍项**：行为（R1–R6）、文案（`展开其余 N 个`）、步长（+10）、收起位置/范围/生命周期，全部按用户 2026-12-14 的原话与两轮澄清定死（§1.2 / §1.2.1）。
2. 分支策略按用户意愿：**与 C103 同一条分支**（不是"一个功能一条"）—— 已在 §3.6 记录；代价是将来想单独丢掉其中一个功能时不能只删一条分支（用户已知并接受，2026-12-14）。

---

## 七、实施记录（2026-12-14，`53bb9ed`）

### 7.1 终态清单（每一项都有结论，不留 `—`）

| 项 | 终态 | 落点 |
|---|---|---|
| `nextVisibleCount`（每次 +10、封顶、幂等） | **完成** | `app/lib/session-groups/index.ts` |
| `foldGroup` 改数字档 + 两处夹取 | **完成** | 同上 |
| 组件状态换成 `Map<组key, 数字>`、收起 = 删条目 | **完成** | `app/components/session-list/index.tsx` |
| 展开 / 收起同位置替换、≤5 条都不出现 | **完成** | `app/components/workspace-group/index.tsx` |
| R7：文字左沿与会话标题对齐 | **完成** | `workspace-group/index.module.css`（`.showMore`） |
| 组头折叠 / 会话行形态 / 持久化 / 一键展开全部 / 滚动懒加载 | **明确不做** | 见 §3.5 |
| 第一轮"第一次到 10 条"的步长 | **明确不做**（被用户第二遍原话推翻） | 见 §1.2.1 |

### 7.2 与详案的差异

1. **文案只剩一种**：详案 §3.3 里还留着"剩余 > 10 时写展开 10 个"的分支，实施时按用户第二遍原话（`展开其余 N 个`，N 只表示还剩多少）删成一个分支。
2. **步长 5 → 15 → 25**：第一轮"第一次到 10"作废；`nextVisibleCount(current, total) = min(total, current + 10)`，所以 26 条那组从 5 直接到 15。
3. **按钮用显式 `if / else if`**（不是嵌套三元）：ESLint `no-nested-ternary` 会拦；`no-else-return` 那条不适用（这里是赋值）。
4. **R7 的右内边距**取 10（与会话行的 `padding-right: 10px` 对齐），不是详案初稿里的 8。

### 7.3 验收结果

- 单测：`app/lib/session-groups` **17 通过**（原有 3 条 `foldGroup` 用例改写 + 新增 4 条 `nextVisibleCount` + 1 条 `foldGroup` 下限/越界）
- 全量：**1365 通过 / 2 跳过**；闸门与 C103 同一次跑的，同一批结果
- 真机：用户 2026-12-14 回「没问题」；8 条真机清单（≤5 无按钮 / 分档 / 收起只影响当前组 / 切会话保留 / 刷新回 5 / 对齐）**未收到失败回报**
