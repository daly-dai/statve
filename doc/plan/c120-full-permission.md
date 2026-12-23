# C120 审批「完全权限」模式 —— 详细设计与验收

> 状态：**已交付（2026-12-23）** —— 实现已提交（`feat/full-permission-settings` 分支）。
> 预研日期：2026-12-23。此前只入池 + 读代码 / 参考项目，**没有改产品代码**。

## 一、需求（池子行原文）

> **C120 · 审批新增「完全权限」模式**：用户点了它之后，所有操作都不再被审批拦截

用户原话：

> 「审批新增一个完全权限 用户如果点击这个权限 所有的操作都不会拦截」
>
> 紧接着：「先新增plan 然后做功能预研」
>
> 同日追加：「还有就是当我从其他审批模型切换到完全审批的时候一定要出现 弹框 明确告知用户 存在的风险 文案和样式你直接抄 dsh的」
>
> 后续明确（2026-12-23）：「DSH 风险确认框 内容保持一致 样式不需要完全一模一样 基于当前项目现有的组件就行了 更新一下md」

## 二、依据

### 2.1 现状：一次工具调用今天要过哪几道闸

（以下全部是 2026-12-23 实读代码的事实，带位置。）

```
模型想调一个工具（顶层调用、codemode 脚本里的嵌套调用，都走同一条）
  └─ 引擎 beforeToolCall → app/api/chat/route.ts:320 handleToolApproval
        └─ decideToolCall（app/api/chat/_pipeline/approval/index.ts:102）
              ① 写文件名含 secret / 秘密 → block（连问都不问）
              ② 路径越界：
                   linked（工作空间里的软链指到外面）→ block
                   outside（明确在外面的路径）→ 按模式：建议=弹框 / YOLO=block / 禁止=block
              ③ 模式 YOLO（bypass）→ allow
              ④ 模式 禁止（never）+ 工具声明 destructiveHint → block
              ⑤ 需要确认（destructiveHint=true）→ request
                   → 推确认帧、挂起等用户点 Y / N（5 小时超时算拒绝）
              ⑥ 其余 → allow（list_files 缺 path 时顺带补 "."）
  └─ 执行工具 → 文件工具先过 resolveInsideWorkspace（lib/tools/path-utils/index.ts:39）
         └─ 在根内 → 放行
         └─ 在根外 → 只认「人刚批准的一次性通行证」，没有就抛「路径越界」
```

对应位置：

| 闸门 | 规则 | 位置 |
|---|---|---|
| ① 文件名硬拦截 | `write_file` / `write_note` 的目标含 `secret` 或 `秘密` → block | `app/api/chat/_pipeline/approval/index.ts:109-110`、`187-207` |
| ② 越界判定 | 7 把带路径参数的文件工具（read_file / write_file / edit_file / delete_file / grep / find / list_files）按 realpath 判「在不在工作空间里」 | `lib/permission/tool-escape/index.ts:50-58`、`100-117`；决策在 `approval/index.ts:112-124` |
| ② 越界处置 | linked → block；outside → 建议=request+危险样式 / YOLO=block / 禁止=block | `approval/index.ts:113-124`、`159-181` |
| ③ YOLO 放行 | `bypass` → allow（不弹框） | `approval/index.ts:130-134` |
| ④ 禁止 | `never` + 声明破坏性的工具 → block | `approval/index.ts:135-140` |
| ⑤ 人工确认 | 只对 `annotations.destructiveHint === true` 的工具 request | `approval/index.ts:91-93`、`142-143` |
| ⑥ 兜底 | 其余 allow | `approval/index.ts:145`、`210-221` |
| 执行期围栏 | 根外路径要 `permits.consume(真实目标)` 成功才放行，且一张凭据只够一次 | `lib/tools/path-utils/index.ts:39-51`；凭据定义在 `lib/permission/tool-escape/index.ts:123-142` |
| 凭据何时发 | 只有用户在弹框点「允许」时（`/api/chat/approve` 调 `pending.grant()`） | `app/api/chat/route.ts:343-350`；`app/api/chat/approve/route.ts:45-48` |

### 2.2 关键发现 1：今天的 YOLO 并不是「全部绿灯」—— 它还硬拦三种情况

| 具体场景 | 今天 YOLO（bypass）的结果 | 谁拦的 |
|---|---|---|
| `write_file({ path: "E:\other\a.txt" })`（工作空间外） | **直接拒绝**，不弹框 | `decideToolCall` 的越界分支 |
| `read_file({ path: "E:\other\a.txt" })`（工作空间外） | **直接拒绝**，不弹框 | 同上（越界对只读文件工具也生效） |
| `write_file({ path: "E:\ws\secret-config.txt" })`（文件名含 secret） | **直接拒绝**，不弹框 | `blockSecretWrite` |
| `write_file({ path: "E:\ws\link\a.txt" })`，其中 `link` 是指向 `E:\other` 的软链 / junction | **直接拒绝**，不弹框 | `linked` 分支 |
| 工作空间内普通写文件 / `bash` / 声明 destructive 的工具 | 放行（不弹框） | `bypass → allow` |

（测试把这些约定钉死了：`app/api/chat/_pipeline/approval/index.test.ts:89-94`、`338-344`、`355-361`；`lib/approval-mode/index.test.ts` 守着按会话隔离。）

⇒ 所以「新增一档完全权限」如果只是"再加一个等价于 bypass 的枚举值"，用户点了以后上面四种场景**仍然会被拦** —— 不符合「所有的操作都不会拦截」。真正要新增的语义是：**把 YOLO 仍保留的那些拦截也放开**。

### 2.3 关键发现 2：「不弹框」和「不拦路」是两套东西

- 「要不要弹框 / 要不要拒绝」由 `decideToolCall`（审批决策）管；
- 「文件工具真正能不能落盘」还要过 `resolveInsideWorkspace`（执行期围栏）。
- 今天 YOLO 下的越界是**在决策层就被 block** 的，所以根本没走到围栏。一旦新档在决策层对越界返回 `allow`，执行时围栏仍会抛「路径越界」——因为一次性通行证只在弹框点「允许」时才发（见 2.1 表）。
- ⇒ **只改审批决策表，会出现"不弹框了，但文件工具仍然报路径越界"的半成品。** 完全权限必须同时打通执行期围栏。
- 另：`bash` 不参与越界判定（`lib/permission/tool-escape/index.ts:16-20`），所以 YOLO 下 bash 事实上已能读写任意路径 —— C93 记着这条不一致。

### 2.4 关键发现 3：切换模式和挂起中的审批卡互不影响

- 模式按 `sessionId` 存在 `globalThis` 的 Map 里（`lib/approval-mode/index.ts:19-35`），每个会话一份、内存态；切会话互不影响，服务重启恢复默认（`APPROVAL_MODE`，默认 suggest）。
- 每次工具调用都实时读模式：`app/api/chat/route.ts:338` 的 `getApprovalMode: () => getApprovalMode(sessionId)`。
- 但一张已经推出的审批卡不会因为切模式而消失：`setApprovalMode` 只写 Map（`lib/approval-mode/index.ts:33-35`），不会碰挂起表 `toolApprovals`（`lib/toolApproval.ts`）里的 Promise。今天从「建议」切到「YOLO」也一样：卡还在，仍要点一下。
- ⇒ 待拍板：点「完全权限」时，**当前正挂着的那张卡**要不要自动放行（见第六节 Q3）。

### 2.5 参考项目一手对照：DSH 的 `danger-full-access` 预设

- DSH 的权限预设（preset：把几个相关开关绑成一档选择的命名组合）默认表里有一档：
  `danger-full-access: { sandbox: 'danger-full-access', approval: 'never', name: 'danger-full-access', description: 'Full file access without approval prompts.' }`
  —— 一手位置：`E:\agents-read\deepseek-harness\packages\interaction\permission-presets\src\index.ts:197-206`。
- 它同时拧两个旋钮：**沙箱模式**（文件沙箱不再限制读写） + **审批策略**（不再问批准）。这正是我们 2.3 那条「两套东西」的对照。
- ⚠️ 命名撞车：DSH 的审批策略 `never` 是 "never ask the user for approval"（不再问，即放行；见 `packages/interaction/user-approval/README.zh.md:86`、`131`），而我们的 `never` 档是「需确认的一律拒绝」。同一个英文词意思相反 —— **不要照抄它的内部名**；中文名按用户定的「完全权限」。
- DSH 把每档选择写进会话日志（`permission/preset` 事件；我们这边的持久化已另有 C116）。我们现有三档目前还是本会话内存态，C116 会改成和模型 / 思考档位一起存进会话 settings。
- 我们这边的历史：2026-12-08 用户问过「为啥没有超级模式 一律绿灯的」，当时核出 YOLO 的边界不一致，记成池子 **C93**（`PLAN.md` 7.3.4）。本项与 C93 相关但不同：C93 问的是「YOLO 的边界要不要统一」，C120 是用户明确要**新增一个「完全权限」选项**。

### 2.6 影响面（按 AGENTS 1.5 摊开：这是公共路径，不是一行枚举）

**公共路径**：① 所有工具调用都过 `decideToolCall`；② 所有带路径的文件工具都过 `resolveInsideWorkspace`；③ 审批模式要从服务端一路传到接口、前端菜单、请求观察页。

| 位置 | 今天管什么 | 若做完全权限为何要动 |
|---|---|---|
| `lib/approval-mode/index.ts:19-35` | 模式类型、`parseMode`、按会话存 Map | 加一个新值并让 env 默认也能解析（若允许的话） |
| `app/api/chat/approval-mode/route.ts:50-56` | POST 时白名单校验 mode | 接受新值，否则前端切不过去（400） |
| `app/api/chat/_pipeline/approval/index.ts:102-146` | 纯决策函数 | 新档要跳过 secret / 越界 / 弹框 |
| `lib/tools/path-utils/index.ts:39-51` | 文件工具的围栏 | 完全权限下必须能放行根外 / 软链目标 |
| `lib/tools/index.ts:168-182`、`201-209` | `ToolContext` + 8 个文件工具工厂接 `(workspaceRoot, permits)` | 围栏怎么知道"现在是完全权限"——要经过这里（或扩 `permits`） |
| `app/api/chat/_pipeline/context/index.ts:57-85` | 每请求造一份 `ToolContext` / 新 `permits` | 若按请求快照模式，中途切换的生效语义要定 |
| `app/services/chat/types.ts:56-63` | 前端侧 `ApprovalMode` 联合类型（与 lib 各写一份） | 新值要同步，否则前端类型不认 |
| `app/lib/approval-modes.ts:20-37` | 菜单文案（label / description） | 加「完全权限」一项及人话说明 |
| `app/lib/use-approval-mode.ts:14-58` | 按会话缓存 / 读写模式 | 一般不用改，但新值会流经它 |
| `app/components/approval-mode-menu/index.tsx` | 渲染下拉选项 | 选项加「完全权限」+ 确认框；触发器「审批」两字改盾牌图标、相关文案统一「权限模式」（2.9）。**属于 UI 改动** → 已出 demo，等用户看过再改 `app/` |
| 复用 `app/components/ui/modal`（可能加一档确认框尺寸）+ `app/components/approval-mode-menu/index.tsx` | 现有 modal 只有 wide / form / picker 三档定高；菜单目前没有确认步骤 | 从其他档切到完全权限前弹确认框；必须勾选才能启用（2.8）。**复用现有 modal + 现有 `AlertTriangleIcon` + 原生复选框**，不新建 DSH 风格弹框组件 |
| `app/lib/request-view.ts:59`、`app/api/chat/_pipeline/request-view/index.ts:140`、`app/components/request-pane/summary.tsx` | 请求观察页显示当前模式（复用 `approvalModeLabel`） | 读数标签 `审批模式` → `权限模式`（2.9）；复用文案的话档名自动显示 |
| `app/components/ui/icons/index.tsx`、`app/components/approval-dialog/index.tsx:137-139` | 图标库（现无盾牌 / 大脑）；审批卡底部提示「用上方的『审批』模式」 | 按 AGENTS 11.10 从 lucide 抄 `shield` 与 `brain` 路径，新增 `ShieldIcon` / `BrainIcon`；底部提示改「用上方的权限模式（盾牌图标）」（2.9） |
| `app/components/model-picker/index.tsx:291-315`、`model-picker.module.css:64-69` | 思考触发器显示 `思考 high ▾` | 「思考」两字改 `BrainIcon`（lucide `brain`，已选）；值 / 读屏名称不变 |
| `lib/config/index.ts:177-189` | `approval.mode` 默认值（env `APPROVAL_MODE`）与注释 | 注释要更新；是否允许 env 默认设成完全权限待定 |
| `doc/plan/b1-approval.md` 的「三个模式的现状一页说清」 | 现状快照 / 总表 | 收口时补记，否则文档与代码漂 |

**测试现状**（改动时要一起扩充 / 保住的约定）：

- `app/api/chat/_pipeline/approval/index.test.ts`：bypass 界内放行（89-94）、bypass 越界 block（338-344）、secret 先于越界（355-361）、never 拒绝、注解规则等。
- `lib/approval-mode/index.test.ts`：模式按会话隔离（4-25）。
- `lib/tools/path-utils/index.test.ts`：围栏 + 一次性通行证（40-190 左右）。

**规模粗估（没查清的部分照实说）**：

- 涉及模块：审批判定（app 层） + 路径围栏（lib 层） + 模式类型/接口 + 前端菜单/文案 + 风险确认（复用现有 modal：对比 DSH 的文案、必需勾选、小尺寸档位）+ 对应单测 + 2 份文档。粗估 C120 自己 **10–14 个源码 / 测试文件**（样式复用现有 modal；图标新增 `ShieldIcon` / `BrainIcon`），与 C116 共用若干文件，合批总量见 C116 详设 4.7（约 18–24 个文件），是一批工作、一条 `feat/` 分支。
- 是否碰红线文件 `lib/agent/index.ts`：**预计不碰** —— 现有 `beforeToolCall` 钩子已接住顶层与嵌套调用（`app/api/chat/_pipeline/index.ts:183-191`）；除非选择改引擎侧传递模式。最终以 diff 为准。
- 围栏方案（详设 4.3 已定）：扩 `EscapePermits` 的 `setUnrestricted` / `isUnrestricted`，不改 `ToolContext` / 8 个工具工厂签名。
- 另一个没查清的：模式中途切换对"正在跑的这一轮"的快照语义（见 Q3）。

### 2.7 不是审批、但也会「拦」的地方（需要确认是否在范围内）

| 东西 | 具体例子 | 位置 | 说明 |
|---|---|---|---|
| `web_fetch` 的 SSRF 防护（服务端请求伪造：防模型被骗去访问本机 / 内网地址） | `web_fetch({ url: "http://127.0.0.1:3000/" })` 在任何模式都被拒，报「loopback 地址」 | `lib/tools/web-fetch/ssrf/index.ts:27-58`；`lib/tools/web-fetch/index.ts:15-17` | 它不是审批闸门，是 web_fetch 自动放行时的安全闸。完全权限要不要连它也关了？ |
| 引擎前置检查 | 调不在可见工具名单里的工具 → `Tool not found`；`signal` 已取消 → 中止；超过最大轮数 → 停 | `lib/agent/tool-call/index.ts:78-122`；`lib/agent/index.ts` 轮数护栏 | 这些不是权限拦截（属于"调用不存在 / 已取消 / 到上限"），预研默认**不在**本项范围 |
| `write_note` 的文件名净化 | 文件名里的 `/` `\` 被替换成 `-`、固定写到 `notes/` 下 | `lib/tools/write-note/index.ts:39-47` | 工具本身的功能限制，不是审批；默认不动 |

### 2.8（2026-12-23）从其他档切到「完全权限」必须弹风险确认框 —— 内容/行为照 DSH，样式用本项目现有组件

用户追加原话：

> 「还有就是当我从其他审批模型切换到完全审批的时候一定要出现 弹框 明确告知用户 存在的风险 文案和样式你直接抄 dsh的」
>
> 后续明确：「DSH 风险确认框 内容保持一致 样式不需要完全一模一样 基于当前项目现有的组件就行了 更新一下md」

#### DSH 怎么做（一手）

- 选中后的处理（`E:\agents-read\deepseek-harness\packages\client\ui-permission-presets\src\client\PermissionSelect.tsx:118-129`）：
  - `id === selection.currentValue` → 什么都不做（已经是这一档，不弹框）；
  - `id === FULL_ACCESS`（或 `AUTO_REVIEW`）→ 先关菜单、`setAcknowledged(false)`、打开风险确认框；**不直接切换**；
  - 其他档 → 直接 `submit(id)`。
- 确认框由共享原语 `RiskConfirmation` 渲染（`PermissionSelect.tsx:201-216`；原语 `E:\agents-read\deepseek-harness\packages\client\ui-primitives\src\client\RiskConfirmation.tsx:29-78`）：
  - 居中模态（`Modal`，`tone="warning"`：标题左侧琥珀色警告三角）+ 右上角关闭按钮；
  - 正文一段风险说明；
  - 一个复选框，标签是「我已了解风险，并愿意继续」；**未勾选时「启用完全权限」按钮是禁用的**（`RiskConfirmation.tsx:57-64`：`disabled={disabled || !acknowledged}`）；
  - 底栏：左「取消」（outline 按钮），右「启用完全权限」（primary 按钮）；关闭（× / 取消 / 遮罩 / Esc）都不切模式；
  - 每次重新打开都从「未勾选」开始（`PermissionSelect.tsx:124`）。
- DSH 有两套文案：设置页（默认给**新会话**用，`locales.ts:7-20`）写的是「新会话将减少确认步骤…」；当前会话的权限选择器（`locales.ts:42-60`）写的是「智能体将减少确认步骤…」。**我们抄当前会话这一套**（和我们的底部菜单一致：切的是当前会话）。

#### 要抄的简体中文文案（当前会话版，逐字）

- 标题：`确认启用完全权限？`
- 说明：`启用完全权限后，智能体将减少确认步骤，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任当前任务时使用。`
- 复选框：`我已了解风险，并愿意继续`
- 取消按钮：`取消`
- 确认按钮：`启用完全权限`
- 关闭按钮的无障碍名：`关闭`

（出处：`E:\agents-read\deepseek-harness\packages\client\ui-permission-presets\src\client\locales.ts:42-60`。）

#### 样式：沿用本项目现有组件（用户 2026-12-23 拍板）

用户原话：「DSH 风险确认框 内容保持一致 样式不需要完全一模一样 基于当前项目现有的组件就行了」→ **只沿用 DSH 的内容与行为（文案、风险提示、必需勾选）；样式不照搬 DSH 的数值。**

- 弹框壳：复用 `app/components/ui/modal` —— 它已有 portal、Esc 关闭、焦点圈定（Tab 不跑出弹框）、关闭后归还焦点、标题 / 正文 / 底栏。它目前只有 `wide` 880 / `form` 560 / `picker` 680 三档**定高**；确认框没有现成的小尺寸档 —— 给 `ui/modal` 加一档小确认框尺寸（必要时加点警告标题样式）是本次要做的改动；**不新造一套 DSH 风格组件**。
- 警告图标：复用现有 `AlertTriangleIcon`（`app/components/ui/icons/index.tsx`），放在标题里；不新增图标。关闭按钮沿用 `ui/modal` 自带的实现。
- 复选框：用原生 `<input type="checkbox">`（仓库已有先例：`app/components/directory-browser/index.tsx:93`、`app/components/models-add-dialog/builtin-fields.tsx:143`），沿用项目现有字色 / 间距；如要自定义勾选样式，现有 `CheckIcon` 可直接用。
- 颜色 / 字号 / 圆角 / 阴影 / 按钮：一律用 `app/globals.css` 现有 token 与现有弹框 / 按钮样式，不引入 DSH 的 `--dsw-*` 变量。

#### 落到 statve 的差距（事实）

- 我们的菜单 `ui/menu` 今天选中就直接调 `onChange`（`app/components/approval-mode-menu/index.tsx:44-49`），**没有确认步骤**；要加在「选中 → onChange」之间（只有目标为完全权限、且与当前不同才弹）。
- 风险确认框本体：复用共用弹框 `app/components/ui/modal`（加一档小确认框尺寸 / 警告标题形态即可），里面放 DSH 那段风险说明、原生复选框与两个按钮；用现有 `AlertTriangleIcon`、现有关闭实现与现有按钮样式。**不需要新图标、新依赖，也不做 DSH 的 440px / 28px 圆角等像素级还原。**
- DSH 行为提醒：DSH 的可见选择器要勾选确认，但直接输入完整 `/permission danger-full-access` 命令是直接切换的（`README.zh.md:12`、`34`）。我们目前没有斜杠权限命令，正常入口就是这个菜单；**默认只拦菜单里的选择**（改 UI），POST 接口沿用现有校验。如果你要求「连直接调接口也拦」，需要另加服务端确认字段 —— 目前没这个需求。

### 2.9（2026-12-23）工具栏前缀改图标：审批 → 盾牌，思考 → 大脑；文案统一叫「权限模式」

用户原话：「为啥叫审批 这个文案我一直觉得有歧义 可不可以把 审批两个字 改成图标」→ 随后确认「单个盾牌图标 + 文字统一叫权限模式」。
同日追加：「思考要不要也换成图标 正好统一」→ 建议一起换（两侧都是「两字前缀 + 当前值」）；随后用户说「思考的图标丑了点 还有别的吗」→ 灯泡被否；给了 5 枚候选（brain / sparkles / activity / waves / brain-circuit）后，用户选定：**「brain 就这个」**。

- 现状：底部工具栏触发器写的是 `审批 建议 ▾`（`app/components/approval-mode-menu/index.tsx:51` 的 `<span className={styles.label}>审批</span>`），`Menu` 的 `label` 是 `审批模式：${current.label}`。文案里还有三处「审批模式」：审批卡底部提示 `用上方的「审批」模式`（`app/components/approval-dialog/index.tsx:137-139`）、请求观察页读数 `审批模式` / 说明 `模型与审批`（`app/components/request-pane/summary.tsx:30,56`）、409 文案 `…运行中不能切换审批模式`（C116 新加，见 c116 文档）。
- **拍板**：
  - 触发器：去掉 `审批` 两字，放一个 **14px 盾牌图标**（lucide `shield`，填充无、描边 `currentColor`、`stroke-width 1.75`）；右侧档名（建议 / YOLO / 禁止 / 完全权限）与箭头不动。图标纯装饰（`aria-hidden`），悬停 `title` / 读屏 `aria-label` 都写 `权限模式：${当前档名}`。
  - 图标新增按 AGENTS 11.10：`app/components/ui/icons/index.tsx` 加 `ShieldIcon`（从 lucide 抄路径 + ISC 署名）；业务组件里不写内联 `<svg>`。颜色走现有 `--ink-mid` / 胶囊样式不动。
  - **思考触发器一起统一 → 已选 `brain`（大脑）**：`思考 high ▾` 的「思考」两字去掉，换 **14px 大脑图标** —— lucide `brain` 的路径（lucide-static v1.75.0）按 AGENTS 11.10 新增到 `app/components/ui/icons/index.tsx` 的 `BrainIcon`；原先的 `LightbulbIcon`（灯泡）不用。当前值（high / low 等）保留；`aria-label` 原本就是 `思考强度：${current}`，悬停 `title` 也用同一句；思考面板的 `aria-label="思考强度"` 不变。图标与盾牌统一 14px、`--ink-mid`、同样留在现有胶囊内。其余候选（sparkles / activity / waves / brain-circuit）只在 demo 里留着回看，不落地。
  - 统一后的工具栏：`[盾牌 建议 ▾] … [大脑 high ▾] [模型名 ▾] [发送]`。
  - 用户可见文案统一用「**权限模式**」：审批卡底部提示 → `用上方的权限模式（盾牌图标）`；请求观察页读数 → `权限模式`、说明 → `模型与权限`；409 → `该会话正在运行，运行中不能切换权限模式`。
  - 代码内部的名字（`ApprovalMode`、`approval-mode` 模块 / 路由）**不改**，只改用户可见文案，免得牵动 C116 的存储与接口。
- **demo 已出**：`workspace/prototype-permission-icon.html`（改前 vs 改后并排，改后已定为大脑；悬停盾牌 / 大脑看 `权限模式：建议`、`思考强度：high`；点盾牌展开真实档位 / 说明；另有四种档名宽度、5 枚思考候选回看、文案对照表）。按 AGENTS 11.8，等用户看过确认后才改 `app/`。

## 三、原状态格原文存档

不适用：C120 是新增行，没有从旧状态格搬过来的原文。

## 四、详细设计

按 2026-12-23 的口径（C116 同批）：**新增第四档 `full`（界面名：完全权限），原有三档保持不变**；范围取**甲** —— 连工作空间外、软链 / junction、secret 文件名也全部放行（用户原话「所有的操作都不会拦截」）；从其他档切到它必须先过 **DSH 同内容的风险确认框**（用现有组件做）；用户可见文案统一「权限模式」，工具栏「审批」→ 盾牌图标、「思考」→ `brain` 图标（2.9）。持久化 / 409 / 运行中禁用 / settings 写入走 C116 详设；**不关** `web_fetch` 的 SSRF 地址闸（2.7）；挂起审批的 Promise 不持久化。demo 已确认，细节见 2.8 / 2.9。

### 4.1 类型与模式定义

- `lib/approval-mode/index.ts`（C116 之后只剩纯函数）：`ApprovalMode` 为 `"suggest" | "bypass" | "never" | "full"`；`parseStoredApprovalMode` 接受四值；默认（config / `APPROVAL_MODE`）仍只接受原三档（写 `full` 回退 `suggest`）。
- `app/services/chat/types.ts:56-63`：前端 `ApprovalMode` 联合加 `"full"`。
- `app/lib/approval-modes.ts:20-37`：新增一项，建议顺序 **建议 / YOLO / 完全权限 / 禁止**：
  - `value: "full"`, `label: "完全权限"`, `description: "所有操作都不再拦截，直接执行"`（人话；确认框里有完整风险说明）。
  - 顺带把 YOLO 的旧描述「重启恢复」改成现在的真实行为（C116 之后持久化在 settings 里）并写清范围：`除工作空间越界和 secret 文件外全部放行`；建议 / 禁止的描述不变。
- `app/api/chat/approval-mode/route.ts` 的 POST 校验接受第四个值 `full`；GET 返回的 mode 可含 `full`（C116）。

### 4.2 审批判定：`full` 直接放行（`app/api/chat/_pipeline/approval/index.ts`）

在 `decideToolCall` 最前面（`blockSecretWrite` 与 `classifyEscape` **之前**）加：

```ts
const approvalMode = ctx.getApprovalMode(); // 类型换成 import type { ApprovalMode }
if (approvalMode === "full") return applyDefaultArguments(call);
```

- 这样 `secret` 文件名硬拦、`linked`/`outside` 越界拦截、`never` 判定、`needsConfirm` 弹框全部跳过；`applyDefaultArguments` 只做 `list_files` 缺 path 时补 `"."` 的等价改写，不拦截。
- `ApprovalContext.getApprovalMode` 的返回类型从内联三值联合改成 `ApprovalMode`。
- `bypass` / `never` / `suggest` 的既有分支一个字不改（旧用例保持绿）。

**新增单测（`app/api/chat/_pipeline/approval/index.test.ts`）**：
- full + `write_file` 写名字含 `secret` 的路径（工作空间内 / 外各一）→ `allow`；
- full + 工作空间外 `write_file` / `read_file` → `allow`；
- full + 指向工作空间外的软链 / junction 路径 → `allow`；
- full + `bash`（destructiveHint）→ `allow`；
- 对照：bypass 的 secret / 越界仍 `block`，never 仍拒绝，suggest 仍 `request`（原有测试保留）。

### 4.3 执行期围栏：`unrestricted` 一次性（每个请求）开关

因为 `decideToolCall` 放行后，工具体里还会过 `resolveInsideWorkspace`（见 2.3），所以要同时把围栏打开：

- **扩展 `EscapePermits`**（`lib/permission/tool-escape/index.ts:123-142`）：

  ```ts
  export type EscapePermits = {
    grant(targets: string[]): void;
    consume(target: string): boolean;
    /** 完全权限：本请求内放行所有越界目标（含 softlink/junction），不去消费一次性凭据 */
    setUnrestricted(enabled: boolean): void;
    isUnrestricted(): boolean;
  };
  ```
  `createEscapePermits()` 内部加 `let unrestricted = false`（默认 false；`setUnrestricted` 赋值；`isUnrestricted()` 返回它）。仍由 `toolContextForWorkspace` 每请求新建一份 permits。
- **围栏主入口**（`lib/tools/path-utils/index.ts:39-51`）：在 `inspectPath` 之后：
  ```
  if (verdict.kind === "inside") return verdict.target;
  if (permits?.isUnrestricted() === true) return verdict.target;
  // 其余：现有 permits.consume 或 throw 不变
  ```
  放行时返回 canonical target（realpath 后的），与今天一次性通行证返回的同一个路径。
- **接线**（`app/api/chat/route.ts` 的 `handleToolApproval`）：新的 `approvalMode` 参数（C116 从 store 快照算出）；在调用 `decideToolCall` 之前 `toolContext.permits?.setUnrestricted(approvalMode === "full")`，并把这个 mode 传给 decision 的 `getApprovalMode: () => approvalMode`。所有工具调用（顶层 + codemode 嵌套）都走同一个 `beforeToolCall`，所以标记一定在工具体执行前设好。**不改 `ToolContext` / 8 个工具工厂的签名**；生产路径的 `toolContextForWorkspace` 一定会带 permits。
- **切回来**：per-request permits 每次新请求重建；C116 禁止 run 中切模式 ⇒ 新请求（新 run）才会用新档；full 时不会消费一次性 permit，切回 suggest 后新请求的越界照旧要求一次性凭据。
- **测试**：
  - `lib/permission/tool-escape/index.test.ts`：默认 unrestricted=false；`setUnrestricted(true)` 后 `isUnrestricted()`=true；关掉恢复；
  - `lib/tools/path-utils/index.test.ts`：unrestricted=true 时工作空间外路径、工作空间内软链 / junction 都返回 canonical target、不消耗 permit；unrestricted=false 时照旧抛「路径越界」。
  - 若想再稳一层，可在 `handleToolApproval` 抽一个纯 helper（`syncFenceMode(permits, mode)`）做单测；实现时看测试成本决定。

### 4.4 前端：菜单 / 风险确认框 / 图标 / 文案

**审批菜单（`app/components/approval-mode-menu/index.tsx` + `approval-mode-menu.module.css`）**
- 新增 props：`disabled?: boolean`（C116：`Composer` 传 `run.loading`；`Menu` 加 `disabled` 支持——见 C116 4.6）。
- 选中处理：
  - `value === mode` → 什么都不做（Menu 自己会关）。
  - `value === "full"` 且当前不是 full → `setAcknowledged(false)`，打开确认框（`confirming=true`）；**不调用 `onChange`**。
  - 其他档 → 直接 `onChange(value)`。
- 确认框：复用 `app/components/ui/modal`（`ui/modal` 新增 `size="confirm"`：宽 `min(440px, 100%)`、高度 auto、`max-height: calc(100dvh - 64px)`，其余 portal / Esc / 焦点圈定 / 归还焦点 / 遮罩点击等全部沿用现有实现）；不改其他三档弹框。`title` 传 ReactNode：`<span className={styles.confirmTitle}><AlertTriangleIcon size={18} />确认启用完全权限？</span>`（`AlertTriangleIcon` 现有；warning 色用现有 `--pen-signal-ink` / `--ink-mid` token，不引入 DSH 变量 / 新依赖）。
- **文案逐字照 2.8**（当前会话版）：
  - 标题 `确认启用完全权限？`
  - 正文 `启用完全权限后，智能体将减少确认步骤，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任当前任务时使用。`
  - 复选框 `我已了解风险，并愿意继续`
  - 按钮 `取消` / `启用完全权限`（`ui/modal` 的关闭按钮无障碍名已是「关闭」）
- 行为：
  - 勾选前「启用完全权限」`disabled`；勾选后才可点；
  - 点「启用完全权限」→ `onChange("full")`，关框并重置勾选；
  - X / 取消 / Esc / 点遮罩（`ui/modal` 的 onClose）→ 只关框、不改模式、重置勾选；
  - 每次打开都从未勾选开始；已处于 full 时再选 `完全权限` 不弹框；
  - 从「建议 / YOLO / 禁止」任何一档切到 full 都必须经过它（切换菜单只有一个入口）。
- 样式：确认框文字 / 复选框用现有全站字号与墨色；原生 `<input type="checkbox">` + label；底栏按钮沿用项目现有弹框按钮样式（主按钮实心墨色、取消幽灵/描边），不要求与 DSH 像素级一致（2.8 的样式决定）。

**图标（`app/components/ui/icons/index.tsx`，按 AGENTS 11.10）**
- 新增 `ShieldIcon`（lucide `shield`，24 grid、stroke 1.75）、`BrainIcon`（lucide `brain`）—— 路径按 **lucide-static v1.75.0** 的 `icons/shield.svg` / `icons/brain.svg` 抄，文件头保持 ISC 署名 / 版本说明；`LightbulbIcon` 保留给思考行，不用于工具栏。`app/components/ui/icons/index.test.tsx` 的图标清单同步更新。
- 审批触发器：删掉 `<span className={styles.label}>审批</span>`，换成 `<ShieldIcon size={14} className={styles.permissionIcon} />`（`color: var(--ink-mid)`），保留当前档名与 `ChevronDownIcon`；`Menu` 的 `label`（aria-label）改成 `权限模式：${current.label}`；`Menu` 加 `triggerTitle` 透传到触发的 `title`，值为同一句（悬停可见）。
- 思考触发器（`app/components/model-picker/index.tsx:291-315`）：删掉 `<span className={styles.pillLabel}>思考</span>`，换成 `<BrainIcon size={14} className={styles.reasonIcon} />`；当前档位（high / low / …）与箭头保留；`aria-label` 保持 `思考强度：${reasoning.current ?? ""}`，并加 `title` 同一句；`model-picker.module.css` 加 `.reasonIcon { flex:none; color: var(--ink-mid); }`，移除已无引用的 `.pillLabel`。
- 工具栏视觉：`[ShieldIcon 建议 ▾] … [BrainIcon high ▾] [模型名 ▾] [发送]`；与 2.9 demo 一致。

**文案统一（grep 可见处）**
- `app/components/approval-dialog/index.tsx:137-139` 底部提示 → `只放行这一次。想整轮不打断，用上方的权限模式（盾牌图标）。`
- `app/components/request-pane/summary.tsx:30,56` → `模型与权限` / `权限模式`。
- 409：`app/api/chat/approval-mode/route.ts` 用 `该会话正在运行，运行中不能切换权限模式`（C116 4.5 已写）。
- 代码内部名（`ApprovalMode` / `approval-mode` 模块 & 路由 / `APPROVAL_MODE` 环境变量）不改。

### 4.5 影响文件（在 C116 的列表上叠加）

- 判定与围栏：`app/api/chat/_pipeline/approval/index.ts`（+test）、`app/api/chat/_pipeline/approval/index.test.ts`、`lib/permission/tool-escape/index.ts`（+test）、`lib/tools/path-utils/index.ts`（+test）、`app/api/chat/route.ts`（`handleToolApproval` 的 mode / permits 接线，C116 同文件）。
- 模式 / 文案 / 类型：`lib/approval-mode/index.ts`（C116 同文件，四值解析）、`app/services/chat/types.ts`、`app/lib/approval-modes.ts`、`app/api/chat/approval-mode/route.ts`（C116 同文件，校验四值）。
- UI：`app/components/approval-mode-menu/index.tsx`（+`approval-mode-menu.module.css`）、`app/components/model-picker/index.tsx`（+module.css）、`app/components/ui/modal/index.tsx`（+module.css）、`app/components/ui/icons/index.tsx`（+test）、`app/components/approval-dialog/index.tsx`、`app/components/request-pane/summary.tsx`。
- 复用的 demo：`workspace/prototype-permission-icon.html`（已确认）。

### 4.6 验证与提交切分

- 单测见 4.2 / 4.3 的清单；前端交互（确认框 / disabled / 图标 / 文案）按 AGENTS 留给用户人眼；至少 `tsc --noEmit`、全量 `vitest run`、`pnpm lint`、`node scripts/check-plan.mjs`、`node scripts/check-icons.mjs` 通过。
- 提交切分建议（提交前仍按 AGENTS 展示并等确认；预计不碰红线 `lib/agent/index.ts`）：
  1. C116 `feat: persist approval mode in session settings`（类型 / store / helpers / 路由 / 前端 error + disabled）；
  2. C120 `feat: add full-access permission mode`（判定 + 围栏 + 模式类型 / API）；
  3. C120 UI `feat: permission mode warning dialog and icons`（确认框 + 图标 / 文案）；
  4. 文档交付记录。

## 五、验收（可验证标准）

- [ ] **B1 审批判定（全放行）**：`decideToolCall` 在 `full` 下：`write_file` 目标含 `secret`（工作空间内 / 外）、工作空间外路径、指向工作空间外的软链 / junction、`bash`（destructive）一律 `allow`（list_files 缺 path 仍是等价 rewrite）；不弹 `request`、不 `block`。原有三档的测试全部保持绿（bypass 仍拦 secret / 越界 / linked；never 仍拒绝；suggest 仍弹框）。
- [ ] **B2 执行期围栏**：`createEscapePermits().setUnrestricted(true)` 时 `resolveInsideWorkspace` 对工作空间外与软链 / junction 返回 canonical target、不消费一次性凭据；`setUnrestricted(false)` 后恢复抛「路径越界」。整体验收（真机 / 集成）在 full 下模型写工作空间外文件和经工作空间内 junction 写外部文件都**成功**（无弹框）；同一路径在「建议」下仍弹危险框 / 在 YOLO 下仍 block；新请求切回「建议」后行为恢复。
- [ ] **B3 风险确认框**：从「建议 / YOLO / 禁止」任一档选中「完全权限」→ 弹 `ui/modal` 确认框，标题 / 正文 / 复选框 / 两按钮与 2.8 逐字一致；未勾选时「启用完全权限」`disabled`；勾选后才能点；点它才发 `onChange("full")` 并切换；取消 / X / Esc / 遮罩只关闭、不切模式；每次打开都是未勾选；已处于完全权限时再选它不弹；切到其它档不弹。
- [ ] **B4 图标与文案**：工具条显示「ShieldIcon + 当前权限档名」、思考入口显示「BrainIcon + 当前档位」，没有「审批」「思考」这两个前缀字；悬停 / 读屏为 `权限模式：${档名}`、`思考强度：${档位}`；`approval-dialog` 提示与请求观察页读数已改为「权限模式」；`check-icons` 通过；`LightbulbIcon` 仍在思考行使用（未被删）。
- [ ] **B5 与 C116 联动**：选 full 后 `session.jsonl` 最新 settings 含 `"approval":"full"`（带 model / reasoning）；刷新 / 重启仍读到 full；切模型 / 思考档位不冲掉 full；切审批档位不冲掉 model / reasoning；其它会话不受影响；`globalThis.__approvalModes` 已无。
- [ ] **B6 运行中防护**：run 进行中权限菜单 `disabled`（点不开）；直接 POST 返回 409 `{error:"该会话正在运行，运行中不能切换权限模式",code:"session_busy"}`、不写 settings；竞态下 `Composer` 的 `role=alert` 提示显示该文案。
- [ ] **B7 自动检查 / 红线**：`tsc --noEmit`、全量 `vitest run`、`pnpm lint`、`node scripts/check-plan.mjs`、`node scripts/check-icons.mjs` 全过；`git diff --name-only` 不出现 `lib/agent/index.ts`。UI 正确性由用户人眼按 demo 验收（AI 不自行截图）。

## 六、拍板口径与遗留

- **Q1 范围 → 按甲**：以用户原话「所有的操作都不会拦截」为口径（越界、软链 / junction、secret 文件名全部放行），详设按甲写。代价已认：模型可读写运行账号能访问的任意文件（与 YOLO 下 bash 已具备的能力对齐）；模式按会话持久化，只在当前会话生效。
- **Q2 → 新增第四档「完全权限」，今天的 YOLO / 禁止 / 建议 一字不改**；C93（YOLO 边界是否统一）保持池子原样，不并入本项。
- **Q3 → 作用范围 / 持久化按 C116**；风险确认按 2.8；挂起审批卡那个问题已由 C116 的 A 决定自然解决（run 进行中不能切模式，等结束 / 停止后再切，下一轮按新档生效）。
- **Q4 → `APPROVAL_MODE` 环境变量默认只接受原三档，写 `full` 也回退 `suggest`**；「完全权限」只能由用户在界面上显式确认后按会话设置。
- **Q5 → 不关 `web_fetch` 的 SSRF 地址闸**（本项只解权限 / 文件围栏两道闸；它仍按原样拦 loopback / 内网）。引擎的「工具不存在 / 已取消 / 到最大轮数」不是权限拦截，不改。
- **demo 已用户确认**：`workspace/prototype-permission-icon.html`（审批→盾牌、思考→`brain`；2.8 的确认框文案 / 行为已定，样式复用现有 `ui/modal` 等，不要求 DSH 像素级一致）。

## 七、实施补记（2026-12-23，已交付）

已按详设实现（与 C116 同分支 `feat/full-permission-settings`）：

- 判定：`app/api/chat/_pipeline/approval/index.ts` 在 `decideToolCall` 最前判断 `ApprovalContext.getApprovalMode() === "full"` → `applyDefaultArguments(call)`，跳过 secret / 越界 / 弹框；`ApprovalContext.getApprovalMode` 类型改成 `ApprovalMode`（含 `full`）。
- 围栏：`lib/permission/tool-escape/index.ts` 的 `EscapePermits` 加 `setUnrestricted` / `isUnrestricted`；`lib/tools/path-utils/index.ts` 在 `inspectPath` 越界后、消费一次性凭据前检查 unrestricted；`app/api/chat/route.ts` 的 `handleToolApproval` 收到 run 的 `approvalMode` 后先 `toolContext.permits?.setUnrestricted(approvalMode === "full")` 再 `decideToolCall`。
- UI：`app/components/approval-mode-menu/index.tsx` 加 `full` 选项与风险确认框：复用 `ui/modal`（新增 `size="confirm"`：`width:min(440px,100%)` / height auto）、现有 `AlertTriangleIcon`、原生 checkbox；标题 / 正文 / 复选框 / 按钮逐字按 2.8；未勾选禁用「启用完全权限」，取消 / 关闭不切模式，每次打开重置勾选，已有 full 再选不弹，`initialFocusRef` 聚焦复选框。在 `approval-mode-menu.module.css` 加 title / description / checkbox / footer 样式（全部用现有 token）。
- 图标 / 文案：`ui/icons/index.tsx` 加 `ShieldIcon`（lucide `shield`）与 `BrainIcon`（lucide `brain`），均为 lucide-static v1.75.0 路径；`icons/index.test.tsx` 的描边清单同步。权限触发器去掉「审批」两字 → 盾牌 + 档名，`aria-label` / `title` 都是 `权限模式：…`；思考触发器去掉「思考」两字 → `BrainIcon` + 档位，`title` / `aria-label` 都是 `思考强度：…`。`APPROVAL_MODES` 加「完全权限」，顺序 建议 / YOLO / 完全权限 / 禁止；YOLO 描述改成「除工作空间越界和 secret 文件外全部放行」，完全权限描述「所有操作都不再拦截，直接执行」。审批卡底部提示、请求观察页读数 / 说明、409 文案统一为「权限模式」。
- **验证**：`tsc --noEmit` 通过；全量 `vitest run --pool=threads` 123 passed files / 1669 passed tests（2 skipped），新增 full 判定（secret / 越界 / 软链 / bash / list_files / 旧三档对照）、unrestricted 围栏（越界 / 软链 / 开关）、图标规格等用例；`pnpm lint`、`check-icons`、`check-motion`、`check-plan` 通过；`lib/agent/index.ts` 未改。
- **未做 / 留给用户**：没起 dev server 做真实 API 冒烟、没浏览器操作 / 截图（按 AGENTS：UI 由用户人眼验收）。请在你的 dev server 里按 B3 点一遍确认框（取消 / X / Esc / 勾选 / 启用），并按 B2 实际验证「完全权限下越界与软链能写、切回建议后恢复弹框」。
