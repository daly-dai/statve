import styles from "./models-add-dialog.module.css";
import { Button } from "@/app/components/ui/button";
import { TrashIcon } from "@/app/components/ui/icons";
import {
  customKeyPlaceholderOf,
  LAST_MODEL_HINT,
  ONE_AT_A_TIME_HINT,
  type DraftModel,
} from "./shared";

export function CustomFields(props: {
  editing: boolean;
  hasKey: boolean;
  preset: "bailian" | "blank";
  onPreset: (value: "bailian" | "blank") => void;
  name: string;
  onName: (value: string) => void;
  url: string;
  onUrl: (value: string) => void;
  apiKey: string;
  onApiKey: (value: string) => void;
  drafts: DraftModel[];
  onDrafts: (value: DraftModel[]) => void;
  keyHint?: string;
  existingIds: ReadonlySet<string>;
  removedIds: readonly string[];
}) {
  const {
    editing,
    hasKey,
    preset,
    onPreset,
    name,
    onName,
    url,
    onUrl,
    apiKey,
    onApiKey,
    drafts,
    onDrafts,
    keyHint,
    existingIds,
    removedIds,
  } = props;
  const update = (index: number, patch: Partial<DraftModel>): void => {
    onDrafts(
      drafts.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)),
    );
  };
  const keyPlaceholder = customKeyPlaceholderOf({ editing, hasKey, keyHint });
  const removalHint = customRemovalHintOf({
    editing,
    removedCount: removedIds.length,
    draftCount: drafts.length,
  });
  return (
    <>
      <div className={styles.label}>预设</div>
      <div className={styles.presets}>
        <button
          type="button"
          className={styles.chip}
          aria-pressed={preset === "bailian"}
          onClick={() => onPreset("bailian")}
        >
          阿里云百炼（通义千问）
        </button>
        <button
          type="button"
          className={styles.chip}
          aria-pressed={preset === "blank"}
          onClick={() => onPreset("blank")}
        >
          空白
        </button>
      </div>
      <div className={styles.hint}>
        预设只填显示名和 Base URL；模型 id、上下文窗口、最大输出按控制台实际填。
      </div>
      <label className={styles.label} htmlFor="custom-name">
        显示名
      </label>
      <input
        id="custom-name"
        className={styles.input}
        value={name}
        onChange={(event) => onName(event.target.value)}
      />
      <label className={styles.label} htmlFor="custom-url">
        Base URL
      </label>
      <input
        id="custom-url"
        className={`${styles.input} ${styles.mono}`}
        value={url}
        spellCheck={false}
        placeholder="https://…/compatible-mode/v1"
        onChange={(event) => onUrl(event.target.value)}
      />
      <div className={styles.hint}>
        从百炼控制台复制，地址以 /compatible-mode/v1
        结尾；也可以改成业务空间或地域专属地址。
      </div>
      <label className={styles.label} htmlFor="custom-key">
        API Key <em>可留空</em>
      </label>
      <input
        id="custom-key"
        className={styles.input}
        type="password"
        autoComplete="new-password"
        value={apiKey}
        placeholder={keyPlaceholder}
        onChange={(event) => onApiKey(event.target.value)}
      />
      <div className={styles.hint}>
        密钥只保存在本机，页面不会读回原文。本地 Ollama / vLLM
        这类端点可以不填。
      </div>
      <div className={styles.modelsHead}>
        <span>
          模型清单 <em>至少 1 个</em>
        </span>
        <Button
          variant="default"
          onClick={() =>
            onDrafts([
              ...drafts,
              { id: "", name: "", contextWindow: "", maxTokens: "" },
            ])
          }
        >
          ＋ 添加模型
        </Button>
      </div>
      {drafts.map((draft, index) => {
        const existing = editing && existingIds.has(draft.id.trim());
        const lockedByRemoval = editing && removedIds.length > 0 && existing;
        const lastOne = drafts.length <= 1;
        return (
          <div key={index} className={styles.modelCard}>
            <div className={styles.modelTop}>
              <span className={styles.monoSmall}>模型 {index + 1}</span>
              <button
                type="button"
                className={styles.remove}
                aria-label={`删除模型「${draft.name.trim() || draft.id.trim() || index + 1}」`}
                title={draftRemoveTitleOf(lastOne, lockedByRemoval)}
                disabled={lastOne || lockedByRemoval}
                onClick={() => onDrafts(drafts.filter((_, i) => i !== index))}
              >
                <TrashIcon size={14} />
              </button>
            </div>
            <div className={styles.modelGrid}>
              <label className={styles.subfield}>
                <span>模型 id</span>
                <input
                  className={`${styles.input} ${styles.small} ${styles.mono}`}
                  value={draft.id}
                  placeholder="qwen3.7-plus"
                  spellCheck={false}
                  onChange={(event) =>
                    update(index, { id: event.target.value })
                  }
                />
              </label>
              <label className={styles.subfield}>
                <span>
                  显示名 <em>可空</em>
                </span>
                <input
                  className={`${styles.input} ${styles.small}`}
                  value={draft.name}
                  placeholder="默认用 id"
                  onChange={(event) =>
                    update(index, { name: event.target.value })
                  }
                />
              </label>
              <label className={styles.subfield}>
                <span>
                  上下文窗口 <em>token</em>
                </span>
                <input
                  className={`${styles.input} ${styles.small} ${styles.mono}`}
                  value={draft.contextWindow}
                  inputMode="numeric"
                  placeholder="1000000"
                  onChange={(event) =>
                    update(index, { contextWindow: event.target.value })
                  }
                />
              </label>
              <label className={styles.subfield}>
                <span>
                  最大输出 <em>token</em>
                </span>
                <input
                  className={`${styles.input} ${styles.small} ${styles.mono}`}
                  value={draft.maxTokens}
                  inputMode="numeric"
                  placeholder="65536"
                  onChange={(event) =>
                    update(index, { maxTokens: event.target.value })
                  }
                />
              </label>
            </div>
          </div>
        );
      })}
      {removalHint ? <p className={styles.removedHint}>{removalHint}</p> : null}
    </>
  );
}

function draftRemoveTitleOf(lastOne: boolean, locked: boolean): string {
  if (lastOne) return LAST_MODEL_HINT;
  if (locked) return ONE_AT_A_TIME_HINT;
  return "删除模型";
}

function customRemovalHintOf(input: {
  editing: boolean;
  removedCount: number;
  draftCount: number;
}): string | null {
  if (!input.editing) return null;
  if (input.removedCount > 1) return ONE_AT_A_TIME_HINT;
  if (input.removedCount === 1) {
    return input.draftCount <= 1
      ? "已删掉 1 个模型（点「保存」才生效）。只剩 1 个模型，不能再删了；要清掉请删除整个供应商。"
      : "已删掉 1 个模型（点「保存」才生效）；其余模型保存后再删。";
  }
  if (input.draftCount <= 1) return LAST_MODEL_HINT;
  return null;
}
