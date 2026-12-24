"use client";

// ============================================================
// tools-section —— 工具清单（C87）
// ============================================================
// 每行：名字 + 来源 + 描述；**schema 只在点开时挂 DOM**（长会话/多工具时
// 一次挂全部 `<pre>` 会把页面拖死）。schema 原样 `JSON.stringify(..., 2)`，
// 不裁剪、不改写 —— 它就是随请求发出去的那份定义。
// ============================================================

import { useState } from "react";
import type { RequestToolView } from "@/app/lib/request-view";
import styles from "./index.module.css";

type ToolsSectionProps = {
  tools: RequestToolView[];
};

/** 来源徽章（抽成函数：嵌套三元会被 ESLint `no-nested-ternary` 拦） */
function originLabel(tool: RequestToolView): string {
  if (tool.origin === "builtin") return "内置";
  if (tool.origin === "extension") {
    return tool.extensionId ? `扩展 · ${tool.extensionId}` : "扩展";
  }
  return tool.server ? `MCP · ${tool.server}` : "MCP · 宿主";
}

export function ToolsSection({ tools }: ToolsSectionProps) {
  const [openName, setOpenName] = useState<string>();

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>工具清单</h2>
        <span className={styles.cardMeta}>{tools.length} 把 · schema 原样</span>
      </div>
      <p className={styles.hint}>
        「内置」= lib/tools；「MCP · 宿主」= tool_search / mcp_status /
        mcp_connect；「MCP · server」= 远端 tools/list 来的；「扩展 · id」=
        扩展注册的工具。
      </p>
      <ul className={styles.tools}>
        {tools.map((tool) => {
          const open = openName === tool.name;
          return (
            <li key={tool.name} className={styles.tool}>
              <button
                type="button"
                className={styles.toolHead}
                aria-expanded={open}
                onClick={() => setOpenName(open ? undefined : tool.name)}
              >
                <span className={styles.toolName}>{tool.name}</span>
                <span className={styles.tag}>{originLabel(tool)}</span>
                <span className={styles.toolToggle}>
                  {open ? "收起" : "schema"}
                </span>
              </button>
              <p className={styles.toolDesc}>{tool.description}</p>
              {open ? (
                <>
                  {tool.guidelines.length > 0 ? (
                    <ul className={styles.guidelines}>
                      {tool.guidelines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                  <pre className={styles.schema}>
                    {JSON.stringify(tool.parameters, null, 2)}
                  </pre>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
