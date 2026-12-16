// ============================================================
// lib/mcp/config/index.test.ts —— 配置的读 + 校验（沙箱里能跑，全是纯 IO）
// ============================================================
// 夹具都写在 mkdtemp 的临时目录里，**不碰用户真配置**（`~/.statve/mcp.json`）。
// 每条夹具注明「这个状态为什么真的会发生」—— 坏配置不是编出来为难实现的，
// 是人手改 JSON 时天天出的那几种错（漏逗号、写成 HTTP、别名写成 `my.server`）。
// ============================================================

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMcpConfig } from ".";

let base = "";
let seq = 0;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "statve-mcp-config-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** 写一份临时配置（每个用例一份文件，互不污染） */
function writeConfig(content: string): string {
  const filePath = join(base, `mcp-${seq++}.json`);
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

/** 一份最小的合法配置（后面很多用例在它上面改一处） */
function configWith(serverBody: string, name = "github"): string {
  return `{"mcpServers": {"${name}": ${serverBody}}}`;
}

describe("loadMcpConfig —— 文件层面", () => {
  it("文件不存在 ⇒ 空配置且**没有问题**（首次运行就是这样）", () => {
    const result = loadMcpConfig(join(base, "not-created-yet.json"));
    expect(result.servers).toEqual([]);
    expect(result.problems).toEqual([]);
  });

  it("空对象 `{}` ⇒ 文件级问题（不是「没配 server」，是写错了形状）", () => {
    // 真实状态：人第一次手写，很容易只写一个 `{}` 或者忘了包 `mcpServers`。
    const result = loadMcpConfig(writeConfig("{}"));
    expect(result.servers).toEqual([]);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].scope).toBe("file");
    expect(result.problems[0].message).toMatch(/mcpServers/);
  });

  it("JSON 坏掉 ⇒ 文件级问题，且带出原始报错（能定位到哪一行）", () => {
    // 真实状态：手改 JSON 最常见的错就是多/少一个逗号。
    const result = loadMcpConfig(
      writeConfig('{"mcpServers": {"github": {"command": "npx"},}}'),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0].scope).toBe("file");
    expect(result.problems[0].message).toMatch(/不是合法的 JSON/);
  });
});

describe("loadMcpConfig —— 一台 server 的字段", () => {
  it("只给 command：args=[]、env={}、exposure 默认 codemode、enabled 默认 true", () => {
    // 真实状态：最省事的写法（`npx` 一行命令），也是文档里 hello-world 的形态。
    const result = loadMcpConfig(writeConfig(configWith('{"command": "npx"}')));
    expect(result.problems).toEqual([]);
    expect(result.servers).toEqual([
      {
        name: "github",
        transport: "stdio",
        command: "npx",
        args: [],
        env: {},
        exposure: "codemode",
        enabled: true,
      },
    ]);
  });

  it("全字段都给：原样保留（env 是凭据的家，cwd 是私有脚本的家）", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith(
          JSON.stringify({
            command: "node",
            args: ["server.js", "--verbose"],
            env: { GITHUB_TOKEN: "x", LOG_LEVEL: "debug" },
            cwd: "C:\\tools",
            exposure: "direct",
          }),
        ),
      ),
    );
    expect(result.problems).toEqual([]);
    expect(result.servers[0]).toMatchObject({
      command: "node",
      args: ["server.js", "--verbose"],
      env: { GITHUB_TOKEN: "x", LOG_LEVEL: "debug" },
      cwd: "C:\\tools",
      exposure: "direct",
    });
  });

  it("按别名排序：文件里怎么排都不影响产物（工具清单要稳定）", () => {
    // 真实状态：人往文件里新加一台，通常就顺手写在末尾。
    const result = loadMcpConfig(
      writeConfig(
        `{"mcpServers": {"zeta": {"command": "a"}, "alpha": {"command": "b"}}}`,
      ),
    );
    expect(result.servers.map((server) => server.name)).toEqual([
      "alpha",
      "zeta",
    ]);
  });

  it("description：给模型看的一句「这台是干什么的」会被保留（2026-12-04）", () => {
    // 现场：提示词里只有「weather：6 把工具」⇒ 模型不知道它是查天气的，
    // 于是查天气时更容易想到 web_search（真机撞到过）。
    const result = loadMcpConfig(
      writeConfig(
        configWith(
          JSON.stringify({
            command: "npx",
            args: ["-y", "@dangahagan/weather-mcp@latest"],
            description: "  天气预报与逐小时预报（Open-Meteo 数据源）  ",
          }),
        ),
      ),
    );

    expect(result.problems).toEqual([]);
    expect(result.servers[0]?.description).toBe(
      "天气预报与逐小时预报（Open-Meteo 数据源）",
    );
  });

  it("description 写成了非字符串 ⇒ 报出来，不静默丢掉", () => {
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx", "description": 42}')),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0]?.message).toContain("description");
  });

  it("`enabled: false` ⇒ 读成关掉（配置弹框关的就是这个键，2026-12-04）", () => {
    // 真实状态：用户在配置弹框里点「关」，文件里就多了这一行。
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx", "enabled": false}')),
    );
    expect(result.problems).toEqual([]);
    expect(result.servers[0]?.enabled).toBe(false);
  });

  it("`enabled` 写成了带引号的字符串 ⇒ 报出来（不许静默当开着）", () => {
    // 真实状态：手写 JSON 时把布尔写成 `"false"` 是很常见的错；
    // 静默当开着的后果是"我明明关了它怎么还在连"。
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx", "enabled": "false"}')),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0]).toMatchObject({ scope: "server" });
    expect(result.problems[0]?.message).toContain("enabled");
  });
});

describe("loadMcpConfig —— 坏一台不连累别的（软降级）", () => {
  it("一台缺 command ⇒ 只有它被跳过，另一台照常", () => {
    // 真实状态：加第二台时手滑（少写一个字段），不该让已有的那台跟着失效。
    const result = loadMcpConfig(
      writeConfig(
        `{"mcpServers": {
          "good": {"command": "npx", "args": ["-y", "ok"]},
          "broken": {"args": ["-y", "x"]}
        }}`,
      ),
    );
    expect(result.servers.map((server) => server.name)).toEqual(["good"]);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatchObject({
      scope: "server",
      server: "broken",
    });
    expect(result.problems[0].message).toMatch(/command/);
  });

  it("别名带点（`my.server`）⇒ 报别名不合法（它会变成工具名前缀）", () => {
    // 真实状态：很多人的命名习惯就是 `my.server`、`company.internal`；
    // 而公开名要拼 `mcp__<别名>__<原始名>`，模型侧只认 [A-Za-z0-9_-]。
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx"}', "my.server")),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0].message).toMatch(/别名不合法/);
  });
});

describe("loadMcpConfig —— exposure：三档与 opt-in", () => {
  it("`codemode` 是可配置的档（2026-12-17 起）", () => {
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx", "exposure": "codemode"}')),
    );
    expect(result.problems).toEqual([]);
    expect(result.servers[0].exposure).toBe("codemode");
  });

  it("显式 `deferred` 仍是合法值（默认改了，但 opt-in 不变）", () => {
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx", "exposure": "deferred"}')),
    );
    expect(result.problems).toEqual([]);
    expect(result.servers[0].exposure).toBe("deferred");
  });

  it.each(["model-only", "hidden"])("`%s` 同样报「没实现」", (exposure) => {
    const result = loadMcpConfig(
      writeConfig(configWith(`{"command": "npx", "exposure": "${exposure}"}`)),
    );
    expect(result.problems[0].message).toMatch(/没实现/);
  });

  it("`lazy` 这种笔误 ⇒ 报「认不出来」并列出五档", () => {
    // 真实状态：pi 的文档里确实有 `deferred` 这一档，人容易记成 lazy/ondemand。
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx", "exposure": "lazy"}')),
    );
    expect(result.problems[0].message).toMatch(/认不出来/);
    expect(result.problems[0].message).toMatch(/deferred/);
  });
});

describe("远程 HTTP server（C78）—— 写 url 就是远程，写 command 就是本地", () => {
  it("只给 url ⇒ transport=http、headers 默认空对象", () => {
    // 真实状态：SaaS 类 MCP 的官方配置就是一段 url（Parallel / DeepWiki 都是）。
    const result = loadMcpConfig(
      writeConfig(configWith('{"url": "https://mcp.deepwiki.com/mcp"}')),
    );
    expect(result.problems).toEqual([]);
    expect(result.servers).toEqual([
      {
        name: "github",
        transport: "http",
        url: "https://mcp.deepwiki.com/mcp",
        headers: {},
        exposure: "codemode",
        enabled: true,
      },
    ]);
  });

  it("url + headers：原样带上（API key 放头里，这条路没有 env）", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith(
          JSON.stringify({
            url: "https://mcp.parallel.ai/mcp",
            headers: { "X-API-Key": "k-123", "X-Extra": "1" },
            description: "联网搜索",
          }),
        ),
      ),
    );
    expect(result.problems).toEqual([]);
    expect(result.servers[0]).toMatchObject({
      transport: "http",
      headers: { "X-API-Key": "k-123", "X-Extra": "1" },
      description: "联网搜索",
    });
  });

  it("url 不是 http(s) ⇒ 该台问题（不静默放行）", () => {
    const result = loadMcpConfig(
      writeConfig(configWith('{"url": "mcp.deepwiki.com/mcp"}')),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0]?.message).toMatch(/https?:/);
  });

  it("url 和 command 同时写 ⇒ 该台问题（说不清是哪一种就不猜）", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith('{"command": "npx", "url": "https://x.example/mcp"}'),
      ),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0]?.message).toMatch(/二选一/);
  });

  it("两个都没写 ⇒ 说清「写哪个」", () => {
    const result = loadMcpConfig(writeConfig(configWith("{}")));
    expect(result.servers).toEqual([]);
    expect(result.problems[0]?.message).toMatch(/command/);
    expect(result.problems[0]?.message).toMatch(/url/);
  });

  it("headers 形状不对 ⇒ 该台问题", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith('{"url": "https://x.example/mcp", "headers": {"A": 1}}'),
      ),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0]?.message).toMatch(/headers/);
  });

  it("旧 SSE（type: sse）⇒ 明确拒绝，并告诉人改成什么", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith('{"type": "sse", "url": "https://x.example/sse"}'),
      ),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0]?.message).toMatch(/sse/i);
    expect(result.problems[0]?.message).toMatch(/把 type 去掉/);
  });

  it("单测里那条「只支持 stdio」的老断言已经作废（改成 url + command 二选一）", () => {
    // 这一条不是断言某个实现细节，而是**守住口径别再回潮**：
    // 2026-12-04 之前凡是写 url 的都被拒，现在必须能进。
    const result = loadMcpConfig(
      writeConfig(configWith('{"url": "https://mcp.deepwiki.com/mcp"}')),
    );
    expect(result.servers).toHaveLength(1);
    expect(result.problems).toEqual([]);
  });
});

describe("loadMcpConfig —— 形状不对要说清哪一项", () => {
  it.each([
    ['{"command": "npx", "args": "x"}', "args 要是字符串数组"],
    ['{"command": "npx", "args": ["x", 1]}', "args 要是字符串数组"],
    ['{"command": "npx", "env": {"A": 1}}', "env 要是"],
    ['{"command": "npx", "env": ["A=1"]}', "env 要是"],
    ['{"command": "npx", "cwd": 1}', "cwd 要是字符串"],
  ])("形状不对要说清哪一项：%s", (body, expected) => {
    const result = loadMcpConfig(writeConfig(configWith(body)));
    expect(result.servers).toEqual([]);
    expect(result.problems[0].message).toMatch(new RegExp(expected));
  });
});

describe("versionNegotiation —— 6.9-0b 的子开关", () => {
  it("不写 ⇒ **不带**这个字段（用官方默认 legacy）", () => {
    // 真实状态：绝大多数现役 server 只走 legacy 那套；默认值不该悄悄变成实验档。
    const result = loadMcpConfig(
      writeConfig(configWith('{"command": "npx", "args": []}')),
    );
    expect(result.servers[0].versionNegotiation).toBeUndefined();
  });

  it("写 auto ⇒ 原样带出去（要能翻到实验档）", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith(
          '{"command": "npx", "args": [], "versionNegotiation": "auto"}',
        ),
      ),
    );
    expect(result.servers[0].versionNegotiation).toBe("auto");
  });

  it("写别的 ⇒ 该台问题（不许静默当 legacy）", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith(
          '{"command": "npx", "args": [], "versionNegotiation": "自动"}',
        ),
      ),
    );
    expect(result.servers).toEqual([]);
    expect(result.problems[0]).toMatchObject({ scope: "server" });
    expect(result.problems[0].message).toMatch(/versionNegotiation/);
  });
});

// ------------------------------------------------------------------
// P0-3：拼错的键要提示，不能静默忽略（2026-12-08 整体过一遍审出来的）
// ------------------------------------------------------------------
// 真实状态：人手改 JSON 时 `enabled` 写成 `enable`（少个 d）是很常见的手滑。
// 旧行为是**静默忽略** ⇒ 按默认 `true` 处理 ⇒ 用户以为关了，其实它一直在连、
// 一直在把工具给模型。而同一份文件里 `exposure` 写错是**明确报错**的（"不静默降级"），
// 两种态度 —— 这里补上提示。
describe("P0-3：不认识的字段要提示（只提示、不拒收）", () => {
  it("`enable`（少个 d）⇒ 一条 problem 指出来，但这台**仍然加载**", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith('{"command": "npx", "args": [], "enable": false}'),
      ),
    );

    // 仍然加载：用户可能手写了我们还不认识的扩展字段，拒收会把配置锁死
    expect(result.servers).toHaveLength(1);
    // 而且它按默认开启 —— 这正是"静默失效"的证据：用户以为关了
    expect(result.servers[0].enabled).toBe(true);

    const problem = result.problems.find((item) =>
      item.message.includes("enable"),
    );
    expect(problem).toBeDefined();
    expect(problem?.message).toMatch(/enabled/); // 要把正确写法说出来
    expect(problem?.scope).toBe("server");
  });

  it("`enabled` 写对 ⇒ 没有这条提示（别把正常配置也报警）", () => {
    const result = loadMcpConfig(
      writeConfig(
        configWith('{"command": "npx", "args": [], "enabled": false}'),
      ),
    );
    expect(result.servers[0].enabled).toBe(false);
    expect(result.problems).toEqual([]);
  });
});
