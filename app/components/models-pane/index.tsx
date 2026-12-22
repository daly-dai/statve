"use client";

// ============================================================
// models-pane —— 配置弹框的「模型」页（C25）
// ============================================================
// 页面只列已配置；添加 / 编辑走单独的 AddModelDialog。
// 每次进入重新 GET（视图不缓存）；写完重新读；数量与默认模型跟着更新。
// ============================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BracesIcon,
  ChevronRightIcon,
  SparklesIcon,
} from "@/app/components/ui/icons";
import { AddModelDialog } from "../models-add-dialog";
import {
  deleteModelProvider,
  getModelsConfig,
  setDefaultModel,
} from "@/app/services/models";
import type {
  ConfiguredEntryDto,
  ModelsConfigDto,
} from "@/app/services/models/types";
import styles from "./models-pane.module.css";

// eslint-disable-next-line complexity -- 配置页要统一处理加载/错误/空态、默认模型、折叠与删除确认；状态都在本组件内，拆成多层 props 反而更难读
export function ModelsPane({ onChanged }: { onChanged?: () => void } = {}) {
  const [data, setData] = useState<ModelsConfigDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [rowMenuKey, setRowMenuKey] = useState<string | null>(null);
  const [deleteKey, setDeleteKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<
    { mode: "add" } | { mode: "edit"; entry: ConfiguredEntryDto } | null
  >(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getModelsConfig());
      setError("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开页面必须发 GET，loading/data 只能由这次请求驱动（同《AGENTS》里 C46 的既有成因）
    void load();
  }, [load]);

  const totalModels = useMemo(
    () =>
      data?.configured.reduce((sum, entry) => sum + entry.models.length, 0) ??
      0,
    [data],
  );

  async function changeDefault(value: string): Promise<void> {
    const index = value.indexOf("::");
    if (index < 0) return;
    const provider = value.slice(0, index);
    const model = value.slice(index + 2);
    setBusy(true);
    setError("");
    try {
      await setDefaultModel({ ref: { provider, model } });
      await load();
      onChanged?.();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete(entry: ConfiguredEntryDto): Promise<void> {
    setBusy(true);
    setError("");
    try {
      await deleteModelProvider({ provider: entry.provider });
      setDeleteKey(null);
      setRowMenuKey(null);
      await load();
      onChanged?.();
    } catch (err) {
      setError(messageOf(err));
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
        <button
          type="button"
          className={styles.addButton}
          onClick={() => setDialog({ mode: "add" })}
          disabled={busy}
        >
          ＋ 添加模型
        </button>
      </div>

      {error ? (
        <div className={styles.error} role="alert">
          {error}
        </div>
      ) : null}
      {data?.mockMode ? (
        <div className={styles.note}>
          当前是离线教学模式（MOCK_MODE=true），外部模型不会进入会话；下面保存的配置在关闭
          MOCK 后生效。
        </div>
      ) : null}

      <div className={styles.scroll}>
        {data?.legacy ? (
          <div className={styles.note}>
            现在还在用旧的环境变量配置（DeepSeek）。添加第一个模型后，会话默认改走这里的配置。
          </div>
        ) : null}

        <div className={styles.defaultBox}>
          <div className={styles.defaultCopy}>
            <div className={styles.defaultLabel}>默认模型</div>
            <div className={styles.defaultDesc}>
              没选过模型的会话用这一个；已经选过的会话不会跟着变。
            </div>
          </div>
          <select
            className={styles.defaultSelect}
            aria-label="默认模型"
            disabled={busy || !data || data.configured.length === 0}
            value={
              data?.defaultModel
                ? `${data.defaultModel.provider}::${data.defaultModel.model}`
                : ""
            }
            onChange={(event) => void changeDefault(event.target.value)}
          >
            {!data?.defaultModel ? (
              <option value="">未设置默认模型</option>
            ) : null}
            {(data?.configured ?? []).map((entry) => (
              <optgroup key={entry.key} label={entry.name}>
                {entry.models.map((model) => (
                  <option
                    key={`${entry.key}::${model.id}`}
                    value={`${entry.key}::${model.id}`}
                  >
                    {entry.name} / {model.name || model.id}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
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
              这些模型会出现在输入框的模型选择器里。多模型的点厂商名展开；单模型直接列出。
              点行末 ⋯ 编辑或删除。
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
              expanded={expandedKeys.has(entry.key)}
              menuOpen={rowMenuKey === entry.key}
              confirming={deleteKey === entry.key}
              busy={busy}
              onToggle={() =>
                setExpandedKeys((previous) => {
                  const next = new Set(previous);
                  if (next.has(entry.key)) next.delete(entry.key);
                  else next.add(entry.key);
                  return next;
                })
              }
              onMenu={() => {
                setRowMenuKey((current) =>
                  current === entry.key ? null : entry.key,
                );
                setDeleteKey(null);
              }}
              onEdit={() => {
                setRowMenuKey(null);
                setDialog({ mode: "edit", entry });
              }}
              onAskDelete={() => {
                setRowMenuKey(null);
                setDeleteKey(entry.key);
              }}
              onCancelDelete={() => setDeleteKey(null)}
              onConfirmDelete={() => void confirmDelete(entry)}
            />
          ))}
        </div>

        <div className={styles.note}>
          <b>说明</b>
          ：一行是一个厂商入口，下面只显示你勾选过的模型。内置厂商通过「验证并获取模型」从接口拿列表后勾选；自定义厂商手填。密钥只存在本机，页面不会读回。
        </div>
      </div>

      <div className={styles.foot}>
        内置厂商在点「验证并获取模型」时才向厂商请求最新列表；不做后台定时刷新。
        <b>密钥只在本机</b>，页面不会读回原文。
      </div>

      {dialog ? (
        <AddModelDialog
          brands={data?.brands ?? []}
          configured={data?.configured ?? []}
          editing={dialog.mode === "edit" ? dialog.entry : null}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void load();
            onChanged?.();
          }}
        />
      ) : null}
    </section>
  );
}

function ConfiguredRow(props: {
  entry: ConfiguredEntryDto;
  expanded: boolean;
  menuOpen: boolean;
  confirming: boolean;
  busy: boolean;
  onToggle: () => void;
  onMenu: () => void;
  onEdit: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const {
    entry,
    expanded,
    menuOpen,
    confirming,
    busy,
    onToggle,
    onMenu,
    onEdit,
    onAskDelete,
    onCancelDelete,
    onConfirmDelete,
  } = props;
  const collapsible = entry.models.length > 1;
  const showModels = !collapsible || expanded;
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
          aria-label={`「${entry.name}」的更多操作`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={onMenu}
        >
          ⋯
        </button>
        {menuOpen ? (
          <div className={styles.menu} role="menu">
            <button type="button" role="menuitem" onClick={onEdit}>
              编辑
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
              <span className={styles.modelName}>{model.name || model.id}</span>
              <span className={styles.modelMeta}>
                {model.id} · {formatContext(model.contextWindow)} · 最大输出{" "}
                {formatContext(model.maxTokens)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {confirming ? (
        <div className={styles.confirm}>
          <span className={styles.confirmCopy}>
            删除「{entry.name}
            」？会清除它已保存的密钥，使用这些模型的会话会提示不可用，需要重新选择。
          </span>
          <button
            type="button"
            className={styles.smallButton}
            onClick={onCancelDelete}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="button"
            className={`${styles.smallButton} ${styles.danger}`}
            onClick={onConfirmDelete}
            disabled={busy}
          >
            删除
          </button>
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
