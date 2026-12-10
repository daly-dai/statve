// ============================================================
// prompt-entries —— 把「提示词里的一段文本」切成可读的条目（C98）
// ============================================================
// 只做**行级重排**，不改一个字：这是请求观察页（C87）的根基 ——
// 那屏必须"看到的就是发出去的"，任何渲染（Markdown / 加粗 / trim）都会让它撒谎。
//
// 两个导出是一对：
//   · `parsePromptText`   把文本切成条目（区分条目 / 普通行 / 空行）
//   · `rebuildPromptText` 把条目拼回去 —— 单测拿它当保真的**判据**
//     （`rebuild(parse(text)) === text`，不是"看起来一样"）
//
// 识别的条目形态只有一种：Markdown 列表项 `- \`名字\`: 描述`。
// 为什么只认这一种：它不是"通用 Markdown 解析"，而是"技能清单 / 工具规矩"这两块
// 真实存在的形状；认不出来的一律原样当普通行（宁可少折，不可改写）。

/** 条目 / 普通行 / 空行 —— 空行也要留：拼回去要靠它 */
export type PromptEntry =
  | { kind: "item"; name: string; description: string; raw: string }
  | { kind: "plain"; text: string }
  | { kind: "gap" };

/** `- \`名字\`: 描述` —— 名字里不允许反引号，描述可以任意 */
const ITEM_LINE = /^- `([^`]+)`: ?(.*)$/;

/** 一段提示词文本 → 条目（逐行切，续行并入上一条） */
export function parsePromptText(text: string): PromptEntry[] {
  const entries: PromptEntry[] = [];
  let current: Extract<PromptEntry, { kind: "item" }> | undefined;

  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      current = undefined;
      entries.push({ kind: "gap" });
      continue;
    }
    if (line.startsWith("- ")) {
      const matched = ITEM_LINE.exec(line);
      current = matched
        ? {
            kind: "item",
            name: matched[1] ?? "",
            description: matched[2] ?? "",
            raw: line,
          }
        : // 形态不标准（不是 `- 名字: 描述`）：仍当一个条目，名字留空，
          // 正文保留 `- ` 之后的内容 —— 宁可少折，不许丢字。
          { kind: "item", name: "", description: line.slice(2), raw: line };
      entries.push(current);
      continue;
    }
    if (current !== undefined) {
      current.description += `\n${line}`;
      current.raw += `\n${line}`;
      continue;
    }
    entries.push({ kind: "plain", text: line });
  }

  return entries;
}

/** 条目 → 原文（**保真判据**：必须逐字节等于输入） */
export function rebuildPromptText(entries: readonly PromptEntry[]): string {
  return entries
    .map((entry) => {
      if (entry.kind === "item") return entry.raw;
      if (entry.kind === "plain") return entry.text;
      return "";
    })
    .join("\n");
}
