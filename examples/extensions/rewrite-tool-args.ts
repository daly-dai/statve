// tool_call + rewrite：把 read_file 的 limit 压到上限内。
// 返回值是整份新参数；直接改 event.args 不生效。
import type { ExtensionApi } from "@/lib/extensions";

const MAX_READ_LIMIT = 400;

export default function limitReadSize(statve: ExtensionApi) {
  statve.on("tool_call", (event) => {
    if (event.toolName !== "read_file") return undefined;
    const limit = event.args.limit;
    if (typeof limit !== "number" || limit <= MAX_READ_LIMIT) return undefined;
    return {
      action: "rewrite",
      args: { ...event.args, limit: MAX_READ_LIMIT },
      reason: `单次 read_file 最多读取 ${MAX_READ_LIMIT} 行`,
    };
  });
}
