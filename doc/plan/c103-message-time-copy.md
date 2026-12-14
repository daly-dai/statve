# C103 —— 消息底部：时间 + 复制

> **池子行原文**（`PLAN.md` §7.3.3 的第一格，2026-12-14 入池）：
> **消息底部：时间 + 复制** —— 用户气泡下方加「发送时间 + 复制」，AI 回答下方加「返回时间」，两侧互为镜像（用户：时间在左、复制在右；AI：复制在左、时间在右）。
>
> 状态只在池子那一格，这里不写。文件里的「设计」与「验收」两节齐了才算定案（`AGENTS.md` 第 10 条）。

---

## 一、需求（用户原话，逐字）

用户 2026-12-14 在会话里说：

> 消息对话框  用户发出的消息 底部加上复制的功能和发送时间 。ai回复的消息也要加上返回的时间。 且用户发出的消息：左边是时间，右边是复制的icon，右对齐。ai回复的消息  右边是时间 左侧是复制的icon  左对齐。先加上plan

拆成四条判据（后面设计与验收都对着这四条走）：

| # | 判据 | 落在哪 |
|---|---|---|
| R1 | 用户消息**底部**有「复制」功能 | 气泡下方一行，复制 `turn.prompt` 原文 |
| R2 | 用户消息**底部**有「发送时间」 | 同一行的左端（时间 = 那条 user 消息落盘的 `timestamp`） |
| R3 | AI 回答**底部**有「返回时间」 | 回答下方一行的右端（时间 = 回合内最晚消息时间戳，有回答时即回答流完的时刻） |
| R4 | 两种消息**互为镜像** | 用户行：时间在左、复制在右、一簇贴右；AI 行：复制在左、时间在右、一簇贴左（"整行撑满"后来被 R11 否掉，以 R11 为准） |

### 1.1 第二遍更正（同日，看完 v1 原型之后）

用户看完第一版原型后说：

> demo不对  应该是 这些操作按钮和时间都是 展示在消息框的底部  鼠标hover的时候才能看见

⇒ 对上一版的两条否定（这是**本项现在的硬约束**）：

1. **位置**：时间和复制是**同一块**，住**消息框的底部**（不是散在消息旁边，也不是时间常驻在别处）。
2. **显隐**：**两者一起**只在鼠标悬停（hover）时出现。上一版把时间做成常驻——错。

新增判据：

| # | 判据 | 说明 |
|---|---|---|
| R5 | 时间与复制**同一块**、**同一时刻**出现 | 不允许"时间常驻 / 复制悬停"这种混搭 |
| R6 | 悬停**这条消息**才现，移开就消失 | 悬停目标 = 这条消息本身（气泡 / 回答），不是整轮 |
| R7 | 出现时**不许把下面的内容顶下去** | 高度一直占着，只翻透明度（见 4.4） |

### 1.2 第三遍（同日，看到 v2 之后）

> 底部的操作项不需要和聊天框一样的背景颜色 。操作行的背景颜色和 背景一样就好了

⇒ 这条把"这块住哪"定了：动作行**不吃气泡那块灰底**，背景 = 页面底色。

| # | 判据 | 说明 |
|---|---|---|
| R8 | 动作行**不在气泡的着色块里**、自身背景透明（`background: none`） | 就是 v2 里被否掉的"框内底部"—— 行会吃到底色（`--surface-bubble`）。⇒ 定案：**行在气泡下方** |

### 1.3 第四遍（同日，看到 v3 之后）

> 1、操作行不需要边框  2、用户聊天框 时间和复制操作按钮 中间大概gap32  整体右对齐。3、ai聊天框底部操作行，时间和操作按钮  gap 32  左对齐  不要两边对齐

⇒ 三条都是**布局与描边**，逐条落成判据（其中第 3 条推翻了 v3 的 `space-between`）：

| # | 判据 | 说明 |
|---|---|---|
| R9 | 动作行**没有边框**（`border: 0`，也不许画描边 / 分隔线） | v3 原型里那圈是"框出新增"的标注框，属于原型工具，**不是设计**；实现里连它都不该有 |
| R10 | 时间与按钮相距 **32px** | 用户给的数；实现落在 `gap` 上（见 4.4 的 -8 补偿，保证"文字 ↔ 图标"视觉就是 32） |
| R11 | 两件东西是**一簇**，整簇贴住自己那一侧：用户贴右、AI 贴左；**不做两边对齐** | 推翻 v3 的 `justify-content: space-between` |

---

## 二、依据（一手来源，逐条可查）

### 2.1 参考项目怎么做的

| 结论 | 出处（一手源码） |
|---|---|
| 用户消息底部行 = **靠右**、复制按钮**悬停才现**、时间**常驻**在最右 | pi-web `components/MessageView.tsx:503-631`：`justify-content: flex-end`；复制按钮 `:511-514`（`opacity: hovered ? 1 : 0`）；时间 `:630`（`fontSize: 10, color: var(--text-dim)`） |
| AI 回答底部行 = 复制在**左**、时间用 `marginLeft: auto` 顶到**最右**、整行 `flex / gap 8 / margin-top 4` | pi-web `components/MessageView.tsx:925-968`（行容器 `:925-927`，复制 `:933-965`，时间 `:966-968`） |
| 时间的写法：**今天只写时分**（`14:32`），跨天带日期、跨年再带年份；实现是纯函数 `formatTime(ts)` | pi-web `components/MessageView.tsx:236-247` |
| **流式尾巴不显示时间**（"还没返回"），且一轮里只给最后一条 assistant 消息挂时间 | pi-web `components/ChatWindow.tsx:1022-1035`（注释原话："Hide on the currently-streaming tail (the streaming bubble owns the live timestamp)"） |
| 尺寸先例：**22px 高 / 11px 字 / 图标 11 / ✓ 反馈 1.5s 复位** | pi-web `MessageView.tsx:515-543`；本项目 C61 已经照这个值落地（`answer-actions.module.css`） |
| 中文短标签的可用先例：`复制` / `已复制`、`复制成功` | DSH `packages/client/ui-chat/tests/chat-branch-tails.client.spec.tsx:256-313`（`aria-label` 在「复制」/「复制成功」之间切换） |
| **DSH 不显示消息时间戳**（只有复制） | DSH `packages/client/ui-chat/src/` 里 grep `timestamp` / `时间` / `toLocale` **零命中** ⇒ 时间这一半只能抄 pi-web，不能声称"抄 DSH" |

⚠️ **与 pi-web 的三处故意不同**（都在实现里写一句注释，免得下个人以为是抄错）：

1. 用户行的顺序：pi-web 是「复制在左、时间在右」（`flex-end` 里先按钮后时间）；用户 2026-12-14 明确要「时间在左、复制在右」。
2. 时间的可见性：pi-web 里时间**常驻**（`:630` / `:966` 只受"是不是最后一条回答"控制，不受 hover 控制）；用户 2026-12-14 第二遍明确要**和复制一起悬停才现**。
3. 间距：pi-web 是 `gap 8`（用户行）/ `gap 8` + `marginLeft:auto`（回答行）；我们按用户 2026-12-14 第四遍改成 **`gap 32` 且整簇贴一侧**——"不要两边对齐"是明确的否决策略。

### 2.2 我们自己的数据事实（时间从哪来、可不可靠）

| 事实 | 出处 |
|---|---|
| 用户消息的 `timestamp` = **服务端收到这句话时**写的（`createUserMessage` 里 `Date.now()`） | `lib/message.ts:27-33`；调用点 `app/api/chat/route.ts:106` |
| 助手消息的 `timestamp` = **这次模型调用流读完、装配最终消息时**写的 | `lib/deepseekModel/index.ts:425-433`（`buildStreamMessage` 的返回）；中止路径 `:246-255` 同样在收尾时写 |
| 消息时间戳**落盘**（会话 JSONL 每条 `{type:"message", message:{…, timestamp}}`），所以**刷新 / 重开历史会话也算得出来** | `doc/plan/chat-surface-dsh-alignment.md` 的 4.15 勘误表（实测 23 条消息缺 timestamp 的 0 条） |
| 一个回合里有**多次模型调用**（每次工具调用停一次）⇒ 用时取回合内最早/最晚时间戳之差；「回答返回时间」应取**最晚**那一端 | `app/lib/transcript/index.ts:128-139`（`durationMs` 的注释与 `durationOf()` 实现） |
| 当时**明确划出过范围**：时间戳不在 C57 / C61 里 | `doc/plan/chat-surface-dsh-alignment.md:555`（"明确不做"清单里写着「时间戳」）· 池子 C61 行 |

### 2.3 一条被推翻的旧判断（别再翻案）

池子 C61 那一行、以及 `chat-surface-dsh-alignment.md` 4.14 的表里都写着：

> 「不跟时间戳 —— 我们的 assistant 时间戳是发送时刻，4.13 已判不可靠」

**这句是错的**，4.15 已经勘误并在代码里核实（`lib/deepseekModel/index.ts:425-433`：`timestamp` 在流读完才写）。它今天没造成事故，只是因为 C61 当时压根没做时间。**本项开工时顺手把这两处旧话划掉**（改成一个指向 4.15 的注），否则下一个人读到会再犹豫一次。

### 2.4 既有的 UI / 令牌约定（不许自创）

| 约定 | 出处 |
|---|---|
| 动作行 22px 高 / `padding 3px 8px` / 半径 5 / 图标 11 / `::before inset -5px` ⇒ **视觉 22、命中 32** | `app/components/transcript/answer-actions.module.css`（C61 定案） |
| 悬停显隐用**属性选择器**跨模块选：`.turn:hover [data-role="answer-actions"]`（CSS Modules 会哈希类名，跨文件写类名指不到，失败是**静默**的） | `app/components/transcript/index.module.css:53-61` + `doc/plan/code-size-budget.md` 8.6.1 |
| 次要读数（回执）的写法：`--font-mono / 11.5px / --ink-faint` | `app/components/transcript/process-group.module.css:66-72`（`.processMeta`，步数） |
| `--ink-faint` 的第三类合法用途 = **用户不用读的次要读数**（会话行时间、过程摘要） | `app/globals.css:65-71` |
| 命中区下限 `--hit: 34px`；22px 的按钮靠 `::before` 外扩到 32 | `app/globals.css:107-109` + C61 定案 |
| 系统播报（`/mcp` 命令结果，C85）的时间已经在卡片头里，但用的是**自己的私有** `formatClock` | `app/components/transcript/notice-card.tsx:36-42`、`:96-101` |

---

## 三、原型（形态先给看，确认后才写 `app/`）

**文件**：`workspace/prototype-message-meta.html`（单文件、内联样式、双击可开；改前 / 改后并排）。

**脚本维护说明**：它是"讨论时的东西"，落地方案定下来后**不必保留**；结论必须当场抄进本文档与代码注释（`AGENTS.md` 11.8）。

### 3.1 已经按用户的话定死的三条（v2 不再给开关）

| 项 | 定案 | 依据 |
|---|---|---|
| 显隐 | **时间与复制同一块、一起悬停才现**；键盘 Tab 到达时由 `:focus-within` 现身 | 用户 2026-12-14 第二遍原话（"这些操作按钮和时间都是 … 鼠标 hover 的时候才能看见"）；R5 / R6 |
| 排布 | **一簇，不做两边对齐**：用户「时间 32 复制」贴右；AI「复制 32 时间」贴左 | 用户 2026-12-14 第四遍原话（"不要两边对齐"）；R10 / R11 |
| 复制按钮 | **只有图标**（不带「复制」二字），可达性由 `aria-label` + `title` 兜 | 用户原话「复制的icon」；这一行已经有时间，再加文字就变成第二个工具栏 |
| 底色 | **透明 / 页面底色**（不吃气泡的 `--surface-bubble`） | 用户 2026-12-14 第三遍原话；R8 |
| 边框 | **没有**（`border: 0`） | 用户 2026-12-14 第四遍原话；R9 |

**时间格式**（不需要开关）：今天 `14:12`；跨天 `12月13日 21:40`；跨年 `2025年12月13日 21:40`。缺时间戳 = **什么都不显示**（不编数字，沿用 4.15 的定案）。

### 3.2 「这块住哪」已定案（2026-12-14 第三遍）

v2 原型里留过两个读法（甲 · 气泡里面底部 / 乙 · 气泡下方贴边）。用户第三句话（"背景颜色和背景一样"）直接选了**乙**：住在气泡里面就必然吃到底色，而用户明确不要那个底色。

```
乙 · 气泡下方（定案）                       回答（本来没有框）
          ┌──────────────────────┐
          │ 用户那句话            │
          └──────────────────────┘
              14:12  ←32→  ⧉        ← 无边框 / 透明底 / 悬停才现 / 整簇贴右

回答正文…
⧉   ←32→   14:13                  ← 无边框 / 透明底 / 悬停才现 / 整簇贴左
```

副作用（如实记下）：气泡按自己的文字收窄（`width: fit-content`），所以**短消息 + 带日期的时间**可能出现"这一簇比气泡宽"—— 时间会伸到气泡左沿之外一点点（整簇是贴右的）。原型里第二条（"好" + 今天时分）与最后一条（带日期）就是专门用来看这个的。真要收窄，只能让气泡跟着变宽，那是另一种取舍，等真机看效果再说。

---

## 四、详细设计

### 4.1 数据层：回合要能回答「回答是什么时候回来的」

`app/lib/transcript/index.ts`：

- 新增 `TranscriptTurn.answeredAt?: number` —— **这一轮回答写下的时刻**。
  - 取值 = 回合内**最晚**消息时间戳（与 `durationMs` 的右端同源）；
  - **只在 `answer !== ""` 时给值** —— 没有回答就没有"返回时间"，判据住在数据层，视图不再重复判断；
  - `undefined` = 缺时间戳 / 没有回答 ⇒ 界面不渲染时间（不编数字）。
- `durationOf()` 拆成 `timeRangeOf(messages)` 返回 `{ startAt, endAt }`（同一次遍历、一次提取），`durationMs = endAt - startAt`、`answeredAt = endAt`。**不新开第二次循环**（两条事实同源才不会互相矛盾）。
  - ⚠️ 保持 `durationMs` 的现有数值不变（有单测盯着：`index.test.ts` 的 `durationMs` 用例）。

为什么不是「取最后一条 assistant 的 timestamp」：一个回合里有多条 assistant 消息（每次工具调用停一次），"最后一条"在有工具结果时才成立；取 max 与 `durationMs` 用的是同一个判据，两处不会打架。代码注释里要写清这个取舍。

### 4.2 格式化：一个纯函数，住在 transcript 模块

`app/lib/transcript/index.ts` 新增：

```ts
/** 时刻的唯一写法：今天 14:12 / 跨天 12月13日 21:40 / 跨年 2025年12月13日 21:40；缺时间戳 = "" */
export function formatMessageTime(timestamp?: number, now: number = Date.now()): string
```

- **纯函数**（`now` 从参数进来，便于单测）；住这里而不是 `app/lib/format.ts`，因为它和 `formatElapsed` 是同一类东西（回合的读数），且这个模块已经有测试（`AGENTS.md` 6.5）。
- 与既有的 `formatClock`（`app/lib/format.ts:45-50`）**分工不同**，不要合并：那个是 `17:06:03`（带秒，侧栏 / 轨迹的"钟"），这个是"回执"，到分钟。
- ⚠️ **不要再造第二套写法**：`notice-card.tsx:96-101` 的私有 `formatClock` 删掉，改用 `formatMessageTime`（播报卡片头的时间跟着统一；唯一的行为变化是**跨天时会多出日期** —— 写进验收）。
- 输出示例（单测就照这张表）：`14:12` · `12月13日 21:40` · `2025年12月13日 21:40` · `""`。

### 4.3 组件：两侧共用一个动作行（`answer-actions` → `message-actions`）

`app/components/transcript/answer-actions.tsx` 改成 `message-actions.tsx` + `message-actions.module.css`（旧文件删除、`index.tsx` 换 import），导出 `MessageActions`：

```ts
type MessageActionsProps = {
  /** 要复制的内容：用户 = 这句话原文；模型 = 回答的 markdown 原文 */
  text: string;
  /** 这一侧的时刻（`undefined` = 不显示时间） */
  at: number | undefined;
  side: "user" | "model";
};
```

- **为什么一个组件而不是两个**：这两行是**镜像**，最容易出的事就是两边各自长、最后一边对齐错 2px。一个组件 + `data-side` 让"镜像"这条判据只有一处实现。
- 行结构按 `side` 分叉，**不用 CSS `order`**（order 会把 DOM 顺序和读屏顺序拆开）：
  - `user` → `<time>` 在前、复制按钮在后；
  - `model` → 复制按钮在前、`<time>` 在后。
- 复制逻辑原样搬：`navigator.clipboard.writeText(text)`；成功 → ✓ + 1.5s 复位；失败**静默**（剪贴板不可用时内容就在上面，手选也能复制 —— C61 的决定）。
  纯图标形态下失败/成功的反馈靠**换图标**（⧉ → ✓）与 `aria-label` / `title` 切到「已复制」。
- **时间与复制是同一块**：整行就是那个"悬停才现"的单元（`data-role="message-actions"` 挂在行上），父级一条规则同时翻两者的透明度 —— 不存在"时间常驻、复制悬停"的混搭（R5）。
- ⚠️ **悬停范围从"整轮"收窄到"这条消息"**（C61 是 `.turn:hover`）：用户 R6 要的是"鼠标悬停在**消息**上"；收窄之后，把鼠标放在过程组或另一条消息上时，这一条的按钮不会无辜亮起来。
- 无障碍：`<time dateTime={new Date(at).toISOString()}>`；复制按钮 `aria-label` = 「复制这条回答」/「复制这句话」，复制成功后变「已复制」；`title` 同步（鼠标用户看得到）。

### 4.4 布局与视觉（逐值，全部来自既有令牌）

**用户消息**（`app/components/transcript/index.tsx` 的 `.say`）—— 定案：动作行是气泡的**兄弟**（气泡下方），不吃气泡底色：

```jsx
<div className={styles.say}>
  <div className={styles.promptMsg}>
    <div className={styles.bubble}>
      <p>{turn.prompt}</p>
    </div>
    {/* 气泡下方：透明底，悬停这条消息才现身 */}
    <MessageActions side="user" text={turn.prompt} at={turn.at} />
  </div>
</div>
```

```css
/* index.module.css */
.say { display:flex; justify-content:flex-end; margin-bottom:14px; }
.promptMsg { display:flex; flex-direction:column; max-width:78%; }
/* 气泡按自己的文字收窄，不跟着动作行一起变宽（动作行因此可能比气泡宽一点，见 3.2 的副作用） */
.bubble { align-self:flex-end; width:fit-content; max-width:100%;
          /* 其余数值不变：padding 8px 14px / 半径 14 / 14px·1.6 */ }
```

**AI 回答**（同文件，`.answer` 之后）：外层给一个 `.answerMsg`（`display:flex; flex-direction:column`）当"这条消息"的悬停范围，里面是回答正文 + 动作行。
`at` 传 `live ? undefined : turn.answeredAt` —— 流式中"还没返回"，不显示时刻（§4.5）。

**行与按钮**（`message-actions.module.css`）：

| 项 | 值 | 来源 |
|---|---|---|
| 行 | `display:flex; align-items:center; gap:32px; height:22px; margin-top:4px`；`user → justify-content:flex-end`、`model → flex-start` | 一簇 + 32px + 贴自己那侧（R10 / R11）；`height` 固定 = 悬停不跳版（R7） |
| 行底色 | **`background: none`** —— 不许复用 `--surface-bubble`，也不许加 `--feed-*` | R8（用户第三遍原话） |
| 行边框 | **`border: 0`**（连 1px 分隔线都不画） | R9（用户第四遍原话） |
| 时间 | `--font-mono / 11.5px / --ink-faint / white-space:nowrap` | 继承 `.processMeta` 的读数写法 |
| 复制按钮 | **只有图标**（图标 11），22px 高 / `padding 3px 8px` / 半径 5 / `--ink-faint` → hover `--ink` + `--feed-hover` | 继承 C61 的尺寸，去掉文字 |
| 命中 | `::before { inset: -5px }` ⇒ 32 | C61（`--hit:34` 下的折中，已被接受） |
| 图标贴边 + 32 的补偿 | `.foot .acts { margin-inline: -8px }` —— 按钮左右各有 8px 内边距（那是 hover 底色的形状，不能砍）。抵掉它之后：① 视觉上「文字 ↔ 图标」正好 32（而不是 32+8）② 图标与消息边沿对齐（用户贴气泡右沿、AI 贴回答左沿） | 原型里量出来的；R10 |
| 显隐 | 整行 `opacity 0 / pointer-events:none`；`.promptMsg:hover` / `.answerMsg:hover` / `:focus-within` 时 1 | 用户第二遍原话（R5 / R6） |
| 动效 | `transition: opacity .12s`，`prefers-reduced-motion` 下关掉 | C61 |

**流式中**：`model` 侧整行照常（复制可用），但时间不显示（`live` 时传 `undefined`）；跑完那一刻时间出现 —— 与 pi-web 的"流式尾巴不显示时间戳"同一条判据。`user` 侧一出现就有时间（发送时刻早就定了），但仍然只在悬停时可见。

### 4.5 明确不做（防范围失控）

- 不改侧栏会话行的时间（`17:06:03` 带秒，C56 已定）。
- 不做相对时间（"3 分钟前"）：要定时刷新，且对话里"几点"比"多久前"有用；也不做时区切换。
- 不做编辑 / 重试 / 点赞 / 反馈（C62 等），不做"可配置按钮组"。
- 不动系统播报卡片的形态（只把它的私有 formatter 换成共享的）。
- 不落盘任何新字段（时间戳本来就在消息里）。
- 不给过程组里每一步加时间（那是另一件事，也没有需求）。
- ~~C61 的「失败 / 被打断 ⇒ 复制常驻」~~：按用户"一律 hover 才现"的话，**这一版删掉那个例外**（真要保留，加回一个 prop 即可，说一声）。

### 4.6 施工顺序（每步可运行）

1. 纯函数 + 单测先红：`formatMessageTime`（四条）· `answeredAt`（两条）。
2. `timeRangeOf` 重构 + 填 `answeredAt`（`durationMs` 现有单测必须原样绿）。
3. `message-actions` 组件 + CSS（两侧共用）。
4. `index.tsx` 接线（用户气泡下 / 回答下），旧 `answer-actions` 删除。
5. `notice-card` 收编 formatter。
6. 闸门：`tsc --noEmit` · 全量单测 · `pnpm lint` · `node scripts/check-icons.mjs` · `node scripts/check-plan.mjs`。
7. 真机（浏览器）逐条走验收 5.3。
8. 收尾：详案补实施记录、池子改 `已交付`、旧判断那两处划掉。

分支：`feat/c103-message-time-copy`（`AGENTS.md` 9.5）。⚠️ 当前 `feat/c63-icon-system` 上还有未提交的图标治理改动 —— **开工前先确认那条分支的去向**，别把两件事混进一个 commit。

> ⚠️ **2026-12-14 更新（开工前必读）**：C63 已经在 `feat/c63-icon-system` 上提交（`7320fae` feat + `62d0f0c` docs），但**尚未合回 `main`**；而本项要用的 `CopyIcon` / `CheckIcon` 住在 C63 新建的 `app/components/ui/icons/` 里，`main` 上**还没有这个目录**。⇒ **先把 C63 `merge --no-ff` 回 `main`，再从 `main` 拉 C103 的分支**，否则 import 直接断。（合不合由用户说，不能自己合。）


---

## 五、验收

### 5.1 单测（`app/lib/transcript/index.test.ts`）

| # | 判据 | 夹具怎么来 |
|---|---|---|
| 1 | 同一天 → `14:12` | 用 `new Date(2026, 11, 14, 14, 12)` 造时间戳，`now` 显式传同一天（纯函数，不读真实时钟） |
| 2 | 跨天 → `12月13日 21:40` | 同上，`now` 是 12-14 |
| 3 | 跨年 → `2025年12月13日 21:40` | `now` 是 2026 年 |
| 4 | 缺 / 非法时间戳 → `""` | `undefined` / `NaN` |
| 5 | `answeredAt` = 回合最晚消息时间戳 | 用**真实消息形状**（user / assistant / toolResult 各带递增 timestamp），与 `durationMs` 的既有夹具同源 |
| 6 | 没有回答（只有工具）⇒ `answeredAt` 为 `undefined` | 同上，回合里不出现最终文本 |

夹具纪律（`AGENTS.md` 11.5）：不手拼"真实数据里不存在的状态"；时间戳一律"从已有消息推导"，不凭空塞一个看起来对的数字。

### 5.2 闸门（机器判据）

- `node node_modules/typescript/bin/tsc --noEmit` 退出码 0
- 全量单测绿（当前基线 1300+ 用例；本条新增 6 条）
- `pnpm lint` 0 error 0 warning；`pnpm format:check` 退出码 0
- `node scripts/check-icons.mjs` 退出码 0（**不许新写内联 `<svg>`**，复制 / ✓ 都用 `app/components/ui/icons`）
- `node scripts/check-plan.mjs` 退出码 0（池子六格齐 + 文件存在）

### 5.3 真机（浏览器；剪贴板那一下必须**人点**）

| # | 场景 | 期望 |
|---|---|---|
| 1 | 发一句话（**不悬停**） | 气泡底部**什么都不显示**——时间和复制都不许露出来（R5 / R6） |
| 2 | 鼠标悬停在这条用户消息上 | 气泡底部浮出「时间（左）+ 复制（右）」；时间 = 发送时刻；**移开鼠标就消失**，且**下面的内容不位移**（R7） |
| 2b | 看这一行的底色 | 是**页面底色**，不是气泡那块灰（对照：把气泡和这一行的像素颜色并排看）——R8 |
| 2c | 量这一行 | 时间文字到图标**≈32px**；整簇贴右、**没有两边撑开**；放大看**没有任何边框 / 分隔线** —— R9 / R10 / R11 |
| 3 | 点复制 → 粘到输入框 | 粘出来 = 气泡原文（不是带前缀的格式化文本） |
| 4 | 悬停在回答正文上 | 底部浮出「复制（左）+ 时间（右）」，**整簇贴左**（不是横跨整列）；时间 = 回答流完的时刻 |
| 4b | 量回答那一行 | 图标到时间**≈32px**；整簇贴左（不是把时间顶到最右端）—— R10 / R11 |
| 5 | 点复制 → 粘到编辑器 | 粘出来是 **markdown 原文**（`##` / `**` 还在），C61 的行为没回退 |
| 6 | 回答还在流式 | 悬停时**只有复制**、**没有时间**（还没返回）；跑完那一刻时间才出现 |
| 7 | 刷新 / 切到昨天的会话 | 悬停后时间都还在；昨天那条带 `12月13日` 前缀 |
| 8 | 按停止 | 悬停照样能拿到复制与时间（不再有"失败常驻"）；尾部仍有「本轮被停止」 |
| 9 | 键盘 Tab | 焦点走到复制按钮时整行**现身**（`:focus-within`），回车能复制 |
| 10 | `/mcp` 播报卡片 | 头部时间仍显示（换成共享 formatter 后不许消失）；跨天时多出日期 |

> 真机启动：dev server 由用户手动 `pnpm dev`（或我这边申请更高权限自己起）；剪贴板在 Playwright 里没权限，**第 3 / 5 条留给人点一次**（先例：`doc/plan/request-inspector.md` 4.5 末行）。

---

## 六、⚠️ 缺什么才能定案

1. **形态已经没有待拍项了**：显隐（一起悬停才现）、排布（一簇 + 间隔 32 + 贴自己那侧，不两边对齐）、复制按钮（只有图标）、底色（透明 / 页面底色）、边框（没有）、位置（气泡下方）—— 全部按用户 2026-12-14 四遍原话定死（§1.1 / §1.2 / §1.3 / §3.1 / §3.2）。
   - ⇒ 原型确认之后，**三格齐（依据 · 详案 · 验收）**，可以直接开工。
2. 时间精度：默认**到分钟**（秒不显示）。用户若要秒，改 `formatMessageTime` 一处 + 三条单测。
3. 原型里"复制成功"的反馈在**纯图标**形态下只有换图标（⧉ → ✓，1.5s）。若用户希望有文字提示（如一闪而过的「已复制」气泡），那是另一种形态（会引入浮层定位），**不在本项范围**，需要单独拍。
4. （实施时才知道的）短消息 + 带日期时间时"行比气泡宽"是否可接受 —— 见 §3.2 的副作用；真机看一眼再决定要不要让气泡跟着变宽。

---

## 七、实施记录（2026-12-14，`338e8e5`）

### 7.1 终态清单（每一项都有结论，不留 `—`）

| 项 | 终态 | 落点 |
|---|---|---|
| 回合数据加「回答写下的时刻」 | **完成** | `app/lib/transcript/index.ts`（`TranscriptTurn.answeredAt`） |
| 一次遍历同源喂两个读数 | **完成** | `timeRangeOf()`（`durationMs` = 首尾差、`answeredAt` = 尾端） |
| 时刻的唯一写法（今天/跨天/跨年、缺省空串） | **完成** | `formatMessageTime()` |
| 消息底部动作行（两侧共用、悬停才现） | **完成** | `app/components/transcript/message-actions.{tsx,module.css}` |
| 用户气泡下方接线 | **完成** | `index.tsx` 的 `.promptMsg`（气泡 + 动作行是兄弟） |
| 回答下方接线（流式中不给时间） | **完成** | `index.tsx` 的 `.answerMsg` |
| 悬停范围收窄到「这条消息」 | **完成** | `index.module.css`（`.promptMsg` / `.answerMsg` + `:focus-within`） |
| 播报卡片收编同一个 formatter | **完成** | `notice-card.tsx`（跨天会带日期） |
| C61 的「失败 / 被打断常驻」 | **明确不做**（用户"一律 hover 才现"） | —— |
| 时间常驻 | **明确不做**（同上） | —— |
| 新落盘字段 / 相对时间 / 侧栏时间改造 | **明确不做** | 见 §4.5 |

### 7.2 与详案的差异（都是实施时才知道的）

1. **单测是 7 条不是 6 条**：`answeredAt` 3 条（有回答 / 没回答 / 缺时间戳）+ `formatMessageTime` 4 条（同天 / 跨天 / 跨年 / 非法）。
2. **`turn.at` 运行时可能不是数字**（老数据缺 `timestamp`），而类型写的是 `number` —— 不去改 `TranscriptTurn` 的公共形状，改由 `formatMessageTime(undefined)` 返回空串兜住（不编数字）。
3. **`.turn:hover` 那条旧规则删掉了**：C61 是"悬停整轮"，这次按用户要求收窄到"悬停这条消息"。行为变化：鼠标停在过程组上，回答的复制按钮不再亮起来。
4. **提交钩子会改文件**：commit 时 `lint-staged` 自动跑 `eslint --fix` + `prettier --write`（只动空白）；提交前手动闸门已全绿。

### 7.3 验收结果

- 单测：`app/lib/transcript` **33 通过**（+7）；全量 **1365 通过 / 2 跳过**（96 文件）
- 闸门：`tsc` 0 · `eslint` 0 · `prettier` 0 · `check-plan` ✅ · `check-icons` ✅ · 红线（`lib/agent/index.ts`）零改动
- 真机：用户 2026-12-14 看过原型与实现后回「没问题」；剪贴板两条按项目先例需要人手点，**未收到失败回报**
