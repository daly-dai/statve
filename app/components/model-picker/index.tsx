"use client";

// ============================================================
// model-picker —— 输入框右下角的当前模型入口 + 思考档位入口（C25）
// ============================================================
// 模型入口只显示当前模型名 + 小箭头；思考入口只在当前模型有思考能力、
// 且确实有可选档位时出现，显示 pi-ai 的原始档位名。两个面板各自向上展开。
// 运行中由 Composer 传入 disabled；选择写会话 model / reasoning 条目，不重挂输入框。
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
} from "@/app/components/ui/icons";
import {
  getModelsPicker,
  setSessionModel,
  setSessionReasoning,
} from "@/app/services/models";
import type {
  ModelsPickerDto,
  ReasoningLevel,
} from "@/app/services/models/types";
import styles from "./model-picker.module.css";

type Current = ModelsPickerDto["current"];
type OpenPanel = "model" | "reasoning" | null;

// eslint-disable-next-line complexity -- 模型与思考两个面板共用同一份取数/错误/开关状态，分支是显隐与请求状态映射
export function ModelPicker({
  sessionId,
  disabled,
  refreshToken = 0,
  onCurrentChange,
  onChanged,
}: {
  sessionId: string;
  /** run 进行中 / 输入台不可用 */
  disabled: boolean;
  /** 配置弹框关闭、模型列表可能变了时递增 */
  refreshToken?: number;
  onCurrentChange?: (current: Current) => void;
  /** 切换成功：让页面刷新上下文读数 / 记住这是新模型 */
  onChanged?: (current: Current) => void;
}) {
  const [data, setData] = useState<ModelsPickerDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
  const [switching, setSwitching] = useState(false);
  const [savingReasoning, setSavingReasoning] = useState(false);
  const [panelError, setPanelError] = useState("");
  const [reasonError, setReasonError] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const reasonTriggerRef = useRef<HTMLButtonElement>(null);
  const reasonPanelRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLSpanElement>(null);
  const onCurrentChangeRef = useRef(onCurrentChange);
  useEffect(() => {
    onCurrentChangeRef.current = onCurrentChange;
  }, [onCurrentChange]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getModelsPicker(sessionId);
      setData(next);
      setLoadError("");
      onCurrentChangeRef.current?.(next.current);
    } catch (error) {
      setLoadError(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 进入页面 / 配置变更后必须发 GET，loading/data 只能由请求结果驱动
    void load();
  }, [load, refreshToken]);

  const reasoning = data?.reasoning ?? { current: null, options: [] };
  const showReasoning = reasoning.options.length > 1;
  const activePanel = activePanelOf(openPanel, showReasoning);

  useEffect(() => {
    if (!activePanel) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        controlsRef.current?.contains(event.target)
      ) {
        return;
      }
      setOpenPanel(null);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setOpenPanel(null);
      (activePanel === "model"
        ? triggerRef
        : reasonTriggerRef
      ).current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [activePanel]);

  useEffect(() => {
    if (!activePanel || !data) return undefined;
    const timer = setTimeout(() => {
      const panel =
        activePanel === "model" ? panelRef.current : reasonPanelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      const options = Array.from(
        panel.querySelectorAll<HTMLButtonElement>('[role="option"]'),
      );
      if (options.length === 0) return;
      const checked = options.find(
        (option) => option.getAttribute("aria-checked") === "true",
      );
      (checked ?? options[0]).focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [activePanel, data]);

  async function pick(provider: string, model: string): Promise<void> {
    const current = data?.current;
    if (current && current.provider === provider && current.model === model) {
      setOpenPanel(null);
      return;
    }
    setSwitching(true);
    setPanelError("");
    try {
      const result = await setSessionModel({ sessionId, provider, model });
      setData((previous) =>
        previous
          ? {
              ...previous,
              current: result.current,
              reasoning: result.reasoning,
            }
          : previous,
      );
      onCurrentChangeRef.current?.(result.current);
      setOpenPanel(null);
      setReasonError("");
      onChanged?.(result.current);
    } catch (error) {
      setPanelError(messageOf(error));
    } finally {
      setSwitching(false);
    }
  }

  async function pickReasoning(level: ReasoningLevel): Promise<void> {
    if (reasoning.current === level) {
      setOpenPanel(null);
      return;
    }
    setSavingReasoning(true);
    setReasonError("");
    try {
      const result = await setSessionReasoning({ sessionId, level });
      setData((previous) =>
        previous ? { ...previous, reasoning: result.reasoning } : previous,
      );
      setOpenPanel(null);
    } catch (error) {
      setReasonError(messageOf(error));
    } finally {
      setSavingReasoning(false);
    }
  }

  const current = data?.current ?? null;
  const triggerLabel = triggerLabelOf(current, loading);
  const triggerDisabled = disabled || switching || savingReasoning;
  const reasonDisabled = disabled || switching || savingReasoning;
  const hasGroups = (data?.groups.length ?? 0) > 0;
  const showPanelMessage = panelMessageOf({
    panelError,
    loadError,
    current,
    loadErrorFromData: data?.error,
    hasGroups,
  });

  return (
    <span className={styles.controls} ref={controlsRef}>
      <span className={styles.root}>
        <button
          ref={triggerRef}
          type="button"
          className={styles.trigger}
          disabled={triggerDisabled}
          aria-haspopup="listbox"
          aria-expanded={activePanel === "model"}
          aria-label={
            current ? `当前模型 ${current.modelName}，点击切换` : "选择模型"
          }
          title={current?.providerName}
          onClick={() => {
            setPanelError("");
            setReasonError("");
            if (activePanel === "model") {
              setOpenPanel(null);
              return;
            }
            setOpenPanel("model");
            void load();
          }}
        >
          <span className={styles.value}>{triggerLabel}</span>
          <ChevronDownIcon
            size={11}
            className={
              activePanel === "model" ? styles.caretOpen : styles.caret
            }
          />
        </button>
        {activePanel === "model" ? (
          <div
            ref={panelRef}
            className={styles.panel}
            role="listbox"
            aria-label="切换模型"
            onKeyDown={onListKeyDown}
          >
            <div className={styles.panelHead}>
              <span className={styles.panelTitle}>切换当前会话的模型</span>
              <span className={styles.panelHint}>
                {switching ? "切换中…" : "下一条消息生效"}
              </span>
            </div>
            {showPanelMessage ? (
              <div className={styles.panelMessage} role="status">
                {showPanelMessage}
              </div>
            ) : null}
            <div className={styles.scroll}>
              {(data?.groups ?? []).map((group) => (
                <div key={group.provider} className={styles.group}>
                  <div className={styles.groupLabel}>
                    {group.providerName}
                    {group.kind === "custom" ? (
                      <span className={styles.tag}>自定义</span>
                    ) : null}
                  </div>
                  {group.models.map((model) => {
                    const checked =
                      current?.provider === group.provider &&
                      current.model === model.id;
                    return (
                      <button
                        key={`${group.provider}::${model.id}`}
                        type="button"
                        role="option"
                        aria-checked={checked}
                        aria-selected={checked}
                        data-model-option
                        className={styles.item}
                        disabled={switching}
                        onClick={() => void pick(group.provider, model.id)}
                      >
                        <span className={styles.itemCopy}>
                          <span className={styles.itemName}>
                            {model.name || model.id}
                          </span>
                          <span className={styles.itemMeta}>
                            {model.id} · {formatContext(model.contextWindow)}
                          </span>
                        </span>
                        <span className={styles.check} aria-hidden="true">
                          {checked ? <CheckIcon size={16} /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </span>

      {showReasoning ? (
        <span className={styles.reasonRoot}>
          <button
            ref={reasonTriggerRef}
            type="button"
            className={styles.reasonPill}
            disabled={reasonDisabled}
            aria-haspopup="listbox"
            aria-expanded={activePanel === "reasoning"}
            aria-label={`思考强度：${reasoning.current ?? ""}`}
            title={`思考强度：${reasoning.current ?? ""}`}
            onClick={() => {
              setReasonError("");
              setPanelError("");
              setOpenPanel(activePanel === "reasoning" ? null : "reasoning");
            }}
          >
            <BrainIcon size={14} className={styles.reasonIcon} />
            <span className={styles.pillValue}>{reasoning.current}</span>
            <ChevronDownIcon
              size={10}
              className={
                activePanel === "reasoning" ? styles.caretOpen : styles.caret
              }
            />
          </button>
          {activePanel === "reasoning" ? (
            <div
              ref={reasonPanelRef}
              className={styles.reasonPanel}
              role="listbox"
              aria-label="思考强度"
              onKeyDown={onListKeyDown}
            >
              {reasonError ? (
                <div className={styles.reasonError} role="alert">
                  {reasonError}
                </div>
              ) : null}
              <div className={styles.reasonOptions}>
                {reasoning.options.map((level) => {
                  const checked = reasoning.current === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="option"
                      aria-checked={checked}
                      aria-selected={checked}
                      data-reason-option
                      className={styles.reasonItem}
                      disabled={savingReasoning}
                      onClick={() => void pickReasoning(level)}
                    >
                      <span>{level}</span>
                      <span className={styles.check} aria-hidden="true">
                        {checked ? <CheckIcon size={16} /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

function onListKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'),
  );
  if (options.length === 0) return;
  event.preventDefault();
  const index = options.indexOf(document.activeElement as HTMLButtonElement);
  let next = index;
  if (event.key === "ArrowDown")
    next = index < 0 ? 0 : (index + 1) % options.length;
  if (event.key === "ArrowUp")
    next = index <= 0 ? options.length - 1 : index - 1;
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = options.length - 1;
  options[next]?.focus();
}

function activePanelOf(
  openPanel: OpenPanel,
  showReasoning: boolean,
): OpenPanel {
  if (openPanel === "reasoning" && showReasoning) return "reasoning";
  if (openPanel === "model") return "model";
  return null;
}

function triggerLabelOf(current: Current, loading: boolean): string {
  if (current) return current.modelName;
  return loading ? "加载模型…" : "选择模型";
}

function panelMessageOf(input: {
  panelError: string;
  loadError: string;
  current: Current;
  loadErrorFromData: string | undefined;
  hasGroups: boolean;
}): string {
  const { panelError, loadError, current, loadErrorFromData, hasGroups } =
    input;
  if (panelError) return panelError;
  if (loadError) return loadError;
  if (current?.error) return current.error;
  if (loadErrorFromData) return loadErrorFromData;
  if (hasGroups) return "";
  if (current?.kind === "legacy") {
    return "现在用的是旧环境变量配置（DeepSeek）。在「配置 → 模型」添加模型后，这里才能切换。";
  }
  if (current?.kind === "mock") {
    return "离线教学模式（MOCK_MODE）不显示外部模型；关闭后可用这里。";
  }
  return "还没有可用模型。去「配置 → 模型」添加并配置 API key。";
}

function formatContext(value: number): string {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
