"use client";

// ============================================================
// TranscriptPane —— 转录稿那一格：滚动容器 + 回合 + 末尾两条状态提示
// （2026-11-19 从 page.tsx 拆出）
// ============================================================
// 职责一句话：**对话 tab 里那块能滚的东西，以及吸底跟随**。
//
// C115 补：历史按页给（尾页先到），滚到顶部自动取更早一页；旧页插到上方时
// 按新增高度补偿 scrollTop，画面不跳。一页不够撑满屏幕就继续取，直到能滚
// 或到开头（判断都在本组件——容器在这里，滚动位置也只属于它）。
//
// 切会话时页面用 key={sessionId} 重挂本组件：旧容器的 scrollTop 和
// useStickyScroll 的“没停靠底部”（用户正在看旧会话的历史）都不能带进新会话。
// ============================================================

import { useLayoutEffect, useRef } from "react";
import styles from "./index.module.css";
import { Transcript } from "../transcript";
import type { TranscriptTurn } from "@/app/lib/transcript";
import { useStickyScroll } from "@/app/lib/use-sticky-scroll";

/** 离顶部多近就取更早一页（不是滚到 0 才触发） */
const NEAR_TOP_PX = 96;
/** 屏幕高度浮点误差：内容高度 <= 视口 + 这个值 = 还没法滚 */
const SHORT_SCREEN_EPSILON_PX = 1;

/**
 * 顶部要不要显示「已到开头」。
 * olderCursor === null 有两种来源：真的翻到了开头，或这个会话根本没有更早的页
 * （新会话的第一条消息 / 只有一页的短会话）。只有真的向前翻过页
 * （olderLoadedSeq > 0）才说明「已到开头」，否则那句提示对新会话是噪音。
 */
function historyStartVisible(input: {
  historyLoading: boolean;
  historyError: string;
  loadingOlder: boolean;
  olderError: string;
  olderLoadedSeq: number;
  olderCursor: string | null;
  turnCount: number;
}): boolean {
  return (
    !input.historyLoading &&
    !input.historyError &&
    !input.loadingOlder &&
    !input.olderError &&
    input.olderLoadedSeq > 0 &&
    input.olderCursor === null &&
    input.turnCount > 0
  );
}

type TranscriptPaneProps = {
  /** 按回合折好的转录稿（纯函数 buildTranscript 的产物） */
  turns: readonly TranscriptTurn[];
  /** 本轮 run 还在跑：最后一回合不折叠、计时器在走 */
  streaming: boolean;
  /** bash 命令的实时输出（toolCallId → 文本） */
  toolOutputs: Record<string, string> | undefined;
  /** 本轮 run 的本机起点（计时器用；undefined = 没有就不显示钟） */
  liveSince: number | undefined;
  /** 后端正在压缩上下文（B2）：给用户一条明确反馈，不然像卡住了 */
  compacting: boolean;
  /** 历史分页：再往前一页的游标；null = 已到开头 */
  olderCursor: string | null;
  loadingOlder: boolean;
  olderError: string;
  historyLoading: boolean;
  historyError: string;
  /** 每前置成功一页 +1：用它判断「滚动位置要补偿」 */
  olderLoadedSeq: number;
  onLoadOlder: () => void | Promise<void>;
  onRetryHistory: () => void | Promise<void>;
  /** C13 命令：执行中的提示 + 结果兜底文案（压缩成功时文案为空） */
  command: { running: boolean; feedback: string };
};

export function TranscriptPane({
  turns,
  streaming,
  toolOutputs,
  liveSince,
  compacting,
  olderCursor,
  loadingOlder,
  olderError,
  historyLoading,
  historyError,
  olderLoadedSeq,
  onLoadOlder,
  onRetryHistory,
  command,
}: TranscriptPaneProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const lastOlderSeqRef = useRef(olderLoadedSeq);
  const lastHeightRef = useRef<number | null>(null);

  // ---- 滚动跟随（吸底）----
  // 由 useStickyScroll 判定"用户是否停靠底部"：停靠才自动滚；滚上去看历史
  // 就停止跟随。否则用户刚滚到顶、旧页一插进来，就被拽回底部了。
  const follow = useStickyScroll(boxRef);
  // useLayoutEffect：新会话首次出现就在绘制前落到底部，不先闪一帧顶部。
  useLayoutEffect(() => {
    if (!follow) return;
    const box = boxRef.current;
    box?.scrollTo(0, box.scrollHeight);
  }, [follow, turns]);

  // ---- 旧页插到顶部时补偿滚动位置；内容不够滚就继续取 ----
  // useLayoutEffect：浏览器还没绘制这一帧， scrollTop 先调好，看不到闪动。
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;

    if (
      olderLoadedSeq > lastOlderSeqRef.current &&
      lastHeightRef.current !== null
    ) {
      box.scrollTop += box.scrollHeight - lastHeightRef.current;
    }
    lastOlderSeqRef.current = olderLoadedSeq;
    lastHeightRef.current = box.scrollHeight;

    const canAutoFill =
      !historyLoading &&
      !historyError &&
      !loadingOlder &&
      !olderError &&
      olderCursor !== null &&
      box.scrollHeight <= box.clientHeight + SHORT_SCREEN_EPSILON_PX;
    if (canAutoFill) void onLoadOlder();
  }, [
    olderLoadedSeq,
    olderCursor,
    loadingOlder,
    olderError,
    historyLoading,
    historyError,
    turns,
    onLoadOlder,
  ]);

  const maybeLoadOlder = (): void => {
    const box = boxRef.current;
    if (!box || box.scrollTop > NEAR_TOP_PX) return;
    if (
      historyLoading ||
      historyError ||
      loadingOlder ||
      olderError ||
      olderCursor === null
    ) {
      return;
    }
    void onLoadOlder();
  };

  const atHistoryStart = historyStartVisible({
    historyLoading,
    historyError,
    loadingOlder,
    olderError,
    olderLoadedSeq,
    olderCursor,
    turnCount: turns.length,
  });

  return (
    <div
      className={styles.transcript}
      ref={boxRef}
      data-role="transcript"
      onScroll={maybeLoadOlder}
    >
      <div className={styles.reel}>
        <div
          className={styles.historyNote}
          aria-live="polite"
          data-role="history-note"
        >
          {historyLoading && (
            <>
              <span className={styles.historySpin} aria-hidden="true" />
              <span>正在加载会话…</span>
            </>
          )}
          {!historyLoading && historyError && (
            <>
              <span title={historyError}>会话历史加载失败</span>
              <button
                type="button"
                className={styles.historyRetry}
                onClick={() => void onRetryHistory()}
              >
                重试
              </button>
            </>
          )}
          {!historyLoading && !historyError && loadingOlder && (
            <>
              <span className={styles.historySpin} aria-hidden="true" />
              <span>正在加载更早的消息…</span>
            </>
          )}
          {!historyLoading && !historyError && !loadingOlder && olderError && (
            <>
              <span title={olderError}>加载更早的消息失败</span>
              <button
                type="button"
                className={styles.historyRetry}
                onClick={() => void onLoadOlder()}
              >
                重试
              </button>
            </>
          )}
          {atHistoryStart && <span>已到开头</span>}
        </div>
        {/* C57：转录稿按**回合**渲染（一次对话 = 一个回合），不再一条消息一行。
            折叠规则、工具行、最终回答的切法都在 <Transcript> / app/lib/transcript 里；
            这里只负责"这一轮还在不在跑"和末尾的两条提示。 */}
        <Transcript
          turns={turns}
          streaming={streaming}
          toolOutputs={toolOutputs}
          liveSince={liveSince}
        />
        {compacting && (
          <div className={styles.compacting} role="status">
            <span className={styles.compactingLabel}>上下文超出上限</span>
            <span>正在压缩上下文，请稍候…</span>
          </div>
        )}
        {command.running && (
          <div className={styles.compacting} role="status">
            <span className={styles.compactingLabel}>命令</span>
            <span>正在执行，请稍候…</span>
          </div>
        )}
        {command.feedback && (
          <div className={styles.compacting} role="status">
            <span>{command.feedback}</span>
          </div>
        )}
      </div>
    </div>
  );
}
