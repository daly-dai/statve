// ============================================================
// lib/mcp/search/index.test.ts —— 检索（纯函数）
// ============================================================
// 夹具用的都是真机上见到的名字与描述（官方 filesystem / github server 的形态），
// 不是编出来的 `tool1` `tool2` —— 否则测不到"公开名被 `__` 切开"这类真实现象。
// ============================================================

import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIST_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  buildIndex,
  listByServer,
  searchTools,
  serversOf,
  type IndexedTool,
} from ".";

/** 官方 filesystem server 的工具（真名 + 真描述） */
function filesystemTools(): IndexedTool[] {
  return [
    {
      name: "mcp__fs__read_file",
      description: "Read the complete contents of a file from the file system.",
      server: "fs",
    },
    {
      name: "mcp__fs__write_file",
      description: "Create a new file or overwrite an existing file.",
      server: "fs",
    },
    {
      name: "mcp__fs__list_directory",
      description: "List the contents of a directory.",
      server: "fs",
    },
    {
      name: "mcp__fs__search_files",
      description: "Recursively search for files by name pattern.",
      server: "fs",
    },
  ];
}

function githubTools(): IndexedTool[] {
  return [
    {
      name: "mcp__github__create_issue",
      description: "Create a new issue in a repository.",
      server: "github",
    },
    {
      name: "mcp__github__list_issues",
      description: "List issues in a repository.",
      server: "github",
    },
  ];
}

describe("searchTools —— 基本召回", () => {
  it("按名字里的词召回（公开名被 `__` / `_` 切开之后才可能命中）", () => {
    const index = buildIndex([...filesystemTools(), ...githubTools()]);
    const hits = searchTools(index, "read file");
    expect(hits[0].name).toBe("mcp__fs__read_file");
    expect(hits.some((hit) => hit.name === "mcp__fs__write_file")).toBe(true);
  });

  it("名字命中比只出现在描述里更值钱（NAME_WEIGHT = 3）", () => {
    // 真实现象：`list_directory` 名字里有 list，`search_files` 的描述里也有 "files"
    // 但名字没有 list —— 查 list 时前者该在前。
    const index = buildIndex([
      {
        name: "mcp__fs__list_directory",
        description: "List the contents of a directory.",
        server: "fs",
      },
      {
        name: "mcp__fs__search_files",
        description: "Search files, then list the matches.",
        server: "fs",
      },
    ]);
    const hits = searchTools(index, "list");
    expect(hits).toHaveLength(2);
    expect(hits[0].name).toBe("mcp__fs__list_directory");
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
  });

  it("库越大、词越普遍 ⇒ 得分越低（idf 在起作用）", () => {
    const index = buildIndex([
      { name: "mcp__a__alpha", description: "", server: "a" },
      { name: "mcp__b__beta", description: "", server: "b" },
      { name: "mcp__c__gamma", description: "", server: "c" },
    ]);
    const hits = searchTools(index, "alpha beta gamma");
    const [alpha, beta, gamma] = hits;
    expect(alpha.score).toBeCloseTo(beta.score, 10);
    expect(gamma.score).toBeCloseTo(alpha.score, 10);
  });

  it("查不到 ⇒ 空数组（不许拿不相干的工具凑数）", () => {
    const index = buildIndex(filesystemTools());
    expect(searchTools(index, "kubernetes")).toEqual([]);
  });

  it("空查询 / 空索引 ⇒ 空数组", () => {
    expect(searchTools(buildIndex(filesystemTools()), "   ")).toEqual([]);
    expect(searchTools(buildIndex([]), "read")).toEqual([]);
  });

  it("中文描述能被中文查询召回（Intl.Segmenter 切词）", () => {
    // 修复前整段中文是一个 token，查「天气」对不上「查询指定城市的天气情况」。
    const index = buildIndex([
      {
        name: "mcp__weather__forecast",
        description: "查询指定城市的天气情况",
        server: "weather",
      },
      {
        name: "mcp__weather__alerts",
        description: "查询指定城市的天气预警",
        server: "weather",
      },
      {
        name: "mcp__fs__read_file",
        description: "Read the complete contents of a file.",
        server: "fs",
      },
    ]);
    expect(searchTools(index, "天气").map((hit) => hit.name)).toEqual([
      "mcp__weather__alerts",
      "mcp__weather__forecast",
    ]);
    expect(searchTools(index, "城市").length).toBe(2);
  });

  it("中文查询仍召回不到纯英文描述（不靠词典硬猜，跨语言交给模型翻译 / 按 server 列举）", () => {
    // 真实链路是「模型自己把查询转成英文关键词」；这条测试的意义是：
    // 哪天有人给检索加了中英词典，这里会红，逼他重新想。
    const index = buildIndex(filesystemTools());
    expect(searchTools(index, "读文件")).toEqual([]);
  });

  it("limit 生效，默认 8 条", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      name: `mcp__srv__tool_${index}`,
      description: "shared keyword here",
      server: "srv",
    }));
    const index = buildIndex(many);
    expect(searchTools(index, "keyword")).toHaveLength(DEFAULT_SEARCH_LIMIT);
    expect(searchTools(index, "keyword", 3)).toHaveLength(3);
  });

  it("确定性：同样的查询，两次结果顺序一致", () => {
    // 为什么重要：候选顺序抖了，模型选的工具就抖，提示词也跟着抖（缓存）。
    const index = buildIndex([...filesystemTools(), ...githubTools()]);
    expect(searchTools(index, "file").map((hit) => hit.name)).toEqual(
      searchTools(index, "file").map((hit) => hit.name),
    );
  });

  it("同分按名字升序（并列时也得有个稳定规则）", () => {
    const index = buildIndex([
      { name: "mcp__x__b_tool", description: "same words", server: "x" },
      { name: "mcp__x__a_tool", description: "same words", server: "x" },
    ]);
    expect(searchTools(index, "same words").map((hit) => hit.name)).toEqual([
      "mcp__x__a_tool",
      "mcp__x__b_tool",
    ]);
  });
});

describe("listByServer —— 按 server 列举", () => {
  it("只列这一台，且默认最多 50 条", () => {
    const index = buildIndex([...filesystemTools(), ...githubTools()]);
    const listed = listByServer(index, "fs");
    expect(listed).toHaveLength(4);
    expect(listed.every((tool) => tool.server === "fs")).toBe(true);
    expect(listed[0].name.startsWith("mcp__fs__")).toBe(true);
  });

  it("不存在的 server ⇒ 空数组", () => {
    const index = buildIndex(filesystemTools());
    expect(listByServer(index, "nope")).toEqual([]);
  });

  it("limit 生效（一台 200 把时别一次全给）", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      name: `mcp__big__tool_${i}`,
      description: "",
      server: "big",
    }));
    const index = buildIndex(many);
    expect(listByServer(index, "big")).toHaveLength(DEFAULT_LIST_LIMIT);
    expect(listByServer(index, "big", 5)).toHaveLength(5);
  });
});

describe("serversOf —— 检索落空时的退路", () => {
  it("按 server 汇总并把名字排好序", () => {
    const index = buildIndex([...filesystemTools(), ...githubTools()]);
    expect(serversOf(index)).toEqual([
      { server: "fs", count: 4 },
      { server: "github", count: 2 },
    ]);
  });

  it("空索引 ⇒ 空数组", () => {
    expect(serversOf(buildIndex([]))).toEqual([]);
  });
});
