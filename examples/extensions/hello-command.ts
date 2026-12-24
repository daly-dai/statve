// registerCommand：输入 /hello 小明 直接执行，不经过模型；文本结果会作为
// 一条「命令结果」系统播报留在对话里（写进会话记录、不发给模型）。
// supportsInlineArgs: true 表示面板选中时只补 `/hello `，等你输入名字。
import type { ExtensionApi } from "@/lib/extensions";

export default function helloCommand(statve: ExtensionApi) {
  statve.registerCommand({
    name: "hello",
    description: "向某人问好（不经过模型）",
    aliases: ["greet"],
    supportsInlineArgs: true,
    inputHint: "名字",
    handler({ rawInput }) {
      const who = rawInput.trim() || "世界";
      return { kind: "success", text: `你好，${who}！` };
    },
  });
}
