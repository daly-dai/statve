"use client";

// ============================================================
// config-dialog/extensions-pane.tsx —— 「扩展」一页（C137）
// ============================================================
// 切到这一页才挂载：GET 列表只列文件 + 开关，不加载任何扩展。
// 选中一行才出详情；详情标题右侧同一行是「检查」「卸载」。
// 手动检查才加载选中的那一个文件（POST /api/config/extensions/check）；
// 卸载确认用现成的 ui/modal confirm 弹框。
// ============================================================

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dialogStyles from "./config-dialog.module.css";
import styles from "./extensions-pane.module.css";
import { Button } from "@/app/components/ui/button";
import { Modal } from "@/app/components/ui/modal";
import { Switch } from "@/app/components/ui/switch";
import {
  checkExtension,
  deleteExtension,
  getExtensionsConfig,
  setExtensionEnabled,
} from "@/app/services/config";
import type {
  ExtensionCheckResult,
  ExtensionConfigItem,
  ExtensionsConfigData,
} from "@/app/services/config/types";

type CheckState =
  | { file: string; phase: "checking" }
  | { file: string; phase: "done"; result: ExtensionCheckResult }
  | { file: string; phase: "error"; error: string };

export function ExtensionsPane() {
  const [data, setData] = useState<ExtensionsConfigData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [check, setCheck] = useState<CheckState | null>(null);
  const [uninstallFile, setUninstallFile] = useState<string | null>(null);
  const [uninstallBusy, setUninstallBusy] = useState(false);
  const [uninstallError, setUninstallError] = useState<string | null>(null);
  const checkToken = useRef(0);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    // 重新读列表之后旧检查结果就作废（哪怕检查请求还在飞）。
    checkToken.current += 1;
    setCheck(null);
    setLoadError(null);
    try {
      const next = await getExtensionsConfig({ signal });
      if (signal?.aborted) return;
      setData(next);
      setRowErrors({});
      setSelectedFile((previous) =>
        previous !== null && next.items.some((item) => item.file === previous)
          ? previous
          : null,
      );
    } catch (error) {
      if (signal?.aborted) return;
      setData(null);
      setLoadError(messageOf(error));
    }
  }, []);

  // 挂载（切到本 tab）时读；切走 / 关弹框 abort。每次切回来都重新挂载重读。
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      checkToken.current += 1;
    };
  }, [load]);

  const selected =
    data?.items.find((item) => item.file === selectedFile) ?? null;
  const visibleCheck =
    check && selected && check.file === selected.file ? check : null;

  async function toggleExtension(item: ExtensionConfigItem): Promise<void> {
    if (busyFile !== null) return;
    setBusyFile(item.file);
    setRowErrors((previous) => withoutKey(previous, item.file));
    try {
      await setExtensionEnabled({
        file: item.file,
        enabled: !item.enabled,
      });
      await load();
    } catch (error) {
      setRowErrors((previous) => ({
        ...previous,
        [item.file]: messageOf(error),
      }));
    } finally {
      setBusyFile(null);
    }
  }

  function selectExtension(file: string): void {
    if (file === selectedFile) return;
    checkToken.current += 1;
    setSelectedFile(file);
    setCheck(null);
  }

  async function runCheck(): Promise<void> {
    if (!selected) return;
    if (check?.file === selected.file && check.phase === "checking") return;
    const file = selected.file;
    const token = checkToken.current + 1;
    checkToken.current = token;
    setCheck({ file, phase: "checking" });
    try {
      const result = await checkExtension({ file });
      if (checkToken.current !== token) return;
      setCheck({ file, phase: "done", result });
    } catch (error) {
      if (checkToken.current !== token) return;
      setCheck({ file, phase: "error", error: messageOf(error) });
    }
  }

  function openUninstall(): void {
    if (!selected) return;
    setUninstallFile(selected.file);
    setUninstallError(null);
  }

  function closeUninstall(): void {
    if (uninstallBusy) return;
    setUninstallFile(null);
    setUninstallError(null);
  }

  async function confirmUninstall(): Promise<void> {
    if (!uninstallFile || uninstallBusy) return;
    const file = uninstallFile;
    setUninstallBusy(true);
    setUninstallError(null);
    try {
      await deleteExtension({ file });
      setUninstallFile(null);
      setSelectedFile(null);
      checkToken.current += 1;
      setCheck(null);
      await load();
    } catch (error) {
      setUninstallError(messageOf(error));
    } finally {
      setUninstallBusy(false);
    }
  }

  const root = data?.root ?? "…";
  let body: ReactNode;
  if (loadError) {
    body = (
      <div className={dialogStyles.loadError} role="alert">
        读取扩展失败：{loadError}{" "}
        <Button size="small" onClick={() => void load()}>
          重试
        </Button>
      </div>
    );
  } else if (!data) {
    body = (
      <div className={dialogStyles.scroll}>
        <div className={dialogStyles.loading}>读取中…</div>
      </div>
    );
  } else if (data.items.length === 0) {
    body = (
      <div className={dialogStyles.scroll}>
        <div className={dialogStyles.empty}>
          这台机器上还没有扩展。把一个 <code>.ts</code>{" "}
          文件放进上面的目录，再回来。
        </div>
      </div>
    );
  } else {
    body = (
      <div className={styles.layout}>
        <ul className={styles.list} aria-label="扩展文件列表">
          {data.items.map((item) => (
            <ExtensionRow
              key={item.file}
              item={item}
              selected={item.file === selectedFile}
              busyFile={busyFile}
              error={rowErrors[item.file]}
              onSelect={() => selectExtension(item.file)}
              onToggle={() => void toggleExtension(item)}
            />
          ))}
        </ul>
        <div className={styles.detail}>
          {selected ? (
            <ExtensionDetail
              item={selected}
              root={data.root}
              check={visibleCheck}
              onCheck={() => void runCheck()}
              onUninstall={openUninstall}
            />
          ) : (
            <p className={styles.detailPlaceholder}>从左边选一个扩展。</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <section className={dialogStyles.pane} aria-label="扩展">
      <div className={dialogStyles.paneHead}>
        <div>
          <h2 className={dialogStyles.paneTitle}>扩展</h2>
          <div className={dialogStyles.hint}>
            全局目录 <code>{root}</code>
          </div>
        </div>
      </div>

      {body}

      <div className={dialogStyles.foot}>
        开关和卸载在<b>下一次请求</b>生效；正在跑的对话不受打扰。
        <br />
        扩展与主程序同权限，只放可信代码。
      </div>

      {uninstallFile ? (
        <Modal
          open
          onClose={closeUninstall}
          size="confirm"
          zIndex={50}
          title={`卸载「${uninstallFile}」？`}
          initialFocusRef={cancelRef}
          footer={
            <div className={styles.confirmFooter}>
              <Button
                ref={cancelRef}
                disabled={uninstallBusy}
                onClick={closeUninstall}
              >
                取消
              </Button>
              <Button
                variant="primary"
                danger
                loading={uninstallBusy}
                onClick={() => void confirmUninstall()}
              >
                {uninstallBusy ? "删除中…" : "删除入口文件"}
              </Button>
            </div>
          }
        >
          <p className={styles.confirmCopy}>
            只删这个入口文件，同目录的辅助文件会留下。不可恢复。
          </p>
          {uninstallError ? (
            <p className={styles.modalError} role="alert">
              {uninstallError}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </section>
  );
}

function ExtensionRow(input: {
  item: ExtensionConfigItem;
  selected: boolean;
  busyFile: string | null;
  error?: string;
  onSelect: () => void;
  onToggle: () => void;
}) {
  const { item, selected, busyFile, error } = input;
  return (
    <li
      className={styles.item}
      data-selected={selected ? "true" : "false"}
      data-enabled={item.enabled ? "true" : "false"}
    >
      <div className={styles.row}>
        <button
          type="button"
          className={styles.select}
          aria-pressed={selected}
          onClick={input.onSelect}
        >
          {item.file}
        </button>
        <Switch
          checked={item.enabled}
          disabled={busyFile !== null}
          loading={busyFile === item.file}
          label={`启用 ${item.file}`}
          onChange={input.onToggle}
        />
      </div>
      {error ? <div className={dialogStyles.rowError}>{error}</div> : null}
    </li>
  );
}

function ExtensionDetail(input: {
  item: ExtensionConfigItem;
  root: string;
  check: CheckState | null;
  onCheck: () => void;
  onUninstall: () => void;
}) {
  const { item, root, check } = input;
  const checking = check?.phase === "checking";
  return (
    <>
      <div className={styles.detailTitleRow}>
        <div className={styles.detailTitleGroup}>
          <h3 className={styles.detailTitle}>{item.file}</h3>
          <span
            className={styles.stateTag}
            data-enabled={item.enabled ? "true" : "false"}
          >
            {item.enabled ? "已启用" : "已停用"}
          </span>
        </div>
        <div className={styles.detailActions}>
          <Button
            size="small"
            variant="primary"
            loading={checking}
            title="单独试跑这个扩展（会执行它的代码）"
            onClick={input.onCheck}
          >
            {checking ? "检查中…" : "检查"}
          </Button>
          <Button size="small" danger onClick={input.onUninstall}>
            卸载
          </Button>
        </div>
      </div>
      <p className={styles.detailPath}>{filePathOf(root, item.file)}</p>
      <CheckResult check={check} />
    </>
  );
}

function CheckResult(input: { check: CheckState | null }) {
  const check = input.check;
  if (!check || check.phase === "checking") return null;
  if (check.phase === "error") {
    return (
      <div className={styles.result} data-state="failed" aria-live="polite">
        <div className={styles.resultLabel}>检查失败</div>
        <p className={styles.errorText}>{check.error}</p>
      </div>
    );
  }

  const { result } = check;
  if (result.status === "failed") {
    return (
      <div className={styles.result} data-state="failed" aria-live="polite">
        <div className={styles.resultLabel}>加载失败</div>
        <p className={styles.errorText}>{failureText(result.error)}</p>
      </div>
    );
  }

  return (
    <div className={styles.result} data-state="active" aria-live="polite">
      <div className={styles.resultLabel}>加载正常</div>
      <div className={styles.resultGrid}>
        <span className={styles.resultKey}>工具</span>
        <span className={styles.resultValue}>
          <ValueChips items={result.tools} />
        </span>
        <span className={styles.resultKey}>命令</span>
        <span className={styles.resultValue}>
          <ValueChips items={result.commands} />
        </span>
        <span className={styles.resultKey}>
          <code>tool_call</code> 钩子
        </span>
        <span className={styles.resultValue}>{result.toolCallHandlers}</span>
      </div>
    </div>
  );
}

function ValueChips(input: { items: string[] }) {
  if (input.items.length === 0) {
    return <span className={styles.resultNone}>—</span>;
  }
  return (
    <>
      {input.items.map((name, index) => (
        <span key={`${name}-${index}`} className={styles.chip}>
          {name}
        </span>
      ))}
    </>
  );
}

function failureText(error: string | undefined): string {
  const message = error ?? "未知错误";
  return message.startsWith("加载失败：")
    ? message.slice("加载失败：".length)
    : message;
}

function filePathOf(root: string, file: string): string {
  const separator = root.includes("\\") ? "\\" : "/";
  return root.endsWith("\\") || root.endsWith("/")
    ? `${root}${file}`
    : `${root}${separator}${file}`;
}

function withoutKey(
  record: Record<string, string>,
  key: string,
): Record<string, string> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
