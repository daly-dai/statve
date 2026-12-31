"use client";

// ============================================================
// models-pane —— 配置弹框的「模型」页（C25）
// ============================================================
// 页面只列已配置；添加 / 编辑走单独的 AddModelDialog。
// 每次进入重新 GET（视图不缓存）；写完重新读；数量与默认模型跟着更新。
// 删除模型 / 供应商统一走 models-removal（先查谁在用，再确认；运行中只用 message）。
// ============================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { message } from "@/app/components/ui/message";
import {
  BracesIcon,
  ChevronRightIcon,
  SparklesIcon,
  TrashIcon,
} from "@/app/components/ui/icons";
import { Select } from "@/app/components/ui/select";
import { AddModelDialog } from "../models-add-dialog";
import { defaultModelLabelOf, useModelRemoval } from "../models-removal";
import {
  deleteModel,
  deleteModelProvider,
  getModelsConfig,
  setDefaultModel,
} from "@/app/services/models";
import type {
  ConfiguredEntryDto,
  ModelSnapshot,
  ModelsConfigDto,
} from "@/app/services/models/types";
import styles from "./models-pane.module.css";

const LAST_MODEL_HINT = "只剩 1 个模型，不能单独删除；要清掉请删除整个供应商。";

// eslint-disable-next-line complexity -- 配置页要统一处理加载/错误/空态、默认模型、折叠与删除；状态都在本组件内，拆成多层 props 反而更难读
export function ModelsPane({ onChanged }: { onChanged?: () => void } = {}) {
  const [data, setData] = useState<ModelsConfigDto | null>(null);
  const [loading, setLoading] = useState(true);
  // 加载失败是“页面状态”，留在原地；一次操作失败（如改默认模型）走 message（C167）
  const [loadError, setLoadError] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  /** 单模型默认展开；这里只记用户主动收起的（多模型仍用 expandedKeys 记展开） */
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(new Set());
  const [rowMenuKey, setRowMenuKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<
    | { mode: "add"; target?: ConfiguredEntryDto }
    | { mode: "edit"; entry: ConfiguredEntryDto }
    | null
  >(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getModelsConfig());
      setLoadError("");
    } catch (err) {
      setLoadError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开页面必须发 GET，loading/data 只能由这次请求驱动（同《AGENTS》里 C46 的既有成因）
    void load();
  }, [load]);

  // 供应商 ⋯ 菜单：点菜单 / 触发器以外的地方、按 Esc 都收起
  useEffect(() => {
    if (!rowMenuKey) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-model-menu]")) {
        return;
      }
      setRowMenuKey(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRowMenuKey(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [rowMenuKey]);

  const {
    request: requestRemoval,
    dialog: removalDialog,
    busy: removalBusy,
  } = useModelRemoval({
    defaultModelLabelOf: (ref) =>
      defaultModelLabelOf(data?.configured ?? [], ref),
    onConfirm: async (target) => {
      if (target.kind === "model") {
        await deleteModel({
          provider: target.provider,
          modelId: target.modelId,
          confirmed: true,
        });
      } else {
        await deleteModelProvider({
          provider: target.provider,
          confirmed: true,
        });
      }
      setRowMenuKey(null);
      await load();
      onChanged?.();
    },
  });

  const totalModels = useMemo(
    () =>
      data?.configured.reduce((sum, entry) => sum + entry.models.length, 0) ??
      0,
    [data],
  );
  const defaultModelOptions = useMemo(
    () =>
      (data?.configured ?? []).map((entry) => ({
        label: entry.name,
        options: entry.models.map((model) => ({
          label: `${entry.name} / ${model.name || model.id}`,
          value: `${entry.key}::${model.id}`,
        })),
      })),
    [data?.configured],
  );

  async function changeDefault(value: string): Promise<void> {
    const index = value.indexOf("::");
    if (index < 0) return;
    const provider = value.slice(0, index);
    const model = value.slice(index + 2);
    setBusy(true);
    try {
      await setDefaultModel({ ref: { provider, model } });
      await load();
      onChanged?.();
    } catch (err) {
      message.error(`设置默认模型失败：${messageOf(err)}`);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return <div className={styles.loading}>读取模型配置中…</div>;
  }

  return (
    <section className={styles.pane} aria-label="模型">
      <div className={styles.head}>
        <div className={styles.headCopy}>
          <h3 className={styles.title}>模型</h3>
          <p className={styles.hint}>
            使用自有 API Key 管理模型。下面只列已经配置好的厂商和勾选过的模型；
            每个会话记住自己的选择，保存后下一条消息生效。
          </p>
        </div>
        <Button
          variant="primary"
          onClick={() => setDialog({ mode: "add" })}
          disabled={busy || removalBusy}
        >
          ＋ 添加模型
        </Button>
      </div>

      {loadError ? (
        <div className={styles.error} role="alert">
          {loadError}
        </div>
      ) : null}
      {data?.mockMode ? (
        <div className={styles.note}>
          当前是离线教学模式（MOCK_MODE=true），外部模型不会进入会话；下面保存的配置在关闭
          MOCK 后生效。
        </div>
      ) : null}

      <div className={styles.scroll}>
        <div className={styles.defaultBox}>
          <div className={styles.defaultCopy}>
            <div className={styles.defaultLabel}>默认模型</div>
            <div className={styles.defaultDesc}>
              没选过模型的会话用这一个；已经选过的会话不会跟着变。
            </div>
          </div>
          <div className={styles.defaultSelect}>
            <Select
              size="small"
              aria-label="默认模型"
              placeholder="未设置默认模型"
              disabled={busy || !data || data.configured.length === 0}
              value={
                data?.defaultModel
                  ? `${data.defaultModel.provider}::${data.defaultModel.model}`
                  : null
              }
              options={defaultModelOptions}
              onChange={(value) => {
                if (typeof value === "string") void changeDefault(value);
              }}
            />
          </div>
        </div>

        <div className={styles.sectionHead}>
          <div>
            <div className={styles.sectionTitle}>
              已配置
              <span className={styles.count}>
                {data?.configured.length ?? 0} 家 · {totalModels} 个模型
              </span>
            </div>
            <div className={styles.sectionSub}>
              这些模型会出现在输入框的模型选择器里。点厂商名展开或收起（单模型默认展开）。
              点行末 ⋯ 编辑、新增或删除供应商；模型行可直接删。
            </div>
          </div>
        </div>

        <div className={styles.list}>
          {data && data.configured.length === 0 ? (
            <div className={styles.empty}>
              <b>还没有已配置的模型</b>
              点右上角「＋ 添加模型」；内置厂商填 API key
              后验证获取，自定义厂商用 OpenAI 兼容端点手填。
            </div>
          ) : null}
          {(data?.configured ?? []).map((entry) => (
            <ConfiguredRow
              key={entry.key}
              entry={entry}
              expanded={
                entry.models.length > 1
                  ? expandedKeys.has(entry.key)
                  : !collapsedKeys.has(entry.key)
              }
              menuOpen={rowMenuKey === entry.key}
              busy={busy || removalBusy}
              onToggle={() => {
                if (entry.models.length > 1) {
                  setExpandedKeys((previous) => {
                    const next = new Set(previous);
                    if (next.has(entry.key)) next.delete(entry.key);
                    else next.add(entry.key);
                    return next;
                  });
                  return;
                }
                setCollapsedKeys((previous) => {
                  const next = new Set(previous);
                  if (next.has(entry.key)) next.delete(entry.key);
                  else next.add(entry.key);
                  return next;
                });
              }}
              onMenu={() => {
                setRowMenuKey((current) =>
                  current === entry.key ? null : entry.key,
                );
              }}
              onEdit={() => {
                setRowMenuKey(null);
                setDialog({ mode: "edit", entry });
              }}
              onAdd={() => {
                setRowMenuKey(null);
                setDialog({ mode: "add", target: entry });
              }}
              onAskDelete={() => {
                setRowMenuKey(null);
                void requestRemoval({
                  kind: "provider",
                  provider: entry.provider,
                  providerName: entry.name,
                });
              }}
              onDeleteModel={(model) => {
                setRowMenuKey(null);
                void requestRemoval({
                  kind: "model",
                  provider: entry.provider,
                  providerName: entry.name,
                  modelId: model.id,
                  modelName: model.name || model.id,
                });
              }}
            />
          ))}
        </div>
      </div>

      {dialog ? (
        <AddModelDialog
          brands={data?.brands ?? []}
          configured={data?.configured ?? []}
          editing={dialog.mode === "edit" ? dialog.entry : null}
          addingTo={dialog.mode === "add" ? (dialog.target ?? null) : null}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void load();
            onChanged?.();
          }}
        />
      ) : null}
      {removalDialog}
    </section>
  );
}

function ConfiguredRow(props: {
  entry: ConfiguredEntryDto;
  expanded: boolean;
  menuOpen: boolean;
  busy: boolean;
  onToggle: () => void;
  onMenu: () => void;
  onEdit: () => void;
  onAdd: () => void;
  onAskDelete: () => void;
  onDeleteModel: (model: ModelSnapshot) => void;
}) {
  const {
    entry,
    expanded,
    menuOpen,
    busy,
    onToggle,
    onMenu,
    onEdit,
    onAdd,
    onAskDelete,
    onDeleteModel,
  } = props;
  const collapsible = entry.models.length > 0;
  const showModels = !collapsible || expanded;
  const lastOne = entry.models.length <= 1;
  const Icon = entry.kind === "custom" ? BracesIcon : SparklesIcon;
  return (
    <div className={styles.item}>
      <div className={styles.row}>
        {collapsible ? (
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={expanded}
            onClick={onToggle}
          >
            <ChevronRightIcon
              size={12}
              className={expanded ? styles.caretOpen : styles.caret}
            />
            <span className={styles.glyph} aria-hidden="true">
              <Icon size={16} />
            </span>
            <span className={styles.main}>
              <span className={styles.name}>{entry.name}</span>
              <span className={styles.sub}>
                {entry.kind === "custom" ? "自定义 · OpenAI 兼容" : "内置"}
                {!entry.available
                  ? ` · 当前不可用：${entry.unavailableReason ?? "原因未知"}`
                  : ""}
              </span>
            </span>
            <span className={styles.modelCount}>
              {entry.models.length} 个模型
            </span>
          </button>
        ) : (
          <div className={styles.toggleStatic}>
            <span className={styles.caretSpace} />
            <span className={styles.glyph} aria-hidden="true">
              <Icon size={16} />
            </span>
            <span className={styles.main}>
              <span className={styles.name}>{entry.name}</span>
              <span className={styles.sub}>
                {entry.kind === "custom" ? "自定义 · OpenAI 兼容" : "内置"}
                {!entry.available
                  ? ` · 当前不可用：${entry.unavailableReason ?? "原因未知"}`
                  : ""}
              </span>
            </span>
            <span className={styles.modelCount}>
              {entry.models.length} 个模型
            </span>
          </div>
        )}
        <button
          type="button"
          className={styles.more}
          data-model-menu
          aria-label={`「${entry.name}」的更多操作`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={onMenu}
        >
          ⋯
        </button>
        {menuOpen ? (
          <div className={styles.menu} role="menu" data-model-menu>
            <button type="button" role="menuitem" onClick={onEdit}>
              编辑
            </button>
            <button type="button" role="menuitem" onClick={onAdd}>
              新增
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.danger}
              onClick={onAskDelete}
            >
              删除
            </button>
          </div>
        ) : null}
      </div>
      {showModels ? (
        <div className={styles.models}>
          {entry.models.map((model) => (
            <div key={model.id} className={styles.modelRow}>
              <span className={styles.modelName} title={model.name || model.id}>
                {model.name || model.id}
              </span>
              <span
                className={styles.modelMeta}
                title={`${model.id} · ${formatContext(model.contextWindow)} · 最大输出 ${formatContext(model.maxTokens)}`}
              >
                {model.id} · {formatContext(model.contextWindow)} · 最大输出{" "}
                {formatContext(model.maxTokens)}
              </span>
              <button
                type="button"
                className={styles.modelDelete}
                aria-label={`删除模型「${model.name || model.id}」`}
                title={lastOne ? LAST_MODEL_HINT : "删除模型"}
                disabled={lastOne || busy}
                onClick={() => onDeleteModel(model)}
              >
                <TrashIcon size={14} />
              </button>
            </div>
          ))}
          {lastOne ? (
            <p className={styles.lastHint}>{LAST_MODEL_HINT}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatContext(value: number): string {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
