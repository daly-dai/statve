# C116 审批模式持久化到会话 settings —— 详细设计与验收

> 状态：**已交付（2026-12-23）** —— 实现已提交（`feat/full-permission-settings` 分支）。
> 预研日期：2026-12-23。此前只更新 plan + 读代码，**没有改产品代码**。

## 一、需求（池子行原文）

> **C116 · 审批模式持久化到会话 settings**：审批模式不要放在全局变量里（刷新 / 重启会丢）；和模型、思考档位一起存进会话主日志的 `settings` 快照，刷新 / 重启 / 重开仍保留；旧会话没有记录时回退默认

用户原话：

> 「顺便把审批数据的存储改一下 之前是放在全局变量里面的刷新之后就没了 现在把他和 思考 模型等等一起放在settings 更新plan并开始功能预研」
>
> 后续补充（2026-12-23）：「第二条里面 切换审批 思考 和模型 这三个配置的时候 他们的逻辑不是应该差不多吗 里面唯一有区别的就是 切换模型的时候需要同时更新一下思考等级」

**范围口径（先记下，可确认）**：本项持久化的是**审批模式**（建议 / YOLO / 禁止，以及 C120 要加的「完全权限」）。挂起中的审批请求（`lib/toolApproval.ts` 里 `toolApprovals` 那张 Promise 表）是一次 run 的运行态，**不持久化**、重启后不应该恢复。

## 二、依据

### 2.1 现状：审批模式住在全局变量里

- 类型与存取：`lib/approval-mode/index.ts:19-35` —— `ApprovalMode = "suggest" | "bypass" | "never"`；真正的存储是 `globalThis.__approvalModes` 里的 `Map<sessionId, ApprovalMode>`（`globalThis` 是 Node.js 里跨模块共享的全局对象）。`getApprovalMode` 没设过 → `config.approval.mode`（默认 `suggest`，可被 `APPROVAL_MODE` 覆盖，`lib/config/index.ts:177-189`）；`setApprovalMode` 只写这个 Map。
- 接口：`app/api/chat/approval-mode/route.ts:30-58` GET / POST；POST 校验 sessionId 与三个值后调 `setApprovalMode`。文件头注释明说「内存态；服务重启恢复默认」。
- 谁在读：
  - `app/api/chat/route.ts:334-339`：每次工具调用前 `getApprovalMode: () => getApprovalMode(sessionId)`（实时读 Map）；
  - `app/api/request/route.ts:49-66`：请求观察页，已经建好 store 后调 `getApprovalMode(sessionId)`；
  - `app/api/chat/_pipeline/approval/index.ts:64-68`：纯决策函数只收 `getApprovalMode: () => ...`。
  - 前端：`app/services/chat/index.ts:115-130`（GET / POST）；`app/lib/use-approval-mode.ts:14-58`（按当前 sessionId GET；本地 state 初值 `modes[sessionId] ?? "suggest"`）。
- ⚠️ 现象与代码的差异（待核实）：`useSessions` 会把当前会话写进 URL 的 `?session=`（`app/lib/use-sessions.ts:84-90`），刷新时 `useApprovalMode` 也会重新 GET；**同一个服务进程内**按代码 Map 还在，理论上浏览器刷新不会丢。用户实测「刷新之后就没了」——可能是 Next dev 刷新时服务重启 / 热更新清空了 globalThis，或切到了别的会话。预研阶段没有证实根因；但落进 `session.jsonl` 的 `settings` 之后，持久化由磁盘文件保证，不再依赖进程内存。

### 2.2 已有地基：模型与思考档位已经住在会话 settings 快照

- 类型：`lib/types.ts:272-284` —— `SessionSettings = { model?: SessionModelRef; reasoning?: string }`；`lib/types.ts:320-332` 的 `settings` 条目：`model` 必填、`reasoning` 可选，注释原话「以后加审批等设置只扩展这个对象，不再新增顶层条目类型」。
- 写 / 读：`lib/session/store/index.ts:208-226` 的 `appendSettings({ model, reasoning? })` 追加一条**完整快照**；`lib/session/store/index.ts:235-254` 的 `getLatestSettings()` 按写入顺序折叠（`settings` 整份替换当前状态；旧的 `model` / `reasoning` 条目只读兼容）。`lib/session/store/index.ts:14` 的头部注释把 `settings` 写成「模型、思考档位」。
- **C25 已经替这项定过方向**（`doc/plan/c25-multi-provider.md:278-293`）：
  - 统一放 `session.jsonl` 的 `settings` 快照，**不新增 `settings.json`**；
  - 原话「以后需要持久化的审批也放同一对象」「后续加审批字段也遵守『读当前快照 → 改本字段 → 写完整快照』」；
  - 并发写明「不改并发写模型（两个同时改设置的请求仍是后写覆盖先写）」。
- 当前 settings 的**写入口**（加 approval 要一起看，否则会丢字段）：

  | 写入方 | 位置 | 现在写什么 |
  |---|---|---|
  | 切换模型 | `app/api/chat/model/route.ts:89-108` | `{ model: 目标模型, reasoning: 目标模型默认档位或省略 }`；运行中 409（33-38 行） |
  | 单改思考档位 | `app/api/chat/reasoning/route.ts:62-68` | `{ model: resolved.ref, reasoning: level }`；运行中 409（24-29 行） |
  | 首次 run 钉模型 | `app/api/chat/route.ts:121-129` | 会话还没有 settings.model 时写 `{ model, reasoning? }` |
  | 审批模式 | `app/api/chat/approval-mode/route.ts`（现在只写 Map） | 新加：要把完整 settings 快照写进文件 |

- 当前 settings 的**读入口**：`lib/models/runtime/index.ts:124-140`（模型 / 档位来自同一份快照）；`app/api/models/route.ts:21-29`；`lib/session/read/readouts.ts:110-115`（读数盘只用 model，与 approval 无关）。

### 2.3 关键发现（决定设计 / 工作量的地方）

1. **`settings` 是「整份替换」的快照，不是单字段补丁。**
   - 场景 A：用户切了审批模式 → 又切换模型。如果模型路由写的新 `settings` 里不带 `approval`，新快照会把 approval 清掉（`getLatestSettings` 整份替换）→ 刷新后模式又回默认。
   - 场景 B：审批路由只写 `{ approval: "full" }`、不带 model / reasoning → 最新快照不含 model / reasoning（`SettingsEntry.model` 还要求必填）→ 模型选择被清空 / 回退默认。
   - ⇒ 每个写入口都必须遵守 C25 的「读当前快照 → 改本字段 → 写完整快照」。**按建议选 B**：在 store 加一个统一的 `updateSettings(patch)` 之类入口，内部读当前快照再追加完整快照（避免 4 个入口各自手写、以后漏字段）；具体签名在详细设计里定。
2. **运行中能不能切审批模式？现状可以，落盘后会出现同一会话文件的多实例写入问题。**
   - 现状：审批菜单没有 disabled（`app/components/composer/index.tsx:202-205` 只传 mode / onChange）；每次工具调用都实时读 globalThis Map，所以 run 进行中切模式，后面的工具调用马上生效。C120 预研里「审批卡正挂着 + 切完全权限」就是这种场景。
   - 现有写 settings 的两个路由在 `runHub.hasActive(sessionId)` 时返回 409（model / reasoning），而 approval-mode 现在没有这个守卫。原因是同一会话若同时有多个 store（会话存储对象）实例写同一个 `session.jsonl`：每个 store 在内存里各维护 `entries` 与 `counter`（`lib/session/store/index.ts:73-78, 478-490`），别的实例追加的新条目它看不到 → **可能生成重复的 entry id / 丢字段**。
   - 若给审批路由加同样的 409：run 进行中不能切模式（菜单要禁用 / 提示）——会改掉今天的可用行为，也影响 C120 点击「完全权限」的时机。若不加：要设计同一会话文件的串行 / 合并写入方法（超出「只是换个存储位置」）。⇒ **已拍板（用户 2026-12-23）：按 A —— 与模型 / 思考一致，运行中禁止切换（POST 返回 409 `session_busy` + 菜单运行时禁用）；不保留运行中实时切换。**
   - **409 前端文案 / 展示现状（2026-12-23 实读）**：
     - 模型：服务端错误文案 `该会话正在运行，运行中不能切换模型`；`ModelPicker.pick` catch → `panelError` → 在模型下拉面板里以 `role="status"` 的提示条显示（`.panelMessage`，灰底左线）。页面传给 `ModelPicker` 的 `disabled={loading}` 让运行中入口禁用，正常点不到，只剩竞态兜底。
     - 思考：服务端错误文案 `该会话正在运行，运行中不能切换思考档位`；`ModelPicker.pickReasoning` catch → `reasonError` → 在思考下拉里以 `role="alert"` 的红色左线提示显示（`.reasonError`）。
     - `plugins/http/index.ts:52-56` 的 `api()` 抛 `ApiError(data.error || "HTTP 409", 409)` → 前端 `Error.message` 就是服务端的 `error` 字段；`code: "session_busy"` 不直接展示。
     - 审批：现在没有 409；`useApprovalMode.onChange` 的 `.catch` 静默吞错（`app/lib/use-approval-mode.ts:51-53`），`ApprovalModeMenu` 也没有 `disabled`。所以若只在服务端加 409，用户会看到「点了没反应」。按 A 做时要同时：**运行中禁用权限菜单 + 服务端文案 `该会话正在运行，运行中不能切换权限模式`**（用户已拍板文案统一叫「权限模式」，与其他两处同一句式），并给竞态下的 409 一个可见提示位置（放菜单面板内还是别处，详细设计定）。
3. **三种配置切换（审批 / 思考 / 模型）应共用同一套逻辑。**
   - 现状：思考档位和模型切换走 `resolveSessionModel` / 目标模型解析 + `appendSettings`；审批现在只写 Map，没有走 settings。
   - **统一原则（用户 2026-12-23 明确）**：切换审批、思考档位、模型都是「读当前 settings 快照 → 改这次要改的字段 → 写完整快照」，共用同一个 store 更新入口和同样的前置检查（会话存在、运行中 409）。
   - **唯一差别**：切换模型时还要同时把 `reasoning` 更新为新模型的默认档位（`app/api/chat/model/route.ts:100-107`：「一条 settings 是完整快照：换模型时写目标模型和它的默认档位，不继承旧档位。不传 reasoning 表示新模型没有可选档位；省略即清掉旧值」）。切换思考档位只改 `reasoning`（保留 model）；切换审批只改 `approval`（保留 model / reasoning）。
   - **模型是必须的**：没配置模型时会话本身就发不出去，不存在审批场景；审批切换和思考档位一样用 `resolveSessionModel` 拿当前模型，一起写进完整快照；解析失败就失败。不放宽 `settings.model` 必填。
   - 对照表：

     | 操作 | 改哪些字段 | 校验 / 取模型 | 备注 |
     |---|---|---|---|
     | 切换模型 | `model` → 目标模型；`reasoning` → 目标模型默认档位（没有档位就省略） | 会话存在、运行中 409、目标模型可用、上下文容量 | 不继承旧档位；审批保留 |
     | 切换思考档位 | `reasoning` → 新档位；`model` 保持当前模型 | 会话存在、运行中 409、`resolveSessionModel` 拿当前模型、档位被当前模型支持 | 审批保留 |
     | 切换审批模式 | `approval` → 新模式；`model` / `reasoning` 保持当前快照里的值 | 会话存在、运行中 409、`resolveSessionModel` 拿当前模型、mode 合法 | 与思考档位同形，只换一个字段 |

     （「首次 run 钉模型」不是用户切换配置，是首次写快照，但也遵守同一套保字段规则。）
4. **读取从同步 Map 变成异步 store。**
   - `handleToolApproval` 的 `getApprovalMode` 是同步回调；`executeChatRun` 里已有 run 开始时打开的 store（`app/api/chat/route.ts:193-229`）。若读这个 store 的快照 → 运行中切模式不会影响本轮（与 2 的语义绑定），等于「下次 run 生效」。
   - `GET /api/chat/approval-mode`、`app/api/request/route.ts` 都是 async 路由，可以 `createSessionStore` 后读 `getLatestSettings()`；GET 现在不检查会话是否存在（只 parse sessionId），落盘版需要处理「会话不存在」→ 404（参照 model / reasoning 路由）。
   - 前端 HTTP 形状可以保持不变：`{ mode }`；`useApprovalMode` 大体不用改（可能多一个加载态防「先显示建议、再跳回真实模式」的闪烁，非必须）。
5. **旧会话兼容**：已有 `settings` 快照（模型 / 思考）没有 approval 字段 → 回退 `config.approval.mode` 默认；第一次设置后写进新快照。旧 `model` / `reasoning` 只读条目没有 approval；新 `settings` 一旦出现会整份替换旧状态 —— 第一次写 approval 的快照若忘了带旧 model / reasoning，会话模型状态也会被重置（同 1）。
6. **与 C120 共用同一批类型 / 入口**：C116 会动 `ApprovalMode`、`approval-mode` 路由、settings 快照；C120 要新增 `full` 档并用同一个类型 / 路由。建议放同一 `feat/` 分支一起做（共用的 plumbing 只动一次），验收按 C120 / C116 分开写；C116 的默认 / 旧会话兼容也要认第四档，不能写死三个值。
7. **全局变量审批缓存删除（已拍板）**：用户 2026-12-23 明确「全局变量的审批缓存应该就不用了吧，现在都放到 session 里面了」→ `globalThis.__approvalModes` 整个去掉，**不再保留任何进程内审批模式缓存**；`lib/approval-mode/index.ts` 不再承担存取，改成 settings 的纯解析 / 默认 helper（或由路由层从 store 读取），session settings 是唯一来源。

### 2.4 影响面清单（粗估）

| 位置 | 今天管什么 | 若做 C116 为何要动 |
|---|---|---|
| `lib/types.ts:272-284`、`320-332` | `SessionSettings` / `settings` 条目（model、reasoning） | 加 `approval` 字段（字段名可参照 C25 文中写的 `approval`，最终以详细设计为准） |
| `lib/session/store/index.ts:208-254` + 对应单测 | `appendSettings` / `getLatestSettings` | 快照写入与折叠加入 approval；按已定的 B 加统一更新入口 |
| `lib/approval-mode/index.ts` + `index.test.ts` | 类型、`parseMode`、globalThis Map 的存取 | 去掉 Map，只留纯解析 / 默认值；单测重写成「解析 / 默认 / 旧数据」 |
| `lib/index.ts:103` | 导出 `getApprovalMode` / `setApprovalMode` | 导出随实现改（可能改成读 settings 的纯函数） |
| `app/api/chat/approval-mode/route.ts:30-58` | GET / POST 读写 Map | GET / POST 改成用 `createSessionStore` 读 / 写 settings；补会话存在检查、运行中 409 守卫（已定 A） |
| `app/api/chat/route.ts:121-129`、`334-339` | 首次钉模型写 settings；工具调用前实时读 Map | 首次钉模型快照保 approval；审批读取来源改 settings（读同一 run 的 store 快照） |
| `app/api/request/route.ts:49-66` | 请求观察页读 Map 模式 | 改读同一份 store 的 settings |
| `app/api/chat/model/route.ts:89-108`、`app/api/chat/reasoning/route.ts:62-68` | 写 settings 快照（只带 model / reasoning） | 写新快照时保留已有 `approval` |
| `app/lib/use-approval-mode.ts`、`app/services/chat/index.ts:115-130`、`app/components/approval-mode-menu` | 前端 GET / POST 与按会话缓存 | HTTP 形状不变；按已定的 A：运行中要禁用审批菜单（菜单组件要加 disabled / composer 传 `run.loading`），否则 409 会静默失败 |
| `app/api/models/route.ts:21-29` | 只读 settings 的 model / reasoning | 不用改（已定不放宽 model 形状） |
| `doc/plan/b1-approval.md`、C120 详案 | 现状快照 / 关联说明 | 收口时补记 |

**规模粗估**：详设后按 **14–16 个源码 / 测试文件**（含上面列出的 store、审批模式模块、4 个路由与单测、前端 error / disabled），与 C120 合批约 **18–24 个文件**（见 4.7）。预计不碰红线 `lib/agent/index.ts`。

### 2.5 测试现状

- `lib/session/store/index.test.ts:509-580`：`appendSettings` 写入完整快照、`getLatestSettings` 取最新、省略 `reasoning` 清掉、旧 model / reasoning 兼容、第一个 settings 覆盖旧状态。加 approval 后要补「保字段」用例。
- `lib/approval-mode/index.test.ts:4-25`：现在测的是 Map 按会话隔离 / 切换 / 回切 —— 去掉 Map 后这些用例失效，要换成新的纯函数 / store 用例。
- `lib/models/runtime/index.test.ts`：模型与档位来自同一 settings 快照；改动后回归。

## 三、原状态格原文存档

不适用：C116 是更新原有池子行（从 `—` 变成本文），没有旧的「原状态格」要搬。

## 四、详细设计

按 2026-12-23 已拍板的口径：三种配置切换（权限 / 思考 / 模型）共用同一套逻辑；运行中禁止切换（A）；模型是必须的；**删除全局变量 Map**；审批模式连同模型、思考一起写进会话 `settings` 快照。C116 与 C120 同批做（C120 加 `full` 档；C116 把它和原有三档一起持久化）。

### 4.1 数据形状（`lib/types.ts`）

```ts
// lib/approval-mode/index.ts
export type ApprovalMode = "suggest" | "bypass" | "never" | "full"; // full 由 C120 加

// lib/types.ts
export type SessionSettings = {
  model?: SessionModelRef;
  reasoning?: string;
  approval?: ApprovalMode;
};
```

- `SettingsEntry`（`type: "settings"` 的那一行）：`model` 仍必填；`reasoning?`、`approval?` 可选。旧 `settings` 行没有 `approval` → 读的时候回退默认。
- 新行样例（**完整快照**；以后每次设置变更都追加一条，不原地改旧行）：

  ```json
  {"type":"settings","id":"entry_7","timestamp":"…","model":{"provider":"deepseek","model":"deepseek-v4-flash"},"reasoning":"high","approval":"full"}
  ```

- 仍只有会话主日志 `session.jsonl`，不新增文件 / 不新增顶层条目类型。`reasoning` 的旧语义保持：省略 = 当前没有选定档位（不是继承上一条）。

### 4.2 Store：唯一写入口 `updateSettings(patch)`（`lib/session/store/index.ts`）

「读当前快照 → 改本字段 → 写完整快照」收成一个方法，取代各路由手写 `appendSettings`：

```ts
export type SessionSettingsPatch = {
  model?: SessionModelRef;        // 不传 = 保持当前
  reasoning?: string | null;      // 不传 = 保持当前；null = 清空（模型没有档位）
  approval?: ApprovalMode;        // 不传 = 保持当前
};

async updateSettings(patch: SessionSettingsPatch): Promise<void>
```

实现步骤：

1. `const current = this.getLatestSettings();`
2. `const model = patch.model ?? current?.model;` 没有 model → 抛错（「当前会话还没有模型」），不写。
3. `const reasoning = patch.reasoning === undefined ? current?.reasoning : patch.reasoning === null ? undefined : patch.reasoning;`
4. `const approval = patch.approval ?? current?.approval;`
5. 追加一条完整 `settings`：`{ type:"settings", id, timestamp, model, ...(reasoning ? {reasoning} : {}), ...(approval ? {approval} : {}) }`。

`getLatestSettings()` 折叠：`settings` 整份替换（**把 `approval` 也复制过去**）；旧 `model` / `reasoning` 分支保持原样（两者本来都没有 approval）。旧的 `appendSettings` 不再作为「只写 model / reasoning」的入口（测试改用 `updateSettings`；内部可保留一个只写完整快照的私有 helper）。并发仍是 C25 认的「后写覆盖先写」，不新增锁；运行中写入由 `runHub.hasActive` 的 409 挡住。

**四个写入口全部用 `updateSettings`，防止漏字段：**

| 入口 | 位置 | patch |
|---|---|---|
| 切换模型 | `app/api/chat/model/route.ts:89-108` | `{ model: {provider, model}, reasoning: target.reasoning.current ?? null }` —— 模型换了，档位跟着换 / 清空，**不继承旧档位**；`approval` 由 update 自动保留 |
| 切换思考档位 | `app/api/chat/reasoning/route.ts:62-68` | `{ model: resolved.ref, reasoning: level }` —— 只改 reasoning；`approval` 自动保留 |
| 切换审批模式 | `app/api/chat/approval-mode/route.ts` | `{ model: resolved.ref, approval: mode }` —— 只改 approval；model / reasoning 自动保留 |
| 首次 run 钉模型 | `app/api/chat/route.ts:121-129` | `{ model: selected.ref, reasoning: selected.reasoning.current ?? null }`（条件仍是「还没 settings.model」；已有 approval 会保留） |

### 4.3 审批模式模块：去 Map，只留纯函数（`lib/approval-mode/index.ts`）

- 删除 `globalThis.__approvalModes`、`getApprovalMode`、`setApprovalMode`；**不留任何内存缓存**。
- 保留 / 新增：
  - `export type ApprovalMode = "suggest" | "bypass" | "never" | "full";`
  - `parseStoredApprovalMode(value: unknown): ApprovalMode | undefined` —— 只认这四个值；不合法 → undefined，按默认。
  - `defaultApprovalMode(): ApprovalMode` —— 从 `config.approval.mode` 解析；**仍然只接受原来的三档**（`APPROVAL_MODE` 写 `full` → 回退 `suggest`；完全权限只能由用户在界面上显式确认后按会话设置）。
  - `resolveApprovalMode(settings: SessionSettings | undefined): ApprovalMode` = `parseStoredApprovalMode(settings?.approval) ?? defaultApprovalMode()`。
- `lib/index.ts:103`：把 `getApprovalMode / setApprovalMode` 的导出换成 `resolveApprovalMode`（以及 type）。
- `lib/approval-mode/index.test.ts` 重写：旧 Map 隔离的用例删除，换成「解析四个值 / 非法值 / 默认只接受三档 / 旧会话无 approval 回退 / settings 的 approval 优先」；`lib/models/runtime/index.test.ts` 等回归。

### 4.4 读取点（全部改为从 store 的 settings 读）

| 读取点 | 现在 | 改成 |
|---|---|---|
| `app/api/chat/approval-mode/route.ts` GET | `getApprovalMode(sessionId)` | `createSessionStore(sessionId)` → 不存在 → 404；返回 `{ mode: resolveApprovalMode(store.getLatestSettings()) }` |
| `app/api/chat/route.ts` 工具调用前 | `getApprovalMode: () => getApprovalMode(sessionId)` 实时读 Map | `executeChatRun` 在 `const { store, toolContext } = context` 之后算一次 `const approvalMode = resolveApprovalMode(store.getLatestSettings())`，传给 `handleToolApproval`（新增 `approvalMode` 参数）替代全局读。运行中禁止切换（A）→ 一次 run 一份快照就够 |
| `app/api/request/route.ts:65` | `getApprovalMode(sessionId)` | 已经建好 `store`：`resolveApprovalMode(store.getLatestSettings())` |

⚠️ `handleToolApproval` 读到的是 run 开始时 `createRequestContext` 建好的那个 store 的内存快照。C116 的 A 决定（运行中禁止切换）让这个快照语义成立；不要指望运行中切设置能在同一 run 立即生效。

### 4.5 写接口：`POST /api/chat/approval-mode`

按模型 / 思考路由同款顺序：

1. `sessionId` 非法 → 400（现有）。
2. `mode` 不是 `suggest | bypass | never | full` → 400（错误文案同步成四项）。
3. `runHub.hasActive(sessionId)` → **409** `{ error: "该会话正在运行，运行中不能切换权限模式", code: "session_busy" }`。
4. `sessionManager.locate(sessionId)` 不存在 → 404 `会话不存在：…`。
5. `createSessionStore(sessionId)`；`resolveSessionModel({ store })` → `!ok` 则 400 `{ error: resolved.error }`（模型是必须的；没配模型就失败、不写）。
6. `await store.updateSettings({ model: resolved.ref, approval: mode })`。
7. 返回 `{ ok: true, mode }`（响应形状不变）。

- 顺序：409 在 404 之前（与模型 / 思考路由同款）；409 在 `resolveSessionModel` 之前（运行中直接拒，不查模型）。
- GET 不检查 `runHub`（只读）。

### 4.6 前端（错误反馈 + 运行中禁用）

- `app/lib/use-approval-mode.ts`：
  - 仍按 sessionId GET；`onChange` 成功后才更新本地 mode（现有）；**失败不再静默**：加 `error` 状态，失败时存 `error.message`（即服务端 `error` 文案；409 时为 `该会话正在运行，运行中不能切换权限模式`）；新一次切换 / 换会话 / 成功时清掉。
  - 返回值改为 `{ mode, onChange, error }`；`onChange` 仍可返回 void（内部 `.catch` 设 error）。
- `app/components/composer/index.tsx`：`approval` prop 类型加 `error?: string`；在现有 `modelNotice` 同位置 / 同风格加一条 `role="alert"` 的提示（复用 `.modelNotice` 样式，文案直接用 `approval.error`）。竞态下真收到 409 时能看到，不是「点了没反应」。
- `app/components/ui/menu/index.tsx`：给 `Menu` 加 `disabled?: boolean`（按钮 `disabled` + `toggleOpen` 拦截 + disabled 时关闭已开面板）；C120 另加 `triggerTitle?: string` 透传到触发按钮的 `title`（悬停提示）。其余菜单行为不变。
- `app/components/approval-mode-menu/index.tsx`：接 `disabled` prop（`Composer` 传 `run.loading`），转给 `Menu`；样式加 disabled 态（opacity 0.45 / cursor default，对齐 model-picker 的 `.reasonPill:disabled`）。
- 前端 `ApprovalMode` 类型同步（`app/services/chat/types.ts:56-63` 加 `full`）；菜单文案 / 图标 / 确认框见 C120 详设。

### 4.7 测试与提交切分（提案）

**单测 / 修改清单**：

- `lib/session/store/index.test.ts`：settings 写入包含 approval；`updateSettings` 保字段（模型→思考改时 approval 不变；approval 改时 model / reasoning 不变）；`reasoning: null` 清空；无模型抛错；旧 `model` / `reasoning` 折叠不变；旧 `settings` 无 approval 读回 undefined 由 resolve 处理（见 approval-mode 测试）。
- `lib/approval-mode/index.test.ts`：重写成纯函数 / 默认回落用例（四值解析、非法、默认只接受三档、旧会话无 approval）。
- 可能补 `app/api/chat/approval-mode/route` 测试或 API 冒烟；至少 `tsc --noEmit`、全量 `vitest run`、`pnpm lint`、`node scripts/check-plan.mjs` 全过。
- 没有新建存储文件；只改源码 / 测试 / 文档。

**文件粗估（C116 单独）**：`lib/types.ts`、`lib/session/store/index.ts`（+test）、`lib/approval-mode/index.ts`（+test）、`lib/index.ts`、`app/api/chat/approval-mode/route.ts`、`app/api/request/route.ts`、`app/api/chat/route.ts`、`app/api/chat/model/route.ts`、`app/api/chat/reasoning/route.ts`、`app/lib/use-approval-mode.ts`、`app/components/composer/index.tsx`、`app/components/approval-mode-menu/index.tsx`、`app/components/ui/menu/index.tsx`、文档 2 份 —— 约 **14–16 个文件**（含测试）。C120 共用其中若干文件，总批估计约 **18–24 个文件**（含 C120 的图标 / 确认框）。

**提交切分（建议；提交前按 AGENTS 展示并征得确认）**：

1. `feat: persist approval mode in session settings` — 类型 / store / approval-mode helpers / 4 个路由 / 前端 error + disabled（C116）。
2. `feat: add full-access permission mode` — C120 判定 + 围栏 + 类型 / API。
3. `feat: permission mode warning dialog and icons` — C120 风险确认框 + 图标 / 文案（2.9）。
4. `docs: ...` — 交付记录（按团队流程）。

## 五、验收（可验证标准）

- [ ] **A1 写 / 读**：在会话 A 把权限模式设为 YOLO → 关闭 store 重新 `open`（或新建 store）读 `getLatestSettings().approval === "bypass"`；`GET /api/chat/approval-mode?sessionId=A` 返回 `{mode:"bypass"}`。同一工作区的会话 B 未设置 → 返回 `config.approval.mode` 默认；A 的改动不影响 B。
- [ ] **A2 持久化**：`session.jsonl` 里最后一条 `settings` 含 `"approval":"bypass"`（或 `"full"`），并且是完整快照（带 model、reasoning）；服务重启 / 页面刷新 / 重新打开会话后仍读到原值；源码里 `globalThis.__approvalModes` 已被删除（grep）。
- [ ] **A3 字段互不冲掉**：设 YOLO → 切模型到另一档位 → 读到新模型 + 目标模型默认档位 + **YOLO 仍保留**；再改思考档位 → 模型 / 思考 / 审批三样都对；反过来设审批后再改其它字段同样。切到无档位模型清空 `reasoning` 不影响 approval。
- [ ] **A4 旧会话兼容**：只有旧 `model` / `reasoning` 条目的会话、或旧 `settings` 无 `approval` 的会话 → 读回 `config.approval.mode`（默认 suggest；`APPROVAL_MODE` 可覆盖三档）；旧文件字节不改；第一次用 `updateSettings` 写 approval 时保留原有 model / reasoning。
- [ ] **A5 运行中守卫**：`runHub.hasActive(sessionId)` 时 POST 返回 409 `{error:"该会话正在运行，运行中不能切换权限模式", code:"session_busy"}`，不追加 settings 行；界面运行中权限菜单 `disabled`，点不开；竞态下收到 409 时 `Composer` 的 `role=alert` 提示显示该文案。
- [ ] **A6 模型必须**：新会话未配模型 / `resolveSessionModel` 失败时 POST 返回 400（模型错误），不写 settings；不可能出现只有 approval 的 settings 行。
- [ ] **A7 现有行为不回退**：`POST /api/chat/model` / `reasoning` 的校验、409、响应形状不变（换模型仍用目标默认思考档位、不继承旧档位）；`GET /api/models` 只读 model / reasoning 的形状不变；`lib/session/read` 读数盘不因多一个字段出问题。
- [ ] **A8 自动检查**：`tsc --noEmit`、全量 `vitest run`、`pnpm lint`（或仓库现有命令）、`node scripts/check-plan.mjs` 全过；`lib/agent/index.ts` 未改。前端 UI（图标 / 确认框 / 错误提示）由用户人眼验收，AI 不自行截图。

## 六、拍板记录（2026-12-23）

用户回答（对应上一轮的问题）：

1. **运行中切换审批模式 → A**：「1、A方案没问题」。⇒ 运行中禁止切换（POST 409 `session_busy`）；菜单在 run 运行时禁用 / 提示；不保留运行中实时切换。
2. **三种配置切换共用一套逻辑；模型必须存在**：「2、模型是必须的 如果用户没有配置模型 会话都发不出去 怎么可能还有审批的问题」；随后补充「第二条里面 切换审批 思考 和模型 这三个配置的时候 他们的逻辑不是应该差不多吗 里面唯一有区别的就是 切换模型的时候需要同时更新一下思考等级」。⇒ 审批 / 思考 / 模型都走「读当前快照 → 改本字段 → 写完整快照」+ 同一 store 更新入口 + 同样的前置检查（会话存在、运行中 409）；**唯一区别是切换模型时同时把 `reasoning` 更新成新模型的默认档位（不继承旧档位）**。模型是必须的——审批切换和思考档位一样用 `resolveSessionModel` 取当前模型一起写，解析失败就失败；不放宽 `settings.model` 必填。
3. **全局审批缓存 → 删除**：「3、全局变量的审批缓存应该就不用了吧，现在都放到 session 里面了」。⇒ 删掉 `globalThis.__approvalModes`，不留任何进程内审批模式缓存；session settings 是唯一来源。
4. **其余按上一轮的建议记**（用户未反对）：Q1 = B（store 统一更新入口）；Q4 = 旧会话回退 `config.approval.mode`；Q5 = C116 与 C120 同批做（同一 `feat/` 分支，验收分开）。

## 七、实施补记（2026-12-23，已交付）

已按详设实现（分支 `feat/full-permission-settings`）：

- `lib/types.ts`：`SessionSettings` / `settings` 条目加 `approval?: ApprovalMode`。
- `lib/session/store/index.ts`：`updateSettings(patch)` 取代 `appendSettings`（`reasoning` 的 undefined / null 语义按 4.2）；四个写入口（模型 / 思考 / 权限 / 首次钉模型）全部改走它；`getLatestSettings` 折叠 approval。
- `lib/approval-mode/index.ts`：删除 `globalThis.__approvalModes` 与 get/set，只留 `parseStoredApprovalMode` / `defaultApprovalMode` / `resolveApprovalMode`；`lib/index.ts` 导出同步；`app/api/request/route.ts` / `app/api/chat/route.ts` 改为读 store 快照。
- `app/api/chat/approval-mode/route.ts`：GET / POST 读写 settings；POST 顺序 400 → 409（`该会话正在运行，运行中不能切换权限模式`）→ 404 → `resolveSessionModel` 失败 400 → `updateSettings({model, approval})`。
- 前端：`useApprovalMode` 返回 `{mode,onChange,error}`（失败不再静默）；`Composer` 在 `modelNotice` 同位置用 `role=alert` 显示 `approval.error`；`ui/menu` 加 `disabled` / `triggerTitle`；`Composer` 把 `run.loading` 传给权限菜单，运行中菜单禁用、面板收起；菜单 disabled 样式加在 `approval-mode-menu.module.css`。
- 顺带：`app/page.tsx` 头注释压短（原 509 行触发 `max-lines`，压后 485 行，未改业务逻辑）；`approval-mode-menu` / `use-approval-mode` 过了一遍 Prettier。
- **验证**：`node node_modules/typescript/bin/tsc --noEmit` 通过；全量 `vitest run --pool=threads`：123 passed files / 1669 passed tests，2 skipped；`pnpm lint` 通过；`check-icons` / `check-motion` / `check-plan` 通过；`git diff --check` 通过；`lib/agent/index.ts` 未改。
- **未做 / 留给用户**：没有起 dev server 做真实 API 冒烟，也没有浏览器操作 / 截图（按 AGENTS：UI 人眼验收由用户来）；重新开服务后请实测「设模式 → 刷新 / 重启 → 还在」「运行中菜单禁用」「切模型 / 思考不冲掉权限」。
