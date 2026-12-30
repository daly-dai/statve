import type {
  BuiltinBrandDto,
  ConfiguredEntryDto,
  ListedModel,
} from "@/app/services/models/types";
import styles from "./models-add-dialog.module.css";
import { Button } from "@/app/components/ui/button";
import { TrashIcon } from "@/app/components/ui/icons";
import { Select } from "@/app/components/ui/select";
import {
  builtinKeyPlaceholderOf,
  formatContext,
  LAST_MODEL_HINT,
  ONE_AT_A_TIME_HINT,
} from "./shared";

export function BuiltinFields(props: {
  brand: BuiltinBrandDto;
  providerId: string;
  editing: boolean;
  editingEntry: ConfiguredEntryDto | null;
  apiKey: string;
  onApiKey: (value: string) => void;
  onProvider: (value: string) => void;
  existingEntry: ConfiguredEntryDto | undefined;
  verifying: boolean;
  verified: ListedModel[] | null;
  existingIds: Set<string>;
  selectedIds: Set<string>;
  onVerify: () => void;
  onToggle: (id: string) => void;
  removedIds: readonly string[];
  onRemoveModel: (id: string) => void;
}) {
  const {
    brand,
    providerId,
    editing,
    editingEntry,
    apiKey,
    onApiKey,
    onProvider,
    existingEntry,
    verifying,
    verified,
    existingIds,
    selectedIds,
    onVerify,
    onToggle,
    removedIds,
    onRemoveModel,
  } = props;
  const hasSavedKey = editing ? editingEntry?.hasKey : existingEntry?.hasKey;
  const keyHint = editing ? editingEntry?.keyHint : existingEntry?.keyHint;
  const keyPlaceholder = builtinKeyPlaceholderOf({
    editing,
    hasSavedKey: Boolean(hasSavedKey),
    keyHint,
  });
  return (
    <>
      {brand.options.length > 1 ? (
        <>
          <label className={styles.label} htmlFor="model-entry">
            入口
          </label>
          <Select
            id="model-entry"
            placeholder="选择入口"
            options={brand.options.map((option) => ({
              label: option.label,
              value: option.provider,
            }))}
            value={providerId || null}
            disabled={editing}
            onChange={(value) => {
              if (typeof value === "string") onProvider(value);
            }}
          />
        </>
      ) : null}
      <label className={styles.label} htmlFor="model-api-key">
        API Key
      </label>
      <div className={styles.verifyRow}>
        <input
          id="model-api-key"
          className={styles.input}
          type="password"
          autoComplete="new-password"
          value={apiKey}
          placeholder={keyPlaceholder}
          onChange={(event) => onApiKey(event.target.value)}
        />
        {!editing ? (
          <Button
            variant="default"
            disabled={verifying || !providerId}
            loading={verifying}
            onClick={onVerify}
          >
            {verifyLabelOf(verifying, verified)}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <>
          {editingEntry ? (
            <EditingModels
              entry={editingEntry}
              removedIds={removedIds}
              onRemoveModel={onRemoveModel}
            />
          ) : null}
        </>
      ) : (
        <>
          <div className={styles.hint}>
            填 API key
            后点「验证并获取模型」。只在点这个按钮时向厂商请求最新列表；
            保存只记你这次勾选的。
          </div>
          {verified ? (
            <>
              <div className={styles.verified} role="status">
                ✓ 验证通过 · 当前可用 {verified.length} 个模型
              </div>
              <div className={styles.pickHead}>
                <span>
                  可用模型 <em>勾选这次要用的，可多选</em>
                </span>
                <span className={styles.count}>
                  本次新选 {selectedIds.size} 个
                </span>
              </div>
              <div
                className={styles.pickList}
                role="group"
                aria-label="可用模型"
              >
                {verified.length === 0 ? (
                  <div className={styles.empty}>这个入口没有返回可用模型。</div>
                ) : null}
                {verified.map((model) => {
                  const already = existingIds.has(model.id);
                  const checked = already || selectedIds.has(model.id);
                  return (
                    <label
                      key={model.id}
                      className={`${styles.pickRow} ${already ? styles.pickAdded : ""}`}
                      title={model.reason}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={already || !model.buildable}
                        onChange={() => onToggle(model.id)}
                      />
                      <span className={styles.pickCopy}>
                        <span className={styles.pickName}>
                          {model.name}
                          {!model.buildable ? (
                            <span className={styles.unsupported}>
                              缺少规格，暂不能添加
                            </span>
                          ) : null}
                        </span>
                        <span className={styles.pickMeta}>
                          {model.id}
                          {model.contextWindow
                            ? ` · ${formatContext(model.contextWindow)}`
                            : ""}
                          {model.maxTokens
                            ? ` · 最大输出 ${formatContext(model.maxTokens)}`
                            : ""}
                        </span>
                      </span>
                      {already ? (
                        <span className={styles.addedTag}>已添加</span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
              <div className={styles.hint}>
                列表按接口返回展示，不做推荐 /
                排序。厂商以后发布新模型，再进来验证一次就能看到并勾选。
              </div>
            </>
          ) : null}
        </>
      )}
    </>
  );
}

function EditingModels(props: {
  entry: ConfiguredEntryDto;
  removedIds: readonly string[];
  onRemoveModel: (id: string) => void;
}) {
  const { entry, removedIds, onRemoveModel } = props;
  const remaining = entry.models.filter(
    (model) => !removedIds.includes(model.id),
  );
  const removalLocked = removedIds.length > 0;
  const hint = removalHintOf(remaining.length, removalLocked);
  return (
    <>
      <div className={styles.editModels}>
        {remaining.map((model) => (
          <div key={model.id} className={styles.editModelRow}>
            <span className={styles.editModelCopy}>
              <span className={styles.editModelName}>
                {model.name || model.id}
              </span>
              <span className={styles.editModelMeta}>
                {model.id} · {formatContext(model.contextWindow)} · 最大输出{" "}
                {formatContext(model.maxTokens)}
              </span>
            </span>
            <button
              type="button"
              className={styles.remove}
              aria-label={`删除模型「${model.name || model.id}」`}
              title={removalTitleOf(remaining.length, removalLocked)}
              disabled={remaining.length <= 1 || removalLocked}
              onClick={() => onRemoveModel(model.id)}
            >
              <TrashIcon size={14} />
            </button>
          </div>
        ))}
      </div>
      {hint ? <p className={styles.removedHint}>{hint}</p> : null}
    </>
  );
}

function removalTitleOf(remainingCount: number, locked: boolean): string {
  if (remainingCount <= 1) return LAST_MODEL_HINT;
  if (locked) return ONE_AT_A_TIME_HINT;
  return "删除模型";
}

function removalHintOf(remainingCount: number, locked: boolean): string | null {
  if (locked) {
    return remainingCount <= 1
      ? "已删掉 1 个模型（点「保存」才生效）。只剩 1 个模型，不能再删了；要清掉请删除整个供应商。"
      : "已删掉 1 个模型（点「保存」才生效）；其余模型保存后再删。";
  }
  if (remainingCount <= 1) return LAST_MODEL_HINT;
  return null;
}

function verifyLabelOf(
  verifying: boolean,
  verified: ListedModel[] | null,
): string {
  if (verifying) return "验证中…";
  return verified ? "重新验证" : "验证并获取模型";
}
