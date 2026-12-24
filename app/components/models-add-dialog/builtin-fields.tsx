import type {
  BuiltinBrandDto,
  ConfiguredEntryDto,
  ListedModel,
} from "@/app/services/models/types";
import styles from "./models-add-dialog.module.css";
import { Button } from "@/app/components/ui/button";
import { formatContext } from "./shared";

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
  } = props;
  const hasSavedKey = editing ? editingEntry?.hasKey : existingEntry?.hasKey;
  let keyPlaceholder = "输入 API key";
  if (editing) keyPlaceholder = "已保存，输入新 key 可替换";
  else if (hasSavedKey) keyPlaceholder = "已保存 key 可留空，直接点验证";
  return (
    <>
      {brand.options.length > 1 ? (
        <>
          <label className={styles.label} htmlFor="model-entry">
            入口
          </label>
          <select
            id="model-entry"
            className={styles.input}
            value={providerId}
            disabled={editing}
            onChange={(event) => onProvider(event.target.value)}
          >
            {brand.options.map((option) => (
              <option key={option.provider} value={option.provider}>
                {option.label}
              </option>
            ))}
          </select>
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
          <div className={styles.hint}>
            保存只更新 API key；要增删模型，用「＋ 添加模型」再选同一个厂商。
          </div>
          {editingEntry ? (
            <div className={styles.preview}>
              <b>当前已选 {editingEntry.models.length} 个模型</b>
              {editingEntry.models
                .map((model) => model.name || model.id)
                .join("、")}
            </div>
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

function verifyLabelOf(
  verifying: boolean,
  verified: ListedModel[] | null,
): string {
  if (verifying) return "验证中…";
  return verified ? "重新验证" : "验证并获取模型";
}
