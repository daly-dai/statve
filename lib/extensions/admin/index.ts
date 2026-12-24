// ============================================================
// 扩展管理（C137）：配置弹框「扩展」页背后的磁盘操作
// ============================================================
// - GET 只列文件 + enabled；只有手动点「检查」才单独加载一个扩展。
// - 开关改 `extensions.json` 的 disabled 名单，不动源文件。
// - 删除只删入口文件；同目录辅助文件不动。
// - 宿主释放留给路由：本模块只负责读写磁盘 / 试跑。
// ============================================================

import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { config } from "../../config";
import { createExtensionHost } from "../host";
import {
  extensionIdForFile,
  listExtensionFiles,
  loadExtensions,
} from "../loader";
import { readExtensionsState, writeExtensionsState } from "../state";
import type { ExtensionCheckResult, ExtensionsConfigData } from "../types";

/** 管理操作的可预期拒绝（路由按 status 转成 4xx / 5xx 的人话） */
export class ExtensionAdminError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ExtensionAdminError";
    this.status = status;
  }
}

type AdminRoots = {
  root?: string;
  home?: string;
};

function rootsOf(input: AdminRoots): { root: string; home: string } {
  return {
    root: input.root ?? config.paths.extensions,
    home: input.home ?? config.paths.home,
  };
}

/** 切 tab 时调用：列文件、算 enabled；顺手清掉 disabled 里已不存在的文件名。 */
export async function listExtensionsConfig(
  input: AdminRoots = {},
): Promise<ExtensionsConfigData> {
  const { root, home } = rootsOf(input);
  const names = await currentFiles(root);
  const state = readExtensionsState(home);
  const known = new Set(names);
  const stale = state.disabled.filter((name) => !known.has(name));
  if (stale.length > 0) {
    const next = state.disabled.filter((name) => known.has(name));
    writeExtensionsState(next, home);
    state.disabled = next;
  }

  const disabled = new Set(state.disabled);
  return {
    root,
    items: names.map((file) => ({
      id: extensionIdForFile(file),
      file,
      enabled: !disabled.has(file),
    })),
  };
}

/** 启用 / 停用一个已存在的扩展：只改 disabled 名单，不动源码。 */
export async function setExtensionEnabled(
  input: AdminRoots & { file: string; enabled: boolean },
): Promise<{ changed: boolean }> {
  const { root, home } = rootsOf(input);
  await requireKnownFile({ root, file: input.file });
  const state = readExtensionsState(home);
  const isDisabled = state.disabled.includes(input.file);

  if ((input.enabled && !isDisabled) || (!input.enabled && isDisabled)) {
    return { changed: false };
  }

  const next = input.enabled
    ? state.disabled.filter((name) => name !== input.file)
    : [...state.disabled, input.file];
  writeExtensionsState(next, home);
  return { changed: true };
}

/** 卸载：只删这一个入口文件，并把它的名字从 disabled 名单清掉。 */
export async function removeExtension(
  input: AdminRoots & { file: string },
): Promise<{ removed: true }> {
  const { root, home } = rootsOf(input);
  await requireKnownFile({ root, file: input.file });
  const state = readExtensionsState(home);

  try {
    await unlink(join(root, input.file));
  } catch (error) {
    if (isNotFound(error)) {
      throw new ExtensionAdminError(
        `扩展目录里已经没有「${input.file}」了（可能刚被删掉）`,
        404,
      );
    }
    throw new ExtensionAdminError(
      `删除 ${join(root, input.file)} 失败：${messageOf(error)}`,
      500,
    );
  }

  const next = state.disabled.filter((name) => name !== input.file);
  if (next.length !== state.disabled.length) {
    writeExtensionsState(next, home);
  }
  return { removed: true };
}

/**
 * 手动检查：只加载选中的这一个扩展（不读 disabled 名单，所以已停用的也能查）。
 * 用一个不进入 runtime 单飞表的临时宿主跑工厂，不调用任何 handler。
 */
export async function checkExtension(
  input: AdminRoots & { file: string },
): Promise<ExtensionCheckResult> {
  const { root } = rootsOf(input);
  await requireKnownFile({ root, file: input.file });

  const loadResult = await loadExtensions(root, { only: [input.file] });
  if (loadResult.candidates.length === 0) {
    throw new ExtensionAdminError(
      `扩展目录里没有「${input.file}」了（可能刚被删掉）`,
      404,
    );
  }

  const host = await createExtensionHost({
    root,
    sessionId: "config-extension-check",
    cwd: root,
    loadResult,
  });
  const snapshot = host.snapshot();
  const status = snapshot.extensions[0];
  if (!status) {
    throw new ExtensionAdminError(
      `检查「${input.file}」时没有得到扩展状态`,
      500,
    );
  }

  return {
    file: input.file,
    status: status.status,
    ...(status.error ? { error: status.error } : {}),
    tools: status.tools,
    commands: status.commands,
    toolCallHandlers: status.toolCallHandlers,
    diagnostics: snapshot.diagnostics,
  };
}

/** 只接受扫描得到的当前文件（挡住任意路径 / 已删掉的名字 / 项目级目录）。 */
async function requireKnownFile(input: {
  root: string;
  file: string;
}): Promise<void> {
  const names = await currentFiles(input.root);
  if (!names.includes(input.file)) {
    throw new ExtensionAdminError(
      `扩展目录里没有「${input.file}」（可能已被删掉或改名）`,
      404,
    );
  }
}

async function currentFiles(root: string): Promise<string[]> {
  const { names, diagnostic } = await listExtensionFiles(root);
  if (diagnostic) {
    throw new ExtensionAdminError(diagnostic.message, 500);
  }
  return names;
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
