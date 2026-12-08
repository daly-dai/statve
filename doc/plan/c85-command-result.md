# C85 · 命令结果区块：`/mcp` 走对话消息（`notice`）+ 横幅换行修复

## 一、需求（池子行原文 + 2026-12-08 的补充）

> **C85**（池子行原文）：「命令结果区块：命令输出现在住在转录稿里 ⇒ **空会话整块被 `display:none`**（实测元素在、文本对、rect 0×0）、非空会话被压成一行 12.5px 浅灰且换行丢失；另外**打完完整命令按回车只补空格不执行**（命令面板吃掉第一个回车）」

2026-12-08 用户补充（本条为本次切片的需求来源）：

> 「`/mcp` 的时候你现在就在底部生成的一个**没有换行**的文案。超过 5 个 MCP，这玩意看起来都费劲了。」
> 「mcp 相关的状态你直接**新增一个 AI 对话的形式返回**给我，这样内容也可以看的更清楚 ——
> 有哪些 mcp、干啥的、哪些已经连接、哪些还没有。」

⚠️ 本文件**只覆盖本切片**（`/mcp` 的形态 + 横幅换行）。C85 的另一半「**回车语义**」（打完命令只补空格不执行）**仍未拍**，见 §五。

## 二、依据

| 事实 | 出处 |
|---|---|
| `/mcp` 的文本**有**换行符（`\n` 拼的），丢在**渲染** | `lib/mcp/status` 的 `renderMcpStatus` 返回 `lines.join("\n")` |
| 它被塞进「上下文压缩提示」的样式里 | `app/components/transcript-pane/index.tsx:88-90`（`command.feedback` 渲染在 `.compacting` 内） |
| `.compacting` 是 **flex 行**、等宽 12.5px、**无 `white-space: pre-wrap`** ⇒ 换行被 HTML 折叠 | `app/components/transcript-pane/index.module.css:42-50` |
| **「既进历史、又不当普通对话」这条路我们走过一次** | `lib/types.ts:96-109` 的 `compactionSummary`，注释原文：「伪装成 user 会让前端把它当用户气泡渲染」 |
| 正常转录稿消息**支持多行** | `app/components/transcript/index.module.css:30`（`white-space: pre-wrap`） |
| `McpServerReadout.description` 定义了但**没有任何渲染** | `lib/mcp/status/index.ts:40-43` 只声明，`describeServer` 不用它 |

## 三、详细设计

### 3.1 一条新的消息类型：`notice`

```ts
export type NoticeMessage = {
  role: "notice";
  /** 哪一种播报。今天只有 mcp-status；留字段是为了将来别的命令要长输出时直接复用 */
  kind: "mcp-status";
  /** 已经渲染好的正文（多行纯文本）——**不经过模型**，所以不需要结构化 */
  text: string;
  timestamp: number;
};
```

**它是「历史里的一条」，但不是「对话」**。六个触点，每个都要显式处理（TS 的联合类型会把它们全点名）：

| # | 位置 | 要做什么 | 漏了会怎样 |
|---|---|---|---|
| 1 | `lib/types.ts` | 加进 `AgentMessage` 联合 | —（编译器会点剩下的名） |
| 2 | `lib/deepseekModel` 的消息转换 | **跳过**（永远不发） | 播报被当成对话发给模型 |
| 3 | `lib/summarize` 的 `serializeConversation` | **跳过** | 占摘要预算，还可能被摘要成废话 |
| 4 | `lib/session/store` 的 `stats` | 计入历史，但**不计**轮次 / 工具调用 | 侧栏轮次数飘 |
| 5 | `app/lib/transcript` | 渲染成「系统播报」卡片 | 视觉（按 11.8 先出 demo） |
| 6 | `messageText` / 会话标题与预览 | **跳过** | 标题变成「MCP：4 台（已连接 3…）」——同 `reasoning` 那个坑 |

⚠️ **旧会话兼容**：旧 `session.jsonl` 里没有这个 role ⇒ 读取端当它不存在，不许崩。用一条「老数据」用例钉住。

### 3.2 `/mcp` 的产物：一条 `notice`

内容结构（2026-12-08 用户已确认）：

```
MCP：4 台（已连接 3 · 连不上 1 · 已关闭 1）

✅ 已连接
  weather · 天气预报与逐小时预报 · 6 把工具
  parallel · 联网搜索、抓网页、图片搜索 · 7 把工具

… 连不上
  libgen · 搜书/论文/漫画 · 连不上，正在自动重试
      上次失败：spawn npx ENOENT

⏸ 已关闭
  myserver · 某个内部服务（在配置里关掉了，只有你能打开）

配置在 <路径>；改完敲 /reload 生效。
```

⇒ `renderMcpStatus` 要升级两件事：**按状态分组** + **每台带上 `description`**。
后者顺带补掉一处真缺口：`McpServerReadout.description` 一直有值但没人渲染。

⚠️ 这份文字 `/mcp` 与 `mcp_status` **共用**（C82 定的），所以模型看到的也跟着变好 —— 这是有意的，不是副作用。

### 3.3 其余命令（`/compact` / `/clear` / `/reload`）

**形态不变**（仍是一行横幅 —— 它们本来就一句话），只修换行：

- `.compacting` 拆成两个类：提示条（原样）与**命令结果块**（`white-space: pre-wrap`、`align-items: flex-start`、不再是 flex 居中行）
- 目标：多行的命令结果能正常换行显示，不再一条长句横穿屏幕

### 3.4 明确不做

- **不让所有命令都走 `notice`**（2026-12-08 用户选 A）：`/clear` 那种「我执行了」的反馈进历史反而是噪音
- **不做可点按钮**（点一下重连之类）：v1 纯文本，重连本来就是 `/reload` 的活
- **不改回车语义**（C85 的另一半，仍待拍，见 §五）

## 四、验收

**单测**

1. `notice` 的六个触点各一条：
   - 消息转换**不产出**任何模型消息（喂一条 notice + 一条 user，转换结果只有 user）
   - `serializeConversation` 跳过它
   - `stats` 的轮次 / 工具调用不变
   - `messageText` 返回空（标题/预览不掺入）
2. **旧数据兼容**：一份没有 notice 的旧 `session.jsonl` 照常读出来
3. `renderMcpStatus`：分组正确（已连接 / 连不上 / 已关闭）、每台带 description、0 台与「全部关闭」两种边界
4. `/mcp` 的产物是 **notice 而不是 success 文本**

**真机**

1. 敲 `/mcp`（6 台配置）⇒ 对话里出现一张播报卡片，**每台一行、带描述、分组清楚**
2. 刷新页面 ⇒ 那条播报**还在**（已落盘）
3. 紧接着问一句普通问题 ⇒ 模型**没有**引用过那条播报（确认没发给它）
4. 敲 `/compact` ⇒ 横幅仍正常，多行结果不再挤成一行
5. 回归：`tsc` 0 · `eslint` 0 · 全量绿 · 侧栏轮次数不变

## 五、⚠️ 缺什么才能定案

**本切片无阻塞**（三条决定已在 2026-12-08 拍完：`notice` / 不算统计 / 只 `/mcp`）。

**C85 的另一半仍未定**：打完完整命令按回车只补空格、不执行（命令面板吃掉第一个回车）。
两个候选（A 直接执行 / B 提示再回车）池子行里已记着，**需要用户拍** —— 它不阻塞本切片。
