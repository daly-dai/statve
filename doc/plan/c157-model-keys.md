# C157 · 模型密钥：掩码回显 + 移除环境变量来源

> 状态见 `PLAN.md`（状态 = 那一行住在哪一节，这里不写）。
> 依据：2026-12-29 Owner 报「模型编辑时密钥没有回显」+ 同日的需求澄清问答；代码实读（2026-12-29）；删除相关参考项目对照见 C158 详案。
> ⚠️ 最终落地与验收终态见「六、实施补记与终态（2026-12-30）」；与早期设计不一致的地方以该节为准。

## 一、需求（池子行原文）

**模型密钥的回显与来源收口**：① 编辑模型时密钥只回显掩码尾号（只显示末 4 位，不足 8 位全遮；完整 key 永不发到页面），内置厂商编辑保存不再强制重填 key（留空=保留）；② 移除环境变量里的模型密钥来源——模型配置判定、旧版单模型 env 模式、web_search 的 DEEPSEEK_API_KEY 三处全部改掉；web_search 改为复用「配置 → 模型」里保存的 DeepSeek key

## 二、依据

### 2.1 Owner 的拍板（2026-12-29，逐条）

| 问题 | 回答 |
|---|---|
| 密钥回显到什么程度？ | **只显示掩码尾号**（打码后的样子，只露最后 4 位）；完整 key 不发给页面，也不做「点眼睛看完整 key」 |
| 环境变量里的 key 怎么办？ | **彻底移除**；随后确认三处全部移除：模型配置判定、旧版单模型 env 模式、web_search 的 `DEEPSEEK_API_KEY` |
| web_search 的 key 从哪来？ | 先追问「web_search 一定要 key 吗、是只有 DeepSeek 需要吗」→ 答复：**要，且固定是 DeepSeek 的 key，和聊天用哪家无关**；最后定：**复用「配置 → 模型」里保存的 DeepSeek key** |
| 编辑内置厂商还强制重填 key 吗？ | 不再强制：**留空 = 保留原 key**（否则删模型还得重打 key） |

### 2.2 代码实读：环境变量里的密钥今天从哪进来（每条带 file:line）

1. **pi-ai 的自动发现**：`lib/models/catalog/index.ts:228-234` 的 `createBuiltinModels` 只传了 `credentials`；pi-ai 的 `ModelsImpl` 在没传 `authContext`（认证上下文：一个能回答「这个环境变量是什么 / 这个文件在不在」的对象）时用默认那个（`node_modules/@earendil-works/pi-ai/dist/models.js:50-55`），它的 `env()` 直接读 `process.env`（`dist/auth/context.js:28-33`）。所以没有界面保存的 key 时，`models.getAuth(provider)` 仍可能从环境变量（`DEEPSEEK_API_KEY`、`QWEN_TOKEN_PLAN_CN_API_KEY`、`ZAI_API_KEY`……）拿到 key（`dist/auth/helpers.js:7-26` 的 `envApiKeyAuth`：没有存 key 就遍历该厂商的环境变量名）。
2. **验证并获取模型列表时的取 key**：`lib/models/list-models/index.ts:150-164` 的 `resolveKey`：显式传入 > 存储的 > `createBuiltinModels(...).getAuth(provider)`（这里会走第 1 条的 env 兜底）。
3. **应用自己读的 `DEEPSEEK_API_KEY`**：`lib/config/index.ts:124-128` 把它装进 `config.modelSecrets.apiKey`，消费方两处——`lib/selectModel.ts:26`（旧版单模型模式）、`lib/tools/web-search/index.ts:118`（联网搜索）。
4. **旧版单模型 env 模式**（`models.json` 不存在时直接拿 env 的 DeepSeek key 聊天）：
   - `lib/models/runtime/index.ts:104-127`（会话解析）与 `:276-290`（后台任务）里 `data === null` → `selectModel()`；
   - `lib/models/admin/index.ts:299-315` 的 `getPickerData` 返回 `kind: "legacy"` 的当前模型；
   - 界面：`app/components/models-pane/index.tsx:136-140`（「现在还在用旧的环境变量配置（DeepSeek）」）、`app/components/model-picker/index.tsx:411`（legacy 标签）；类型：`lib/models/types.ts:38`（`ModelKind` 含 legacy）、`:107`（`ModelsConfigDto.legacy`）。
5. **验证脚本**：`scripts/verify-websearch.mjs:26-41` 直接读 `.env.local` / 环境变量里的 `DEEPSEEK_API_KEY`。

### 2.3 web_search 为什么固定要 DeepSeek key（Owner 追问过，写死在这里）

- 它不是独立搜索引擎，而是「**往 DeepSeek 的 Anthropic 兼容接口发一次模型调用，挂上 DeepSeek 的服务端搜索工具** `web_search_20250305`」：`lib/tools/web-search/provider/index.ts:4-12`（说明）、`:240-260`（请求体带 `tools`）、`:269-277`（请求头放 key）。一次搜索 = 一次模型调用（要花钱）。
- 所以：**聊天用 Qwen / Kimi / 自建 / 本地模型，调 web_search 仍然要一把 DeepSeek key**；其他厂商的 key 对搜索没有任何作用。不存在「其他家模型搜索不需要 key」——它们目前根本不能驱动这个搜索。

### 2.4 本机事实（2026-12-29 实测：只比相等、不打印 key）

- `.env.local` 的 `DEEPSEEK_API_KEY`（长度 35）与 `~/.statve/model-auth.json` 里 `deepseek` 条目的 `key`（长度 35）**值相同**；`model-auth.json` 另有 `qwen-token-plan-individual-cn`、`custom-18ffc2a6bf` 两条（只在该文件里）。
- ⇒ 删掉 `.env.local` 的 `DEEPSEEK_API_KEY` 不会丢 key（模型配置里已存同一把）；对这台机器来说「复用配置里的 DeepSeek key」行为不变。

## 三、详细设计

### 3.1 只读「已存 key」+ 掩码（`lib/models/auth/index.ts`）

1. `FileCredentialStore` 新增只读方法：

   ```ts
   async storedApiKey(providerId: string): Promise<string | undefined>
   ```

   只读本机的 `model-auth.json`（复用 `readAll()`）；只认 `type === "api_key"` 且 `key` 非空；**不读环境变量**。`hasStoredKey` 改为 `Boolean(await this.storedApiKey(providerId))`（同一事实只实现一次）。文件头注释改为「读 API 只返回 hasKey 与**掩码**」——依然**绝不返回完整 key**。

2. 纯函数 `maskApiKey(key: string): string`（同文件导出、单独单测）：

   - `trim()` 后长度 ≥ 8 → `"••••••••" + 最后 4 位`（例：`••••••••a1b2`）；长度 < 8 → 全部 `"••••••••"`。
   - 结果里最多只有原 key 的后 4 位；长度信息只在 8 这个阈值内可见。

### 3.2 DTO（接口返回的数据形状）与页面回显

- `lib/models/types.ts` 的 `ConfiguredEntryDto` 新增可选字段 `keyHint?: string`（注释：掩码，不是完整 key；没存过 key 就没有它）。`app/services/models/types.ts` 原样再导出，前端直接用。
- `lib/models/admin/index.ts` 的 `getModelsConfigView`：
  - 内置：`const key = await credentials.storedApiKey(provider)` → `hasKey: Boolean(key)`、`...(key ? { keyHint: maskApiKey(key) } : {})`。`available` 仍看 `models.getAuth(provider)`（3.3 之后它只剩存储来源）。
  - 自定义：同样用 `storedApiKey` 取 `hasKey` / `keyHint`。
- 前端 `app/components/models-add-dialog/`：
  - `index.tsx` 把 `editing?.keyHint` / `existingEntry?.keyHint` 传给 `BuiltinFields`、`CustomFields`（props 各加 `keyHint?: string`）。
  - 输入框 `value` 永远是用户新输入（初始 `""`），**不预填完整 key**；只改 `placeholder`：
    - 编辑且已存：`已保存：${keyHint}（留空保留，输入新 key 替换）`
    - 新增但这家已存过：`已保存：${keyHint}（可留空直接验证，输入新 key 替换）`
  - `saveDisabledOf`（`models-add-dialog/index.tsx:66-77`）：`editingBuiltin` 从「必须输入新 key」改为「**没有已存 key 且没输入新 key** 才禁用」。`builtin-fields.tsx:92-96` 的「保存只更新 API key」提示改成「留空保留原 key；可在此增删模型」。
  - 提交：内置编辑时 `apiKey.trim()` 有值才更新 key（走 C158 的新保存接口 `PUT /api/config/models/builtin`）；自定义本来就是 `...(apiKey.trim() ? { apiKey } : {})`（`models-add-dialog/index.tsx:285`），不变。
- **全程不把完整 key 发给页面**：`GET /api/config/models` 里只有 `keyHint`；任何保存接口的响应也不带回显完整 key。

### 3.3 关闭 pi-ai 的环境变量自动发现

- `lib/models/catalog/index.ts:228-234` 的 `createBuiltinModels` 总是传 `authContext`：

  ```ts
  const STORED_ONLY_AUTH_CONTEXT: AuthContext = {
    env: async () => undefined,    // 不读 process.env 里的任何 API key
    fileExists: async () => false, // 不读 ambient 文件（云厂商 ADC 等）
  };
  createModels({ ...(credentials ? { credentials } : {}), authContext: STORED_ONLY_AUTH_CONTEXT });
  ```

- 依据：pi-ai 1.11 的 `CreateModelsOptions.authContext?: AuthContext`（`node_modules/@earendil-works/pi-ai/dist/models.d.ts:234-246`）。传它之后，没存 key 时 `getAuth()` 返回 `undefined` —— **所有走 `createBuiltinModels` 的路径一起收口**（运行时、选择器、配置页、验证列表、单测）。只做 catalog 快照、不取认证的 `createModels()`（`lib/models/catalog/index.ts:240`）不用动。
- `lib/models/list-models/index.ts:150-164` 的 `resolveKey` 改成：显式传入 > `credentialStoreFor(home).storedApiKey(provider)`；删掉 `getAuth` 兜底，注释和错误文案去掉「环境变量」。
- 文案清扫：`lib/models/admin/index.ts:129-132` 的「……或配置对应环境变量。」改为只提示在界面里填 key；grep `lib/models` 里其它「环境变量」文案一并改。

### 3.4 删除旧版 env 单模型模式（连同随之失效的死代码）

- `lib/models/runtime/index.ts`：
  - `resolveSessionModel`（`:98-127`）：`const data = readModelsConfig(home) ?? emptyModelsConfig()`；删 `data === null → selectModel()` 分支与 import。没有配置时落到已有错误「还没有选择模型，也没有设置默认模型。请去「配置 → 模型」添加并选择。」
  - `resolveDefaultBackgroundModel`（`:270-290`）：同样 `?? emptyModelsConfig()`；没有默认模型时返回已有错误「还没有设置默认模型。」
  - 顶部优先级注释（`:4-6`）去掉「旧 env 路径」。
- `lib/models/admin/index.ts` 的 `getPickerData`（`:299-315`）：`readModelsConfig(home) ?? emptyModelsConfig()`，删 `legacy` 分支；没有配置时走已有「还没有可用模型，请去「配置 → 模型」添加。」（`:352-361`）。
- `getModelsConfigView` 去掉 `legacy` 字段；`lib/models/types.ts` 删 `ModelsConfigDto.legacy`（`:107`）与 `ModelKind` 的 `"legacy"`（`:38`）；删 `app/components/models-pane/index.tsx:136-140` 的旧 env 提示、`app/components/model-picker/index.tsx:411` 的 legacy 分支、`app/lib/cache-stats/index.ts:105` 的 legacy 判断及其单测数据。用 `grep -n 'legacy'` 把 app / lib 里残余逐个清完（`lib/session` 里的是会话日志格式的 legacy，**不动**；`app/api/repos/_lib/summarize/index.test.ts:64` 的 legacy fixture 按新语义改）。
- **死代码建议一并删**（只为旧 env 模式存在）：
  - `lib/selectModel.ts`、`lib/deepseekModel/`（含其单测）、`app/api/chat/_pipeline/model.ts`（转发层，grep 无调用方）、`lib/index.ts:45` 的 `selectModel` 导出。
  - 保留 `lib/model-retry/`（`lib/models/pi-ai-model/index.ts:39` 仍在用）；`lib/agent/index.test.ts` 注释里提 DeepSeekModel 的字眼可顺手改，但**不改 `lib/agent/index.ts` 正文**。
- `lib/config/index.ts:124-128`：删 `modelSecrets.apiKey`（保留 `mockMode`）。非密钥环境变量（`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`、`DEEPSEEK_SEARCH_BASE_URL`、`DEEPSEEK_SEARCH_MODEL`、`CONTEXT_WINDOW` 等）**不动**——Owner 只要求移除「密钥」。

### 3.5 web_search：读「配置 → 模型」里存的 DeepSeek key

- `lib/tools/web-search/index.ts`：
  - 导出可测的读取函数：

    ```ts
    export async function storedDeepSeekKey(home = config.paths.home): Promise<string | undefined>
    ```

    实现：`credentialStoreFor(home).storedApiKey("deepseek")`（**不经过 getAuth**，不读 env）。
  - `defaultProvider(maxResults, apiKey)` 接收 key；`execute` 里 `const provider = deps.provider ?? await defaultProvider(maxResults)`（注入 provider 的测试不受磁盘影响）。
  - 没有存到 key 时**不发请求**，抛：`web_search 需要一把 DeepSeek key：请到「配置 → 模型」添加 DeepSeek 并保存 API key（其他厂商的 key 不能用于搜索）。`
  - 搜索端点 / 模型仍来自 `config.provider.search.baseUrl/model`（不变）；工具的参数与描述不变。
- `lib/tools/web-search/provider/index.ts:224-232` 的报错文案同步改（去掉 `DEEPSEEK_API_KEY`），仍 fail-closed（没 key 不发请求）。
- 只配了其他厂商、没配 DeepSeek 的人用 web_search 会得到明确报错并被告知去配 DeepSeek——这是 Owner 确认后的预期行为。

### 3.6 环境文件、脚本、文档

- `.env.local`：删掉 `DEEPSEEK_API_KEY=…` 这一行（值已存在 `model-auth.json` 的 deepseek 条目，本机已核实同一把）；其它内容不动。`.env.local.example:1-6` 同步删该行与说明（保留 `MOCK_MODE`）。
- `README.md` 里「接真实模型：把 `.env.local` 改成 `MOCK_MODE=false` 并填 `DEEPSEEK_API_KEY`」（约 `:105`）与变量表（`:117`）改为：「启动后在界面「配置 → 模型」里添加厂商并填 key；`.env.local` 只留 `MOCK_MODE` 等非密钥开关」。
- `scripts/verify-websearch.mjs`：key 来源改为读 `${STATVE_HOME || ~/.statve}/model-auth.json` 的 `deepseek` 条目（`type === "api_key"` 的 `key`）；找不到时提示去「配置 → 模型」保存 DeepSeek key。不再读 `.env.local` / 环境变量。
- grep 清扫：`lib/`、`app/`、`scripts/` 搜 `DEEPSEEK_API_KEY` / `modelSecrets.apiKey` / `selectModel`，直到运行代码零命中（`doc/**` 历史文档里的提及不改）。

### 3.7 不碰

- 红线 `lib/agent/index.ts`（一个字不改）。
- 非密钥环境变量与 `MOCK_MODE`（离线教学仍可用）。
- C47（bash 子进程环境清洗）——另一项；这次只是不再有一把模型 key 在环境变量里。
- C158 的删除规则与 UI 入口（但 `models-add-dialog` 的保存接口会被 C158 一起改，见 C158 §3.2）。

### 3.8 改动点

| 文件 | 改什么 |
|---|---|
| `lib/models/auth/index.ts`（+ 新 `index.test.ts`） | `storedApiKey`、`hasStoredKey` 改用、`maskApiKey`、注释 |
| `lib/models/types.ts` | `ConfiguredEntryDto.keyHint?`；删 `legacy`（字段 + `ModelKind` 项） |
| `lib/models/admin/index.ts`（+ 现有测试） | `keyHint`、`hasKey` 只看存储、文案、`getPickerData` 去 legacy |
| `lib/models/catalog/index.ts` | `createBuiltinModels` 传 `STORED_ONLY_AUTH_CONTEXT` |
| `lib/models/list-models/index.ts`（+ 测试） | `resolveKey` 去 env 兜底 |
| `lib/models/runtime/index.ts`（+ 测试） | 去 legacy 分支，`?? emptyModelsConfig()` |
| `lib/config/index.ts` | 删 `modelSecrets.apiKey` |
| `lib/tools/web-search/index.ts`、`provider/index.ts`（+ 测试） | key 改读已存 DeepSeek key；文案 |
| `lib/selectModel.ts`、`lib/deepseekModel/**`、`app/api/chat/_pipeline/model.ts`、`lib/index.ts` | 删死代码（含单测） |
| `app/components/models-add-dialog/*` | 掩码 placeholder、留空保留 key、不强制重填 |
| `app/components/models-pane/index.tsx`、`app/components/model-picker/index.tsx`、`app/lib/cache-stats/*` | 去 legacy 提示/分支/测试 |
| `.env.local`、`.env.local.example`、`README.md`、`scripts/verify-websearch.mjs` | 环境与说明清理 |

## 四、验收

### 4.1 掩码（单测：`lib/models/auth/index.test.ts` + `lib/models/admin/index.test.ts`）

- `maskApiKey("sk-1234567890abcd")` → `••••••••abcd`（只有末 4 位可见）；`maskApiKey("short")` → 全点；空串不崩。
- `getModelsConfigView(home)`（临时 home）：写一份 `model-auth.json` 存 key → 内置/自定义条目都有 `keyHint`，且 `JSON.stringify(结果)` **不含完整 key**、`hasKey: true`；没存 key 的厂商没有 `keyHint`、`hasKey: false`（即使 `process.env` 里有对应变量——见 4.2）。
- 更新 key 后重新 GET：`keyHint` 跟着变；旧 key 不再出现。
- 留空保存：调内置编辑保存接口（不带 `apiKey`）→ `model-auth.json` 里 key 不变；带新 `apiKey` → 变。

### 4.2 环境变量隔离（单测：`lib/models/admin/index.test.ts`、`lib/models/list-models/index.test.ts`、`lib/models/runtime/index.test.ts` 等）

- 测试里设 `process.env.DEEPSEEK_API_KEY = "env-only-key"`（`afterEach` 恢复），临时 home 没有存 key：
  - `createBuiltinModels(credentialStoreFor(home)).getAuth("deepseek")` → `undefined`（证明 authContext 关掉了 env 发现）；
  - `getModelsConfigView(home)` 的 deepseek 条目 `hasKey: false`（配置了模型则 `available: false`）；
  - 列表/验证的取 key 路径返回「没有可用 key」类错误，网络请求不发生（断言 fetch 未调用）；
  - 存了 key 的 home：`getAuth` 返回存储的 key，不受 env 影响。
- `models.json` 不存在 + `process.env.DEEPSEEK_API_KEY` 有值：`resolveSessionModel` → `ok: false`；`resolveDefaultBackgroundModel` → `ok: false`；`getPickerData` → `current: null` 且 error 指向「配置 → 模型」；`getModelsConfigView` 不再有 `legacy` 字段（类型层也删了）。

### 4.3 web_search（单测：`lib/tools/web-search/index.test.ts`）

- 注入假 `provider` 的现有测试全绿（行为不变）。
- `storedDeepSeekKey(home)`：临时 home 的 `model-auth.json` 有 deepseek key → 返回它；没有 → `undefined`；即使 `process.env.DEEPSEEK_API_KEY` 有值也不返回（两种都测）。
- 默认 provider 路径：没存 key 且没注入 provider → 抛错含「配置 → 模型」与「DeepSeek」，且不 fetch；有存 key 时（注入假 fetch）请求头用这把 key（不发真网）。

### 4.4 文档 / 脚本 / 清扫

- `node scripts/check-plan.mjs` 绿（详案入池后）。
- `grep -n "DEEPSEEK_API_KEY" lib app scripts` 运行代码零命中；`.env.local.example` 无此变量；本机 `.env.local` 已删该行（手动确认）。
- `README` 的接模型说明与实际一致。

### 4.5 界面（先过 AGENTS 11.8 的静态 demo 门，再由人眼验收）

1. 先出 `workspace/prototype-model-config-fixes.html`（与 C158 共用一个原型：改前/改后 + 真实文案），经 Owner 确认后才改 `app/`。
2. 点「编辑」已存 key 的内置厂商 / 自定义厂商：密钥框显示 `已保存：••••••••xxxx（留空保留，输入新 key 替换）`，看不到完整 key；填新 key 保存后占位更新。
3. 编辑内置厂商只改别的、key 留空，点保存能成功（key 不变）。
4. 清掉 `.env.local` 的 `DEEPSEEK_API_KEY` 并重启 dev 服务器后：原本靠它显示的厂商变「未配置/不可用」；去「配置 → 模型」重新填一次后恢复；web_search 用保存的 DeepSeek key 能搜，没配 DeepSeek 时报错指路正确。

### 4.6 机械闸门

- `node node_modules/typescript/bin/tsc --noEmit` 通过
- `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' lint` 通过
- `& 'C:\Users\25082\AppData\Local\pnpm\pnpm.CMD' test` 全绿（若沙箱拦住 vitest 的 spawn，按 AGENTS「环境与验证」用 `danger-full-access` 跑）
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs` 通过（若这次有 UI 改动）
- `git diff --name-only` **不含 `lib/agent/index.ts`**

## 五、明确不做 / 风险

- 不回显完整 key、不提供「点眼睛」；不做独立「搜索 key」设置项；不接其他厂商的搜索实现。
- 不移除任何非密钥环境变量；不做 C47（bash env 清洗）。
- 不保留旧版 env 单模型模式；`models.json` 缺失时统一提示去配置。首次使用必须先配模型（行为变化，Owner 已确认）。
- 风险：只靠环境变量存 key 的用户升级后需到界面重填一次（Owner 本机 `.env.local` 与 auth 同值，不受影响）；测试要处理好 `process.env` 的污染与恢复。

## 六、实施补记与终态（2026-12-30）

### 6.1 实际落地

- **密钥读取与掩码**：`lib/models/auth/index.ts` 新增 `storedApiKey(providerId)` 与 `maskApiKey`；`hasKey` / `keyHint` 与 `available` 都只认 `model-auth.json` 里已存的 `api_key`，完整 key 不出服务端（`lib/models/admin/index.ts` 的 `getModelsConfigView`）。`ConfiguredEntryDto` 增加 `keyHint?`。
- **关闭环境变量密钥来源**：`lib/models/catalog` 的 `createBuiltinModels` 传 `STORED_ONLY_AUTH_CONTEXT`；`lib/models/list-models` 的 `resolveKey` 只走显式传入或已存 key；`lib/models/runtime` 与 `getPickerData` 在 `models.json` 缺失时用空配置（不再退回 env 单模型模式）；`lib/config/index.ts` 删除 `modelSecrets.apiKey`。
- **web_search**：`storedDeepSeekKey(home)` 只读 `model-auth.json` 的 `deepseek` 条目；缺 key 时不发请求，报错指路「配置 → 模型」。`scripts/verify-websearch.mjs` 同步改读该文件（不读 env / `.env.local`）。
- **死代码与旧模式清理**：删除 `lib/selectModel.ts`、`lib/deepseekModel/**`、`app/api/chat/_pipeline/model.ts`，`lib/index.ts` 去掉 `selectModel` 导出；`ModelsConfigDto.legacy` 与 `ModelKind` 的 `"legacy"` 删除；`models-pane` 的旧 env 提示、`model-picker` 的 legacy 分支、`cache-stats` 的 legacy 判断及对应测试 fixture 一并清理。
- **环境与文档**：`.env.local` 删除 `DEEPSEEK_API_KEY` 一行（本机 key 已在 `model-auth.json`）；`.env.local.example`、`README.md` 改为界面配置密钥；`scripts/verify-websearch.mjs` 改读已存 key。
- **界面（原型确认后）**：`app/components/models-add-dialog/` 的密钥框 `value` 始终是用户新输入，只用 `placeholder` 显示 `已保存：••••••••xxxx（留空保留，输入新 key 替换）` / 新增但已存过时 `已保存：••••••••xxxx（可留空直接验证，输入新 key 替换）`；内置编辑保存不再强制重填 key（`saveDisabledOf` 只在「没有已存 key 且没输入新 key」时禁用；`PUT /api/config/models/builtin` 留空则保留）。自定义厂商同样用 `keyHint`。
- **与早期 3.2 的实现差异**：`keyHint` 没有作为独立 prop 传给 `BuiltinFields` —— 它从 `editingEntry` / `existingEntry` 直接读取；`CustomFields` 的 `keyHint` 由 `AddModelDialog` 传入。旧提示「保存只更新 API key；要增删模型去添加模型」已被 C158 的「当前模型」可删清单取代（见 `doc/plan/c158-single-model-delete.md` 六）。

### 6.2 验证证据（2026-12-30 开发机）

- `node node_modules/typescript/bin/tsc --noEmit`：exit 0。
- `node node_modules/eslint/bin/eslint.js .`：exit 0（全量 lint）。
- `node node_modules/vitest/vitest.mjs run --pool=threads`：**144 文件：143 passed / 1 skipped；2017 条：2015 passed / 2 skipped**，exit 0（含 C158 验收反馈后新增的 5 条时序测试）。
- `node scripts/check-icons.mjs`、`node scripts/check-motion.mjs`：均通过。
- `DEEPSEEK_API_KEY` 在 `lib / app / scripts` 的运行代码里零命中（只有测试夹具故意设置 env 来证明隔离）。
- `lib/agent/index.ts` 未出现在本批 diff 中。

### 6.3 验收终态（逐条对第四节）

1. **4.1 掩码：完成**。`maskApiKey` / `storedApiKey` / `getModelsConfigView` / 留空保留 key 均有单测；`JSON.stringify` 不含完整 key；仅 env 有值不计 `hasKey` / `available`。
2. **4.2 环境变量隔离：完成**。pi-ai authContext、list-models、runtime、admin、web_search 的 env 隔离用例均通过；`ModelsConfigDto.legacy` 已从类型与实现删除。
3. **4.3 web_search：完成**。`storedDeepSeekKey`、缺 key 不 fetch、stored key 进请求头均有单测。
4. **4.4 文档 / 脚本 / 清扫：完成**。`.env.local`（本机，gitignored）已删行；示例、README、脚本已改；运行代码 grep 零命中。
5. **4.5 界面**：静态原型门**完成**（`workspace/prototype-model-config-fixes.html`，Owner 多轮反馈后确认）；掩码 placeholder、留空保留 key 已在 `models-add-dialog` 落地。**真实浏览器的观感与「重启 dev server 后原本靠 env 的厂商变不可用」这一端到端流程未由我截图验证**（按 AGENTS 默认不主动开浏览器/截图，交由 Owner 人眼验收；代码路径由单测覆盖）。
6. **4.6 机械闸门：完成**（见 6.2；`git diff --name-only` 核对无红线文件）。

### 6.4 验收后的调整（2026-12-30 第二轮，详见 C158 详案七）

- Owner 验收时指出「添加模型和编辑模型的密钥框 placeholder 都以『已保存：』开头，看起来一样」。原实现确实是同一个输入框、占位文字按 `editing` 分支算出来，只是两者开头相同。
- 原型 `workspace/prototype-model-config-feedback.html` 确认后改为：
  - 添加且该厂商已存 key：`输入新 key（留空用已保存的 ••••••••a1b2 验证）`
  - 编辑且已存 key：`输入新 key（留空保留已保存的 ••••••••a1b2）`
  - 没有保存过 key：两种都是 `输入 API key`；自定义厂商无 key 仍是 `输入 API key（可留空）`
  - 有 key 但拿不到尾号时的兜底：添加 `输入新 key（留空用已保存的 key 验证）`、编辑 `输入新 key（留空保留原 key）`
- 同时删掉编辑内置厂商时输入框下面重复的提示「留空保留原 key。」；保存逻辑、掩码规则（只回显末 4 位、完整 key 不出服务端）都不变。两个占位函数已移到 `app/components/models-add-dialog/shared.ts` 并补了 5 条单测（`builtinKeyPlaceholderOf` / `customKeyPlaceholderOf`）。
