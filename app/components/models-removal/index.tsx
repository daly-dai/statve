"use client";

// ============================================================
// models-removal —— 删除模型 / 供应商的统一流程（C158）
// ============================================================
// 点击删除 → 先 GET 使用情况（只读）→
//   · 有会话正在运行：不弹框，只用 ui/message 提示；
//   · 否则用确认弹框：文案来自 app/lib/model-removal-copy（不含数量 / 标题）；
//   · 点「确认删除」才真正调用调用方给的 onConfirm（带 confirmed: true）。
// 模型行删除与编辑弹框里的删模型共用这一套；测试连接用的旧 toast 不动。
// ============================================================

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/app/components/ui/button";
import { Modal } from "@/app/components/ui/modal";
import { message } from "@/app/components/ui/message";
import { buildModelRemovalCopy } from "@/app/lib/model-removal-copy";
import {
  getModelUsage,
  ModelsRequestError,
  type ModelUsageResult,
} from "@/app/services/models";
import type { ConfiguredEntryDto, ModelRef } from "@/app/services/models/types";
import styles from "./index.module.css";

/** 运行中阻止的固定话（与后端 model-removal 一致） */
export const MODEL_RUNNING_IN_USE_MESSAGE =
  "有会话正在运行并使用它，请等这些会话结束后再试。";

export type RemovalTarget =
  | {
      kind: "model";
      provider: string;
      providerName: string;
      modelId: string;
      modelName: string;
    }
  | {
      kind: "provider";
      provider: string;
      providerName: string;
    };

type Prompt = {
  target: RemovalTarget;
  /** 使用情况还没回来时是 null：弹框先出来，文案先显示基础版 */
  usage: ModelUsageResult | null;
  checking: boolean;
  checkError?: string;
  action?: () => Promise<void>;
};

/** 把默认模型的新指向拼成「厂商 / 模型」给确认框用 */
export function defaultModelLabelOf(
  configured: readonly ConfiguredEntryDto[],
  ref: ModelRef,
): string {
  const entry = configured.find((item) => item.provider === ref.provider);
  const model = entry?.models.find((item) => item.id === ref.model);
  return `${entry?.name ?? ref.provider} / ${model?.name || ref.model}`;
}

export function useModelRemoval(input: {
  /** 确认后真正执行删除 / 保存；抛错由这里接住（运行中 → message，其余留在弹框里） */
  onConfirm?: (target: RemovalTarget) => Promise<void>;
  defaultModelLabelOf: (ref: ModelRef) => string;
}): {
  /** action 给定时，确认后执行它；否则执行 hook 级 onConfirm */
  request: (
    target: RemovalTarget,
    action?: () => Promise<void>,
  ) => Promise<void>;
  dialog: ReactNode;
  busy: boolean;
} {
  const onConfirmRef = useRef(input.onConfirm);
  useEffect(() => {
    onConfirmRef.current = input.onConfirm;
  });

  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestingRef = useRef(0);
  const confirmingRef = useRef(false);
  const seqRef = useRef(0);

  const request = useCallback(
    async (target: RemovalTarget, action?: () => Promise<void>) => {
      if (requestingRef.current !== 0 || confirmingRef.current) return;
      const seq = ++seqRef.current;
      requestingRef.current = seq;
      setError("");
      // 先弹框：别让「查谁在用」的请求拖住弹框出现
      setPrompt({
        target,
        usage: null,
        checking: true,
        ...(action ? { action } : {}),
      });
      try {
        const usage = await getModelUsage(
          target.kind === "model"
            ? { provider: target.provider, models: [target.modelId] }
            : { provider: target.provider },
        );
        if (seq !== seqRef.current) return;
        if (usage.running.length > 0) {
          setPrompt(null);
          message.error(`暂时不能删除：${MODEL_RUNNING_IN_USE_MESSAGE}`);
          return;
        }
        setPrompt((previous) =>
          previous && previous.target === target
            ? { ...previous, usage, checking: false }
            : previous,
        );
      } catch (err) {
        if (seq !== seqRef.current) return;
        setPrompt((previous) =>
          previous && previous.target === target
            ? {
                ...previous,
                checking: false,
                checkError: `检查使用情况失败：${messageOf(err)}`,
              }
            : previous,
        );
      } finally {
        if (requestingRef.current === seq) requestingRef.current = 0;
      }
    },
    [],
  );

  function closePrompt(): void {
    if (busy) return;
    // 让还在飞的使用情况请求失效；用户取消后它不该再改界面或弹 message
    seqRef.current += 1;
    requestingRef.current = 0;
    setPrompt(null);
    setError("");
  }

  async function confirm(): Promise<void> {
    if (
      !prompt ||
      prompt.checking ||
      prompt.checkError ||
      confirmingRef.current
    )
      return;
    const target = prompt.target;
    const fallback = onConfirmRef.current;
    const action =
      prompt.action ?? (fallback ? () => fallback(target) : undefined);
    if (!action) {
      setPrompt(null);
      return;
    }
    confirmingRef.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      setPrompt(null);
    } catch (err) {
      if (
        err instanceof ModelsRequestError &&
        err.code === "model_in_use_running"
      ) {
        setPrompt(null);
        message.error(`暂时不能删除：${MODEL_RUNNING_IN_USE_MESSAGE}`);
      } else {
        setError(messageOf(err));
      }
    } finally {
      confirmingRef.current = false;
      setBusy(false);
    }
  }

  const defaultTo = prompt?.usage?.defaultModelChange?.to;
  const copy = prompt
    ? buildModelRemovalCopy({
        target: prompt.target,
        hasHistory: (prompt.usage?.idle.length ?? 0) > 0,
        ...(defaultTo
          ? { defaultModelLabel: input.defaultModelLabelOf(defaultTo) }
          : {}),
      })
    : null;

  const dialog =
    prompt && copy ? (
      <Modal
        open
        onClose={closePrompt}
        size="confirm"
        zIndex={50}
        title={copy.title}
        footer={
          <div className={styles.footer}>
            <Button variant="default" disabled={busy} onClick={closePrompt}>
              取消
            </Button>
            <Button
              variant="primary"
              danger
              loading={busy || prompt.checking}
              disabled={Boolean(prompt.checkError)}
              onClick={() => void confirm()}
            >
              {confirmLabelOf(busy, prompt.checking)}
            </Button>
          </div>
        }
      >
        {copy.paragraphs.map((paragraph) => (
          <p key={paragraph} className={styles.copy}>
            {paragraph}
          </p>
        ))}
        {error || prompt.checkError ? (
          <p className={styles.error} role="alert">
            {error || prompt.checkError}
          </p>
        ) : null}
      </Modal>
    ) : null;

  return { request, dialog, busy: busy || Boolean(prompt?.checking) };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function confirmLabelOf(busy: boolean, checking: boolean): string {
  if (busy) return "删除中…";
  if (checking) return "检查中…";
  return "确认删除";
}
