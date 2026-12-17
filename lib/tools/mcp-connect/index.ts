// ============================================================
// lib/tools/mcp-connect —— `mcp_connect`：给模型一把「强制连一次」的手（C94）
// ============================================================
// 它是**异常态**的出路（详案 6.0）：MCP 没自动连上（冷启动 / 退避窗口里）、
// 或者网络切换后成了"假 ready"时，模型不该只能退回联网 —— 很多 server 没有平替。
//
// 这一层只做三件事，别的都不写在这里：
//   ① 告诉模型**它是什么、什么时候用**（description / guidelines，C34 判据：
//      工具专属的规矩住工具文件，不住系统提示词文件）；
//   ② 把参数转交给注入的 `connect`（真实现住 `lib/mcp/manager/force-connect`）；
//   ③ 连上之后**当场激活**（`activateToolsOf`）+ 在结果末尾写 `[activated: …]`
//      —— **两条腿**：回调管本轮剩下的轮次，标记管下一次请求（详案 6.3）。
//
// ⚠️ 为什么工具住 `lib/tools/`：它是"给模型看的定义"（同 `bash` / `read`），
// 而能力（状态机 / 连接持有）住 `lib/mcp/manager`。依赖用注入，不反向 import runtime。
// ============================================================

import type { RegisteredTool, ToolAnnotations } from "../types";
import type { ToolResult } from "../../types";
import { text } from "../../message";
import { ACTIVATION_MARKER } from "../tool-search";
import type { ForceConnectResult } from "../../mcp/manager/force-connect";

/** 本工具真正需要的能力（两个回调；测试直接喂假的） */
export type McpConnectDeps = {
  /** 对某一台发起一次强制连接（生产 = `lib/mcp/runtime` 的宿主级函数） */
  connect: (
    serverName: string,
    options: { force?: boolean },
  ) => Promise<ForceConnectResult>;
  /**
   * 连上之后把这台的工具注册进**本轮**的注册表，返回它们的公开名。
   *
   * ⚠️ 返回名字是为了写 `[activated: …]` 标记 —— 重放层按**公开名**挑工具
   * （`lib/mcp/activation`），给原始名或别名都会在下一轮全部落空。
   */
  activateToolsOf: (serverName: string) => string[];
};

export function createMcpConnectTool(options: McpConnectDeps): RegisteredTool {
  const annotations: ToolAnnotations = {
    // 会起外部进程 ⇒ 声明 openWorld；**不声明 destructive** ⇒ 按 C83 不弹审批框。
    // 理由：它不读写文件、不改配置，只是把**用户自己写的配置**连起来（自动连接本来也会做同一件事）。
    openWorldHint: true,
  };

  return {
    name: "mcp_connect",
    description: [
      "对**某一台** MCP server 强制连接一次，并如实报告结果（卡在哪一步、试的那条命令、原始报错）。",
      '连上之后，direct / deferred 的工具**当场可以调用**（同一轮里继续就行）；codemode 档的工具会立刻进入脚本目录，在 codemode 脚本里用 `api("server")` 查看后调，不进直接工具列表。',
      "用在它没自动连上、或连上了却调不通的时候。要重读配置 / 重连所有 server 用 `/reload`；这里只连这一台。",
    ].join("\n"),
    guidelines: [
      // 什么时候该用 —— 住这里（工具文件），不住系统提示词文件（C34）。
      "`mcp_status` 显示某台 server 连不上、或工具清单里缺了它时，先调本工具试一次；不要因为工具暂时不可用就退回联网 —— MCP 往往没有平替。",
      // "假 ready"那一步：这是网络切换后最常见的样子，也是默认不重连的原因。
      "它已经连着但调不通时（比如网络切换过），再调一次并带 `force: true`（会先关掉旧连接再连）。",
      // 关闭态：开关是用户的决定，模型没有能改变它的动作 —— 该做的是说出来。
      "它现在是关着的（`enabled: false`）时本工具会拒绝 —— 开关只能由用户在配置界面打开。",
    ],
    parameters: {
      type: "object",
      properties: {
        server: {
          type: "string",
          description:
            "哪一台 server（配置里那个别名，就是 `mcp_status` 读数里显示的名字）。",
        },
        force: {
          type: "boolean",
          description:
            "已经连着但调不通时传 true：先关掉旧连接再重连。默认 false（连着就不动它）。",
        },
      },
      required: ["server"],
      additionalProperties: false,
    },
    annotations,

    async execute(args: Record<string, unknown>): Promise<ToolResult> {
      const server = stringArg(args.server);
      if (!server) {
        return result(
          "需要 `server`：要连哪一台（配置里的别名）。想先看看有哪些，调 `mcp_status`。",
        );
      }
      const force = args.force === true;

      const outcome = await options.connect(server, { force });
      if (!outcome.ok) {
        // 不判案（详案 3.3）：把我们确定的（哪一步 / 哪一档）和 server 自己说的原样贴出来，
        // 让模型（和用户）自己看，而不是替他们下"是配置错还是 server 的问题"这种结论。
        return result(failureText(server, outcome));
      }

      // 连上了：先拿工具清单，再激活（激活要在"确实连上"之后，否则注册的是空壳）
      const activated = options.activateToolsOf(server);
      const names = outcome.tools.map((tool) => tool.name);
      const lines = [headlineFor(server, outcome, names.length)];

      if (names.length === 0) {
        lines.push("⚠️ 它连上了，但没有提供任何工具。");
      } else if (activated.length === 0) {
        // codemode 档：工具只进隐藏注册 / 脚本目录，不进模型清单（C69）
        lines.push(
          `它属于 codemode 档：工具不在直接工具列表里，但现在已经进入 codemode 脚本目录 —— 在脚本里先 \`await api(${JSON.stringify(server)})\` 或 \`await searchTools("关键词", { server: ${JSON.stringify(server)} })\` 查看，再 \`await tools.<名字>(args)\` 调。`,
        );
      } else {
        lines.push(
          outcome.reused === "ready"
            ? `如果它其实调不通（比如网络切换过），再调一次并带 \`force: true\`。工具：${listOf(names)}。`
            : `现在就能调用：${listOf(names)}。`,
        );
      }

      return result(lines.join("\n"), activated);
    },
  };
}

/** 成功时的第一行：连着没重连 / 等了一次在飞 / 真的连上了，三种措辞各管一件事 */
function headlineFor(
  server: string,
  outcome: ForceConnectResult,
  toolCount: number,
): string {
  if (outcome.reused === "ready") {
    return `「${server}」本来就是连着的（${toolCount} 把工具）—— 没有重连。`;
  }
  if (outcome.reused === "connecting") {
    return `「${server}」刚才那次连接还在进行，等它落定后用上了（${toolCount} 把工具）。`;
  }
  return `「${server}」已连上（${formatDuration(outcome.durationMs)}），${toolCount} 把工具。`;
}

/** 失败文本：我们的判断 +（有的话）连接层原样的原因 */ function failureText(
  server: string,
  outcome: ForceConnectResult,
): string {
  const lines = [`没能让「${server}」连上。${outcome.error ?? ""}`.trim()];
  if (outcome.lastError) {
    lines.push("", "server 那边报的：", outcome.lastError);
  }
  // 给一条明确的下一步，而不是干巴巴一句失败（对齐 C36 的教训：只写"别用"等于没教）
  lines.push(
    "",
    "如实告诉用户卡在哪一步、那条命令/报错是什么；不要自己下'是配置错还是 server 的问题'的结论（我们分不出）。",
  );
  return lines.join("\n");
}

/**
 * 统一出口：正文 + 末尾的激活标记。
 *
 * ⚠️ **标记与 `tool_search` 共用同一个常量**（`ACTIVATION_MARKER`）——
 * 重放层认的是那一行；各写一份字符串，迟早有一边先改、另一边静默失联。
 * `activated` 为空时不加标记（空标记会被重放层当成"这次什么都没激活"）。
 */
function result(body: string, activated: string[] = []): ToolResult {
  const names = activated.filter((name) => name.length > 0);
  const marker =
    names.length > 0 ? `\n\n${ACTIVATION_MARKER} ${names.join(", ")}]` : "";
  return {
    content: [text(`${body}${marker}`)],
    details: { activated: names },
  };
}

/** 工具名一行最多列这么多（多了读不过来，也白吃 token） */
const MAX_LISTED = 8;

function listOf(names: readonly string[]): string {
  const shown = names.slice(0, MAX_LISTED).map((name) => `\`${name}\``);
  const rest = names.length - shown.length;
  return rest > 0
    ? `${shown.join(" / ")} 等 ${names.length} 把`
    : shown.join(" / ");
}

/** 耗时的人话（1.2s / 850ms） */
function formatDuration(ms: number): string {
  return ms >= 1_000 ? `${(ms / 1_000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function stringArg(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
