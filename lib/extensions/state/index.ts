// ============================================================
// 扩展状态文件（C137）：`<数据根>/extensions.json` 只存 disabled 名单
// ============================================================
// 源文件永远留在 extensions/ 原地；开关只改这本账。
// 缺文件 = 全部启用；坏 JSON / 形状不对 = 抛错，不猜、不覆盖。
// `EXTENSIONS_DIR` 只换源码目录，不换这本书的位置。
// ============================================================

import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { config } from "../../config";

export type ExtensionsState = {
  disabled: string[];
};

/** 数据根下的状态文件路径。默认跟 `config.paths.home` 走。 */
export function extensionsStatePath(home: string = config.paths.home): string {
  return join(home, "extensions.json");
}

/** 读 disabled 名单。文件不存在 = 空名单；坏文件直接抛。 */
export function readExtensionsState(
  home: string = config.paths.home,
): ExtensionsState {
  const file = extensionsStatePath(home);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (isNotFound(error)) return { disabled: [] };
    throw new Error(`读扩展状态文件 ${file} 失败：${messageOf(error)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${file} 不是合法 JSON（${messageOf(error)}）—— 没有改动它，先修文件`,
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    !Array.isArray((parsed as { disabled?: unknown }).disabled) ||
    !(parsed as { disabled: unknown[] }).disabled.every(
      (name) => typeof name === "string",
    )
  ) {
    throw new Error(
      `${file} 的形状不对：要 {"disabled": ["文件名", ...]} —— 没有改动它`,
    );
  }

  return { disabled: [...new Set((parsed as ExtensionsState).disabled)] };
}

/**
 * 原子写 disabled 名单：同目录临时文件 → rename。
 * 失败时清掉临时文件并抛错；调用方据此决定是不是要释放宿主。
 */
export function writeExtensionsState(
  disabled: readonly string[],
  home: string = config.paths.home,
): void {
  const file = extensionsStatePath(home);
  const directory = dirname(file);
  const temp = join(
    directory,
    `.extensions.${process.pid}.${randomUUID()}.tmp`,
  );
  const content = `${JSON.stringify(
    { disabled: [...new Set(disabled)].sort() },
    null,
    2,
  )}\n`;

  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(temp, content, "utf8");
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw new Error(`写扩展状态文件 ${file} 失败：${messageOf(error)}`);
  }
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
