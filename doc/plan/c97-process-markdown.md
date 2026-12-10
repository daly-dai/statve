# C97 · 过程里的中途叙述改走 Markdown（甲方案）

> 池子行原文：**过程里的中途叙述改走 Markdown**：模型在工具调用之前写下的正文（如「分析完再提问」那一整段）现在按纯文本输出 —— `**`、`##`、表格管道符全是字面量，换行还被折叠；改为走 `<Markdown>`，字号仍 13px、标题只加粗不放大、表格压到 12.5px（**只修渲染，不改「算过程还是算回答」**）
> 提取进迭代：I7（2026-12-09）。

## 一、需求（池子行原文）

用户 2026-12-09 原话：「为什么这段内容没有进行md的渲染」（附截图：sdesign 会话里一整段 `**约定**` / `## 标题` / `|表格|` 原样显示）。

## 二、依据

### 2.1 现场（2026-12-09 实测，会话文件原文）

sdesign 会话 `s_2026-12-09T12-14-22-044Z_9s3hyx`，第 14 条助手消息：

```
content = [ reasoning 3,144 字 ] [ text 1,964 字 ] [ toolCall: ask_user_question ]
stopReason = toolUse
```

第 16 条（`stopReason = stop`）：`reasoning 1,590 + text 1,056` —— **这才是最终回答**。

⇒ 1,964 字那段被判成 `kind: "text"` 的过程步骤，由 `app/components/transcript/step-view.tsx:35-37` 用 `<p>` 原样输出：`**` / `##` / 反引号 / `|` 全是字面量；`.processText` 也没有 `white-space` 规则 ⇒ 换行被浏览器折叠成一团。

### 2.2 为什么当初这么切（C57 的原文，别当它是 bug）

`doc/plan/chat-surface-dsh-alignment.md:441`：最终回答 = 回合内**最后一条**助手消息里、**最后一个非文本块之后**的文本；中途叙述算过程。

它不是随手定的，是循环语义的投影 —— `lib/agent/index.ts:265-269`：**有工具调用就不是结束**。第 14 条要调 `ask_user_question`，所以那时写的东西只是「边想边说」；第 16 条零工具调用，循环才收尾。

### 2.3 为什么修渲染、不修划分（甲 vs 乙）

- **甲（本项）**：只换渲染路径。不改 `answerStartOf` ⇒ 所有会话的「过程 / 回答」划分一个字不动。
- **乙**：把「提问前的正文」提升为回答。要动 `answerStartOf`，影响面是所有会话，且要回答「提问前的分析到底算不算答案」这个语义问题。

用户 2026-12-09 先看原型（`workspace/prototype-c97-process-markdown.html`）、拍板**甲**。乙要改就单独立项。

### 2.4 先例（同一个文件里已经有答案）

`app/components/transcript/reasoning-row.module.css:76-91`：思考也走 `<Markdown>`，再用 CSS 把 `.markdown-body` 从 15px 压到 12px、标题收回同字号。**本项照抄这个做法**，只把 12 换成 13（中途叙述是正文，比思考重一档）。

## 三、详细设计

### 3.1 落点

| 文件 | 改动 |
|---|---|
| `app/components/transcript/step-view.tsx` | `kind === "text"` 分支：`<p>{step.text}</p>` → `<div className={styles.processText}><Markdown>{step.text}</Markdown></div>`（分派逻辑不动） |
| `app/components/transcript/step-view.module.css` | `.processText` 保持 13px / 1.7；新增 `.processText :global(.markdown-body)` 四条收口（见 3.2） |

### 3.2 收口值（全部从现有 token / 规则推，不新增色值）

| 元素 | 值 | 依据 |
|---|---|---|
| 正文 | 13px / 行高 1.7 / `--ink` | 与今天的 `.processText` **逐值相同**（继承） |
| 标题 `h1–h4` | 13px / 600，margin `1.1em 0 0.35em` | 照 `reasoning-row` 的做法：过程不是第二个回答区，标题**只加粗不放大** |
| 表格 | 12.5px | `.markdown-body table` 默认 14px，放进 13px 正文里会**比正文还大**；12.5 与 `.markdown-body pre code` 同一量级 |
| 代码块 `pre` | 12px | 同上，比正文让一档 |
| 行内 `code`、列表、引用、链接 | 走 `.markdown-body` 原规则（`0.85em` 自动跟着 13px） | 不覆盖 |

### 3.3 明确不做

1. **不改 `answerStartOf`**（乙）—— 用户拍板甲；想改单独立项。
2. **不改字数 / 不截断**：过程里的正文本来就给全文。
3. **不虚拟化、不懒渲染**：`<Markdown>` 本身是 `memo` 的（B17③）。
4. **不动折叠判据**：收起来只看头上那行。

### 3.4 风险与代价

- 展开态更高：这段从「一团字」变成约 40 行（含表格）；**折叠态零变化**。
- 表格在窄列里横向滚动 —— 与回答区同一套规则（`.markdown-body table` 自带 `display: block; overflow-x: auto`）。
- 过程与回答共用 `<Markdown>` ⇒ 将来换渲染器（如 streamdown）两边一起变，这是想要的。

## 四、验收

1. `tsc --noEmit` 0。
2. `eslint` 0 · `prettier --check` 0。
3. 全量单测绿（本项无新增用例，理由见 4.1）。
4. **真机**（`localhost:3000`，sdesign 会话）：展开过程组 → 标题 / 列表 / 表格 / 行内 code / 外链正常渲染；过程正文仍是 13px（不是 15px）。
5. **回答区不受影响**：同一会话第 16 条（1,056 字）仍按 15px 的 `.markdown-body` 渲染。
6. 无新 token / 无新色值：`git diff app/globals.css` 为空。

### 4.1 为什么没有单测

组件层测试基建（B8「前端单元测试」，未开始）还没有：仓库里没有 jsdom + Testing Library 的配置，为一处渲染改动去搭一套基建是本末倒置。

可测的纯逻辑（`buildTranscript` 的切分规则）本项**一个字没动** ⇒ 由既有 `app/lib/transcript/index.test.ts` 保证没有回归；渲染是否正确由**真机 + 原型对照**（`workspace/prototype-c97-process-markdown.html`）保证。这条缺口记在池子 **B8** 名下。

## 五、⚠️ 缺什么才能定案

无 —— 依据（现场实测 + 代码 + C57 原文）、详细设计、验收三格齐；用户 2026-12-09 已看过原型并拍板甲方案。

## 六、实施补记（2026-12-09）

- 落点与 3.1 完全一致，两处：`step-view.tsx` 的 `kind === "text"` 分支 + `step-view.module.css`。分派逻辑（`if kind`）没动，`buildTranscript` 一个字没改。
- 真机（`localhost:3000`，sdesign 会话 `s_2026-12-09T12-14-22-044Z_9s3hyx`）：展开过程组后，过程内 `.markdown-body` 的 computed 字号 **13px / 行高 22.1px**；DOM 里出现 **7 个 `h2`**（你的库实际是什么 / 为什么下半年突然没人提了 / 哪些还在升值… ）、**1 张 6 行表**，以及 `<strong>` 与行内 `<code>`；同屏回答区仍是 **15px** —— 两级字号分开，正是这次要的。
- 一个值得记的现象：改前这段是「一团字」（换行被折叠），改后**同屏高度涨了约 40%**（表格 + 标题间距）。因为折叠态不受影响，日常滚动成本只在"主动展开"时付。
- 边界没变：`answerStartOf` 未碰 ⇒ 「提问前的分析算过程」仍是 C57 的决定；要改成「算回答」按 2.3 的乙方案单独立项。
