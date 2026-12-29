# B9 · 模型请求重试与退避

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：`PLAN.md` 需求池 B9 行（外部评估 S1，2026-08-31 收编）+ 2026-12-29 代码实读（每条带 file:line）。

## 一、需求（池子行原文）

**模型请求重试与退避**（外部评估 S1）：瞬时错误（429/5xx/超时）指数退避重试 2~3 次（`Retry-After` 头优先）、永久错误（401/400）fail-fast、请求加空闲超时兜底；重试过程发轨迹事件。

## 二、依据

### 2.1 跟谁学

Claude Code / pi / DSH —— pi-ai 自带 `retryProviderRequest`（`node_modules/@earendil-works/pi-ai/dist/utils/provider-retry.js`），策略：408/409/429/5xx 与「无 status 的网络错误」可重试；400/401/403 不重试；`Retry-After` / `retry-after-ms` 头优先；否则指数退避 `0.5 × 2^n` 秒、封顶 8s、带抖动。

### 2.2 现状（2026-12-29 代码实读）

| 事实 | 位置 |
|---|---|
| **有两条模型路径**：① pi-ai 适配器 `PiAiModel`（C25 之后的主路径）② 老的 `DeepSeekModel`（`.env.local` / legacy） | `lib/models/pi-ai-model/index.ts:41` · `lib/deepseekModel/index.ts:47` |
| `PiAiModel` 调 `models.streamSimple(model, context, { signal, sessionId, reasoning })` —— **没传 `maxRetries`**，而 pi-ai 的 `retryProviderRequest` 默认 `maxRetries = 0` ⇒ **一条也不重试** | `lib/models/pi-ai-model/index.ts:57-62` · `provider-retry.js:78`（`options.maxRetries ?? 0`） |
| pi-ai 的 `StreamOptions` 本来就接受 `maxRetries` / `maxRetryDelayMs` / `timeoutMs`（请求超时） | `pi-ai/dist/types.d.ts:95-106` |
| `DeepSeekModel.postChatCompletion`：`fetch` 一次；失败 → 网络错误或 `!response.ok` → 直接 `errorAssistant("http", …)` / `"network"`，**没有重试、没有超时** | `lib/deepseekModel/index.ts:101-147` |
| 错误统一转成 `AssistantMessage(stopReason: "error")`，引擎看到 error 就收尾（`lib/agent/index.ts:152-158`）—— 一次 429 就等于整轮报废 | 同左 |
| `AgentEvent`（`lib/types.ts:195-265`）**没有** retry / model 级事件类型 | `lib/types.ts:195-265` |
| `trace-steps` 的 `foldEvent` 对不认识的事件走 `default: return`（忽略），所以**新增事件类型不会打坏轨迹折叠** | `app/lib/trace-steps/index.ts:194-231` |

## 三、详细设计

> 一句话：**重试放在两个适配器里（引擎无感）**；pi-ai 那条路把 pi 现成的重试打开，legacy 那条用一个小工具函数补齐。**轨迹事件单独一步**，因为它要碰红线。

### 3.1 pi-ai 路径（主路径）：把现成的重试打开

`PiAiModel.complete` 的 `streamSimple` 选项加三个常数（模块级常量，集中一处）：

```
maxRetries: 2            // 最多再试 2 次 = 共 3 次
maxRetryDelayMs: 30_000  // 服务端让等得更久就立即失败（不干等）
timeoutMs: ...           // 请求超时兜底（常量，取值见 3.3）
```

- 重试判据 / 退避 / `Retry-After` 全部由 pi-ai 的 `retryProviderRequest` 负责 —— **不自己再写一套**（同一个仓库里两套重试策略 = 两份会漂的真相）。
- pi-ai 重试时会重新发请求；流式（`streamSimple`）的重试是在**建立响应**之前做的（`provider-retry.js` 包的是 `create(...).withResponse()`）。
- **agent 被中止**：`signal` 已经传给 pi-ai，`abortableSleep` 会立刻抛出 abort —— 用户点「停止」不会被退避卡住（`provider-retry.js:52-66`）。

### 3.2 legacy `DeepSeekModel` 路径：一个小工具

新模块 **`lib/model-retry/index.ts`**（纯函数，node 可测）：

| 函数 | 作用 |
|---|---|
| `isRetryableStatus(status)` | 429 / 5xx / 408 可重试；400 / 401 / 403 / 404 不重试 |
| `retryAfterMs(headerValue)` | 解析 `retry-after`（秒或 HTTP-date）与 `retry-after-ms` → 毫秒；解析不了 → `null` |
| `retryDelayMs({ attempt, retryAfter, base=500, cap=8000 })` | 有 `retryAfter` 用它的值（封顶上界 = 3.3 的 `maxRetryDelayMs`，超了直接不重试）；否则 `base × 2^attempt` 封顶 `cap` |
| `shouldRetry({ status, attempt, maxRetries })` | `attempt < maxRetries` 且状态可重试 / 网络错误 |

`postChatCompletion` 改成：

```
for (let attempt = 0; ; attempt++) {
  try { response = await fetch(...) } catch (e) { … 网络错误 ⇒ 可重试，除非 aborted }
  if (!response.ok) {
    若 shouldRetry ⇒ await sleep(retryDelayMs(...), input.signal)；continue
    否则 → errorAssistant("http", httpErrorText(response))（现状）
  }
  return { kind: "ok", response }
}
```

- **休眠用可中止的 `sleep`**（`input.signal` abort 时立刻返回 `abortedMessage()`）——与管理器 `backoffDelay` 的 `abortableSleep` 同款。
- `MAX_RETRIES = 2`（与 pi-ai 路径同一个常量，从 `lib/model-retry` 导出）。
- 流式 path 里的「读流中途断掉」**不在 v1 范围**（响应已开始，重发会重复已显示文本）。

### 3.3 常数（集中一处，`lib/model-retry/index.ts` 导出）

| 名字 | 值 | 为什么 |
|---|---|---|
| `MODEL_MAX_RETRIES` | `2` | 需求写 2~3 次；两次重试够覆盖瞬时抖动 |
| `MODEL_RETRY_MAX_DELAY_MS` | `30_000` | 服务端要等更久就干脆失败（不挂死） |
| `MODEL_TIMEOUT_MS` | `300_000` | 请求级超时兜底（pi-ai SDK 默认 10 分钟级别）；超时算网络错误 → 走重试 |

### 3.4 轨迹事件（**另开 plan = C154**，本轮不做）

> **2026-12-29 定（Owner 问「为什么要改核心」后，PM / Designer / Alma 一致选 C）**：B9 这一轮**只交付 §3.1–3.3**（重试本身生效），这一节**另开一项 C154**、等 Owner 想看时再单独走红线评审。
>
> **2026-12-29 读 pi 后的改口**：pi 把重试分两层——provider 层在适配器内（默认不重试、无事件），**会话层**在 core 循环之外自己发 `auto_retry_start/end`（`agent-session.ts`，`AgentSessionEvent extends AgentEvent` 自扩），core 一行不动。照此，C154 应改由包在 `runAgentLoop` 外的 `app/api/chat/_pipeline` 发事件，**大概不用碰红线**（前提待验证：适配器怎么把「重试了」传出来）。见 `PLAN.md` 的 C154 行。
>
> 为什么不走旁路：重试发生在适配器 `complete()` 里，适配器拿不到引擎的 `emit`；工厂（`lib/models/runtime/index.ts:245`、`lib/selectModel.ts:34`）按会话构造实例、拿不到每次 run 现做的 recorder ⇒ 想绕开引擎就得自己造一条并行的上报通道（事件进不了 `AgentEvent` 流，前端 SSE 也收不到），两条通道迟早会漂。
>
> **2026-12-29 之后（Owner 定「session 是唯一信息源」）**：C154 的最终形状改为**把重试记录写进 session** —— 挂在返回的那条 `AssistantMessage.retry` 上（适配器写、`appendMessage` 原样落盘、模型投影天然不带），**不碰红线 `lib/agent/index.ts`、不发 `model_retry` 事件**。下面这套 `onRetry` 回调 + `AgentEvent` 已被取代，留作出处。详案见 `doc/plan/c154-retry-observability.md`。

需求里的「重试过程发轨迹事件」要引擎 emit ⇒ 改 `lib/agent/index.ts`（**红线**）：

- `lib/model.ts` 的 `CompleteInput` 加可选回调 `onRetry?: (info: { attempt: number; delayMs?: number; reason: string }) => void`；两个适配器在每次重试前调它。
- 引擎里 `options.model.complete({...})` 传 `onRetry: (info) => emit({ type: "model_retry", ...info })`；`AgentEvent` 加一种事件。
- ⚠️ **按 AGENTS 红线纪律**：这步必须**独立成一个 commit**，先精读 pi 的对应实现 → 对比 → 展示结论 → 经用户确认（「为什么」见 `AGENTS.md` 第 0 条）。
- 若 Owner 认为这步不值得碰红线，**3.1–3.3 仍然可以单独交付**（重试本身生效，只是轨迹里看不到）。

### 3.5 不碰

- `lib/agent/index.ts` 的循环逻辑（第 3.4 步只加一个 emit 回调，若做）。
- 流式读取中断（3.2 已说明）。
- 请求内容 / 提示词 / usage 映射 / 缓存。

### 3.6 改动点

| 文件 | 改什么 |
|---|---|
| `lib/model-retry/index.ts`（新）+ `index.test.ts`（新） | 3.2 的纯函数 + 3.3 的常数 |
| `lib/models/pi-ai-model/index.ts` | `streamSimple` 传 `maxRetries` / `maxRetryDelayMs` / `timeoutMs`（+ 3.4 的 `onRetry`） |
| `lib/deepseekModel/index.ts` | `postChatCompletion` 重试循环 + 可中止 sleep |
| `lib/model.ts` | `CompleteInput.onRetry?`（3.4） |
| `lib/types.ts` · `lib/agent/index.ts` | `model_retry` 事件 + 引擎 emit（3.4，独立 commit） |

### 3.7 明确不做（v1，2026-12-29 Designer + PM 定）

- **界面不显示「正在重试第 2/3 次」**——不弹提示、不弹窗、不占一条工具行。B9 没有界面改动，用户能感到的只有**等待时间变长**（最多几秒）。
- 如果以后真要显示，那是**另一条显示规则**（要原型、要状态位），不要塞进 B9。
- 重试过程只走轨迹事件（3.4，红线那一步）；3.4 不做时，重试照样生效，只是轨迹里看不到。

## 四、验收

### 4.1 纯函数（`lib/model-retry/index.test.ts`）
1. `isRetryableStatus(429)` / `500` → true；`400` / `401` / `403` → false。
2. `retryAfterMs("2")` → 2000；`retryAfterMs("Wed, 21 Oct 2015 07:28:00 GMT")` → 日期差（可正可负）。
3. `retryDelayMs({ attempt: 0 })` → 500；`attempt: 1` → 1000；大到封顶 8000。
4. `retryAfter` 比 `MODEL_RETRY_MAX_DELAY_MS` 还大 → 判「不重试」（立即失败）。

### 4.2 legacy 路径（`lib/deepseekModel/index.test.ts`）
5. **stub fetch：前两次 429、第三次 200** → `complete` 返回正常消息（非 error），fetch 调 3 次。
6. **stub fetch：401** → 只调 1 次，立即 error（fail-fast）。
7. 429 带 `Retry-After: 0`（不真等）→ 按头给的值走；测试用注入 sleep 或 `Retry-After: 0` 避免真的等。
8. 中途 `signal.addEventListener` abort → 返回 `stopReason: "aborted"`，不再重试。
9. 非流式与流式两条路都走同一个 `postChatCompletion`（现有覆盖保证）。

### 4.3 pi-ai 路径（`lib/models/pi-ai-model/index.test.ts`）
10. `streamSimple` 收到的 options 里有 `maxRetries: 2`、`maxRetryDelayMs`、`timeoutMs`（现有用例里 mock 了 `streamSimple`，加断言即可）。

### 4.4 轨迹事件（3.4，独立红线 commit）
11. 重试时 `AgentEvent` 里出现 `model_retry`（`attempt` 从 1 起）；`trace-steps` 忽略它（不新增记录行）。

### 4.5 机械闸门
`tsc --noEmit` · `npm test` · `npm run lint` · `check-plan`

> 无界面改动，不需要原型。

---

## 六、实施记录（2026-12-29）

- **分支**：`feat/b9-model-retry`（从 `main` 拉出）。**未动红线** `lib/agent/index.ts`（§3.4 待 Owner 拍板，见下）。
- **§3.1 pi-ai 主路径**：`lib/models/pi-ai-model/index.ts` 的 `streamSimple` 选项加 `maxRetries: MODEL_MAX_RETRIES` / `maxRetryDelayMs: MODEL_RETRY_MAX_DELAY_MS` / `timeoutMs: MODEL_TIMEOUT_MS`。策略（哪些错能重试、`Retry-After` 优先、指数退避）全由 pi-ai 的 `retryProviderRequest` 负责，没自己写第二套。
- **§3.2 legacy `DeepSeekModel`**：
  - 新模块 `lib/model-retry/index.ts`（纯函数 + 常数）：`isRetryableStatus` / `retryAfterMs` / `retryAfterFromHeaders` / `shouldRetry` / `retryDelayMs` / `MODEL_MAX_RETRIES` / `MODEL_RETRY_MAX_DELAY_MS` / `MODEL_TIMEOUT_MS`。
  - `postChatCompletion` 拆成「重试循环 + `attemptChatCompletion`（发一次）」：`ok` / `aborted` / `failed`（带 `status` 与 `retryAfterMs`）；失败要不要再试由 `shouldRetry` 判，等待用可被 `signal` 中止的 `abortableSleep`（`DeepSeekModelOptions.sleep` 可注入，单测不真等）。
  - 补记（设计落地时多出的一处）：`retryAfterFromHeaders` 先看 `retry-after-ms`、再看 `retry-after`（对照 pi-ai 的 `getRetryDelayMs`），单独解析毫秒头；`retryAfterMs` 只认秒数 / HTTP-date（与 §4.1 第 2 条一致）。
- **§3.3 常数**：集中 `lib/model-retry/index.ts` 导出 —— `MODEL_MAX_RETRIES=2` · `MODEL_RETRY_MAX_DELAY_MS=30_000` · `MODEL_TIMEOUT_MS=300_000` · 退避基 500ms / 封顶 8s。
- **测试**（新增 19 条）：
  - `lib/model-retry/index.test.ts`（14 条）：可重试状态、`retryAfterMs`（秒 / HTTP-date / 解析不了）、`retryAfterFromHeaders` 优先级、`shouldRetry`（次数用尽 / 永久错 / 网络错误 / 等待超上界）、`retryDelayMs`（500→1000 封顶 8000、听 `retryAfter`）。
  - `lib/deepseekModel/index.test.ts`（+4 条）：两次 429 后 200 → fetch 3 次；`Retry-After: 2` → sleep 收到 2000；401 → 只调 1 次；退避中途 abort → `aborted` 且不再请求。
  - `lib/models/pi-ai-model/index.test.ts`（+1 条）：`streamSimple` 收到的 options 带 `maxRetries` / `maxRetryDelayMs` / `timeoutMs`。
- **机械闸门**：`tsc --noEmit` ✅ · ESLint ✅ · 全量 vitest **1970 passed / 2 skipped** ✅ · `check-plan` 一致 ✅。
- **终态**：
  - §3.1 / §3.2 / §3.3 / §4.1–4.3、§4.5：**完成**（2026-12-29）。
  - §3.4 轨迹事件（`model_retry`，红线 `lib/agent/index.ts`）：**不做，已并入 C154**（2026-12-29 Owner 定：改写成 `AssistantMessage.retry` 进 session，不碰红线；形状见 `doc/plan/c154-retry-observability.md`）。
