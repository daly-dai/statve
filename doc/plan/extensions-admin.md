# extensions-admin —— 配置页的扩展管理 + 请求观察页来源徽章（C137 + C138）

> 一份文件覆盖两行池子：**C137**（配置弹框里的「扩展」tab）与 **C138**（请求观察页里扩展工具的来源徽章）。两者都在回答同一件事——**「这个扩展 / 这把工具是从哪来的、现在是什么状态」**，C137 管「已装的东西」，C138 管「这一次请求里的工具」。
>
> 状态：**详细设计 + 验收（2026-12-24 定案，边界问题已收口）；实现完成，见 ⑧**。Q1：`extensions.json` 记 disabled、只在切到「扩展」tab 时读取并清理失效项。Q2：切 tab 只列「文件 + 已启用 / 已停用」，**不运行扩展代码**；选中某一行进详情，点「检查」才**单独试跑这一个扩展**。UI 按 11.8 先出静态 demo，用户确认后才写 `app/`。

## ① 需求（PLAN 池子原文）

> **C137 配置页的扩展管理**：配置弹框新增「扩展」tab —— 列出已装扩展（状态 / 加载失败原因、工具与命令），启用 / 禁用、二次确认后卸载；与技能 / MCP 一样以磁盘现状为准

> **C138 请求观察页显示扩展工具来源**：工具清单的来源徽章从 builtin / mcp 增加 extension（带扩展 id），不再把扩展工具显示成「内置」

用户 2026-12-24 的原话：「感觉逻辑与 skill、mcp 的管理页面都是类似的」。

## ② 依据与现状

### 2.1 配置弹框已经有现成的壳和约束（照抄，不另起一套）

- 入口在左侧栏底部「配置」，弹框左侧是 tab、右侧是内容（`app/components/config-dialog/index.tsx:42-49`）。今天有三页：`MCP server` / `技能` / `模型`；左侧底部那行「以后还会有：扩展 · 审批与沙箱 · 工作区记忆」已按用户 2026-12-24 要求删除（`index.tsx` 与 `.navFuture` 样式都不在）。
- **视图不缓存**：打开就 `GET /api/config`，每次开关写完再 `GET` 一次；不把业务状态放组件里（`index.tsx:140-155、157-218`）。这条来自 C77/C80 的教训：缓存过一次的后果是「改了没反应」，那时用户没法判断是写失败还是界面没刷新。
- **真相在它本来就在的文件里**：MCP 的开关写 `mcp.json` 的 `enabled`，技能的开关写 `SKILL.md` 的 `disable-model-invocation`；没有另一份状态文件（`doc/plan/c77-c80-config-dialog.md` ⑨）。扩展目前没有同类「开关字段」。
- **失败说在行上**：写盘失败 / 校验失败 → 该行下面出红字，开关按重新读到的磁盘状态显示，不弹系统 alert（`index.tsx:13-18`）。
- **C80 已交付，但只做了技能**（MCP 是 C77 那一节）。`doc/plan/c77-c80-config-dialog.md:152-159` 明说「卸载 / 扩展页另开」⇒ 扩展管理一直没有真正的池子行；C117 的「后续规划」里写的 C80 是旧口径，2026-12-24 已改指 **C137**。
- 配置弹框里已有纯展示的 `Switch`；C114 已把它抽成 `app/components/ui/switch`，按 C80 已确认过的规则：**每行只有开关，不配「开 / 关」中文**。行的说明可以展开（技能页的做法）。

### 2.2 扩展目录现在只有「装 / 不装」，没有「停用」

- 扩展只来自用户级目录 `config.paths.extensions`（默认 `~/.statve/extensions`，可用 `EXTENSIONS_DIR` 改，`lib/config/index.ts:140`）。不读项目级。
- 加载器只扫**第一层的文件**，认 `.ts / .mts / .js / .mjs / .cjs`，忽略 `_` 开头的辅助文件和**所有目录**（`lib/extensions/loader/index.ts:45-72`）。目录不存在 = 没装，不是错误。
- 没有「启用 / 禁用」状态：要停用一个扩展，今天只能删文件或手动改名。`doc/extensions.md:255` 也写着「没有启用开关」。
- 宿主按会话存在进程内存里（`lib/extensions/runtime/index.ts`）。改磁盘后，已经建好的会话宿主不会自己重读；现有两条路只有：`/reload`（释放**全部**会话的扩展宿主，有活跃 run 时默认拒绝）或等下一次重建宿主。配置页要自己让改动生效。
- 诊断数据已在 `ExtensionSnapshot`：`status`（active / failed）、`error`、`tools`、`commands`、`toolCallHandlers`（`lib/extensions/types.ts:138-154`）。`GET /api/extensions?sessionId=` 已经能用，但它取 / 建**某个会话**的宿主，还带该会话的运行期 `errors` / `lastError`。
- `createExtensionHost` 的创建路径会把加载器的**导入 / 默认导出检查**和宿主的**工厂执行 / 注册校验 / 扩展间重名校验**一次跑完；`loadExtensions` 只停在导入与默认导出（`lib/extensions/host/index.ts:844-862`）。⇒ 详情里的手动「检查」要走宿主路径，才能发现工厂抛错 / 非法注册；只带选中的那一个扩展时，跨扩展重名看不到（见 3.3）。

### 2.3 请求观察页把「不是 MCP 的」都当成「内置」

- `RequestToolView.origin` 今天只有 `"builtin" | "mcp"`（`app/lib/request-view.ts:41-51`）。
- `describeRequest` 构造工具清单时，只判断「名字在不在 MCP 工具名集合里」，不在就标 `builtin`（`app/api/chat/_pipeline/request-view/index.ts:317-333`）。扩展工具是 2026-12-23 才接进来的，这里没跟上 ⇒ **扩展工具被标成「内置」**。
- 界面 `tools-section.tsx` 的 `originLabel()` 也只有内置 / MCP 两档（`app/components/request-pane/tools-section.tsx:20-23`），下面的说明文字同样只解释两种来源（`:34-37`）。
- 扩展现有的 `extensionTools()` 能给出 `{ extensionId, tool }`（`lib/extensions/host/index.ts:461-469`）——来源要的扩展 id 手头就有。

### 2.4 参考项：pi / pi-web 怎么管「开关」（2026-12-24 读码；pi `44c44ee`、pi-web `5a4db491`）

**先分清 `extensions`（扩展）和 `packages`（包）：** pi 的 extension 是 TypeScript 行为模块 —— 订阅生命周期事件、注册工具 / 命令 / UI / provider，是真正被加载执行的代码（`packages/coding-agent/docs/extensions.md:3-19`）。package 是**分发单位**：一个普通目录或 npm 包，里面有 `package.json`，可放 extensions、skills、prompt templates、themes（`packages/coding-agent/docs/packages.md:1-5、46-74`）。`~/.pi/agent/extensions/hello.ts` 可以是一个**不走 package 的独立扩展**。statve 目前只有「扩展文件」这一层，**没有 package 机制**；C137 的「扩展」tab 只管 `~/.statve/extensions/` 下的单个文件，不是 pi-web 的 Plugins（package）页。

- **两家都不在配置页试跑扩展。** pi 的 `pi config` 只用 `DefaultPackageManager.resolve()` 解析文件路径和启用规则（`packages/coding-agent/src/package-manager-cli.ts:1026-1031`；`package-manager.ts:1023` 起），不 import 扩展、不调工厂。代码真正执行是在会话加载时：`ResourceLoader.reload()` → `loadExtensionsCached` → `loadExtension` → `await factory(load.api)`（`core/extensions/loader.ts:673-710`）。pi-web 的 `/api/plugins` 也只 `resolve()` 后按 enabled 资源计数；它给独立扩展的状态写的是 `extension.enabled ? "loaded" : "disabled"`（`components/PluginsConfig.tsx:531-533`）——那个 loaded 只是「已启用」，没有验证真的加载成功。⇒ **配置管理只读配置状态；加载代码的成本留给真实会话**，别再额外做一份全量自动体检。

- **pi-web 的插件页只给 package 开关，不给独立扩展开关。** `components/PluginsConfig.tsx:70` 的注释直接写着「Standalone extensions have no switch here」；`StandaloneExtensionDetail`（`:531-556`）只有状态和路径，没有按钮。API 也只是把 `resolved.extensions` 的 `enabled` 读出来（`app/api/plugins/route.ts:344-351`）。
- **package 的停用记在 `settings.json` 的 `packages` 条目里。** `app/api/plugins/route.ts:47-55` 把「extensions / skills / prompts / themes 四张清单都是空数组」认成 disabled；`:90-135` 关闭时把条目改写成这四个空数组，打开时删掉这四键（`autoload` 等其它键保留）。带资源过滤的 package 关掉会丢掉过滤条件，所以那里有专门的提示 / 跳过逻辑（`:68-78`）——这个坑不能照抄。
- **pi 本体（`pi config`）能开关顶层扩展，但不是搬文件，而是写 `settings.json` 的 `extensions` 覆写项。** `packages/coding-agent/src/modes/interactive/components/config-selector.ts:527-573` 对顶层资源写入 `-<pattern>`（停用）/ `+<pattern>`（启用）；`package-manager.ts:819-835` 解析 `-` / `+` / `!`；用户级设置文件是 `~/.pi/agent/settings.json`（`settings-manager.ts:195`）。模式按 agent 目录生成，例如 `-extensions/hello.ts`；**源文件原地不动**。文档也写明资源数组支持 `!pattern` / `+path` / `-path`（`packages/coding-agent/docs/settings.md:166`）。
- **对我们的含义：**
  - pi-web 没有现成的「独立 `.ts` 扩展开关」可以直接抄；我们这个页面是在补它没做的位置。
  - pi 本体说明「源码不动、停用记在配置里」可行（正是已选的 §3.2 方案 C）。代价是加载时要多读一份状态，文件被删 / 改名会留下无主条目。
  - pi-web 的 package 开关会改写并丢掉资源过滤，不能当通用模板。
  - 曾经提过的 `.disabled/`（把文件搬走）不是 pi 的做法，也会让设置页变成文件管理器；2026-12-24 已撤回。

## ③ C137 详细设计

### 3.1 页面形态

- 左侧 tab 加一项 **「扩展」**，建议顺序：`MCP server → 技能 → 扩展 → 模型`（能力类放一起，模型最后）。（左侧那行「以后还会有」已在 2026-12-24 整行删掉。）
- 形态继续用现有配置弹框：标题「扩展」+ 一行 hint（根路径来自服务端，不写死；`EXTENSIONS_DIR` 可能改了它）+ **列表 → 详情**。**布局、选中态、详情是侧栏还是替换视图，以 11.8 的静态 demo 为准**（本文件只定信息与行为）。
- **列表只显示两样**（用户 2026-12-24 定）：文件名（扩展 id = 文件名去掉后缀）+ `Switch`（已启用 / 已停用；样式同技能 / MCP）。**列表不放**状态（正常 / 失败）、失败原因、工具 / 命令、`卸载`，也不在切到 tab 时检查。停用的行整行变灰，同现有样式。
- 刚切到 tab 时**默认不选中任何一行**（右侧只有一句提示）；点一行才打开详情 —— 对应「选中指定扩展才展示详情」。
- **选中一行 → 打开该扩展的详情**：
  1. 文件名 / 扩展 id、完整文件路径；
  2. 详情标题右侧**同一行两个按钮：「检查」「卸载」**。只有「检查」这一个检查按钮，不写解释文字；没点过时不出现结果区。点了以后才出现「检查中…」→ 正常（工具名、命令名、`toolCallHandlers` 数量）或失败（错误原因 + 相关诊断）。结果只是这一次试跑，**不代表会话里的运行状态，不写盘、不缓存**；换选中的扩展、重新拉列表、文件变动或关弹框后作废。
  3. 「卸载」**也是同一行的独立按钮**（副按钮，不是文字链接）；**从列表行移到详情**。点了打开现有 `Modal` 的二次确认框（`size="confirm"`，叠在配置弹框上），**不是行内确认条**（见 3.4）。
- **检查只由按钮触发、只跑这一个**：切到 tab、点选某行、开关、刷新列表都不发检查；只有点当前详情的「检查」才发 `POST /api/config/extensions/check`，服务端只加载这一个扩展文件（见 3.3）。别的启用扩展完全不动。**停用的扩展也能点检查** —— 这是你明确点按钮的一次试跑，不改 enabled、不写名单、不建 / 不碰会话宿主。
- **检查的边界写进 `doc/extensions.md`，不写进界面**（用户 2026-12-24：「检查就一个按钮就好了，解释那么多干啥」）：只回答「这一个文件：能不能导入、默认导出是不是函数、工厂能不能跑完、自己注册了什么」。因为只加载它一个，看不到它和**另一个**扩展的工具 / 命令重名；跨扩展冲突、和内置工具重名等仍要看真实会话的诊断（`GET /api/extensions?sessionId=`）。结果区也不放「只代表这个文件…」之类的注脚。
- **空态**：说明「这台机器上还没有扩展」，给出根路径和「放一个 `.ts` 文件进去，再回来」的提示（同技能空态的写法）。不提供「安装 / 新建」按钮——本项没有安装通道。
- 页面底部保留现有两小句：**开关和卸载在「下一次请求」生效；正在跑的对话不受打扰**；**扩展与主程序同权限，只放可信代码**。不再解释检查会执行代码（作者文档 / 按钮 title 承载）。

### 3.2 「停用」存哪：`extensions.json` 记 disabled（2026-12-24 拍板：C）

**源文件原地不动。** 停用状态写在数据根的新配置文件里（和 `mcp.json` / `models.json` 同一层；`EXTENSIONS_DIR` 只换源码目录，不把状态文件散进去）：

```
~/.statve/extensions/hello.ts     ← 一直在原地，不改名、不搬走
~/.statve/extensions.json          ← 只有这一份状态
{ "disabled": ["hello.ts"] }
```

- 没有这个文件 = 全部启用。`disabled` 存的是相对 `<root>` 的文件名（第一层，v1 不递归）。
- 加载器每次加载时读它，按名字跳过；`_` 前缀规则不变。没有别的 `enabled` 字段。
- 为什么选它（而不是搬到 `.disabled/`）：配置开关就只改配置，不搬源码——路径、文件名、相对 import 都不变，诊断里的 `file` 也稳定。pi 本体也把顶层扩展的开关写在 `settings.json` 的 `extensions` 覆写项里（见 2.4），不动文件；我们只要一个简单名单，不需要它那套 glob / 多来源。
- 已撤回的 A 方案（`.disabled/` 子目录）：把开关藏在文件位置里，设置页得像文件管理器一样搬文件（路径变、冲突要处理），还把「配置」和「文件放置」混在一起。

**这个 JSON 什么时候更新（用户 2026-12-24 明确：不能跟着配置弹框打开）**：

1. 在「扩展」tab 点开关 / 卸载 → 这个请求里立刻写（原子写：同目录临时文件 + rename）。
2. **切到「扩展」tab**、发 `GET /api/config/extensions` 时 → 核对 `disabled` 与磁盘文件：名字已不存在的，从名单里删掉并写回（仅名单真有变化才写）。所以手动删 / 改名的失效条目，**下次打开这个 tab 自动修正**；不需要点按钮。
3. 普通对话 / 加载扩展 → 只读名单，不写盘；过期名字直接忽略、不影响加载。
4. 打开整个配置弹框（停在 MCP / 技能 / 模型页）→ **不碰扩展：不扫目录、不读扩展状态、不写 `extensions.json`、不跑扩展工厂**。
5. 不做文件系统 watcher：文件一删、JSON 不会那一刻变；等下一次切到 tab。

**语义与边界**：

- 状态按**文件名**记。只改内容、文件名不变 → 状态不变；把 `hello.ts` 改名成 `hi.ts` → `hi.ts` 不在名单里 = **默认启用**，旧 `hello.ts` 的失效条目下次切到 tab 时清掉。
- 删掉之后、清理之前又放回**同名**文件：仍按名单算停用（直到清理过或你在页面打开它）。要的就是“按名字记、默认启用新名字”。
- `extensions.json` 坏掉（解析失败）：**不能静默当成空名单**（那会把原本停用的全启用），也不自动覆盖；加载器 / 页面给诊断，按异常处理。
- 一次开关会让**所有会话的扩展宿主**释放（`disposeAllExtensionHosts`）：扩展是整目录加载的，没有「只卸载某一个」的接口。今天扩展状态本来就是会话内存态（C121 还没做），`/reload` 也会清。**正在跑的 run 手里还拿着旧宿主**，它会跑完；**新请求**才按新状态加载（与 `/reload force` 的既有约定一致）。
- 不调用 `runReload()`：那会连 MCP 一起重置，而且有活跃 run 时会拒绝；这里只释放扩展宿主，不需要重载 MCP。
- 并发：tab 里的 `busy` 一次只放一个写动作（其它开关也禁用），服务端动作里再做一次「文件还在不在 / 当前状态是否已变」的检查。今天不做跨请求文件锁（与技能开关相同）。

### 3.3 数据从哪来：切 tab 只 `GET` 列表；检查是详情里的单独 `POST`

- **不把 `extensions` 加进 `GET /api/config` 的返回**：打开配置弹框时仍只读 MCP / 技能 / 模型，不扫扩展目录、不做加载检查、不清理（用户 2026-12-24 明确：打开配置页面要更新的东西太多）。
- `ConfigDialog` 在 tab 切到 `extensions` 时才调用新增的 `getExtensionsConfig()`（`app/services/config`），**每次切到都重新 GET**（视图不缓存）；切走或关弹框 abort 在飞请求（沿用现有 `load` 模式）。
- 新路由 `GET /api/config/extensions` 的返回形状：

  ```ts
  {
    root: string;                       // 服务端给的根，供界面显示
    items: Array<{
      id: string;
      file: string;                     // 相对 root 的文件名，如 "hello.ts"（文件一直在这里，不搬）
      enabled: boolean;
    }>;
  }
  ```

- 服务端读盘顺序（**到此结束，不执行任何扩展代码**）：
  1. 读 `extensions.json`（缺 = 空名单；坏 JSON = 返回错误，不猜、不覆盖）；
  2. 扫 `<root>` 第一层的扩展文件（和加载器同一套文件谓词 / 同一个 `_` 规则），用名单算 `enabled`；
  3. **清理失效条目**：名单里已经没有对应文件的文件名删掉；名单真有变化才原子写回 —— 这就是「切到扩展 tab 时自动修正 JSON」。

  所以列表只有 `{ id, file, enabled }`，不返回 `status / error / tools / commands`；`GET` 也不 import、不跑工厂。
- **手动检查**：`POST /api/config/extensions/check`，body `{ file: string }`：
  1. `file` 必须是当前扫描到的扩展文件（同 3.4 的安全校验）；
  2. **只加载这一个文件**：沿用加载器的文件谓词 / jiti 选项 / 默认导出校验，再走同一个 `createExtensionHost` 路径执行它的工厂；用一个固定、不会撞真实会话的 sessionId 和非会话 cwd，不加载别的扩展；
  3. 调用任何 handler 都不调；**不写盘、不释放宿主、不进 `runtime` 会话宿主的单飞表**；用完即丢；
  4. 返回：

  ```ts
  {
    file: string;
    status: "active" | "failed";
    error?: string;
    tools: string[];
    commands: string[];
    toolCallHandlers: number;
    diagnostics: Array<{ extension: string; message: string }>;
  }
  ```

- 因为检查只加载选中的这一个，**它不会发现和另一个扩展的重名**；跨扩展冲突、与内置工具重名等仍看真实会话的加载诊断（`GET /api/extensions?sessionId=` 那条路）。检查不写盘、不缓存，每次点击都重新执行 —— 文件改了，下一次检查就看新内容。
- 实现「只加载一个」时给加载器加一个只加载指定文件的入口（复用同一套 jiti 选项 / 文件谓词 / 默认导出校验），**不许复制一份加载逻辑**；否则「检查成功但会话加载失败」又会变成两把尺子。
- 为什么不直接复用 `GET /api/extensions?sessionId=`：它要一个真实会话，取 / 建的是**该会话**的宿主，显示的是**那个会话**的运行期错误；管理页是全局的、和当前会话无关。**列表只回答「这台机器上有什么、开关是什么」；详情的手动检查只回答「这一个文件单独试跑会不会成功、注册了什么」**。运行期 `errors` / `lastError` 仍从 `/api/extensions?sessionId=` 看。

### 3.4 写接口、改动顺序与错误

- 三个方法都放同一个路由文件 `app/api/config/extensions/route.ts`：`GET`（切到 tab 时读 + 自动清理）、`PATCH`（开关）、`DELETE`（卸载），和 `skills` 路由的写法对齐（`app/api/config/skills/route.ts`）。**手动检查另放 `app/api/config/extensions/check/route.ts` 的 `POST`**（只读试跑，不写盘、不释放宿主）。
- `PATCH /api/config/extensions`：`{ file: string, enabled: boolean }`。`file` 必须是**当前扫描到的文件**（来自 `GET` 的相对文件名；先核对它在 `<root>` 里存在，再按它改名单 → 客户端传不进任意绝对路径 / `..`）。
  - 已经是要的状态 → `{ ok: true, changed: false }`，不写文件、不释放宿主。
  - 启用 = 从 `disabled` 里去掉名字；停用 = 把名字加进 `disabled`。**都不动 `.ts` 文件**。
  - 名单用原子写落盘（同目录临时文件 + rename）成功 **之后**才 `disposeAllExtensionHosts()`，返回 `{ ok: true, changed: true }`；界面接着再 `GET /api/config/extensions` 重新画。
  - 文件在动作途中消失 / 权限失败 → 4xx / 500 带人话；界面显示在那一行，不把开关动画当成成功。
- `DELETE /api/config/extensions?file=<相对文件名>`：先验证 file 是当前扫描到的文件；删除那一个入口文件（不删同目录辅助文件、不删根目录），同时从 `disabled` 名单里清掉这个名字；成功后再释放宿主。
- **卸载确认框**用现成的 `app/components/ui/modal`（`Modal`，`size="confirm"`）叠在配置弹框上（zIndex 比配置弹框高；嵌套的 Esc / Tab 焦点交给 Modal 自己的栈）。标题写文件名，正文写「只删这个入口文件，同目录的辅助文件会留下。不可恢复。」；底部 `取消` / `删除入口文件`。**不在详情里画行内确认条**。
- 服务端读写用同一套文件谓词和状态文件名，**抽出来给加载器和管理共用**，不能两处各写一份正则或各读一份状态（否则「页面显示启用了但加载器还跳过」这类 bug 一定出现）。
- 安全边界：只允许用户级目录（`config.paths.extensions`）；项目级 `.statve/extensions` 不读、不动。只接受扫描到的文件名；文件系统错误原样变成人能看懂的那一句。

### 3.5 `doc/extensions.md` 要跟着改的地方

- 现在 `:255` 说「没有启用开关」—— 要改成「在配置页的『扩展』tab 启用 / 停用；停用状态记在数据根的 `extensions.json`，源码文件不动」。
- 文件约定一节补：`~/.statve/extensions.json` 的 `disabled` 名单（缺 = 全开；文件名改名 = 新扩展默认启用）；`_` 仍只是辅助文件。
- 「失败时会发生什么」补：管理页**列表不显示加载状态**；进详情点「检查」才会单独试跑这一个扩展（会执行工厂、不调用 handler）；它不是运行期错误统计，失败 / 运行期错误去 `GET /api/extensions?sessionId=` 看。切到扩展 tab / 打开配置弹框其它 tab 都不执行扩展代码。作者文档要写「工厂别做有副作用的初始化」。
- 作者文档的「示例一览」不用变（我们没改任何扩展 API / 示例）。

## ④ C138 详细设计

只改「来源的表示」，不改工具清单、不跑任何新逻辑：

- `RequestToolView.origin` 改成 `"builtin" | "mcp" | "extension"`；新增可选 `extensionId?: string`（就像 MCP 的 `server?: string`）。
- `registerExtensionTools` 改成返回**真正注册进 `ToolRegistry` 的** `{ name, extensionId }[]`（撞内置 / MCP 被跳过的扩展工具不算；`extensionHost.extensionTools()` 里还含它们，不能直接拿来建映射）。`prepareModelRequest` 把这份 `registeredExtensionTools` 带上；`describeRequest` 用它建 `工具名 → 扩展 id` 映射，传给 `toToolView`。判断顺序：MCP 名集合 → 扩展名映射 → 其余 `builtin`。
- `tools-section.tsx`：`originLabel` 增加一档「扩展 · `<扩展 id>`」；下方 hint 补上这档的解释。`guidelines` / schema / 描述 / 展开行为完全不动。
- 不要动 `lib/agent/index.ts`；不要改扩展工具的注册顺序或 `toolRegistry.definitions()` 的输出。
- 验收测试：真 `describeRequest` 装配里放一个扩展工具，断言 `origin: "extension"`、`extensionId` 对；再放一个撞内置名的扩展工具，断言内置工具仍是 `builtin`（不回退成错标）；现有 builtin / MCP 两个用例仍过；没有扩展的会话不变。UI 的 label 函数如果有可单测的纯函数就补一条（没有不强行抽组件）。

## ⑤ 验收

### C137（做完可用 + 不误伤）

1. 打开配置弹框能看到「扩展」tab；根路径与 `config.paths.extensions`（含 `EXTENSIONS_DIR` 覆盖）一致；空目录有可照做的空态提示（放一个 `.ts` 文件进去，再回来），没有安装 / 新建入口。
2. **懒加载 + 只读列表**：只打开配置弹框（停在 MCP / 技能 / 模型页）时，不发 `/api/config/extensions`、不扫扩展目录、不跑扩展工厂、不写 `extensions.json`；切到「扩展」tab 才 GET，且这次 GET 只返回 `root` + 每项 `{ id, file, enabled }`，**不执行扩展代码，不返回 status / 工具 / 命令 / 错误**。手动删 / 改名后的失效 `disabled` 条目仍在这次 GET 里自动清理。
3. 列表只有文件名 + Switch（已启用 / 已停用）；选中一行进入详情，标题右侧一行有 `检查`、`卸载` 两个按钮。检查只有一个按钮、不写解释文字，未点过时没有结果区；`卸载` 是独立按钮，点它打开现有 `Modal` 的 confirm 确认框（不是行内确认条）。选行 / 切 tab / 开关 / 刷新列表都不会自动发检查请求。
4. 手动检查（正常扩展）：点「检查」**只加载选中的那一个** —— 另一个同时启用、且工厂会留下痕迹的扩展不被执行；结果显示正常、工具名、命令名、`toolCallHandlers` 数量；每次点击重查，不写盘、不复用上一次结果。
5. 手动检查（坏扩展，分别覆盖）：导入 / 编译错、默认导出不是函数、工厂抛错、非法注册名 —— 点检查能在详情里显示失败原因；同目录里正常的扩展不受影响。停用状态下也能点检查：结果不把 enabled 改成开、不写名单、不建 / 不碰会话宿主。
6. 检查边界：只加载单个扩展，不把「与另一扩展重名」算进这次检查；边界写进 `doc/extensions.md`，不再在界面写「单扩展试跑，跨扩展冲突看真实会话诊断」。
7. 关掉一个已启用扩展：`hello.ts` 仍在原处（路径、内容、文件名都不变）；`extensions.json` 的 `disabled` 多出 `"hello.ts"`；重新 `GET` 后该行开关为关；下一次请求时 `/api/chat/commands` 不再有它的命令、`/api/tools` 不再有它的工具；打开后名单移除、再次出现。
8. 停用状态跨进程重启 / `/reload` 保持；重启后仍不会加载它。
9. 正在跑的一轮对话中切换开关：这一轮用旧宿主跑完，不出现「工具突然没了」；下一轮才按新状态。
10. 卸载：点详情里的 `卸载` 按钮 → 用现有 `Modal` 的 confirm 确认框（明确说只删入口文件、辅助文件留下、不可恢复，给出文件名）；取消不删；确认后只删该扩展的入口文件，从 `disabled` 里清掉名字，列表里消失、详情跟着清空，下一轮不再加载。
11. 手动删 / 改名：删掉或改名一个已停用扩展后，**下次切到扩展 tab** 自动从 `disabled` 里删掉失效名字（以后打开整个配置弹框不会触发）；改名后的新文件名默认启用；失效期间加载器直接忽略、不报错。
12. 异常路径：文件已经不在 / 清单对不上 → 不 500，给行内提示；`extensions.json` 坏 JSON → 报错不猜、不静默重开；不能通过参数删到根目录外或项目级目录。
13. 原 MCP / 技能 / 模型三页的显示和开关回归通过；`GET /api/config` 的旧字段 / 消费者完全不变（扩展数据不进它）。
14. `tsc`、lint、全量测试、`check-plan` 过；UI 先出静态 demo 经你确认后才写 `app/` 实际样式。

### C138（来源不再说谎）

1. 一次请求里有用扩展注册的工具时，请求观察页的工具清单显示「扩展 · `<id>`」，不是「内置」；其 schema / 描述 / guidelines 与之前一致。
2. 内置工具仍显示「内置」，MCP 工具仍显示「MCP · server / MCP · 宿主」；没有扩展工具时不出现新档位。
3. 装配层测试固定：扩展工具的 origin / extensionId 正确；内置 / MCP 的旧断言不变。
4. `tsc`、lint、全量测试通过。

## ⑥ 已拍板（2026-12-24，没有待定项）

1. ~~停用用什么存？~~ **已定（2026-12-24）：** `~/.statve/extensions.json` 的 `disabled` 名单，源码文件不动；开关 / 卸载立刻写；**切到「扩展」tab** 时读并自动清掉失效名单；打开配置弹框不碰扩展。不再用 `.disabled/` 搬文件。
2. ~~管理页的状态怎么查？~~ **已定（2026-12-24）：不自动检查。** 切到「扩展」tab 只列文件 + 已启用 / 已停用，不运行任何扩展代码；选中某一行 → 详情 → 手动点「检查」才**单独试跑这一个**（只加载这一个文件，不调用 handler，不进会话）；停用的也能点。代价：列表不保证扩展能加载成功；跨扩展重名这种问题只能在真实会话诊断里看到。参考 pi / pi-web 的配置页也都不试跑（2.4）。
3. ~~卸载删到哪？~~ **已定（2026-12-24，选 A）：只删选中的入口文件。** 同目录辅助文件（如 `hello.ts` 引用的 `_hello-format.ts`）留下；确认框写明「只删入口文件」。系统不知道辅助文件归谁，自动删可能误删共用文件。
4. ~~停用的扩展能不能点检查？~~ **已定（2026-12-24）：允许。** 这是用户明确点按钮的一次试跑，不改 enabled、不写名单、不建 / 不碰会话宿主。停用只是为了平时不被加载，不是封禁。
5. ~~接受「只查一个」的盲区吗？~~ **已定（2026-12-24）：接受。** 单扩展检查发现不了与另一扩展的工具 / 命令重名、与内置工具重名、依赖某个真实会话工作目录等问题；边界写进 `doc/extensions.md`（不写进界面），真实会话诊断（`GET /api/extensions?sessionId=`）兜底。不为了查这些去加载全部启用扩展。
6. **界面文案（2026-12-24）**：检查区只放一个「检查」按钮，不写解释性副文（没有「尚未检查」占位、没有「只代表这个文件」注脚）；结果只在点击后出现。边界写进 `doc/extensions.md`，不占界面。
7. **按钮排布（2026-12-24）**：`检查` 和 `卸载` 放同一行（详情标题右侧），卸载也是独立按钮，不做正文里的文字链接。点了卸载用现有 `Modal` 的 `size="confirm"` 弹框确认，叠在配置弹框上；不是行内确认条。

静态原型已出 `workspace/prototype-extensions-admin.html`（2026-12-24）；按反馈收简后，用户 2026-12-24 确认「没啥问题」并要求开工。实现记录见 ⑧。

## ⑦ 明确不做（这次不塞进来）

- 不装 / 不下载扩展、不做扩展商店、不做 zip 导入；不通过网页编辑扩展源码（放在目录里是唯一安装方式）。**不引入 pi 的 packages 分发机制** —— C137 只管现有 `~/.statve/extensions/*.ts`，不管理 npm / git 包、打包或自动更新。
- 不做扩展签名 / 信任清单 / 权限提示器（v1 仍加载即信任；隔离是 C132）。
- 不做自动全量体检（切 tab / 点选 / 刷新都不执行扩展代码）；检查只由详情里的按钮触发、一次只跑一个。
- 不做跨会话的运行期错误汇总（详情的手动检查只是一次单扩展试跑；`/api/extensions?sessionId=` 继续管运行期诊断）。
- 不动扩展 API、不动 `examples/` 的示例语义、不动历史 / 会话格式、不动 `lib/agent/index.ts`。
- 不搬动 / 改名用户的扩展源码，也不做文件系统 watcher（只在下一次切到扩展 tab 时清理失效名单）；不递归扫子目录；`_` 开头的文件的规则不变。

## ⑧ 实施记录（2026-12-24）

- **状态文件 / 加载**：新增 `lib/extensions/state/index.ts`（`<数据根>/extensions.json`；缺 = 空名单；坏 JSON / 形状错抛错、不覆盖；原子写）。`lib/extensions/loader/index.ts` 新增 `disabled` / `only` 选项，并把 `listExtensionFiles` / `extensionIdForFile` 共享给管理页；`host` 透传 `disabled`；`runtime` 每次建宿主读状态，状态坏时走空宿主 + 诊断。
- **管理逻辑**：`lib/extensions/admin/index.ts` —— `listExtensionsConfig`（列 + 自动清 stale）、`setExtensionEnabled`、`removeExtension`、`checkExtension`（只加载选中的那一个；不调用 handler、不进城宿主表）。
- **API**：`app/api/config/extensions/route.ts`（GET / PATCH / DELETE）与 `app/api/config/extensions/check/route.ts`（POST）。写成功之后才 `disposeAllExtensionHosts()`；GET 只返回 `{ root, items: [{ id, file, enabled }] }`。
- **界面**：`app/components/config-dialog/extensions-pane.tsx` + `.module.css`；ConfigDialog 新增「扩展」tab（`MCP server → 技能 → 扩展 → 模型`）。只有切到该 tab 才挂载并 GET；列表只显示文件名 + `Switch`；详情同一行 `检查` / `卸载`（`Button` 小号），检查后才出结果；卸载用现有 `Modal`（`size="confirm"`、`zIndex=50`）。空态、加载、失败重试、行内开关失败、确认失败都接到界面。
- **C138**：`RequestToolView.origin` 增加 `extension` + `extensionId`；`registerExtensionTools` 返回**真正注册进 `ToolRegistry` 的**扩展工具（撞内置 / MCP 被跳过的不算），`describeRequest` 只按这份名单标来源；`tools-section` 显示「扩展 · id」并更新说明。
- **测试**：新增 state 3、admin 8、loader 2、runtime 2；request-view 新增「扩展来源 + 撞内置回归」1 条。全量：`132 passed | 1 skipped`、`1756 passed | 2 skipped`；`tsc --noEmit`、`eslint .`、Prettier 全过。未动 `lib/agent/index.ts`。

### 交付后补修（2026-12-24，真机）

- **现象**：手动删掉全部扩展后点 `/reload`，旧扩展命令还在面板里，执行报未知命令；刷新页面才消失。
- **根因**：`/reload` 成功后重取命令快照的逻辑只写在 `submit()`（手打回车）那条路；从 `/` 面板选中 `/reload` 走 `pickCommand()`，那条路直接 `onRunCommand`，没有刷新前端命令快照。服务端宿主已清空，所以旧命令按钮点下去变成 400。
- **修法**：`app/lib/use-command-menu.ts` 抽出 `runCommandAndRefresh(line)`，`pickCommand()` 与 `submit()` 共用；成功后只对 `reload` 重取命令清单。这样从面板选 `/reload` 与手打 `/reload` 行为一致，不用刷新页面。
- **验证**：`tsc --noEmit`、ESLint（该文件）、Prettier（该文件）通过。前端 hook 无 jsdom 测试基建，未新增测试；改动没有视觉变化。
