"use client";

// ============================================================
// useInputTrigger —— 输入框补全面板的状态与键盘（C14 乙方案）
// ============================================================
// 一条管线装两种来源（抄 DSH `ui-input-trigger`）：
//   · 命令：命令快照已经在 use-command-menu 里按会话拉好，这里只过滤；
//   · 文件：候选由 useFileCandidates 负责（debounce / abort / stale），
//     服务端按 sessionId 解析 cwd。
//
// 行为基线（不许在本项里改）：
//   · ↑↓ 夹取，不环绕（与今天的命令面板一致）；
//   · Enter 只有在有候选时才被吃掉，否则落回 submit()；
//   · Esc 关闭后对同一 token 粘性，改字才重开；
//   · IME 组合期一律放行。
//
// 复杂度拆分：请求副作用住 useFileCandidates；按键裁决住 decidePanelAction；
// 条目映射住 app/lib/trigger-items —— 本 hook 只做状态组装。
// ============================================================

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { CommandDescriptor } from "@/lib/commands";
import {
  decidePanelAction,
  detectTrigger,
  formatFileMention,
  replaceToken,
  tokenKey,
} from "@/app/lib/input-trigger";
import {
  buildCommandGroups,
  buildFileGroups,
  flattenGroups,
  type TriggerGroup,
  type TriggerItem,
} from "@/app/lib/trigger-items";
import { useFileCandidates } from "./use-file-candidates";

const EMPTY_COMMAND_TEXT = "没有匹配的命令或技能";
const EMPTY_FILE_TEXT = "没有匹配的文件";
const SEARCH_FAILED_TEXT = "搜索失败，继续输入重试";

type UseInputTriggerOptions = {
  input: string;
  /** textarea 的光标（selectionStart）；触发词按它截断 */
  cursor: number;
  sessionId: string;
  commands: readonly CommandDescriptor[];
  /** 写回草稿；第二参数给光标（插入后必须同步，否则下一次探测用旧光标） */
  writeInput: (next: string, nextCursor?: number) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** 面板 DOM ref（失焦判定用；由 use-command-menu 持有并交给 Composer） */
  menuRef: RefObject<HTMLDivElement | null>;
  onPickCommand: (command: CommandDescriptor) => void;
};

export function useInputTrigger({
  input,
  cursor,
  sessionId,
  commands,
  writeInput,
  inputRef,
  menuRef,
  onPickCommand,
}: UseInputTriggerOptions) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const token = useMemo(() => detectTrigger(input, cursor), [input, cursor]);
  const key = token === null ? null : tokenKey(token);
  const open = token !== null && key !== dismissed;
  const mentionQuery = token?.kind === "mention" && open ? token.query : null;

  const candidates = useFileCandidates({ sessionId, query: mentionQuery });

  // token 变了就回到第一条（键盘高亮不能停在"上一段文字"的位置），
  // 并清掉「Esc / 失焦关过一次」的记忆 —— 它只属于**刚才那一个** token。
  // 不清的话：按 Esc 关掉 `/` 面板、删光再打 `/`（或打 `/c` 再退格回 `/`）
  // 拿到的还是同一个 key，面板就再也打不开了（2026-12-23 真机 bug）。
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 高亮与关闭记忆是派生自 token 的 UI 状态，没有可替代的纯派生写法（同 C46 那组 effect 的理由）
    setActiveIndex(0);
    setDismissed(null);
  }, [key]);

  const commandGroups = useMemo<TriggerGroup[]>(() => {
    if (token?.kind !== "command" || !open) return [];
    return buildCommandGroups(commands, token.query);
  }, [token, open, commands]);

  const fileGroups = useMemo<TriggerGroup[]>(() => {
    if (token?.kind !== "mention" || !open) return [];
    return buildFileGroups(candidates.entries);
  }, [token, open, candidates.entries]);

  const groups = token?.kind === "command" ? commandGroups : fileGroups;
  const flatItems = useMemo(() => flattenGroups(groups), [groups]);
  const clampedIndex =
    flatItems.length === 0
      ? 0
      : Math.min(Math.max(activeIndex, 0), flatItems.length - 1);

  const insertMention = useCallback(
    (item: TriggerItem, keepOpen: boolean) => {
      if (token === null || token.kind !== "mention") return;
      const insert = formatFileMention(item.payload, {
        isDir: item.kind === "dir",
        quoted: token.quoted,
        keepOpen,
      });
      if (insert === null) return;
      const replaced = replaceToken(input, token, insert);
      writeInput(replaced.text, replaced.cursor);
      requestAnimationFrame(() => {
        const box = inputRef.current;
        if (box === null) return;
        box.focus();
        box.setSelectionRange(replaced.cursor, replaced.cursor);
      });
    },
    [token, input, writeInput, inputRef],
  );

  const pickItem = useCallback(
    (item: TriggerItem) => {
      if (item.kind === "file" || item.kind === "dir") {
        insertMention(item, false);
        return;
      }
      const command = commands.find(
        (candidate) => candidate.name === item.payload,
      );
      if (command !== undefined) onPickCommand(command);
    },
    [commands, insertMention, onPickCommand],
  );

  const drillItem = useCallback(
    (item: TriggerItem) => {
      if (item.kind === "dir") {
        insertMention(item, true);
        return;
      }
      pickItem(item);
    },
    [insertMention, pickItem],
  );

  /**
   * 面板先吃键；返回 `false` = 没处理，落回输入框自己的逻辑（Enter 发送）。
   * 返回 boolean 而不是直接绑事件：use-command-menu 还要处理"未知命令"那一段。
   */
  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      const item = flatItems[clampedIndex];
      const action = decidePanelAction({
        key: event.key,
        isComposing: event.nativeEvent.isComposing,
        open,
        itemKind: item?.kind,
      });
      if (action === null) return false;
      event.preventDefault();

      if (action === "next") {
        setActiveIndex(
          Math.min(clampedIndex + 1, Math.max(flatItems.length - 1, 0)),
        );
        return true;
      }
      if (action === "prev") {
        setActiveIndex(Math.max(clampedIndex - 1, 0));
        return true;
      }
      if (action === "dismiss") {
        setDismissed(key);
        return true;
      }
      if (action === "drill" && item !== undefined) {
        drillItem(item);
        return true;
      }
      if (action === "pick" && item !== undefined) {
        pickItem(item);
        return true;
      }
      return false;
    },
    [open, key, clampedIndex, flatItems, drillItem, pickItem],
  );

  const handleBlur = useCallback(
    (event: FocusEvent<HTMLTextAreaElement>) => {
      if (!open) return;
      const related = event.relatedTarget as Node | null;
      if (menuRef.current?.contains(related)) return;
      setDismissed(key);
    },
    [open, key, menuRef],
  );

  return {
    open,
    groups,
    flatItems,
    activeIndex: clampedIndex,
    setActiveIndex,
    pick: pickItem,
    handleKeyDown,
    handleBlur,
    loading:
      token?.kind === "mention" && (candidates.loading || candidates.pending),
    emptyText: emptyTextFor(token?.kind, candidates.failed),
  };
}

function emptyTextFor(
  kind: "command" | "mention" | undefined,
  failed: boolean,
): string {
  if (kind === "command") return EMPTY_COMMAND_TEXT;
  if (failed) return SEARCH_FAILED_TEXT;
  return EMPTY_FILE_TEXT;
}
