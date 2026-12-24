// 扩展骨架。_ 开头的文件不会被当作扩展加载，可以放心放在同一目录。
// 真正启用时复制成 my-extension.ts（文件名去掉 .ts 就是扩展 id）。
import type { ExtensionApi } from "@/lib/extensions";

export default function myExtension(statve: ExtensionApi) {
  // 三选一或全写：在初始化函数返回之前注册。
  // statve.registerTool({ name: "my_tool", description: "做什么", parameters: { type: "object" }, execute: () => "结果" });
  // statve.registerCommand({ name: "my-command", description: "做什么", handler: () => ({ kind: "success", text: "完成" }) });
  // statve.on("tool_call", () => undefined);
  void statve;
}
