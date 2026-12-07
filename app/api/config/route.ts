// ============================================================
// GET /api/config —— 配置弹框要的全部数据（MCP 一页 + 技能一页）
// ============================================================
// 为什么要有它：弹框是"配置文件永远是真相，图形页只是它的编辑器"那条原则的落地
// （`doc/plan/c1-mcp.md` §十 的一手观察，VS Code / Cursor / Cline / OpenCode / pi
// 都是这个形态）。所以这页**不持有状态**：每次打开都重新读文件，读什么显示什么。
//
// ⚠️ 视图不缓存（C87 的约束）：开关写完 → 重新 GET 一次。缓存的后果是"改了没反应"，
// 而那时候用户没法判断是写失败还是界面没刷新。
//
// ⚠️ MCP 那段走的是**和模型同一套装配**（`getMcpHost().toolsForRequest`），
// 所以"界面显示已连接"和"模型真能调"是同一份读数。它会**顺手踢一脚懒连接**
// （和 `/api/mcp/servers` 同一个行为）：打开页面看到"正在连"，而不是等下一轮对话。
//
// 技能只列**用户级**两层（2026-12-04 用户定：「skill 暂时也只需要考虑全局」）：
// 项目级技能住在工作空间里、跟着仓库走，不属于"这台机器的配置"。
// ============================================================

import { NextResponse } from "next/server";
import { homedir } from "node:os";
import { join } from "node:path";
import { config } from "@/lib/config";
import { loadMcpConfig } from "@/lib/mcp/config";
import { defaultMcpConfigPath, getMcpHost } from "@/lib/mcp/runtime";
import { loadSkills, sortSkillsForPanel } from "@/lib/skill";

export const runtime = "nodejs";

/**
 * 用户级技能根（`lib/resources` 的第 3、4 层）。
 *
 * 为什么不直接 `resolveSkillRoots(...).slice(2)`：那个函数会去重、顺序可能缩短，
 * 用下标取"后两层"会在 cwd 恰好等于数据根时取到项目级目录 —— 那种错很隐蔽
 * （开关会去写工作空间里的文件）。这里按定义写出来，两个根**各自独立成立**。
 */
function globalSkillRoots(): string[] {
  return [
    join(config.paths.home, "skills"),
    join(homedir(), ".agents", "skills"),
  ];
}

export async function GET() {
  const configPath = defaultMcpConfigPath();
  // ⚠️ **配置从文件读，不从宿主读**（2026-12-04 当场修的）：
  // `getMcpHost()` 返回的宿主可能是**旧代码建出来的**（单例挂 `globalThis` 上，
  // 热重载之后还是那一个，它的 `servers` 是**建它那一刻**的快照）。用它来画这一页，
  // 就会出现"改了 `lib/mcp/config` 之后 `enabled` 字段凭空消失、非得重启 dev server"
  // 那种假故障 —— 第一版就是这么撞的（`JSON.stringify` 把 `undefined` 丢掉，
  // 界面上开关全变开着）。配置的真相永远是文件，这里就读文件。
  //
  // 宿主只出**连接状态**那半边（`toolsForRequest` 的快照），它过期不会让配置显示错。
  const loaded = loadMcpConfig(configPath);
  const request = getMcpHost().toolsForRequest([]);
  const readoutByName = new Map(
    request.servers.map((server) => [server.name, server]),
  );

  // 配置项（能编辑的）+ 读数（状态）合成一条 —— 界面上一行就够读
  const servers = loaded.servers.map((server) => {
    const readout = readoutByName.get(server.name);
    return {
      name: server.name,
      enabled: server.enabled,
      exposure: server.exposure,
      transport: server.transport,
      // 界面那一行等宽小字：本地进程显示命令，远程服务显示地址
      endpoint:
        server.transport === "http"
          ? server.url
          : [server.command, ...server.args].join(" "),
      ...(server.description ? { description: server.description } : {}),
      state: readout?.state ?? "idle",
      toolCount: readout?.toolCount ?? 0,
      ...(readout?.lastError ? { lastError: readout.lastError } : {}),
    };
  });

  const skillRoots = globalSkillRoots();
  const { skills, diagnostics } = loadSkills(skillRoots);

  return NextResponse.json({
    mcp: {
      configPath,
      servers,
      // 配置问题从**这次读到的文件**里拿；工具装配问题（`McpToolProblem`）没有
      // `scope`，在这里统一成同一种形状，界面只认一种
      problems: [
        ...loaded.problems,
        ...request.problems
          .filter((problem) => !("scope" in problem))
          .map((problem) => ({
            scope: "tool" as const,
            server: problem.server,
            message: problem.message,
          })),
      ],
    },
    skills: {
      roots: skillRoots,
      /**
       * 新技能默认写到哪（C80 ⑩，2026-12-07 用户定：`~/.statve/skills`）。
       *
       * 为什么由服务端给、而不是前端自己拼：数据根可能在别处（`STATVE_HOME` 可覆盖）。
       * 前端拿它去生成预填的那句话 —— "直接告诉 AI 地址"比让它猜强
       * （它的文件工具围栏根是会话工作空间，默认会往那里写，而那里面板看不见）。
       */
      writeRoot: skillRoots[0],
      // 顺序 = 开着的在前、关掉的在后（`sortSkillsForPanel`，用户 2026-12-07 两次强调）；
      // `loadSkills` 自己的输出顺序是"根优先 + 名字"，那是提示词清单要的，别在这里动它
      skills: sortSkillsForPanel(skills).map((skill) => ({
        name: skill.name,
        description: skill.description,
        /**
         * 开关 = `SKILL.md` 里那一行 `disable-model-invocation`（2026-12-07 第 3 次改判：
         * 作者的建议与用户的决定合成一个键。见 `c77-c80-config-dialog.md` ⑨）。
         * `enabled=false` ⇒ 模型不会自己读它；`/` 菜单里仍在、手打 `/名称` 仍能用。
         */
        enabled: skill.modelInvocable,
        root: skill.root,
      })),
      diagnostics,
    },
  });
}
