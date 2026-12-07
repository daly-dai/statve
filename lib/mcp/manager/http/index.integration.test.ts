// ============================================================
// lib/mcp/manager/http/index.integration.test.ts —— 真连公开远程 MCP（**默认不跑**）
// ============================================================
// 为什么要单独一份、还默认不跑：
//   · 它要**外网**，且依赖别人家的服务今天开着 —— 放进默认套件，「别人 clone 下来
//     断网跑测试」会红，而红的原因和代码无关。那种红最伤信任。
//   · 但它必须存在：`StreamableHTTPClientTransport` 这条路**没法用假连接证明**
//     （假连接证明的只是我们自己那层）。所以做成**显式开关**：
//
//       $env:MCP_HTTP_IT = "1"; node node_modules/vitest/vitest.mjs run lib/mcp/manager/http
//
// 两台都是公开端点（2026-12-04 实测无需 API key）：
//   · deepwiki    https://mcp.deepwiki.com/mcp      3 把工具
//   · parallel    https://mcp.parallel.ai/mcp       7 把工具
//
// ⚠️ 断言只认"能连上 + 能列工具 + 能真调一次"，**不认具体文案** ——
// 远端内容天天变，钉死字符串的测试会变成维护负担。
// ============================================================

import { describe, expect, it } from "vitest";
import { createHttpConnection } from ".";

const ENABLED = process.env.MCP_HTTP_IT === "1";

function config(name: string, url: string) {
  return {
    name,
    transport: "http" as const,
    url,
    headers: {},
    exposure: "deferred" as const,
    enabled: true,
  };
}

describe.runIf(ENABLED)("真连公开远程 MCP（C78）", () => {
  it(
    "deepwiki：握手 → 列工具 → 真调一次（读仓库结构）",
    { timeout: 60_000 },
    async () => {
      const connection = await createHttpConnection(
        config("deepwiki", "https://mcp.deepwiki.com/mcp"),
      );
      try {
        const tools = await connection.listTools();
        expect(tools.length).toBeGreaterThan(0);
        // 只读工具，不挑名字（远端会改）
        const result = await connection.callTool("read_wiki_structure", {
          repoName: "facebook/react",
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        // 拿到的是**真的**内容，不是空壳
        expect(JSON.stringify(result.content).length).toBeGreaterThan(50);
      } finally {
        await connection.close();
      }
    },
  );

  it(
    "parallel：握手 → 列工具 → 真调一次（联网搜索）",
    { timeout: 60_000 },
    async () => {
      const connection = await createHttpConnection(
        config("parallel", "https://mcp.parallel.ai/mcp"),
      );
      try {
        const tools = await connection.listTools();
        expect(tools.length).toBeGreaterThan(0);
        const result = await connection.callTool("web_search", {
          objective: "what is the date today",
          search_queries: ["today date"],
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(JSON.stringify(result.content).length).toBeGreaterThan(50);
      } finally {
        await connection.close();
      }
    },
  );
});
