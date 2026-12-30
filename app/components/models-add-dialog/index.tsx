"use client";

// ============================================================
// models-add-dialog —— 「添加模型」二级弹框（C25）
// ============================================================
// 内置厂商：填 key → 验证并获取模型（只在此刻请求厂商）→ 只勾本次要加的。
// 自定义厂商：始终手填，没有验证按钮。编辑已有项：内置可换 key、删一个模型；
// 自定义可改全表，但一次保存最多删一个已存模型（C158）。
// 弹框壳由 ui/modal 提供；本文件只管表单与请求状态。
// ============================================================

import { useMemo, useState, type FormEvent } from "react";
import { Modal } from "@/app/components/ui/modal";
import { Button } from "@/app/components/ui/button";
import type {
  BuiltinBrandDto,
  ConfiguredEntryDto,
  ListedModel,
  ModelSnapshot,
} from "@/app/services/models/types";
import {
  saveBuiltin,
  saveBuiltinEdit,
  saveCustomProvider,
  verifyProvider,
} from "@/app/services/models";
import { defaultModelLabelOf, useModelRemoval } from "../models-removal";
import { BuiltinFields } from "./builtin-fields";
import { CustomFields } from "./custom-fields";
import { ProviderSelect } from "./provider-select";
import {
  BAILIAN,
  initialBrandKeyOf,
  initialCustomDraftsOf,
  initialPresetOf,
  initialProviderIdOf,
  messageOf,
  ONE_AT_A_TIME_HINT,
  positiveInteger,
  removedIdsOf,
  saveDisabledOf,
  type DraftModel,
} from "./shared";
import styles from "./models-add-dialog.module.css";

// eslint-disable-next-line complexity -- 一个弹框同时管内置/自定义/编辑三种互斥形态；子表单已拆到同目录文件，分支主要是显隐切换
export function AddModelDialog({
  brands,
  configured,
  editing,
  addingTo = null,
  onClose,
  onSaved,
}: {
  brands: BuiltinBrandDto[];
  configured: ConfiguredEntryDto[];
  editing: ConfiguredEntryDto | null;
  /** 从供应商 ⋯「新增」进来：把该供应商预选好（自定义厂商则直接带原清单 + 一行空白） */
  addingTo?: ConfiguredEntryDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const addingCustom =
    editing === null && addingTo?.kind === "custom" ? addingTo : null;
  const effectiveEditing = editing ?? addingCustom;
  const initialEntry = editing ?? addingTo ?? null;
  const initialBrandKey = initialBrandKeyOf(initialEntry);
  const [brandKey, setBrandKey] = useState(initialBrandKey);
  const [providerId, setProviderId] = useState(() =>
    initialProviderIdOf(initialEntry, brands, initialBrandKey),
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState<ListedModel[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [customName, setCustomName] = useState(
    effectiveEditing?.kind === "custom" ? effectiveEditing.name : "",
  );
  const [customUrl, setCustomUrl] = useState(
    effectiveEditing?.kind === "custom" ? (effectiveEditing.baseUrl ?? "") : "",
  );
  const [preset, setPreset] = useState<"bailian" | "blank">(
    initialPresetOf(effectiveEditing),
  );
  const [drafts, setDrafts] = useState<DraftModel[]>(() => {
    const base = initialCustomDraftsOf(effectiveEditing);
    return addingTo?.kind === "custom"
      ? [...base, { id: "", name: "", contextWindow: "", maxTokens: "" }]
      : base;
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [removedBuiltinIds, setRemovedBuiltinIds] = useState<string[]>([]);

  const brand = useMemo(
    () => brands.find((item) => item.key === brandKey),
    [brands, brandKey],
  );
  const isCustom = brand?.custom === true;
  const editingBuiltin = editing?.kind === "builtin";
  const editingCustom = effectiveEditing?.kind === "custom";
  const existingEntry = useMemo(() => {
    if (!brandKey || isCustom) return undefined;
    return configured.find(
      (entry) =>
        entry.kind === "builtin" &&
        entry.provider === (providerId || brand?.options[0]?.provider),
    );
  }, [brandKey, isCustom, providerId, brand, configured]);
  const {
    request: requestRemoval,
    dialog: removalDialog,
    busy: removalBusy,
  } = useModelRemoval({
    defaultModelLabelOf: (ref) => defaultModelLabelOf(configured, ref),
  });
  const existingCustomIds = useMemo(
    () =>
      new Set(
        editingCustom && effectiveEditing
          ? effectiveEditing.models.map((model) => model.id)
          : [],
      ),
    [editingCustom, effectiveEditing],
  );
  const customRemovedIds = useMemo(
    () =>
      editingCustom && effectiveEditing
        ? removedIdsOf(effectiveEditing.models, drafts)
        : [],
    [editingCustom, effectiveEditing, drafts],
  );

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
    setRemovedBuiltinIds([]);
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

  async function saveBuiltinNow(removeModelId?: string): Promise<void> {
    if (!editing || editing.kind !== "builtin") return;
    setSaving(true);
    try {
      await saveBuiltinEdit({
        provider: editing.provider,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(removeModelId ? { removeModelId, confirmed: true } : {}),
      });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  async function submit(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    if (saving) return;
    setError("");
    if (editingBuiltin && editing) {
      if (!editing.hasKey && !apiKey.trim()) {
        setError("这个厂商还没有可用的 API key：请先填写 API key。");
        return;
      }
      const removedId = removedBuiltinIds[0];
      if (removedId) {
        const removedModel = editing.models.find(
          (model) => model.id === removedId,
        );
        await requestRemoval(
          {
            kind: "model",
            provider: editing.provider,
            providerName: editing.name,
            modelId: removedId,
            modelName: removedModel?.name || removedId,
          },
          () => saveBuiltinNow(removedId),
        );
        return;
      }
      try {
        await saveBuiltinNow();
      } catch (err) {
        setError(messageOf(err));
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

  function validateCustomDrafts(): ModelSnapshot[] | null {
    if (!customName.trim()) {
      setError("请填写显示名。");
      return null;
    }
    if (!customUrl.trim()) {
      setError("请填写 Base URL。");
      return null;
    }
    if (drafts.length === 0) {
      setError("至少填一个模型。");
      return null;
    }
    const models: ModelSnapshot[] = [];
    for (const draft of drafts) {
      const id = draft.id.trim();
      if (!id) {
        setError("模型 id 不能为空。");
        return null;
      }
      if (models.some((model) => model.id === id)) {
        setError(`模型 id 重复：${id}`);
        return null;
      }
      const contextWindow = positiveInteger(draft.contextWindow);
      const maxTokens = positiveInteger(draft.maxTokens);
      if (!contextWindow) {
        setError(`「${id}」的上下文窗口必须是正整数。`);
        return null;
      }
      if (!maxTokens) {
        setError(`「${id}」的最大输出必须是正整数。`);
        return null;
      }
      models.push({
        id,
        name: draft.name.trim() || id,
        contextWindow,
        maxTokens,
      });
    }
    return models;
  }

  async function persistCustom(
    models: ModelSnapshot[],
    confirmedModelId?: string,
  ): Promise<void> {
    setSaving(true);
    try {
      await saveCustomProvider({
        ...(editingCustom && effectiveEditing
          ? { id: effectiveEditing.provider }
          : {}),
        name: customName.trim(),
        baseUrl: customUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        models,
        ...(confirmedModelId ? { confirmed: true } : {}),
      });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  async function submitCustom(): Promise<void> {
    const models = validateCustomDrafts();
    if (!models) return;
    const removedIds =
      editingCustom && effectiveEditing
        ? removedIdsOf(effectiveEditing.models, drafts)
        : [];
    if (removedIds.length > 1) {
      setError(ONE_AT_A_TIME_HINT);
      return;
    }
    if (removedIds.length === 1 && editingCustom && effectiveEditing) {
      const removedId = removedIds[0];
      const removedModel = effectiveEditing.models.find(
        (model) => model.id === removedId,
      );
      await requestRemoval(
        {
          kind: "model",
          provider: effectiveEditing.provider,
          providerName: effectiveEditing.name,
          modelId: removedId,
          modelName: removedModel?.name || removedId,
        },
        () => persistCustom(models, removedId),
      );
      return;
    }
    try {
      await persistCustom(models);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const existingIds = new Set(
    existingEntry?.models.map((model) => model.id) ?? [],
  );
  const addBuiltinSaveDisabled =
    saving || verifying || !verified || selectedIds.size === 0;
  const saveDisabled = saveDisabledOf({
    saving: saving || removalBusy,
    editingBuiltin: Boolean(editingBuiltin),
    editingHasKey: Boolean(effectiveEditing?.hasKey),
    custom: isCustom || editingCustom,
    apiKey,
    addBuiltinSaveDisabled,
  });
  const footerVisible = Boolean(editing || addingTo || brand);
  const emptyBrand = !brand && !effectiveEditing && !addingTo;
  let dialogTitle = "添加模型";
  if (addingTo) dialogTitle = "新增模型";
  else if (editing) dialogTitle = "编辑模型";

  return (
    <>
      <Modal
        onClose={onClose}
        size="form"
        zIndex={45}
        title={dialogTitle}
        footer={
          footerVisible ? (
            <form
              className={styles.foot}
              onSubmit={(event) => void submit(event)}
            >
              <span className={styles.error} role="alert">
                {error}
              </span>
              <Button variant="default" onClick={onClose} disabled={saving}>
                取消
              </Button>
              <Button
                variant="primary"
                type="submit"
                disabled={saveDisabled}
                loading={saving}
              >
                {saving ? "保存中…" : "保存"}
              </Button>
            </form>
          ) : undefined
        }
      >
        <form className={styles.form} onSubmit={(event) => void submit(event)}>
          <div className={styles.label}>供应商</div>
          <ProviderSelect
            editing={effectiveEditing}
            brand={brand}
            brands={brands}
            brandKey={brandKey}
            menuOpen={menuOpen}
            onToggleMenu={() => setMenuOpen((value) => !value)}
            onChoose={chooseBrand}
          />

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
              removedIds={removedBuiltinIds}
              onRemoveModel={(modelId) => {
                if (!editing || editing.kind !== "builtin") return;
                if (removedBuiltinIds.length > 0) return;
                if (editing.models.length <= 1) return;
                setRemovedBuiltinIds([modelId]);
              }}
            />
          ) : null}

          {isCustom || editingCustom ? (
            <CustomFields
              editing={Boolean(editingCustom)}
              hasKey={Boolean(effectiveEditing?.hasKey)}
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
              keyHint={effectiveEditing?.keyHint}
              existingIds={existingCustomIds}
              removedIds={customRemovedIds}
            />
          ) : null}
        </form>
      </Modal>
      {removalDialog}
    </>
  );
}
