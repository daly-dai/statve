"use client";

// ============================================================
// config-dialog/mcp-test-message —— MCP「测试连接」的结果内容
// ============================================================
// C167：原来这套内容住在自建 toast 里（config-dialog/toast.tsx）。
// 现在统一交给 ui/message —— 这里只负责把结果拼成 ReactNode，
// 计时 / 定位 / 排队 / 悬停暂停都由 ui/message 一套负责。
// ============================================================

import type { ReactNode } from "react";
import type {
  ConfigMcpServer,
  McpTestResult,
} from "@/app/services/config/types";
import styles from "./mcp-test-message.module.css";

export type McpTestMessage = {
  ok: boolean;
  content: ReactNode;
};

export function mcpTestMessageOf(
  server: ConfigMcpServer,
  result: McpTestResult,
): McpTestMessage {
  if (result.ok) {
    return {
      ok: true,
      content: (
        <div className={styles.body}>
          <span className={styles.title}>
            {result.probed
              ? `「${server.name}」已连上（这台当前是关闭的）`
              : `「${server.name}」已连上`}
          </span>
          <span className={styles.detail}>
            {result.toolCount} 把工具 · {formatDuration(result.durationMs)}
            {result.probed ? " · 测完已断开" : ""}
          </span>
        </div>
      ),
    };
  }
  return {
    ok: false,
    content: (
      <div className={styles.body}>
        <span className={styles.title}>「{server.name}」连接失败</span>
        {result.error ? (
          <span className={styles.detail}>{result.error}</span>
        ) : null}
        {result.lastError ? (
          <details className={styles.evidenceWrap}>
            <summary>看三段证据</summary>
            <pre className={styles.evidence}>{result.lastError}</pre>
          </details>
        ) : null}
      </div>
    ),
  };
}

/** 耗时的人话（1.2s / 850ms）—— 与 `lib/tools/mcp-connect` 同一套口径 */
function formatDuration(ms: number): string {
  return ms >= 1_000 ? `${(ms / 1_000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}
