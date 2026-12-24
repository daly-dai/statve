// tool_result：工具正常返回后，把文本块里的 sk-… 打码。
// 只覆盖 content，保留工具给出的 details。
import type { ExtensionApi } from "@/lib/extensions";

const SECRET = /sk-[A-Za-z0-9_-]+/g;
const MASK = "sk-***";

export default function redactSecrets(statve: ExtensionApi) {
  statve.on("tool_result", (event) => {
    let changed = false;
    const content = event.result.content.map((block) => {
      const text = block.text.replace(SECRET, MASK);
      if (text !== block.text) changed = true;
      return { ...block, text };
    });
    return changed ? { content } : undefined;
  });
}
