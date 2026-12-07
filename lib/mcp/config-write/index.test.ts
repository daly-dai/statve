// ============================================================
// lib/mcp/config-write/index.test.ts —— 往 mcp.json 里写一个开关
// ============================================================
// 夹具都落在 mkdtemp 的临时目录里，**不碰用户真配置**。
// 每条用例注明"这个状态为什么真的会发生"：这些不是为难实现的编造，而是
// 人手改 JSON / 两个程序同时写 / 编辑器里改到一半 的日常。
// ============================================================

import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setServerEnabled } from ".";
import { loadMcpConfig } from "../config";

let base = "";
let seq = 0;
let configPath = "";

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "statve-mcp-config-write-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** 每个用例一份全新的文件（同一个文件夹里，方便顺手断言"没有残留临时文件"） */
beforeEach(() => {
  configPath = join(base, `mcp-${seq++}.json`);
});

function write(content: string): void {
  writeFileSync(configPath, content, "utf8");
}

const read = (): string => readFileSync(configPath, "utf8");

/** 真实配置的缩进形态（2 空格、多台、带 env 与 description） */
const REAL_WORLD = `{
  "mcpServers": {
    "weather": {
      "command": "npx",
      "args": ["-y", "@dangahagan/weather-mcp@latest"],
      "env": {
        "WEATHER_UNITS": "metric"
      },
      "description": "天气预报与逐小时预报"
    },
    "github": {
      "command": "npx",
      "args": ["-y", "github-mcp"]
    }
  }
}
`;

describe("setServerEnabled —— 关掉一台", () => {
  it("写进 `enabled: false`，**其它键与缩进风格都保留**", () => {
    // 真实状态：用户在配置弹框里点「关」。文件里还有 env / description / 另一台。
    write(REAL_WORLD);
    expect(
      setServerEnabled({ configPath, name: "weather", enabled: false }),
    ).toEqual({
      ok: true,
    });

    const after = read();
    expect(after).toContain('"enabled": false');
    // 不认识的键与值一个都不许丢
    expect(after).toContain('"WEATHER_UNITS": "metric"');
    expect(after).toContain("天气预报与逐小时预报");
    expect(after).toContain('"github"');
    // 缩进仍是 2 空格（不是被压成一行、也不是 4 空格）
    expect(after).toContain('\n  "mcpServers"');

    // 再读一遍：配置层真的读成 false（这一步才是"生效"的判据）
    const loaded = loadMcpConfig(configPath);
    expect(loaded.problems).toEqual([]);
    expect(
      loaded.servers.find((server) => server.name === "weather")?.enabled,
    ).toBe(false);
    expect(
      loaded.servers.find((server) => server.name === "github")?.enabled,
    ).toBe(true);
  });

  it("文件末尾**恰好一个**换行（不多不少）", () => {
    write(REAL_WORLD);
    setServerEnabled({ configPath, name: "weather", enabled: false });
    const after = read();
    expect(after.endsWith("}\n")).toBe(true);
    expect(after.endsWith("}\n\n")).toBe(false);
  });

  it("已经是关的 ⇒ 不写盘（mtime 不变，热重载那层不白重建）", () => {
    // 真实状态：界面重复点同一个开关 / 双击。没有这条，文件会每点一次"变新"。
    write(`{"mcpServers": {"weather": {"command": "npx", "enabled": false}}}`);
    const before = read();
    expect(
      setServerEnabled({ configPath, name: "weather", enabled: false }),
    ).toEqual({
      ok: true,
    });
    expect(read()).toBe(before);
  });
});

describe("setServerEnabled —— 打开一台", () => {
  it("`enabled: true` ⇒ **把键删掉**（默认值不落盘）", () => {
    // 真实状态：用户把刚关掉的那台又打开。留一个 `"enabled": true` 进文件，
    // 每次开关都会在 `git diff` 里留一行噪音，而且它和"没写"是同一个意思。
    write(`{"mcpServers": {"weather": {"command": "npx", "enabled": false}}}`);
    expect(
      setServerEnabled({ configPath, name: "weather", enabled: true }),
    ).toEqual({
      ok: true,
    });
    const after = read();
    expect(after).not.toContain("enabled");
    expect(loadMcpConfig(configPath).servers[0]?.enabled).toBe(true);
  });

  it("本来就没有这个键 ⇒ 同样不写盘", () => {
    write(`{"mcpServers": {"weather": {"command": "npx"}}}`);
    const before = read();
    expect(
      setServerEnabled({ configPath, name: "weather", enabled: true }),
    ).toEqual({
      ok: true,
    });
    expect(read()).toBe(before);
  });
});

describe("setServerEnabled —— 拒绝写的时候，原文一个字节不动", () => {
  it("文件不存在 ⇒ missing-file", () => {
    // 真实状态：同名文件被删了 / 数据根换了（STATVE_HOME）。界面上的开关还在。
    const result = setServerEnabled({
      configPath: join(base, "never-created.json"),
      name: "weather",
      enabled: false,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("missing-file");
  });

  it("JSON 坏掉 ⇒ unparsable，且不写", () => {
    // 真实状态：用户正在别的编辑器里改这份文件、改到一半（少一个逗号）。
    const broken = '{"mcpServers": {"weather": {"command": "npx"},}}';
    write(broken);
    const result = setServerEnabled({
      configPath,
      name: "weather",
      enabled: false,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("unparsable");
    expect(read()).toBe(broken);
  });

  it("顶层没有 `mcpServers` ⇒ invalid-shape，且不写", () => {
    const bad = '{"servers": {}}';
    write(bad);
    const result = setServerEnabled({
      configPath,
      name: "weather",
      enabled: false,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("invalid-shape");
    expect(read()).toBe(bad);
  });

  it("没有这个别名 ⇒ server-missing（多半是刚被手删）", () => {
    write(`{"mcpServers": {"github": {"command": "npx"}}}`);
    const result = setServerEnabled({
      configPath,
      name: "weather",
      enabled: false,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("server-missing");
    expect(result.ok === false && result.message).toContain("weather");
  });

  it('这一项不是对象 ⇒ server-not-object（`"weather": true` 这种）', () => {
    write(`{"mcpServers": {"weather": true}}`);
    const result = setServerEnabled({
      configPath,
      name: "weather",
      enabled: false,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("server-not-object");
  });
});

describe("原子写", () => {
  it("写完不在配置目录里留临时文件", () => {
    // 真实状态：写到一半崩了 / rename 失败。留一个 `.mcp.json.tmp-<pid>` 在
    // 用户的数据根里，下次 `ls` 就会看见一个没人认识的怪文件。
    write(REAL_WORLD);
    setServerEnabled({ configPath, name: "weather", enabled: false });
    const leftovers = readdirSync(base).filter((name) =>
      name.startsWith(".mcp.json.tmp-"),
    );
    expect(leftovers).toEqual([]);
  });
});

describe("缩进推断", () => {
  it("4 空格缩进的文件，写回还是 4 空格（不把用户的文件重排成 2 空格）", () => {
    write(
      `{\n    "mcpServers": {\n        "weather": {\n            "command": "npx"\n        }\n    }\n}\n`,
    );
    setServerEnabled({ configPath, name: "weather", enabled: false });
    const after = read();
    expect(after).toContain('\n    "mcpServers"');
    expect(after).toContain('\n            "enabled": false');
  });

  it("压成一行的文件 ⇒ 默认 2 空格（没有可猜的缩进）", () => {
    write(`{"mcpServers": {"weather": {"command": "npx"}}}`);
    setServerEnabled({ configPath, name: "weather", enabled: false });
    expect(read()).toContain('\n  "mcpServers"');
  });
});
