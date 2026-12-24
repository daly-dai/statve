// ============================================================
// request-view —— 「请求」观察页的线上类型（GET /api/request）
// ============================================================
// 为什么单独放 `app/lib/`：服务端（route / describeRequest）与客户端（RequestPane /
// services/chat）要共用同一份形状，而两边都不该 import 对方的运行时代码。
//
// ⚠️ 这里**全是 type-only import**：编译期整体擦除，所以哪怕 `mcp/status` 链上
// 有 node 依赖，也不会被拖进浏览器 bundle。别改成值导入（同 `services/chat/types.ts`
// 的 A3 注释）。
// ============================================================

import type { PromptBlock } from "@/app/api/chat/_pipeline/prompt";
import type { ContextPressure } from "@/app/lib/context-occupancy";
import type { ApprovalMode } from "@/lib/approval-mode";
import type { McpServerReadout } from "@/lib/mcp/status";
import type { SkillDiagnostic } from "@/lib/skill";
import type { SessionStats } from "@/lib/types";

/** 模型信息：缺 key 时只有 `error`，其余部分照常展示（提示词/工具不依赖模型） */
export type RequestModelInfo =
  { label: string; model: string; contextWindow: number } | { error: string };

/** 上下文里一条消息的**摘要**（绝不回全文 —— 见详案 §4.13） */
export type RequestContextItem = {
  index: number;
  role: "user" | "assistant" | "toolResult" | "compactionSummary" | "notice";
  /** 如 `skill-invocation`；notice 是 `notice:<kind>` */
  source?: string;
  /** 正文长度（notice 也有，便于看出它有多大；但它不进模型） */
  chars: number;
  /** 前 80 字 + 省略号；只有它允许截断 */
  preview: string;
  /** false = 适配器会跳过它（notice），模型看不到 */
  sentToModel: boolean;
  /** 仅 compactionSummary：模型看到的完整摘要（这段有界，给全文） */
  summary?: string;
  /** 仅 compactionSummary：压缩前估算 token */
  tokensBefore?: number;
};

export type RequestToolView = {
  name: string;
  description: string;
  /** JSON Schema 原样（不截断） */
  parameters: unknown;
  origin: "builtin" | "mcp" | "extension";
  /** `mcp__<别名>__<名>` 里的别名；宿主内置的 mcp_* 工具没有 */
  server?: string;
  /** origin === "extension" 时：哪个扩展注册的（C138） */
  extensionId?: string;
  /** 这把工具自己声明的规矩（与提示词里 `- 工具名：…` 同源） */
  guidelines: string[];
};

export type RequestView = {
  sessionId: string;
  /** 抓取时刻（毫秒）——界面必须显示，否则无法判断"这屏是不是旧的" */
  fetchedAt: number;
  workspaceRoot: string;
  model: RequestModelInfo;
  approval: { mode: ApprovalMode };
  prompt: {
    /** 全文 = blocks 拼回去（逐字节，见 prompt/index.test.ts） */
    text: string;
    chars: number;
    /** sha256 前 12 位：判断两次抓取之间提示词有没有变 */
    hash: string;
    blocks: PromptBlock[];
  };
  tools: {
    count: number;
    items: RequestToolView[];
  };
  context: {
    count: number;
    chars: number;
    pressure: ContextPressure;
    /** 会话文件里的累计量（≠ 本次发出去的量） */
    history: SessionStats;
    compacted: boolean;
    items: RequestContextItem[];
  };
  skills: {
    count: number;
    items: Array<{
      name: string;
      description: string;
      root: string;
      modelInvocable: boolean;
    }>;
    diagnostics: SkillDiagnostic[];
  };
  memory: {
    path: string;
    present: boolean;
    bytes: number;
    truncated: boolean;
    /** 实际进提示词的字符数（渲染后的整节，不是原文） */
    injectedChars: number;
  };
  mcp: {
    servers: McpServerReadout[];
    problems: Array<{
      scope: "file" | "server";
      server?: string;
      message: string;
    }>;
    /** 宿主已重建：`servers: []` 是"读不到"，不是"没配" */
    stale: boolean;
  };
};
