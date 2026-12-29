# C154 · 重试记录写进 session（可观测性）

> 状态见 `PLAN.md`（状态 = 那一行住在哪一节，这里不写）。

## 一、需求（池子行原文）

**模型重试的轨迹事件**（原 B9 §3.4 拆出）：重试时让运维/开发能看到「这一轮重试过 N 次、因为什么、等了多久」。

**2026-12-29 变化（Owner 定）**：不再「发事件进轨迹」，而是**把重试记录写进 session** —— 原话「我们的趋势是 session 是唯一信息源……现在东拆一个西拆一个 才是要避免的……这种其实可以集成进来的」。PM 裁决：不写 trace、不打 console、不另建一份存储。

## 二、依据

### 2.1 记录形状：**挂在 `AssistantMessage.retry` 上，不新开 entry 类型**（PM 裁决，2026-12-29）

- **A（Developer 初稿）**：新开 `{ type: "retry", id, timestamp, attempt, … }` 条目。
- **B（选定）**：`AssistantMessage` 上加 `retry` 字段。

理由：重试属于这一次模型调用，随结果消息走；`AssistantMessage` 已有两个同类先例（`origin` 产地、`replay` 厂商回放元数据 —— 原样存取，引擎与界面不读）；一次 `complete()` 只产出一条助手消息，独立条目会是「没有主人的条目」；逐次时刻用数组即可保住（`at`）。

## 三、详细设计

### 3.1 字段形状（`lib/types.ts` 的 `AssistantMessage` 新增可选字段）

```ts
retry?: {
  /** 每一次**失败**的尝试，按发生顺序；成功那次看 stopReason 就知道，不写进来 */
  attempts: Array<{
    at: number;            // 这次失败发生的时刻（epoch ms）
    status?: number;       // HTTP 状态码（429 / 500 …）；网络错、超时没有
    errorMessage?: string; // 服务端给的原因（截断后存）；拿不到就不写
    delayMs?: number;      // 失败后等了多久才重发；拿不到就不写（看相邻两条 at 的差）
  }>;
};
```

- **没重试过的消息不带 `retry` 字段**（老数据、普通消息一个字不变）。
- 重试用尽那条 error 消息同样带 `retry`（attempts 记满）+ 原有 `errorMessage`。

### 3.2 两个适配器怎么拿到 attempts（2026-12-29 实读）

**PiAiModel（主路径，B9 的请求级重试在 pi-ai SDK 内）**

- 挂 `StreamOptions.onResponse`（`pi-ai/dist/types.d.ts:76`，`streamSimple` 的 options 透传）。
- 每次 HTTP 响应都会回调，**错误响应也调**：`utils/provider-retry.js:90` `onErrorResponse?.({ status, headers })` 接的就是它；最终成功走 `api/openai-completions.js:142` `{ status, headers }`。
- 所以：同一个 `complete()` 里收到 `status >= 400` 的响应 = 一次失败尝试，记 `{ at: Date.now(), status }`；收到 2xx = 最后一次成功。
- ⚠️ **SDK 不给的东西**（已查 `provider-retry.js`）：错误**正文**和**它算出来的 delay** 都不到回调里，回调只有 `{ status, headers }`。
  - `errorMessage`：pi 路径的中间失败**没有**（最终 failed 的 message 照旧带 `errorMessage`，那是最后的完整错误）。
  - `delayMs`：拿不到；**可以用相邻两条 `at` 的差近似**（下一条响应到达时刻 − 这一次失败时刻），或干脆不写。推荐：不写，读取方需要就看 at 差。
  - `headers` 里有 `retry-after`（若有）→ 可选记 `retryAfterMs`，不要求。
- 实现落点：`PiAiModel.complete` 里建一个 `const attempts = []` 闭包 → 传 `onResponse` → 返回消息时 `...(attempts.length ? { retry: { attempts } } : {})`。**不碰红线 `lib/agent/index.ts`**。

**DeepSeekModel（legacy，重试循环在我们手里）**

- `postChatCompletion` 循环里 `attemptChatCompletion` 返回 `failed` 时就拿到 `result.status`、`result.message.errorMessage`、`result.retryAfterMs`，随后算出 `delayMs = retryDelayMs(...)`。
- 循环里累加 `attempts.push({ at, status, errorMessage, delayMs })`，最终结果消息上挂 `retry`。
- ⚠️ `postChatCompletion` 返回的是 `ChatResult`（`{ kind: "error", message } | { kind: "ok", response } | { kind: "stream" }`）——需要让循环把 attempts 带出去，或在返回前挂到 message 上（两者都只在 `lib/deepseekModel` 内部）。
- 中止（用户点停止 / 退避中途中止）：已发生的失败尝试照常带 `retry`，`stopReason: "aborted"`。
- ⚠️（Developer 2026-12-29）**三条出口都要挂**：`completeStreaming` / `completeNonStreaming` 里成功、失败（`kind: "error"`）、中止（`abortedMessage()`）三个返回点，attempts 都得带上，不能只挂成功那条；`postChatCompletion` 现在返回 `ChatResult`，要么在返回前统一挂到 `message`，要么让 `ChatResult` 把 attempts 带出来。

### 3.3 写进 session：不需要新入口

`_pipeline` 照旧 `store.appendMessage(message)`（`app/api/chat/_pipeline/index.ts:237`），`retry` 随消息原样落 JSONL。**不改 session store、不改 SessionEntry 类型。**

### 3.4 不进模型输入：**已查实，不用改代码**

两条适配器路径重建消息时都是**显式挑字段**：

- `PiAiModel`：`fromOursAssistant()`（`lib/models/pi-ai-model/index.ts:187`）组装新对象，只取 content / origin / errorMessage 等 —— 额外字段天然掉。
- `DeepSeekModel`：`toOpenAiMessages()` 构造 `OpenAiMessage`（`lib/deepseekModel/index.ts:876`）同样只取 content / reasoning_content / tool_calls。

⚠️ 仍要一条单测把「带 retry 字段的消息 → 送模型的输入里没有 retry」钉住（见 4.4），以后有人改成 spread 也拦得住。

### 3.5 界面读取规则（Designer 2026-12-29，前端按此写，别按「字段必有」写死）

- 摘要行不依赖 `delayMs`：有就写「等 0.5 秒 → 2 秒」，没有只写「失败 N 次 · 429」——不留空位、不显示 `undefined`。
- pi 路径中间几次没有 `errorMessage`：摘要只写状态码；完整原因取最终那条 error 消息。
- 没有 `retry` 字段 = 不出这一行（不画「0 次重试」）。

### 3.6 不碰

- `lib/agent/index.ts`（红线）
- 界面横幅（另一项，Designer 出原型；本项只记录）
- session store / SessionEntry / trace

## 四、验收

### 4.1 类型（`lib/types.ts`）

`AssistantMessage.retry` 按 3.1 加；`tsc --noEmit` 通过。

### 4.2 `DeepSeekModel`（`lib/deepseekModel/index.test.ts`）

- 一次 429 → 重试一次成功：返回消息 `stopReason === "stop"` 且 `retry.attempts` 有 1 条，`status: 429`，`delayMs` = 注入 `sleep` 收到的值。
- 连续失败用尽：发出 `1 + MODEL_MAX_RETRIES` 次请求；返回消息 `stopReason === "error"` 且 `attempts.length === MODEL_MAX_RETRIES`，每条带 `status`。
- 永久错（401）：请求只发 1 次，返回消息**无** `retry` 字段。
- 第一次就成功：无 `retry` 字段。
- 重试前用户中止：`stopReason === "aborted"`，已发生的失败尝试仍在 `retry.attempts` 里。

### 4.3 `PiAiModel`（`lib/models/pi-ai-model/index.test.ts`）

- 走假 `Models` 替身（现有的测试替身方式），在 `streamSimple` 的 options 上取到 `onResponse`（它从 options 透传下去，见 `models.js:488`）并手动调用，**不用真发 HTTP**：先 `{status: 429, headers}` 再 `{status: 200, headers}` → 返回消息 `retry.attempts` 有 1 条，`status: 429`，有 `at`。
- 只有一次 200 → 无 `retry` 字段。
- 两次 500 后最后一次 error 消息 → `attempts.length === 2`。
- ⚠️ 夹具来源说明（AGENTS.md 11.5）：`onResponse` 的入参形状照 `provider-retry.js:90` 的 `{ status, headers }` 写 —— 与从 SDK 真回调里打印一次核对过再落地。

### 4.4 「不进模型输入」钉子（两个适配器的 test 各一条）

- 构造一条 `retry: { attempts: [...] }` 的 `AssistantMessage` 塞进 `input.messages` → `toPiContext(input)` / `toOpenAiMessages(...)` 的结果里**没有任何 `retry` 键**（JSON.stringify 不含 `"retry"`）。

### 4.5 session 落盘回读（`lib/session/store/index.test.ts` 或 `_pipeline` 的 test）

- `appendMessage(带 retry 的消息)` → 重读文件 → 读回的消息 `retry.attempts` 完整（JSONL 原样）。

### 4.6 机械闸门

`pnpm exec tsc --noEmit`、`pnpm lint`、`pnpm test` 绿；`git diff --name-only` **不含 `lib/agent/index.ts`**。

## 五、明确不做

- 界面横幅 / 进度提示（另一项）
- trace / console 输出（PM 裁决：不做）
- `delayMs` 在 pi 路径的精确值 —— SDK 不给（见 3.2），只记 `at`
- 回合级整轮重跑（C154 原「照 pi-web」那部分）——不在此项
