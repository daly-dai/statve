// ============================================================
// lib/index.ts —— agent 内核公共门面（facing）
// ============================================================
// 定位：lib/ 是 agent 内核（纯逻辑、无 UI、不反向依赖 app）。
// 本文件是**统一入口**：外部（app/）组装内核时从这里 import，
// 不要深路径直连 lib 内部文件（内部怎么拆，外面不关心）。
//
// 设计（2026-08-31 定）：
//   - agent 内核能力 = 引擎（runAgentLoop）+ 模型适配 + 会话 + 工具 + 类型
//   - 子模块门面：session/ 与 tools/ 各自有 index.ts（目录 = 模块边界），
//     这里再汇总一层"内核总入口"，方便 app 一次拿齐核心 API
//   - 红线不变：lib/agent.ts 改动仍需人工确认（AGENTS.md）
//   - 业务模块**不**进 lib（见 AGENTS.md 11.7：业务逻辑放 app/api/<模块>/_lib/）
// ============================================================

// 引擎核心（红线文件，改动需人工确认）
export { runAgentLoop } from "./agent";
export type { ToolDecision, BeforeToolCall } from "./agent";

// 类型（跨层共享的数据结构）
export type {
  AgentMessage,
  AgentEvent,
  TextContent,
  ToolCallContent,
  UserMessage,
  AssistantMessage,
  ToolResultMessage,
  CompactionSummaryMessage,
  ToolDefinition,
  ToolResult,
  Usage,
  TodoItem,
  SessionEntry,
  SessionModelRef,
  SessionSettings,
  SessionStats,
  SessionResponse,
} from "./types";

// 消息构造
export { createUserMessage, messageText } from "./message";

// 模型适配（provider 差异关在这里）
export { selectModel } from "./selectModel";
export type { TeachingModel } from "./model";

// 会话（子模块门面：lib/session/index.ts）
export {
  JsonlSessionStore,
  SessionManager,
  isValidSessionId,
  readLatestApprovalState,
  sessionManager,
  summarizeEntries,
  readHistoryPage,
  readSessionReadouts,
  readSessionHeader,
  readSessionSummary,
  StaleCursorError,
} from "./session";
export type {
  HistoryPage,
  HistoryPageOptions,
  LatestApprovalState,
  SessionFileSummary,
  SessionLocation,
  SessionReadouts,
  SessionSummary,
} from "./session";

// 工具系统（子模块门面：lib/tools/index.ts）
export { ToolRegistry, createToolRegistry } from "./tools";
export type { ToolAnnotations } from "./tools/types";
export type { ToolContext } from "./tools";

// 压缩总结（B2：真摘要生成）
export { generateSummary } from "./summarize";

// 会话标题（B15：首轮回答后让模型起一个短名字；失败保留首句兜底）
export {
  parseGeneratedTitle,
  generateSessionTitle,
  startFirstTurnTitle,
  settleFirstTurnTitle,
  firstMessageTitle,
  TITLE_SETTLE_MS,
} from "./session-title";
export type { TitleAttempt } from "./session-title";

// 越界判定与一次性通行证（C55）：围栏与审批共用这一份判据
export {
  classifyEscape,
  createEscapePermits,
  inspectPath,
  isInside,
} from "./permission/tool-escape";
export type {
  EscapeClass,
  EscapePermits,
  EscapeVerdict,
} from "./permission/tool-escape";

// 运行控制 / 轨迹 / 审批 / 提问（内核侧状态与能力）
export { runControllers } from "./runControl";
// 轨迹（A3）：TraceRecorder 写；readTrace / readTraceMeta 读单个文件；
// listTraceFiles 把"某个会话的轨迹文件"定位出来（唯一与布局耦合的模块）
export {
  TraceRecorder,
  generateRunId,
  readTrace,
  readTraceMeta,
} from "./trace";
export type { TraceEntry, TraceEvent, TraceMeta } from "./trace";
export { listTraceFiles } from "./trace-files";
export { resolveApprovalMode } from "./approval-mode";
export type { ApprovalMode } from "./approval-mode";
export { toolApprovals } from "./toolApproval";
export { userAnswers, makeAskKey, clearRun } from "./userAnswers";

// 命令面板（C13：lib/commands 子模块，命令=工具家族第二成员）
export {
  createCommandRegistry,
  toDescriptor,
  sortByName,
  needsOf,
  requireStore,
  requireModel,
} from "./commands";
export type {
  CommandApi,
  CommandDescriptor,
  CommandInvocation,
  CommandNeeds,
  CommandRegistry,
  CommandResult,
  CommandSource,
  SlashCommand,
} from "./commands";
export { createCompactCommand } from "./commands/compact";
export { createClearCommand } from "./commands/clear";
export { createExportCommand } from "./commands/export";
export { createMcpCommand } from "./commands/mcp";
export { createReloadCommand } from "./commands/reload";

// 配置（唯一配置入口）
export { config } from "./config";

// 技能（C8：加载 / 清单 / 渲染 / 手势匹配 —— 技能根在工作区外，故不走文件工具）
export {
  loadSkills,
  buildSkillCatalog,
  renderSkillContent,
  findSkill,
  findSkillInvocations,
} from "./skill";
export type { Skill, SkillDiagnostic, LoadSkillsResult } from "./skill";

// 技能的开关（2026-12-07 C80 第 3 次改判）：**就是 `SKILL.md` 里那一行**
// `disable-model-invocation` —— 零新状态文件，别家 harness 也认。
// 写手住在 `lib/skill/frontmatter`，只由 `app/api/config/skills` 调用。
export { setDisableModelInvocation } from "./skill/frontmatter";
