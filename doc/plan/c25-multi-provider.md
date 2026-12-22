# C25 · 多模型支持（多厂商 + 自定义厂商 + 模型配置）

> **状态看 `PLAN.md` 的需求池那一格——本文件不写状态。**
> 原需求文件（2026-09-18 搬入）保留在下面「需求」一节；2026-12-22 用户把目标扩大为「多厂商 + 自定义厂商 + 配置页」，并逐项答复了范围问题。
> 2026-12-22 晚按用户澄清修订：验收走百炼 token；本批只考虑国内；验证暂缓；用户已安装 pi-ai 1.11，已读其跨厂商交接与 `maxTokens` 产物。**详细设计仍是待审草案；审完前不开工。**

## 一、需求

### 1.1 原池子行（2026-09-14 的原文，保留）

**多模型支持**（2026-09-14 目的变更后**从「暂缓」翻为「要做」**）：接入第二家 provider（OpenAI 兼容 / Anthropic 兼容），**验证 `TeachingModel` 接缝真的能换**；provider 差异仍关在适配层，引擎无感

### 1.2 用户 2026-12-22 定的目标

1. 支持国外顶尖和国内顶尖的几个大模型厂商；
2. 支持自定义厂商；
3. 添加模型配置页面。

用户后续逐项确认（2026-12-22）：

- 厂商名单**加上小米**。
- 自定义厂商第一版**只做 OpenAI 兼容**（按建议）。
- **配置页面和输入框下方的模型选择器都要做**。
- 千问要「都支持」；同日再确认：**实际买的是阿里云百炼的 token**，验收走百炼（DashScope）OpenAI 兼容；pi-ai 内置的 Qwen Token Plan 四档仍保留在清单（都支持），但本批没有这类 key，不做真机验收。
- 协议差异建议交给 `@earendil-works/pi-ai`（第三方包，MIT；详见「依据」一节）。
- **验证**：原来说「配置保存后点验证按钮」；同日再澄清——验证应在新建/保存配置时做，**本版本暂不做，以后完善**。
- **目前只考虑国内**：本批实现和验收只做国内厂商；国外厂商暂缓（以后可加回），不做代理设置（网络/代理由用户自己的环境负责）。

## 二、依据

- pi `packages/ai`（`@earendil-works/pi-ai`，1.11.0，MIT）：把几十家厂商收成少数几种协议（OpenAI Chat Completions / OpenAI Responses / Anthropic Messages / Google Gemini 等），并提供模型目录、认证、流式事件。
- 我们的 `TeachingModel` 接缝已留：`runAgentLoop` 只调 `complete(input)`；A5 的两次调用已证明端点能分开。
- DSH 的 `llm` + `llm-pi-ai`：自己的统一消息/流式词汇 + 用 pi-ai 做外围适配器；`replayState`（回放元数据，下一轮要原样带回给厂商的隐藏字段）跟随助手消息保存、换适配器时丢弃。
- pi-web 的 `ModelRuntime` + `/api/models`：内置目录 + `models.json` 自定义端点 + 扩展注册；界面按 provider 分组展示可选模型。
- 三者均 MIT；本次**只安装 pi-ai 当协议层**，不复制 DSH/pi-web 的代码。`pi-ai` 自己依赖各家的官方 SDK（厂家的接口封装包），安装它会带进来。
- 2026-12-22 用户已在本仓库安装 `@earendil-works/pi-ai` `^1.11.0`（`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`）。本地 Node 烟测通过：能 import 包，用 `qwenTokenPlanIndividualCnProvider()` 建 `Models` 并读出 13 个模型；**Next.js / Vitest 集成仍未实测**。
- 已读安装产物的 README「Cross-Provider Handoffs」和 `dist/api/transform-messages.js`：pi-ai 自己会做跨厂商交接——同 `provider + api + model` 保留思考块/签名；换模型丢弃思考块、剥掉 `thoughtSignature`；工具调用 id 归一化；补缺失的 `toolResult`。`dist/types.d.ts` 的 `StreamOptions` 有逐请求的 `maxTokens?: number`。

## 三、范围（2026-12-22 定）

### 3.1 本批厂商（只考虑国内：内置入口 + 百炼）

| 厂商 | 接入方式 | 备注 |
|---|---|---|
| DeepSeek | pi-ai `deepseek` | 新配置走 pi-ai；旧 `.env` 的 DeepSeekModel 保留兼容，见「旧路径（向后兼容）」 |
| 通义千问（百炼） | **自定义厂商 → OpenAI Chat Completions 兼容（主验收路径）** | 用户实际买的是阿里云百炼的 token；pi-ai 1.11 没有内置百炼 provider。Base URL 用百炼控制台给的、以 `/compatible-mode/v1` 结尾的地址（例：`https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`；老域名 `https://dashscope.aliyuncs.com/compatible-mode/v1` 仍可用）；API key 与地域绑定；模型 id、contextWindow、maxTokens 由用户按控制台填 |
| 通义千问 Token Plan | `qwen-token-plan`、`qwen-token-plan-cn`、`qwen-token-plan-individual`、`qwen-token-plan-individual-cn` | pi-ai 内置四档（个人/团队 × 国际/国内），「千问都要支持」所以保留；本批没有这类 key，**不真机验收** |
| 智谱 GLM | `zai`、`zai-coding-cn` | 按 pi-ai 目录原样列出 |
| 月之暗面 Kimi | `moonshotai`、`moonshotai-cn` | |
| MiniMax | `minimax`、`minimax-cn` | |
| 字节豆包 | 没有内置 → 自定义厂商（OpenAI 兼容，火山方舟） | URL / 模型 id 以控制台为准 |
| 小米 | `xiaomi`、`xiaomi-token-plan-cn`、`xiaomi-token-plan-ams`、`xiaomi-token-plan-sgp` | 按 pi-ai 目录原样列出 |

- 国外厂商 OpenAI / Anthropic / Google 原在 12-22 的目标里；用户同日澄清「目前只考虑国内、验证也只验证国内、国外可能暂时不验证」→ **本批不列入实现范围，也不验收**；以后要加回只需在同一张表加对应 pi-ai 工厂。
- 以上都是「有 API key 就能用的入口」。不做浏览器登录式的 OAuth 订阅、GitHub Copilot、Bedrock/Vertex/Azure 等云平台认证。
- **代理/网络是用户自己的环境**（用户 2026-12-22 定）：应用不提供代理设置，也不因此少做厂商。
- 用 pi-ai 的**单个 provider 工厂**（`@earendil-works/pi-ai/providers/<id>`），不用一次导入全部（那个入口会把全部目录都带进来）。
- 每个 provider 的**对话模型目录**来自 pi-ai（`models.getModels(providerId)`，只取对话模型，不含图像生成/分类模型）；界面分组标签用 pi-ai 的 provider 名或我们的一张中文显示名表。
- **验收边界**：本批只做国内。真机至少做百炼千问（用户已有）和 DeepSeek（若 `.env` 有 key）；其它国内厂商有 key 就逐个试，没有 key 的只能记「接入走 pi-ai 目录，未真机验证」——不能写成实测通过。

### 3.2 自定义厂商（第一版）

只支持 **OpenAI Chat Completions 协议**的兼容端点（`baseUrl` 指向 `/v1` 这类地址）：

- 必填：显示名、Base URL、至少一个模型；API key 可选（本地 Ollama/vLLM 这类不需要 key 的端点要能用）。
- 每个模型填：模型 id、显示名（可空，默认用 id）、上下文窗口（contextWindow，单位 token）、最大输出（maxTokens，单位 token）。
- 第一版不暴露思考档位、图片输入、价格等高级字段；模型默认按「纯文本、不主动要求思考」处理。将来要加，就在这个模型记录上扩字段。
- 自定义 provider 的 id 由服务端生成（不能和内置 id 撞名），显示名只用于界面。
- **千问/百炼的实际入口**：新增自定义厂商时给一个预设「阿里云百炼（通义千问）」——预填显示名和 Base URL 起点（`https://dashscope.aliyuncs.com/compatible-mode/v1`；提示以控制台为准，可改成业务空间专属/地域地址），API key、模型 id、contextWindow、maxTokens 由用户填。pi-ai 没有百炼内置目录，不能凭记忆写死模型名单。
- 这套结构对豆包/火山方舟、one-api、Ollama、vLLM 等都一样；用户把它们当「自定义厂商」填。

### 3.3 界面

- **模型配置页**：复用现有配置弹框（左下角「⚙ 配置」），新增「模型」tab；不是新开一个顶级路由。与 C7「总设置页」的关系：C7 以后可以把这一页收进去，本次不等 C7。
- **输入框下方的模型选择器**：放在 composer 的工具栏里（现有审批模式下拉那一行），显示当前模型；点开按厂商分组选。每个会话记住自己的模型；同一个会话允许中途切换，下一条消息生效。运行中不可切。
- **默认模型**：在模型配置页里设一个；没有显式选过模型的会话使用它。`MOCK_MODE=true`（离线教学模式）保持原 MockModel，不显示外部的模型列表。
- **视觉形态**（间距、颜色、弹层样式）不在这里定：按项目硬规则，动 `app/` 前先出静态 HTML demo 给用户确认。

### 3.4 本批不做（以后慢慢完善）

用户 2026-12-22：下面这些先接受，以后慢慢完善。

- **配置新建/保存时的验证**（原拟的「验证」按钮）：本版本暂不做；以后做应当在新建/保存配置时验证，而不是只做一个事后按钮。`StreamOptions.maxTokens` 已确认存在，届时可用小输出上限。
- **代理设置**：不做——网络/代理由用户自己的环境负责。
- **国外厂商**（OpenAI / Anthropic / Google）：本批暂缓，不列实现与验收。
- OAuth 登录式订阅、云平台认证（Vertex / Bedrock / Azure / Copilot 等）。
- 图片输入（C12 多模态）、图片生成、分类模型、embedding。
- 自动向厂商拉取模型清单、自动重试/降级、价格显示、模型级启用开关。
- 推理档位（thinking level）的界面选择、自定义端点的思考兼容开关。
- 删除或重写现有 `DeepSeekModel`；保留它当「没有新配置时的旧路径」。

## 四、详细设计

### 4.1 分层与不变式

```
模型配置弹框（GET/PUT 配置）
        ↓
模型配置层 lib/models/         读 models.json + 凭据文件
        ↓
解析器 selectModelForSession   会话选过的 → 默认模型 → 旧 env 兜底
        ↓
TeachingModel（两种实现）
   ├─ PiAiModel       → pi-ai 的 Models.stream → 各家接口
   └─ 旧 MockModel / DeepSeekModel（仅旧路径）
        ↓
runAgentLoop / 工具 / 审批 / 轨迹（不改）
```

**不变量**：

1. `runAgentLoop` 不认识 provider（模型服务厂商）；它只看见 `TeachingModel` 和 `AssistantMessage`。本轮**不需要改 `lib/agent/index.ts`**（红线文件）；若实现中真需要动它，按红线流程停下来对照 pi 再问用户。
2. 配置的真相是数据根里的文件（默认 `~/.statve`，`STATVE_HOME` 可改）——和 MCP 配置同一条原则；界面不持有唯一状态，写完重新读。
3. 任何一层都不把 API key 放进前端响应、日志、轨迹或错误消息。GET 只返回 `hasKey`（有没有）和来源（我们存的 / 环境变量 / 没有），不返回 key。
4. 找不到 / 坏配置要明说，**不静默换成另一家模型**。
5. pi-ai 的类型、事件只在 `PiAiModel` 适配器里出现；`lib/types.ts` 和引擎不 import pi-ai。

### 4.2 旧路径（向后兼容）

现有 `lib/selectModel.ts`（Mock / DeepSeekModel）与 `.env.local` 的 `DEEPSEEK_API_KEY` / `AI_PROVIDER` / `MOCK_MODE` 保留：

1. `MOCK_MODE=true` → 照旧用 `MockModel`。
2. 存在 `models.json` 且选了有效默认模型 / 会话选过模型 → 新路径。
3. 否则（还没有 `models.json`）→ 走旧 `selectModel()`：有 `DEEPSEEK_API_KEY` 就用旧 DeepSeekModel；缺 key 仍给原来那句错误。
4. `models.json` **存在但坏了**（JSON 不合法 / 形状不对）→ 报错，不回退旧路径。

`selectModelSafe` 目前被 chat、command、request 等路由调用；全部改为「按会话解析」，不能再无条件用全局模型。旧 `DeepSeekModel` 不在新路径里用了；新目录里 DeepSeek 用 pi-ai 的 `deepseek` provider（同一 `.env` 的 `DEEPSEEK_API_KEY` 仍能被 pi-ai 读到）。

### 4.3 配置数据形状（草案）

**非秘密：`<数据根>/models.json`**（字段名实现时可按此落地）

```json
{
  "defaultModel": {
    "provider": "custom-bailian",
    "model": "qwen4-max"
  },
  "customProviders": {
    "custom-bailian": {
      "name": "阿里云百炼",
      "baseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1",
      "models": [
        {
          "id": "qwen4-max",
          "name": "Qwen4 Max",
          "contextWindow": 1000000,
          "maxTokens": 65536
        }
      ]
    }
  }
}
```

- 上面是示意值：百炼的实际 Base URL 以控制台为准（地域/业务空间地址，API key 也要匹配地域），模型 id、上下文窗口、最大输出以百炼控制台的模型说明为准；不要拿这份示例当事实写入代码。
- `defaultModel` 可以没有（新用户还没配）；有就必须指向一个当前可用的 `provider` + `model`。
- `customProviders` 只放用户自定义的厂商；键是服务端生成的 `custom-...` id。内置厂商的 id 不能与它重名。
- 自定义模型校验：id 非空且同一 provider 内不重复；`contextWindow` / `maxTokens` 是正整数；`baseUrl` 只收 `http:` / `https:`；显示名非空。错误写在文件/接口问题的位置，不静默纠正。

**秘密：`<数据根>/model-auth.json`**（和上面分开，便于不把 key 混进普通配置；文件名在实现时可只落一处）

```json
{
  "custom-bailian": { "type": "api_key", "key": "..." },
  "qwen-token-plan-individual-cn": { "type": "api_key", "key": "sk-sp-..." }
}
```

- 写成 pi-ai 的 `CredentialStore`（凭据存储接口）形状：一个 provider 一条 `api_key` 记录。`createModels({ credentials })` 传入我们的文件存储类，pi-ai 自己按 provider 查；我们**不**在每个调用点手动挑 key。
- 没有存过 key 时，pi-ai 仍会按它原本的规则查环境变量（例如 `DEEPSEEK_API_KEY`、`QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY`）；配置页读到的状态可能是「环境变量配置」。存过 key 的 provider，以存的为准（pi-ai 的规则：存储凭据压过环境变量）。百炼走自定义 provider，key 存在 `custom-bailian` 名下。
- 写文件用同目录临时文件 + rename（原子写，文件不会只写一半）；读每次从磁盘拿，不缓存视图。写请求带 `apiKey` 才更新，省略表示「保留原 key」；明确清除走 `clearApiKey: true`。

### 4.4 模型目录与选择解析

1. **内置目录**用一个静态表：`vendor`（给界面分组）、`providerId`、中文显示名、pi-ai 工厂 import。新增厂商=在表里加一行，不改别的。
2. 启动/每次读配置时构建一个 `Models` 集合：注册表里全部内置工厂 + 配置里的自定义 provider（`createProvider`，`openai-completions`）。自定义模型转成 pi-ai 的 `Model`：`reasoning:false`、`input:["text"]`、`cost` 全 0、`contextWindow` / `maxTokens` 取用户填的值。
3. **可用模型** = 内置目录里认证解析成功的 provider 的对话模型 + 已配置的自定义 provider 的模型。凭据/环境变量判定走同一套 pi-ai 解析，前端不自己猜。不可用的内置 provider 仍在配置页列出（能填 key），但不进输入框选择器。
4. **有效模型的优先级**：
   - `MOCK_MODE` → Mock；
   - 会话日志里最新一条 `model` 条目；
   - `models.json` 的 `defaultModel`；
   - 没有 `models.json` → 旧 `selectModel()`（DeepSeek env）。
5. **会话模型落盘**：`SessionEntry` 新增
   ```ts
   | { type: "model"; id: string; timestamp: string; provider: string; model: string }
   ```
   追加写（和 `todo` 同为先例），读时取最新一条；不重写会话头。第一次 run 时若会话没有 `model` 条目，就把这次用的模型写进去（钉住），以后改默认不影响已有会话。UI 切模型也追加一条。选择前校验模型可用；运行中的会话拒绝改（409）。
6. **模型描述**（传给 pipeline 的元数据）：`{ label, providerId, modelId, contextWindow, maxTokens }`。中文名显示用 provider 的界面名 + 模型名。
7. `lib/selectModel.ts` 的旧返回形状不再适合新调用方：新 resolver（放在 `lib/models/`）返回 `{ model: TeachingModel, info: ModelInfo }`；chat / command / request 等调用点按会话取。

### 4.5 pi-ai 适配器（`PiAiModel implements TeachingModel`）

只在 `lib/models/pi-ai-model/` 这类模块里 import pi-ai。`complete(input)`：

```
我们的 CompleteInput（systemPrompt / messages / tools / signal / 回调）
  → 转成 pi-ai 的 Context（消息、工具 JSON Schema、systemPrompt）
  → models.stream(model, context, { signal })
  → 消费流：text_delta → onDelta；thinking_delta → onReasoningDelta
  → 把最终 AssistantMessage 转回我们的 AssistantMessage
```

必须对上的点：

- **流式事件**：`text_delta` / `thinking_delta` 分别喂两个现有回调；`reasoning_update.contentIndex` 可以来自 pi-ai 的 `contentIndex`（现有前端 `run-fold` 已经按位置处理，不只认 0）。
- **内容块**：pi-ai 的 `text` → 我们的 `TextContent`；`thinking` → `ReasoningContent`；`toolCall` → `ToolCallContent`（参数解析/校验由 pi-ai 做，坏参数要报错，不能当成功）。
- **结束原因**：`stop` → `stop`；`toolUse` → `toolUse`；`error` → `error`；`aborted` → `aborted`；`length`（输出到上限）→ 我们的联合类型要新增并如实记录，不能伪装成正常 `stop`。`pending` / `deferred` 不应出现在最终结果里，出现就按 error 处理。UI/统计里目前没按 `length` 分支的地方要确认默认分支安全。
- **用量**：pi-ai `usage.input/output/totalTokens` → 我们的同名字段；`cacheRead` → `cachedInput`（没有报告就不要写 0）。不引入价格/费用字段。
- **错误/取消**：和现有 DeepSeekModel 的契约一致——请求级错误/中止**不抛异常**，返回 `stopReason: "error" | "aborted"` 的 `AssistantMessage`，`errorMessage` 是给人看的话（脱敏，不带 key）。只有适配器自己代码 bug 才抛。
- **历史转换**：`notice` 不发给模型；`compactionSummary` 按现有 `DeepseekModel` 的做法转成给模型看的文本（不能丢这个语义）；`user` / `assistant` / `toolResult` 保留角色、工具调用 id 与 isError。**没有对应 provider 的旧消息**按普通文本/工具消息送给新模型，不假设有签名。

### 4.6 回放元数据与跨厂商交接（最容易漏的公共契约）

**已核实：pi-ai 自己会处理跨厂商交接。** 安装产物的 README「Cross-Provider Handoffs」和 `dist/api/transform-messages.js` 写明/实现：

- 同 `provider + api + model` 的助手消息保留思考块、签名和工具调用；
- 换模型时丢掉思考块、剥掉 `thoughtSignature`（工具签名字段），正文与工具调用保留；
- 跨厂商工具调用 id 会按目标要求归一化；缺失的 toolResult 会补一条合成的空结果；
- 这些转换在 `Models.stream` / `complete` 进入各协议实现时自动做。

所以**不自己再写一套「来源匹配就删」的判断**（之前草案里的这个思路作废）。我们仍必须把 pi-ai 判断同源所需的信息保存好、能还原：

- pi-ai 的助手消息里带着厂商要的隐藏字段，例如 `thinkingSignature`、`textSignature`、`thoughtSignature`、`responseId`；按内容块对齐保存各块的厂商字段，消息级保存响应级字段。给我们的 `AssistantMessage` 加**可选的、对引擎不透明的回放字段**（JSON 可序列化）；设计参考 DSH 的 `replayState`，但由 `PiAiModel` 解释，不要求引擎知道结构。
- `AssistantMessage.origin` 现在只有 `{ baseUrl, model }`；给 `origin` 增补可选的 `provider`、`api`，并把消息的 `provider + api + model` 还原到交给 pi-ai 的 AssistantMessage 上——pi-ai 靠这三个字段判断「同源」。不改旧字段语义（旧 DeepSeek 记录仍按 `{baseUrl, model}` 被识别）。
- 历史转换时把每条助手消息按原样还原（含签名）；同源还是换源的处置由 pi-ai 的 `transformMessages` 完成。我们**不要**再把它们清零，否则 pi-ai 也带不回去。
- 存储层自动存取 JSON，不需要 UI 展示；测试要过真实会话文件往返，并在固定版本下确认「同源继续带思考签名、换模型思考块被丢弃、正文/工具调用保留」。
- 会话压缩摘要不包含思考/回放字段（沿用现有 `serializeConversation` 跳过 reasoning 的规则）。

### 4.7 上下文与压缩按当前模型算

现在 `computeContextPressure`（上下文占用）和 `maybeCompact`（自动压缩）读的是全局 `config.provider.contextWindow`；模型可选之后必须按**本次解析出的模型**算：

- `maybeCompact` 增加窗口/预留参数（对象参数，不堆位置参数）；预留在本批仍用现有全局 `config.provider.reserveTokens`（先不自创每模型一套阈值），窗口取 `info.contextWindow`。
- `computeContextPressure` 增加 `contextWindow` 参数，路由和 done 帧都传当前会话模型的值；历史接口（GET）也按会话的有效模型算，而不是启动时的 env。
- `runHub.start` / `run` 帧 / request 视图里的模型标签换成当前模型（provider + model 名），不再写死 `config.provider`。
- 所有 `selectModelSafe()` 调用点（chat / command / request 等）逐一改成按会话解析；后台仓库汇总摘要也用默认模型或旧路径，不能引用一个已删除的全局字段。

### 4.8 页面与接口（功能契约，不是视觉稿）

**模型配置页**（配置弹框的「模型」tab）：

- 顶部：默认模型选择（列出当前可用模型）；没有可用模型时给出明确引导。
- 内置厂商：按「本批厂商」表分组列出（百炼走下面的自定义厂商预设）；每项显示名称、是否已配置、API key 输入框（不回显原 key）。保存后下一请求即可用，无需重启；清除 key 要能表示出来。
- 自定义厂商：列表 + 新增/编辑/删除；表单字段见「自定义厂商（第一版）」；「新增自定义厂商」带「阿里云百炼（通义千问）」预设；保存前服务端校验；删除要确认，并说清「引用它的会话会报不可用」。
- 错误显示在对应行/表单里，不用系统 alert；写失败不改原文件。
- 每次打开重新读文件（沿用配置弹框「视图不缓存」）。

**输入框模型选择器**：

- 位置：输入框下方工具条（和审批模式同一行）；显示当前模型名。
- 数据：来自可用模型列表，按厂商分组；会话当前选择从会话数据读。
- 行为：选一个 → 写会话 `model` 条目并立即反映在界面；下一条消息用新模型。run 进行中禁用（服务端也拒绝改）。保存配置后模型列表要跟着刷新（配置弹框关闭回调或重新取数，不能只在页面首次加载时取一次）。
- 当前选中模型已不可用（删了 provider/key 或模型从目录消失）→ 显式提示「当前模型不可用，请重选/去配置」，发送时 400，**不静默改用默认**。
- 无可用模型/正在用旧 env 兼容路径时，选择器如实显示（旧路径下显示已有模型或引导去配置），不伪造选项。
- 无障碍：选择器要能键盘操作；不靠只有颜色表达状态。

**接口草案（名字可在实现时微调，语义不变）**：

| 方法与路径 | 用途 |
|---|---|
| `GET /api/config/models` | 配置页读取：厂商目录、密钥是否已配置（绝不带 key）、自定义厂商、默认模型、文件问题 |
| `PUT /api/config/models/provider` | 保存/更新内置 provider 的 key，或新增/编辑自定义 provider；校验失败 400，原文件不动 |
| `DELETE /api/config/models/provider` | 清除自定义 provider 或内置 provider 的存储 key |
| `PUT /api/config/models/default` | 设置默认模型（校验它可用） |
| `GET /api/models?sessionId=…` | 输入框选择器读取：可用模型列表 + 该会话当前有效选择 |
| `POST /api/chat/model` | `{sessionId, provider, model}`：校验、追加会话 `model` 条目；run 进行中 409 |
| `POST /api/chat` | 不变：仍接收 text/sessionId；服务端按会话的有效模型运行 |

写操作逻辑放 lib 的纯函数/存储模块，路由只做解析、校验和状态码（沿用项目现有风格）；一切写入都要经过同一份校验。

### 4.9 影响面清单（初版，2026-12-22 盘）

> 依据：对当前代码里 `config.provider`、`selectModelSafe`/`selectModel`、`modelSecrets`、`SessionEntry` 的调用点逐一 grep。**这是落点清单，不是最终行数估算；实施时以再次 grep 为准。**

| 区域 | 当前落点 | 会改什么 |
|---|---|---|
| 依赖与构建 | `package.json` + lockfile（必要时 Next 配置） | 用户已装 `@earendil-works/pi-ai` `^1.11.0`（未提交）；验证 Next 服务端路由/Vitest 下的打包与外部依赖 |
| 新增模型层 | 新建 `lib/models/` 系列模块（配置、目录、registry/resolver、`pi-ai-model`） | 配置读写、内置/自定义目录、按会话解析、`PiAiModel` 适配器；验证逻辑本批不做 |
| 共享协议 | `lib/types.ts` | `AssistantMessage` 加可选回放字段；`origin` 增补 provider/api；`stopReason` 加 `length`；`SessionEntry` 加 `model` 条目 |
| 会话存取 | `lib/session/store/`、`lib/session/read/`（含 page/readouts 等读入口） | 新 `model` 条目的追加与读取；确认历史分页、显示投影不会把新条目当消息；旧会话文件可读 |
| 模型选择 | `lib/selectModel.ts`、`app/api/chat/_pipeline/model.ts` | 保留旧 Mock/DeepSeek 兼容；新 resolver 按会话语义返回 `TeachingModel + ModelInfo` |
| 聊天流水线 | `app/api/chat/route.ts`、`app/api/chat/_pipeline/index.ts`、`compact.ts`、`context/index.ts`、`request-view/index.ts` | 解析当前模型；run 的开始/结束/标签用它；上下文占用与压缩阈值按模型窗口；runPipeline 传 ModelInfo；tool/审批/引擎不变 |
| 其它命中全局模型的 API | `app/api/chat/command/route.ts`（/compact 用模型）、`app/api/request/route.ts`、`app/api/chat/readouts/route.ts`、`app/api/repos/_lib/summarize/index.ts` | 改成按会话模型或默认模型；不再写死 `config.provider`；后台仓库摘要保持可用 |
| 新增接口 | 新建 `app/api/config/models*`、`app/api/models`、`app/api/chat/model` | 配置增删改查、key 脱敏、默认模型、选择器数据、会话切模型；验证 API 本批不做 |
| 配置 UI | `app/components/config-dialog/index.tsx`（现有 tab 列表）、`app/services/config/`、新建模型页组件目录 | 加「模型」tab：内置厂商/key、默认模型、自定义厂商表单（含百炼预设）；`getConfig`/服务层类型加模型数据；保持弹框 500 行/组件拆分规则 |
| 输入框 UI | `app/components/composer/index.tsx`（加选择器/回调）、`app/page.tsx`（接线 + 配置关闭后刷新）、新建选择器组件、`app/lib/use-agent-run.ts`/`run-store` 相关状态读取 | 显示当前模型、按会话保存/切换、运行中禁用、不可用提示；不能重挂 textarea、不能破坏 C57 的 composer 约束；图标若新增走 `ui/icons` |
| 测试 | 现有涉及上述调用点/类型的单测 + 新模块的 `index.test.ts` | 旧测要随新调用点更新（不是只加新测）；补配置/目录/适配器/解析/上下文/API 单测；真机验收见本文件「验收」 |

**明确不动**：`lib/agent/index.ts`（红线自检必过）、工具实现与注册（`lib/tools/`）、审批流水线、`beforeToolCall`、tool 事件/轨迹事件形状、旧 `lib/deepseekModel/` 适配器（旧路径兼容）、`web_search`（仍是单独配置的 DeepSeek 搜索端点，不能跟主模型切）、会话历史旧格式（只做向后兼容的加法）。

**未核实、到实施时先查的点**：

- pi-ai 1.11 在 Next.js 服务端路由的导入/打包是否要 `serverExternalPackages` 之类的配置；已装依赖后第一时间实测。
- `stopReason` 加 `length` 后，`app/lib/transcript` 等现有对结局的映射是否需要显式改（要补一个测试钉住默认行为，不能静默丢掉信息）。
- 以内容块对齐的回放元数据在现有消息消费方（会话 JSONL、压缩、导出、轨迹）是否都原样保留；至少要有存读往返测试。
- 旧 `DeepSeekModel` 留下的消息没有 pi-ai 的 `provider` / `api` 字段，重建为 pi-ai AssistantMessage 时怎么填要定（建议不假定有签名、按外来消息处理），不能把旧思考正文当新模型的思考回放。

**规模判断**：这是一次跨多个公共路径的改动，不是「只加一个适配器」。涉及依赖、共享类型/会话格式、模型层、聊天流水线、配置 API、两处 UI；建议约 4–6 个提交（见「提交切分」）。**具体行数、工期还没估，等第 1 步技术探路和第 2 步配置层落地后再按实测报。**

## 五、实施步骤（草案）

> 顺序原则：先证明第三方库在我们环境里能跑 → 再做纯逻辑/适配器 → 再接运行时 → 再做 API → **UI 静态 demo 过关** → 最后做界面。
> 每一步都先写/改同目录单测，再写实现；做完先自测并展示改动与「为什么」，用户确认后才提交（本清单不是自动提交授权）。不把多个步骤说成一个「小改动」。

### 5.0 开工前置（未做）

1. 用户确认本详案。
2. 用 `scripts/plan-move.mjs C25 --to doing --write` 把 C25 从 7.3.2 搬到 7.3.1，确认 `check-plan` 通过。
3. 从 `main` 拉一条新分支（名称按这一批主题取，如 `feat/c25-multi-model`）。
4. ⚠️ 当前工作树有前几轮计划文档的未提交改动，还有别会话留下的未跟踪文件（C117/C119/C2 等）。开工前要先把它们和 C25 的改动分清：**C25 的提交不得顺手吞进别人的文件**；PLAN.md 同一个文件里的别项改动也不能被一并带进 C25 的功能提交。处理办法开工时单独和用户确认。

### 5.1 第 1 步：pi-ai 技术探路（部分已完成）

- 用户已装 `@earendil-works/pi-ai` `^1.11.0`（`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`）。
- **已做**：在 Node 里直接 import 包；用 `qwenTokenPlanIndividualCnProvider()` 建 `Models` 并读出 13 个模型（见「依据」）。
- **还差**：在服务端 Vitest 下用 pi-ai 的 faux provider（假模型）跑通流式事件、最终消息、工具调用、思考块；确认 `tsc --noEmit`；确认 Next.js 路由 import 的打包/外部依赖是否要配置（例如 `serverExternalPackages`）。**这一条仍未知，先实测**。
- 这一步不接页面、不改业务。若库在 Next/Vitest 下过不了，先停下来解决或重新评估方案，不带着未知硬写。

### 5.2 第 2 步：配置存储 + 模型目录（纯逻辑）

- `lib/models/` 下先做配置读写：`models.json`（默认模型、自定义厂商/模型）+ `model-auth.json`（凭据，文件存储实现 pi-ai 的 `CredentialStore` 接口）；原子写、坏文件不静默纠正、读接口只给 `hasKey`。
- 内置厂商白名单表（「本批厂商」表的 pi-ai 工厂行：vendor、providerId、显示名、pi-ai 工厂）；只注册名单里的工厂，构建目录查询（只取对话模型）。
- 自定义厂商 → pi-ai `createProvider` + `openai-completions` 模型（contextWindow/maxTokens 必填；key 可空）。
- 对应验收单测 A1、A2。**不接 UI、不接聊天路由**。

### 5.3 第 3 步：`PiAiModel` 适配器 + 共享消息类型

- `lib/types.ts`：给 `AssistantMessage` 加可选的回放元数据字段、`origin` 增补 provider/api、`stopReason` 加 `length`；检查所有读写消息的现有消费者（transcript / run-fold / trace-steps / summarize 等）对新增可选字段和 `length` 的默认分支。
- 写 `PiAiModel implements TeachingModel`：我们的 `AgentMessage[]`/工具 → pi-ai Context；stream 事件 → `onDelta`/`onReasoningDelta`；最终消息 → 我们的 `AssistantMessage`；usage、stopReason、工具调用、错误/中止、历史里的 notice 和 compactionSummary 都按「pi-ai 适配器」做。
- 回放元数据按「回放元数据与跨厂商交接」做：存/还原助手消息的 `provider + api + model` 与块级签名等（JSONL 真正存读往返）；**跨厂商的丢弃/保留交给 pi-ai 的 `transformMessages`，不自己再写一套**。
- 用 pi-ai faux/假流写单测（A3）。这一步可以没有 chat 路由接入，单测直接打适配器。

### 5.4 第 4 步：按会话解析模型 + 接进运行时 + 会话「model」条目

- 实现模型目录/registry/resolver：会话记录 → 默认模型 → 旧 env 的优先级；MOCK 与旧 DeepSeek 兼容路径保留（「旧路径」「模型目录与选择解析」）。
- `SessionEntry` 加 `model` 条目；首次 run 钉住模型；`POST /api/chat/model` 切模型（运行中拒绝）。
- 把 chat / command / request 里的 `selectModelSafe()` 逐个改成按会话解析；`maybeCompact`、`computeContextPressure`、`runHub`/请求视图的 model 标签按当前模型；`GET /api/models` 给选择器数据。
- 对应验收单测 A4–A6 中模型解析/会话/上下文部分；此时后端已经能通过接口完成「换模型、用新模型跑一轮」。

### 5.5 第 5 步：配置 API

- 配置页路由：`GET /api/config/models`、`PUT/DELETE /api/config/models/provider`、`PUT /api/config/models/default`；校验、写文件、错误状态码，key 不回显（「页面与接口」的接口表）。
- 单测：校验失败不改原文件、key 脱敏、增删改查与默认模型校验。
- **配置验证 API / 验证按钮本批不做**（用户 2026-12-22：放到以后、在新建/保存配置时做）。

### 5.6 第 6 步：UI 静态 demo（过不了这一步不写 `app/`）

- 先 `skill(frontend-design)`，再读已有设计输入（`app/globals.css` 的 token、同族组件、配置弹框既有决定）。
- 产出一个能独立打开的 `workspace/prototype-<主题>.html`：**配置弹框「模型」tab（含 key 输入、默认模型、自定义厂商表单与百炼预设）+ 输入框下方模型选择器**；要有改前 vs 改后对比、真实文案。
- 用户看后明确说「可以」才进入下一步。视觉细节（颜色/间距/弹出层）以用户确认的原型为准，不在本文档里先定。

### 5.7 第 7 步：写界面

- 配置弹框加「模型」tab（组件按规定拆独立目录，不把现有弹框堆过 500 行）：展示「本批厂商」名单、key 保存/清除（不回显）、默认模型、自定义厂商新增/编辑/删除（含百炼预设）；每次打开重新 GET，写完重取。
- composer 的输入框下方工具条加模型选择器：读 `/api/models?sessionId=`，按厂商分组、键盘可操作、显示当前模型；切换写会话并立即更新；运行中禁用；配置弹框关闭后刷新列表；当前模型不可用时显式提示、发送时 400，不静默回退。
- 沿用现有样式 token/组件；图标走 `ui/icons`；动效只用 CSS 或现有 motion 开关；不要把 textarea 重挂/在 run 时卸载 composer（现有 C57 硬约束）。
- 前端无单测的部分按现有习惯补；有单测的放同目录 `index.tsx/index.test.tsx`。

### 5.8 第 8 步：全量验收 + 收尾

- 跑 `tsc --noEmit`、`pnpm lint`、`pnpm test`；确认 `git diff --name-only` 没有 `lib/agent/index.ts`。
- 真机按验收 B8–B14 逐条（只做国内）：百炼千问（配置→选择→真实对话/工具调用→刷新/重启保持）、自定义厂商（含删掉后的失败）、会话 A/B 不串、会话中途切换、旧 DeepSeek/MOCK 不倒退、上下文读数按所选模型窗口。
- 其它厂商没有 key 的，在文档里标「未真机验证」，不假装测过。
- 更新 C25 详案的落地补记/实测与终态；写周过程日志（带功能名 + commit hash）；把 C25 从 7.3.1 搬到 7.3.7（用 `plan-move`，不手工复制）；`check-plan` 通过。

### 5.9 提交切分（建议，不是预先授权）

为便于讲清楚、也便于单独 revert，建议按可读性切成约 4–6 个提交：①依赖 + 适配器/类型；②模型配置与目录；③按会话解析 + 运行时接入；④配置 API；⑤UI（静态 demo 通过之后）；⑥文档/过程日志。每批提交前照旧先展示文件清单+关键改动+为什么，得到用户明确确认再 commit；`push` 另行等用户说「推」。

## 六、验收

> 做完全部条目才算完成；没真机验证的厂商必须如实写「未真机验证」。

**A. 单测（与实现同目录，node 环境）**

1. **配置读写**：缺文件、坏 JSON、未知字段、`defaultModel` 指向不存在模型；写入用临时文件 + rename；API key 文件与 models 文件分离；读接口/错误不含 key；`clearApiKey` 后状态为未配置。
2. **内置目录**：「本批厂商」表里每个条目都有对应路径（Qwen Token Plan 四个入口、小米四个入口特别点；百炼走自定义预设）；只列出对话模型；自定义 provider 只认 OpenAI Chat Completions；自定义模型缺 contextWindow/maxTokens、重复 id、非 http(s) baseUrl 都被拒绝。
3. **`PiAiModel` 适配器**（用 pi-ai 的 faux provider 或假流，不打真网）：
   - 文本/思考增量分别走 `onDelta` / `onReasoningDelta`（contentIndex 正确）；
   - 最终内容块、usage、toolUse/stop/error/aborted/length 都映射正确；
   - 错误和中止返回受控 AssistantMessage，不抛；
   - 请求工具与历史消息转换正确；notice 不被发送；compactionSummary 的语义与旧路径一致；
   - 回放元数据：JSONL 存读往返一致；按 pi-ai 的「跨厂商交接」规则——同 `provider + api + model` 继续带思考/签名，换模型丢思考块、剥 `thoughtSignature`，正文/工具调用保留；工具调用 id 归一化和补空 toolResult 由 pi-ai 负责。
4. **模型解析**：会话 `model` 条目 → 默认模型 → 旧 env 的优先级；第一次 run 钉住模型；无效/不可用模型明确报错；MOCK 路径仍有效；没有 `models.json` 时旧 DeepSeek 路径仍工作。
5. **上下文/压缩**：同一个会话换用不同 contextWindow 的模型，`computeContextPressure` 和 `maybeCompact` 的触发阈值跟着变（用小窗口假 provider 直接测阈值，不调真网）。
6. **API**：配置变更校验/状态码；会话模型写入与 409；`GET /api/models` 只返回可用模型；不返回 key。验证 API 本批不做，不写测试也不用假接口。
7. `tsc --noEmit`、`pnpm lint`、`pnpm test` 全绿；`git diff --name-only` 无 `lib/agent/index.ts`（红线自检）。

**B. 真机（用户可见）**

8. **百炼千问真实验收**：在模型配置页通过「阿里云百炼（通义千问）」预设新增自定义厂商，填入用户的百炼 API key、对应的 OpenAI 兼容 Base URL（按百炼控制台/地域）、一个所购百炼模型的 id 及其 contextWindow/maxTokens → 出现在选择器 → 在输入框下方选中 → 发消息得到流式回答；至少一次带工具调用的多轮回答；刷新页面后模型选择还在；重启 dev server 后配置还在。Qwen Token Plan 四档在本批没有 key，不真机验收；以后有 key 再补。
9. **自定义厂商**：添加一个 OpenAI 兼容端点（名称、baseURL、key、至少一个模型），设置上下文窗口/最大输出 → 选择器中能选、能对话；删除后该模型从选择器消失；向已删除的模型发送得到明确错误，不会做任意回退。
10. **配置页**：保存/清除内置厂商 key、设置默认模型、新增/编辑/删除自定义厂商；key 不在网络响应里回显；写失败有行内错误；不用重启即可生效。
11. **选择器**：按厂商分组；会话 A 选 A 模型、会话 B 选 B 模型互不串；中途切换下一条生效；运行中不可改；刷新后保持；默认模型只在没选过时生效。
12. **旧路径不倒退**：不配置新模型时，原 `.env.local` 的 DeepSeek / MOCK 模式照常工作；原单测全绿。
13. **上下文读数**：换用不同窗口的模型后，输入框上方上下文占用圆环/压缩触发按该模型窗口算。
14. **UI 形态**：动 `app/` 前产出静态 demo（含改前 vs 改后、真实文案）给用户确认；用户说「可以」后才写进 `app/`。AI 默认不截图自测（用户要求除外）。

## 七、⚠️ 缺什么才能定案

- **用户对这份详细设计/验收的确认**。审完前不搬进 `7.3.1 当前在做`、不拉分支、不装包。
- 用户已确认是**百炼 token**；验收时还需要用户从百炼控制台拿来对应的 API key、地域/业务空间的 Base URL、模型 id/窗口（不贴 key 到仓库）——这是操作输入，不是设计阻塞。
- 各国内厂商的真实 API key 是否可用——决定哪些厂商能做真机验证；没有的只能记「未真机验证」。国外厂商不本批验收。
- 静态 demo 的确认（进入 UI 实现前）。
- 实现时需先核实：pi-ai 1.11 在 Next.js 服务端路由里的导入/打包是否需要 `serverExternalPackages` 一类的配置（Node 直接 import 已通过，Next/Vitest 尚未验证）；`stopReason` 加 `length` 后现有 UI/统计对默认分支的处理；旧 DeepSeekModel 消息缺少 `provider/api` 时如何还原为 pi-ai 消息。
