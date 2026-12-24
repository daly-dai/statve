// ============================================================
// 扩展运行时（C117）：按 sessionId 维护进程内的宿主单飞表
// ============================================================
// 宿主只活在内存里，不落会话记录；清理入口见 disposeExtensionHost /
// disposeAllExtensionHosts。同一个会话第一次进入时并发请求共用同一个 Promise。
// ============================================================

import { config } from "../../config";
import { createExtensionHost, fallbackHost, type ExtensionHost } from "../host";
import { readExtensionsState } from "../state";

const hosts = new Map<string, Promise<ExtensionHost>>();

export type GetExtensionHostInput = {
  sessionId: string;
  cwd: string;
  /** 测试注入；缺省用 config.paths.extensions */
  root?: string;
  /** 测试注入；状态文件所在的数据根，缺省用 config.paths.home */
  home?: string;
};

/**
 * 取或创建该会话的扩展宿主。
 *
 * 创建过程里的任何意外都会捕获成一个空宿主 + 诊断（不让请求 500）；
 * 正常失败（坏扩展）在 host 内部已按扩展隔离，不走到这里。
 */
export async function getOrCreateExtensionHost(
  input: GetExtensionHostInput,
): Promise<ExtensionHost> {
  const existing = hosts.get(input.sessionId);
  if (existing) return existing;

  const root = input.root ?? config.paths.extensions;
  const creating = (async () => {
    const state = readExtensionsState(input.home);
    return createExtensionHost({
      root,
      sessionId: input.sessionId,
      cwd: input.cwd,
      disabled: state.disabled,
    });
  })().catch((error: unknown) =>
    fallbackHost(
      { root, sessionId: input.sessionId, cwd: input.cwd },
      `创建扩展宿主时出现意外：${errorMessage(error)}`,
    ),
  );
  hosts.set(input.sessionId, creating);
  try {
    return await creating;
  } catch (error) {
    if (hosts.get(input.sessionId) === creating) hosts.delete(input.sessionId);
    return fallbackHost(
      { root, sessionId: input.sessionId, cwd: input.cwd },
      `创建扩展宿主时出现意外：${errorMessage(error)}`,
    );
  }
}

/** 丢掉某个会话的宿主引用；下一条消息 / 命令会按磁盘现状重建 */
export function disposeExtensionHost(sessionId: string): boolean {
  return hosts.delete(sessionId);
}

/** /reload 用：释放全部会话宿主，返回被释放的会话数 */
export function disposeAllExtensionHosts(): number {
  const count = hosts.size;
  hosts.clear();
  return count;
}

/** 测试隔离：清掉单飞表（不会调用扩展里的任何清理逻辑，v1 本来就没有） */
export function resetExtensionHostsForTests(): void {
  hosts.clear();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
