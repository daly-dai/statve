// ============================================================
// lib/commands/types.ts —— 斜杠命令的类型定义（C13）
// ============================================================
// 与 index.ts（注册表逻辑）分离：本文件只有类型，无运行时逻辑。
// 纯类型、零依赖（仅 type-only import），可被前端安全引用。
// 命令模型的来源（抄谁）见 index.ts 头注释。
// ============================================================

import type { JsonlSessionStore } from "@/lib/session";
import type { TeachingModel } from "@/lib/model";
import type { NoticeMessage } from "@/lib/types";

/** 命令来源分类：内置 / 用户级扩展（C117）/ 技能 */
export type CommandSource = "builtin" | "extension" | "skill";

/**
 * 命令结果。抄 DSH CommandResult：
 * success 可带 sourceEventSeq 指向"更权威的域事件"——/compact 返回
 * 压缩摘要事件序号，UI 据此渲染富卡片而非只显示 text。
 */
export type CommandResult =
  | { kind: "success"; text?: string; sourceEventSeq?: number }
  | { kind: "error"; text: string }
  /**
   * 命令的结果要**以一条系统播报的形式进对话流**（C85，2026-12-08）。
   *
   * 为什么不是一个新命令类型：`/mcp` 只是"结果的呈现方式"变了 —— 它仍然是一条命令、
   * 仍然不走模型。路由看到 `notice` 就把它**落盘成一条 `notice` 消息**，
   * 前端刷新历史后按消息渲染（不再走底部横幅）。
   */
  | {
      kind: "notice";
      noticeKind: NoticeMessage["kind"];
      text: string;
      /** 仅 `noticeKind: "command-result"`：命令名（不含 `/`）与扩展来源 */
      command?: string;
      extensionId?: string;
    };

/**
 * 这条命令执行前必须先有什么（C81：路由照它取，不照「全都得有」）。
 *
 * 没声明 `requires` 的命令按缺省走：要会话、不要模型 —— 保持 C81 之前的老行为。
 */
export type CommandNeeds = {
  /** 需要会话存在（拿 store / cwd）。缺省 true —— 不声明的命令按老行为 */
  session?: boolean;
  /** 需要可用模型（只有 /compact 这种要调模型的才 true）。缺省 false */
  model?: boolean;
};

/** 命令执行时可用到的服务端能力（app 层组装时注入；前端命令不用即可） */
export interface CommandApi {
  /**
   * 当前会话存储（/compact 的准备/落盘）。
   * ⚠️ C81 起是**可选**：路由只给声明了 `requires.session` 的命令传。
   * handler 里不要直接点它，用 `requireStore(inv.api)`（缺了会说清原因地抛）。
   */
  readonly store?: JsonlSessionStore;
  /**
   * 模型（/compact 生成摘要）。可选，同上 —— 用 `requireModel(inv.api)` 取。
   */
  readonly model?: TeachingModel;
}

/** 传给命令 handler 的调用上下文（Q3：统一 async handler + api 通道） */
export interface CommandInvocation {
  /** 命令名后的参数（已 trim，codex parse_slash_name 的 rest） */
  readonly rawInput: string;
  /** 取消信号：命令可响应 abort（DSH invocation.signal） */
  readonly signal: AbortSignal;
  /** 服务端能力通道 */
  readonly api: CommandApi;
}

/** 一条命令定义（注册表条目） */
export interface SlashCommand {
  /** 命令名（不含前导斜杠，小写字母开头） */
  name: string;
  /** 发现 UI 显示的人类可读摘要 */
  description: string;
  /** 来源分类（统一入口预留） */
  source: CommandSource;
  /** 别名：只认不显（codex ALIAS_COMMANDS） */
  aliases?: readonly string[];
  /**
   * ⚠️ 前端看到它只有一个用途：**面板里选中后，补一个空格等你继续打（true）还是直接执行（false）**。
   *
   * 判据是"**必须有参数吗**"，不是"能不能带参数" —— 参数可选的命令要设 false，
   * 否则"打全了命令再回车只补个空格"= 什么都没做（C85 用户报的原问题）。
   * 今天为 true 的只有**技能**（`/名字 你的要求`，名字后面没有要求就没意义）。
   * 执行语义仍由 handler 自判：`/reload force` 这种可选手打照样能过。
   */
  supportsInlineArgs?: boolean;
  /** 参数占位提示（DSH input.hint 同款） */
  inputHint?: string;
  /**
   * 这条命令执行前必须先有什么（C81）。路由照它取 store / model，
   * 不照「全都得有」—— 没声明时缺省 `{ session: true, model: false }`（`needsOf`）。
   */
  requires?: CommandNeeds;
  /** 条件显示门控（codex flags；默认全可用） */
  available?(api: CommandApi): boolean;
  /** 执行动作，不走模型（DSH：without sending the command to the model） */
  handler(
    invocation: CommandInvocation,
  ): CommandResult | Promise<CommandResult>;
}

/** 前端安全的元数据视图（不含 handler，list 的返回类型） */
export type CommandDescriptor = Omit<SlashCommand, "handler" | "available"> & {
  /**
   * 只对 `source:"skill"` 有意义：true = 这个技能的 `SKILL.md` 里写了
   * `disable-model-invocation: true` ⇒ **AI 不会自己读它**（2026-12-07 C80 第 3 次改判）。
   *
   * 界面只拿它做两件事：**排到技能组最后** + **名字淡一档**。
   * ⚠️ **不许显示成文字或角标**（用户原话：「命令面板不需要展示关 这个文案」）——
   * 状态由配置页的开关表达，`/` 菜单只回答"我要用哪个"。
   */
  dormant?: boolean;
};
