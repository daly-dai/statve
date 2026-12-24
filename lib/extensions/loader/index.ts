// ============================================================
// 扩展加载器（C117）：扫用户级目录 → jiti 转译 → 校验默认导出
// ============================================================
// 每次会话宿主创建都重新走这里，并且显式关掉 jiti 的模块缓存 / 磁盘缓存：
// 扩展模块顶层状态按会话隔离，改文件后下一次加载能读到新内容。
// 单个文件失败只变成它自己的诊断，不抛给调用方。
// ============================================================

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createJiti, type Jiti } from "jiti";
import type { ExtensionDiagnostic, ExtensionFactory } from "../types";

const EXTENSION_FILE = /\.(?:ts|mts|js|mjs|cjs)$/;

/** 文件名 → 扩展 id（去掉扩展名）；管理员和加载器共用这一把尺。 */
export function extensionIdForFile(name: string): string {
  const match = name.match(EXTENSION_FILE);
  return match ? name.slice(0, name.length - match[0].length) : name;
}

/** 一个文件候选：要么有可用工厂，要么有加载错误（供诊断接口展示） */
export type ExtensionCandidate = {
  id: string;
  file: string;
  factory?: ExtensionFactory;
  error?: string;
};

export type ExtensionLoadResult = {
  root: string;
  candidates: ExtensionCandidate[];
  diagnostics: ExtensionDiagnostic[];
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function compareNames(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * 第一层的扩展文件，按文件名升序。`_` 开头的是辅助文件 / 模板，不当扩展。
 * 目录不存在 = 没装扩展（空结果，不是错误）。
 */
export async function listExtensionFiles(
  root: string,
): Promise<{ names: string[]; diagnostic?: ExtensionDiagnostic }> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const names = entries
      .filter(
        (entry) =>
          entry.isFile() &&
          !entry.name.startsWith("_") &&
          EXTENSION_FILE.test(entry.name),
      )
      .map((entry) => entry.name)
      .sort(compareNames);
    return { names };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { names: [] };
    }
    return {
      names: [],
      diagnostic: {
        extension: "extensions",
        message: `读取扩展目录失败：${errorMessage(error)}`,
      },
    };
  }
}

async function loadOne(params: {
  jiti: Jiti;
  root: string;
  name: string;
}): Promise<{
  candidate: ExtensionCandidate;
  diagnostic?: ExtensionDiagnostic;
}> {
  const id = extensionIdForFile(params.name);
  const file = join(params.root, params.name);

  try {
    const value = await params.jiti.import<unknown>(pathToFileURL(file).href, {
      default: true,
    });
    if (typeof value !== "function") {
      const message = "扩展的默认导出必须是一个函数";
      return {
        candidate: { id, file, error: message },
        diagnostic: { extension: id, message },
      };
    }
    return { candidate: { id, file, factory: value as ExtensionFactory } };
  } catch (error) {
    const message = `加载失败：${errorMessage(error)}`;
    return {
      candidate: { id, file, error: message },
      diagnostic: { extension: id, message },
    };
  }
}

export type LoadExtensionsOptions = {
  /** 这些文件名不加载（来自 `<数据根>/extensions.json` 的 disabled 名单） */
  disabled?: readonly string[];
  /** 只加载这些文件名；手动检查只加载选中的那一个时用 */
  only?: readonly string[];
};

/** 扫目录并加载候选；诊断与候选顺序都跟文件名升序一致 */
export async function loadExtensions(
  root: string,
  options: LoadExtensionsOptions = {},
): Promise<ExtensionLoadResult> {
  const { names: allNames, diagnostic } = await listExtensionFiles(root);
  const diagnostics: ExtensionDiagnostic[] = diagnostic ? [diagnostic] : [];
  const disabled = new Set(options.disabled ?? []);
  const only = options.only ? new Set(options.only) : null;
  const names = allNames.filter(
    (name) => !disabled.has(name) && (only === null || only.has(name)),
  );
  if (names.length === 0) {
    return { root, candidates: [], diagnostics };
  }

  const jiti = createJiti(import.meta.url, {
    moduleCache: false,
    fsCache: false,
  });
  const candidates: ExtensionCandidate[] = [];
  for (const name of names) {
    const loaded = await loadOne({ jiti, root, name });
    candidates.push(loaded.candidate);
    if (loaded.diagnostic) diagnostics.push(loaded.diagnostic);
  }
  return { root, candidates, diagnostics };
}
