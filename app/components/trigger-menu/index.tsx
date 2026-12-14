"use client";

// ============================================================
// TriggerMenu —— 输入框上方的通用触发面板（C14 乙方案）
// ============================================================
// 从 command-menu 泛化：一个面板装多种来源（命令 / 技能 / 文件 / 目录）。
// 分工不变（command-menu 的老约定）：过滤、键盘、插入全在
// `app/lib/use-input-trigger`，本组件只渲染 + 汇报交互。
//
// 两种行形态：
//   · 命令/技能：左 `/名字`（等宽） + 右描述（弱化）——与 C13 的斜杠面板一致；
//   · 文件/目录：左图标 + 名字（目录带尾 /） + 父目录（弱化）——抄 DSH / codex 的
//     「名字 + 父目录」行（父目录是区分同名 index.tsx 的唯一信息）。
//
// 高亮是 JS 态（焦点始终留在 textarea）⇒ 滚动必须手动跟随（C102 的 scrollShiftToReveal）。
// ============================================================

import { Fragment, useEffect, useRef, type RefObject } from "react";
import styles from "./index.module.css";
import { scrollShiftToReveal } from "@/app/lib/command-panel";
import { FileIcon, FolderIcon } from "@/app/components/ui/icons";
import type { TriggerGroup, TriggerItem } from "@/app/lib/trigger-items";

type TriggerMenuProps = {
  /** 已过滤、分好组、**扁平顺序即高亮下标** */
  groups: readonly TriggerGroup[];
  activeIndex: number;
  onActiveChange: (index: number) => void;
  onPick: (item: TriggerItem) => void;
  /** 文件搜索进行中：保留旧行（stale-while-revalidate），只在底部提示 */
  loading?: boolean;
  /** 没有候选时的文案（命令与文件各说各的） */
  emptyText?: string;
  /** 失焦关闭判定用；由 use-input-trigger 传入 */
  menuRef?: RefObject<HTMLDivElement | null>;
};

export function TriggerMenu({
  groups,
  activeIndex,
  onActiveChange,
  onPick,
  loading = false,
  emptyText = "没有匹配项",
  menuRef,
}: TriggerMenuProps) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const popupRef = menuRef ?? internalRef;
  const flatItems = groups.flatMap((group) => group.items);
  const flatIndex = new Map(flatItems.map((item, index) => [item.id, index]));

  useEffect(() => {
    const popup = popupRef.current;
    const active = popup?.querySelector<HTMLElement>(
      '[role="option"][aria-selected="true"]',
    );
    if (!popup || !active) return;
    const box = popup.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    const shift = scrollShiftToReveal({
      item: { top: rect.top, bottom: rect.bottom },
      viewport: { top: box.top, bottom: box.bottom },
    });
    // 0 = 已经看得见（含鼠标 hover 改高亮那种情况）⇒ 一动不动
    if (shift !== 0) popup.scrollTop += shift;
  }, [activeIndex, flatItems.length, popupRef]);

  if (flatItems.length === 0) {
    return (
      <div
        className={styles.popup}
        role="listbox"
        aria-label="补全候选"
        ref={popupRef}
      >
        <div className={styles.empty}>{loading ? "搜索中…" : emptyText}</div>
      </div>
    );
  }

  return (
    <div
      className={styles.popup}
      role="listbox"
      aria-label="补全候选"
      ref={popupRef}
    >
      {groups.map((group, groupIndex) => (
        <Fragment key={group.key}>
          {groupIndex > 0 && (
            <div className={styles.divider} role="separator" />
          )}
          <div className={styles.groupTitle}>{group.title}</div>
          {group.items.map((item) => {
            const index = flatIndex.get(item.id) ?? -1;
            const selected = index === activeIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                data-dormant={
                  item.kind === "skill" && item.dormant ? "true" : undefined
                }
                className={`${styles.item}${
                  item.kind === "file" || item.kind === "dir"
                    ? ` ${styles.fileItem}`
                    : ""
                }${selected ? ` ${styles.active}` : ""}`}
                onMouseEnter={() => onActiveChange(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onPick(item)}
              >
                {item.kind === "file" || item.kind === "dir" ? (
                  <>
                    <span className={styles.glyph}>
                      {item.kind === "dir" ? (
                        <FolderIcon size={15} />
                      ) : (
                        <FileIcon size={15} />
                      )}
                    </span>
                    <span className={styles.fileMain}>
                      <span className={styles.fileName}>{item.label}</span>
                      {item.hint !== undefined && (
                        <span className={styles.fileHint}>{item.hint}</span>
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <span className={styles.name}>{item.label}</span>
                    <span className={styles.desc}>{item.hint}</span>
                  </>
                )}
              </button>
            );
          })}
        </Fragment>
      ))}
      {loading && <div className={styles.loadingLine}>搜索中…</div>}
    </div>
  );
}
