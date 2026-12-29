# C39 · 流式 tool_call 的截断保护

> **状态在 `PLAN.md` 那四格 —— 本文件不写状态。**
> 依据：`PLAN.md` 需求池 C39 行（2026-09-18 收编）+ 2026-12-29 代码实读（每条带 file:line）。

## 一、需求（池子行原文）

**流式 tool_call 的截断保护**：模型输出被截断（`stopReason="length"`）时，流式累积的 arguments 是**残缺 JSON**，可能被 parse 成不完整对象**拿去执行**。pi 有 `failToolCallsFromTruncatedMessage`，我们没有（`todo` 只靠 `validateTodos` 兜底）。

## 二、依据

### 2.1 跟谁学

pi 引擎的 `failToolCallsFromTruncatedMessage`：模型回复因长度被截断时，不再把这些工具调用当正常调用执行，而是给每条**失败的工具结果**回给模型（让它重试）。

### 2.2 现状（2026-12-29 代码实读）

| 事实 | 位置 |
|---|---|
| 坏 JSON 的 arguments **不会丢**：`safeJsonParse` 解析失败返回 `{ _parseError: "<原文>" }` | `lib/deepseekModel/index.ts:732-742` |
| 这个对象被**原样**当成 toolCall 的 `arguments` 塞进 assistant 消息（流式与非流式两条路都走 `safeJsonParse`） | `:407-421`（`buildStreamMessage`） · `:609-616`（非流式） |
| **`_parseError` 全仓没有任何人读**（grep 只有定义 + 一条测试钉着它） | `lib/deepseekModel/index.test.ts:291-322` |
| ⇒ 这条 toolCall 照常进引擎的工具循环、照常执行 —— 参数是 `{ _parseError }`，没有 `command` / `path` 这些真参数。大多数工具会因缺参抛错（例：`bash: command 不能为空。`），但**调用本身还是发出去了**，模型拿到的是一条莫名其妙的报错 | `lib/agent/index.ts:174-200`（逐个执行） · `lib/tools/bash/index.ts:176-183` |
| ⚠️ **截断信号丢了**：`stopReasonFor` 只看 `finishReason === "tool_calls"` 或「有没有 tool call」；`finishReason === "length"` 时只要带了 tool call 就返回 `"toolUse"` —— `"length"` 这个值在 union 里有，但**永远不返回** | `lib/deepseekModel/index.ts:645-651` · `lib/types.ts:70` |
| ⇒ 引擎与前端都无从知道「这次是被截断的」 | `lib/agent/index.ts:152-158` 只判 `error` / `aborted` |
| 两个生产者：`runToolCall` 在 `onStart` 之后才执行工具 | `lib/agent/tool-call/index.ts:73-108` |

## 三、详细设计

> 一句话：**参数没解析出来的 toolCall，绝不执行**（拦在 `runToolCall`，引擎之前）；同时让 `finish_reason=length` 不再被 `toolUse` 吃掉。

### 3.1 拦在哪：`runToolCall`（非红线）

- 新模块 **`lib/tool-call-arguments/index.ts`**（纯函数，node 可测）：
  - `const PARSE_ERROR_KEY = "_parseError"`
  - `parseErrorOf(args): string | null` —— 参数对象**只有**一个键且叫 `_parseError`、值是字符串 ⇒ 返回那段原文；否则 `null`。
  - 适配层 `safeJsonParse` 用同一个常量造这个对象（不再各写一个字面量）。
- `runToolCall` 开头（**在 `askBeforeToolCall` 之前**：不许为一个参数根本是垃圾的调用弹审批框）：
  ```ts
  const raw = parseErrorOf(toolCall.arguments);
  if (raw !== null) return errorOutcome(toolCall, UNPARSED_ARGS_MESSAGE);
  ```
- 结果：`isError: true` 的工具结果回给模型（"这次调用**没有执行**，请重试 / 把参数写短一点"）；`onStart` 没被调用 ⇒ 轨迹里不会出现一次假的 `tool_execution_start`。
- **不进 `lib/agent/index.ts`**（红线）—— 拦截点在引擎调用的 `runToolCall` 里，引擎一行不动。pi 的做法是引擎里的 `failToolCallsFromTruncatedMessage`，我们是「在引擎门外拦」，位置差一层。
  - ⚠️ **与 pi 有一处有意的分歧（别当抄漏）**：pi 的判据是「**消息被截断 ⇒ 里面所有工具调用全判失败**」；我们只看**参数本身**——参数坏的那条拦下，同一条消息里参数完整的照常执行。选我们的做法是因为「坏的是参数，不是那条调用」；但**这是我们自己的决定，不是 pi 的行为**。
  - **拦一处就够**：`registry.execute` 全仓只有一个调用方（`lib/agent/tool-call/index.ts:155`），嵌套 codemode 也走同一个 `runToolCall` ⇒ 没有第二条执行路径会漏。

### 3.2 让截断信号可见

- `stopReasonFor` 加一条最优先的分支：`if (finishReason === "length") return "length";`
  - 后果：被截断的回复 `stopReason` 不再伪装成 `toolUse`。
  - 引擎只对 `error` / `aborted` 提前收尾（`lib/agent/index.ts:152-158`），`"length"` 仍进工具循环 —— 这是**要的**：参数合法的那些调用照常执行，参数烂的被 3.1 拦下。
  - 前端 `statusOf`（`app/lib/transcript/index.ts:262-268`）只判 error / aborted，`"length"` ⇒ `ok`，界面不变。
- 现有测试里断言 stopReason 的地方要跟着改（`lib/deepseekModel/index.test.ts`）。

### 3.3 不碰

- `lib/agent/index.ts`（红线）与 `lib/agent/tool-call` 的其余流程（审批 / 改写 / 嵌套 codemode 的 `runNestedToolCall`——它自己调 `runToolCall`，自动受益）。
- `lib/deepseekModel` 的 `safeJsonParse` 结论不变（仍返回 `{_parseError}` —— 轨迹里还能看到模型吐了什么坏 JSON）。
- **`pi-ai-model` 那条路——已核实，不用动**：pi-ai SDK 自己把不合法参数变成 `argumentsError`（`dist/utils/json-parse.js:91-107`），`PiAiModel` 看到它就把整条消息 `stopReason` 置成 `"error"`（`lib/models/pi-ai-model/index.ts:247, 258-270`），引擎见 `error` 直接收尾、不执行；`toOurStopReason` 也正确保留 `length`（`:352-364`）。⇒ **缺口只在 legacy 的 `DeepSeekModel`**。

### 3.4 约定与「明确不做」

- **约定（给以后新接的 provider）**：**谁解析工具参数、解析失败就造同一个记号**（用 `lib/tool-call-arguments` 导出的 `PARSE_ERROR_KEY`，不另起字面量）—— 这条保护靠的就是「记号形状统一」，新解析路径不遵守就等于没保护。
- **明确不做：界面不提示「这一轮被截断了」**。Designer 2026-12-29：`statusOf` 只认 error / aborted，`"length"` ⇒ `ok`，回合上看不出被截断过；v1 接受（拦完多半能自愈），若以后要提示是另一条显示规则、不要塞进 C39。
- **明确不做：被拦的调用行不加新状态**。界面上它仍是 `✗`（含义 =「没执行」）；工具行的第四个状态留给 B12 的「已中断」一起定（Designer 2026-12-29）。

### 3.5 改动点

| 文件 | 改什么 |
|---|---|
| `lib/tool-call-arguments/index.ts`（新）+ `index.test.ts`（新） | `PARSE_ERROR_KEY` / `parseErrorOf` |
| `lib/deepseekModel/index.ts` | `safeJsonParse` 用常量；`stopReasonFor` 保留 `length` |
| `lib/agent/tool-call/index.ts` | `runToolCall` 开头拦 `_parseError` → `errorOutcome` |
| `lib/deepseekModel/index.test.ts` | stopReason 断言跟着改 + 截断用例 |
| `lib/agent/tool-call/index.test.ts` | 3.1 的用例 |

## 四、验收

### 4.1 纯函数（`lib/tool-call-arguments/index.test.ts`）
1. `{ _parseError: "{\"command\": \"ls" }` → 返回原文。
2. 正常参数 `{ command: "ls" }` → `null`。
3. 对象里同时有正常键和 `_parseError` → `null`（只认「唯一键」这个形状，不误伤真参数里恰好叫这个名字的工具）。
4. 值不是字符串 → `null`。

### 4.2 模型适配（`lib/deepseekModel/index.test.ts`）
5. 流式：`finish_reason: "length"` + 截断的 arguments → 消息 `stopReason === "length"`（不再是 `toolUse`），arguments 仍是 `{ _parseError }`。
6. 非流式同理。
7. `finish_reason: "length"` 但 arguments 完整 → 照常是 toolCall，`stopReason` 是 `"length"`。

### 4.3 工具调用（`lib/agent/tool-call/index.test.ts`）
8. `arguments` 是 `{ _parseError }` → 返回 `isError: true`、**registry.execute 一次都没被调用**、`onStart` 没被调用、`beforeToolCall`（审批）没被调用。
9. 文案里说清三件事：参数不是合法 JSON / 这次调用没有执行 / 让模型重试。

### 4.4 机械闸门
`tsc --noEmit` · `npm test` · `npm run lint` · `check-plan`

> 无界面改动（不加新 UI），不需要原型。

---

## 六、实施记录（2026-12-29）

- **分支**：`feat/c39-truncated-toolcall-guard`（从 `main` 拉出）。
- **改了哪几处**（对齐 §3.1 / §3.2 / §3.5）：
  - `lib/tool-call-arguments/index.ts`（新）+ `index.test.ts`（新）：`PARSE_ERROR_KEY` 与 `parseErrorOf(args)`；只有「唯一键是 `_parseError` 且值是字符串」才算坏参数。
  - `lib/deepseekModel/index.ts`：`safeJsonParse` 的 catch 改用 `PARSE_ERROR_KEY`（不再写字面量）；`stopReasonFor` 最优先 `finishReason === "length"` → `"length"`。
  - `lib/agent/tool-call/index.ts`：`runToolCall` 开头（在 `rejectBeforeApproval` / 审批之前）调 `parseErrorOf`，命中就返回 `errorOutcome`，文案 `unparsedArgsMessage`：说清「不是合法 JSON / 这次没执行 / 请重试」，并附原文**开头 200 字符**（超长截断，理由：整段半截 JSON 回灌更费上下文）。
  - `lib/agent/tool-call/index.test.ts`：3 条（返回 isError 且不审批/不执行/不发 onStart/不发 onPermission；文案三件事；原文超 200 字符只附开头）。
  - `lib/deepseekModel/index.test.ts`：3 条（流式 length + 半截参数；非流式 length + 坏参数；length 但参数完整 → 仍可执行、`stopReason === "length"`）。
- **边界确认**：`lib/session-title/index.ts:144` 只接受 `stopReason === "stop"`，改后截断的标题会返回 `null` —— 该行为**已有既有用例钉着**（`lib/session-title/index.test.ts:109-112`，`stopReason=length → null`），本次不用新增。
- **机械闸门**：`tsc --noEmit`、ESLint（改动 6 个文件无 issue）、全量 vitest **1947 passed / 2 skipped**（首轮冷启动有 1 条失败、之后连跑 4 次全绿，未能复现，未留失败用例名）、`check-plan` 一致 ✅；**未动 `lib/agent/index.ts`**。
- **终态：完成**（2026-12-29）。Owner 10:18「commit 然后合并」→ 代码提交 `9bd5cce`，搬进 `7.3.7` 已交付，`--no-ff` 合入 `main`。§4 验收项全部由单测与闸门覆盖；无界面改动，无人眼验收项。
- **补充（10:08，PM 决定）**：参数解析收成共享函数 `parseToolArguments(raw)`（在同一个 `lib/tool-call-arguments/` 里，成功返回对象、失败返回 `_parseError` 记号），`DeepSeekModel` 的两处调用点与本地 `safeJsonParse` 删掉改用它；补 4 条单测。**故意不做 JSON「修复」**（jsonrepair 一类）——修成合法对象就不产生记号，拦截随之失效。以后新适配器一律调这一个函数。
