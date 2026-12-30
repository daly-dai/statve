// ============================================================
// lib/codemode —— 薄执行器：每次脚本调用一个 worker + 一个 QuickJS VM
// ============================================================
// C69 切片 2（发现）+ 切片 5（限额 / 取消）。沙箱路线 C、探针读数见
// doc/plan/c69-mcp-tool-overload.md 的 2.17：
//   · 主线程只编译一次 quickjs.wasm，把 WebAssembly.Module 传给 worker；
//   · worker 里动态 import quickjs-wasi、建 VM、跑脚本；
//   · 每次调用一个全新 worker，正常/超时/取消都 terminate，绝不留悬空线程。
//
// 时钟模型（C69 决策 ⑨）：timeoutMs 只累计 **控制权在 QuickJS 手里** 的时间。
// 等工具 / 等审批是 JavaScript 挂起、宿主事件循环在跑 ⇒ 不计入。这里的
// `beginSegment/endSegment` 在 worker-source 里，按每段 eval / pending jobs 计时。
//
// 工具调用（切片 3）通过 `callTool` 回调注入；真正的审批 + 事件需要在
// lib/agent 抽公共流水线后由调用方传进来（红线，不在本模块里复制第二套）。
// ============================================================

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import {
  answerCodemodeApi,
  searchCodemodeTools,
  type CodemodeCatalog,
} from "./catalog";
import { CODEMODE_WORKER_SOURCE } from "./worker-source";
import {
  buildOutputNotice,
  fitPreviewWithNotice,
  type ToolOutputDraft,
  type ToolOutputHandle,
} from "../tool-output";

export * from "./catalog";

/** 脚本计算预算默认值（不是墙钟；等审批 / 等工具不计） */
export const CODEMODE_DEFAULT_TIMEOUT_MS = 30_000;

/** 模型可以在参数里要求更长的计算预算，但最多到这里 */
export const CODEMODE_MAX_TIMEOUT_MS = 120_000;

/** 每个 VM 的 QuickJS 堆上限（探针：8MiB 触发 OOM 后只剩约 200KB 余量） */
export const CODEMODE_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;

/** 单次脚本返回给模型的文字上限（超过就截断并明说） */
export const CODEMODE_MAX_OUTPUT_CHARS = 20_000;

/** 一次脚本最多发多少次嵌套工具调用；超过直接停脚本，不允许绕过计算预算 */
export const CODEMODE_MAX_TOOL_CALLS = 50;

/** 同一进程最多同时跑几个脚本（每个 worker 探针约 13MB RSS） */
export const CODEMODE_MAX_CONCURRENT_SCRIPTS = 4;

/** 脚本里 `await tools.<名字>(args)` 拿到的固定对象（C69 决策 ⑯） */
export type CodemodeToolResult = {
  text: string;
  details?: unknown;
  isError: boolean;
};

export type CodemodeCallToolInput = {
  name: string;
  args: Record<string, unknown>;
  /** run 级取消 / 脚本结束 / 次数超限时都会 abort —— 挂起的审批与嵌套调用必须跟着清 */
  signal: AbortSignal;
};

/** 生产由公共调用流水线提供；切片 2 的测试可以传假的 */
export type CodemodeCallTool = (
  input: CodemodeCallToolInput,
) => Promise<CodemodeToolResult>;

export type CodemodeRunInput = {
  code: string;
  catalog: CodemodeCatalog;
  timeoutMs?: number;
  signal?: AbortSignal;
  callTool?: CodemodeCallTool;
  /**
   * C44：完整输出的草稿（由顶层工具调用打开）。给了它，worker 会把完整文本
   * 边产生边送回来；超过 20k 预览上限时提交成输出件。没给 = 现有 20k 行为。
   */
  outputDraft?: ToolOutputDraft;
};

export type CodemodeRunResult = {
  ok: boolean;
  /** 给模型的最终文字（成功 = text()/return 的输出；失败 = 错误说明） */
  text: string;
  isError: boolean;
  durationMs: number;
  toolCalls: number;
  /** C44：完整输出已保存时的输出件信息；未超限 / 无仓库 / 保存失败时缺省 */
  toolOutput?: {
    id: string;
    totalChars: number;
    sourceTruncated: boolean;
  };
};

type RunOutcome = CodemodeRunResult;

type WorkerResultMessage = { type: "result"; ok?: unknown; text?: unknown };
type WorkerOutputMessage = { type: "output"; text?: unknown };
type WorkerRpcMessage = {
  type: "rpc";
  id?: unknown;
  method?: unknown;
  args?: unknown;
};
type WorkerMessage =
  WorkerResultMessage | WorkerRpcMessage | WorkerOutputMessage;

let activeScripts = 0;
let wasmModulePromise: Promise<WebAssembly.Module> | undefined;

type QuickjsPaths = { entryUrl: string; wasmPath: string };

function resolveQuickjsPaths(): QuickjsPaths {
  // 探针 P1：运行期用项目根的 require 解析，避免让 Next/Turbopack 打包 wasm/worker。
  const projectRequire = createRequire(join(process.cwd(), "package.json"));
  return {
    entryUrl: pathToFileURL(projectRequire.resolve("quickjs-wasi")).href,
    wasmPath: projectRequire.resolve("quickjs-wasi/quickjs.wasm"),
  };
}

function loadWasmModule(wasmPath: string): Promise<WebAssembly.Module> {
  if (!wasmModulePromise) {
    // 解析一次就缓存；并发的第一次调用共用同一个 Promise，不会重复编译。
    wasmModulePromise = readFile(wasmPath).then((bytes) =>
      WebAssembly.compile(bytes),
    );
  }
  return wasmModulePromise;
}

/** timeoutMs 的校验：缺省用默认值；非法输入直接报错；超过上限按上限算 */
export function normalizeCodemodeTimeout(value: unknown): number {
  if (value === undefined) return CODEMODE_DEFAULT_TIMEOUT_MS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error("timeoutMs 必须是正数（单位毫秒）");
  }
  return Math.min(Math.floor(value), CODEMODE_MAX_TIMEOUT_MS);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function elapsedSince(startedAt: number): number {
  return Math.max(0, performance.now() - startedAt);
}

/**
 * 跑一段 codemode 脚本。**不抛普通脚本错误**——超时 / 取消 / 脚本抛错 /
 * 限额都以 `{ ok:false, isError:true, text }` 返回（工具包装层再决定怎么报给引擎）。
 */
export async function runCodemodeScript(
  input: CodemodeRunInput,
): Promise<CodemodeRunResult> {
  const startedAt = performance.now();
  const fail = (text: string, toolCalls = 0): RunOutcome => ({
    ok: false,
    text,
    isError: true,
    durationMs: elapsedSince(startedAt),
    toolCalls,
  });

  if (input.signal?.aborted) {
    return fail("脚本已取消（运行被停止）。");
  }

  let timeoutMs: number;
  try {
    timeoutMs = normalizeCodemodeTimeout(input.timeoutMs);
  } catch (error) {
    return fail(`脚本失败：\n${messageOf(error)}`);
  }

  if (activeScripts >= CODEMODE_MAX_CONCURRENT_SCRIPTS) {
    return fail(
      `同时运行的 codemode 脚本已达上限（${CODEMODE_MAX_CONCURRENT_SCRIPTS} 个），请稍后再试。`,
    );
  }

  activeScripts += 1;
  let released = false;
  const releaseSlot = (): void => {
    if (released) return;
    released = true;
    activeScripts -= 1;
  };

  let paths: QuickjsPaths;
  let wasm: WebAssembly.Module;
  try {
    paths = resolveQuickjsPaths();
    wasm = await loadWasmModule(paths.wasmPath);
  } catch (error) {
    releaseSlot();
    return fail(`codemode 无法启动：\n${messageOf(error)}`);
  }

  if (input.signal?.aborted) {
    releaseSlot();
    return fail("脚本已取消（运行被停止）。");
  }

  const nestedAbort = new AbortController();

  return new Promise<CodemodeRunResult>((resolve) => {
    let worker: Worker | undefined;
    let settled = false;
    let finalizingResult = false;
    let toolCalls = 0;

    const finish = (
      ok: boolean,
      text: string,
      toolOutput?: {
        id: string;
        totalChars: number;
        sourceTruncated: boolean;
      },
    ): void => {
      if (settled || finalizingResult) return;
      settled = true;
      input.signal?.removeEventListener("abort", onOuterAbort);
      if (!nestedAbort.signal.aborted) {
        // 脚本成功结束也一样：没被 await 的嵌套调用不能继续偷偷跑
        nestedAbort.abort(new Error("codemode 脚本已结束"));
      }
      releaseSlot();
      if (worker) {
        // terminate() 返回 Promise<number>；失败/已退出不该影响已经定下的结果
        void worker.terminate().catch(() => undefined);
      }
      resolve({
        ok,
        text,
        isError: !ok,
        durationMs: elapsedSince(startedAt),
        toolCalls,
        ...(toolOutput ? { toolOutput } : {}),
      });
    };

    async function finalizeResult(ok: boolean, text: string): Promise<void> {
      if (settled) return;
      const draft = input.outputDraft;
      if (!draft) {
        finish(ok, text);
        return;
      }
      finalizingResult = true;
      let finalText = text;
      let handle: ToolOutputHandle | undefined;
      try {
        if (!ok) {
          await draft.discard().catch(() => undefined);
        } else if (draft.totalChars > CODEMODE_MAX_OUTPUT_CHARS) {
          const totalChars = draft.totalChars;
          try {
            handle = await draft.commit();
          } catch {
            handle = undefined;
          }
          finalText = buildCodemodePreview({
            text,
            totalChars,
            ...(handle ? { handle } : {}),
          });
        } else {
          await draft.discard().catch(() => undefined);
        }
      } finally {
        finalizingResult = false;
        finish(
          ok,
          finalText,
          handle
            ? {
                id: handle.id,
                totalChars: handle.totalChars,
                sourceTruncated: handle.sourceTruncated,
              }
            : undefined,
        );
      }
    }

    function onOuterAbort(): void {
      finish(false, "脚本已取消（run 级取消）。");
    }

    if (input.signal) {
      input.signal.addEventListener("abort", onOuterAbort, { once: true });
      if (input.signal.aborted) {
        onOuterAbort();
        return;
      }
    }

    try {
      worker = new Worker(CODEMODE_WORKER_SOURCE, {
        eval: true,
        workerData: {
          code: input.code,
          entryUrl: paths.entryUrl,
          wasm,
          timeoutMs,
          memoryLimitBytes: CODEMODE_MEMORY_LIMIT_BYTES,
          maxOutputChars: CODEMODE_MAX_OUTPUT_CHARS,
          captureOutput: input.outputDraft !== undefined,
          toolNames: input.catalog.entries.map((entry) => entry.name),
        },
      });
    } catch (error) {
      finish(false, `codemode 无法启动：\n${messageOf(error)}`);
      return;
    }

    worker.on("message", (message: WorkerMessage) => {
      if (settled || message === null || typeof message !== "object") return;
      if (message.type === "output") {
        if (input.outputDraft && typeof message.text === "string") {
          input.outputDraft.append(message.text);
        }
        return;
      }
      if (message.type === "result") {
        const text = typeof message.text === "string" ? message.text : "";
        void finalizeResult(message.ok === true, text);
        return;
      }
      if (message.type === "rpc") {
        void handleRpc(message);
      }
    });

    worker.on("error", (error) => {
      finish(false, `codemode worker 出错：\n${messageOf(error)}`);
    });

    worker.on("exit", (code) => {
      if (!settled) {
        finish(false, `codemode worker 意外退出（exit code ${code}）。`);
      }
    });

    async function handleRpc(message: WorkerRpcMessage): Promise<void> {
      const id = typeof message.id === "number" ? message.id : -1;
      const args = Array.isArray(message.args) ? message.args : [];
      try {
        let value: unknown;
        if (message.method === "api") {
          value = answerCodemodeApi(input.catalog, args);
        } else if (message.method === "searchTools") {
          value = searchCodemodeTools(input.catalog, args[0], args[1]);
        } else if (message.method === "call") {
          if (toolCalls >= CODEMODE_MAX_TOOL_CALLS) {
            finish(
              false,
              `脚本调用的工具次数超过上限（${CODEMODE_MAX_TOOL_CALLS} 次），已停止。`,
            );
            return;
          }
          toolCalls += 1;
          value = await callToolFromCatalog(args);
        } else {
          throw new Error(
            `未知的 codemode 宿主调用：${String(message.method)}`,
          );
        }
        if (!settled && worker) {
          worker.postMessage({ type: "rpcResult", id, ok: true, value });
        }
      } catch (error) {
        if (!settled && worker) {
          worker.postMessage({
            type: "rpcResult",
            id,
            ok: false,
            error: messageOf(error),
          });
        }
      }
    }

    async function callToolFromCatalog(
      args: unknown[],
    ): Promise<CodemodeToolResult> {
      const name = args[0];
      const toolArgs = args[1];
      if (typeof name !== "string" || !input.catalog.byName.has(name)) {
        return {
          text: `没有叫「${String(name)}」的可调用工具。可以用 api() / searchTools() 查目录。`,
          isError: true,
        };
      }
      if (!isPlainObject(toolArgs)) {
        return {
          text: `工具「${name}」的参数必须是一个对象（收到 ${typeof toolArgs}）。`,
          isError: true,
        };
      }
      if (!input.callTool) {
        return {
          text: "当前没有接入工具执行（C69 切片 2 只接了发现）。",
          isError: true,
        };
      }
      try {
        const result = await input.callTool({
          name,
          args: toolArgs,
          signal: nestedAbort.signal,
        });
        return normalizeToolResult(result);
      } catch (error) {
        // 约定是不抛进脚本：流水线漏上来的异常也包成 isError:true 的结果对象
        return { text: messageOf(error), isError: true };
      }
    }
  });
}

/**
 * 完整输出超过 codemode 自己的 20k 预览上限时：模型看到开头 + 输出件提示，
 * 完整文本在输出件里（20k 上限是 codemode 的「模型预览」预算，不是采集上限）。
 */
function buildCodemodePreview(input: {
  text: string;
  totalChars: number;
  handle?: ToolOutputHandle;
}): string {
  return fitPreviewWithNotice({
    previewBody: input.text,
    suffix: "",
    side: "head",
    maxChars: CODEMODE_MAX_OUTPUT_CHARS,
    buildNotice: (shownChars) =>
      buildOutputNotice({
        ...(input.handle ? { id: input.handle.id } : {}),
        totalChars: input.totalChars,
        shownChars,
        shownLabel: "开头",
        sourceTruncated: false,
        saveFailed: input.handle === undefined,
      }),
  });
}

/** 把流水线给的返回值收窄成脚本可见的固定对象（不改工具内部的 ToolResult） */
export function normalizeToolResult(result: unknown): CodemodeToolResult {
  if (!isPlainObject(result)) {
    return { text: "工具返回了一个非对象结果。", isError: true };
  }
  const text = typeof result.text === "string" ? result.text : "";
  const isError = result.isError === true;
  if (!("details" in result) || result.details === undefined) {
    return { text, isError };
  }
  return { text, details: result.details, isError };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
