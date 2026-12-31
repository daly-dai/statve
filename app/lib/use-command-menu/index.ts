"use client";

// ============================================================
// useCommandMenu —— 命令面板 + 输入控制台（C13 前端重构，2026-09-01）
// ============================================================
// 从 page.tsx 拆出（用户吐槽"前端一坨，该封装 hook 没封装"）：
// page 曾把命令面板全套状态 + 过滤 + 键盘导航 + pick + submit 的命令
// 分支堆在组件里（550+ 行）。本 hook 收走"输入框 + 命令面板"这一整块：
//   - input 状态（输入框内容，命令就在输入框里输入，天然同源）
//   - 命令快照（slashCatalog：页面加载 fetch 一次，按键只过滤不重查）
//   - 面板开关 / 高亮 / 过滤 / 键盘导航（↑↓/Enter/Esc/失焦关闭）
//   - pickCommand（填回参数 / 直接执行 / /export 门面触发下载）
//   - submit（命令硬边界校验 + 普通消息回落）
// 依赖注入（不直接 import use-agent-run，保持 hook 可复用可测）：
//   onRunCommand / onSend / onError / sessionId / disabled。
// 未来 C14 @ 文件匹配复用同一套"输入浮层"交互模式。
// ============================================================

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { fetchCommands, downloadSessionFile } from "@/app/services/chat";
import {
  isSlashCommandLine,
  parseSlashName,
  validateSubmission,
} from "@/lib/commands/parse";
import type { CommandDescriptor } from "@/lib/commands";
import {
  draftOf,
  dropDraft,
  setDraft,
  type Drafts,
} from "@/app/lib/draft-store";
import { useInputTrigger } from "../use-input-trigger";
import {
  eraseDraft,
  readAllDrafts,
  writeDraft,
} from "@/app/lib/draft-store/storage";

type CommandCacheEntry = {
  /** 拉取时的全局失效号；和当前号不同 = 这份缓存已过期 */
  epoch: number;
  commands: CommandDescriptor[];
};

const NO_COMMANDS: CommandDescriptor[] = [];

/** /clear 的待确认状态：记住是哪个会话、哪一行命令（确认后原样执行） */
type PendingClear = { forSession: string; line: string };

type UseCommandMenuOptions = {
  /** 执行命令（use-agent-run 的 runCommand：POST /api/chat/command + 刷新历史） */
  onRunCommand: (line: string) => Promise<boolean>;
  /** 普通消息发送（use-agent-run 的 send：走 SSE run）——路径回落/非命令形态 */
  onSend: (text: string) => void;
  /** 报错（未知命令 / 技能；C167 起 page 交给全局 message） */
  onError: (message: string) => void;
  /** 当前会话 id（/export 门面下载用） */
  sessionId: string;
  /** 禁用提交（run 进行中 loading；textarea 同时 disabled） */
  disabled: boolean;
};

export function useCommandMenu({
  onRunCommand,
  onSend,
  onError,
  sessionId,
  disabled,
}: UseCommandMenuOptions) {
  // ---- 输入内容（C59：按会话存，显示值是派生出来的）----
  // 以前是 `const [input, setInput] = useState("")` —— 一份跟会话无关的页面级状态，
  // 于是"在 A 打一半切到 B"那段字会跟着人跑到 B、按发送就发错会话。
  // 现在：`drafts[sessionId]`，**换会话不需要任何"清空/恢复"的 effect**。
  // （把不可能的状态变成画不出来的：一份"不属于任何会话的输入"根本不存在了。）
  const [drafts, setDrafts] = useState<Drafts>({});
  // 光标（textarea.selectionStart）：触发探测按它截断，必须和草稿同源
  const [cursor, setCursor] = useState(0);
  // ⚠️ 必须包一层 useMemo：直接写 `draftOf(drafts, sessionId)` 会让 React Compiler
  // 放弃分析整个 hook（它无法确认这个跨模块调用是纯的，而 `input` 又是下面几个
  // useCallback 的依赖 ⇒ 报一串 "Existing memoization could not be preserved"）。
  // 实测：内联 `drafts[sessionId] ?? ""` 或包 useMemo 都能过，这里选后者 ——
  // 保住"取草稿"只有一个实现（那个实现有单测）。
  const input = useMemo(() => draftOf(drafts, sessionId), [drafts, sessionId]);

  // 挂载后把盘上的草稿一次读进内存 —— 之后切会话再也不用读盘（纯派生）。
  // ⚠️ 只能用 effect：localStorage 在服务端不存在（Next 对 use client 组件也会预渲染），
  //    所以首帧渲染不出草稿、读进来后会再渲染一次（草稿"跳出来"一下）。
  //    改成在 useState 初始化函数里读会撞 hydration 不一致（服务端 HTML 里输入框是空的）。
  useEffect(() => {
    // `{ ...盘, ...内存 }`：别覆盖首帧里用户已经敲下的字
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 外部存储（localStorage）只能在客户端读得到，读不到就没有可派生的值；同 use-sessions 的 loading 那处，见池子 C46
    setDrafts((local) => ({ ...readAllDrafts(), ...local }));
  }, []);

  /** 写当前会话的草稿：内存 + 盘（空串 = 删键，不留空壳） */
  const writeInput = useCallback(
    (next: string, nextCursor?: number) => {
      setDrafts((state) => setDraft(state, sessionId, next));
      writeDraft(sessionId, next);
      // 插入类操作用：草稿与光标必须同一次更新，否则下一次探测用的是旧光标
      if (nextCursor !== undefined) setCursor(nextCursor);
    },
    [sessionId],
  );

  /** 清掉当前会话的草稿（发送成功 / 命令执行完） */
  const clearInput = useCallback(() => {
    setDrafts((state) => dropDraft(state, sessionId));
    eraseDraft(sessionId);
  }, [sessionId]);

  /**
   * 会话被删 → 它的草稿一起扔掉（内存 + 盘）。用户 2026-11-17 定的：
   * 「草稿不给会话保命：没发出去就该删」。注意参数是**被删的那个 id**，不是当前会话。
   */
  const forgetDraft = useCallback((id: string) => {
    setDrafts((state) => dropDraft(state, id));
    eraseDraft(id);
  }, []);

  /**
   * 给**指定会话**写草稿（内存 + 盘）。
   *
   * 和 `writeInput` 的唯一区别：id 由调用方给，而不是闭包里的 `sessionId`。
   * 为什么非要能指定（2026-12-07 C80 ⑩）：「手动创建技能」= 先 `create()` 建一条新会话
   * 再往它里面预填 `/skill-creator `。但 `create()` 之后 `setCurrentId` 是**异步**的，
   * 这次回调里 `sessionId` 还是旧的 ⇒ 用 `writeInput` 会把字写进上一条会话。
   */
  const seedDraft = useCallback((id: string, text: string) => {
    setDrafts((state) => setDraft(state, id, text));
    writeDraft(id, text);
  }, []);
  // ---- 命令快照（slashCatalog，Reasonix）：按会话缓存，按键只过滤 ----
  // C165：每个 sessionId 一份缓存 + 一个全局 epoch（失效号）。配置弹框关闭 /
  // `/reload` 成功时 epoch+1，所有会话的旧缓存一起作废；切回同一 epoch 下
  // 已取过的会话直接用缓存，不再 GET。慢响应只在 epoch 没变时落盘，且只写
  // 它发起时的那个 sessionId——不会把 A 的技能清单盖到 B 上。
  const [commandCache, setCommandCache] = useState<
    Record<string, CommandCacheEntry>
  >({});
  const commandCacheRef = useRef<Record<string, CommandCacheEntry>>({});
  const [commandEpoch, setCommandEpoch] = useState(0);
  const commandEpochRef = useRef(0);
  const [pendingClear, setPendingClear] = useState<PendingClear | null>(null);
  const cachedCommands = commandCache[sessionId];
  // 快照是否加载成功：失败/未完成时跳过前端命令校验、直接交后端判
  // （review 修复：快照不可用时不能拿空名单误杀合法 /compact）
  const commandsLoaded = cachedCommands?.epoch === commandEpoch;
  const commands =
    cachedCommands?.epoch === commandEpoch
      ? cachedCommands.commands
      : NO_COMMANDS;
  /**
   * 让所有会话的命令快照一起失效（epoch+1），当前会话的 effect 会重新拉。
   *
   * 为什么需要它（2026-12-04 真机）：配置弹框里启用/关掉技能**不会换会话**，
   * 而这个快照只跟着 `sessionId` 拉 —— 于是"我启用了，面板还是没有"。
   * 关弹框时拨一次，面板立刻跟上，且**不用重载页面**。
   */
  const refreshCommands = useCallback(() => {
    commandEpochRef.current += 1;
    setCommandEpoch(commandEpochRef.current);
  }, []);
  /**
   * 执行命令，并在 `/reload` 成功后重取命令快照。
   *
   * 必须所有入口都走这里：手打回车走 submit，面板选中走 pickCommand。
   * 只在 submit 里刷新时，选 `/reload` 会漏刷新，删掉扩展后旧命令留在面板里
   * 却执行不了（2026-12-24 真机）。
   */
  const runCommandAndRefresh = useCallback(
    (line: string): Promise<boolean> =>
      onRunCommand(line).then((ok) => {
        if (ok && parseSlashName(line)?.name === "reload") refreshCommands();
        return ok;
      }),
    [onRunCommand, refreshCommands],
  );
  const requestClear = useCallback(
    (line: string) => setPendingClear({ forSession: sessionId, line }),
    [sessionId],
  );
  const inputRef = useRef<HTMLTextAreaElement>(null); // 聚焦/自适应高度用
  const menuRef = useRef<HTMLDivElement>(null); // 面板失焦判定用
  // 快照跟着会话走：缓存命中（同一 epoch）不重取；换会话 / 失效才拉
  useEffect(() => {
    // 还没选中会话（页面刚起 / 刚删干净）时没有"这个会话的命令清单"可拉 ——
    // 以前这里照样发一次 `?sessionId=`，服务端 400，控制台留两条红字
    if (!sessionId) return undefined;
    const epoch = commandEpoch;
    const cached = commandCacheRef.current[sessionId];
    if (cached?.epoch === epoch) return undefined;
    let cancelled = false;
    fetchCommands(sessionId)
      .then((r) => {
        // 失效号变了（配置关掉 / reload）= 这份响应已过期；否则只写它自己的会话
        if (cancelled || commandEpochRef.current !== epoch) return;
        const next = {
          ...commandCacheRef.current,
          [sessionId]: { epoch, commands: r.commands },
        };
        commandCacheRef.current = next;
        setCommandCache(next);
      })
      .catch(() => {
        /* 命令面板不可用不阻塞聊天（命令快照是增强，不是依赖）；
           保持 commandsLoaded=false：提交时跳过前端校验交给后端判 */
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, commandEpoch]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 切会话后旧会话的 /clear 确认框必须失效（C167）；这是一次性的会话边界
    setPendingClear(null);
  }, [sessionId]);

  // 输入框随内容长高（上限由 CSS 的 max-height 兜住）
  useEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [input]);

  /**
   * 行首挂着一个**技能**吗 —— R4-1 的 chip 数据源（`⌘ 名字 ×`）。
   *
   * ⭐ 不存 state、**直接从 `input` 推**：单一事实源。存 state 的话，迟早出现
   * "你手动删掉了 `/名字`、chip 还挂在那儿"这类不同步 —— 而这类 bug 没人会想到去查 chip。
   */
  const armedSkill = useMemo(() => {
    const parsed = parseSlashName(input);
    if (parsed === null) return null;
    const descriptor = lookupCommand(commands, parsed.name);
    return descriptor?.source === "skill" ? descriptor : null;
  }, [input, commands]);

  /** 点 chip 的 ×：只摘掉行首那个 `/名字`（+ 紧跟的一个空格），**保留你后面打的要求** */
  const clearArmedSkill = useCallback(() => {
    const next = input.replace(/^\/\S+\s?/, "");
    writeInput(next, next.length);
    inputRef.current?.focus();
  }, [input, writeInput]);

  /**
   * textarea onChange：写入草稿与光标。
   *
   * 面板开不开由 `useInputTrigger` 按「光标处的触发词」派生，这里不再维护布尔值 ——
   * 原来「/ 开头且首 token 无空白」的判据搬进了 `detectTrigger`（逐字保留）。
   */
  const handleInputChange = useCallback(
    (value: string, nextCursor: number) => {
      writeInput(value, nextCursor);
    },
    [writeInput],
  );

  /** 点击 / 方向键之后同步光标（冒泡面板需要知道光标在哪） */
  const handleCursorMove = useCallback(
    (nextCursor: number) => {
      setCursor(nextCursor);
    },
    [setCursor],
  );

  /** 选中命令：接受参数（/model gpt-4o）→ 填回输入框补参数；
   *  无参数命令（/compact）→ 直接执行（验收：选 /compact → 压缩卡片出现） */
  const pickCommand = useCallback(
    (command: CommandDescriptor) => {
      if (command.supportsInlineArgs) {
        writeInput(`/${command.name} `, `/${command.name} `.length);
        inputRef.current?.focus();
        return;
      }
      // C167：/clear 不可逆 —— 先进确认态，确认前不清草稿、不发命令
      if (command.name === "clear") {
        requestClear(`/${command.name}`);
        return;
      }
      clearInput();
      // /export 门面模式（DSH session-log-export）：命令只校验（handler
      // 不产文件），runCommand 业务成功后触发独立 GET 下载会话 JSONL。
      if (command.name === "export") {
        void runCommandAndRefresh(`/${command.name}`).then((ok) => {
          if (ok) downloadSessionFile(sessionId);
        });
        return;
      }
      void runCommandAndRefresh(`/${command.name}`);
    },
    [runCommandAndRefresh, sessionId, writeInput, clearInput, requestClear],
  );

  // ---- 统一触发面板（C14 乙方案）：`/` 命令与 `@` 文件共用一个状态机 ----
  const panel = useInputTrigger({
    input,
    cursor,
    sessionId,
    commands,
    writeInput,
    inputRef,
    menuRef,
    onPickCommand: pickCommand,
  });

  /** 提交（表单 / 回车都走这里）：命令硬边界校验 + 普通消息回落。
   *  用原始文本判命令形态（行首空格是退出符，trim 会吃掉它） */
  const submit = useCallback(() => {
    if (!input.trim() || disabled) return;
    const raw = input;
    if (!isSlashCommandLine(raw)) {
      clearInput();
      onSend(raw.trim());
      return;
    }
    // 先解析：/ 开头但解析不出名字 = 路径（/foo/bar）、只有斜杠（/）、
    // 大写/数字开头——都不是命令，按普通消息发（详案补记1：
    // "name 含 /（路径）→ 不拦截"，review 修复：ok:true 含"按普通
    // 消息发"语义，不能一律 runCommand）。
    const parsed = parseSlashName(raw);
    if (parsed === null) {
      clearInput();
      onSend(raw.trim());
      return;
    }
    // ⭐ **提交分流（C8 T6）**：名字落在**技能**上 → 走聊天（正文交给宿主的手势
    //    注入那条路），不走命令接口。判据取快照里的 `source`，**不另存 state** ——
    //    所以"面板选的"和"手打的"走的是同一条判断，不会分叉。
    if (lookupCommand(commands, parsed.name)?.source === "skill") {
      clearInput();
      onSend(raw.trim());
      return;
    }
    // 命令形态 → 硬边界（codex SubmissionValidation）：名字未注册
    // 报错不进模型（`/copmact` 不能当正文发给模型）。
    // 快照未就绪（加载中/失败）时跳过前端校验，直接交后端判——
    // 空名单会误杀合法命令（review 修复）
    if (commandsLoaded) {
      const names = new Set(
        commands.flatMap((c) => [c.name, ...(c.aliases ?? [])]),
      );
      const check = validateSubmission(raw, names);
      if (!check.ok) {
        // ⚠️ 文案必须说「命令**或技能**」—— 这是 **C8 T5 引入的缺陷**，2026-09-17
        //    T8 验收第 ⑥ 条当场抓到的：T5 把技能也注册进了这份名单
        //    （`source: "skill"`），于是 `/` 后面**既可能是命令也可能是技能**；
        //    而这句话是 **C13 时代**写的（那时只有 3 个内置命令），没跟着改 ——
        //    用户打的是个**技能**名，却被告知"**命令**"不对（用户原话：
        //    「如果是匹配不到技能 为什么是命令匹配不到」）。
        // ⚠️ 后端 `app/api/chat/command/route.ts` 里还有**同一句话的另一份**，
        //    **改要一起改**。为什么不做成一个共享函数：`app/lib/command-panel`
        //    的头注释写着「**文案是 UI 的事，不是数据的事**」（那是它的边界声明），
        //    而为一句文案新建模块又是 §10.8 说的"假设的 seam"。所以就地改，
        //    并在两边互相指向 —— 代价是**这两句没有测试守着**（前端是 hook、
        //    按 §8.4 不写 jsdom 测试；后端 route 没有测试基建），**不假装测过**。
        clearInput();
        onError(`未知命令或技能：/${check.name}，输入 / 看清单`);
        return;
      }
    }
    // C167：/clear 不可逆 —— 先进确认态；确认前不清草稿、不发命令
    if (parsed.name === "clear") {
      requestClear(raw);
      return;
    }
    clearInput();
    void runCommandAndRefresh(raw);
  }, [
    input,
    disabled,
    commandsLoaded,
    commands,
    onSend,
    onError,
    runCommandAndRefresh,
    clearInput,
    requestClear,
  ]);

  const confirmClear = useCallback(() => {
    const pending = pendingClear;
    setPendingClear(null);
    if (!pending || pending.forSession !== sessionId) return;
    clearInput();
    void runCommandAndRefresh(pending.line);
  }, [pendingClear, sessionId, clearInput, runCommandAndRefresh]);

  const cancelClear = useCallback(() => setPendingClear(null), []);

  /** textarea onKeyDown：面板先吃键（↑↓ / Enter / Esc / Tab），没吃就落回发送。
   *  Shift+Enter 换行；中文输入法选词的回车不算发送。 */
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (panel.handleKeyDown(e)) return;
      if (e.key !== "Enter" || e.shiftKey) return;
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      submit();
    },
    [panel, submit],
  );

  /** textarea onBlur：焦点移到面板里（点候选）不算失焦；移出则收起 */
  const handleBlur = panel.handleBlur;

  return {
    input,
    inputRef,
    /** 统一触发面板（C14 乙）：命令与 @ 文件共用一个状态机 */
    panel,
    /** 面板失焦判定用的 ref（放在顶层，避免把 ref 塞进 panel 对象） */
    menuRef,
    /** 行首挂着的技能（有值就渲染 R4-1 的 chip） */
    armedSkill,
    clearArmedSkill,
    handleInputChange,
    handleCursorMove,
    handleKeyDown,
    handleBlur,
    submit,
    /** C167：/clear 的二次确认（null = 没打开；只对当前会话有效） */
    pendingClear: pendingClear?.forSession === sessionId ? pendingClear : null,
    confirmClear,
    cancelClear,
    /** C59：会话被删时把它的草稿一起扔掉（页面在删会话的三条路径上调） */
    forgetDraft,
    /**
     * 给指定会话预填一段草稿（C80 ⑩：手动创建技能 → 新会话里填好 `/skill-creator `）。
     * 参数带 id，理由见函数自己的注释。
     */
    seedDraft,
    /** 重取命令快照（配置弹框关掉后调用：技能启停不换会话，快照得手动刷） */
    refreshCommands,
  };
}

/**
 * hook 返回的那一整套值（2026-11-19 加）。
 *
 * 为什么导出这个类型：`<Composer>` 要把整套接线原样收下来（14 个字段，
 * 逐个列成 props 只会更长），所以 props 里写 `command: CommandMenuState`。
 * 用 `ReturnType` 而不是手写一遍：手写就和 hook 会漂移 —— 加一个字段忘了同步，
 * 类型不会报错，运行时是 undefined。
 */
export type CommandMenuState = ReturnType<typeof useCommandMenu>;

/** 按名字或别名找一条（快照里主名唯一；别名只认不显 ← codex ALIAS_COMMANDS） */
function lookupCommand(
  commands: CommandDescriptor[],
  name: string,
): CommandDescriptor | undefined {
  return commands.find(
    (command) =>
      command.name === name || (command.aliases ?? []).includes(name),
  );
}
