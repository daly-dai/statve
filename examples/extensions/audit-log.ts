// 只读事件：把工具结束与轮次结束写成 JSON 行。
//
// 日志默认在 ~/.statve/logs/extensions-audit.log；可用环境变量
// STATVE_EXTENSION_AUDIT_LOG 指向别的文件（STATVE_HOME 会作为数据根参与默认值）。
// 只读事件不 await：这里的同步 appendFileSync 是为了每行完整、顺序稳定；
// 别在观察 handler 里做长网络请求。
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionApi } from "@/lib/extensions";

function auditFile(): string {
  const explicit = process.env.STATVE_EXTENSION_AUDIT_LOG?.trim();
  if (explicit) return explicit;
  const dataRoot =
    process.env.STATVE_HOME?.trim() || join(homedir(), ".statve");
  return join(dataRoot, "logs", "extensions-audit.log");
}

function writeRecord(record: Record<string, unknown>): void {
  try {
    const file = auditFile();
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  } catch (error) {
    // 写日志失败不应该拖垮对话；只在控制台留下一条提示。
    console.warn(
      `[extensions-audit] 写日志失败：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

export default function auditLog(statve: ExtensionApi) {
  statve.on("tool_execution_end", (event) => {
    writeRecord({
      type: "tool_execution_end",
      at: new Date().toISOString(),
      sessionId: event.sessionId,
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      isError: event.isError,
      ...(event.parentToolCallId
        ? { parentToolCallId: event.parentToolCallId }
        : {}),
    });
  });

  statve.on("turn_end", (event) => {
    writeRecord({
      type: "turn_end",
      at: new Date().toISOString(),
      sessionId: event.sessionId,
      turn: event.turn,
    });
  });
}
