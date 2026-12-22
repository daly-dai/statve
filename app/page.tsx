"use client";

// ============================================================
// 页面 —— statve 的「组装层」
// ============================================================
// 它本身不含业务逻辑，只做三件事：
//   1. 调 hook 拿状态与行为（会话 / 工作空间 / 一次 run / 轨迹 / 输入台）
//   2. 派生展示数据（groups / turns / workspaceName 三个纯函数或 useMemo）
//   3. 组合组件并把值传下去
//
// ⚠️ 2026-11-19 拆过一刀（AGENTS 11.9：单文件 ≤ 500 行）：这一页只做组装。
// 每块为什么单独存在、拆的时候不能破什么，都写在各自组件的文件头注释里。
//
// 样式：组件样式跟组件走（components/<组件>/index.module.css）；
// 页面自己的布局（三列骨架里的左右两栏 + 舞台栅格 + 决策区 + 错误横幅）
// 在 ./page.module.css；骨架与设计令牌在 ./globals.css（全局层）。
//
// ── 调用地图：页面调用的每个东西是什么、在哪、干什么 ──
//   useSessions()   app/lib/use-sessions.ts
//                   Phase 2 多会话：会话列表 + 当前会话 id。返回
//                   { sessions, currentId, select, create, rename, remove }。
//                   页面把 currentId 传给 useAgentRun —— 切换会话 = 换 id。
//   useWorkspaces() app/lib/use-workspaces.ts（C49/C51）
//                   工作空间记录：侧栏的分组依据，也就是"会话属于哪个文件夹"。
//   useAgentRun()   app/lib/use-agent-run.ts
//                   run 的全部状态 + 行为。内部封装了 fetch POST /api/chat、
//                   readStream 逐帧消费、会话历史 GET 恢复。
//                   返回 { messages, observed, loading, error, runId, model,
//                          send(text), stats, pendingApproval, pendingAsk, … }。
//   useCommandMenu() app/lib/use-command-menu.ts（C13）
//                   输入值 / 命令快照 / 过滤 / 键盘导航 / 提交。
//                   **整份返回值原样交给 <Composer>**（页面不拆开用）。
//   useTraces()     app/lib/use-traces.ts（A3）：列表 → 逐个 run → foldTrace → <TraceViewer>
//   <Nameplate>     app/components/nameplate/ —— 左栏品牌行
//   <SessionList>   app/components/session-list/ —— 左侧会话栏
//                   （分组 / 新建 / 行内重命名 / 删除 / 工作空间菜单）
//   <SessionBar>    app/components/session-bar/ —— 右栏第一行：会话标题 + 模型名
//   <TraceViewer>   app/components/trace-viewer/ —— 轨迹 tab：竖轴记录表
//   <TaskPanel>     app/components/task-panel/ —— 任务清单（模型 todo_write 的只读展示）
//   <ApprovalDialog> app/components/approval-dialog/ —— 写/改/删工具的人工确认弹框
//   <AskUserCard>   app/components/ask-user-card/ —— 模型提问卡（A4）
//   <DirectoryBrowser> app/components/directory-browser/ —— 「新增工作空间」选文件夹
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./page.module.css";
import { Nameplate } from "./components/nameplate";
import { Composer } from "./components/composer";
import { EmptyHero } from "./components/empty-hero";
import { NoSessionHint } from "./components/no-session-hint";
import { StageTabs, type StageTab } from "./components/stage-tabs";
import { StageBody } from "./components/stage-body";
import { RequestPane } from "./components/request-pane";
import { TranscriptPane } from "./components/transcript-pane";
import { buildTranscript } from "./lib/transcript";
import { TraceViewer } from "./components/trace-viewer";
import { SessionList } from "./components/session-list";
import { ConfigEntry } from "./components/config-dialog";
import { ApprovalDialog } from "./components/approval-dialog";
import { TaskPanel } from "./components/task-panel";
import { AskUserCard } from "./components/ask-user-card";
import { useAgentRun } from "./lib/use-agent-run";
import { useRunStore } from "./lib/run-store";
import { useMarkSessionRead } from "./lib/use-mark-session-read";
import { useCommandMenu } from "./lib/use-command-menu";
import { useSessions } from "./lib/use-sessions";
import { useRunningSessions } from "./lib/use-running-sessions";
import { useApprovalMode } from "./lib/use-approval-mode";
import { useNewSkillSession } from "./lib/use-new-skill-session";
import { useWorkspaces } from "./lib/use-workspaces";
import { groupSessions } from "./lib/session-groups";
import { hasConversation, labelOfSession } from "./lib/session-view";
import { stageDataOf, stageModeOf } from "./lib/stage-mode";
import { DirectoryBrowser } from "./components/directory-browser";
import { useTraces } from "./lib/use-traces";
import { SessionBar } from "./components/session-bar";
import { ModelPicker } from "./components/model-picker";
import type { ModelsPickerDto } from "./services/models/types";
import { cacheStatsForModel } from "./lib/cache-stats";
export default function Home() {
  useRunningSessions();
  // 会话栏（Phase 2）：列表 + 当前会话 id。currentId 传给 useAgentRun，
  // 切换会话 = 换 currentId，聊天区随之清空并加载对应历史。
  // refresh 额外用于"run 结束后列表保鲜"（见下方 commandRunning effect）
  const {
    sessions,
    currentId,
    select,
    create,
    discardEmpty,
    rename,
    remove,
    refresh,
    // C67 起页面要它：列表还没回来时右栏**什么都不画**（否则"没有会话"那句话会闪一下）
    loading: sessionsLoading,
  } = useSessions();

  // 工作空间（C51）：侧栏的分组依据。它就是"会话属于哪个文件夹"的唯一来源 ——
  // 会话头里的 cwd 与这里的 path 相等，所以两边必须来自同一个规范化路径。
  const {
    workspaces,
    error: workspaceError,
    setError: setWorkspaceError,
    create: createWorkspace,
    rename: renameWorkspace,
    remove: removeWorkspace,
    open: openWorkspace,
  } = useWorkspaces();

  // 分组是纯函数算的（app/lib/session-groups，node 可测），页面不做逻辑
  const groups = useMemo(
    () => groupSessions(sessions, workspaces),
    [sessions, workspaces],
  );

  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserBusy, setBrowserBusy] = useState(false);
  const [modelRefreshToken, setModelRefreshToken] = useState(0);
  const [modelState, setModelState] = useState<{
    sessionId: string;
    current: ModelsPickerDto["current"];
  }>({ sessionId: "", current: null });

  // hook：一次 run 的观测状态与行为（定义与字段说明见 app/lib/use-agent-run.ts）
  const {
    messages,
    loading,
    error,
    runId,
    model,
    send,
    stats,
    pendingApproval,
    approve,
    pendingAsk,
    answerAsk,
    toolOutputs,
    todos,
    stop,
    runCommand,
    commandFeedback,
    commandRunning,
    contextPressure,
    cacheStats,
    setError,
    chat,
    composerDisabled,
  } = useAgentRun(currentId);
  const currentModel =
    modelState.sessionId === currentId ? modelState.current : null;
  const visibleCacheStats = cacheStatsForModel(
    messages,
    currentModel,
    cacheStats,
  );
  const modelNotice =
    currentModel?.available === false
      ? `当前模型不可用：${currentModel.error ?? "请重新选择或去「配置 → 模型」检查。"}`
      : undefined;

  // 输入台在 run 进行中不可用。
  // ⚠️ C67 起这里**不再看"有没有会话"**：那种情况页面根本不渲染输入台（右栏只留
  // 一句话，见 stageModeOf）。原来那句 `|| !hasSession` 修的是 2026-09 的
  // "新增了工作空间但还没会话时，回车打到 `sessionId=""` 上 ⇒ 404「会话不存在」" ——
  // 现在连输入框都没有，这条 404 无从发生。
  // 输入控制台 + 命令面板（C13 拆出 hook，2026-11-19 整份交给 <Composer>）：
  // input 状态/快照/过滤/键盘导航/pick/submit 的命令分支全在 hook 里，
  // 页面既不拆开用、也不往下透传单个字段。
  const command = useCommandMenu({
    onRunCommand: runCommand,
    onSend: send,
    onError: setError,
    sessionId: currentId,
    disabled: composerDisabled,
  });
  // C59：删会话的三条路径都要把它的草稿一起扔掉
  const { forgetDraft } = command;

  /**
   * 丢掉"建了没用"的当前会话（就是新增工作空间时自动建的那条）。
   *
   * 什么时候调：**离开它之前** —— 切到别的会话、在当前工作空间里新建会话、
   * 或者又新增了一个工作空间。判据只有"这条会话现在一条消息都没有"；
   * 服务端 `?ifEmpty=1` 会以磁盘为准再确认一次（有内容一个字节都不动）。
   */
  const discardUntouched = useCallback(() => {
    if (!currentId || messages.length > 0) return;
    // C59：服务端确认"真的删掉了"才丢草稿 —— 它有内容时服务端会拒绝删除，
    // 那时会话还在，草稿不能跟着没（`deleted` 就是那句确认）。
    void discardEmpty(currentId).then((deleted) => {
      if (deleted) forgetDraft(currentId);
    });
  }, [currentId, messages.length, discardEmpty, forgetDraft]);

  // 审批模式（B1-②）：每个会话各一份（C27 验收补）；切会话自动读回它自己的模式。
  const approval = useApprovalMode(currentId);

  // 消息 → 回合（纯函数，逐帧重算；messages 引用没变就不重算）
  const turns = useMemo(() => buildTranscript(messages), [messages]);

  // 本轮 run 的本机起点（过程组头那个计时器用）。和侧栏用的是同一个字段：
  // `startRun` 写、刷新后为空 —— 因为刷新后本来也没有 run 在连（C27 还没做）。
  const liveSince = useRunStore((s) => s.runStarted[currentId]);

  // 当前会话属于哪个工作空间（空会话时把它显示在输入框卡片顶部 —— 只读）
  const workspaceName = useMemo(
    () =>
      groups.find((group) =>
        group.sessions.some((session) => session.id === currentId),
      )?.title,
    [groups, currentId],
  );

  // 列表保鲜（2026-08-26 修，2026-09-02 B22 升级）：
  // 会话列表只在 挂载/新建/重命名/删除 时刷新，聊天后不刷 → 停在旧快照：
  // 会话跑完仍是旧预览/旧时间。B22 前用「当前会话 loading 跳变」判断——
  // 只覆盖前台会话；B22 多会话并行后，后台会话跑完当前页面无感。
  // 现在订阅 store：任一会话桶 run 结束（loading true→false，含 done/error/
  // 停止/网络断）或命令执行完 → refresh。刷新幂等，多触发只是多一次 GET。
  const prevCommandRunningRef = useRef(commandRunning);
  useEffect(() => {
    if (prevCommandRunningRef.current && !commandRunning) {
      refresh(); // 命令改写了会话文件（/clear 清空、/compact 压缩）→ 列表保鲜
    }
    prevCommandRunningRef.current = commandRunning;
  }, [commandRunning, refresh]);

  useEffect(() => {
    // zustand subscribe：任何桶的 run 收尾（loading 熄灭）都刷新列表。
    // 为什么不用 done 帧事件：覆盖 error/停止/网络断等没有 done 帧的收尾
    return useRunStore.subscribe((state, prev) => {
      const anyRunEnded = Object.keys(state.runs).some((id) => {
        const was = prev.runs[id];
        const now = state.runs[id];
        return was?.loading === true && now?.loading === false;
      });
      if (anyRunEnded) refresh();
    });
  }, [refresh]);

  // A3：顶部 tab（对话 / 轨迹）。轨迹只在 tab 打开时才拉数据——没打开就
  // 不请求（useTraces 的 enabled）；`live` 让它在本轮 run 进行中轮询，
  // run 一结束 effect 重跑，自动补一次完整加载。
  const [tab, setTab] = useState<StageTab>("chat");
  const traces = useTraces(currentId, {
    enabled: tab === "trace",
    live: loading,
  });

  const createSkillSession = useNewSkillSession({
    workspaceId: groups[0]?.workspaceId ?? "",
    discardUntouched,
    showChat: () => setTab("chat"),
    create,
    seedDraft: command.seedDraft,
  });

  // 状态点（C56 第二轮）：**当前会话的结局，只要发生在这个页面里就算"看过"** ——
  // 切回来不亮，再切走也不复活。为什么必须是 effect 见 hook 自己的注释。
  useMarkSessionRead(currentId);

  // 右栏标题行（2026-11-17）：会话标题 + 模型名，规则都在 <SessionBar> 里
  // （新会话不显示标题）。运行状态**不**写在这里 —— 行首那个点表达的是
  // "我还没看见的结局"，而当前会话按规则不点（`app/lib/session-dot`）。
  // 新会话（一条消息都没有）连 tab / 空态品牌行都不显示。
  const showTabs = hasConversation(sessions, currentId, messages.length);
  // 空会话：输入台居中 + 提示"先开个会话"（判据和 tab 的显隐是同一个，
  // 所以只算一次 —— 两个 `!showTabs` 各写各的迟早会漂）
  const emptyStage = !showTabs;

  // 右栏现在有三种模式（C67）：加载中 / 无会话 / 有会话。两个纯函数把分支从
  // Home 的圈复杂度里拿走 —— 它们只是查表，不该占组件主体的预算。
  const stageMode = stageModeOf(currentId, sessionsLoading);
  const stageData = stageDataOf(stageMode, showTabs);

  return (
    <div className="app">
      <div className="deck">
        {/* 左栏：品牌行 + 工作空间栏（2026-11-17：页头只属于左栏，右栏从顶部开始） */}
        <div className={styles.leftColumn}>
          <Nameplate />
          {/* 左侧工作空间栏（C49/C51）：分组 / 组头新建会话 / 组头菜单三件事 */}
          <SessionList
            groups={groups}
            workspaces={workspaces}
            currentId={currentId}
            onSelect={(id) => {
              // 离开一条空会话（自动建的那条）之前先把它丢掉，侧栏不留噪音
              if (id !== currentId) discardUntouched();
              select(id);
            }}
            onCreateSession={(workspaceId) => {
              // 离开当前这条（空的话一起丢）+ 切回对话视图（新会话没有轨迹可看）
              discardUntouched();
              setTab("chat");
              create(workspaceId);
            }}
            onRename={(id, title) => {
              rename(id, title);
            }}
            onDelete={(id) => {
              // 服务端删成功后才清本地运行态（在 useSessions.remove 里）；草稿同理
              void remove(id).then((ok) => {
                if (ok) forgetDraft(id);
              });
            }}
            onCreateWorkspace={() => {
              setWorkspaceError(null);
              setBrowserOpen(true);
            }}
            onRenameWorkspace={(workspace, title) => {
              renameWorkspace(workspace.id, title);
            }}
            onOpenWorkspaceFolder={(workspace) => {
              openWorkspace(workspace.id);
            }}
            onDeleteWorkspace={(workspace) => {
              // 删工作空间 = 记录 + 它名下的会话一起删（用户 2026-11-11 定的"粗暴"语义），
              // 所以删完必须重拉会话列表，否则侧栏还挂着已经不存在的行。
              // C59：这些会话的草稿要一起作废 —— 先记住它们是谁（删完列表就查不到了）
              const doomed =
                groups
                  .find((group) => group.workspaceId === workspace.id)
                  ?.sessions.map((session) => session.id) ?? [];
              removeWorkspace(workspace.id).then((deleted) => {
                if (deleted === null) return;
                doomed.forEach(forgetDraft);
                refresh();
              });
            }}
          />
          {/* 左侧栏最底部的固定入口（C77 / C80）：点开就是那个配置弹框。
              它不跟着会话列表滚 —— `.leftColumn` 的第三行（grid auto）就是给它留的。
              关掉后刷一次命令快照：技能启停不换会话，不刷会出现"启用了面板还没有"。 */}
          <ConfigEntry
            onClosed={() => {
              command.refreshCommands();
              setModelRefreshToken((value) => value + 1);
              if (currentId)
                void useRunStore.getState().refreshReadouts(currentId);
            }}
            onCreateSkill={createSkillSession}
          />
        </div>

        <main
          className={styles.stage}
          data-tabs={stageData.tabs}
          data-empty={stageData.empty}
          data-nosession={stageData.nosession}
        >
          {/* C67：无会话（且会话列表已加载完）时右栏只留一句话 —— 输入台根本不渲染。
              加载中 visible=false ⇒ 什么都不画，避免这句话闪一下。 */}
          <NoSessionHint visible={stageMode === "no-session"} />
          {stageMode === "session" ? (
            <>
              {/* 1. 会话标题行（右栏第一行）：标题 + 模型名。
              新会话（标题空 / 还是「新会话」）不显示标题，只留右边 —— 规则在组件里。 */}
              <SessionBar
                label={labelOfSession(sessions, currentId)}
                model={currentModel?.modelName ?? model}
              />
              {/* A3 顶部 tab：对话 / 轨迹 / 请求（C87）。指令台在 .stage 的最后一行，
              三个 tab 共用它——切走也照样能发消息（B17④ 的常驻输入框）。
              ⚠️ 新会话不显示 tab（没有对话也没有轨迹可看，显示切换器只是噪音）。 */}
              <StageTabs value={tab} onChange={setTab} hidden={!showTabs} />

              {/* 三个 tab 共用 1fr 槽位 ⇒ 必须三选一；C87：三选一收进 <StageBody>（页面正好 500 行，见 11.9）。 */}
              <StageBody
                tab={tab}
                chat={
                  <TranscriptPane
                    key={currentId}
                    turns={turns}
                    streaming={loading}
                    toolOutputs={toolOutputs}
                    liveSince={liveSince}
                    {...chat.history}
                    command={{
                      running: commandRunning,
                      feedback: commandFeedback,
                    }}
                  />
                }
                trace={
                  <TraceViewer
                    fold={traces.fold}
                    runs={traces.runs}
                    loading={traces.loading}
                  />
                }
                request={<RequestPane key={currentId} sessionId={currentId} />}
              />

              {/* 任务面板（Phase 5）：钉在输入台上方，与输入框同列宽（830 居中）。
              只读展示（todo 唯一写者是模型）；头部常驻显示进度，展开看明细；
              sessionId 用于关闭状态按会话隔离（Reasonix 式，纯前端 localStorage）。
              B17②：key={currentId} —— dismissed 是 useState 初始值，只在挂载时
              读 localStorage；切会话不重挂载会停留在旧会话的关闭标记（A 关了
              面板 B 也被藏掉）。key 变 = 强制重挂载 = 重新读。 */}
              <div className={styles.todoBar}>
                <TaskPanel
                  key={currentId}
                  todos={todos}
                  sessionId={currentId}
                />
              </div>

              {/* 错误横幅：提到提问卡/输入框之外，两种状态下都可见 */}
              {error && (
                <div className={styles.alarm} role="alert">
                  <span className={styles.alarmTag}>运行失败</span>
                  <span>{error}</span>
                </div>
              )}

              {/* 底部决策区（B17④）：审批/提问卡占位，输入台留在 DOM 里但被藏起来。
              "为什么不能卸载输入台 / 为什么用 absolute + visibility" 的完整理由
              住在 app/components/composer/ 的文件头（约束 ②）——这里不重复一份。 */}
              <div className={styles.decisionHost}>
                {pendingApproval && (
                  <div className={styles.decisionBar}>
                    <ApprovalDialog
                      request={pendingApproval}
                      onApprove={approve}
                    />
                  </div>
                )}
                {pendingAsk && (
                  <div className={styles.decisionBar}>
                    <AskUserCard ask={pendingAsk} onAnswer={answerAsk} />
                  </div>
                )}
                {/* 输入台容器（C57）：**结构固定** —— 空会话 ↔ 有对话只换 data-empty 与
                CSS，绝不换父级（换父级会重挂 textarea，焦点和没发出去的字一起丢；
                DSH 在 EmptyHero.tsx 顶部专门写了这条）。 */}
                <div className={styles.composerArea}>
                  <EmptyHero visible={emptyStage} />
                  <Composer
                    command={command}
                    approval={approval}
                    run={{ loading, runId, stop }}
                    stats={stats}
                    contextPressure={contextPressure}
                    cacheStats={visibleCacheStats}
                    modelNotice={modelNotice}
                    modelPicker={
                      <ModelPicker
                        key={currentId}
                        sessionId={currentId}
                        disabled={loading}
                        refreshToken={modelRefreshToken}
                        onCurrentChange={(current) =>
                          setModelState({ sessionId: currentId, current })
                        }
                        onChanged={(current) => {
                          setModelState({ sessionId: currentId, current });
                          void useRunStore
                            .getState()
                            .refreshReadouts(currentId);
                        }}
                      />
                    }
                    ui={chat}
                    empty={{ visible: emptyStage, workspaceName }}
                    state={{
                      disabled: composerDisabled,
                      covered: Boolean(pendingApproval) || Boolean(pendingAsk),
                    }}
                  />
                </div>
              </div>
            </>
          ) : null}
        </main>
      </div>

      {/* 「新增工作空间」：选一个文件夹 → 登记成记录。只读对话框，见组件头注释。
          关闭即卸载（条件渲染）：每次打开都是干净实例，不需要"打开时复位"的 effect。 */}
      {browserOpen ? (
        <DirectoryBrowser
          busy={browserBusy}
          error={workspaceError}
          onClose={() => setBrowserOpen(false)}
          onPick={async (path) => {
            setBrowserBusy(true);
            const workspace = await createWorkspace(path);
            if (workspace) {
              // 新增工作空间 = 换一条会话：先丢掉当前那条空的
              discardUntouched();
              // ⭐ 立刻在这个新工作空间里开一条会话并选中（2026-11-17 用户定）：
              // 不开的话用户会停在"空间建好了、却没地方可以说话"的空档里。
              // 这条会话若一直没消息，会在离开时/下次打开页面时被清掉（判据在服务端）。
              await create(workspace.id);
              // 成功才关：失败（409 已登记 / 400 路径不对）留在对话框里显示原因
              setBrowserOpen(false);
            }
            setBrowserBusy(false);
          }}
        />
      ) : null}
    </div>
  );
}

// ============ 展示数据的推导 ============
// `labelOfSession` / `hasConversation` 原本驻在这里，2026-11-20 加 C59 时页面被
// 我们自己的 `max-lines: 500` 规则抓住（510 行）⇒ 按 §11.9 的分界把它们搬进
// `app/lib/session-view/`（纯函数 + 单测）。页面只负责组装，不再持有这两条判据。
