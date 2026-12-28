# C150 · 工作空间重名兜底：同名时在名字下补一行父目录短路径

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：Owner 2026-12-28「工作空间可以起别名 目前就有两个名称重复的工作空间」+ 代码实读（每条带 file:line）+ 2026-12-28 房间里的决定（甲方案，见 §2.1）。

---

## 一、需求（池子行原文）

| ID | 一句话 |
|---|---|
| **C150** | **工作空间可起别名**：给工作空间加一个自定义别名，用来区分同名的工作空间（本机现在就有两条都叫 `sdesign`） |

（池子原行还有「依据」格，原文见 `PLAN.md` —— 其中 `⚠️ 没定：别名跟现有「重命名」差在哪 —— 另存一个字段，还是重名时界面补路径` 这一问，已由 §2.1 定掉。）

---

## 二、依据

### 2.1 决定（2026-12-28）：甲方案 —— **不加别名字段，只改显示层**

- 两条候选：**甲** = `title` 照旧允许重名，只在界面**显示时**给同名的组补上父目录短路径；**乙** = 另加一个 `alias` 字段（别名），再定别名和 `title` 谁优先。
- **选了甲**（Owner 2026-12-28 确认「ui没问题 相关功能 一起做掉吧」；PM / Designer / Alma 一致）。
- 理由：**C51 的「重命名工作空间」已经能手动改显示名**（侧栏组头 `⋯ → 重命名工作空间`）——「别名」如果只是再存一个显示名字段，等于把同一个功能做两遍；真正缺的只有**用户没手动改名时的自动区分**。甲只改显示层、不动 `workspaces.json`，也符合 `title` 注释里「重名允许」的本意。
- ⇒ **决定：不加 `alias` 字段、不改 API、不迁移已有 `workspaces.json`。**（写在这里，免得下次有人再提一版。）
- 更贴切的叫法：**工作空间重名兜底**（不是「别名」）——详案文件名 `c150-workspace-name-fallback.md` 即取此意。

### 2.2 现状（2026-12-28 代码实读）

| 事实 | 位置 |
|---|---|
| 一条记录 = `id` + `path`（canonical 绝对路径）+ `title`（显示名，**可重命名，重名允许**） | `app/services/workspaces/types.ts:9-17`（同 `lib/workspace/index.ts` 的 `Workspace`） |
| 默认 `title` = 文件夹末段 ⇒ 同名文件夹天然重名 | `app/services/workspaces/types.ts:13` 注释 · 本机 `workspaces.json` 里两条 `sdesign` |
| `PATCH /api/workspaces` 只有 `title` 一个可改字段（没有别名） | `app/services/workspaces/types.ts:29-31`（`RenameWorkspaceParams`） |
| **重名的表现**：两条 `sdesign` 在侧栏里长得一模一样 —— 组头 `<span className={styles.name} title={title}>{title}</span>`，整行只有一行字 | `app/components/workspace-group/index.tsx:155` |
| 侧栏组头拿到的是 `group.title`，而 `group.title` 就是 `workspace.title` 原样搬过来 | `app/components/session-list/index.tsx:217` · `app/lib/session-groups/index.ts:65` |
| **第二处显示**：空会话时输入框卡片顶部那个「文件夹 + 工作空间名」轻 chip —— `page.tsx` 用 `groups.find(…).title` 取 `workspaceName` 交给 composer | `app/page.tsx:196-202` · `app/components/composer/index.tsx:334-343`（`workspaceRow`） |
| **⚠️ 没找到第三处**：PM 说的「工作空间切换器」在代码里查不到 —— grep `workspaces` / `group.title` / `workspaceName` 只有上面两处渲染点 | 2026-12-28 grep 全 `app/components/**` |
| 改名 / 删除确认文案里用的是 `title` 原文（`删除「{title}」会连它的 {count} 个会话一起删掉`） | `app/components/workspace-group/index.tsx:189-190` |
| `session-list` 已经握着整个 `workspaces` 数组（算重名不用再请求） | `app/components/session-list/index.tsx:38`（props） |

---

## 三、详细设计

> 一句话：**一个纯函数 `workspaceDisplayNames(workspaces)` 算「每条该显示什么名字、要不要补一行短路径」，两处显示点都用它的输出**；不落盘、不改接口。

### 3.1 一个纯函数负责重名判定（放在 `app/lib/`，node 可测）

新模块 **`app/lib/workspace-display-names/index.ts`**（+ 同目录 `index.test.ts`，AGENTS 6.5）：

```
入参  workspaces：{ id, title, path }[]（Workspace 原样满足）
返回  Map<id, { title: string; hint?: string }>
        title = 原样的 workspace.title
        hint  = 只在「title 重名」时才有：父目录末段 + 分隔符 + 名字（见下）
```

规则（**都在这个函数里，调用方不许自己判**）：

1. **重名判定只认 `title` 相等**（精确字符串比较，不去空格、不改大小写 —— 改了用户写的名字就不该）。
2. 只对**重名的那些组**（同 title 的 ≥2 条）算 `hint`；组里只有 1 条 → `hint` 为 `undefined`。
3. `hint` 的默认形态 = **父目录末段 + `\` + 名字**：`E:\work-space\sdesign` → `work-space\sdesign`；`E:\npm\sdesign` → `npm\sdesign`（与 Designer 2026-12-28 的提法一致）。
4. **撞车就往上扩**：同名的几条连父目录也同名（例：`E:\a\x\p` 与 `D:\a\x\p`）→ 再多取一段目录名，直到能区分（`E:\a\x\p` / `D:\a\x\p`）；扩到根还一样（理论上不可能，除非重路径，注册表已有「同一路径只能一条」）→ 退回完整 `path`。
5. 路径切分同时认 `\` 和 `/`；取不到父目录（盘符根下，如 `E:\sdesign`）→ 用盘符/根当那一段，不抛错。
6. 纯函数、无 IO、没副作用 —— 和 `app/lib/session-groups` 同型。

### 3.2 两处显示点都用它（不各算各的）

| 显示点 | 改法 |
|---|---|
| 侧栏组头（`WorkspaceGroup`） | `session-list` 用它已有的 `workspaces` 调一次 `workspaceDisplayNames`，把 `title` / `hint` 传给 `WorkspaceGroup`；`WorkspaceGroup` 在 `.name` 下面多渲染一行 `hint`：**只在 `hint` 有值时渲染**（`<span className={styles.hint}>`，11px / muted 色，Designer 2026-12-28 定的）；不重名的组**一个像素都不多占**（不渲染那一行，不是渲染空行） |
| composer 空态 chip | `page.tsx` 的 `workspaceName` 改成「display name」：`title` + `hint`（有的话）；`composer` 的 `workspaceRow` 在 `.wsName` 后补一个 `.wsHint`，只在有 `hint` 时渲染 |
| （PM 说的「工作空间切换器」） | ⚠️ 代码里现在没有第三处（§2.2）—— 若 PM 指的是以后要做的界面，同样调这个函数即 |

- **`title` 属性（hover 提示）**：组头名字的 `title={title}` 升级成**完整路径**（`workspace.path`）—— hover 能一眼看全，包括不重名的工作空间。
- **不改**：重命名输入框预填的仍是 `title`（别名不存在，改的就是它）；删除确认文案保持 `title` 原文（两条同名时靠「它在哪一组」区分，先不加 hint —— 要加也只是同一个函数的一行）。
- **不改**：`groupSessions` 的输出形状、分组逻辑、排序（都是 `title` 原样）；改名仍走 `PATCH`、改名后 `workspaces` 刷新 → 纯函数重算 → 若不再重名，`hint` 自己就消失了（**自动，不需要额外状态**）。

### 3.3 不碰

- `workspaces.json` 的格式、`lib/workspace/*` 的读写、`/api/workspaces` 的路由与参数。
- 红线文件 `lib/agent/index.ts`（不碰）。
- 侧栏的折叠 / 展开 / C104「先 5 条」逻辑、`workspace-group` 的 `⋯` 菜单项。

### 3.4 改动点（文件清单）

| 文件 | 改什么 |
|---|---|
| `app/lib/workspace-display-names/index.ts`（新） | `workspaceDisplayNames` 纯函数（§3.1） |
| `app/lib/workspace-display-names/index.test.ts`（新） | §4.1 的用例 |
| `app/components/session-list/index.tsx` | 调 `workspaceDisplayNames`，给 `WorkspaceGroup` 传 `hint` / `path` |
| `app/components/workspace-group/index.tsx` + `index.module.css` | 名字块渲染第二行 `hint`（有才渲染）；`title` 属性换完整路径 |
| `app/page.tsx` | `workspaceName` 改成 display name（含 hint） |
| `app/components/composer/index.tsx` + `index.module.css` | `workspaceRow` 渲染 `hint` |

### 3.5 原型（AGENTS 11.8，动手前）

- Designer 出 `workspace/prototype-c150-workspace-name-fallback.html`：**改前 vs 改后并排** —— 左：现状（两条 `sdesign` 一模一样）；右：第二行加父目录短路径（`work-space\sdesign` / `npm\sdesign`），数据用本机两条真实路径；顺带放一个「不重名的组」对比高度不变。
- 看过点头再动 `app/` 下代码。

---

## 四、验收

### 4.1 纯函数（`app/lib/workspace-display-names/index.test.ts`）

1. 没有重名（`sdesign` 只有一条、`statve` 一条）→ 两条 `hint` 都是 `undefined`。
2. 两条同名：`E:\work-space\sdesign` 与 `E:\npm\sdesign` → `hint` 分别是 `work-space\sdesign` / `npm\sdesign`。
3. 三条同名，两条父目录也同名（`E:\a\x\p`、`D:\a\x\p`、`E:\b\p`）→ 前两条扩到能区分（含盘符 `E:\` / `D:\` 那一段），第三条照常 `b\p`。
4. 改名即解：原本两条 `sdesign`，给其中一条 `title` 改成 `sdesign2` → 两条都没有 `hint`。
5. 边界：根下同名（`E:\sdesign` 与 `D:\sdesign`）→ 能算出可区分的 `hint`，不抛。
6. 分隔符混用（`E:/work-space/sdesign`）→ 结果与 `\` 版一致。
7. 不改入参（返回新对象，`workspaces` 数组原样不动）。

> 夹具规则（AGENTS 11.5 ②）：路径用本机真实那两条 `E:\work-space\sdesign` / `E:\npm\sdesign` 为首选；其余 3–5 条手造路径都说明「怎么来的」（如「同父目录撞车」这种真实可能出现的结构）。

### 4.2 组件

8. `WorkspaceGroup` 拿到 `hint` → 渲染第二行；没 `hint` → 那一行不渲染（DOM 里没有那个元素，高度不变）。
9. composer 空态 chip：有 `hint` 时显示在名字后面，没有时不显示。
10. 名字的 `title` 属性是完整路径。

### 4.3 人眼（Owner 真机）

> ⚠️ **前置检查（同一套，见 C152 §4.2 那段）**：验收前确认 3000 端口上跑的是 `next dev`（`netstat -ano | findstr :3000` 拿 PID → 沿父进程链看命令行，出现 `next start` 就先重启再验收）。

1. 本机两条 `sdesign` → 侧栏两个组头第二行分别是 `work-space\sdesign` / `npm\sdesign`。
2. 不重名的工作空间组：外观与高度**和现在一模一样**（没有第二行）。
3. 把其中一条改名成 `sdesign2` → 两个组的第二行都消失；改回来 → 又出现。
4. 空会话（开在 `sdesign` 里）→ 输入框卡片顶部 chip 也带区分短路径。
5. hover 组头名字 → 提示是完整路径。

### 4.4 机械闸门

- `npm run type-check`
- `npm test`
- `npm run lint`
- `node scripts/check-plan.mjs`

---

## 五、实施记录（2026-12-28）

- **终态：明确不做** —— Owner 2026-12-28 15:11 原话：「150不做了吧 功能都有了 没必要加标识了」。
- **理由**：C51 的「重命名工作空间」已经能手动把其中一条改成能区分的名字（侧栏组头 `⋯ → 重命名工作空间`），「重名时自动补一行父目录短路径」这层兜底在 Owner 看来没必要再加。
- **没有写任何代码**：`app/lib/workspace-display-names/` 未创建、`workspace-group` / `composer` / `session-list` / `page.tsx` 未动（原型 `workspace/prototype-c150-workspace-name-fallback.html` 留在 `workspace/`，不进 git）。
- 池子里那一行搬去 `7.3.7` 已交付（标「明确不做」）。
