// ============================================================
// lib/codemode/worker-source —— 工作线程里跑的源码（字符串）
// ============================================================
// 为什么要内联字符串：C69 探针 P1 验证过——Next 生产构建里不依赖 Turbopack
// 打包 worker 文件 / wasm 资源，主线程把编译好的 WebAssembly.Module 传进来，
// worker 用文件 URL 动态 import 包入口即可（详案 2.17）。
//
// 这个字符串里只有运行期代码，不能引用模块里的任何名字；参数全部走 workerData。
// 无模板字符串 / 无 ${}，避免套在 String.raw 里时被转义。
// ============================================================

export const CODEMODE_WORKER_SOURCE = String.raw`
"use strict";
const { parentPort, workerData } = require("node:worker_threads");
const { performance } = require("node:perf_hooks");

function messageOf(error) {
  if (error && typeof error === "object" && "message" in error) {
    return String(error.message);
  }
  return String(error);
}

function describeError(error) {
  if (error && typeof error === "object") {
    if (typeof error.stack === "string" && error.stack.trim().length > 0) {
      return error.stack.slice(0, 3000);
    }
    if ("message" in error) return messageOf(error);
  }
  return String(error);
}

function identifierOf(name) {
  let identifier = "";
  for (const character of name) {
    const valid =
      identifier.length === 0
        ? /^[A-Za-z_$]$/.test(character)
        : /^[A-Za-z0-9_$]$/.test(character);
    identifier += valid ? character : "_";
  }
  return identifier.length > 0 ? identifier : "_";
}

async function run() {
  const { QuickJS } = await import(workerData.entryUrl);
  const maxOutputChars = workerData.maxOutputChars;
  const captureOutput = workerData.captureOutput === true;
  const truncationNote = "…（输出超过上限，已截断）";

  // ---- 只累计"控制权在 QuickJS 手里"的时间：等工具 / 等审批不计入 ----
  let computeUsedMs = 0;
  let segmentStart = 0;
  let deadline = Infinity;
  let timedOut = false;
  const interruptHandler = () => {
    // 预置 prelude / 创建 VM 时还没开始算预算（segmentStart === 0），别误伤。
    if (segmentStart === 0) return false;
    if (performance.now() > deadline) {
      timedOut = true;
      return true;
    }
    return false;
  };
  const beginSegment = () => {
    if (computeUsedMs >= workerData.timeoutMs) {
      timedOut = true;
      throw new Error("脚本计算预算已用完");
    }
    segmentStart = performance.now();
    deadline = segmentStart + Math.max(0, workerData.timeoutMs - computeUsedMs);
  };
  const endSegment = () => {
    if (segmentStart !== 0) {
      computeUsedMs += performance.now() - segmentStart;
      segmentStart = 0;
    }
  };

  const vm = await QuickJS.create({
    wasm: workerData.wasm,
    memoryLimit: workerData.memoryLimitBytes,
    interruptHandler,
  });

  let finished = false;
  function sendResult(ok, text) {
    if (finished) return;
    finished = true;
    parentPort.postMessage({ type: "result", ok, text });
    try {
      vm.dispose();
    } catch (error) {
      // VM 已经不可用时别让收尾覆盖真正的脚本错误
    }
  }
  function describeFailure(error) {
    if (timedOut) {
      return "脚本超时：计算时间超过 " + workerData.timeoutMs + "ms（等待工具/审批的时间不计入）。";
    }
    const message = describeError(error);
    if (message.includes("out of memory")) {
      return "脚本失败：内存超过上限（" + workerData.memoryLimitBytes + " 字节）。\n" + message;
    }
    return "脚本失败：\n" + message;
  }

  // ---- 别名：tools.my_tool → 原始名 my-tool；原始名本身仍可用 tools["my-tool"] ----
  const rawNames = new Set(workerData.toolNames);
  const aliases = Object.create(null);
  for (const name of workerData.toolNames) {
    const id = identifierOf(name);
    if (id !== name && !rawNames.has(id) && aliases[id] === undefined) {
      aliases[id] = name;
    }
  }

  // ---- 发现 / 工具调用的 RPC：宿主函数返回 QuickJS promise，响应回来后 drain jobs ----
  let rpcSeq = 1;
  const pending = new Map();
  let wake = null;
  function notifyWake() {
    if (wake !== null) {
      const resolve = wake;
      wake = null;
      resolve();
    }
  }

  const hostCall = vm.newFunction("__codemodeHostCallRaw", (methodHandle, payloadHandle) => {
    const method = methodHandle.toString();
    let args = [];
    try {
      const parsed = JSON.parse(payloadHandle.toString());
      if (Array.isArray(parsed)) args = parsed;
    } catch (error) {
      args = [];
    }
    const deferred = vm.newPromise();
    const id = rpcSeq;
    rpcSeq += 1;
    pending.set(id, deferred);
    parentPort.postMessage({ type: "rpc", id, method, args });
    return deferred.handle;
  });
  vm.setProp(vm.global, "__codemodeHostCallRaw", hostCall);

  // C44：把完整脚本输出边产生边送回宿主（只发不等，预览仍由 MAX_OUTPUT 限制）。
  // 用同步 host function 而不是 await：push 必须是同步的，不能为落盘打断脚本。
  const hostOutput = vm.newFunction(
    "__codemodeHostOutputRaw",
    (textHandle) => {
      if (captureOutput) {
        parentPort.postMessage({ type: "output", text: textHandle.toString() });
      }
      return vm.undefined;
    },
  );
  vm.setProp(vm.global, "__codemodeHostOutputRaw", hostOutput);

  const prelude = [
    "(function () {",
    "  var MAX_OUTPUT = " + Number(maxOutputChars) + ";",
    "  var CAPTURE = " + (captureOutput ? "true" : "false") + ";",
    "  var TRUNCATION_NOTE = " + JSON.stringify(truncationNote) + ";",
    "  var aliases = " + JSON.stringify(aliases) + ";",
    "  var outputs = [];",
    "  var outputChars = 0;",
    "  var truncated = false;",
    "  var rawCount = 0;",
    "  function sliceSafe(text, max) {",
    "    if (text.length <= max) return text;",
    "    if (max <= 0) return '';",
    "    var end = max;",
    "    var code = text.charCodeAt(end - 1);",
    "    if (code >= 0xD800 && code <= 0xDBFF) end -= 1;",
    "    return text.slice(0, end);",
    "  }",
    "  function toText(value) {",
    "    if (typeof value === 'string') return value;",
    "    if (value === undefined) return '';",
    "    try { return JSON.stringify(value, null, 2); } catch (error) { return String(value); }",
    "  }",
    "  function push(text) {",
    "    if (text.length === 0) return;",
    "    if (CAPTURE) {",
    "      __codemodeHostOutputRaw((rawCount > 0 ? '\\n' : '') + text);",
    "      rawCount += 1;",
    "    }",
    "    if (truncated) return;",
    "    var room = MAX_OUTPUT - outputChars;",
    "    if (text.length <= room) { outputs.push(text); outputChars += text.length + 1; return; }",
    "    if (room > 0) outputs.push(sliceSafe(text, room));",
    "    outputChars = MAX_OUTPUT;",
    "    truncated = true;",
    "    outputs.push(TRUNCATION_NOTE);",
    "  }",
    "  globalThis.text = function () {",
    "    for (var index = 0; index < arguments.length; index += 1) push(toText(arguments[index]));",
    "  };",
    "  async function invoke(method, args) {",
    "    var payload;",
    "    try { payload = JSON.stringify(args); } catch (error) { throw new Error('参数无法转换成 JSON：' + error.message); }",
    "    var encoded = await __codemodeHostCallRaw(method, payload);",
    "    return JSON.parse(encoded);",
    "  }",
    "  globalThis.api = function () {",
    "    return invoke('api', Array.prototype.slice.call(arguments));",
    "  };",
    "  globalThis.searchTools = function (query, options) {",
    "    return invoke('searchTools', [query, options === undefined ? {} : options]);",
    "  };",
    "  var tools = new Proxy(Object.create(null), {",
    "    get: function (_target, property) {",
    "      if (typeof property !== 'string' || property === 'then' || property === 'toJSON') return undefined;",
    "      var name = Object.prototype.hasOwnProperty.call(aliases, property) ? aliases[property] : property;",
    "      return function (args) { return invoke('call', [name, args === undefined ? {} : args]); };",
    "    },",
    "  });",
    "  Object.defineProperty(globalThis, 'tools', { value: tools, enumerable: false, writable: false, configurable: false });",
    "  Object.defineProperty(globalThis, '__codemodeOutputs', {",
    "    value: function () { return { pieces: outputs.slice(), truncated: truncated, rawCount: rawCount }; },",
    "    enumerable: false, writable: false, configurable: false,",
    "  });",
    "})();",
  ].join("\n");

  vm.evalCode(prelude, "codemode-prelude.js");

  let scriptSettled = false;
  let scriptOutcome = null;
  const scriptSource = "(async () => {\n" + workerData.code + "\n})()";
  let scriptPromise;
  try {
    beginSegment();
    try {
      scriptPromise = vm.evalCode(scriptSource, "codemode-script.js");
    } finally {
      endSegment();
    }
  } catch (error) {
    sendResult(false, describeFailure(error));
    return;
  }

  function drainJobs() {
    beginSegment();
    try {
      vm.executePendingJobs();
    } finally {
      endSegment();
    }
  }

  vm.resolvePromise(scriptPromise).then((outcome) => {
    scriptSettled = true;
    scriptOutcome = outcome;
    notifyWake();
  });

  async function handleRpcResult(message) {
    const deferred = pending.get(message.id);
    if (!deferred) return;
    pending.delete(message.id);
    if (message.ok === true) {
      let encoded = JSON.stringify(message.value);
      if (encoded === undefined) encoded = "null";
      deferred.resolve(vm.newString(encoded));
    } else {
      deferred.reject(vm.newError(message.error === undefined ? "宿主调用失败" : String(message.error)));
    }
    try {
      drainJobs();
      await Promise.resolve();
      notifyWake();
    } catch (error) {
      sendResult(false, describeFailure(error));
    }
  }

  parentPort.on("message", (message) => {
    if (!message || message.type !== "rpcResult") return;
    void handleRpcResult(message);
  });

  try {
    drainJobs();
  } catch (error) {
    sendResult(false, describeFailure(error));
    return;
  }
  await Promise.resolve();

  while (!scriptSettled) {
    if (pending.size === 0) {
      // 已经没有宿主调用在等待，而脚本的 promise 还没 settle —— 它等的是一个
      // 永远不会有人 resolve 的 Promise。不能无限挂着（那会绕过计算预算）。
      sendResult(
        false,
        "脚本停在一个永远不会完成的 Promise 上：当前没有任何工具 / 审批 / 发现调用在等待。",
      );
      return;
    }
    await new Promise((resolve) => {
      wake = resolve;
    });
    await Promise.resolve();
  }

  if ("error" in scriptOutcome) {
    const text = scriptOutcome.error.consume((handle) => handle.toString());
    sendResult(false, "脚本失败：\n" + text);
    return;
  }

  const value = scriptOutcome.value.consume((handle) => vm.dump(handle));
  const outputState = vm
    .evalCode("__codemodeOutputs()", "codemode-output.js")
    .consume((handle) => vm.dump(handle));

  const pieces = Array.isArray(outputState && outputState.pieces)
    ? outputState.pieces.slice()
    : [];
  if (value !== undefined) pieces.push(formatValue(value));
  if (captureOutput && value !== undefined) {
    const rawCount = Number(outputState && outputState.rawCount) || 0;
    parentPort.postMessage({
      type: "output",
      text: (rawCount > 0 ? "\n" : "") + formatValue(value),
    });
  }
  let text = pieces.join("\n");
  let streamTruncated = Boolean(outputState && outputState.truncated);
  const limit = Math.max(
    0,
    maxOutputChars - (captureOutput ? 0 : truncationNote.length + 1),
  );
  if (text.length > limit) {
    text = sliceSafe(text, limit);
    streamTruncated = true;
  }
  if (!captureOutput && streamTruncated) {
    text = text.length > 0 ? text + "\n" + truncationNote : truncationNote;
  }
  if (text.length === 0) text = "（脚本执行完成，没有输出）";
  sendResult(true, text);
}

function formatValue(value) {
  if (typeof value === "string") return value;
  try {
    const encoded = JSON.stringify(value, null, 2);
    if (encoded !== undefined) return encoded;
  } catch (error) {
    // BigInt / 循环引用等不是非法返回值；退回到 String，别因此报错
  }
  return String(value);
}

function sliceSafe(text, max) {
  if (text.length <= max) return text;
  if (max <= 0) return "";
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

run().catch((error) => {
  parentPort.postMessage({
    type: "result",
    ok: false,
    text: "codemode worker 无法启动：\n" + describeError(error),
  });
});
`;
