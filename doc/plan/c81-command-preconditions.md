# C81 · 命令路由的前置条件改成「按需给」

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：`PLAN.md` 需求池 C81 行（2026-12-03 验收 `/reload` 时撞出来的既有缺陷）+ 2026-12-29 代码实读（每条带 file:line）。

## 一、需求（池子行原文）

**命令路由的前置条件改成「按需给」**：`POST /api/chat/command` 现在在执行**任何**命令之前都要求「模型可用」+「会话存在」；而今天 4 个内置命令里只有 `/compact` 两者都要（`/clear` `/export` 要会话，`/reload` 一个都不要）。

## 二、依据

### 2.1 现状（2026-12-29 代码实读）

| 事实 | 位置 |
|---|---|
| 路由在**执行任何命令之前**先 `findCommandSession(sessionId)` —— 没有会话就直接 404 | `app/api/chat/command/route.ts:56-60` |
| 再 `resolveSessionModel({ store })` —— 没配 key / 选不出模型就直接 400 | `:65-68` |
| 然后才 `createCommands(extensionHost)` 并 `registry.execute(line, { store, model }, signal)` | `:70-86` |
| ⇒ **没 key 时，`/clear`、`/export`、`/reload`、`/mcp` 全部 400；没有会话时，`/reload`、`/mcp` 全部 404** | 同左 |
| 各内置命令真正用到什么：`/compact` → `store` + `model`（`lib/commands/compact/index.ts:101-104`）；`/clear` → `store`（`clear/index.ts:27`）；`/export` → `store`（`export/index.ts:29`）；`/mcp` → 谁都不用（`mcp/index.ts` 自己拿 MCP host）；`/reload` → 谁都不用（`reload/index.ts` 调 `runReload`） | 同左 |
| `CommandApi` 把 `store` / `model` 写成**必填**（handler 里直接 `inv.api.store.reset()` 不用判空） | `lib/commands/types.ts:57-62` |
| `SlashCommand` 已有一个同型的「声明式前置」先例：`available?(api): boolean` | `lib/commands/types.ts:88-90` |
| 扩展命令（`source: "extension"`）**不用** `api.store` / `api.model`，它拿的是 `host.sessionId` / `host.cwd` | `app/api/chat/_pipeline/commands/index.ts:219-265`（`toSlashCommand`） |
| 扩展宿主 `getOrCreateExtensionHost` 需要 `cwd`（来自会话的 `location.cwd`） | `lib/extensions/runtime/index.ts:29-49` · 路由 `:70-73` |
| 路由本身**没有单测**（NextRequest 入口），能单测的都是被调动的 `_lib` / `_pipeline` 纯模块 | `app/api/chat/**/*.test.ts` 列表（无 `command/route.test.ts`） |

## 三、详细设计

> 一句话：**每个命令声明「我要不要会话 / 要不要模型」**，路由照声明去取，而不是一律都取。缺省 = 要会话、不要模型。

### 3.1 声明：`requires` 挂在命令定义上（跟 `available` 同一个位置）

`lib/commands/types.ts` 加：

```ts
/** 这条命令执行前必须先有什么（路由照它取，不照「全都得有」） */
export type CommandNeeds = {
  /** 需要会话存在（拿 store / cwd）。缺省 true —— 不声明的命令按老行为 */
  session?: boolean;
  /** 需要可用模型（只有 /compact 这种要调模型的才 true）。缺省 false */
  model?: boolean;
};
```

`SlashCommand` 加一个可选字段 `requires?: CommandNeeds`；`CommandDescriptor` 是 `Omit<SlashCommand, "handler" | "available">`（`types.ts:95`），**自动带上**，前端将来想禁用也能用。

**缺省值**（`lib/commands/index.ts` 导出 `needsOf(command)`，一处定义）：

| 没声明 `requires` 时 | session | model |
|---|---|---|
| 缺省 | `true` | `false` |

- 缺省「要会话」= 保持老行为不变（扩展命令没声明 → 跟今天一样要会话，拿得到 `host.cwd`）。
- 缺省「不要模型」= 只有真正要调模型的 `/compact` 自己声明 `model: true`。

### 3.2 每条内置命令声明什么

| 命令 | `requires` | 依据（§2.1 那两列） |
|---|---|---|
| `compact` | `{ session: true, model: true }` | 摘要要模型 + 落盘要 store |
| `clear` | `{ session: true }` | `store.reset()` |
| `export` | `{ session: true }` | `store.buildContext()` |
| `mcp` | `{ session: false }` | 只读 MCP 状态 |
| `reload` | `{ session: false }` | 只调 `runReload` |
| 扩展命令 | 不声明 → 缺省 `{ session: true, model: false }` | 要 `host.sessionId` / `host.cwd` |

### 3.2.1 新增/改动命令的 checklist（Developer 2026-12-29 提，开工时照它走）

1. **声明写在命令定义里**：`lib/commands/<名>/index.ts` 的 `SlashCommand.requires`；**没有配置文件**。内置命令的登记清单只有一处：`app/api/chat/_pipeline/commands/index.ts:38` 的 `COMMAND_FACTORIES`（查询与执行都从它来）。
2. **handler 要 store / model 就用取值器**：`requireStore(inv.api)` / `requireModel(inv.api)`，不要直接写 `inv.api.store` / `inv.api.model` —— 声明与路由不同步时抛一个说清原因的错，不会到后面才 `undefined`。
3. **两处一起补，少一处测试就红**：`COMMAND_FACTORIES` 里登记一行 + §4.2 第 4 条的 `requires` 断言里加一行（新命令的声明与 §3.2 表同源）。

### 3.3 `CommandApi` 改成部分可用 + 帮助函数

`store` / `model` 都改可选（`store?: JsonlSessionStore` / `model?: TeachingModel`），并在 `lib/commands/index.ts` 加两个取值器（缺了就是「声明与路由不同步」的实现 bug —— 抛一个说清楚的异常，路由那边 500）：

```ts
export function requireStore(api: CommandApi): JsonlSessionStore   // 缺 → throw new Error("命令声明了需要会话，但没有拿到 store")
export function requireModel(api: CommandApi): TeachingModel       // 缺 → throw
```

- 用到的三处 handler 改成 `requireStore(inv.api)` / `requireModel(inv.api)`：`clear`（`:27`）、`export`（`:29`）、`compact`（`:101-104`）。**行为不变**。
- 现有单测里手拼 `CommandApi` 的地方（`clear` / `export` / `compact` / `index` 的 `apiOf` / `fakeApi`）字段变成可选 —— 不改也能过，改动时 **不要** 为了过类型把 `model` 置成 `undefined as never`，直接少了那个键就行。

### 3.4 路由：照声明取

`app/api/chat/command/route.ts` 的执行段（`:51-86`）改成：

1. 解析出命令名（`parseSlashName(line)`，已有）。
2. **取需求**：`commandNeeds(name)` —— 新导出，住 `app/api/chat/_pipeline/commands/index.ts`（内置按 `COMMAND_FACTORIES` 的声明，未知名字 → 缺省 `{ session: true, model: false }`）。
3. `needs.session` 才 `findCommandSession(sessionId)` → 没有才 404（原来这个 404 对 `/reload` 也会抛）。
4. `needs.model` 才 `resolveSessionModel({ store })` → 失败才 400。
5. 扩展宿主：**只有 `needs.session` 时才 `getOrCreateExtensionHost`**（没有会话就没有 `cwd`，造出来也没用）；`needs.session === false` 时 `createCommands()` 不传宿主（`/reload`、`/mcp` 都是内置命令，不传扩展命令不影响）。
6. 传 `registry.execute(line, { ...(store ? { store } : {}), ...(model ? { model } : {}) }, signal)`。

- **错误文案与状态码都不变**（404 `会话不存在：…`、400 `selected.error`、400 `未知命令或技能：…`）—— 只是**少了几条不该发生的拒绝**。
- 判定顺序不变：busy（409）→ 会话（404）→ 模型（400）→ 执行。
- 未知命令在「没会话」时仍会走 404（`needs.session` 缺省 true）—— 这是老行为，不动它，免得把「拼错命令」和「没会话」两条错混在一起。

### 3.5 不碰

- `lib/commands` 注册表的 `register` / `list` / `execute` 语义、`available` 门控。
- 前端：命令面板的元数据不变（`CommandDescriptor` 多带一个可选的 `requires`，没人读）。
- `busyCommandResponse`（409）与 notice 落盘（`:107-109`）。
- 红线文件 `lib/agent/index.ts`（不碰）。

### 3.6 改动点

| 文件 | 改什么 |
|---|---|
| `lib/commands/types.ts` | `CommandNeeds` 类型；`SlashCommand.requires?`；`CommandApi.store/model` 改可选 |
| `lib/commands/index.ts` | `needsOf(command)`、`requireStore(api)`、`requireModel(api)` + 导出 |
| `lib/commands/compact/index.ts` · `clear/index.ts` · `export/index.ts` | 加 `requires`；handler 里改用 `requireStore` / `requireModel` |
| `lib/commands/mcp/index.ts` · `reload/index.ts` | 加 `requires: { session: false }` |
| `app/api/chat/_pipeline/commands/index.ts` | `commandNeeds(name)`（按工厂声明查；未知 → 缺省） |
| `app/api/chat/command/route.ts` | §3.4 的按需取；扩展宿主只在有会话时创建 |
| `lib/commands/index.test.ts` · `app/api/chat/_pipeline/commands/index.test.ts` | §4 的用例 |

## 四、验收

### 4.1 纯函数（`lib/commands/index.test.ts`）
1. `needsOf({ name:"x", description:"d", source:"builtin", handler })`（没声明 `requires`）→ `{ session: true, model: false }`。
2. `needsOf` 对 `{ requires: { session: false } }` → `{ session: false, model: false }`；`{ requires: { model: true } }` → `{ session: true, model: true }`。
3. `requireStore({})` 抛错（错误信息说清是缺 store）；`requireModel({})` 同理；给了就原样返回。

### 4.2 声明与查表（`app/api/chat/_pipeline/commands/index.test.ts`）
4. 五条内置命令的 `requires` 与 §3.2 表一致（逐条断言：`compact` model=true；`clear` / `export` session=true、model=false；`mcp` / `reload` session=false）。
5. `commandNeeds("reload")` → `{ session: false, model: false }`；`commandNeeds("compact")` → `{ session: true, model: true }`；`commandNeeds("不存在的名字")` → 缺省 `{ session: true, model: false }`。
6. 扩展命令（没有 `requires`）经 `commandNeeds` 走缺省 → 仍要会话。

### 4.3 机械闸门
`npm run type-check` · `npm test` · `npm run lint` · `node scripts/check-plan.mjs`

### 4.4 人眼（Owner 真机；路由本身没有单测，真机是这一项的硬证据）

> ⚠️ 前置检查同 C152 §4.2：先确认 3000 端口跑的是 `next dev`。

1. **没有模型 key**（临时把模型配置删掉 / 换成没 key 的会话）：`/reload`、`/mcp`、`/clear`、`/export` 仍能执行（今天全都是 400）。
2. 同样没 key 时 `/compact` → 仍 400，提示模型不可用（这条**应该**失败）。
3. 有会话、有 key 时五条命令照旧都正常（回归）。
4. 没有会话（新开一片空白、还没建会话）时 `/reload`、`/mcp` 能执行（不再 404）。

> 无界面改动（不加新 UI），不需要原型。

## 五、实施记录（2026-12-29）

### 5.1 落地内容

- `lib/commands/types.ts`：新增 `CommandNeeds`；`SlashCommand.requires?`；`CommandApi.store` / `model` 改可选。
- `lib/commands/index.ts`：`needsOf`（缺省 `{ session: true, model: false }` 唯一一处）、`requireStore` / `requireModel`（缺了说清原因地抛）；`toDescriptor` 把 `requires` 带进描述符。
- 五条内置命令各自声明：`compact { session: true, model: true }`、`clear` / `export { session: true }`、`mcp` / `reload { session: false }`；`compact` / `clear` / `export` 的 handler 改走取值器。
- `app/api/chat/_pipeline/commands/index.ts`：新增 `commandNeeds(name)`（按 `COMMAND_FACTORIES` 查，含别名；未知 / 扩展 / 技能 → 缺省）。
- `app/api/chat/command/route.ts`：抽出 `readCommandRequest`（请求体解析）与 `prepareCommand`（按声明取 store / model）；`needs.session` 才查会话（404）、`needs.model` 才选模型（400）；扩展宿主只在有会话时创建；`notice` 落盘在没有会话时跳过（`/mcp` 在空白状态下返回 200 但无盘可落）。
- `lib/index.ts` 门面导出 `needsOf` / `requireStore` / `requireModel` 与 `CommandNeeds`。

### 5.2 单测

新增 8 条：`needsOf` 缺省 / 覆盖（2）、`requireStore` / `requireModel` 抛与放行（2）、`requires` 与 §3.2 表一致（1）、`commandNeeds` 展开（1）、未知名字走缺省（1）、真实扩展宿主命令走缺省（1）。

### 5.3 真机（next dev + curl，2026-12-29；临时 `STATVE_HOME` 复制数据根，没动真实会话）

| 场景 | 命令 | 结果 |
|---|---|---|
| 模型不可用（`models.json` 的 defaultModel 指向不存在的模型） | `/reload` `/mcp` `/export` `/clear` | 200 ✅ |
| 同上 | `/compact` | **400** 「默认模型指向不存在的模型：deepseek/no-such-model」✅ |
| 没有会话（`sessionId = s_c81_no_such_session`） | `/reload` `/mcp` | 200 ✅ |
| 同上 | `/clear` `/export` | 404 「会话不存在」（仍要会话，正确）✅ |
| 有 key、有会话（回归） | `/reload` `/mcp` `/compact` `/export` `/clear` | 全部 200/正常结果 ✅ |
| 未知命令 | `/nosuchcmd` | 400 「未知命令或技能」✅ |

> 说明：单测没覆盖路由（NextRequest 入口），以上表是这一项的硬证据。

### 5.4 终态（逐条）

- §3.1 声明 + 缺省：完成
- §3.2 五条内置声明：完成
- §3.3 `CommandApi` 可选 + 取值器：完成
- §3.4 路由照声明取：完成（另抽出 `readCommandRequest` / `prepareCommand` 以满足 ESLint `complexity ≤ 15`）
- §3.5 不碰、§3.6 改动点：完成（`lib/agent/index.ts` diff 0 命中）
- §4.1、§4.2 单测：完成（8 条）
- §4.3 机械闸门：type-check ✅ · lint ✅ · vitest 1978 passed / 2 skipped · check-plan 一致 ✅
- §4.4 真机：完成（上表；用 curl + 临时数据根做，没动 Owner 的真实会话）
