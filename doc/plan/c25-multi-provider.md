# C25 · 多模型支持（多厂商 + 自定义厂商 + 模型配置）

> 状态看 `PLAN.md` 的需求池 —— 本文件不写状态。
> 2026-12-22 最终口径：本文件是**开工基线**。此前「验证暂不做 / 自动拉取以后再说」的旧草案作废；以本文件为准。
> 用户已确认：UI 样张（含定高与共用弹框）、「只在添加模型里点验证才拉最新列表」、切模型超窗先拦截提示压缩、缺失 usage 的降级口径。

## 一、需求

### 1.1 原池子行（2026-09-14，保留历史）

**多模型支持**（2026-09-14 目的变更后从「暂缓」翻为「要做」）：接入第二家 provider（OpenAI 兼容 / Anthropic 兼容），**验证 `TeachingModel` 接缝真的能换**；provider 差异仍关在适配层，引擎无感。

### 1.2 已确认的目标与范围（2026-12-22，含后续澄清）

1. 支持国内几家大模型厂商：**DeepSeek、通义千问（百炼）、智谱 GLM、月之暗面 Kimi、MiniMax、小米**；字节豆包当前没有 pi-ai 内置工厂，走自定义厂商。
2. 支持**自定义厂商**：第一版只做 OpenAI Chat Completions 兼容；永远是手填，不自动拉列表。字段：显示名、Base URL、API key（可空）、模型清单（id、显示名可空、contextWindow、maxTokens 必填）。预设「阿里云百炼（通义千问）」只预填显示名 + Base URL `https://dashscope.aliyuncs.com/compatible-mode/v1`，其余按控制台填。
3. **配置页 + 输入框模型选择器**都要做。每个会话记住自己的模型；中途可切，下一条消息生效；运行中不可切。
4. **内置厂商的「验证并获取模型」**（最终口径，取代旧的「暂不做」）：
   - 内置厂商在添加模型弹窗里填 API key → 点「验证并获取模型」→ 后端向厂商的列模型接口请求此刻的列表 → 展示返回的模型 → 用户只勾选这次要用的 1–N 个 → 保存。
   - 已配置列表、默认模型下拉、输入框选择器里**只出现用户勾选并保存过的模型**，不把厂商全目录放进来。
   - 已验证且之前已添加的模型在列表里禁用并标「已添加」；保存只合并本次新勾选的。
   - 已配置厂商再次添加模型时，可用已保存的 key（或环境变量 key）验证，界面不回显 key，不必重输。
   - **刷新策略**：只在用户点「验证并获取模型」时请求最新列表；不做定时轮询、不在启动 / 打开配置页 / 发消息前自动拉取；不长期缓存厂商返回列表。已配置模型是保存时的快照，厂商之后新增/下线不会自动改本地已选。
   - 不按「最新 / 最好」排序或推荐；按接口返回原样展示。不引入「模型更新时间」字段。
   - 对不支持列模型接口的内置厂商，退到**手填**（厂商名/Base URL 固定，填模型 id、contextWindow、maxTokens）。当前这批内置入口经文档核对都有列模型接口；实现时逐个实测，不支持的按手填。
5. **上下文整合口径**（用户 2026-12-22 确认）：
   - 一份会话历史、多个模型轮流读；切换不新开会话、不自动总结。正文、工具调用、工具结果保留；旧模型专属的思考块/签名由 pi-ai 在换源时丢弃，原始记录仍保存。
   - 切换只允许在两轮之间（运行中 409）。窗口与压缩阈值按当前模型算；已经压成摘要的旧消息不恢复。
   - **发前容量检查（新补）**：如果当前上下文装不进目标模型的窗口，不发送、也不静默调用模型压缩；明确拦住并提示先用能装下它的当前模型 `/compact` 后再切换/发送。默认模型变化导致老会话窗口变小时同样适用。
   - KV 缓存属于产出它的模型；切模型后旧一轮的缓存命中读数不属于新模型。切后隐藏或标「上一轮 · 旧模型」，新模型首笔回复回来再显示。
6. **读数来源与缺失降级**（用户 2026-12-22 确认）：
   - 上下文占用圆环：分子 = 本地估算（现在按字符数 / 2、只算消息正文与思考；**不吃厂商 usage**），分母 = 当前模型的 contextWindow（内置来自 pi-ai 目录、自定义手填）。任何模型都有读数；它是估算并在文案里保留「约」。本批不改估算公式，但明确：换模型后应估算「实际会发给当前模型的内容」（旧模型思考不算）。
   - 底栏 `N 轮 · N 工具 · X token` 的 token 来自厂商 `usage.totalTokens` 累加；厂商不报时**不能显示 0**，显示未知 / `—`。
   - 缓存命中（本轮调用 / 累计输入 / 命中缓存 / 命中率）来自厂商 usage 的缓存字段。未报的厂商不显示数字，写「这家模型未报缓存用量」；不得用 0% 冒充。
   - pi-ai 会把缺失的缓存字段补成 0，适配器必须区分「没报」与「真 0」；未确认会报的厂商按没报处理。
7. **UI 已确认**：
   - 输入框：审批在左下；右侧「当前模型名 ▾ → 发送」；模型入口只显示模型名 + 小箭头、无边框无「模型」前缀；上下文占比与 `12 轮 · 38 工具 · 128.4k token` 同一行居中放到输入框下方状态栏。运行中禁用模型入口；当前模型不可用时在其上方显示提示，不静默回退。
   - 配置页复用现有配置弹框，新增「模型」tab：顶部默认模型；下面**只列已配置**（按厂商入口一行；配了几个显示几个；多模型默认折叠、点厂商名展开，单模型直接列）；行末 ⋯ → 编辑 / 删除（删除带确认）。不画模型级启用开关（以后做）。
   - 添加模型走单独弹窗：供应商下拉（DeepSeek、通义千问 Token Plan、智谱 GLM、月之暗面 Kimi、MiniMax、小米；自定义 OpenAI 兼容）；品牌下多入口用表单里的「入口」下拉。
   - **定高**：配置框约 880×760（旧 620 太矮），添加模型框约 560×700；窗口矮时按 `100dvh - 边距` 收缩，但切换内容（供应商/验证/手填）不随内容长高或缩小；只有正文滚动，头尾固定。
   - 共享 **Modal（弹框壳）**：见 3.8；同时迁移现有「配置」「选文件夹」两个弹框。
8. 本批不做：国外厂商、代理设置、OAuth / 云平台认证、图片输入/生成、分类/embedding、价格显示、模型级启用开关、推理档位选择、自动重试/降级、模型元数据未收录时的手填补规格（见 3.4 限制）。

## 二、依据

- `@earendil-works/pi-ai` 1.11.0（MIT，已装）：统一各家协议、静态模型目录、凭据解析、跨厂商交接（`dist/api/transform-messages.js` + README Cross-Provider Handoffs）、流式事件与 usage。
- pi-ai 助手消息带厂商回放元数据（thinkingSignature / textSignature / thoughtSignature / responseId 等）；同 `provider + api + model` 保留思考块，换模型丢思考、保留正文与工具调用、归一化工具调用 id、补缺失 toolResult。
- 本批目标内置 provider 及目录数量（pi-ai 1.11 实测读取）：deepseek 2；qwen-token-plan ×4（13/13/20/20）；zai ×2（3/3）；moonshotai ×2（6/6）；minimax ×2（7/7，Anthropic Messages 协议）；xiaomi ×4（3/3/3/3）。
- 列模型接口（文档核对，未真机验证；实现时逐个实测）：DeepSeek `GET /models` 返回 `context_window`/`max_output_tokens`；Kimi `GET /v1/models` 返回 `context_length`/能力；MiniMax `GET /v1/models`（OpenAI 域名，非 Anthropic 路径）；小米 `GET /v1/models`；智谱 Coding 路径 `…/v4/models`；Qwen Token Plan `…/compatible-mode/v1/models`。统一按 OpenAI `{data:[{id,...}]}` 形状解析，缺的规格用 pi-ai 目录兜底。
- pi-ai usage 语义（`dist/types.d.ts` 与 `openai-completions.js`）：`Usage` 的 `input` 是**未命中缓存部分**，`cacheRead`/`cacheWrite` 另计；`totalTokens = input + output + cacheRead + cacheWrite`；缺失的缓存字段被写成 0。`estimateContextTokens` 是 pi-ai 自带估算（可作参考，本批上下文口径仍用我们的本地估算）。
- 我们现有的 `computeContextPressure` 分子 = `estimateTokens(store.buildContext())`、分母 = `config.provider.contextWindow`；`maybeCompact` 只在一轮结束后调用；`cacheStatsOf` 已按「任一笔没报 → 整轮 unknown」处理；`stats().tokens` 是 usage.totalTokens 累加。

## 三、详细设计

### 3.1 分层与不变量

```
模型配置 / 添加弹窗 → /api/config/models*、/api/models、/api/chat/model
        ↓
lib/models/：配置读写、内置目录/自定义 provider、resolver、PiAiModel、列模型
        ↓
TeachingModel（PiAiModel / 旧 Mock / 旧 DeepSeek）
        ↓
runAgentLoop / 工具 / 审批 / 轨迹（不改）
```

1. **不改 `lib/agent/index.ts`**（红线文件）；若实施中发现必须改，停下对照 pi、展示、获得用户确认。
2. pi-ai 的 import 只在 `lib/models/`（及其内部适配模块）；`lib/types.ts` 与引擎不认识 pi-ai。前端不 import 模型层（用 API 返回的 DTO）。
3. 配置真相在数据根文件；接口写完重新读，key 不返回前端、不进日志/轨迹/错误。
4. 找不到 / 坏配置 / 模型不可用要明确报错；**不静默换默认、不静默回退旧 env**。只有 `models.json` 不存在时才走旧的 `selectModel()`（Mock / DeepSeek env）。
5. `MOCK_MODE=true` 保持旧 Mock 路径，优先于一切；配置页/选择器在 Mock 下不假装有外部模型（可返回空组 + 说明）。

### 3.2 文件与数据形状

**`<数据根>/models.json`**（非秘密）：

```json
{
  "defaultModel": { "provider": "custom-bailian", "model": "qwen3.7-plus" },
  "configured": {
    "deepseek": [
      { "id": "deepseek-flash", "name": "DeepSeek V4.1 Flash", "contextWindow": 1000000, "maxTokens": 384000 }
    ]
  },
  "customProviders": {
    "custom-bailian": {
      "name": "阿里云百炼（通义千问）",
      "baseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1",
      "models": [{ "id": "qwen3.7-plus", "name": "Qwen3.7 Plus", "contextWindow": 1000000, "maxTokens": 65536 }]
    }
  }
}
```

- `configured` = 内置 provider 的**已选模型快照**（来自 pi-ai 目录的 id/name/contextWindow/maxTokens）。空数组/没有的键不算已配置。
- `customProviders` 的 id 为服务端生成的 `custom-<随机>`，不可覆盖内置 provider；模型 id 同 provider 内唯一、contextWindow/maxTokens 为正整数、baseUrl 仅 http/https、显示名非空。
- `defaultModel` 可缺省；有则必须指向当前「已配置且可用」的模型：内置 = 在该 provider 的 configured 快照里；自定义 = 在该 provider 的 models 里。新增/删除/改 key 后校验；删除使默认失效时**清空 defaultModel**（不自动选另一个）；之后无显式模型的会话会得到明确错误「未设置默认模型」而不是回退旧 env。
- 读配置每次从磁盘；坏 JSON / 形状错 → 报错，不静默修。写入用同目录临时文件 + rename；models 与 auth 分文件写，失败留在错误信息里。

**`<数据根>/model-auth.json`**（秘密，0600 尽力）：`{ "<providerId>": { "type": "api_key", "key": "..." } }`。用一个实现 pi-ai `CredentialStore` 的文件存储（read/list/modify/delete）注入 `createModels({ credentials })`；存储的 key 压过环境变量，写入以 `modify` 串行。自定义 provider 的 auth resolver 返回 credential.key（可无），所以 keyless Ollama/vLLM 能用。
- 读接口只给 `hasKey` 与来源（stored / env），绝不回原文。key 缺失但配置了模型时模型不可用（可用性由 `getAuth` / 检查缓存判断）。

### 3.3 内置目录与自定义 provider

- `lib/models/catalog`：一张内置表 `BRAND -> PROVIDER 入口`；每个入口含 providerId、品牌显示名、入口显示名、pi-ai 工厂、列模型方式（URL 规则/额外 header）。本批 15 个内置 provider 工厂（按需子路径 import），2026-12-22 晚追加百炼 / 百炼 Coding Plan 后为 17 个。
- 通过 `createModels({ credentials })` 注册全部内置 + 当前 `customProviders`。内置模型查询用 `models.getModels(providerId)`；只取对话模型。
- 自定义 provider 用 pi-ai `createProvider` + `openAICompletionsApi()`（lazy 子路径），模型字段：`id/name`，`api:"openai-completions"`、`provider: customId`、`baseUrl`、`reasoning:false`、`input:["text"]`、`cost` 全 0、`contextWindow`、`maxTokens`、`compat` 默认。provider auth 用 `{ apiKey: { name, resolve: ({credential}) => ({ auth: credential?.key ? { apiKey: credential.key } : {} }) } }`，始终视为已配置（key 可空）。models 为空时仍注册（无可用模型）。
- 内置 provider 的可用性：`models.getAuth(providerId)`（会带存储凭据/环境变量）；真实发起请求由 `models.stream` 解析 auth（显式 key 优先由 CredentialStore 走，不给前端）。
- 运行期 `PiAiModel` 持有 `Models` 实例 + pi-ai 模型对象 + ModelInfo；不把 pi-ai 类型漏出。

### 3.4 验证并获取模型（列模型）

- `POST /api/config/models/verify`：`{ provider, apiKey? }` → `{ models: ListedModel[] }`。
  - `apiKey` 非空则**只用于本次请求**（未保存也能验证）；空/缺省则用存储 key 或环境变量。加密/日志都不写。
  - 请求：每个内置入口按自己的 baseUrl 与 URL 规则 GET 列表（DeepSeek `baseUrl/models`；Qwen/Moonshot/ZAI/Xiaomi `baseUrl/models`；MiniMax 用 OpenAI 端点 `https://api.minimaxi.com/v1/models` / `https://api.minimax.io/v1/models`，不是 Anthropic baseUrl）。带 `Authorization: Bearer`；小米同时带 `api-key`。超时 15 秒；非 2xx / 非 JSON / 形状不对 → 400 或 502 的人话错误（不带 key），不保存任何状态。
  - 解析每条至少 `id`；规格优先取响应中的 `context_window/context_length/contextWindow`、`max_output_tokens/max_tokens/maxTokens`，缺则查 pi-ai 静态目录；名称取 `name`/`display_name` 或目录名/id。返回的 `data` 原顺序，不排序、不推荐。
  - **限制**：目前多数厂商列表只有 id。若一个 id 既无响应规格又不在 pi-ai 1.11 目录里，`buildable=false`，界面显示「缺少上下文规格，暂不能添加」并不可勾选；绝不瞎填窗口或把它当自定义模型。要支持它必须等 pi-ai 目录更新或以后加「补规格」UI。
- 保存内置模型：`POST /api/config/models/builtin` body `{ provider, apiKey?, modelIds: string[] }`（至少 1 个新 id）；服务端只接受 pi-ai 目录里的 id，从目录取快照写入 configured（追加去重），apiKey 非空则存 auth；如果请求没有 key 且已有 auth 可复用。不重新请求厂商列表（验证已在上一动完成）。
- 编辑内置 key：`PUT /api/config/models/builtin/key` `{ provider, apiKey }`（必须非空）；保留模型快照。
- 自定义保存：`PUT /api/config/models/custom` `{ id?, name, baseUrl, apiKey?, models }`；新增时 id 缺省生成；编辑时保留未提供的 key；`PUT` 的 apiKey 为空/未给 = 保持。删除 `DELETE /api/config/models/provider` `{ provider }`：内置删 configured 快照并清它已保存的 key（环境变量删不掉，仍归环境）；自定义删 provider + 删它的 auth key。删除使默认失效时清空 defaultModel，不自动选另一个。
- 首次添加（内置或自定义）且还没有 defaultModel 时，自动把**本次新增里的第一个模型**设为默认（对应原型「没有默认就落到第一项」；之后可手动改）。
- `PUT /api/config/models/default` `{ provider, model } | null`：校验必须在当前已配置中。
- 写失败不改原文件；API key 不出现在响应或错误里。

### 3.5 会话模型与解析

- `SessionEntry` 新增 `{ type:"model"; id; timestamp; provider; model }`；追加写，读最新一条。运行中拒绝切换（`POST /api/chat/model`，409）。
- 解析优先级：`MOCK_MODE` → 会话最新 `model` 条目 → `models.json` 的 defaultModel → **models.json 不存在** → 旧 `selectModel()`；models.json 存在但无 default / 不可用 → 报错（不落回旧 env）。
- 首次 run 时若会话没有 model 条目，把本次用的模型写进去（钉住）。之后改默认不影响。
- 解析结果包含 `{ model: TeachingModel, info: { provider, model, label, providerName, modelName, contextWindow, maxTokens, kind } }`。`kind` = builtin/custom/legacy/mock。
- `POST /api/chat/model` 校验目标模型在当前可用列表（认证有效 + 已配置 + pi-ai 目录能建）并检查容量（见 3.7），追加会话条目；返回新解析结果。
- 会话 `model` 条目不影响现有 UI 的消息投影（各读入口显式过滤）；旧会话文件仍可读。
- 所有原先的 `selectModelSafe()` 调用点改成按会话解析：chat POST、command route（/compact 等）、request 视图、readouts、repos summarize（用默认模型或旧路径，不再写死全局 config.provider）。模型标签/contextWindow 用 info，不再取 `config.provider`。

### 3.6 PiAiModel 适配器

- `complete(input)`：我们的 `CompleteInput`（systemPrompt/messages/tools/signal/callbacks）→ pi-ai `Context`（systemPrompt、messages、tools）；`models.stream(model, context, { signal, sessionId? })`；消费事件流，转发 text_delta → onDelta、thinking_delta → onReasoningDelta（带 contentIndex）。最终 `AssistantMessage` 转我们的类型。
- 消息转换：`notice` 不发给模型；`compactionSummary` 转成给模型的文本（与旧适配器同义）；user/assistant/toolResult 保留角色、工具调用 id、isError；没有 replay 元数据的旧消息按普通文本/工具消息处理。**不要自己删思考/签名**，按原样还原 `provider/provider/api/model/块级 replay` 后交给 pi-ai 的 transformMessages 决定保留/丢弃。
- 回放元数据：给 `AssistantMessage` 加可选、可 JSON 序列化的 `replay`（不透明，引擎不读）；`origin` 增补可选 `provider`/`api`。`PiAiModel` 负责写入/还原（按内容块对齐字段、消息级 responseId 等）。旧 `origin` 只有 baseUrl/model 时按外来消息（不假定签名）。
- 事件/内容：text→TextContent；thinking→ReasoningContent；toolCall→ToolCallContent；坏参数要成为 error 不能当成功；stopReason `stop/toolUse/error/aborted` 同名；`length` 加到我们的联合类型（stopReason 新增），不能伪装为 stop；pending/deferred 不出现在最终结果，出现按 error。
- **Usage 语义转换**：pi `input` 是未命中缓存输入；我们的 `Usage.input` 历史语义是「含缓存的总输入」（`cacheStatsOf` 用 cached/input）。所以适配器写：`input = pi.input + pi.cacheRead + pi.cacheWrite`；`output = pi.output`；`totalTokens = pi.totalTokens`；`cachedInput` 只在确认厂商报了缓存字段时写 `pi.cacheRead`，否则**省略这个键**（不是 0）。`output` 包含 reasoning tokens，与原语义一致。
  - pi-ai 不暴露「报了没有」的标志：只有当 `pi.input/output/totalTokens` 全 0 时可判定整笔 usage 没报（带正文/工具调用的成功回复）；对「报了总用量但缓存字段被补 0」只能按厂商白名单判。本批先仅 DeepSeek（现有路径）按「确认会报」；其它内厂商逐个实测后再加入白名单（`CACHE_USAGE_PROVIDERS` 常量），未确认的一律不写 cachedInput。列表/页面明确写「未报」。
- 错误/取消：请求级错误/中止不抛异常，返回 stopReason error/aborted 的 AssistantMessage，errorMessage 人话且脱敏；只有适配器 bug 才抛。
- 模型调用参数：`maxTokens` 按 pi-ai 模型默认或按需传；本批不暴露推理档位/图片。

### 3.7 上下文、压缩、读数与缺失降级

- `computeContextPressure(store, contextWindow)`（对象参数）：`pressureTokens = estimateTokens(store.buildContext())`，`contextWindow = info.contextWindow`。GET 历史、readouts、done、请求视图、chat 命中都用**当前会话模型**的窗口。分母对内置来自目录；自定义由用户填（必填）。
- `maybeCompact` 增加 `contextWindow` 参数；`maxApproxTokens = info.contextWindow - config.provider.reserveTokens`（预留仍用全局 `reserveTokens`，不自创每模型阈值）；`compactKeepRecent` 不变。
- **发前检查**：在 `POST /api/chat` 解析模型后、真正进入 run 之前，检查当前上下文估算是否超过 `contextWindow - reserveTokens`（含即将发出的用户消息估算或留出余量）；超过则 400 返回结构化错误（code `context_too_large` + 当前约多少 / 目标窗口 / 建议：先用能装下的当前模型 `/compact` 再切换/发送），不发请求、不自动压缩。`POST /api/chat/model` 同样检查目标窗口，超过则拒绝切换并返回同一份说明（保持会话原模型）。默认模型变化影响未钉住的老会话时，在发送前检查同样拦住。**不静默改用大窗口模型，不拿目标小窗口模型压超长历史。**
- 自动压缩仍在每轮结束后按该轮模型触发；已有摘要不因切大窗口恢复。
- 切换后旧模型的本轮缓存读数：前端以「模型已切」为界清空/隐藏缓存区块（或写「上一轮 · 旧模型（DeepSeek）」并停止把它呈现为新模型读数），新模型第一笔 usage 回来再显示。以当前 `cacheStatsOf` 的「本轮 = 最后一条 user 之后」为基础，不显示成新模型的数据。
- `stats().tokens`：需要能把「至少一笔未报 usage」的会话标成「未知」。实现可在 SessionStats 增可选 `tokensKnown?: boolean` / 或者 UI 由 model cache 未知逻辑决定；本批明确：厂商完全没报 usage 时，底栏 token 显示 `—` / 「未知」，不再把 0 当真实值。若混合（有的报有的没报）则整会话标未知（同 cacheStats 的保守口径）。
- 上下文占用仍用本地估算（不依赖 usage）；文案保留 `约 / ~`。⚠️ 实现沿用既有估算公式（它会算思考、且不算系统提示/工具定义/工具参数）——换模型后旧思考其实不会发出去，所以这个数**可能偏高**，不是精确 token；本批不再加一套按目标模型剔除回放的估算器，后续要准再单列。
- 现有 `ContextMeter` 已支持 `pressure` 缺失隐藏、`cacheStats unknown` 显示「provider 未报缓存用量」；需调整 unknown 文案可泛指「这家模型」，并加 `model unavailable / context too large` 的提示条（输入框上方，不静默回退）。
- pi-ai 的 `estimateContextTokens` 只作为参考，不改本批估算公式；系统提示词/工具定义/工具参数未计入等既有偏差记在「缺什么」，不混在 C25 偷改。

### 3.8 UI 与共用 Modal

- 新增 `app/components/ui/modal/`（`index.tsx` + CSS + 可选 `index.test.tsx`）。这是轻量弹框壳，只负责：全屏遮罩（mask）、居中面板、**定高尺寸档**、标题/正文/底栏槽位、正文内部滚动；Esc / 点遮罩只关最上层、按下的起点是遮罩才关、焦点圈定与关闭后还原、背景滚动锁、aria（role=dialog aria-modal aria-labelledby）。支持嵌套层级（添加模型在配置之上，Esc 只关上层）。不搬 Antd 全家桶（无 confirm/draggable 等）；业务状态/表单/请求/按钮都留在调用方。整页必须走 `app/components/ui/icons` 的关闭图标（不写内联 svg）。
- **迁移**：`app/components/config-dialog`（880×760，左 tab 右内容，原 620→760）、`app/components/directory-browser`（保留其业务布局，按 Modal 壳迁移，尺寸由调用方选；本轮不借机改它的高度）、C25 的添加模型弹窗（560×700）。三处都用同一个壳；`approval-dialog`、`ask-user-card`、`context-meter` 的悬浮面板是内嵌卡片/锚定浮层，不套 Modal。
- 配置弹框增加「模型」tab。`ModelsPane`（拆独立目录，遵守 500 行规则）：
  - 打开即 GET `/api/config/models`（不缓存）；加载/失败/空态如实显示；有可用模型时显示默认模型下拉；下方「已配置」列表（内置 configured 分组 + 自定义 provider，按厂商入口；数量动态；多模型默认折叠 `expandedKeys`，单模型直接展开；行末 ⋯ 菜单：编辑 / 删除带行内确认）。
  - 「＋ 添加模型」打开独立 Modal（size form）。供应商下拉分组推荐/自定义；品牌下多入口用「入口」select（品牌选择后默认第一项；原型顺序：Qwen 个人国内/个人国际/团队国内/团队国际；小米通用/Token 国内/AMS/SGP）。选自定义为手填表单（预设 chips 百炼/空白，显示名、Base URL、API key 可空、模型清单可增删行、至少 1 个）。内置表单：入口（多选项时）、API key 密码框、按钮「验证并获取模型」（已配置可用已存 key 时留空也可验证，placeholder 说明）、验证中禁用/文案「验证中…」、成功后显示列表（已添加 disabled + 标签；只勾本次新增；计数；保存 disabled 条件）。验证失败在表单内红字/行内错误，不清 key。切换品牌/入口/预设重置验证结果；每次重新验证都重新请求。
  - 保存内置：至少一个新勾选；调 `POST /api/config/models/builtin`；成功后关闭弹窗、重读列表（视图不缓存）。保存自定义：校验并 `PUT custom`；成功后重读。编辑内置：仅 API key；编辑自定义：原字段 + key 留空保持原 key；删除带确认文案（内置：使用它的会话将不可用；自定义：还会清除密钥）。
  - key 永不回显；所有按钮 disabled/loading 态明确、键盘可操作、焦点可见。
- 输入框/模型选择器：改 `app/components/composer` 与 `app/page.tsx` 接线；独立模型选择器组件（如 `app/components/model-picker`）只显示当前模型名+小箭头在右；点开向上右对齐，按厂商分组只列可用模型，当前项 ✓，键盘上下/Enter/Esc/外点关闭；选择调 `POST /api/chat/model` → 更新会话/组件状态；运行中禁用；当前模型不可用显示提示条（不静默回退）；无可用模型时引导去配置。上下文占比从工具栏挪到下方状态栏与统计同一行居中（按原型：圆环 42% + 12 轮 · 38 工具 · 128.4k token 居中）。
- 动效只用 CSS 或现有 motion 出口；reduced motion 尊重。所有新图标走 `ui/icons`（新增 X/Check/Chevron 等如缺，按 lucide-static 抄路径并署名）。

### 3.9 接口一览（语义固定，命名可按实施微调）

| 方法与路径 | 用途 |
|---|---|
| `GET /api/config/models` | 配置页：品牌/入口目录 + 当前已配置快照 + hasKey / available / errors + defaultModel（绝不带 key） |
| `POST /api/config/models/verify` | 验证 key 并拉取最新列表（只本次返回，不落盘） |
| `POST /api/config/models/builtin` | 保存本次勾选的内置模型（+可选新 key） |
| `PUT /api/config/models/builtin/key` | 编辑内置 provider 的 key（留旧模型） |
| `PUT /api/config/models/custom` | 新增/编辑自定义 OpenAI 兼容 provider |
| `DELETE /api/config/models/provider` | 删内置已配置模型（留 key） / 删自定义 provider + key |
| `PUT /api/config/models/default` | 设默认模型（校验已配置可用）或清空 |
| `GET /api/models?sessionId=` | 选择器：可用模型分组 + 当前有效模型 + 不可用原因（旧路径/Mock 如实） |
| `POST /api/chat/model` | 切换会话模型（校验可用 + 容量；运行中 409） |

写操作：配置读写/校验在 `lib/models` 纯模块，路由只做解析/状态码；所有写入都走同一套校验。

### 3.10 影响面与实施步骤

- **新增**：`lib/models/`（config/auth/catalog/resolver/list-models/pi-ai-model 等 + 同目录 index.test.ts）、`app/components/ui/modal/`、`app/components/models-pane/`、`app/components/model-picker/`、上述 API 路由、`app/services/models/`（前端 fetch/types）。
- **修改**：`lib/types.ts`（replay/origin/stopReason/`SessionStats` 可选 tokensKnown、SessionEntry model 条目）、`lib/session/store`（model 条目读写、stats；estimateTokens 不改）、`lib/session/read`、`app/api/chat` 的 route/_pipeline（model/context/compact/readouts/request-view）、`app/api/chat/command/route.ts`、`app/api/request/route.ts`、`app/api/repos/_lib/summarize`、`app/api/chat/readouts`、`app/components/config-dialog`（tab + Modal 迁移）、`directory-browser`（Modal 迁移）、`context-meter`、`composer`、`app/page.tsx`、`app/services/config` 等。
- **不动**：`lib/agent/index.ts` 红线、工具/审批/tool 事件、旧 `lib/deepseekModel/` 作为旧路径兼容、`web_search` 端点（仍是独立 DeepSeek 搜索 env）。
- **步骤**：① 先验证 pi-ai 在本仓库 Next/Vitest 服务端能 import/stream（含最小 faux 假流测试）→ ② 配置/凭据/目录/列模型纯模块+单测 → ③ PiAiModel 适配器与共享类型+单测（跨厂商交接/usage/缺失缓存）→ ④ 会话 model 条目/resolver/运行时接入/发前检查/读数降级+单测 → ⑤ 配置/列表/切换 API → ⑥ 共用 Modal 壳 + 迁移现有弹框 → ⑦ ModelsPane/添加模型/选择器 UI + 原型对照 → ⑧ 全量 tsc/lint/test、真机（有 key 的厂商）验收、补记/搬池/过程日志。每步 tsc 可运行；提交前展示清单、得到确认；不顺手提交别的会话文件；push 等用户说「推」。
- **规模判断**：跨公共类型/存储/管道/多条路由/两处既有弹框，是大改动；不要按「只接一个 provider」估。

## 四、验收

### A. 单测（同目录 index.test.ts，node 环境；用假 fetch/faux，不打真网）

1. 配置读写：缺文件 → 空/旧路径；坏 JSON/坏形状报错；未知字段不静默吞；原子写（临时文件+rename）；defaultModel 指向不存在 → 读取报告问题；key 文件与 models 分离；读接口/错误不含 key。
2. 内置目录：17 个入口均能构造；只取对话模型；自定义 provider 仅 OpenAI completions；非法 baseUrl/模型缺 contextWindow/maxTokens/重复 id 被拒；默认模型校验。
3. 列模型：各 provider URL/header 形状（mock fetch）；DeepSeek/Kimi 响应字段解析；缺规格用目录兜底；未知 id `buildable=false` 不可保存；非 2xx/坏 JSON/超时变人话错误；apiKey 不写日志/不落盘（verify 不保存）；每次 verify 都请求（不缓存）。
4. PiAiModel：faux provider/假流文本、思考、工具调用、最终消息；usage→我们的语义（input 含 cacheRead/cacheWrite、totalTokens 一致）；缺失 usage/cache 时不写 cachedInput；stopReason length/error/aborted；错误脱敏不抛；notice 不发、compactionSummary 同义；回放 JSONL 往返 + pi-ai 跨厂商交接（同源保留思考签名、换源丢思考保正文/工具调用）。
5. Resolver/会话：session model → default → 旧 env；MOCK 优先；models.json 存在无 default → 明确错误；首次 run 钉模型；`POST /api/chat/model` 写条目、运行中 409；多个会话互不串。
6. 上下文：不同 contextWindow 的模型（小窗口假 provider）让 pressure/压缩阈值跟当前模型变；发前容量检查超窗不调用模型且返回明确 code；切小窗口被拒绝并保留原模型；切换后默认模型变化的老会话也检查；缺 usage 时 stats tokens unknown、cache unknown，不显示 0；旧模型思考不计入新模型上下文估算的测试（如实现）。
7. API：配置 CRUD 校验/状态码、hasKey 脱敏、删除默认清理、默认切换、`GET /api/models` 只返回可用、旧路径/空态/Mock、模型不可用发送 400 不静默回退；`POST /api/chat/model` 的运行中冲突。
8. `tsc --noEmit`、`pnpm lint`、`pnpm test` 全绿；`git diff --name-only` 无 `lib/agent/index.ts`。

### B. 真机（用户可见；没有 key 的标未验证）

9. DeepSeek（若 env 有 key）：添加 → 验证拉列表 → 只勾选 2 个 → 已配置只出现这 2 个 → 选择器只出现这 2 个 → 对话/工具调用正常。
10. 百炼千问（自定义预设）：保存显示名/URL/key/id/窗口 → 选择 → 流式对话 + 工具调用；重启后仍在；key 不回显。
11. 其它有 key 的内置厂商依次验证列模型、选 1–N、对话；没 key 的写「未真机验证」；列表新 id 无规格时的不可添加提示如触发，实录。
12. 刷新策略：不点验证不发请求；打开配置页/启动/发消息不拉列表；每次点验证都重新请求；保存后已配置快照不被厂商列表变动自动改。
13. 切换：A 模型聊多轮（含工具）→ 切 B → B 收到完整正文/工具调用结果、不收到 A 思考；切回 A 原文仍在；切小窗口超限被拦截并提示先 /compact（不自动压缩、不切走）；已压缩摘要不恢复；运行中不可切。
14. 读数：换不同窗口模型后圆环分母/压缩阈值跟着变（估算分子仍本地）；模拟/找到不报 usage 的厂商 → 底栏 token 未知、缓存区写未报、不显示 0%；切模型后旧缓存读数不冒充新模型。
15. UI：静态样张已确认（定高 760/700、共用 Modal 迁移、输入框布局）；落地后检查共用 Modal 的 Esc/遮罩/焦点/嵌套、配置/目录弹框回归、添加模型各态、选择器键盘、不可用/超窗提示。

## 五、⚠️ 缺什么 / 已知未验

- **列模型接口真机未验证**（无各厂商 key）：URL、响应字段、鉴权 header 以实现时第一个 key 实测为准；不支持或响应异形就退回「手填」入口并在补记写清。DeepSeek/Kimi/MiniMax/小米/智谱/Qwen 文档已核对，但仍不是实测。
- pi-ai 1.11 在 Next/Vitest 服务端的打包/外部依赖尚未实测；若失败先停下解决。
- pi-ai 不提供「厂商未报缓存字段」标志，白名单需逐个实测；未确认的写「未提供」而不是 0。
- 列表返回的新模型若既无规格又不在 pi-ai 目录，本批不可添加（显示原因，不瞎填）；后续可做补规格 UI。
- 上下文估算未计系统提示词/工具定义/工具调用参数，是既有偏差；本批只改分母/阈值口径，是否升级估算另立。
- 模型不可用/超窗提示条的最终文案与具体布局需在实现时按已确认原型落地；本文件给的是功能口径。

## 六、实施补记（2026-12-22 晚）

- 已落地：`lib/models/`（配置/凭据存储、15 个内置入口目录、列模型、admin 操作、resolver、`PiAiModel`）、会话 `model` 条目、按模型窗口的读数与压缩阈值、发前容量守卫、缺失 usage 的 `tokensKnown` / 缓存 unknown 降级、配置/模型/切换 API、`ui/modal` 共用弹框壳（配置 880×760、添加模型 560×700、选文件夹沿用 680×500）、模型配置页、添加模型弹窗、输入框模型选择器、输入框上方不可用提示条、底部居中状态读数。
- 与草案的一处口径修正：删除内置已配置厂商时**同时清除它已保存的 key**（与原型删除文案一致；环境变量删不掉）；首次保存且没有默认模型时自动把本次第一个模型设为默认。
- 验证：`tsc --noEmit`、`eslint .`、全量 `vitest run`（1625 passed / 2 skipped）、`next build` 通过；用临时数据根在构建后的服务端冒烟过 `GET /api/config/models` 与内置保存（未触碰真实数据根）。
- 尚未做：带真实 key 的厂商列模型/对话真机验收、浏览器里人眼 UI 验收（按规则 AI 不自行截图）；另外列表返回的新模型若不在 pi-ai 1.11 目录会被标「缺少规格，暂不能添加」，不瞎填窗口。

## 七、追加（2026-12-22）：阿里云百炼升级为内置厂商

- **用户决定**：把阿里云百炼加进内置厂商，而不是只留在自定义厂商的预设里。
- **入口**：provider id `bailian`，品牌「阿里云百炼」，Base URL `https://dashscope.aliyuncs.com/compatible-mode/v1`（国内北京）；协议 OpenAI Chat Completions，key 环境变量 `DASHSCOPE_API_KEY`，存储仍走 `model-auth.json`。验证拉列表用 `GET …/compatible-mode/v1/models` + `Authorization: Bearer`，沿用统一的 OpenAI `{data:[...]}` 解析，不缓存。
- **模型目录**：pi-ai 1.11 没有百炼工厂，只有 Qwen Token Plan。`lib/models/catalog/bailian.ts` 复用 Token Plan CN 的千问模型定义（只换成 `provider: "bailian"` / 百炼 Base URL），不复制第三份协议兼容参数；另补 Token Plan 目录里没有、官方模型页确认的文本模型：qwen4-35b-a3b、qwen3.7-flash、qwen3.5-plus/flash、qwen3-coder-flash、qwen-plus/flash、qwen-max；`qwen3.7-plus` 的 maxTokens 按百炼当前页改为 131072。只收千问纯文本对话模型；百炼上的第三方模型、多模态/embedding 等仍由各自入口或自定义厂商处理。
- **规格来源与边界**：新增模型规格按 2026-12-22 阿里云百炼官方模型页核对（上下文 1M / 输出等）；这是静态目录，厂商以后新增模型需要更新依赖/本目录后才能勾选。列表返回但目录里没有的 id 仍显示「缺少规格，暂不能添加」。
- **界面**：品牌列表本来就从 `/api/config/models` 的 `brands` 渲染，新增一个数据项即可出现「阿里云百炼」，没有改组件结构；原来的「自定义 → 百炼预设」保留，供其他地域/自定义端点手填。
- **验证**：新增 `lib/models/catalog/index.test.ts`（品牌/入口/Base URL/模型规格/身份替换）、列模型映射和 admin 保存/选择器集成断言；仍无百炼真实 key 做线上验证，国内入口外的国际（新加坡）端点本次未加。

## 八、再追加（2026-12-22）：阿里云百炼 Coding Plan

- **触发**：用户给出[阿里云百炼 × DeepSeek Harness 文档](https://help.aliyun.com/zh/model-studio/deepseek-harness#coding-plan-h4) 并反馈“输入了 key 却验证不了”。该页说明百炼有四种计费/接入情况，key 与 Base URL 不互通：
  - **Token Plan 个人版 / 团队版**：套餐专属 key 与内置 provider（本项目此前已有 4 个 Qwen Token Plan 入口）。
  - **按量计费**：通用 key（`sk-` 开头）+ 通用 DashScope 域名或业务空间专属域名；本项目的「阿里云百炼 → 通用（按量计费）」使用仍被官方支持的 DashScope 共享域名 `https://dashscope.aliyuncs.com/compatible-mode/v1`。
  - **Coding Plan**：套餐 key（`sk-sp-` 开头）+ `https://coding.dashscope.aliyuncs.com/v1`；与百炼通用按量计费 **完全不互通**，混用会 401 或产生按量费用。这就是用户用 Coding Plan key 在“通用”入口验证失败的原因。
- **落点**：`lib/models/catalog/bailian-coding.ts` 新增 provider `bailian-coding`，挂在「阿里云百炼」品牌下作为第二个入口「Coding Plan」；OpenAI Chat Completions 兼容，key 环境变量优先 `BAILIAN_CODING_PLAN_API_KEY`（也认 `DASHSCOPE_CODING_PLAN_API_KEY`），存储仍走 `model-auth.json`。验证拉列表用 `GET https://coding.dashscope.aliyuncs.com/v1/models`。
- **模型**：官方 Coding Plan 白名单共 6 个（2026-12-22 核对 OpenClaw 接入页）：`qwen3.7-plus`、`qwen3.6-plus`、`qwen3.5-plus`、`kimi-k2.5`、`glm-5`、`MiniMax-M2.5`；上下文/最大输出分别 1M/65536（三个 Qwen）、262144/98304、202752/16384、196608/32768。前五个复用 pi-ai Token Plan/gateway 可用模板并替换身份；MiniMax 手写（兼容字段按通用 OpenAI completions）。
- **防选错**：`assertProviderKeyShape` 在请求前列 key 形态——通用入口收到 `sk-sp-` 明确提示套餐 key 不能用于通用入口（需按实际套餐改选「通义千问 Token Plan」或「阿里云百炼 → Coding Plan」；**Token Plan 与 Coding Plan 的 key 都以 `sk-sp-` 开头，单凭前缀分不开两者**）；Coding Plan 收到非 `sk-sp-` 明确提示用通用入口。这样把用户最容易踩的“key 填对、入口选错”变成一句可操作的提示。
- **验证边界（诚实记录）**：2026-12-22 实测 `GET /v1/models` 在**不带 key / 带无效 key** 时也返回 200 和 6 个模型（该列表端点是公开可读的）。所以 Coding Plan 的“验证并获取模型”只能确认地址可达并列出套餐模型，**不能证明 key 有效**；key 真正是否可用要等首次发送消息由厂商判定。也不能靠该接口自动发现套餐未来新增模型之外的变化（目录为静态白名单）。这是官方 Coding Plan 接入的限制，不是可以靠前端绕过的事。
- **文档错位说明**：用户给的页面是阿里云给 **DeepSeek Harness (DSH)** 写的接入教程（它建议按量计费 / Coding Plan 用 DSH 的“自定义模型 API”），不是 `statve` 的配置文档；本项目按用户要求把百炼/Coding Plan 做成了内置入口，并保留自定义厂商路径。该页对 DSH 的 Token Plan `models` 省略、`supportsDeveloperRole: false` 等约束不直接等于本项目实现，只采用其中关于百炼计费/地址/key 互通性的事实。

## 九、追加（2026-12-22 深夜）：会话级思考档位

> ⚠️ 本节记录的 `model` / `reasoning` 双条目落盘格式已被下一节的统一 `settings` 快照取代；这里保留当时的决策时间线与验证记录。

- **范围变更**：原「本批不做推理档位选择」被用户后续要求取代。用户确认 UI 样张 `workspace/prototype-reasoning-level.html` 后开始实现。
- **已确认口径**：档位直接显示 pi-ai 的内部英文词（`off / minimal / low / medium / high / xhigh / max / on`），不配中文翻译或自编说明；每个会话各自记住当前档位；切换会话互不影响；运行中不能调；当前模型没有思考能力（或没有可选档位）时入口不出现；自定义厂商本期不显示。
- **默认值（用户定“只要别选最低档”）**：`defaultReasoningLevel` 按 `medium → high → xhigh → max → low → minimal → on` 选第一个可用项。于是 DeepSeek V4.1 Flash（off/low/high/max）默认 `high`，Qwen3.8 Max（off/low/medium/xhigh）默认 `medium`，只支持开关的模型（off/on）默认 `on`；不主动选 `off`，只有唯一可用值时才落到它。`POST /api/chat/model` 切换成功后在同一条 `model` 条目里同时写下模型与目标默认档位（不继承上一个模型的档位），并把新的 `reasoning` 一起返回。
- **能力从哪来**：`lib/models/reasoning` 用 `getSupportedThinkingLevels(model)` 与 `compat.supportsReasoningEffort` 现查，不把档位/能力写入 `models.json`。`supportsReasoningEffort === false` 时，pi-ai 的多个内部名实际只等于“开”，界面折叠为 `off / on`，不拿不存在的档位凑数。`off` 不传给模型，`on` 映射成受支持的非 off 档（优先 `low`）发给 pi-ai。
- **落点**：
  - 会话条目：`lib/types.ts` 新增 `{type:"reasoning", level}`；`model` 条目可带 `reasoning`（切模型/首次钉模型时与默认档位写在同一行）。`JsonlSessionStore.appendReasoning / getLatestReasoning` 中，最新 `model` 条目是分界：它自己带了档位就用它，之后的 `reasoning` 条目才覆盖它。
  - 模型调用：`resolveSessionModel` 返回 `reasoning: {current, options}` 并把当前档位交给 `PiAiModel`；适配器改用 `models.streamSimple`，有档位时传 `reasoning`，`off`/无档位时不传。faux + 真实目录的能力测试见 `lib/models/reasoning`、`lib/models/pi-ai-model`。
  - 接口：`GET /api/models?sessionId=` 增加 `reasoning`；`POST /api/chat/model` 重置默认并返回 `reasoning`；新增 `POST /api/chat/reasoning`（`{sessionId, level}`，校验必须是当前模型的可选档位，运行中 409、会话非法 400/404、不支持/非法档位 400）。
  - 界面：`app/components/model-picker` 在模型入口后加一个「思考 值」胶囊，点开是 168px 宽的纯英文档位列表（无标题、无脚注、无解释句）；默认无边框无底色，悬停/展开才显示边框；没有可选档位的模型隐藏入口。`app/components/approval-mode-menu` 的「审批 值」同步迁移到同一胶囊外观，使用 `ChevronDownIcon`。两个入口随运行/保存禁用。
- **验收（分层）**：
  1. **自动**：`tsc --noEmit`、`eslint .`、全量 `vitest run`（1650 passed / 2 skipped）、`next build` 全过。全量里新增/更新：`lib/models/reasoning/index.test.ts`（目录能力、默认、折叠、请求映射）、`lib/session/store/index.test.ts`（reasoning 条目、model 条目分界）、`lib/models/runtime/index.test.ts`（存值/非法回落）、`lib/models/pi-ai-model/index.test.ts`（档位经 streamSimple 下传）、`lib/models/admin/index.test.ts`（选择器返回档位）。
  2. **API 冒烟（临时 STATVE_HOME，不碰真实数据）**：`deepseek-flash` 的 GET 返回 `reasoning={current:"high",options:["off","low","high","max"]}` → POST reasoning `low` 后 GET 为 `low` → 传 `bogus` 返回 400 `invalid_reasoning_level` → 切到 `deepseek-v4-pro` 返回 `current:"high", options:["off","high","max"]` → 切回 flash 又回到默认 `high` → 再设为 `low` 后，第二个新会话仍返回默认 `high`（会话隔离）；非法 sessionId 返回 400。
  3. **留给用户人眼/真实 key 的验收**：打开输入框看「审批 / 思考」默认无边框、悬停或点开有边框；点思考只出现该模型的英文档位；选低档后切会话仍记得、刷新页面仍在；切换模型时回到目标模型默认（不取最低档）；无思考能力的模型看不到入口；运行中入口禁用。用真实 key 发一条消息，确认确实按所选档位思考/响应（我这边没有真实 key 做在线对话验证，按规则也不自己截图验收 UI）。
- **已知边界**：自定义厂商模型固定按 `reasoning:false` 构造，不提供档位；只有一个可用档位（如 always-on 的 Kimi k2.7-code）时界面隐藏入口但后台仍按默认档位调用；会话里写的档位是界面档位值（含 `on`），发请求前才翻译成 pi-ai 的档位/开关；后台仓库摘要不继承用户档位，显式按 `off` 处理（能关就关）。
- **中断/写盘语义（用户问“关机、主动终止、read 时终止”）**：
  - 主动停止 run 不会改档位；运行中的请求在启动时就固定了档位（之后即使写入了新档位也不影响本次 run）；运行中 `POST /api/chat/reasoning` 被 `runHub.hasActive` 拦为 409。停止后下一次正常读会话档位。
  - 切模型已合成**一条** `model` 条目（含默认 `reasoning`）；不存在“model 已写、reasoning 还没写”的半切换状态。首次钉模型也把当时的档位一起写；单改档位仍是一条 `reasoning` 追加。
  - 客户端中止 HTTP 请求：服务端路由没有主动监听 `req.signal` 回滚；若进程没死且写入已完成，下一次 GET 会读到新值（前端当时可能仍是旧值，重载/重取即一致）；若没进写入，就是旧值。写操作是追加，重试同一档位只多一条等价记录，结果相同。
  - **硬关机/断电不保证最后一条必落盘**：会话日志是普通 `appendFile`，没有 fsync；如果断电恰好停在一次 append 中途，可能丢最后一条（最多回到旧档位/模型默认），也可能留下截断的 JSON 行——当前 JSONL 读取器对非完整行会抛错（会话存储的通用既有限制，不是本次引入）。本批没有改这个通用存储语义；要补“残尾修复/独占写锁/原子改名”需要另立并和并发读写一起验。

## 十、追加（2026-12-22 夜）：会话级设置统一为 `settings` 快照

- **触发（用户反馈）**：模型、思考档位都往会话日志里加条目，“以后审批也加，session 数据任务挺重”；要求先参考 DSH / Codex / pi-web 再定存储方案。调研结论：三家都把会话级选择存在会话自己的日志 / rollout 里，没有为每个会话新增配置文件；区别是记录形状——DSH 的 `model/selection` 把模型与思考档位放在同一条事件里，另设独立的审批 / 权限事件；Codex 每个真实 user turn 写一份含多项设置的 `TurnContextItem`；pi 原生仍分 `model_change` / `thinking_level_change`，pi-web 的会话级工具选择写 custom entry。
- **用户决定**：统一成会话主日志 `session.jsonl` 里的一条 `settings` 快照（模型、档位，以后需要持久化的审批也放同一对象）；不新增 `settings.json`。旧 `model` / `reasoning` 条目**只读兼容**，不重写旧文件；不改并发写模型（两个同时改设置的请求仍是后写覆盖先写）。
- **新数据形状（只由本方案写）**：

  ```json
  {"type":"settings","id":"entry_7","timestamp":"…","model":{"provider":"deepseek","model":"deepseek-flash"},"reasoning":"low"}
  ```

  - `model` 必填，是一份**完整快照里当前会话钉住的模型**；`reasoning` 可选，省略表示当前模型没有选定档位（不是“继承旧行”）。
  - 每次配置变化追加一条新的完整快照，**最新一条生效**；不原地改旧行。以后加 `approval` 等字段只扩展这个对象，不新增顶层条目类型。
  - 首次设档位时如果会话还没钉模型，也把当时解析出的模型写进同一条 `settings`（从此这个会话钉在这组配置上）；这样不会出现“只有档位、没有模型”的新快照。
  - `SessionEntry` 里的旧 `model` / `reasoning` 两种形状保留，只用于读旧日志；新写入口不得再产出它们。
- **读取规则**：`JsonlSessionStore.getLatestSettings()` 按写入顺序折叠——`settings` 整份替换当前状态；旧的 `model` 条目覆盖模型并写自己的档位（没有就清掉旧档位，保持旧“分界”语义）；旧的 `reasoning` 只覆盖档位。读到最新 `settings` 之后再没有旧条目时，它就是当前唯一依据。没有配置记录 → `undefined`，继续按原规则回落默认模型 / 默认档位。
- **影响面**：`lib/types.ts`（新条目 + 设置形状）、`lib/session/store`（`appendSettings` / `getLatestSettings` 取代两套写读方法）、`lib/session/read/readouts.ts`（认 `settings`，旧 `model` 仍认）、`lib/models/runtime`（一次读取快照，模型与档位来自同一条）、`GET /api/models`、`POST /api/chat` 首次钉模型、`POST /api/chat/model`、`POST /api/chat/reasoning`。UI、前端服务、HTTP 请求 / 响应形状不变。后续加审批字段也遵守“读当前快照 → 改本字段 → 写完整快照”。

### 验收（实施前先写死）

- [x] **A1 只写一种新条目**：首次钉模型、切换模型、单改思考档位都只追加 `{type:"settings",…}`；不再新增 `{type:"model"}` / `{type:"reasoning"}`。仍然只有会话目录下的 `session.jsonl`，没有新建配置文件。
  - 已核对三处写入口均调用 `appendSettings`；API 冒烟中的“先改档位”和“切换模型”写出的新行都只有 `settings`，没有其他类型；首次钉模型走同一个 `appendSettings`（没有可用真实 key 发一条完整 run，按既有真机项留验）。
- [x] **A2 最新快照生效**：连续追加多条 `settings`，取到的是最后一条的模型与档位；旧行仍保留在文件里；不同会话的配置互不串。
  - `lib/session/store/index.test.ts` 覆盖连续追加取最新；API 冒烟第一条会话为 `v4-pro + high`，第二条新会话仍是默认 `flash + high`、文件只有头。
- [x] **A3 快照完整、字段不串**：切换模型时同时写新模型与目标模型默认档位，不继承上一个模型的档位；切到没有可选档位的模型时旧档位不能穿透；单改档位时保留当前模型；首次先改档位（还没发过消息）也会把当前模型与档位一起钉住。
  - store 单测覆盖省略 `reasoning` 时旧档位被清；API 冒烟：还没聊过天时先 POST 档位 `low` → 文件写出 `{"type":"settings",…,"model":{"provider":"deepseek","model":"deepseek-flash"},"reasoning":"low"}`；再切 `deepseek-v4-pro` → 一条新 `settings` 为 `v4-pro + high`（目标模型默认档位）。
- [x] **A4 旧日志只读兼容**：只有旧 `model` / `reasoning` 条目的会话仍按旧语义解析模型与档位（`model` 是档位分界，旧 `reasoning` 可覆盖它）；不改写旧日志；一旦追加新的 `settings`，它覆盖旧状态；读数盘也认新 `settings` 和旧 `model`。
  - store 单测覆盖旧 `reasoning` 覆盖默认档位、旧 `model` 无档位时分界清空、只有旧 `reasoning` 不伪造模型、新 `settings` 覆写旧状态、读后原文件字节不变；`lib/session/read/index.test.ts` 覆盖读数盘同时认新旧模型记录。
- [x] **A5 配置不进对话**：`settings` 不进入 `buildContext()`、不参与消息统计、不作为聊天历史 / 预览显示；对话读取过滤无需为它新增白名单分支。
  - store 单测 `buildContext()` 仍为空、统计仍只数 assistant/toolResult；读取层只看 `message` / `compaction`，无需加过滤白名单。
- [x] **A6 原有行为不回退**：`POST /api/chat/model` 的校验 / 容量守卫 / 运行中 409、`POST /api/chat/reasoning` 的能力 / 非法档位 / 运行中 409，以及 `GET /api/models` 返回的模型与档位形状保持不变。
  - 校验、容量守卫与 409 分支本次未改；API 冒烟实测非法档位 400 `invalid_reasoning_level`、合法切模型返回目标默认档位、`GET /api/models` 的模型 / 档位形状未变。
- [x] **A7 自动门槛**：`lib/session/store`、`lib/models/runtime`、`lib/session/read` 增改对应单测并通过；`tsc --noEmit`、`eslint .`、全量 `vitest run`、`next build` 全过；`git diff --name-only` 不出现 `lib/agent/index.ts`。
- [ ] **A8 人眼 / 真机**：这次只有落盘格式变化，界面与交互不变，留给用户按上一节的真机项继续验收；我这边不改 UI、不自行截图。

### 实施补记（2026-12-22 夜）

- **已落地**：`SessionEntry` 新增 `settings`（`model` 必填、`reasoning` 可选）；`JsonlSessionStore.appendSettings / getLatestSettings` 取代 `appendModel / appendReasoning / getLatestModel / getLatestReasoning`；旧 `model` / `reasoning` 两种形状保留为只读兼容。运行时一次取快照；读数盘与 `GET /api/models` 读快照里的模型 / 档位；首次钉模型、切模型、单改档位三个写入口都写完整 `settings`。单改档位走的是解析出的当前模型（`resolved.ref`），不是请求带来的模型名。
- **测试**：`lib/session/store/index.test.ts`（settings 快照、省略档位、旧格式兼容、分界、不入上下文 / 统计）、`lib/models/runtime/index.test.ts`（改为 settings 注入）、`lib/session/read/index.test.ts`（读数盘认新旧模型记录）通过；全量 `1653 passed / 2 skipped`（1655 total，123 passed files + 1 skipped）。
- **API 冒烟（临时 `STATVE_HOME`，生产构建，端口 3137，跑完已停服并删除临时目录）**：新建工作空间 / 会话 → 初始 `GET /api/models` 模型 `deepseek-flash`、档位 `high`（options off/low/high/max）→ 非法档位 400 `invalid_reasoning_level` → 尚未发消息时 POST 档位 `low` 成功，文件只多一条 `settings`，带 `model:{deepseek,flash}` + `reasoning:low` → 切到 `deepseek-v4-pro` 返回 `current:high`、options off/high/max，文件新行只有 `settings` 且为 `model:{deepseek,v4-pro}` + `reasoning:high`；另一个新会话仍为 `flash + high`、日志只有头。
- **未验（照实留着）**：A8 的 UI 人眼 / 真实 key 对话；首次钉模型分支没有用真实 run 端到端跑（没有可用真实 key）；并发两请求写设置仍是“后写覆盖先写”，本次明确不改。

## 十一、追加（2026-12-30）：顶部会话栏不再显示模型名

- **触发**：用户报「新建会话有个抖动」——新建空会话时，输入框里的模型选择器挂载后请求 `GET /api/models?sessionId=…`，后端按 `sessionRef ?? defaultModel` 返回默认模型；`onCurrentChange` 把默认模型写进页面状态，页面再把它传给顶部 `SessionBar`。顶部原本因为没有标题、模型也为空而收起（高度 0），默认模型回来后变成「标题 + 模型名」而展开（高度 40px）——`.stage` 的第一行被撑开，居中在第二行的输入台整体上移约 20px，看起来就是页面一跳。
- **根因**：C25 的界面提交 `6982442` 把 `app/page.tsx` 的 `model={model}` 改成了 `model={currentModel?.modelName ?? model}`。`SessionBar` 的约定是「第一次 run 之前是空串」，它只该反映会话自己的事实；`currentModel` 在没有会话设置时是**配置里的默认模型**（异步取回），把「配置兜底值」混进了「会话是否已有内容的显隐判据」。
- **决定（用户 2026-12-30 原话）**：「顶部不需要渲染当前选中的模型 输入框那里已经有了 没必要在顶部再展示了 这样也不需要把逻辑变得更复杂了」⇒ 顶部这一行**只显示标题**，不再接收模型名；不再增加「有没有对话」之类的额外条件。
- **改动**：
  - `app/components/session-bar/index.tsx`：删掉 `model` prop 与模型名的 `<span>`；`empty = !showTitle`（没有标题就整行收起）。模型名在输入框右下角的 `ModelPicker` 里继续显示，`/api/models` 请求不变。
  - `app/components/session-bar/index.module.css`：删掉不再使用的 `.meta`。
  - `app/page.tsx`：`<SessionBar label={…} />`，不再传 `model={currentModel?.modelName ?? model}`，并从 `useAgentRun` 的解构里删掉不再用到的 `model`（`currentModel` 仍用于模型不可用提示与缓存读数，未动）。
- **验收**：
  - 新增 `app/components/session-bar/index.test.tsx`（renderToStaticMarkup）3 条：空标签收起且无文字 / 默认标题「新会话」收起 / 有标题时文本只有标题本身。
  - `tsc --noEmit` exit 0；改动文件 ESLint exit 0；目标测试 3 passed。
  - 新建会话不再依赖默认模型回填：顶部栏的显隐只由标题（会话事实）决定，模型异步到达不会改变行高。
  - 未做：浏览器真机手验（按仓库规则默认不截图自测，UI 行高由用户人眼看）。
- **未动**：`lib/agent/index.ts` 未改；后端 `/api/models`、`ModelPicker`、`currentModel` 的其余用途都未变；`PLAN.md` 需求池无新增行（这是 C25 已交付项的回归修复，按 c27 后续修复的先例在本详案追加）。
- **交付**：`1e950d7`（`fix(session-bar): 顶部会话栏只显示标题，不再显示模型名`，含回归测试）；本 docs 收尾提交；分支 `fix/session-bar-title-only`，**未 push、未合并**；过程日志见 `doc/weekly-review/2026-W53/00-过程日志.md`。

## 十二、追加（2026-12-30 晚）：新建会话时右侧输入卡片的高度跳动

- **触发**：第十一节把顶部模型名去掉后，用户反馈「右侧页面还是会有抖动」，并让连浏览器自己看。用独立的无头 Chrome（CDP 逐帧采样 + `PerformanceObserver` 的 layout-shift）复现「空会话 → 点 + 新建会话」：输入卡（`form`）高度 **214 → 172 → 186 → 214px**；卡片在高度固定的容器里垂直居中，所以上沿 441.5 → 462.5 → 455.5 → 441.5，0.2 秒内弹三次。
- **三个高度贡献者（实测）**：
  1. 「pi-web」工作空间标签（空会话卡片顶部）消失又出现：**±28px**。`useSessions.create()` 原先先 `setCurrentId(新 id)` 再 `await refresh()`；`page.tsx` 的 `workspaceName` 靠 currentId 到 `groups` 反查，列表还没回来 ⇒ undefined ⇒ `workspaceRow` 不渲染（标签 + 网格行距，实测占 28px）。
  2. 底栏上下文圆环：**14↔28px**。新会话刚切过去时 run 桶还是 `EMPTY_RUN`（`contextPressure: undefined`、`readoutsPending: false`）⇒ `ContextMeter` 返回 null，底栏只有一行字；`hydrate` 把 `readoutsPending` 置 true 后才出现 28px 的虚线圆环占位。
  3. 模型选择器（只变宽、不改高）：`key={currentId}` 重挂载 ⇒ 数据空 + loading ⇒ 显示「加载模型…」、思考档位胶囊不显示；数据回来再变回模型名 + 档位。卡片高度不变，是文字层面的闪动。
- **修法（2026-12-30 用户：「直接修」）**：
  - `app/lib/use-sessions/index.ts`（按 AGENTS 6.5 迁成目录）：`create()` 先 `await refresh()`（`setSessions`）再 `setCurrentId(data.id)`，两处在同一段提交 ⇒「列表里有它」与「当前是它」同一帧生效。
  - 三个「离开空会话」入口改成**新会话切过去之后再丢旧的空会话**：`app/page.tsx` 的 `onCreateSession`、新增工作空间的 `onPick`，以及 `useNewSkillSession`。第一次复测发现只调 `create()` 顺序不够——旧空会话会在新会话切过去之前先被 `discardUntouched()` 从列表删掉，`workspaceName` 同样会瞬间查不到；延迟删除后两端都不空。
  - `app/components/composer/index.module.css`：`.statusBar` 加 `min-height: 28px`（圆环在场时的高度）——「没数据」→「加载中」时底栏不再 14↔28，文字始终垂直居中。
  - 模型选择器的「加载模型…」闪字没改（不改变任何元素高度）；如要去掉需另议（会触及跨会话模型状态）。
- **回归测试**：`app/lib/use-sessions/index.test.tsx`（jsdom）1 条：把列表刷新挂起，断言 `create()` 在列表回来之前 `currentId` 仍是旧会话、回来后才切到新 id；`vitest.config.mts` 的 include 加 `app/lib/**/*.test.tsx`（此前只收 `.test.ts`）。
- **浏览器复测（同一探针）**：输入卡 rect 全程 `[264, 441.5, 1514, 214]`，`consoleFrame` 152、`wsRow` 一直在、`statusBar` 28；layout-shift 源里不再出现输入卡片（剩余的是侧栏增删一行、读数 / 模型文字宽度变化）。
- **闸门**：`tsc --noEmit` 0；全量 ESLint 0；Prettier 0；全量 vitest **153 files passed / 1 skipped（共 154），2112 passed / 2 skipped**；`check-plan` / `check-icons` / `check-motion` 通过；`page.tsx` 500 行（贴着上限）；红线 `lib/agent/index.ts` 未改。
- **未做**：模型选择器的加载态文字切换（不造成高度变化）；真机手验留给用户刷新页面点「新建会话」看。探针用的是现有 dev server、只新建 / 删除了空会话（`?ifEmpty=1`），未动有内容的会话；临时浏览器与临时脚本已清理。

### 补充（2026-12-30 夜）：已经是新会话时再点「+」不重复建会话

- **触发**：用户问「我已经是新增会话了 为什么我再次点击新增会话的时候 还是会发起一系列的请求」。
- **原因**：组头「+」的 `onCreateSession` 原本无条件走 `create()` → `POST /api/sessions` → 列表刷新 → `currentId` 换成一个新 id；每个按会话取数的逻辑（ModelPicker 的 `/api/models?sessionId=`、run store hydrate 的 `/api/chat/messages` + `/api/chat/readouts` + `/api/chat/run/stream`、命令快照 `/api/chat/commands`、审批模式 `/api/chat/approval-mode`）都会对「新 id」各发一次请求。当前本来就是一条空会话时，这些请求没有信息收益。
- **修法**：`app/page.tsx` 的 `onCreateSession` 里先判断：`emptyStage`（与 tab 显隐同一个「没有对话」判据）且 `currentGroup?.workspaceId === 被点的 workspaceId` ⇒ 把 tab 切回 `chat` 后直接 `return`；不调用 `create()`、不切 id、不删旧会话。点别的工作空间、或当前会话有消息，仍走原流程。原来只算 `workspaceName` 的 memo 顺手改成 `currentGroup`，名字取 `currentGroup?.title`。
- **验证（无头 Chrome，同一套 CDP 探针）**：先点一次「+」进入新会话，再点一次同一组的「+」：等待 1.2s 后 URL / 会话 id 不变，`form` rect 仍 `[264, 441.5, 1514, 214]`；这 1.2s 内只有一条与点击无关的全局后台轮询 `GET /api/chat/running`（每 2.5s 一次），没有 `POST /api/sessions`、`GET /api/models?sessionId=`、`/api/chat/*` 按会话请求。测试用的空会话已用 `?ifEmpty=1` 删除。

### 再修（2026-12-30 夜）：切走 / 连点时的空会话残留

- **触发**：用户报「新增的会话如果没有发送消息，切换其他会话要把新增会话在左侧移除掉」。先测最简路径（新建 → 等 1.6s → 点别的会话）：左侧确实移除了（`DELETE /api/sessions?id=…&ifEmpty=1` 成功）；继续按上一版「切到新会话推迟到列表刷新之后」找时序缝，复现两种残留：
  1. **新建后立刻切走（0ms）**：`create()` 的 `await refresh()` 回来后仍 `setCurrentId(新 id)`，把用户刚点的会话盖回去 → 新空会话成为当前并留在左栏。
  2. **快速连点「+」**：两次点击都在第一次完成前看到旧状态 → `POST /api/sessions` 两次、建出两条空会话；切走只删当前那条，另一条留在左栏。
- **修法**（`app/lib/use-sessions/index.ts`）：
  - 加 `currentIdRef`（state 的同步副本，一切切换走 `showCurrent` 同时写）与 `creatingRef`（创建在途再调直接返回 `""`，不发第二次 POST）。
  - `create()` 在 `await refresh()` 之后检查 `currentIdRef.current !== startedOn` ⇒ 用户已切走：不再 `setCurrentId`，改为 `await discardEmpty(data.id)`（服务端 `?ifEmpty=1` 兜底）并返回 `""`。
  - `remove()` 的「删当前 → 切列表第一个」也改成基于 `currentIdRef` 判断；`select` / popstate / 初始选中统一走 `showCurrent`。
- **测试**：`app/lib/use-sessions/index.test.tsx` 增 2 条（共 3 条）：① 创建期间 `select("s_other")` → 不被拉回、`discardEmptySession("s_new")` 被调用、列表回剩 `[s_old, s_other]`；② 创建在途再调一次 `create()` → 第二次立即返回 `""`、`createSession` 只调 1 次。
- **浏览器复测（同一无头 Chrome 探针，2.2s 后看 API 列表）**：立刻切走 0 / 30 / 80ms 三个场景 → 新会话都不在了，当前停在用户点的会话；快速连点 → 只建 1 条（1 次 POST）；正常路径 → 当前空会话被删。全部测试空会话已用 `?ifEmpty=1` 清理。
- **闸门**：`tsc --noEmit` 0；全量 ESLint 0；Prettier 0；全量 vitest **153 files passed / 1 skipped（共 154），2114 passed / 2 skipped**；`page.tsx` 仍 500 行；红线 `lib/agent/index.ts` 未改。
