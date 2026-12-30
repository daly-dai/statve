# C158 · 模型供应商里可删除单个模型（含删除保护）

> 状态见 `PLAN.md`（状态 = 那一行住在哪一节，这里不写）。
> 依据：2026-12-29 Owner 报「模型供应商里面的单个模型没办法删除 只能删除整个供应商」+ 同日需求澄清问答；代码实读（2026-12-29）；参考项目实读：pi-web、DSH。
> ⚠️ 最终交互与落地见「六、实施补记与终态（2026-12-30）」：Owner 在原型确认阶段的后续反馈推翻了本文件早期的「列受影响会话清单 / 撤销 / 运行中弹框阻止 / 删除用文字按钮 / 编辑弹框一次删多个」等设计；原文保留作时间线，冲突处以第六节为准。

## 一、需求（池子行原文）

**模型供应商里的单个模型可删除（含删除保护）**：模型行 + 编辑弹框两处入口；最后 1 个模型不允许删；删的是默认模型自动切到同供应商剩下第一个并在确认框说明；有运行中的会话在用则阻止删除；有历史会话用过（未运行）则二次确认并列出会话——会话记录不改写（DSH 式：提示不可用、重选后才能继续）；删整个供应商同样适用

## 二、依据

### 2.1 Owner 的拍板（2026-12-29，逐条）

| 问题 | 回答 |
|---|---|
| 单个模型删除入口放哪？ | **两处都要**：供应商列表展开后的模型行 + 编辑弹框里的模型清单 |
| 删的是供应商最后 1 个模型？ | **不允许删**（提示要清掉请删除整个供应商） |
| 删的是默认模型？ | 自动切到**同供应商剩下第一个模型**；**还要加二次确认弹框、说明情况** |
| 有会话正在运行、且在用这个模型？ | **阻止删除**（先别删，等它跑完） |
| 有历史会话用过（未运行）？ | **二次提示**（列出受影响的会话） |
| 删整个供应商也拦吗？ | **也要拦**（运行中阻止 + 历史二次确认一样生效） |
| 历史会话的模型怎么办？ | 在比较 pi-web（自动兜底换模型）与 DSH（保留选择、提示重选）后，Owner 选 **DSH 式：不自动换、不写回会话记录，提示不可用、重选后才能继续**；会话记录不改写 |

### 2.2 参考项目实读（2026-12-29）

| 维度 | pi-web | DSH |
|---|---|---|
| 删除入口 | 模型详情页 Remove（`components/ModelsConfig.tsx:1209` → `removeModel` `:2438-2448`）；可多选批量删（`:2488-2499`）；供应商详情 Delete（`:447` → `deleteProvider` `:2307-2319`） | 模型行尾垃圾桶按钮（`packages/client/ui-settings-models/src/client/ModelRow.tsx:176-185`）；供应商删除有确认弹框（`ModelsSection.tsx:769-796`） |
| 何时生效 | 只改本地草稿，点「保存」才 `PUT /api/models-config`（`:2501-2529`） | 改草稿，点保存才写盘（EditorFooter） |
| 删除确认 | **无确认弹框**（靠「草稿 + 显式保存」防误删） | **删模型无确认**；只有删供应商有确认 |
| 服务端校验 | `app/api/models-config/route.ts:21-38` 只校验模型规格后写文件：不查会话、不查是否运行、不动默认模型 | 删供应商=删页面管理的凭据 + 取消设置（`ModelsSection.tsx:181-198`）；不查会话、不查运行中 |
| 会话引用被删模型 | 打开有历史消息的会话时，SDK 恢复失败会**自动兜底**换一个可用模型并警告 `Could not restore model X. Using Y`（`pi-coding-agent/dist/core/sdk.js:93-119`、`core/model-resolver.js:400-427`），下次发消息把实际模型写进会话（`lib/agent-session-wrapper.ts:1326-1333`）；**不采用** | 会话保持原选择、**不改写**（`session-models.host.spec.ts:601-639`）；选择器提示重选（`:677-680` 注释）；发送可被接受但执行报模型不可用（`:610-617`；`ui-model-selection/README.md:64`）——**采用这一种** |
| 凭据 | 删除模型/供应商**不动**凭据（凭据单独管理） | 删供应商会删页面管理的凭据（`locales.ts:234` 文案） |

**我们采用的**：删除只改配置、绝不改写会话记录（两家一致）；草稿保存（编辑弹框）与显式确认（列表行，沿用我们现有的弹框习惯）；历史会话 DSH 式。
**我们自己加的**（两家都没有）：运行中阻止、历史会话二次确认清单、最后模型保护、删默认模型自动迁移并在确认框说明。

### 2.3 现状代码实读（2026-12-29）

- 列表 `app/components/models-pane/index.tsx`：`⋯` 菜单只有编辑/删除（`:344-358`），删除是整家供应商（`:373-397` 行内确认）；模型行只是展示（`:360-372`），没有操作。单模型供应商直接列出模型（`:281-282`），同样没有删除入口。
- 服务端 `lib/models/admin/index.ts`：只有 `deleteModelProvider`（`:208-232`），删整组模型（+ 删已存 key）；`clearDefaultIfMatches`（`:418-424`）把指向它的默认模型清掉。**没有删单个模型的函数/接口**。
- 编辑弹框 `app/components/models-add-dialog/`：内置厂商编辑只能换 key（`index.tsx:199-217` 调 `updateBuiltinKey`；`builtin-fields.tsx:92-105` 还写着「要增删模型，用「＋ 添加模型」」）；自定义厂商的编辑表单里每行有 ×（`custom-fields.tsx:124-137`，`:132` 在只剩 1 行时禁用）。
- 自定义厂商保存要求至少 1 个模型：`lib/models/config/index.ts:196-198`（`validateCustomProvider`）；内置 `saveBuiltinSelection` 只追加、不删（`lib/models/admin/index.ts:100-139`）。
- 会话里记的模型：会话日志最新的 `settings` 条目自带 `model: {provider, model}`（`lib/session/store/index.ts:263-280` 折叠；旧日志还有 `model` 条目）。模型只是配置里的一个 id，删配置不会动会话文件。
- 读「每个会话现在记的模型」的现成轻读：`lib/session/read/readouts.ts:110-115`（`settings` / 旧 `model` 条目，后者覆盖前者）；但 `readSessionReadouts` 会顺带算统计/上下文占用（全量扫），这里只需要模型，应加一个只从文件尾倒读的轻量函数。
- 「会话是否在运行」：`app/api/chat/_lib/run-hub/index.ts:249`（`hasActive`）、`:230`（`listActive`）；现有「会话在跑就不让改/删」的先例：`app/api/sessions/route.ts:107-113`、`:134-141`（重命名/删除会话时返回 409 `session_busy`）。
- 列表扫描入口：`lib/session/manager/index.ts:78-88`（全量 `list()`，跨工作空间；`locate(id)` 给 `logPath`）。

### 2.4 与 C157 的关系

- 同一批同一分支。C157 负责密钥的回显/来源；本项负责删除模型与保护规则。
- **共用改动**：编辑弹框保存不再强制重填 key（C157）→ 内置厂商编辑才能「只删模型、不动 key」；`PUT /api/config/models/builtin` 的新保存接口（本项 3.2）同时承载 key 更新与模型删除；静态原型 `workspace/prototype-model-config-fixes.html` 两项共用一个。
- 实现时可以先做 C157（密钥收口）再做本项，或反过来；两者都改 `models-add-dialog/index.tsx`，注意别互相覆盖（建议同一人一次改完该文件）。

## 三、详细设计

### 3.1 规则总表（最终行为）

| 场景 | 行为 |
|---|---|
| 从模型行 / 编辑弹框删单个模型 | 走同一套服务端规则（编辑弹框是「标记删除 → 保存时统一校验 + 二次确认」；列表行是「点删除 → 确认框 → 确认后请求」） |
| 要删的是该供应商最后 1 个模型 | **拒绝**：`「X」是「供应商」的最后一个模型，不能单独删除；要清掉请删除整个供应商。`（UI 上该按钮禁用并给这句提示；后端也拒） |
| 有运行中的会话正在用它 | **阻止**（409 `model_in_use_running`）：返回会话 id/标题；UI 显示「先等这些会话结束」，没有「仍要删除」按钮；单删模型时目标 = 该 `provider+model`，删整个供应商时目标 = 该供应商的任一模型 |
| 有未运行的历史会话记录着它 | **二次确认**（409 `model_in_use_history`）：返回会话 id/标题；UI 在确认框列出；用户确认（带 `confirmed: true`）才删；**不改会话记录** |
| 删的是默认模型（单删） | 默认模型自动改成**同供应商剩下第一个模型**（按剩余数组顺序）；确认框说明「默认模型会自动从 X 改为 Y」 |
| 删整个供应商且默认指向它 | 默认模型**清空**（沿用现状，因为这家没模型了）；确认框说明「默认模型会变为未设置」 |
| 删单个模型 | **不删该供应商的 key**（同一把 key 还服务其余模型）；删整个供应商仍删 key（现状） |
| 删完后的历史会话 | 记录不变；打开显示「当前模型不可用：…请重新选择或去配置」；重选后可继续聊；把同一个 provider+model 加回来即恢复。**不自动换模型、不写回**（DSH 式） |
| 重新添加同名模型 | 老会话按 provider+model id 自动恢复（运行时按 id 匹配，现状即如此） |

补充：**「跟随默认模型、自己没记录模型」的会话**不进历史确认清单——正常发过一次消息的会话都会在 run 开始时钉住 `settings.model`（`app/api/chat/route.ts:130` 的 `shouldPin && !settings.model`），所以这种会话只在「跑过吗」的边界上存在；单删默认模型时会随默认迁移，删整个供应商时跟随新的默认/清空提示，无需列为受影响。运行中判定仍用「实际生效模型（有记录用记录，没有用默认）」兜底。

### 3.2 服务端：数据层 + 守卫 + 接口

#### (1) `lib/models/admin/index.ts`（新增/修改；纯数据，不碰会话）

- 新增 `deleteModel({ home?, provider, modelId }): Promise<ModelsConfigFile>`：
  - 读 `models.json`（不存在 → 报没有这个模型）；在 `configured[provider]` 或 `customProviders[provider].models` 里找 `modelId`，找不到报错。
  - 该供应商只有 1 个模型 → 抛上面的「最后一个模型」错误。
  - 删掉该项；若 `defaultModel` 指向它 → 改为**同供应商剩余数组的第一项**；写盘；**不动凭据**。
- 新增 `saveBuiltinProviderEdit({ home?, provider, apiKey?, removeModelIds? }): Promise<ModelsConfigFile>`：
  - 校验 `provider` 是内置；`removeModelIds` 里的 id 必须都在当前 `configured[provider]` 里（不存在 → 报错，防陈旧界面）；删完必须还剩 ≥ 1 个模型（否则抛「最后一个模型」错误）；`apiKey` 非空才 `credentials.setApiKey(provider, key)`；默认模型若被删 → 迁移到同供应商剩余第一个；写盘。**替代 `updateBuiltinKey`**（它只换 key 的语义被这个函数吸收；`app/api/config/models/builtin/key/route.ts` 与客户端 `updateBuiltinKey` 一并删/换）。
- `saveCustomProvider`（`:165-206`）修改：编辑已有 `id` 时，比较存储的 models 与提交的 models，**被去掉的 id = 删除**（按 id 比较；同名同 id 只改 name/contextWindow/maxTokens 不算删除）；`validateCustomProvider` 的「至少 1 个模型」保持；被删项里含默认模型 → 默认改成提交列表的第一项（新列表顺序）；`apiKey` 空 = 保留（现状）。
- `deleteModelProvider`（`:208-232`）不变（仍删 key、清默认）；供路由在守卫通过后调用。
- 导出纯函数 `defaultModelAfterRemoval(data, { provider, removedIds }): { from: ModelRef; to: ModelRef | null } | undefined`（给「使用情况」接口回给前端写确认文案；`to: null` = 清空）——admin 与 usage 接口共用同一份逻辑，避免前端自己猜。
- 更新 `lib/models/admin/index.test.ts` 覆盖 4.1 的用例。

#### (2) `lib/session/read/index.ts`：新增轻量读模型

```ts
export async function readLatestSessionModel(logPath: string): Promise<{provider: string; model: string} | undefined>
```

- 与 `readLatestApprovalState`（`:68-90`）同法：`linesBackward` 从文件尾倒读，遇到第一条 `type === "settings"` → 返回 `entry.model`；或旧日志的 `type === "model"` → `{provider: entry.provider, model: entry.model}`；坏行跳过；文件不存在/读失败 → `undefined`。**不读全文件、不改文件**。
- 单测加在 `lib/session/read/index.test.ts`（见 4.2）。

#### (3) 新的守卫/使用情况模块 `app/api/config/models/_lib/model-removal/index.ts`（+ `index.test.ts`）

放在 app 层是因为它要同时读会话（lib/session）与「是否在运行」（`runHub`，app 层）——lib 不允许反向依赖 app。

```ts
export type SessionUsage = { id: string; title?: string };
export type ModelRemovalTarget = { provider: string; modelIds?: readonly string[] }; // modelIds 省略 = 整家供应商
export class ModelRemovalBlockedError extends Error {
  code: "model_in_use_running" | "model_in_use_history";
  sessions: SessionUsage[];
}
export async function findModelUsages(input: ModelRemovalTarget & {
  home?: string;
  activeSessionIds?: ReadonlySet<string>; // 测试注入；默认取 runHub.listActive()
}): Promise<{ running: SessionUsage[]; idle: SessionUsage[] }>
export async function assertModelRemovalAllowed(input: ModelRemovalTarget & {
  confirmed?: boolean; home?: string; activeSessionIds?: ReadonlySet<string>;
}): Promise<void> // running 非空 → 抛 running；idle 非空且 confirmed !== true → 抛 history；否则通过
```

- 扫描：`sessionManager.list()`（已含 title/updatedAt；跨全部工作空间）→ `locate(id)` 拿 `logPath` → `readLatestSessionModel`；没有记录模型的会话跳过「历史」，但若在运行时用当前 `defaultModel` 兜底判「实际生效模型」。
- 命中规则：`modelIds` 给定 → `ref.provider === provider && modelIds.includes(ref.model)`；省略 → `ref.provider === provider`（整家）。`running` 用 `activeSessionIds.has(id)`（默认 `runHub.listActive()` 的 sessionId 集合）；`idle` = 命中且有记录模型但不在运行。按会话 id 去重。
- 依赖方向：只 `import` lib 的 session/models 与 app 的 run-hub；**不写任何会话文件**（只读）。
- 单测（4.2）用注入的 `activeSessionIds` + 真实 `JsonlSessionStore` 写出的会话文件，不真起 run。

#### (4) 路由

| 路由 | 方法 | 入参 | 成功 | 失败（JSON `{ error, code?, sessions? }`） |
|---|---|---|---|---|
| `/api/config/models/usage`（新） | GET | query：`provider`（必填）、`model`（可重复；省略 = 整家）。返回 `{ running, idle, defaultModelChange }`；`defaultModelChange` 来自 `defaultModelAfterRemoval`（`to: null` = 清空；无变化为 `null`/缺省） | 200 | 400（缺 provider / 不认识的 provider） |
| `/api/config/models/model`（新） | DELETE | body `{ provider, modelId, confirmed?: boolean }` | 200 `{ ok: true }` | 400 参数；404 模型不存在；409 `{ code: "last_model" }`；409 `model_in_use_running`（永远拒）；409 `model_in_use_history`（未 confirmed）；校验在写盘之前 |
| `/api/config/models/provider`（现有 `:6-22`） | DELETE | body 增加 `confirmed?: boolean` | 同现在 | 409 `model_in_use_running` / `model_in_use_history`（目标 = 整家） |
| `/api/config/models/builtin`（现有 POST，新增 PUT） | PUT | body `{ provider, apiKey?, removeModelIds?: string[], confirmed?: boolean }` | `{ ok: true }` | 400；409 `model_in_use_running` / `model_in_use_history`（只看 removeModelIds；key-only 保存不拦）；最后模型 400/409 |
| `/api/config/models/builtin/key`（现有） | — | **删除**（被上面的 PUT 吸收；客户端 `updateBuiltinKey` 改名/改签名 `saveBuiltinEdit`） | | |
| `/api/config/models/custom`（现有 PUT） | PUT | body 增加 `confirmed?: boolean` | 同现在 | 409 同上（被去掉的 id 非空时）；至少 1 个模型由 `validateCustomProvider` 守 |

所有写路由的顺序：参数校验 → 读当前配置/算删除集合 → `assertModelRemovalAllowed` → 调 admin 写盘。`confirmed: true` 只在用户已在确认框看过受影响清单后由前端传；服务端不会因 `confirmed` 而放行「运行中」。

### 3.3 前端

> **前置（AGENTS 11.8，硬门）**：凡页面/组件/样式改动，动手改 `app/` 之前必须先出静态 demo（`workspace/prototype-model-config-fixes.html`，与 C157 共用；改前/改后并排 + 真实文案/数据形状；含模型行删除、确认弹框的几种状态——运行中阻止 / 历史会话清单 / 默认模型变更 / 最后一个模型禁用），用 `alma iab goto` 在侧栏浏览器打开，消息末尾给 `alma://` 链接，**Owner 明确说「可以」后才改 `app/`**。

#### (1) 客户端 service：`app/services/models/index.ts`

- 新增 `getModelUsage(input: { provider: string; models?: string[] }): Promise<{ running: SessionUsage[]; idle: SessionUsage[]; defaultModelChange: { from: ModelRef; to: ModelRef | null } | null }>`。
- 新增 `deleteModel(input: { provider: string; modelId: string; confirmed?: boolean }): Promise<{ ok: true }>`。
- `deleteModelProvider` 入参加 `confirmed?: boolean`；`saveCustomProvider` 入参加 `confirmed?: boolean`；新增 `saveBuiltinEdit(input: { provider: string; apiKey?: string; removeModelIds?: string[]; confirmed?: boolean })`（替换 `updateBuiltinKey`）。
- 现有 `json()` 抛的 `Error` 丢了 `code` / `sessions`：改成 `class ModelsRequestError extends Error { status: number; code?: string; sessions?: SessionUsage[] }`（仍是 `Error` 子类，现有 catch 不受影响）；前端靠它识别 409 的 `model_in_use_*` 并在确认框里展示/更新状态。

#### (2) 列表 `app/components/models-pane/`

- 每个模型行末尾加「删除」按钮（`Button variant="default" size="small" danger`，同现有行内确认的按钮风格；无新图标）。**单模型供应商**那一行（`showModels = true` 的情况）同样有。
- 供应商只剩 1 个模型时该按钮 `disabled`，并在模型清单下方显示：`只剩 1 个模型，不能单独删除；要清掉请删除整个供应商。`
- 供应商 `⋯` → 删除：保留入口，但改用同一个删除确认弹框（不再用现在的行内确认条 `:373-397`）；目标 = 整家供应商。
- 新增 `app/components/models-delete-dialog/`（+ `index.module.css`）：props `{ target: { provider: string; modelId?: string; name: string }; onClose; onDone }`。打开时调 `getModelUsage({ provider, models: modelId ? [modelId] : undefined })`：
  - 加载中：正文「正在检查这个模型有没有被会话使用…」，确认按钮禁用。
  - `running.length > 0`（**阻止态**）：标题「暂时不能删除」；正文列出运行中的会话标题（最多显示前 10 条，其余「等共 N 个」）+「请等这些会话结束后再删。」；按钮只有「关闭」。
  - 否则：标题 `删除模型「X」？` / `删除供应商「X」？`；若有历史会话：`有 N 个历史会话使用过它，删除后打开这些会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）：` + 会话标题列表；若 `defaultModelChange`：单删 `默认模型会自动从「A / X」改为「A / Y」。`；删供应商 `默认模型会从「A / X」变为未设置。`；按钮「取消」/「确认删除」（危险色）。
  - 点「确认删除」：`deleteModel({..., confirmed: true})` 或 `deleteModelProvider({..., confirmed: true})`；成功 → `onDone()`（关闭 + `load()` 重读 + `onChanged?.()`）；失败：若是 409 `model_in_use_running` / `model_in_use_history` → 用返回的 sessions 更新成对应状态；否则显示错误文案。
  - 文案里的数字、标题以接口返回为准；不写死。
- 行数控制：`models-pane/index.tsx` 现在 410 行，加上状态与渲染会过 500 → 按 AGENTS 11.9 把「已配置的一行 + 模型清单」拆成独立组件（如 `app/components/models-configured-row/`，props 传 entry + 回调），删除弹框单独一个组件（上面已定）。

#### (3) 编辑弹框 `app/components/models-add-dialog/`

- **内置厂商编辑**（现在只是换 key + 预览模型）：
  - 新增「当前模型」可删清单：每行模型名 + 「移除」按钮；点「移除」在本地把该 id 标为待删（视觉上划掉/标「保存后删除」），保存前可再点「撤销」恢复；只有 1 个模型时禁用并显示「只剩 1 个模型，不能单独删除；要清掉请删除整个供应商。」（`builtin-fields.tsx` 原来那段 `当前已选 N 个模型` 的预览改成可操作清单；props 增加 `removedModelIds` / `onToggleRemove`）。
  - 保存：`removeIds = removedModelIds`。若 `removeIds` 非空：先调 `getModelUsage({ provider, models: removeIds })`：
    - `running.length > 0` → 在弹框里显示阻止信息（列出运行中会话），**不保存**；
    - 否则打开二次确认弹框（与列表同一个 `models-delete-dialog` 的展示组件，或一个只做展示的 `ModelRemovalConfirm`）：列历史会话（若有）+ 默认模型变更（若有）+「取消」/「确认删除并保存」。
    - 确认后调 `saveBuiltinEdit({ provider, ...(apiKey.trim() ? {apiKey: apiKey.trim()} : {}), removeModelIds: removeIds, confirmed: true })`；成功 → `onSaved()`。
  - 没有 `removeIds` 时（只换 key / 不改）：直接 `saveBuiltinEdit({ provider, ...(apiKey 有值就带) })`；key 留空且有已存 key 时合法（C157）。
- **自定义厂商编辑**：drafts 本来就每行有 ×（`custom-fields.tsx:124-137`）；只剩 1 行时禁用 + 补上面那句提示。
  - 保存时：`removeIds = editing.models 里不在 drafts 的 id`。非空 → 同样先 `getModelUsage` → 运行中阻止 / 否则二次确认（历史会话 + 默认模型变更：「默认模型会自动从 X 改为 Y（新清单第一个）」）→ 确认后 `saveCustomProvider({..., confirmed: true})`；空 → 原样保存。
  - 注意：编辑 id 字段 = 旧 id 被删 + 新 id 被加，属于删除语义（会被守卫/确认）；文案不特别提示，按「旧 id 的会话受影响」列出会话。
- 全部 UI 文案按原型定稿；删除按钮一律 `Button` 危险色；不新增图标（除非原型定稿要用，用的话走 `app/components/ui/icons/index.tsx` 的 lucide 路线 + `check-icons`）。

### 3.4 并发与边界

- 前端「预检 → 用户确认 → 提交」之间若有新会话开始运行/新历史出现：**服务端在写之前再校验一次**；返回 409 时前端用返回的 `sessions` / `code` 更新弹框（变成阻止态或补上新的历史会话），绝不绕过。
- 所有会话读取都只读；删除接口不触碰 `~/.statve/sessions/**`。
- 删默认模型后立刻 `load()`，默认模型下拉框读到的已是迁移后的值。
- 单模型删除保留凭据（`model-auth.json` 的 provider 条目不动）；整家删除仍按现状删凭据。

### 3.5 不碰

- `lib/agent/index.ts`（红线，不碰）。
- 会话日志格式 / `SessionEntry` / `session store`（只读会话，用新的轻读函数）。
- `MOCK_MODE` 与 C157 之外的 legacy 清理（那是 C157）。
- 不做 key 的回显/来源改动（C157）。

### 3.6 改动点

| 文件 | 改什么 |
|---|---|
| `lib/models/admin/index.ts`（+ `index.test.ts`） | `deleteModel`、`saveBuiltinProviderEdit`、`saveCustomProvider` 处理删项与默认迁移、`defaultModelAfterRemoval` |
| `lib/session/read/index.ts`（+ `index.test.ts`） | `readLatestSessionModel` |
| `app/api/config/models/_lib/model-removal/index.ts`（新）+ `index.test.ts` | 使用情况扫描 + `assertModelRemovalAllowed` + `ModelRemovalBlockedError` |
| `app/api/config/models/usage/route.ts`（新） | 预检使用情况 |
| `app/api/config/models/model/route.ts`（新） | 删除单个模型 |
| `app/api/config/models/provider/route.ts` | `confirmed` + 守卫 |
| `app/api/config/models/builtin/route.ts`（加 PUT）、`builtin/key/route.ts`（删）、`custom/route.ts` | 编辑保存的删除校验 / 新保存接口 |
| `app/services/models/index.ts` | `getModelUsage`、`deleteModel`、`saveBuiltinEdit`、错误类带 `code/sessions` |
| `app/components/models-pane/index.tsx`（+ css） | 模型行删除按钮、单模型提示、删除入口改弹框、可能拆行组件 |
| `app/components/models-delete-dialog/index.tsx`（+ css，新） | 删除确认弹框（加载/阻止/确认三态） |
| `app/components/models-add-dialog/*` | 内置编辑的模型清单可删、自定义提示、保存前的预检 + 二次确认 |
| `workspace/prototype-model-config-fixes.html`（一次性原型） | 先出样、Owner 确认后才写 `app/` |

## 四、验收

### 4.1 数据层（`lib/models/admin/index.test.ts`，临时 home 走真 `models.json`）

- 内置厂商 3 个模型删中间 1 个：剩 2 个、`model-auth.json` 的 key 原样、其它厂商不动。
- 删默认模型：`defaultModel` 变成同供应商剩余数组的第一项；删非默认模型：`defaultModel` 不变。
- 单删到只剩 1 个后再删：抛「最后一个模型」错误，文件不变。
- 删不存在的 provider / modelId：抛错。
- 自定义厂商删 1 个：`name / baseUrl / models 其余项` 保留、凭据不动；删默认 → 默认变新列表第一项。
- `saveBuiltinProviderEdit`：只换 key（`removeModelIds` 空）、只删模型（`apiKey` 空，key 不变）、两者一起；`removeModelIds` 含不存在的 id → 报错；删光 → 报错。
- `saveCustomProvider` 编辑时去掉某 id：按删除语义处理（默认迁移）；名字/规格变化但 id 相同不算删除。
- `deleteModelProvider` 现有断言保持（整家删除 → 清默认 + 删 key）。
- `defaultModelAfterRemoval`：命中/不命中/删整家（to: null）三种。

### 4.2 会话扫描与守卫（`lib/session/read/index.test.ts` + `app/api/config/models/_lib/model-removal/index.test.ts`）

- `readLatestSessionModel`：用真实 `JsonlSessionStore` 写出的会话文件（不手拼 JSONL）：
  - 多条 `settings` → 取最新那条的 model；
  - 只有旧 `model` 条目 → 取它；
  - `settings` 与旧 `model` 混排 → 取文件里靠后的那条（与 store 折叠语义一致）；
  - 尾部半行坏 JSON、没 model、文件不存在 → 不崩，返回 `undefined`。
- `findModelUsages`（临时 home + 真会话文件；`activeSessionIds` 注入）：
  - 会话 A 最新 settings 是 `provider=X, model=m1`、不在 active → `idle` 含 A；
  - 会话 B 是 `X/m2`、在 active → 目标 `X/m1` 时不算命中；目标 `provider X`（删整家）时 `running` 含 B；
  - 没有记录模型的会话：不列入 `idle`；若它 active 且默认模型命中目标 → 列入 `running`；
  - 多个 `modelIds` 一次删（编辑弹框）：两个模型各自的会话都进对应组，去重；
  - `assertModelRemovalAllowed`：有 running → 抛 `model_in_use_running`（即使 `confirmed: true` 也抛）；只有 idle 且未 confirmed → 抛 `model_in_use_history` 且 `sessions` 是它们；`confirmed: true` → 通过；都没有 → 通过。

### 4.3 接口（路由单测或按现有惯例的人工 curl 步骤；至少要有下面这些可复现的请求）

> 判定标准用「返回码 + JSON + 磁盘是否被改」三条一起看。

1. `GET /api/config/models/usage?provider=<p>&model=<m>`：返回 `{ running, idle, defaultModelChange }`，与上面单测同一份数据；省略 `model` 时按整家算。
2. `DELETE /api/config/models/model`，body `{ provider, modelId }`：
   - 历史会话在用、未带 `confirmed` → 409，`code: "model_in_use_history"`，`sessions` 有 id/title；`models.json` **未变**；
   - 同上带 `confirmed: true` → 200，模型被删，受影响会话的 `session.jsonl` **文件内容未变**（可 `git diff` 或文件哈希对比）；
   - 有运行中会话在用 → 409 `model_in_use_running`（带不带 confirmed 都 409），文件未变；
   - 最后一个模型 → 409 `last_model`（或 400，文案含「最后一个模型」「删除整个供应商」），文件未变；
   - 不存在 → 404；
   - 正常删除 → 200；`GET /api/config/models` 反映新清单、默认模型已迁移。
3. `DELETE /api/config/models/provider`：历史/运行中/无引用三种同 2 的判定；删除后凭据被删、默认清空。
4. `PUT /api/config/models/builtin`：只换 key / 只删模型 / 两者一起；删模型时未 confirmed 且有历史 → 409 `model_in_use_history`；运行中 → 409；删除后旧 key 不变（没传 apiKey 时）。
5. `PUT /api/config/models/custom`：去掉一个被历史会话用着的 id → 409（未 confirmed），confirmed 后保存成功且默认模型迁移；名字/规格变化不触发 409。
6. 旧路由 `/api/config/models/builtin/key` 已删（访问 404）。

### 4.4 界面人工验收（先过 3.3 的静态 demo 门；默认不截图，由 Owner 人眼点）

1. 多模型供应商展开：每个模型行尾有「删除」；单模型供应商那一行也有，但只剩 1 个模型时禁用并显示「只剩 1 个模型，不能单独删除；要清掉请删除整个供应商。」
2. 删一个**不是**默认、没人用的模型：弹确认框（标题 + 取消/确认删除）→ 确认后模型消失、计数更新、key 还在。
3. 删默认模型：确认框写明「默认模型会自动从 X 改为 Y」；确认后默认模型下拉框显示 Y。
4. 删被 2 个历史会话使用（都不在跑）的模型：确认框列出这两个会话标题；确认后删除；打开这两个会话看到「当前模型不可用…请重新选择」；聊天记录完整；重选模型后可继续；重新添加同 `provider+model id` 后旧会话恢复可用。
5. 有会话正在运行且在用要删的模型：点删除 → 弹框显示「暂时不能删除」+ 运行中的会话，没有确认按钮（接口也 409）；等它结束后再删就能走正常确认。
6. 删整个供应商：同 4/5 的会话清单/阻止行为；删后默认模型变「未设置」、key 被清。
7. 编辑内置厂商：清单里可标记删 1 个 → 保存时先弹同样的确认（历史会话/默认变更）；运行中则阻止、不保存；无删除时只换 key 的行为不变；key 留空 + 只删模型能保存成功。
8. 编辑自定义厂商：× 删掉 1 个 → 保存时同样预检/确认；只剩 1 个时 × 禁用 + 提示。
9. 点取消/关闭任何确认框：什么都不改（配置、默认模型都没动）。

### 4.5 机械闸门

- `node node_modules/typescript/bin/tsc --noEmit` 通过
- `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' lint` 通过
- `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' test` 全绿（沙箱拦住 vitest 的 spawn 时按 AGENTS「环境与验证」用 `danger-full-access` 跑）
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`（若 UI 改动触及；动效只用 CSS，不写 JS 动画）
- `node scripts/check-plan.mjs` 绿
- `git diff --name-only` **不含 `lib/agent/index.ts`**

## 五、明确不做 / 风险

- **不做 pi-web 式自动兜底换模型**；不写回/不改写历史会话记录；不做「自动把会话迁到别的模型」。
- 不把删除做成 pi-web 那样「无确认、只靠保存」：我们是每次删除都确认 + 服务端复核（Owner 要求「二次提示」）。
- 不删会话、不删聊天记录；不改 session store；不做 provider 下的批量多选删除（编辑弹框里的多删已覆盖）。
- 删单模型不删 key、删整家仍删 key（沿现状）；不改默认模型下拉的其它语义。
- 风险：会话扫描是「读每个会话尾部」的只读操作，几十到几百会话可接受（不会全量读文件；`linesBackward` 到尾找到第一条 settings 就停）；极小的竞态（预检后瞬间起跑）由写盘前服务端再校验兜住，仍返回 409 让用户重试，不做锁。

## 六、实施补记与终态（2026-12-30）

### 6.1 最终行为（Owner 2026-12-29 晚 — 12-30 早的反馈后定稿，以此为准）

1. **入口与图标**：主列表展开后的模型行尾 + 编辑弹框里的模型清单都可用；删除用 **垃圾桶图标**（`ui/icons` 新增 `TrashIcon`，lucide-static v1.75.0 `trash-2` 路径），**常驻错误红**、悬停浅红底；只剩 1 个模型时图标禁用并显示「只剩 1 个模型，不能单独删除；要清掉请删除整个供应商。」。自定义厂商编辑里原来的 × 也换成同一垃圾桶图标。
2. **一次只能删一个模型（Owner 补充）**：编辑弹框里删掉 1 个后，本次编辑的其余已存模型垃圾桶禁用，保存后再删下一个；自定义厂商里改动其他已有模型的 id 也会被算作「删旧 + 加新」，导致一次删多个时保存会被拦。**后端同样兜底**：`PUT /api/config/models/builtin` 只接受单个 `removeModelId`；`PUT /api/config/models/custom` 与 `saveCustomProvider` 发现去掉超过 1 个 id 返回 / 抛出「一次只能删除一个模型，保存后再删下一个。」。
3. **至少保留 1 个模型**：主列表与编辑弹框都禁用最后一个模型的删除并给出提示；内置 / 自定义的保存层继续拒绝删光（要清掉请删除整个供应商）。
4. **确认框文案（无数量、无会话标题、无废话）**：
   - 普通单模型删除：标题「删除模型「X」？」+ 一句「删除后，它会从「供应商」的模型清单里移除。」+「取消 / 确认删除」；
   - 有历史会话用过：固定一句「有历史会话使用过它，删除后打开这些会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）。」；
   - 删的是当前默认模型：固定一句「它是当前的默认模型，删除后会自动改用「供应商 / 接班的模型」。」；
   - 历史 + 默认同时命中：两句都保留；
   - 删整个供应商：固定两句「删除后会移除它的模型配置和已保存的 API key。」+「历史会话如果使用过它的模型，删除后打开这个会话会提示「当前模型不可用」，需要重新选择模型才能继续（聊天记录不受影响）。」。
   - 文案纯函数住在 `app/lib/model-removal-copy/index.ts`（有单测）；不显示数量 / 标题。
5. **有会话正在运行**：**不弹框**。先 `GET /usage` 预检；有运行中的会话就用 **C159 已封装的 `ui/message`**（antd message 形态）的 `message.error(...)`：「暂时不能删除：有会话正在运行并使用它，请等这些会话结束后再试。」；不打开确认框、不删除。点「确认删除」后服务端写盘前再查一次，仍 409 `model_in_use_running` → 同样用 message 阻止。`app/layout.tsx` 已挂一次 `<MessageHost />`（C159 交付时留下的接入点）。**不再使用 `config-dialog/toast`** 处理本场景；那套带「三段证据」的旧 toast 保持原样不动。
6. **去掉「撤销」**：未经 Owner 讨论的撤销交互删除。编辑弹框里点垃圾桶 = 把这行从**本次编辑草稿**移除（与自定义厂商原有 × 一致），点「保存」才真正删，关闭不保存则不变；无「保存后删除 / 撤销」状态。
7. **默认模型迁移保留**：删默认模型自动切到同供应商剩余数组第一项，并在确认框用上句说明；删整个供应商时默认模型清空（沿用现状，不再额外在确认框里写「默认模型变为未设置」——最终文案按第 4 条固定两句）。
8. **历史会话不改写（DSH 式）**：删配置不碰任何 `session.jsonl`；打开受影响会话会提示当前模型不可用、重选后继续；把同一 provider + model 加回来即恢复。运行中的会话阻止（除非模型不是它当前用的那个）——在跑且没有记录模型的会话按当前默认模型兜底判断。
9. **key 与默认迁移**：删单个模型不动该供应商的 key；删整个供应商仍清 key（现状）；`defaultModelAfterRemoval` 仍由 admin 与 `/usage` 共用。
10. **后端实现落点**：
    - `deleteModel`、`saveBuiltinProviderEdit({ ..., removeModelId? })`、`saveCustomProvider` 的单删限制与默认迁移、`deleteModelProvider`（未变）在 `lib/models/admin/index.ts`（单测 20 条）；
    - `readLatestSessionModel` 在 `lib/session/read/index.ts`；
    - 使用情况 / 守卫在 `app/api/config/models/_lib/model-removal/index.ts`（7 条单测），守卫文案已改成固定句（不再拼接数量 / 标题；返回体仍带 `sessions` 供服务端 / 调试，前端不展示）；
    - 路由：`usage`（GET）、`model`（DELETE）、`provider`（DELETE + confirmed）、`builtin`（PUT，`removeModelId` 只能一个）、`custom`（PUT，一次最多去一个已存 id）；旧 `builtin/key` 路由已删；`app/api/config/models/_lib/removal-response/index.ts` 收拢 409 / 400 响应组装。
11. **前端实现落点**：
    - `app/components/models-pane/index.tsx` + css：模型行尾红色垃圾桶、单模型禁用 + 提示、供应商删除改用统一弹框流程、去掉行内确认条与旧 env 提示；
    - `app/components/models-removal/index.tsx` + css：共用 hook `useModelRemoval`（预检 → message 阻止 → 确认框 → 确认/保存；错误处理）；
    - `app/components/models-add-dialog/`：`BuiltinFields` 的「当前模型」可删清单 + 密钥掩码 placeholder；`CustomFields` 的垃圾桶 + 单删限制 + 提示；`provider-select.tsx` 拆出供应商下拉；`shared.ts` 放纯函数（删除集合、保存按钮状态等）并新增 `index.test.ts`；`AddModelDialog` 每次确认通过 `request(target, action)` 带上「验证后的保存动作」；
    - 原型 `workspace/prototype-model-config-fixes.html` 已按 Owner 的最终反馈更新（红色垃圾桶、普通删除保留「从清单移除」那一句、历史固定句、去掉撤销、`ui/message`），Owner 确认后开始改 `app/`；C159 的 message 组件未改，只做了 `MessageHost` 挂载与调用。

### 6.2 验证证据（2026-12-30 开发机）

- `node node_modules/typescript/bin/tsc --noEmit`：exit 0。
- `node node_modules/eslint/bin/eslint.js .`：exit 0（全量 lint；三个 API 路由与新增组件都已过）。
- `node node_modules/vitest/vitest.mjs run --pool=threads`：**144 文件：143 passed / 1 skipped；2017 条：2015 passed / 2 skipped**，exit 0。
- 相关单测：`lib/models/admin` 20、`app/api/config/models/_lib/model-removal` 7、`lib/session/read` 21、`app/lib/model-removal-copy` 5、`app/components/models-add-dialog` 8、`ui/icons` 32、`ui/message` 14。
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`：通过。
- `lib/agent/index.ts` 未出现在 diff 中。

### 6.3 验收终态（逐条对第四节；早期「清单 / 撤销 / 运行中弹框」条目以 6.1 为准）

1. **4.1 数据层：完成**。内置 / 自定义删中间项、删默认迁移、删到最后一个拒绝且文件不变、未知 id、保存编辑的 key 保留、自定义一次去多 id 被拒，均有单测；`removeModelIds` 数组口径已在实现中收成单个 `removeModelId`。
2. **4.2 会话扫描与守卫：完成**。`readLatestSessionModel`（最新 settings / 旧 model / 混排 / 坏行 / 缺文件）与 `findModelUsages`、`assertModelRemovalAllowed` 单测全绿；守卫文案已按最终反馈固定为一句（旧测试断言已更新）。
3. **4.3 接口：代码完成，未做逐条人工 curl**。路由与守卫 / admin 的连接已实现，但这次没有起 dev server 做 4.3 列出的逐条请求，也没有新增 route 级自动化测试（仓库当前没有路由测试惯例）；如有需要，下一步可补一个临时 `STATVE_HOME` 的 API 冒烟。**这是唯一没有机器证据的验收面，如实留在这里。**
4. **4.4 界面人工验收：代码完成，未自己开浏览器 / 截图**（按 AGENTS 默认不主动验浏览器）。主列表、编辑弹框、确认框、message 阻止都已按 6.1 落地；等待 Owner 人眼点一遍，并按实际观感再调。
5. **4.5 机械闸门：完成**（见 6.2）。

### 6.4 与早期设计的差异（便于对照时间线）

- 早期 3.1 / 3.3 说「历史会话二次确认并列清单」→ 最终：**只给一句固定文案，不列数量 / 标题**；返回体仍有 `sessions` 但不展示。
- 早期 3.3 说「运行中打开弹框、只有关闭按钮」→ 最终：**不弹框，用 `ui/message`**。
- 早期 3.3 说「保存前可撤销 / 划掉标记」→ 最终：**没有撤销，直接从草稿移除，保存才生效**。
- 早期 3.3 说「删除按钮用 `Button`、不新增图标」→ 最终：**红色垃圾桶图标，新增 `TrashIcon`**。
- 早期 3.1 / 3.2 的「编辑弹框一次可删多个」→ 最终：**一次只能删一个**（前后端同时限制）。
- 早期 3.2 的 `removeModelIds: string[]` → 最终：`removeModelId?: string`（自定义厂商仍是在提交全表时对比出最多 1 个被去掉的 id）。

## 七、验收反馈修复（2026-12-30）

用户实际验收后提了 4 点，本轮只做修复；按用户意见**没有**把供应商 ⋯ 菜单封装成通用组件（后面再考虑）。

1. **删除确认框立刻弹**：`useModelRemoval` 点击时先把弹框放出来（`usage: null, checking: true`），同时后台 `GET /usage` 查使用情况；查回来前确认按钮是「检查中…」禁用、取消可用；查回来后再更新历史会话 / 默认模型文案。查到有运行中会话 → 关掉弹框，只用 `message.error`；查询失败 → 错误留在弹框里、确认禁用（不冒险用没查过的状态去删）。新增 `app/components/models-removal/index.test.tsx`（5 条 jsdom）钉住这套时序。**取舍**：弹框立即出现，但「有没有人在用」回来前不能点确认——避免用户没看到历史会话提示就删掉。
2. **供应商 ⋯ 菜单加「新增」**：`ModelsPane` 的 dialog 状态多一个 `target`；`AddModelDialog` 新增 `addingTo`。内置厂商：预选该 brand / provider、标题「新增模型」，已有模型标「已添加」，验证后勾选其他模型保存；自定义厂商：打开同一表单（带原清单 + 追加一行空白模型），标题「新增模型」，保存就是给原供应商加模型，不新建供应商。
3. **菜单点外面收起**：只在 `ModelsPane` 局部修复 —— 菜单打开时在 `document` 上监听 `pointerdown` / `Escape`，触发按钮和菜单带 `data-model-menu`；点菜单外或按 Esc 收起。新的通用菜单组件留待后续。
4. **单模型供应商也能收起**：`ConfiguredRow` 的 `collapsible` 改成 `models.length > 0`；多模型继续用 `expandedKeys`（默认折叠），单模型用 `collapsedKeys`（默认展开、可收起）；列表说明文案同步为「点厂商名展开或收起（单模型默认展开）」。
5. **编辑弹框去掉两行说明文案**（Owner 验收时要求）：删掉内置厂商「当前模型 点垃圾桶从本次编辑里删掉，保存才生效」整行，以及内置 / 自定义编辑时「至少要保留 1 个模型；一次只能删除一个，保存后再删下一个。」那一行；对应常量 `KEEP_ONE_RULE` 与 `.rule` 样式一并删除。删完一个后的提示（`ONE_AT_A_TIME_HINT` / `LAST_MODEL_HINT`）与垃圾桶禁用状态保留不变。
6. **子模型列表加边框 + 对齐**（Owner 验收第二轮；原型 `workspace/prototype-model-config-feedback.html` 确认后实施）：`models-pane.module.css` 的 `.models` 由「只有左边竖线」改为浅边框卡片（1px `--line-soft`、6px 圆角、`--recorder` 底）；`.modelRow` 改为固定三列网格（名称列 / 小字列 / 24px 删除列），名称与小字基线对齐、超长各自省略（加 `title` 悬停看全文），删除按钮仍居中常驻错误红。只改外观，交互与禁用规则不变。
7. **密钥占位文字按添加 / 编辑区分**（同轮；详见 C157 详案 6.4）：内置密钥框改为「输入新 key（留空用已保存的 ••••••••a1b2 验证）」（添加）与「输入新 key（留空保留已保存的 ••••••••a1b2）」（编辑），不再都以「已保存：」开头；自定义厂商编辑 / 新增沿用后者；删除编辑内置时的重复提示「留空保留原 key。」。两个占位函数从组件里移到 `shared.ts` 并补单测。
8. **两处原生 `<select>` 换成 C160 的 `ui/Select`**（同轮）：`models-pane` 的「默认模型」（分组、`size="small"`、没有默认模型时 placeholder 为「未设置默认模型」）与 `builtin-fields` 的「入口」（`id="model-entry"` 继续配 `<label htmlFor>`）。选中值、选项、禁用条件、保存后刷新逻辑都不变。供应商选择的自定义下拉（带品牌图标 / 提示）经 Owner 确认暂不换。

补记后的闸门（第二轮）：`tsc --noEmit` exit 0、全量 ESLint exit 0、全量单测 **145 文件：144 passed / 1 skipped；2039 条：2037 passed / 2 skipped**、`check-icons` / `check-motion` / `check-plan` 通过。第一次全量跑出现过 1 条与本次无关的测试失败（未保存日志，无法指出是哪一个）；紧接着重跑全量全绿，按 C160 详案记录过的「并行下少数用例在 5 秒超时线附近」的波动对待。真实浏览器观感仍待 Owner 人眼验收。
