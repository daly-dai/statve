// before_agent_start：每次 run 装配系统提示词时追加一段规则。
// 只能追加；不会改已有提示词，也不会改消息或工具清单。
import type { ExtensionApi } from "@/lib/extensions";

const HOUSE_RULES = `
## 本机工作约定（house-rules 扩展）
- 修改前先读相关文件，不要凭猜测改代码。
- 先给结论，再给关键依据。
`;

export default function houseRules(statve: ExtensionApi) {
  statve.on("before_agent_start", (event) => {
    if (event.systemPrompt.includes("house-rules 扩展")) return undefined;
    return { systemPromptAppend: HOUSE_RULES };
  });
}
