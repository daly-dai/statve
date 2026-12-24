"use client";

// ============================================================
// RequestPane —— 「请求」观察页（C87）
// ============================================================
// 职责一句话：把 `GET /api/request` 拿到的"下一次请求会发出去的东西"摊开。
//
// 三条硬规则（详案 §4.5 / §4.6 / §4.13）：
//   1. **每次挂载都重新抓**（`cache: no-store`，无 store / 无 localStorage）——
//      打开或点「重新抓取」才会请求，不轮询。
//   2. **保真**：提示词与工具 schema 用 `<pre>` 原样输出（只做 HTML 转义），
//      不渲染 markdown、不 trim、不截断；唯一截断的是上下文预览（带…和真实 chars）。
//   3. **长会话不全挂**：上下文默认首 2 + 尾 3，每点一次只多挂 100 条；
//      工具 schema 点开才挂；提示词长块默认折叠。
//
// 文件拆分：壳（本文件）+ 五个 section（同目录）。拆的理由是 `app/**/*.tsx`
// 的 500 行上限 —— 一个文件里塞"取数 + 六块视图"必超。
// ============================================================

import { useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { fetchRequestView } from "@/app/services/chat";
import type { RequestView } from "@/app/lib/request-view";
import styles from "./index.module.css";
import { Header, Readouts } from "./summary";
import { PromptSection } from "./prompt-section";
import { ToolsSection } from "./tools-section";
import { ContextSection } from "./context-section";
import { McpSection, ResourcesSection } from "./mcp";

type RequestPaneProps = {
  sessionId: string;
};

export function RequestPane({ sessionId }: RequestPaneProps) {
  const [view, setView] = useState<RequestView>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  // 重新抓取：loading 在**事件里**置位（effect 里同步 setState 会触发
  // cascading render，ESLint 的 react-hooks/set-state-in-effect 会拦）。
  function reload() {
    setLoading(true);
    setError(undefined);
    setReloadKey((key) => key + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    fetchRequestView(sessionId, { signal: controller.signal })
      .then((next) => {
        if (cancelled) return;
        setView(next);
        setError(undefined);
      })
      .catch((cause: unknown) => {
        // 卸载 / 切会话导致的 abort 不是错误 —— 静默退出
        if (cancelled || (cause as Error).name === "AbortError") return;
        // 失败时**不保留旧数据**：旧读数被当成当前，比空着更危险（详案 §4.7）
        setView(undefined);
        setError((cause as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [sessionId, reloadKey]);

  if (loading && !view) {
    return <p className={styles.empty}>正在装配这一份请求…</p>;
  }

  if (error) {
    return (
      <div className={styles.empty}>
        <p className={styles.errorText}>{error}</p>
        <Button variant="default" onClick={reload}>
          重试
        </Button>
      </div>
    );
  }

  if (!view) return null;

  return (
    <div className={styles.pane}>
      <Header view={view} loading={loading} onReload={reload} />
      <Readouts view={view} />
      {view.mcp.stale ? (
        <p className={styles.flash}>
          这份是旧快照：MCP 宿主已重建，读数可能读不到 —— 再抓一次。
        </p>
      ) : null}
      <PromptSection view={view} />
      <ToolsSection tools={view.tools.items} />
      <ContextSection key={view.fetchedAt} context={view.context} />
      <McpSection
        servers={view.mcp.servers}
        problems={view.mcp.problems}
        stale={view.mcp.stale}
      />
      <ResourcesSection view={view} />
    </div>
  );
}
