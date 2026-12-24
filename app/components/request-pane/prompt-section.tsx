"use client";

// ============================================================
// prompt-section —— 系统提示词（C87）
// ============================================================
// 保真优先：全文 = `view.prompt.text`（引擎真正拿到的那个字符串），
// 分块只是它的**标注**。两种视图：
//   · 按出处：块 + 来源线 + 徽章（默认长块折叠）；C98 起块体按条目化显示
//   · 按原文：不分块，直接 `<pre>{text}</pre>`（验证"看到的就是全文"）
//
// 不渲染 markdown、不高亮、不 trim —— 任何一步"美化"都会让这屏开始撒谎。
// 条目化只重排：切分与还原在 `app/lib/prompt-entries`，单测保证拼回去逐字节相等。
// ============================================================

import { useState } from "react";
import { Button } from "@/app/components/ui/button";
import type { RequestView } from "@/app/lib/request-view";
import { PromptBlockText } from "./prompt-block";
import styles from "./index.module.css";

/** 出处 → 徽章文案（颜色由 CSS 的 `[data-origin]` 管） */
const ORIGIN_LABEL = {
  static: "默认",
  injected: "注入",
  generated: "动态",
} as const;

/** 复制按钮的三态文案（别写成嵌套三元：ESLint `no-nested-ternary`） */
const COPY_LABEL = {
  idle: "复制全文",
  ok: "已复制",
  fail: "复制失败",
} as const;

type PromptSectionProps = {
  view: RequestView;
};

export function PromptSection({ view }: PromptSectionProps) {
  const [raw, setRaw] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [copyState, setCopyState] = useState<"idle" | "ok" | "fail">("idle");

  async function copyFullText() {
    try {
      await navigator.clipboard.writeText(view.prompt.text);
      setCopyState("ok");
    } catch {
      setCopyState("fail");
    }
    setTimeout(() => setCopyState("idle"), 1500);
  }

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>系统提示词</h2>
        <span className={styles.cardMeta}>
          {view.prompt.blocks.length} 块 · {view.prompt.chars.toLocaleString()}{" "}
          字符 · sha256 #{view.prompt.hash}
        </span>
        <span className={styles.cardActions}>
          <Button
            variant="default"
            size="small"
            onClick={() => void copyFullText()}
          >
            {COPY_LABEL[copyState]}
          </Button>
          <Button
            variant={raw ? "primary" : "default"}
            size="small"
            aria-pressed={raw}
            onClick={() => setRaw((on) => !on)}
          >
            {raw ? "按出处看" : "按原文看"}
          </Button>
        </span>
      </div>

      <p className={styles.hint}>
        来源线：实线 = 默认（写死在 prompt/index.ts）· 虚线 = 注入（文件 /
        配置）· 点线 = 动态（每请求算出）。分块只是标注，拼回去逐字节等于全文。
      </p>

      {raw ? (
        <pre className={styles.promptText}>{view.prompt.text}</pre>
      ) : (
        <ol className={styles.blocks}>
          {view.prompt.blocks.map((block, index) => {
            const open = overrides[block.id] ?? block.text.length <= 800;
            return (
              <li
                key={block.id}
                className={styles.block}
                data-origin={block.origin}
              >
                <div className={styles.blockHead}>
                  <span className={styles.index}>
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h3 className={styles.blockTitle}>{block.title}</h3>
                  <span className={styles.tag}>
                    {ORIGIN_LABEL[block.origin]}
                  </span>
                  <span className={styles.chars}>
                    {block.text.length.toLocaleString()} 字符
                  </span>
                  <span className={styles.source}>{block.source}</span>
                  <button
                    type="button"
                    className={styles.linkButton}
                    aria-expanded={open}
                    onClick={() =>
                      setOverrides((prev) => ({
                        ...prev,
                        [block.id]: !open,
                      }))
                    }
                  >
                    {open ? "收起" : "展开"}
                  </button>
                </div>
                {open ? <PromptBlockText text={block.text} /> : null}
              </li>
            );
          })}
        </ol>
      )}

      <p className={styles.hint}>
        顺序有意义：越靠后越常改 —— 改一块，只废掉它之后的前缀缓存。
      </p>
    </section>
  );
}
