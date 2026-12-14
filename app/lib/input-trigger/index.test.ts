// ============================================================
// input-trigger/index.test.ts —— 触发探测的纯 seam（C14）
// ============================================================
// 夹具说明（AGENTS 11.5）：下面每条输入都是**真实会出现的编辑状态**——
//   · `/comp`、`/compact ` 是命令面板的「开着 / 已收起」两态（C8 T6 的约定）；
//   · `mail foo@bar`、`请@foo` 是用户真实会打的邮箱/中文句子（不该弹面板）；
//   · `@"my dir/fi` 是空格路径打到一半的形态（pi-web / DSH 的引号语法）。
// 没有一条是凭空构造的字段组合。
// ============================================================

import { describe, expect, it } from "vitest";
import {
  decidePanelAction,
  detectTrigger,
  formatFileMention,
  replaceToken,
  tokenKey,
  type TriggerToken,
} from ".";

function mentionAt(input: string, cursor = input.length): TriggerToken {
  const token = detectTrigger(input, cursor);
  expect(token?.kind).toBe("mention");
  return token as TriggerToken;
}

describe("detectTrigger —— 命令形态（与今天逐字一致）", () => {
  it("行首 / + 首 token 无空白 → command", () => {
    const token = detectTrigger("/comp", 5);
    expect(token).toEqual({
      kind: "command",
      start: 0,
      end: 5,
      query: "comp",
    });
  });

  it("名字后面出现空白 → 面板收起（C8 T6：选中技能后继续打要求不该再弹）", () => {
    expect(detectTrigger("/compact ", 9)).toBeNull();
    expect(detectTrigger("/code-review 帮我评审", 21)).toBeNull();
  });

  it("行首空格是退出符（粘贴代码不误判）", () => {
    expect(detectTrigger(" /compact", 9)).toBeNull();
  });

  it("命令优先：/a@b 归命令源（@ 前是 a，本来也不满足 @ 的边界）", () => {
    const token = detectTrigger("/a@b", 4);
    expect(token?.kind).toBe("command");
    expect(token?.query).toBe("a@b");
  });
});

describe("detectTrigger —— @ 形态（DSH / pi-web 同源）", () => {
  it("行首裸 @ 就打开面板（空 query）", () => {
    expect(mentionAt("@")).toMatchObject({
      kind: "mention",
      start: 0,
      query: "",
      quoted: false,
    });
  });

  it("空白后的 @ 才算触发（中英文句子都成立）", () => {
    expect(mentionAt("看 @src/app.ts")).toMatchObject({
      start: 2,
      query: "src/app.ts",
    });
    expect(mentionAt("look @src/app.ts")).toMatchObject({
      start: 5,
      query: "src/app.ts",
    });
  });

  it("邮箱不触发：foo@bar 里的 @ 前不是空白", () => {
    expect(detectTrigger("mail foo@bar", 12)).toBeNull();
  });

  it("中文紧贴 @ 不触发（三家一致：先打空格）", () => {
    expect(detectTrigger("请@foo", 5)).toBeNull();
  });

  it('引号形态 @"… 可以跨空格继续输入', () => {
    expect(mentionAt('a @"my dir/fi')).toMatchObject({
      query: "my dir/fi",
      quoted: true,
    });
  });

  it("闭引号之后 token 结束，不再弹面板", () => {
    expect(detectTrigger('a @"my dir"', 11)).toBeNull();
  });

  it("光标在 token 中间时按光标截断；光标离开 token 后（已打空格）不再弹", () => {
    expect(mentionAt("@src/foo bar", 4)).toMatchObject({ query: "src" });
    expect(detectTrigger("@src/foo bar", 12)).toBeNull();
  });

  it("换行与全角空格都算边界（\\s 的语义）", () => {
    expect(mentionAt("line\n@foo")).toMatchObject({ query: "foo" });
    expect(mentionAt("a\u3000@foo")).toMatchObject({ query: "foo" });
  });

  it("cursor 越界时夹到文本长度", () => {
    expect(mentionAt("@foo", 999)).toMatchObject({ query: "foo" });
  });
});

describe("replaceToken —— 替换与光标", () => {
  it("token 后面已有空白 → 不再补尾空格（避免两个空格）", () => {
    const input = "x @foo y";
    const token = mentionAt(input, 6);
    expect(replaceToken(input, token, "@bar ")).toEqual({
      text: "x @bar y",
      cursor: 6,
    });
  });

  it("token 在句末 → 保留尾空格，光标停在空格后", () => {
    const input = "x @foo";
    const token = mentionAt(input, 6);
    expect(replaceToken(input, token, "@bar ")).toEqual({
      text: "x @bar ",
      cursor: 7,
    });
  });

  it("目录下钻（不闭合）替换后 query 仍可继续输入", () => {
    const input = "@sr";
    const token = mentionAt(input);
    const next = replaceToken(input, token, "@src/");
    expect(next).toEqual({ text: "@src/", cursor: 5 });
    expect(detectTrigger(next.text, next.cursor)).toMatchObject({
      kind: "mention",
      query: "src/",
    });
  });
});

describe("formatFileMention —— 输入框里的文本形态", () => {
  it("普通文件：@path + 尾空格", () => {
    expect(formatFileMention("app/components/composer/index.tsx")).toBe(
      "@app/components/composer/index.tsx ",
    );
  });

  it("含空白：加引号，引号包住整个路径", () => {
    expect(formatFileMention("project files/design brief.md")).toBe(
      '@"project files/design brief.md" ',
    );
  });

  it("目录选中：尾斜杠 + 尾空格；引号形态引号在斜杠外", () => {
    expect(formatFileMention("src", { isDir: true })).toBe("@src/ ");
    expect(formatFileMention("my dir", { isDir: true })).toBe('@"my dir/" ');
  });

  it("目录下钻：不闭合引号、不加尾空格（面板保持打开）", () => {
    expect(formatFileMention("src", { isDir: true, keepOpen: true })).toBe(
      "@src/",
    );
    expect(formatFileMention("my dir", { isDir: true, keepOpen: true })).toBe(
      '@"my dir/',
    );
  });

  it("路径含双引号 / 控制字符 → null（这种候选不该出现）", () => {
    expect(formatFileMention('bad"name.ts')).toBeNull();
    expect(formatFileMention("bad\u0000name.ts")).toBeNull();
  });

  it("反斜杠与 ./ 前缀归一成 POSIX 相对路径", () => {
    expect(formatFileMention(".\\src\\a.ts")).toBe("@src/a.ts ");
  });
});

describe("tokenKey —— Esc 粘性的身份", () => {
  it("同一位置同一段文本 → 同一个键；改字就变", () => {
    const a = mentionAt("@foo");
    const b = mentionAt("@foo");
    const c = mentionAt("@foobar");
    expect(tokenKey(a)).toBe(tokenKey(b));
    expect(tokenKey(a)).not.toBe(tokenKey(c));
  });
});

describe("decidePanelAction —— 面板吃键裁决", () => {
  const base = { open: true, isComposing: false };

  it("↑↓ 归面板（夹取在 hook 里）；Esc 关闭", () => {
    expect(decidePanelAction({ ...base, key: "ArrowDown" })).toBe("next");
    expect(decidePanelAction({ ...base, key: "ArrowUp" })).toBe("prev");
    expect(decidePanelAction({ ...base, key: "Escape" })).toBe("dismiss");
  });

  it("Enter：有候选才 pick，没候选落回发送（未知命令那条路不变）", () => {
    expect(decidePanelAction({ ...base, key: "Enter", itemKind: "file" })).toBe(
      "pick",
    );
    expect(decidePanelAction({ ...base, key: "Enter" })).toBeNull();
  });

  it("Tab：目录下钻、文件选中、命令/技能不抢（parity）", () => {
    expect(decidePanelAction({ ...base, key: "Tab", itemKind: "dir" })).toBe(
      "drill",
    );
    expect(decidePanelAction({ ...base, key: "Tab", itemKind: "file" })).toBe(
      "pick",
    );
    expect(
      decidePanelAction({ ...base, key: "Tab", itemKind: "command" }),
    ).toBeNull();
    expect(decidePanelAction({ ...base, key: "Tab" })).toBeNull();
  });

  it("→ 只对目录下钻；其它不抢（普通光标移动照旧）", () => {
    expect(
      decidePanelAction({ ...base, key: "ArrowRight", itemKind: "dir" }),
    ).toBe("drill");
    expect(decidePanelAction({ ...base, key: "ArrowRight" })).toBeNull();
    expect(
      decidePanelAction({ ...base, key: "ArrowRight", itemKind: "file" }),
    ).toBeNull();
  });

  it("面板没开 / IME 组合期：一律放行", () => {
    expect(
      decidePanelAction({ open: false, isComposing: false, key: "ArrowDown" }),
    ).toBeNull();
    expect(
      decidePanelAction({
        open: true,
        isComposing: true,
        key: "Enter",
        itemKind: "file",
      }),
    ).toBeNull();
  });
});
