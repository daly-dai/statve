// ============================================================
// 共享协议 —— Agent 的"语言"
// 前后端、loop、工具、存储全部基于这些类型通信
//
// 对应 teaching-agent/src/shared/protocol.ts
// ============================================================

import type { ApprovalMode } from "./approval-mode";

// --- 内容块 ---

/**
 * 新会话的默认标题（2026-11-17 用户定）。
 *
 * 三处共用同一个字符串，所以放在协议层（`lib/types.ts` 无 node 依赖，前后端都能引）：
 *   ① 服务端建会话时写进文件头（`lib/session/manager` 的 `create`）；
 *   ② 服务端在"用户发出第一条消息"后判断还能不能自动改名（`adoptFirstMessageAsTitle`）；
 *   ③ 前端判断"这还是一个新会话，右栏不显示标题"（`app/page.tsx`）。
 * 分成两处写就会出现"服务端叫新会话、前端认不出"的漂移。
 */
export const DEFAULT_SESSION_TITLE = "新会话";

export type TextContent = {
  type: "text";
  text: string;
};

export type ToolCallContent = {
  type: "toolCall";
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

/**
 * 模型的「思考」（DeepSeek 的 `reasoning_content`，其他家叫 thinking）。
 *
 * 为什么是一等内容块，而不是 `AssistantMessage` 上的一个字符串字段（2026-11-19 定）：
 *   ① **回传要按厂商原生字段发回去** —— 拼进 text 就再也分不清哪一段该走哪个字段；
 *   ② **前端流式要按块寻址** —— 增量落在哪一块，靠 `reasoning_update` 的 contentIndex；
 *   ③ DSH / pi 两家都是一等块（`llm/src/types.ts:74-78`、`ai/src/types.ts:436-444`）。
 *
 * ⚠️ 它**不是对话内容**：`messageText` 必须跳过它（否则标题/预览会掺进思考），
 * 压缩摘要也必须跳过它（见 `lib/summarize` 的 serializeConversation）。
 */
export type ReasoningContent = {
  type: "reasoning";
  text: string;
};

// --- 消息类型（联合类型） ---

export type UserMessage = {
  role: "user";
  content: TextContent[];
  timestamp: number;
  /**
   * 「这条不是你打的」标记（C8 T4）：有它 = 宿主按 `/名字` 手势注入的技能正文。
   *
   * 两个用处，缺一不可：
   *   ① 界面据此把它渲染成"已加载技能 X"卡片 —— 跟用户自己说的话一眼分开
   *   ② 手势**只扫没有这个标记的消息** ⇒ 注入件不可能触发下一次注入（防递归、防伪造）
   */
  source?: { kind: "skill-invocation"; name: string; baseDir: string };
};

export type AssistantMessage = {
  role: "assistant";
  content: Array<TextContent | ToolCallContent | ReasoningContent>;
  stopReason: "stop" | "toolUse" | "length" | "error" | "aborted";
  usage: Usage;
  timestamp: number;
  errorMessage?: string;
  /**
   * **产地**：这条消息是哪个端点 + 哪个模型产的（2026-11-19，C58）。
   *
   * 唯一用途：决定"历史里的思考要不要回传给模型"。规则（详案 4.17）：
   *   没有 origin（老数据 / MockModel）  → 不回传
   *   origin ≠ 本次请求 (baseUrl, model) → 不回传（换模型了）
   *   origin == 本次请求                 → 回传 reasoning_content
   *
   * 为什么是 `baseUrl` 而不是我们自己的 `provider` 标签：决定线上兼容性的是**端点** ——
   * 同一个 model id 走官方直连和走网关，行为可能不同（DSH 的"网关靠哈希恢复签名"那条坑）。
   */
  origin?: {
    baseUrl: string;
    model: string;
    /** 产地厂商 id / 协议；旧数据没有这两项仍按外来消息处理（C25） */
    provider?: string;
    api?: string;
  };
  /**
   * 厂商回放元数据（C25）：pi-ai 的 thinkingSignature / textSignature /
   * thoughtSignature / responseId 等。**引擎与 UI 都不读它** —— 原样存取，
   * 只有 PiAiModel 适配器解释。必须可 JSON 序列化（会话文件是 JSONL）。
   */
  replay?: Record<string, unknown>;
};

export type ToolResultMessage = {
  role: "toolResult";
  toolCallId: string;
  toolName: string;
  content: TextContent[];
  details?: unknown;
  isError: boolean;
  timestamp: number;
};

/**
 * 旧上下文压缩摘要（B2，2026-08-25 新增）。
 * 为什么独立类型而不是伪装成 user：摘要既给模型（作为指令参考）
 * 又给前端（要展示成"压缩卡片"）。伪装成 user 会让前端把它当用户
 * 气泡渲染（多轮后页面出现一大坨 user:/assistant: 前缀文本）。
 * 独立类型让两端各自处理：模型侧转换时伪装 user（模型无感），
 * 前端侧渲染成折叠卡片（用户看清"旧内容已压缩"）。
 */
export type CompactionSummaryMessage = {
  role: "compactionSummary";
  /** 被压缩的旧对话摘要（文本） */
  summary: string;
  /** 压缩前的估算 token 数 */
  tokensBefore: number;
  timestamp: number;
};

export type AgentMessage =
  | UserMessage
  | AssistantMessage
  | ToolResultMessage
  | CompactionSummaryMessage
  | NoticeMessage;

/**
 * 一条「系统播报」：命令的结果以**消息**的身份进入对话流（2026-12-08 · C85）。
 *
 * 为什么独立 role（照 `compactionSummary` 的先例）：它**既进历史、又不是对话** ——
 * 前端要把它渲染成一张可回看的卡片，而**模型永远不该看到它**（状态是给人看的；
 * 模型要查自己会调 `mcp_status`）。伪装成 assistant 会同时错两处：模型看到自己没说过的话、
 * 前端把它当普通回答渲染。
 *
 * ⚠️ 代价（诚实记）：新增 role 牵动 6 处 —— 消息转换 / 摘要序列化 / 统计 / 标题预览 /
 * 前端渲染 / 旧数据兼容。每一处都必须显式处理；好在联合类型会让编译器把它们全点名。
 */
export type NoticeMessage = {
  role: "notice";
  /** 哪一种播报：内置 `/mcp` 的状态，或扩展命令返回的文本结果（C117） */
  kind: "mcp-status" | "command-result";
  /** 已经渲染好的正文（多行纯文本）—— 不经过模型，所以不需要结构化 */
  text: string;
  timestamp: number;
  /** 仅 `command-result`：产生这条结果的命令名（不含 `/`） */
  command?: string;
  /** 仅 `command-result`：登记这条命令的扩展 id */
  extensionId?: string;
};

// --- 用量 ---

export type Usage = {
  input: number;
  output: number;
  totalTokens: number;
  /**
   * 输入里有多少 token 命中了 provider 的前缀缓存（C68，2026-11-25）。
   *
   * ⚠️ **缺席 = "这家 provider 没报"，不等于 0 命中** —— 所以是可选的，
   * 且适配层"没有就不写这个键"（不是写 0）。写 0 有两个后果：
   *   ① 语义上把"不知道"说成"零命中"，界面上会显示一个假数字
   *   ② 现有断言用 `toEqual` 比整个 usage 对象，多一个键当场变红
   *
   * 为什么不另存"未命中"：`未命中 = input − cachedInput`，存两个数等于两个
   * 事实源，它们可能互相矛盾。
   */
  cachedInput?: number;
};

// --- 工具定义 ---

export type ToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type ToolResult = {
  content: TextContent[];
  details?: unknown;
  terminate?: boolean;
};

// --- Agent 事件（13 种事件类型，前端逐条展示） ---

export type AgentEvent =
  | { type: "agent_start" }
  | { type: "agent_end"; messages: AgentMessage[] }
  | { type: "turn_start"; turn: number }
  | {
      type: "turn_end";
      turn: number;
      message: AssistantMessage;
      toolResults: ToolResultMessage[];
    }
  | { type: "message_start"; message: AgentMessage }
  | { type: "message_update"; message: AssistantMessage; delta: string }
  /**
   * 思考的逐段增量（C58 P3，2026-11-19）。
   *
   * 为什么单独一种事件而不是给 `message_update` 加 `channel` 字段：现有所有消费者
   * （`run-fold` / `trace-fold` / `trace-steps` / 若干测试 + 前端）都在消费
   * `message_update.delta`，加字段意味着每一处都要判，漏一处就把思考当正文渲染。
   * 新事件是**加法**：不认识它的消费者只会把它归进时间线（`observed`），不会误渲染。
   */
  | {
      type: "reasoning_update";
      message: AssistantMessage;
      /** 这段增量落在 content 的第几块（现在恒为 0；见 lib/model.ts 的说明） */
      contentIndex: number;
      delta: string;
    }
  | { type: "message_end"; message: AgentMessage }
  | {
      type: "tool_execution_start";
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
      /** 脚本内部调用的父工具调用 id；顶层调用没有这个字段（C69） */
      parentToolCallId?: string;
    }
  | {
      type: "tool_execution_end";
      toolCallId: string;
      toolName: string;
      result: ToolResult;
      isError: boolean;
      /** 脚本内部调用的父工具调用 id；顶层调用没有这个字段（C69） */
      parentToolCallId?: string;
    }
  | {
      type: "tool_permission";
      toolCallId: string;
      toolName: string;
      action: "allow" | "block" | "rewrite";
      reason?: string;
      originalArgs: Record<string, unknown>;
      args: Record<string, unknown>;
      /** 脚本内部调用的父工具调用 id；顶层调用没有这个字段（C69） */
      parentToolCallId?: string;
    }
  | {
      type: "compaction";
      summary: string;
      tokensBefore: number;
      firstKeptEntryId: string;
    };

// --- 任务（Phase 5 task 面板） ---
// todo 是会话事件不是独立存储（DSH 走读 07）：模型通过 todo_write 工具
// 整表替换维护，前端只读展示。三态对应 DSH/Reasonix 的 TodoItem。

export type TodoItem = {
  content: string;
  status: "pending" | "in_progress" | "completed";
};

// --- 会话存储条目（JSONL 会话文件的一行） ---
// **会话是线性日志，不是树**（C18 砍树，2026-09-14）：条目按写入顺序排列，
// 顺序就是对话顺序，读的时候从头读到尾即可，不需要任何指针。
// 为什么砍掉原来的 parentId + switchLeaf：那套分支结构**生产代码零调用**、
// 落盘从不记 leafId、而 loadOrCreate 又假设「最后一行就是叶子」——结构支持分支、
// 加载不支持，是个自相矛盾的"预挖空壳"（违反不变量 3）。实测 39/39 个会话文件
// 完全线性、0 悬空 parentId → 砍掉对现存数据是**可证明的 no-op**。
// 将来真要做「改一条历史消息、重跑」，追加 `{type:"leaf", leafId}` 条目即可
// （`todo` 就是同款先例：状态变更靠追加条目表达，不靠改历史行）。
// compaction 条目记录「旧消息摘要」：上下文超窗口时用它替代被压缩的旧消息。
// todo 条目记录「任务清单快照」：模型每次整表替换，取最后一条。
/** 会话配置里的模型指向（独立于 ModelRef，避免 lib 协议层依赖 models 模块） */
export type SessionModelRef = {
  provider: string;
  model: string;
};

/**
 * 当前会话级设置（C25）：只表示会话显式保存过的值。
 * 缺 `model` = 还没钉模型（只有旧日志可能出现）；缺 `reasoning` = 当前没有选定档位。
 */
export type SessionSettings = {
  model?: SessionModelRef;
  reasoning?: string;
  /** 审批（现在界面叫「权限」）模式；旧 settings 行没有这个字段 → 回退默认。 */
  approval?: ApprovalMode;
  /** 本次会话已允许的工具名（C146）：suggest 下这些工具不再逐次问。 */
  allowedTools?: string[];
};

export type SessionEntry =
  | {
      type: "session";
      // 为什么**没有** version 字段（2026-09-14 删的，别再加回来）：它曾经有
      // `version: 1`，但全仓库没有任何读取路径——就是 §1.2 诊断出的"预留字段"病。
      // 中途加过一版校验又撤了：那是**兼容性机制**，而探索期 + 存量数据已清空，
      // "多版本共存"这个需求不存在（不变量 3）。完整判据见 lib/session/store 的 writeHeader。
      id: string;
      timestamp: string;
      cwd: string;
      // 显示名（Phase 2 多会话）：可选；没有就回退用 id 显示。
      // 重命名只改这里，不改文件名——id 是身份，title 是给人看的名字。
      title?: string;
    }
  | {
      type: "message";
      id: string;
      timestamp: string;
      message: AgentMessage;
    }
  | {
      type: "compaction";
      id: string;
      timestamp: string;
      summary: string;
      firstKeptEntryId: string;
      tokensBefore: number;
    }
  | {
      type: "todo";
      id: string;
      timestamp: string;
      todos: TodoItem[];
    }
  | {
      /**
       * 会话级设置的完整快照（C25）：每次改设置追加一条，最新一条生效。
       * 以后加审批等设置只扩展这个对象，不再新增顶层条目类型。
       */
      type: "settings";
      id: string;
      timestamp: string;
      /** 每次写快照都钉住模型；旧读兼容的缺省模型见 SessionSettings */
      model: SessionModelRef;
      /** 省略 = 当前模型没有选定档位（不能继承上一条的档位） */
      reasoning?: string;
      /** 省略 = 旧 settings 行 / 没设过审批模式 → 读的时候回退 config 默认 */
      approval?: ApprovalMode;
      /** 省略 = 空名单；非空时是「本次会话允许」过的工具名（C146） */
      allowedTools?: string[];
    }
  | {
      /** 旧格式 · 只读兼容：新写入一律走 settings，不得再追加这种条目 */
      type: "model";
      id: string;
      timestamp: string;
      provider: string;
      model: string;
      /**
       * 切模型时同时落盘的默认思考档位（C25 后续）。
       * 有这条 model 条目作为分界：它之前的 reasoning 条目不再生效。
       */
      reasoning?: string;
    }
  | {
      /** 旧格式 · 只读兼容：新写入一律走 settings，不得再追加这种条目 */
      type: "reasoning";
      id: string;
      timestamp: string;
      level: string;
    };

// --- 会话统计（读数盘：会话级累计，由服务端从会话文件算出） ---
export type SessionStats = {
  /** 轮次 = assistant 消息数（每次模型调用产出一条 assistant 消息） */
  turns: number;
  /** 工具调用 = toolResult 消息数（每次工具执行产出一条 toolResult） */
  tools: number;
  /** token = 所有 assistant 消息 usage.totalTokens 之和 */
  tokens: number;
  /**
   * 至少一笔已完成的模型调用没有报 usage 时**显式**为 false；
   * 此时 tokens 是各笔已知数之和，不能当成真实总量展示（C25）。
   * 全部报了 / 旧数据没有标记 → 省略（不等于 false）。
   */
  tokensKnown?: false;
};

// --- API 响应 ---

export type SessionResponse = {
  sessionId: string;
  messages: AgentMessage[];
  events: AgentEvent[];
  tools: ToolDefinition[];
};
