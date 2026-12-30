"use client";

// ============================================================
// run-store.ts —— 多会话 run 状态的 zustand store（B22，2026-09-02）
// ============================================================
// session-owner 架构：run 状态归会话（runs: sessionId → RunState 桶），
// UI 只投影。原 use-agent-run 的 useState 集合 + send/applyFrame 逻辑
// 搬到这：store 持有桶 + 编排消费循环，组件（use-agent-run 投影层 /
// 会话列表行）只按需订阅自己的桶。
//
// 关键设计（对齐 DSH session-projection 三方分离 + opencode run 串行）：
//   - 桶是纯数据：怎么变全在 run-fold.ts 的纯折叠里（本文件没有折叠逻辑）
//   - 一个 run = 一个独立 readStream 消费循环，闭包捕获自己的 sessionId，
//     帧只 foldRunFrame 写自己的桶 → 天然隔离，不需要 abort 也不需要校验
//   - set 只替换当前桶：`{ ...state.runs, [sessionId]: next }` —— 其他会话的
//     桶引用不变 → 它们的订阅不触发（zustand selector 天然保证，A 每帧
//     更新不重渲 B）
//   - 派生（runPhase/状态点）不落库：deriveRunPhase 每次渲染重算（对齐
//     task-panel show / B20"状态派生从运行时移到 CSS"精神）
//
// 一会话一 run（loading 禁发送）：行业共识（opencode 同 key run join
// 不并行、pi followUp 排队）——用户"多线程开发"指多会话并行，不是
// 一会话内并发。
// ============================================================

import { create } from "zustand";
import {
  approveTool,
  answerUserQuestion,
  executeCommand,
  fetchHistory,
  fetchHistoryPage,
  fetchReadouts,
  openRunStream,
  sendMessage,
  stopRun,
} from "@/app/services/chat";
import { ApiError } from "@/plugins/http";
import {
  EMPTY_RUN,
  applyCommandResult,
  deriveRunPhase,
  foldRunFrame,
  freshRun,
  type RunPhase,
  type RunState,
} from "../run-fold";
import {
  EMPTY_READING,
  advanceRead,
  recordRunEnd,
  type ReadingRecord,
} from "../session-dot";
import { readStream, type StreamFrame } from "../sse";
import { applyRunSnapshot } from "../run-snapshot";
import { HistoryCache } from "../history-cache";
import type {
  RunningActive,
  RunningRecent,
  RunningSummary,
} from "../running-poll";

// 在跑流的 abort 句柄（sessionId → controller）：不进 store state——
// controller 是运行时句柄不是 UI 状态，放 state 会让订阅误触发。
const activeAborts = new Map<string, AbortController>();
// 当前正在看的会话（挂 run 流时登记）。历史缓存与桶回收都按它判断
// 「谁不能被淘汰」；不能拿 syncHistoryCache 的入参当当前会话（那可能是
// 上一条会话晚到的历史请求）。
let viewingSessionId = "";
// N8：浏览器端最近 4 个会话的历史页（当前永不淘汰）；draft 不进它
const historyCache = new HistoryCache();
// 每次 run 一个自增序号（写进 reading 记录当"第几次结局"）。模块级而不是桶里：
// 序号要跨会话单调递增，两个会话同时在跑也不能撞号。
let runSeq = 0;
// 已删会话标记：hydrate 在途时删了会话，返回后不复活桶
// （sessionId 全局唯一 s_时间戳-随机，不会与新建会话重名）
const deletedSessions = new Set<string>();
// 每个会话的「尾页加载代次」：重新加载尾页（重试 / 游标失效）后，
// 更早一页的旧响应就不能再贴到新消息前面了。
const historySeq = new Map<string, number>();
// 独立读数的代次：同一会话同时只让最新一发读数落地
const readoutSeq = new Map<string, number>();

function bumpSeq(map: Map<string, number>, sessionId: string): number {
  const next = (map.get(sessionId) ?? 0) + 1;
  map.set(sessionId, next);
  return next;
}

export type RunStore = {
  /** sessionId → 桶。冷会话（从未跑过/刷新后）没有桶，用 EMPTY_RUN 兜底投影 */
  runs: Record<string, RunState>;
  /**
   * sessionId → 阅读位置（"结局你看过没有"）。**不进 runs 桶**：桶是帧折叠
   * 出来的数据（能重放），"人看没看见"不是折叠的产物，是产品状态。
   * 判据与场景表见 `./session-dot`。
   */
  reading: Record<string, ReadingRecord>;
  /**
   * sessionId → 这一轮 run 的**本机起点**（毫秒墙钟）。产品状态，不进 runs 桶 ——
   * 桶是"帧折叠出来的、能重放"的数据，而墙钟时间重放不出来（同 `reading` 的理由）。
   * 侧栏与过程组头的计时器都读它；`loading` 为假时不显示，所以不需要清理逻辑。
   */
  runStarted: Record<string, number>;
  /** N5：`/api/chat/running` 的最新结果（只用于侧栏的非当前会话状态） */
  runningActive: RunningActive[];
  runningRecent: RunningRecent[];
  /** N5：轮询发现的、还没看过的结局（按会话记最近一条） */
  remoteUnread: Record<string, { runId: string; outcome: "done" | "error" }>;
  /** 已经点开看过的最近轮询结局 runId（防止同一 recent 被反复标未读） */
  remoteRead: Record<string, string>;
  /** 会话级操作被服务端拒绝（409 等）时的侧栏提示；空串 = 不显示 */
  sessionActionError: string;
  applyRunningSnapshot: (snapshot: RunningSummary) => void;
  acknowledgeRemote: (sessionId: string) => void;
  setSessionActionError: (message: string) => void;
  clearSessionActionError: () => void;
  /**
   * 看过这条会话的结局：把已读位置推到最后一次收尾。
   * 没有可推时**原样返回 state** ⇒ 可以在 effect 里放心重复调（不会自激重渲）。
   */
  markRead: (sessionId: string) => void;
  /** 发消息：建桶 → SSE 消费循环 → 逐帧 foldRunFrame（一会话一 run） */
  startRun: (sessionId: string, text: string) => Promise<void>;
  /** 停止当前会话的 run：POST /stop（服务端中止模型请求 + 杀命令进程树） */
  stopRun: (sessionId: string, runId: string) => Promise<void>;
  /** 拉历史落桶（applyHistory）。只在桶不存在时由 hydrateIfMissing 调用 */
  hydrate: (sessionId: string) => Promise<void>;
  /** 取更早一页（游标来自桶里的 olderCursor）；失败只标 olderError，不清已有消息 */
  loadOlder: (sessionId: string) => Promise<void>;
  /** done 之后重取历史尾页（成功才丢草稿：画面以磁盘历史为准） */
  refreshAfterDone: (sessionId: string) => Promise<void>;
  /** 打开当前会话的 run 流（首帧 snapshot / idle）；断流按 1/2/4/8s 自动重连 */
  attachRunStream: (sessionId: string) => Promise<void>;
  /** 切走当前会话：退订它的流 + 丢草稿（服务端 run 不受影响） */
  detachRunStream: (sessionId: string) => void;
  /** 手动重试 / 回到前台 / online：重新打开当前会话的 run 流 */
  retryRunConnection: (sessionId: string) => Promise<void>;
  /** 独立读数：统计 / 上下文占用 / 任务清单（不挡消息首屏） */
  refreshReadouts: (sessionId: string) => Promise<void>;
  /** 冷会话补齐：桶不存在才 hydrate（桶在跑/有结果 → 跳过，实时流接上） */
  hydrateIfMissing: (sessionId: string) => Promise<void>;
  /** 删会话：abort 在跑流 + 删桶（流后续帧到达时桶已无 → 丢弃） */
  deleteRun: (sessionId: string) => void;
  /** 斜杠命令（C13）：执行 + 拉历史回填（不走模型） */
  runCommand: (sessionId: string, line: string) => Promise<boolean>;
  /** 写错误横幅文案（C13 命令面板未知命令复用） */
  setError: (sessionId: string, message: string) => void;
  /** 回传挂起工具确认的决定（审批卡属于桶——切走再切回，卡还在） */
  approve: (
    sessionId: string,
    decision: { allow: boolean; allowForSession?: boolean },
  ) => Promise<void>;
  /** 回传挂起模型提问的回答（A4，空数组 = 全部跳过） */
  answerAsk: (sessionId: string, answers: string[]) => Promise<void>;
};

/** 只替换一个桶（其他桶引用不变 → 订阅不触发）。桶已删则原样返回 */
function replaceRun(
  state: { runs: Record<string, RunState> },
  sessionId: string,
  next: RunState,
): { runs: Record<string, RunState> } {
  if (!(sessionId in state.runs)) return state;
  return { runs: { ...state.runs, [sessionId]: next } };
}

export const useRunStore = create<RunStore>()((set, get) => ({
  runs: {},
  reading: {},
  runStarted: {},
  runningActive: [],
  runningRecent: [],
  remoteUnread: {},
  remoteRead: {},
  sessionActionError: "",
  setSessionActionError: (message) => {
    set({ sessionActionError: message });
  },
  clearSessionActionError: () => {
    set({ sessionActionError: "" });
  },

  applyRunningSnapshot: (snapshot) => {
    set((state) => {
      const nextUnread = { ...state.remoteUnread };
      for (const sessionId of Object.keys(nextUnread)) {
        const item = nextUnread[sessionId];
        const stillThere = snapshot.recent.some(
          (recent) =>
            recent.sessionId === sessionId && recent.runId === item.runId,
        );
        if (!stillThere) delete nextUnread[sessionId];
      }
      for (const recent of snapshot.recent) {
        if (state.remoteRead[recent.sessionId] === recent.runId) continue;
        nextUnread[recent.sessionId] = {
          runId: recent.runId,
          outcome: recent.outcome,
        };
      }
      return {
        runningActive: snapshot.active,
        runningRecent: snapshot.recent,
        remoteUnread: nextUnread,
      };
    });
  },

  acknowledgeRemote: (sessionId) => {
    set((state) => {
      const item = state.remoteUnread[sessionId];
      if (!item) return state;
      const { [sessionId]: _gone, ...rest } = state.remoteUnread;
      return {
        remoteUnread: rest,
        remoteRead: { ...state.remoteRead, [sessionId]: item.runId },
      };
    });
  },

  markRead: (sessionId) => {
    set((state) => {
      const record = state.reading[sessionId];
      if (!record) return state;
      const next = advanceRead(record);
      if (next === record) return state; // 没得推：引用不变 ⇒ 不重渲
      return { reading: { ...state.reading, [sessionId]: next } };
    });
  },

  startRun: async (sessionId, text) => {
    // 一会话一 run：loading 中禁发送（与其他会话并行不冲突）
    if (!sessionId || !text.trim()) return;
    if (get().runs[sessionId]?.loading) return;

    // 这次 run 的序号（结局记录里的"第几次"）。取在守卫之后：被拦下的调用不占号
    const seq = ++runSeq;

    // 起始时刻（计时器用）。和 reading 一样是**产品状态、不是帧折叠的产物**，
    // 所以不进 runs 桶（桶要能靠重放重建，墙钟时间重放不出来）。
    // ⚠️ 刷新后这里就没了 —— 因为刷新后本来也没有 run 在连（C27 还没做）。
    set((state) => ({
      runStarted: { ...state.runStarted, [sessionId]: Date.now() },
    }));

    // 建桶起点：freshRun 保留会话内容（messages 跨 run 延续）、清 run 瞬态。
    // 桶不存在时也要建（不能走 replaceRun —— 它对不存在的桶是空操作）：
    // 否则请求照发、服务端照跑，但回来的帧全因为没有桶被丢掉，页面永远不变。
    set((state) => ({
      runs: {
        ...state.runs,
        [sessionId]: {
          ...freshRun(state.runs[sessionId]),
          loading: true,
        },
      },
    }));

    // 每个 run 一个 controller：删除会话时 abort 断流（不等服务端关流）
    const controller = new AbortController();
    activeAborts.set(sessionId, controller);
    // 流是否真正开始 / 是否收到了终态帧 / 是否已交给重连循环接管
    const flags = { responseStarted: false, terminal: false, handoff: false };

    try {
      const res = await sendMessage(
        { text: text.trim(), sessionId },
        { signal: controller.signal },
      );

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (!res.body) throw new Error("当前浏览器不支持流式响应");
      flags.responseStarted = true;

      // 消费循环：闭包只捕获 sessionId——帧永远只写自己的桶。
      // foldRunFrame 在 set 函数式里取最新桶（避免 get 与 set 竞态）
      await readStream(
        res.body,
        (frame: StreamFrame) => {
          if (frame.type === "snapshot") {
            set((state) => {
              const prev = state.runs[sessionId];
              if (!prev) return state;
              return replaceRun(
                state,
                sessionId,
                applyRunSnapshot(prev, frame.run),
              );
            });
            return;
          }
          set((state) => {
            const prev = state.runs[sessionId];
            if (!prev) return state; // 桶已被删除 → 丢弃后续帧
            return replaceRun(state, sessionId, foldRunFrame(prev, frame));
          });
          if (frame.type === "done") {
            flags.terminal = true;
            // done 只带小字段：让旧读数请求作废，并重取历史尾页作为画面权威
            bumpSeq(readoutSeq, sessionId);
            void get().refreshAfterDone(sessionId);
          } else if (frame.type === "error") {
            flags.terminal = true;
          }
        },
        { signal: controller.signal },
      );
      if (!flags.terminal) {
        // 服务端把流关了，却没给 done/error：按 N6 当断流，转重连（不记失败）
        flags.handoff = true;
        void attachLiveStream(sessionId, { knownRun: true });
        return;
      }
    } catch (e) {
      // 主动删除/停止导致的 abort 不算错误（用户意图，不是 run 失败）
      if ((e as Error).name === "AbortError") return;
      if (flags.responseStarted && !flags.terminal) {
        // 拿到过响应但流中途断了：保持 loading 与草稿，进 1/2/4/8s 重连
        flags.handoff = true;
        void attachLiveStream(sessionId, { knownRun: true });
        return;
      }
      const msg = (e as Error).message;
      set((state) => {
        const prev = state.runs[sessionId];
        if (!prev) return state;
        // 保持原 run-fold 语义：错误文案 + compacting 复位（error 帧同款）；
        // loading 由 finally 收尾
        return replaceRun(state, sessionId, {
          ...prev,
          error: msg,
          compacting: false,
        });
      });
    } finally {
      if (flags.handoff) return;
      // 已被 detach / 新连接接管：切走只退订，不算这次 run 失败，也不动新控制器
      if (activeAborts.get(sessionId) !== controller) return;
      activeAborts.delete(sessionId);
      // 流结束（done/error/abort/网络断）：熄灯 **+ 记下这次结局**。
      // failed 的判据是"没收到 done 帧"—— 结局只有成败两种、没有"不知道"：
      // 断流时 lastOutcome 仍是 none，若不记失败，这个点就永远不亮（零信号）。
      set((state) => {
        const prev = state.runs[sessionId];
        if (!prev) return state; // 桶已删（删会话 → abort）：不记
        return {
          runs: { ...state.runs, [sessionId]: { ...prev, loading: false } },
          reading: {
            ...state.reading,
            [sessionId]: recordRunEnd(
              state.reading[sessionId] ?? EMPTY_READING,
              { seq, failed: prev.lastOutcome !== "done" },
            ),
          },
        };
      });
    }
  },

  stopRun: async (sessionId, runId) => {
    // 只 POST /stop，不 abort 本地流——服务端停止是【受控收尾】
    // （stop/route.ts：引擎 return 半截档案，done 帧照发，含 contextPressure /
    // stats / todos 权威值）。本地流要等这帧 done 到达才收尾：
    //   ① 占用/统计随 done 更新（若 abort 本地，done 被掐断 → 圆环不刷新）
    //   ② loading 由消费循环 finally 熄灭
    // abort 本地只留给 deleteRun（桶都没了，流自然无用）
    try {
      await stopRun({ runId });
    } catch {
      // 停止失败不阻塞（run 可能刚好结束了）
    }
  },

  hydrate: async (sessionId) => {
    if (!sessionId) return;
    // 先占一个带「正在加载历史」的桶：首屏能显示占位，也挡住并发重复拉取。
    set((state) => {
      const prev = state.runs[sessionId];
      if (!prev) {
        return {
          runs: {
            ...state.runs,
            [sessionId]: {
              ...freshRun(),
              historyLoading: true,
              readoutsPending: true,
            },
          },
        };
      }
      return replaceRun(state, sessionId, {
        ...prev,
        historyLoading: true,
        historyError: "",
        loadingOlder: false,
        olderError: "",
      });
    });

    const seq = bumpSeq(historySeq, sessionId);
    // 读数是独立请求：慢也没关系，先让消息尾页回来；读数回来再回填。
    void get().refreshReadouts(sessionId);

    try {
      const page = await fetchHistoryPage(sessionId);
      if (historySeq.get(sessionId) !== seq) return;
      if (deletedSessions.has(sessionId)) return;
      set((state) => {
        const prev = state.runs[sessionId];
        if (!prev) return state;
        return replaceRun(state, sessionId, {
          ...prev,
          historyMessages: page.messages,
          historyVersion: page.version,
          olderCursor: page.nextCursor,
          historyLoading: false,
          historyError: "",
          loadingOlder: false,
          olderError: "",
          olderLoadedSeq: 0,
        });
      });
      syncHistoryCache(sessionId);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (historySeq.get(sessionId) !== seq) return;
      const message = (e as Error).message || "会话历史加载失败";
      set((state) => {
        const prev = state.runs[sessionId];
        if (!prev) return state;
        return replaceRun(state, sessionId, {
          ...prev,
          historyLoading: false,
          historyError: message,
        });
      });
    }
  },

  hydrateIfMissing: async (sessionId) => {
    if (!sessionId || get().runs[sessionId]) return;
    await get().hydrate(sessionId);
  },

  loadOlder: async (sessionId) => {
    const before = get().runs[sessionId];
    if (
      !before ||
      before.historyLoading ||
      before.loadingOlder ||
      !before.olderCursor
    ) {
      return;
    }
    const cursor = before.olderCursor;
    const seq = historySeq.get(sessionId) ?? 0;
    set((state) => {
      const cur = state.runs[sessionId];
      if (!cur || cur.loadingOlder || cur.olderCursor !== cursor) return state;
      return replaceRun(state, sessionId, {
        ...cur,
        loadingOlder: true,
        olderError: "",
      });
    });

    try {
      const page = await fetchHistoryPage(sessionId, { cursor });
      if ((historySeq.get(sessionId) ?? 0) !== seq) return;
      if (deletedSessions.has(sessionId)) return;
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur || cur.olderCursor !== cursor) return state;
        return replaceRun(state, sessionId, {
          ...cur,
          historyMessages: [...page.messages, ...cur.historyMessages],
          historyVersion: page.version,
          olderCursor: page.nextCursor,
          loadingOlder: false,
          olderError: "",
          olderLoadedSeq: cur.olderLoadedSeq + 1,
        });
      });
      syncHistoryCache(sessionId);
    } catch (e) {
      await handleOlderFailure({ sessionId, cursor, seq, error: e });
    }
  },

  refreshAfterDone: async (sessionId) => {
    if (!sessionId) return;
    const seq = bumpSeq(historySeq, sessionId);
    try {
      const page = await fetchHistoryPage(sessionId);
      if ((historySeq.get(sessionId) ?? 0) !== seq) return;
      if (deletedSessions.has(sessionId)) return;
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur) return state;
        return replaceRun(state, sessionId, {
          ...cur,
          historyMessages: page.messages,
          historyVersion: page.version,
          messages: [], // 落盘历史已权威：丢掉本轮草稿
          olderCursor: page.nextCursor,
          loadingOlder: false,
          olderError: "",
          historyLoading: false,
          historyError: "",
          olderLoadedSeq: 0,
          baseMessageCount: null,
        });
      });
      syncHistoryCache(sessionId);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if ((historySeq.get(sessionId) ?? 0) !== seq) return;
      const message = (e as Error).message || "会话历史加载失败";
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur) return state;
        return replaceRun(state, sessionId, {
          ...cur,
          historyLoading: false,
          historyError: message,
        });
      });
    }
  },

  attachRunStream: async (sessionId) => {
    await attachLiveStream(sessionId);
  },

  detachRunStream: (sessionId) => {
    detachLiveStream(sessionId);
  },

  retryRunConnection: async (sessionId) => {
    await attachLiveStream(sessionId, { knownRun: true });
  },

  refreshReadouts: async (sessionId) => {
    if (!sessionId) return;
    if (!get().runs[sessionId]) return;
    set((state) => {
      const cur = state.runs[sessionId];
      if (!cur) return state;
      return replaceRun(state, sessionId, {
        ...cur,
        readoutsPending: true,
        readoutsError: "",
      });
    });

    const seq = bumpSeq(readoutSeq, sessionId);
    try {
      const data = await fetchReadouts(sessionId);
      if (readoutSeq.get(sessionId) !== seq) return;
      if (deletedSessions.has(sessionId)) return;
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur) return state;
        return replaceRun(state, sessionId, {
          ...cur,
          stats: data.stats,
          todos: data.todos,
          contextPressure: data.contextPressure,
          readoutsPending: false,
          readoutsError: "",
        });
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (readoutSeq.get(sessionId) !== seq) return;
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur) return state;
        return replaceRun(state, sessionId, {
          ...cur,
          readoutsPending: false,
          readoutsError: (e as Error).message || "读数加载失败",
        });
      });
    }
  },

  deleteRun: (sessionId) => {
    activeAborts.get(sessionId)?.abort();
    activeAborts.delete(sessionId);
    historySeq.delete(sessionId);
    readoutSeq.delete(sessionId);
    historyCache.delete(sessionId);
    deletedSessions.add(sessionId);
    // 桶、阅读记录、起始时刻一起删：会话没了，"它跑了多久"也就没有意义了
    set((state) => {
      if (
        !(sessionId in state.runs) &&
        !(sessionId in state.reading) &&
        !(sessionId in state.runStarted)
      ) {
        return state;
      }
      const { [sessionId]: _bucket, ...runs } = state.runs;
      const { [sessionId]: _reading, ...reading } = state.reading;
      const { [sessionId]: _started, ...runStarted } = state.runStarted;
      return { runs, reading, runStarted };
    });
  },

  runCommand: async (sessionId, line) => {
    if (!sessionId) return false;
    const prev = get().runs[sessionId] ?? EMPTY_RUN;
    if (prev.loading || prev.commandRunning) return false;

    // 命令面板执行中：先置位（输入框禁用、消息流末尾显示"正在执行"）
    set((state) =>
      replaceRun(state, sessionId, {
        ...prev,
        error: "",
        commandFeedback: "",
        commandRunning: true,
      }),
    );

    try {
      const { result } = await executeCommand({ line, sessionId });
      // 命令落盘了会话：重新拉历史（/compact 压缩卡片从 buildContext 渲染）
      const history = await fetchHistory(sessionId);
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur) return state; // 执行中删了会话 → 丢弃
        // 消息条数变化 = 真的压了（摘要替换旧消息）→ 卡片是反馈，不显示文案
        const changed = history.messages.length !== cur.historyMessages.length;
        return replaceRun(state, sessionId, {
          ...applyCommandResult(cur, {
            messages: history.messages,
            stats: history.stats,
            todos: history.todos ?? [],
            contextPressure: history.contextPressure,
            // notice 类结果的"反馈"就是**那条消息本身**（C85）——
            // 再往底部横幅塞一份就是同一个东西出现两次。
            feedback:
              changed || result.kind === "notice" ? "" : (result.text ?? ""),
          }),
          // 命令回填目前仍是「全量历史」：整份已在桶里 ⇒ 没有更早页可翻
          olderCursor: null,
          loadingOlder: false,
          olderError: "",
          historyLoading: false,
          historyError: "",
          readoutsPending: false,
          readoutsError: "",
        });
      });
      syncHistoryCache(sessionId);
      return result.kind !== "error";
    } catch (e) {
      const msg = (e as Error).message;
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur) return state;
        return replaceRun(state, sessionId, {
          ...cur,
          commandFeedback: `命令执行失败：${msg}`,
          commandRunning: false,
        });
      });
      return false;
    } finally {
      // 成功路径的 commandRunning 复位：applyCommandResult 不改它，
      // 这里统一收尾（幂等：没在跑的桶不会重复置位）
      set((state) => {
        const cur = state.runs[sessionId];
        if (!cur || !cur.commandRunning) return state;
        return replaceRun(state, sessionId, { ...cur, commandRunning: false });
      });
    }
  },

  setError: (sessionId, message) => {
    set((state) => {
      const prev = state.runs[sessionId];
      if (!prev) return state;
      return replaceRun(state, sessionId, { ...prev, error: message });
    });
  },

  approve: async (sessionId, decision) => {
    const pending = get().runs[sessionId]?.pendingApproval;
    if (!pending) return;
    // 立即关掉弹框；服务端那边 resolve 后引擎继续
    set((state) => {
      const prev = state.runs[sessionId];
      if (!prev) return state;
      return replaceRun(state, sessionId, { ...prev, pendingApproval: null });
    });
    try {
      await approveTool({
        toolCallId: pending.toolCallId,
        ...decision,
      });
    } catch {
      // 404 = 已超时/已处理，无需处理
    }
  },

  answerAsk: async (sessionId, answers) => {
    const pending = get().runs[sessionId]?.pendingAsk;
    if (!pending) return;
    set((state) => {
      const prev = state.runs[sessionId];
      if (!prev) return state;
      return replaceRun(state, sessionId, { ...prev, pendingAsk: null });
    });
    try {
      await answerUserQuestion({ toolCallId: pending.toolCallId, answers });
    } catch (e) {
      // 404 = 服务端没有这个挂起提问（已超时 / 或 ask-user 路由未加载）。
      console.warn(
        "回传提问回答失败",
        (e as Error).message,
        pending.toolCallId,
      );
    }
  },
}));

/** loadOlder 失败后的收尾（单独拎出来，避免 loadOlder 圈复杂度爆表） */
async function handleOlderFailure(input: {
  sessionId: string;
  cursor: string;
  seq: number;
  error: unknown;
}): Promise<void> {
  const { sessionId, cursor, seq, error } = input;
  if ((error as Error).name === "AbortError") return;
  if ((historySeq.get(sessionId) ?? 0) !== seq) return;

  const store = useRunStore.getState();
  const current = store.runs[sessionId];
  if (!current) return;

  if (error instanceof ApiError && error.status === 409) {
    // 文件被压缩 / 重写：旧游标作废 ⇒ 回到最新尾页重来（不当成错误提示）
    if (current.loading || current.commandRunning) {
      // 阶段 1 还没有「历史页 + 草稿」合成：不能拿尾页盖掉正在跑的消息。
      // 先关掉旧游标，等本轮收尾的 done/命令回填整份替换后再恢复翻页。
      useRunStore.setState((state) => {
        const cur = state.runs[sessionId];
        if (!cur) return state;
        return replaceRun(state, sessionId, {
          ...cur,
          loadingOlder: false,
          olderError: "",
          olderCursor: null,
        });
      });
      return;
    }
    useRunStore.setState((state) => {
      const cur = state.runs[sessionId];
      if (!cur) return state;
      return replaceRun(state, sessionId, {
        ...cur,
        loadingOlder: false,
        olderError: "",
      });
    });
    await store.hydrate(sessionId);
    return;
  }

  const message = (error as Error).message || "加载更早的消息失败";
  useRunStore.setState((state) => {
    const cur = state.runs[sessionId];
    if (!cur || cur.olderCursor !== cursor) return state;
    return replaceRun(state, sessionId, {
      ...cur,
      loadingOlder: false,
      olderError: message,
    });
  });
}

// ============================================================
// 可重连的 run 流（N6）：snapshot / idle → 增量 → 断流 1/2/4/8s 重试
// ============================================================

const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];

function patchRun(sessionId: string, patch: Partial<RunState>): void {
  useRunStore.setState((state) => {
    const cur = state.runs[sessionId];
    if (!cur) return state;
    return replaceRun(state, sessionId, { ...cur, ...patch });
  });
}

function applyArrivedFrame(
  sessionId: string,
  frame: Parameters<typeof foldRunFrame>[1],
): void {
  useRunStore.setState((state) => {
    const cur = state.runs[sessionId];
    if (!cur) return state;
    return replaceRun(state, sessionId, foldRunFrame(cur, frame));
  });
}

function settleAttachedRun(sessionId: string, failed: boolean): void {
  const seq = ++runSeq;
  patchRun(sessionId, {
    loading: false,
    reconnectAttempt: 0,
    disconnected: false,
  });
  useRunStore.setState((state) => ({
    reading: {
      ...state.reading,
      [sessionId]: recordRunEnd(state.reading[sessionId] ?? EMPTY_READING, {
        seq,
        failed,
      }),
    },
  }));
}

function finishAttachedUnknown(sessionId: string): void {
  // 重连时发现已没有活跃 run（idle）：重取尾页、丢掉草稿、结束 loading。
  // 结局的未读点交给 /api/chat/running 的 recent 或下次打开历史去补。
  patchRun(sessionId, {
    messages: [],
    loading: false,
    pendingApproval: null,
    pendingAsk: null,
    toolOutputs: {},
    compacting: false,
    reconnectAttempt: 0,
    disconnected: false,
    baseMessageCount: null,
  });
  void useRunStore.getState().refreshAfterDone(sessionId);
}

function detachLiveStream(sessionId: string): void {
  if (viewingSessionId === sessionId) viewingSessionId = "";
  const controller = activeAborts.get(sessionId);
  if (controller) {
    controller.abort();
    activeAborts.delete(sessionId);
  }
  useRunStore.setState((state) => {
    const cur = state.runs[sessionId];
    if (!cur) return state;
    // 切走只丢「本轮实时副本」，历史页保留；服务端 run 不动
    if (
      cur.messages.length === 0 &&
      !cur.loading &&
      !cur.disconnected &&
      cur.reconnectAttempt === 0 &&
      !cur.pendingApproval &&
      !cur.pendingAsk &&
      Object.keys(cur.toolOutputs).length === 0 &&
      !cur.compacting
    ) {
      return state;
    }
    return replaceRun(state, sessionId, {
      ...cur,
      messages: [],
      loading: false,
      error: "",
      pendingApproval: null,
      pendingAsk: null,
      toolOutputs: {},
      compacting: false,
      reconnectAttempt: 0,
      disconnected: false,
      baseMessageCount: null,
    });
  });
}

type AttachFlags = {
  sawRunThisTry: boolean;
  terminal: boolean;
  idle: boolean;
};

type AttachState = { hasSeenRun: boolean; attempt: number };

async function attachLiveStream(
  sessionId: string,
  options?: { knownRun?: boolean },
): Promise<void> {
  if (!sessionId) return;
  viewingSessionId = sessionId;
  // 切回一个仍在缓存里的会话：把它的历史页标成「最近用过」（N8 LRU）
  if (historyCache.has(sessionId)) historyCache.get(sessionId);
  activeAborts.get(sessionId)?.abort();
  const controller = new AbortController();
  activeAborts.set(sessionId, controller);
  const state: AttachState = {
    hasSeenRun: options?.knownRun === true,
    attempt: 0,
  };

  while (!controller.signal.aborted) {
    const flags: AttachFlags = {
      sawRunThisTry: false,
      terminal: false,
      idle: false,
    };
    await readAttachedStreamOnce({ sessionId, controller, flags, state });

    if (controller.signal.aborted) break;
    if (activeAborts.get(sessionId) !== controller) break;
    if (flags.idle) {
      resolveIdleAttach(sessionId);
      break;
    }
    if (flags.terminal) break;
    // 初次探活就失败：不假装这个会话有 run；只有见过 snapshot 才进入重连
    if (!state.hasSeenRun) break;

    if (state.attempt >= RECONNECT_DELAYS_MS.length) {
      // 重试用尽：状态未知（不是完成，也不是失败）；保持 loading 让停止钮还在
      patchRun(sessionId, { reconnectAttempt: 0, disconnected: true });
      break;
    }
    state.attempt += 1;
    patchRun(sessionId, {
      reconnectAttempt: state.attempt,
      disconnected: false,
    });
    const waited = await delayUnlessAborted(
      RECONNECT_DELAYS_MS[state.attempt - 1] ?? 8_000,
      controller.signal,
    );
    if (!waited) break;
  }

  if (activeAborts.get(sessionId) === controller) {
    activeAborts.delete(sessionId);
  }
}

/** 一次连接尝试：open → readStream（网络错误在这里吞掉，由外层判断重试） */
async function readAttachedStreamOnce(params: {
  sessionId: string;
  controller: AbortController;
  flags: AttachFlags;
  state: AttachState;
}): Promise<void> {
  const { sessionId, controller, flags, state } = params;
  try {
    const res = await openRunStream(sessionId, { signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    await readStream(
      res.body,
      (frame) => handleAttachedFrame({ sessionId, frame, flags, state }),
      { signal: controller.signal },
    );
  } catch {
    // 断流 / 网络错误：本轮 frames 为空或只有部分——由 attachLiveStream 决定重连
  }
}

function handleAttachedFrame(params: {
  sessionId: string;
  frame: StreamFrame;
  flags: AttachFlags;
  state: AttachState;
}): void {
  const { sessionId, frame, flags, state } = params;
  if (frame.type === "snapshot") {
    flags.sawRunThisTry = true;
    state.hasSeenRun = true;
    state.attempt = 0; // 成功续上：下一次断流重新从 1/4 开始算
    useRunStore.setState((store) => {
      const cur = store.runs[sessionId];
      if (!cur) return store;
      return replaceRun(store, sessionId, applyRunSnapshot(cur, frame.run));
    });
    return;
  }
  if (frame.type === "idle") {
    flags.idle = true;
    return;
  }
  applyArrivedFrame(sessionId, frame);
  if (frame.type === "done") {
    flags.terminal = true;
    settleAttachedRun(sessionId, false);
    void useRunStore.getState().refreshAfterDone(sessionId);
  } else if (frame.type === "error") {
    flags.terminal = true;
    settleAttachedRun(sessionId, true);
  }
}

function resolveIdleAttach(sessionId: string): void {
  const cur = useRunStore.getState().runs[sessionId];
  if (!cur) return;
  if (cur.loading || cur.disconnected || cur.reconnectAttempt > 0) {
    finishAttachedUnknown(sessionId);
    return;
  }
  // 切回时若这段 run 已在别处结束（idle）：抓一次尾页/读数，避免看到旧画面。
  // 首次打开时历史还在加载（historyLoading=true）就不重复发。
  if (!cur.historyLoading && !cur.historyError) {
    void useRunStore.getState().refreshAfterDone(sessionId);
    void useRunStore.getState().refreshReadouts(sessionId);
  }
}

function delayUnlessAborted(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    function onAbort(): void {
      clearTimeout(timer);
      resolve(false);
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 把当前会话的历史页同步进 N8 的 LRU 缓存；超上限被淘汰掉的会话，
 * 它的整只 run 桶一并删掉（下次点开会重新走 hydrate；reading/runStarted 不动）。
 * 当前会话永不淘汰；草稿不进缓存。
 */
function syncHistoryCache(sessionId: string): void {
  const current = useRunStore.getState().runs[sessionId];
  if (!current) return;
  const viewing = viewingSessionId || sessionId;
  historyCache.set(
    {
      sessionId,
      messages: current.historyMessages,
      nextCursor: current.olderCursor,
      version: current.historyVersion,
    },
    viewing,
  );
  useRunStore.setState((state) => {
    const runs = { ...state.runs };
    let changed = false;
    for (const id of Object.keys(runs)) {
      if (id === sessionId || id === viewing) continue;
      // 还在首屏加载或正在跑的桶不删：它们可能还没进 historyCache
      // （首屏加载刚把桶建出来，历史页还在路上）。切会话时上一条会话的
      // 历史同步晚到，会把新会话的桶当成「不在缓存里的旧桶」删掉；
      // 之后新会话 hydrate 的结果也因为桶已不在而丢弃，页面就永远空白。
      if (runs[id].historyLoading || runs[id].loading) continue;
      if (!historyCache.has(id)) {
        delete runs[id];
        changed = true;
      }
    }
    return changed ? { runs } : state;
  });
}

// ---- 投影订阅 hooks（组件用，不直接碰 store 内部） ----

/** 只订当前会话的桶（冷会话 → EMPTY_RUN 兜底）。use-agent-run 投影层用 */
export function useSessionRun(sessionId: string): RunState {
  return useRunStore((s) => s.runs[sessionId] ?? EMPTY_RUN);
}

/**
 * 会话 run 阶段（状态点/决策区用）。极轻 selector：deriveRunPhase 返回
 * 一个小字符串，桶每帧更新时 phase 不变 → 订阅不重渲（列表 A 每帧刷新
 * 时只有 A 行的 selector 变，B 行/无状态点行不重渲）。
 */
export function useSessionRunPhase(sessionId: string): RunPhase {
  return useRunStore((s) => deriveRunPhase(s.runs[sessionId] ?? EMPTY_RUN));
}

/**
 * 一条会话的阅读位置（状态点用）。极轻订阅：记录只在**真的变了**的时候换引用
 * （`recordRunEnd` / `advanceRead`），所以别的会话收尾不会让这一行重渲。
 */
export function useSessionReading(
  sessionId: string,
): ReadingRecord | undefined {
  return useRunStore((s) => s.reading[sessionId]);
}

/**
 * 这条会话本轮 run 的**本机起点**（计时器用）。极轻订阅：一个数字，
 * 只在 `startRun` / `deleteRun` 时变 —— 别的会话每帧更新都不会让这一行重渲。
 * `undefined` = 没有在跑的 run（或刷新过），调用方据此不显示计时器。
 */
export function useRunStarted(sessionId: string): number | undefined {
  return useRunStore((s) => s.runStarted[sessionId]);
}
