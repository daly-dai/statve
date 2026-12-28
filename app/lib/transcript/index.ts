// ============================================================
// transcript —— 把消息列表折成「回合」（C57 P1，纯函数，node 可测）
// ============================================================
// 为什么需要它：一次对话在磁盘上是**一堆消息**（你那条 zustand 会话：1 个回合
// = 16 条记录 = 7 条助手消息 + 9 次工具 + 9 条结果 + 1 段正文）。界面要的是
// "一次对话"，所以先把这堆东西折成回合，再让组件照着回合渲染。
//
// 回合的定义（用户 2026-11-17 拍板，依据两家参考项目）：
//   - **用户消息**开新回合（pi-web `isMessageGroupAnchor`）
//   - **compactionSummary** 也开新回合（上下文断了一次）
//   - `source.kind === "skill-invocation"` 的 user 消息**不开**新回合 —— 它是
//     宿主按 `/名字` 注入的技能正文，算过程里的一条 note（见 lib/types.ts 注释）
//
// 「最终回答」的切法（pi-web `splitFinalAssistantBlocks`）：
//   回合内**最后一条助手消息**里，**最后一个非文本块之后**的文本才是回答。
//   前面所有助手文本（含中途叙述）都算过程。
//
// ⚠️ 这里**不判断**"是不是最后一个回合 / 还在不在跑" —— 那是 UI 状态，从数据里
// 推不出来。组件自己拿 run 状态叠加上去。
// ============================================================

import type {
  AgentMessage,
  AssistantMessage,
  NoticeMessage,
  ReasoningContent,
  TextContent,
  ToolCallContent,
} from "@/lib/types";

/** 工具按"干什么"分类：一个回合的头部摘要按这个聚合（DSH 的 ProcessActivity 思路） */
export type ToolCategory =
  | "read"
  | "search"
  | "write"
  | "command"
  | "code"
  | "fetch"
  | "ask"
  | "plan"
  | "skill"
  | "other";

/** 类别在摘要里的固定顺序（读/搜/写/命令/代码/取/问/计划/技能/其他） */
export const CATEGORY_ORDER: readonly ToolCategory[] = [
  "read",
  "search",
  "write",
  "command",
  "code",
  "fetch",
  "ask",
  "plan",
  "skill",
  "other",
];

const TOOL_CATEGORY: Record<string, ToolCategory> = {
  read_file: "read",
  list_files: "read",
  find: "read",
  grep: "search",
  web_search: "search",
  write_file: "write",
  edit_file: "write",
  delete_file: "write",
  write_note: "write",
  bash: "command",
  codemode: "code",
  web_fetch: "fetch",
  ask_user_question: "ask",
  todo_write: "plan",
  skill: "skill",
};

/** 工具名 → 类别。工具集是固定的（lib/tools/*），没见过的名字落到 other，不猜 */
export function toolCategoryOf(name: string): ToolCategory {
  return TOOL_CATEGORY[name] ?? "other";
}

export type ProcessStep =
  | {
      kind: "tool";
      /** 工具调用 id（展开状态、React key 都用它） */
      id: string;
      name: string;
      category: ToolCategory;
      args: Record<string, unknown>;
      /** pending = 还没结果（正在跑，或被打断） */
      status: "ok" | "error" | "pending";
      result: string;
      /**
       * 工具结果里的 `details`（原样透传，B4b v1）。
       *
       * 为什么透传而不是在折叠时就挑几个字段：v1 只用到 `write_file` 的
       * `created`（JSONL 里本来就有，实测 808/851 条工具结果带 details），
       * 但把它整块留着的代价是 0 —— 前端要什么自己取。
       * **老消息没有这个字段**（`undefined`）⇒ 界面据此退回老样式，不猜。
       */
      details?: unknown;
    }
  /**
   * 模型的思考（C58）：也是过程里的一条 —— 不是回答。
   *
   * 为什么它算"过程"而不是"回答"：一轮里思考可能有好几段（每次工具调用前后各一段），
   * 而"回答"只有最后那段正文。DSH 是同一种切法（`process-groups.ts:156-163`：
   * *"One Node, two rows: reasoning joins the step run, a reply stands outside it"*）。
   */
  | { kind: "reasoning"; text: string }
  /** 中途叙述：组内按正文字号渲染，不压成 24px 行（罕见，但不能丢） */
  | { kind: "text"; text: string }
  /** 非对话记录：上下文压缩 / 技能注入。一行，点开看细节 */
  | {
      kind: "note";
      note: "compaction" | "skill";
      label: string;
      name?: string;
      text: string;
    };

export type TranscriptTurn = {
  index: number;
  /** 用户那句话（compaction 开头的回合为空串） */
  prompt: string;
  /** 这一回合的开头不在已加载窗口里（上面还有更早的页） */
  partial?: boolean;
  /** 回合开始时间（用户消息 / compaction 的时间戳） */
  at: number;
  steps: ProcessStep[];
  /** 最终回答（markdown 原文；空串 = 这个回合没有回答） */
  answer: string;
  /** 回合结局，取回合内最后一条助手消息的 stopReason */
  status: "ok" | "error" | "aborted";
  /**
   * 这一轮花了多久（墙钟，含工具等待）= 回合内**最早**与**最晚**消息时间戳之差。
   *
   * 为什么用消息时间戳、而不是 `observed` 里的 turn_start/turn_end：
   * ① 消息时间戳是**落盘**的（`message.timestamp`），所以历史回合也算得出来 —— 刷新后不丢；
   * ② assistant 的 timestamp 是在**流读完、装配最终消息**时写的（`lib/deepseekModel`），
   *    所以"最后一条消息的时间戳"≈ 这一轮结束的时刻。⚠️ 一轮里有**多次**模型调用
   *    （每次工具调用一停），所以必须取**回合内**的最早/最晚，不能取某一条 assistant 的。
   *
   * `undefined` = 缺时间戳（老数据 / 一条都没有）⇒ 界面上什么都不显示，**不编数字**。
   */
  durationMs?: number;
  /**
   * 这一轮**回答写下的时刻**（界面把它显示成「返回时间」）。
   *
   * 取值 = 回合内**最晚**消息时间戳（与 `durationMs` 的右端同源）：
   * assistant 的 `timestamp` 在流读完、装配最终消息时才写（`lib/deepseekModel`），
   * 所以有回答时它就是"回答回来"的那一刻。
   *
   * **只在 `answer !== ""` 时给值** —— 没有回答就没有"返回时间"；
   * `undefined` = 缺时间戳 / 没有回答 ⇒ 界面不渲染时间（不编数字）。
   */
  answeredAt?: number;
  /**
   * 系统播报（C85）：回合里只有一条 `notice` 消息时填它。
   *
   * 为什么挂在回合上、而不是做成一个 `ProcessStep`：它不是"过程里的一步"，
   * 而是一整条**独立的消息**（整列宽、可回看、不参与提问/回答的结构）。
   */
  notice?: {
    kind: NoticeMessage["kind"];
    text: string;
    command?: string;
    extensionId?: string;
  };
};

function textOf(message: AgentMessage): string {
  if (message.role === "compactionSummary") return message.summary;
  // notice 的正文就在它自己身上（不经过模型，所以没有内容块）
  if (message.role === "notice") return message.text;
  let joined = "";
  for (const block of message.content) {
    if (block.type !== "text") continue;
    joined += block.text;
  }
  return joined;
}

function isSkillInjection(message: AgentMessage): boolean {
  return message.role === "user" && message.source?.kind === "skill-invocation";
}

/** 回合内最后一条助手消息里，「回答」从第几个块开始（= 最后一个非文本块的下一个） */
function answerStartOf(message: AssistantMessage): number {
  let start = -1;
  message.content.forEach((block, i) => {
    if (block.type !== "text") start = i;
  });
  return start + 1;
}

/** 回合起点：用户消息（技能注入不算）、压缩记录、或一条系统播报（C85） */
function isTurnStart(message: AgentMessage): boolean {
  return (
    message.role === "compactionSummary" ||
    message.role === "notice" ||
    (message.role === "user" && !isSkillInjection(message))
  );
}

/** 一个回合的原始材料：从开头的用户消息/压缩记录，到下一条用户消息之前 */
type TurnSlice = {
  prompt: string;
  at: number;
  messages: AgentMessage[];
};

function sliceTurns(messages: readonly AgentMessage[]): TurnSlice[] {
  const slices: TurnSlice[] = [];
  let current: TurnSlice | undefined;

  for (const message of messages) {
    if (isTurnStart(message)) {
      current = {
        prompt: message.role === "user" ? textOf(message) : "",
        at: message.timestamp,
        messages: [message],
      };
      slices.push(current);
      continue;
    }
    // 其余消息（助手 / 工具结果 / 技能注入）都归当前回合；还没有回合就先开一个
    if (current === undefined) {
      current = { prompt: "", at: message.timestamp, messages: [] };
      slices.push(current);
    }
    current.messages.push(message);
  }

  return slices;
}

/**
 * 一个回合的**时间范围**：最早与最晚的消息时间戳。
 * 用 min/max 而不是"首条/末条"，是因为不同来源的消息（用户 / 助手 / 工具结果）
 * 时间戳不保证严格单调；取极值就不会被顺序问题咬到。
 * 少于一条带时间戳的消息 ⇒ undefined（不编数字）。
 *
 * 一次遍历同时喂两个读数（`durationMs` 与 `answeredAt`）—— 两条事实同源，
 * 不会出现"用时算的是 3 秒、返回时间却在 5 秒后"这种自相矛盾。
 */
function timeRangeOf(
  messages: readonly AgentMessage[],
): { startAt: number; endAt: number } | undefined {
  let earliest: number | undefined;
  let latest: number | undefined;
  for (const message of messages) {
    const ts = message.timestamp;
    if (typeof ts !== "number" || !Number.isFinite(ts)) continue;
    earliest = earliest === undefined ? ts : Math.min(earliest, ts);
    latest = latest === undefined ? ts : Math.max(latest, ts);
  }
  if (earliest === undefined || latest === undefined) return undefined;
  return { startAt: earliest, endAt: latest };
}

/** 助手消息的收尾原因 → 回合结局（别写成嵌套三元，读的人要数冒号） */
function statusOf(
  stopReason: AssistantMessage["stopReason"],
): TranscriptTurn["status"] {
  if (stopReason === "error") return "error";
  if (stopReason === "aborted") return "aborted";
  return "ok";
}

/**
 * 把消息列表折成回合。纯函数：只读输入，不改它，也不依赖时间/环境。
 *
 * `hasEarlierMessages`：调用方（历史分页）上面还有没有更早的页。若第一条消息
 * 不是回合起点（说明这一回合被窗口切成两半），第一个回合标 `partial: true`。
 */
export function buildTranscript(
  messages: readonly AgentMessage[],
  options: { hasEarlierMessages?: boolean } = {},
): TranscriptTurn[] {
  const first = messages[0];
  const firstIsPartial =
    options.hasEarlierMessages === true &&
    first !== undefined &&
    !isTurnStart(first);
  return sliceTurns(messages).map((slice, index) =>
    foldTurn(slice, index, index === 0 && firstIsPartial),
  );
}

/** 一条助手消息里的一个块：正文进回答或过程，工具调用进过程 */
function pushBlock(input: {
  turn: TranscriptTurn;
  block: TextContent | ToolCallContent | ReasoningContent;
  blockIndex: number;
  /** 回答从这个块下标开始（Infinity = 这条消息不产出回答） */
  answerStart: number;
  results: ReadonlyMap<
    string,
    { status: "ok" | "error"; result: string; details?: unknown }
  >;
}): void {
  const { turn, block, blockIndex, answerStart, results } = input;
  // 思考块（C58）：进过程组，**不是**回答 —— 回答的判定（answerStartOf）会把它
  // 当成"非文本块"，所以它之后的正文才是回答。
  if (block.type === "reasoning") {
    turn.steps.push({ kind: "reasoning", text: block.text });
    return;
  }
  if (block.type === "text") {
    const text = block.text.trim();
    if (text === "") return;
    if (blockIndex >= answerStart) {
      turn.answer = turn.answer === "" ? text : `${turn.answer}\n\n${text}`;
      return;
    }
    turn.steps.push({ kind: "text", text });
    return;
  }
  // ⚠️ 显式认 toolCall，**不要**写成"不是 text 就当工具调用"。
  // 2026-11-19 的真事：旧版就是这么兜底的，于是新加的 reasoning 块被当成工具步
  // （`name: undefined, args: undefined`），一路崩在组件里的 `Object.keys(undefined)` ——
  // 现场离原因隔了两层。不认识的块宁可**不渲染**，也别硬塞进一个已知形状。
  if (block.type !== "toolCall") return;
  const result = results.get(block.id);
  turn.steps.push({
    kind: "tool",
    id: block.id,
    name: block.name,
    category: toolCategoryOf(block.name),
    args: block.arguments,
    status: result?.status ?? "pending",
    result: result?.result ?? "",
    details: result?.details,
  });
}

/** 一个回合的折叠：工具结果先按 id 归位，再按顺序走一遍消息 */
function foldTurn(
  slice: TurnSlice,
  index: number,
  partial = false,
): TranscriptTurn {
  const first = slice.messages[0];
  // 播报回合（C85）：里面只有一条 notice —— 渲染成一张卡片，不是普通对话回合。
  // 它没有 prompt、没有过程、没有回答，所以提前返回比让它走完整条折叠路径更诚实。
  if (first?.role === "notice") {
    return {
      index,
      prompt: "",
      at: first.timestamp,
      steps: [],
      answer: "",
      status: "ok",
      notice: {
        kind: first.kind,
        text: first.text,
        ...(first.command !== undefined ? { command: first.command } : {}),
        ...(first.extensionId !== undefined
          ? { extensionId: first.extensionId }
          : {}),
      },
    };
  }

  const turn: TranscriptTurn = {
    index,
    prompt: slice.prompt,
    ...(partial ? { partial: true } : {}),
    at: slice.at,
    steps: [],
    answer: "",
    status: "ok",
  };

  // 工具结果按 toolCallId 归位（结果总是跟在调用之后）
  const results = new Map<
    string,
    { status: "ok" | "error"; result: string; details?: unknown }
  >();
  for (const message of slice.messages) {
    if (message.role !== "toolResult") continue;
    results.set(message.toolCallId, {
      status: message.isError ? "error" : "ok",
      result: textOf(message),
      details: message.details,
    });
  }

  // 最后一条助手消息：只有它「最后一个非文本块之后」的文本算回答
  const assistantIndexes = slice.messages
    .map((message, i) => (message.role === "assistant" ? i : -1))
    .filter((i) => i >= 0);
  const lastAssistant = assistantIndexes[assistantIndexes.length - 1];

  slice.messages.forEach((message, messageIndex) => {
    if (message.role === "compactionSummary") {
      turn.steps.push({
        kind: "note",
        note: "compaction",
        label: "上下文已压缩",
        text: message.summary,
      });
      return;
    }
    if (message.role === "user") {
      if (!isSkillInjection(message)) return; // 用户那句话已经进了 prompt
      turn.steps.push({
        kind: "note",
        note: "skill",
        label: `已加载技能 ${message.source?.name ?? ""}`.trim(),
        name: message.source?.name,
        text: textOf(message),
      });
      return;
    }
    if (message.role === "toolResult") return; // 已并进对应的工具步
    // 播报自己开一个回合（foldTurn 开头已提前返回）—— 这里只是兜底，
    // 万一将来有人把 notice 塞进普通回合，也不会被当成助手消息。
    if (message.role === "notice") return;

    turn.status = statusOf(message.stopReason);

    const answerStart =
      messageIndex === lastAssistant ? answerStartOf(message) : Infinity;

    message.content.forEach((block, blockIndex) => {
      pushBlock({ turn, block, blockIndex, answerStart, results });
    });
  });

  // 两个读数在**同一次**取范围里算出来：用时 = 首尾差；返回时间 = 尾端
  // （只有真的产出了回答才给 —— 没有回答就没有"返回"这回事）。
  const range = timeRangeOf(slice.messages);
  if (range) {
    turn.durationMs = range.endAt - range.startAt;
    if (turn.answer !== "") turn.answeredAt = range.endAt;
  }

  return turn;
}

/** 类别计数（组件拿它拼"读了 4 个文件 · 跑了 3 条命令"） */
export function countByCategory(
  steps: readonly ProcessStep[],
): Array<{ category: ToolCategory; count: number }> {
  const counts = new Map<ToolCategory, number>();
  for (const step of steps) {
    if (step.kind !== "tool") continue;
    counts.set(step.category, (counts.get(step.category) ?? 0) + 1);
  }
  return CATEGORY_ORDER.filter((category) => counts.has(category)).map(
    (category) => ({
      category,
      count: counts.get(category) ?? 0,
    }),
  );
}

/**
 * 只数真正的工具调用：reasoning / text / note 不算。
 * `commands` 是其中 category === "command" 的那部分（当前只有 bash）。
 */
export function countToolCalls(steps: readonly ProcessStep[]): {
  total: number;
  commands: number;
} {
  let total = 0;
  let commands = 0;
  for (const step of steps) {
    if (step.kind !== "tool") continue;
    total += 1;
    if (step.category === "command") commands += 1;
  }
  return { total, commands };
}

/**
 * 思考行的折叠摘要（C58，抄 DSH `ReasoningRow.tsx:12-33,64-65` 的判据）：
 *
 * | 时机 | 取哪一行 |
 * |---|---|
 * | **运行中** | 最近一个**已完成段落**的首行（正在写的那半截不算 —— 否则摘要会一直跳） |
 * | **结束后** | 全文首行（定下来，不再变） |
 *
 * 两种都把 `**` 去掉：这是 24px 行的纯文本，不是 Markdown。
 * 返回空串 = 这一行不给摘要（空思考不占位）。
 */
export function reasoningSummary(text: string, running: boolean): string {
  const line = running
    ? lastCompletedParagraphFirstLine(text)
    : firstLine(text);
  return line.replaceAll("**", "").trim();
}

function firstLine(text: string): string {
  const newline = text.indexOf("\n");
  return newline === -1 ? text : text.slice(0, newline);
}

/** 按空行切段；只有"已经出现过换行"的段落才算写完（最后那半截不算） */
function lastCompletedParagraphFirstLine(text: string): string {
  let summary = "";
  for (const paragraph of text.split(/\r?\n[ \t]*\r?\n/)) {
    if (!paragraph.includes("\n")) continue;
    const line = firstLine(paragraph).trim();
    if (line !== "") summary = line;
  }
  return summary;
}

/**
 * 时长**唯一**的写法（用户 2026-11-18 定的第二版：**统一成中文分秒**）。
 *
 * | 区间 | 写法 |
 * |---|---|
 * | < 1 秒 | `不到 1 秒` |
 * | 1–59 秒 | `16 秒` |
 * | 60–3599 秒 | `1 分 59 秒`（整分写 `2 分`，不写「2 分 0 秒」） |
 * | ≥ 1 小时 | `1 小时 2 分` |
 *
 * 演进史（别再走回头路）：
 * ① 我先写了两种 —— 跑着 `3:16`、跑完 `1 分 59 秒`，理由是"一个是钟、一个是回执"；
 *    用户否了：一屏里两种写法就是乱的。
 * ② 我统一到 mm:ss（理由是侧栏那槽定宽、等宽数字不抖、一个函数一处定义）；
 *    用户又否了：**不好看，统一成分秒**。
 * ⇒ 现在只有一个函数、一种写法，中文分秒。代价（如实记下）：侧栏那槽是定宽的，
 *   `1 小时 2 分` 比 `15:45:32` 略宽；而且计时每秒在变，`9 秒 → 10 秒` 会多一个字符、
 *   标题会跟着挪一下。这是"可读性 > 稳定性"的取舍，用户选的。
 *
 * 取整用 **floor**（不是四舍五入）：这是个秒表读数，`118.8 秒` 就是 `1 分 58 秒`，
 * 不该提前跳成 `1 分 59 秒`；跑到最后那一秒也不会出现"比实际多一秒"。
 */
export function formatElapsed(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (safe < 1000) return "不到 1 秒";

  const total = Math.floor(safe / 1000);
  if (total < 60) return `${total} 秒`;

  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;

  if (hours > 0) {
    return minutes === 0 ? `${hours} 小时` : `${hours} 小时 ${minutes} 分`;
  }
  return seconds === 0 ? `${minutes} 分` : `${minutes} 分 ${seconds} 秒`;
}

/**
 * 消息时刻**唯一**的写法（C103）：消息底部那一行时间用它。
 *
 * | 时机 | 写法 |
 * |---|---|
 * | 同一天 | `14:12` |
 * | 同一年、别的天 | `12月13日 21:40` |
 * | 跨年 | `2025年12月13日 21:40` |
 *
 * 为什么到分钟就够：它是"这条消息什么时候来的"的**回执**，不是秒表 ——
 * 秒表那一支叫 `formatElapsed`（时长），两个函数别合并（一个是时刻、一个是长度）。
 *
 * `now` 从参数进来（默认 `Date.now()`）⇒ 纯函数、可测；
 * 缺 / 非法时间戳 ⇒ 空串（界面据此不渲染，**不编数字**，同 4.15 的定案）。
 */
export function formatMessageTime(
  timestamp?: number,
  now: number = Date.now(),
): string {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return "";

  const at = new Date(timestamp);
  const reference = new Date(now);
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`;

  const sameDay =
    at.getFullYear() === reference.getFullYear() &&
    at.getMonth() === reference.getMonth() &&
    at.getDate() === reference.getDate();
  if (sameDay) return clock;

  const monthDay = `${at.getMonth() + 1}月${at.getDate()}日`;
  return at.getFullYear() === reference.getFullYear()
    ? `${monthDay} ${clock}`
    : `${at.getFullYear()}年${monthDay} ${clock}`;
}
