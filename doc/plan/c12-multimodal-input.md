# C12 · 多模态输入通道：人贴图 + 模型读图（`read_image`）

> **这是「攒材料」阶段的需求文件**（`AGENTS.md` 第 10 条 ②）。**状态在 `PLAN.md` 需求池那一节 —— 本文件不写状态。**
> **素材来源**：`PLAN.md` 需求池 C12 行（2026-12-14 整合）· 2026-12-14 与用户的讨论 · DSH 一手源码 · 当天一次真机探测。
> ⚠️ **只搬事实，不发明方案**：下面每段都尽量指回它的来源。**「详细设计」与「验收」现在是空的 —— 没定案就不许开工。**
>
> 术语（第一次出现处已括注）：**多模态** = 模型能收图片这类非纯文本输入；**附件（attachment）** = 存下来的图片对象，消息里只放它的引用（id + 元数据）；**内容块（content block）** = 消息内容数组里的一等元素（`text` / `toolCall` / `reasoning` 都是）；**序列化** = 把内部消息转成 provider 要的 JSON；**fail-closed** = 默认拒绝（没声明能力就当不支持）；**offload（卸载）** = 这次请求不把图发出去，换成一段占位文本。

## 一、需求（池子行原文照搬）

| 做什么 | 依据 |
| --- | --- |
| **多模态输入通道**：人贴图（粘贴 / 拖拽 / 选择文件）+ 模型读图（`read_image`）+ 共用附件存储、能力门（按模型声明判断收不收图）、请求降级、每请求图片预算。**原行的 `move_file` 判不做**（bash 够灵活；pi / codex / DSH 都没有独立 move 工具，移动是补丁里的一个动词） | **DSH 一手**：`read_image`（`tool-fs/src/read-image.ts`）+ 输入框附件（`ui-attachment`、`file-intake.ts`）+ 能力门（`inputModalities`）+ 纯文本占位（`content.ts`）；**2026-12-14 实测**：`deepseek-v4-flash` 收 `image_url`（HTTP 200，prompt_tokens 219）；用户 2026-12-14 定「move_file 不必要 / read_image 有道理 / 输入框要能贴图」 |

**用户 2026-12-14 原话（当天四轮）**：
1. 「readImage 我觉得是有点道理的 毕竟给ai提供分析图片的能力」；
2. 「moveFile 我们不是一般通过bash来实现吗 · moveFile 封装好了 有bash灵活吗」；
3. 「这个应该也不是一个独立的功能吧 · 输入框是不是还需要支持粘贴图片」；
4. 「有些模型是不支持多模态的 · 我们是不是还需要额外的判断」「buildContext 是不是还要把照片的 session 移除掉」「session 是不是需要增加新的类型 · 这些是不是都还没定」。

**为什么是一件事（不是几件小事）**：人贴图和模型读图是同一管线的两个入口，共用三样东西 —— 附件存储、能力门、请求降级。拆开做就会做两遍。

## 二、依据（一手）

### 2.1 2026-12-14 实测：provider 收图

用 `.env.local` 里的 key 向 `https://api.deepseek.com/chat/completions` 发了一次带 `image_url`（data URL（把图片 base64 直接写进 URL 的形式），1×1 png）的请求，模型取 `DEEPSEEK_MODEL`（当前为 `deepseek-v4-flash`）：

```
STATUS 200
usage: prompt_tokens 219（图片被计费）
reasoning 里已出现「用户上传了一张图片…」
```

- 结论：**provider 这一层通**；缺口全在我们自己的链路（类型 / 序列化 / 前端）。
- 这次调用约 235 token；临时脚本已删、工作树未改。
- ⚠️ 只测了 `role:"user"` 消息里的图；**`role:"tool"` 消息能不能带图还没测**（见六 第 6 条）。

### 2.2 DSH 一手：`read_image` 的完整逻辑（`packages/fs/tool-fs/src/read-image.ts`，398 行）

- 工具名/参数/描述：`read_image`，只有一个必填 `file_path`（`:293-298`）。描述原话：「Read a PNG/JPEG/WebP/GIF file and return the image itself. Large images are downscaled automatically; do not install image libraries or create thumbnails to inspect an image.」
- 执行顺序（`:323-385`，**所有拒绝都在任何文件 I/O 之前**，注释在 `:326-329`）：
  1. `file_path` 非空校验（`:324`）；
  2. 扩展名门（`:330-337`）：有扩展名但不是 PNG/JPEG/WebP/GIF → `IMAGE_UNSUPPORTED_FORMAT`；无扩展名允许过，读字节后嗅探；
  3. 附件服务必须挂载（`:338-341`）；
  4. 部署媒体类型检查 `assertDeploymentAccepts`（`:342`）；
  5. **能力门** `assertImageCapableRoute`（`:343`，实现 `:127-142`）：解析当前 provider+model → `llm.resolveModelInfo` → `inputModalities` 缺 `image` 或未声明 ⇒ `MODEL_DOES_NOT_SUPPORT_IMAGES`；文案给出路「switch to an image-capable model to read images」；
  6. 读字节，上限 = `min(maxImageBytes, maxMessageImageBytes)`（`:348-351`）；
  7. 媒体类型 = 扩展名声明 ?? 文件签名嗅探（PNG/JPEG/GIF/WebP 魔数，`:38-65`、`:352-358`）；
  8. `attachments.saveImage({ data, mediaType, name })`（`:364`，内容寻址、幂等；返回前必须先落盘，注释 `:360-361`）；
  9. 返回结构化 `ImageReadValue`（`:371-385`）：`{ path, image: { attachmentId, mediaType, bytes, width, height, name?, originalDimensions? } }`。
- **模型最终拿到的 = 两个内容块**（`imageReadContent`，`:203-208`）：① 文本信封 `<path>…</path><type>image</type><content>…</content>`（`formatImageReadOutput`，`:179-196`，降采样时附「坐标 × N 换算回原图」提示）；② 图片块 `{ type: 'image', attachment: ref }`。
- 其它细节：`isConcurrencySafe: () => true`（`:321`）；失败文案全是可恢复的工具错误（`:239-263`，如「downscale the image and read the smaller copy」）；`presentationMeta` 只存 `path`、不复制附件引用（注释 `:309-317`：一份事实不要两份记录）。

### 2.3 DSH 一手：类型、能力门、降级

- **内容块**：`ImageBlock { type: 'image', attachment: ImageAttachmentRef }`（`packages/llm/llm/src/types.ts:86-89`）—— 不是新消息 role。
- **能力声明在模型上**：`inputModalities?: readonly ModelModality[]`（`llm/src/types.ts:378-379`，注释原话「absent means unknown, while an explicit omission is negative capability」）；默认纯文本：`llm-deepseek/src/model-info.ts:53` 的 `inputModalities: model.inputModalities ?? ['text']`。
- **降级 = 请求时换占位文本，不删历史**：`textOnlyImageText(ref)` → `[image omitted because this model accepts text only; attachment sha256:xxxxxxxx]`（`llm/src/content.ts:79-82`）。
- **共享图片遍历**：`contentHasImage(content)`（`content.ts:122-131`），注释说它是 capability gating / text-only serialization / compaction survey 共用的同一个 walk。
- **每请求图片预算**：超了把最旧的换成 `offloadedImageText`（`content.ts:111-120`）；offload 决定记在请求里；路由超预算时返回 `IMAGE_OFFLOAD_REQUIRED` 让上层决定（`llm/src/request-images.ts:13-19, 43-65, 67-80`）。
- **同一能力门重复出现在多个入口**：`mcp-client/src/tools.ts:578`、`acp/src/content.ts:76`、`document/tool-document/src/index.ts:342-343`、`subagent/src/manager.ts:1556`、`session-controller/src/commands.ts:376`。
- **模型列表带输入模态**：DeepSeek 列模型的响应形状里有 `input_modalities`（`llm-deepseek/tests/listing.spec.ts:11-16`）；同目录测试里 `deepseek-v4-pro` 是 `['text']`、`deepseek-v4-flash` 是 `['text','image']`（`llm-deepseek-api-key/tests/listing.spec.ts:16,20`）。

### 2.4 DSH 一手：输入框贴图/上传

- 独立包 `ui-attachment`（`packages/client/ui-attachment/tests/composer-attachments.client.spec.tsx`）；
- 文档级粘贴路由：`ui-conversation/src/client/input/file-intake.ts:4`「A file paste outside an editable control addresses at most one composer」；
- 提交时的能力门：`session-controller/src/commands.ts:368-384` —— prompt 有 image part 就 `resolveModelInfo`，不收图直接 `MODEL_DOES_NOT_SUPPORT_IMAGES`；然后 `attachments.admitPromptContent()`（`:385`）。

### 2.5 为什么没有独立 `move_file`

- pi（`packages/coding-agent/src/core/tools/`）：bash / edit / find / grep / ls / powershell / read / write —— 无 move；
- codex：`apply_patch` 的 `*** Move to:`（`codex-rs/apply-patch/src/parser.rs:18,42`；提示词 `codex-rs/core/gpt_5_2_prompt.md:277`）；
- DSH：`apply_patch` 描述明写 `*** Update File: path, optionally followed by *** Move to: path`（`packages/fs/tool-fs/src/apply-patch.ts:29,34`）。
- 我们的判断：窄工具要值得开，必须换到 bash 换不到的东西；写/移动类审批一样弹 ⇒ 换不到，只丢灵活性。对应用户原话「封装好了有 bash 灵活吗」。

### 2.6 我们现状（file:line）

| 环节 | 现状 |
| --- | --- |
| 消息内容类型 | 只有 `TextContent`（`lib/types.ts:21-24`）；`UserMessage.content: TextContent[]`（`:51-53`）；`ToolResultMessage.content: TextContent[]`（`:86-90`） |
| 用户消息工厂 | `createUserMessage(input: string)`（`lib/message.ts:27`）—— 只收字符串 |
| 适配层 | 用户消息压成纯文本（`lib/deepseekModel/index.ts:519`）；工具结果同样（`:573-575`） |
| 输入框 | 裸 `<textarea>`（`app/components/composer/index.tsx:136`），**无任何文件入口** |
| 历史重建 | `buildContext()`（`lib/session/store/index.ts:273`）—— 也被 `/compact`、`/export` 调用（`lib/commands/compact`、`lib/commands/export`） |
| 文本提取 | `messageText` 只取 `type === "text"` 的块（`lib/message.ts:67-82`） |
| 新 role 的代价 | `NoticeMessage` 注释（`lib/types.ts:128-129`）：新增 role 牵动 6 处（消息转换 / 摘要序列化 / 统计 / 标题预览 / 前端渲染 / 旧数据兼容） |
| 一等块的先例 | `ReasoningContent`（`lib/types.ts:33-47`，C58）—— 内容块而非字段 |
| C31 的边界 | `doc/plan/c31-input-editor.md` 六：「**本项不做** · 多模态附件（贴图 / 文件上传）—— 那是独立项」 |

## 三、原状态格原文存档

旧池子行（2026-12-14 之前）：

```
| C12 | move_file / read_image | Reasonix move_file / DSH read_image | — |
```

本次整合：`move_file` 判不做（见 2.5）；`read_image` 扩成整条输入通道（人贴图 + 模型读图 + 共用底层），从 `7.3.3 小功能` 升入 `7.3.2 大功能`。

## 四、详细设计

> ⛔ **未定案。** 下面是 2026-12-14 讨论中形成的候选与指向一手依据；**没有一条是拍板**。

1. **类型**：加内容块 `ImageContent = { type: "image", attachment: { attachmentId, mediaType, bytes, width, height, name? } }`，挂进 `UserMessage.content` 与 `ToolResultMessage.content`；**不加新 role**（依据：2.3 的 `ImageBlock`；2.6 的「新 role 牵动 6 处」与 `ReasoningContent` 先例）。
2. **存储**：附件存**会话目录下**（删会话=删图，对齐 C48 的「目录即边界」）；id 用内容哈希（sha256 前缀，同图天然去重）；消息里只存引用，**不存 base64**（依据：2.3 DSH 用 `sha256:` id；C21 的 JSONL 膨胀教训）。
3. **能力**：每个模型声明 `inputModalities`；**未声明 = 按纯文本**（fail-closed）；来源二选一 —— 硬编码表 / 读模型列表的 `input_modalities`（要缓存 + 失败回退），env 可覆盖（依据：2.3）。
4. **检查点三处 + 一条共享 walker**：注册层按能力决定注册不注册 `read_image`；执行层兜底（明确错误码，不 500）；请求序列化层降级成占位文本。判断与遍历收成同一处（依据：2.3 的 `contentHasImage`、六处入口重复）。
5. **降级位置**：消息 → provider 请求的序列化层（`lib/deepseekModel`）；**不改 `buildContext`、不删历史**（理由：`buildContext` 被 `/compact`·`/export` 共用、不知道 provider；删了换回视觉模型就丢图）。
6. **每请求预算**（张数 / 字节）：「最旧优先 offload + 留痕」或「直接报错」二选一（依据：2.3 的 `request-images.ts`）。
7. **输入框贴图**：v1 用独立组件 `composer-attachments`（缩略图条：粘贴 / 拖拽 / 选择 / 删除 / 错误态），**不写进 textarea 内部**，C31 落地时接进来（依据：2.6 的 C31 边界）。
8. **`read_image` 工具**：返回「信封文本 + image 块」；路径仍走围栏（工作区外走 C55 越界弹框）；只读放行；格式门 + 签名嗅探 + 尺寸上限（依据：2.2）。
9. **协议待实测**：OpenAI 兼容 `/chat/completions` 的 `role:"tool"` 能不能带 image；DSH 的 DeepSeek 适配层走的是 Anthropic 风格 `{ type: 'image', source: { type: 'base64', … } }`（`llm-deepseek/src/wire-types.ts:6`、`serialize.ts:77`）。若不能 ⇒ 拆成「工具结果文本 + 后续一条 user 消息的 image part」或两段式（待实测）。

## 五、验收（怎么算做完）

> ⛔ **未定案。** 以下是 2026-12-14 讨论出的**失败面草案**（定案后写死）：

1. **文本模型**：`read_image` 不注册，或执行时返回 `MODEL_DOES_NOT_SUPPORT_IMAGES` 且不 500；
2. **视觉模型**：图 → 附件引用 → **下一轮请求体里真有 image part**（断言请求体，不是断言「没报错」）；
3. **中途换模型**：历史里的图在请求里降级成占位文本，请求不 400；
4. **能力未知**：模型列表 / 能力表里没声明的模型，默认按纯文本处理；
5. **输入框**：粘贴 / 拖拽 / 选择、删除、发送都通；模型不支持时**粘贴即提示**（不用等发送）；
6. **压缩**：带图旧消息进摘要时，图不泄成 base64（用占位或跳过）；
7. **真机**（浏览器）：视觉模型下能贴图并得到描述；文本模型下整条链路不炸；压缩 / 导出 / 标题预览不出现 base64。

## 六、⚠️ 缺什么才能定案

1. **降级位置**拍板：请求序列化层（推荐）/ `buildContext` / 持久化里删；
2. **类型**拍板：内容块 `ImageContent`（推荐）/ 新 role / 文本约定；
3. **存储**拍板：引用 + 内容哈希 id、会话目录（推荐）/ base64 内联；
4. **附件清理**：删会话即删 / 压缩后旧图保留多久；
5. **每请求预算**：张数 + 字节上限定多少；超了「最旧优先 offload（要留痕）」还是「直接报错」；
6. **`tool` 消息带图** —— 必须实测，不能拍脑袋；
7. **能力表来源**：硬编码表（最简）/ 读模型列表的 `input_modalities`（缓存 + 回退）；
8. **输入框附件条形态** —— 纯 UI ⇒ 按 `AGENTS.md` 11.8 **先出静态 demo** 再写代码（改前 vs 改后并排 + 真实文案）；
9. **工作量**（2026-12-14 讨论估算，非承诺）：完整版约 **5–6 人日**（地基 1–1.5 / 能力门 0.5 / `read_image` 0.5–1 / 输入框贴图 1.5–2 / 牵动项 0.5–1 + 定案 0.5）；裁剪版（只做用户贴图、不做降采样与 offload）约 **3.5–4 人日**。

## 七、本项不做

- **`move_file`**（原行的一半）：不做。理由见 2.5；将来若要在「补丁」里做 move，落点是 `apply_patch` / `edit` 的动词，不是独立工具。
- **多模态 ≠ 输入框片段模型**：`C31` 的片段模型与 `C105`（`@` 会话引用）不并入本项 —— 依据 `doc/plan/c31-input-editor.md` 六（多模态附件是独立项）；C31 落地后，本项的附件条作为独立组件接进片段模型。
