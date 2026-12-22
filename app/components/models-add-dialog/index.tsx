"use client";

// ============================================================
// models-add-dialog —— 「添加模型」二级弹框（C25）
// ============================================================
// 内置厂商：填 key → 验证并获取模型（只在此刻请求厂商）→ 只勾本次要加的。
// 自定义厂商：始终手填，没有验证按钮。编辑已有项：内置只换 key；自定义可改全表。
// 弹框壳由 ui/modal 提供；本文件只管表单与请求状态。
// ============================================================

import { useMemo, useState, type FormEvent } from "react";
import { Modal } from "@/app/components/ui/modal";
import { ChevronDownIcon } from "@/app/components/ui/icons";
import type {
  BuiltinBrandDto,
  ConfiguredEntryDto,
  ListedModel,
  ModelSnapshot,
} from "@/app/services/models/types";
import {
  saveBuiltin,
  saveCustomProvider,
  updateBuiltinKey,
  verifyProvider,
} from "@/app/services/models";
import { BuiltinFields } from "./builtin-fields";
import { CustomFields } from "./custom-fields";
import type { DraftModel } from "./shared";
import styles from "./models-add-dialog.module.css";

const BAILIAN = {
  name: "阿里云百炼（通义千问）",
  baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
};

function initialBrandKeyOf(editing: ConfiguredEntryDto | null): string {
  if (!editing) return "";
  if (editing.kind === "custom") return "custom";
  return editing.brandKey ?? editing.provider;
}

function initialCustomDraftsOf(
  editing: ConfiguredEntryDto | null,
): DraftModel[] {
  if (editing?.kind === "custom" && editing.models.length > 0) {
    return editing.models.map((model) => ({
      id: model.id,
      name: model.name === model.id ? "" : model.name,
      contextWindow: String(model.contextWindow),
      maxTokens: String(model.maxTokens),
    }));
  }
  return [{ id: "", name: "", contextWindow: "", maxTokens: "" }];
}

function initialPresetOf(
  editing: ConfiguredEntryDto | null,
): "bailian" | "blank" {
  if (editing?.kind !== "custom") return "blank";
  return /百炼|dashscope/i.test(`${editing.name} ${editing.baseUrl ?? ""}`)
    ? "bailian"
    : "blank";
}

function saveDisabledOf(input: {
  saving: boolean;
  editingBuiltin: boolean;
  custom: boolean;
  apiKey: string;
  addBuiltinSaveDisabled: boolean;
}): boolean {
  if (input.saving) return true;
  if (input.editingBuiltin) return !input.apiKey.trim();
  if (input.custom) return false;
  return input.addBuiltinSaveDisabled;
}

// eslint-disable-next-line complexity -- 一个弹框同时管内置/自定义/编辑三种互斥形态；子表单已拆到同目录文件，分支主要是显隐切换
export function AddModelDialog({
  brands,
  configured,
  editing,
  onClose,
  onSaved,
}: {
  brands: BuiltinBrandDto[];
  configured: ConfiguredEntryDto[];
  editing: ConfiguredEntryDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initialBrandKey = initialBrandKeyOf(editing);
  const [brandKey, setBrandKey] = useState(initialBrandKey);
  const [providerId, setProviderId] = useState(() => {
    if (editing?.kind === "builtin") return editing.provider;
    const initialBrand = brands.find((item) => item.key === initialBrandKey);
    if (initialBrand && !initialBrand.custom) {
      return initialBrand.options[0]?.provider ?? "";
    }
    return "";
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState<ListedModel[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [customName, setCustomName] = useState(
    editing?.kind === "custom" ? editing.name : "",
  );
  const [customUrl, setCustomUrl] = useState(
    editing?.kind === "custom" ? (editing.baseUrl ?? "") : "",
  );
  const [preset, setPreset] = useState<"bailian" | "blank">(
    initialPresetOf(editing),
  );
  const [drafts, setDrafts] = useState<DraftModel[]>(
    initialCustomDraftsOf(editing),
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const brand = useMemo(
    () => brands.find((item) => item.key === brandKey),
    [brands, brandKey],
  );
  const isCustom = brand?.custom === true;
  const editingBuiltin = editing?.kind === "builtin";
  const editingCustom = editing?.kind === "custom";
  const existingEntry = useMemo(() => {
    if (!brandKey || isCustom) return undefined;
    return configured.find(
      (entry) =>
        entry.kind === "builtin" &&
        entry.provider === (providerId || brand?.options[0]?.provider),
    );
  }, [brandKey, isCustom, providerId, brand, configured]);

  function chooseBrand(nextKey: string): void {
    const nextBrand = brands.find((item) => item.key === nextKey);
    setBrandKey(nextKey);
    setProviderId(
      nextBrand && !nextBrand.custom
        ? (nextBrand.options[0]?.provider ?? "")
        : "",
    );
    setMenuOpen(false);
    setApiKey("");
    setVerified(null);
    setSelectedIds(new Set());
    setError("");
    if (nextBrand?.custom) {
      setPreset("blank");
      setCustomName("");
      setCustomUrl("");
      setDrafts([{ id: "", name: "", contextWindow: "", maxTokens: "" }]);
    }
  }

  function changeProvider(nextProvider: string): void {
    setProviderId(nextProvider);
    setVerified(null);
    setSelectedIds(new Set());
    setError("");
  }

  async function runVerify(): Promise<void> {
    if (!providerId) return;
    setError("");
    setVerifying(true);
    setVerified(null);
    setSelectedIds(new Set());
    try {
      const models = await verifyProvider({
        provider: providerId,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setVerified(models);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setVerifying(false);
    }
  }

  function toggleModel(id: string): void {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submit(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    if (saving) return;
    setError("");
    if (editingBuiltin && editing) {
      if (!apiKey.trim()) {
        setError("请输入新的 API key。");
        return;
      }
      setSaving(true);
      try {
        await updateBuiltinKey({
          provider: editing.provider,
          apiKey: apiKey.trim(),
        });
        onSaved();
      } catch (err) {
        setError(messageOf(err));
      } finally {
        setSaving(false);
      }
      return;
    }
    if (isCustom || editingCustom) {
      await submitCustom();
      return;
    }
    if (!providerId || !verified || selectedIds.size === 0) return;
    setSaving(true);
    try {
      await saveBuiltin({
        provider: providerId,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        modelIds: [...selectedIds],
      });
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  async function submitCustom(): Promise<void> {
    if (!customName.trim()) {
      setError("请填写显示名。");
      return;
    }
    if (!customUrl.trim()) {
      setError("请填写 Base URL。");
      return;
    }
    if (drafts.length === 0) {
      setError("至少填一个模型。");
      return;
    }
    const models: ModelSnapshot[] = [];
    for (const draft of drafts) {
      const id = draft.id.trim();
      if (!id) {
        setError("模型 id 不能为空。");
        return;
      }
      if (models.some((model) => model.id === id)) {
        setError(`模型 id 重复：${id}`);
        return;
      }
      const contextWindow = positive(draft.contextWindow);
      const maxTokens = positive(draft.maxTokens);
      if (!contextWindow) {
        setError(`「${id}」的上下文窗口必须是正整数。`);
        return;
      }
      if (!maxTokens) {
        setError(`「${id}」的最大输出必须是正整数。`);
        return;
      }
      models.push({
        id,
        name: draft.name.trim() || id,
        contextWindow,
        maxTokens,
      });
    }
    setSaving(true);
    try {
      await saveCustomProvider({
        ...(editingCustom && editing ? { id: editing.provider } : {}),
        name: customName.trim(),
        baseUrl: customUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        models,
      });
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  const existingIds = new Set(
    existingEntry?.models.map((model) => model.id) ?? [],
  );
  const addBuiltinSaveDisabled =
    saving || verifying || !verified || selectedIds.size === 0;
  const saveDisabled = saveDisabledOf({
    saving,
    editingBuiltin: Boolean(editingBuiltin),
    custom: isCustom || editingCustom,
    apiKey,
    addBuiltinSaveDisabled,
  });
  const footerVisible = Boolean(editing || brand);
  const emptyBrand = !brand && !editing;

  return (
    <Modal
      onClose={onClose}
      size="form"
      zIndex={45}
      title={editing ? "编辑模型" : "添加模型"}
      footer={
        footerVisible ? (
          <form
            className={styles.foot}
            onSubmit={(event) => void submit(event)}
          >
            <span className={styles.error} role="alert">
              {error}
            </span>
            <button
              type="button"
              className={styles.button}
              onClick={onClose}
              disabled={saving}
            >
              取消
            </button>
            <button
              type="submit"
              className={`${styles.button} ${styles.primary}`}
              disabled={saveDisabled}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </form>
        ) : undefined
      }
    >
      <form className={styles.form} onSubmit={(event) => void submit(event)}>
        <div className={styles.label}>供应商</div>
        {editing ? (
          <div className={styles.providerStatic}>
            {brand?.label ?? editing?.name}
          </div>
        ) : (
          <div className={styles.providerWrap}>
            <button
              type="button"
              className={styles.providerTrigger}
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
            >
              <span className={styles.brandGlyph} aria-hidden="true">
                {brand?.icon ?? "?"}
              </span>
              <span className={styles.providerName}>
                {brand?.label ?? "选择供应商"}
              </span>
              <ChevronDownIcon size={12} />
            </button>
            {menuOpen ? (
              <div
                className={styles.providerMenu}
                role="listbox"
                aria-label="供应商"
              >
                {brands.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="option"
                    aria-selected={brandKey === item.key}
                    className={styles.menuItem}
                    onClick={() => chooseBrand(item.key)}
                  >
                    <span className={styles.brandGlyph} aria-hidden="true">
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                    {item.hint ? (
                      <span className={styles.menuHint}>{item.hint}</span>
                    ) : null}
                    {brandKey === item.key ? (
                      <span className={styles.menuCheck}>✓</span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}

        {emptyBrand ? (
          <div className={styles.placeholder}>
            <b>先选一个供应商</b>
            国内厂商使用 pi-ai 目录里的模型并在这里验证获取；最下面「自定义 →
            OpenAI 兼容」可以接百炼、火山方舟、Ollama 等。
          </div>
        ) : null}

        {brand && !isCustom ? (
          <BuiltinFields
            brand={brand}
            providerId={providerId}
            editing={Boolean(editingBuiltin)}
            editingEntry={editing}
            apiKey={apiKey}
            onApiKey={(value) => {
              setApiKey(value);
              setVerified(null);
              setSelectedIds(new Set());
            }}
            onProvider={changeProvider}
            existingEntry={existingEntry}
            verifying={verifying}
            verified={verified}
            existingIds={existingIds}
            selectedIds={selectedIds}
            onVerify={() => void runVerify()}
            onToggle={toggleModel}
          />
        ) : null}

        {isCustom || editingCustom ? (
          <CustomFields
            editing={Boolean(editingCustom)}
            hasKey={Boolean(editing?.hasKey)}
            preset={preset}
            onPreset={(value) => {
              setPreset(value);
              setCustomName(value === "bailian" ? BAILIAN.name : "");
              setCustomUrl(value === "bailian" ? BAILIAN.baseUrl : "");
            }}
            name={customName}
            onName={setCustomName}
            url={customUrl}
            onUrl={setCustomUrl}
            apiKey={apiKey}
            onApiKey={setApiKey}
            drafts={drafts}
            onDrafts={setDrafts}
          />
        ) : null}
      </form>
    </Modal>
  );
}

function positive(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
