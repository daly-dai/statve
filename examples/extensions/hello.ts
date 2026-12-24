// 最小扩展：给模型加一把 hello 工具。
// 复制到 ~/.statve/extensions/hello.ts，重启或敲 /reload 后生效。
import type { ExtensionApi } from "@/lib/extensions";

export default function helloExtension(statve: ExtensionApi) {
  statve.registerTool({
    name: "hello",
    description: "向用户问好，并把名字原样回显出来",
    parameters: {
      type: "object",
      properties: {
        who: { type: "string", description: "要问候的人或称呼" },
      },
      required: ["who"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    guidelines: ["用户明确要求用 hello 问好时再调用它。"],
    execute(args) {
      const who =
        typeof args.who === "string" && args.who.trim()
          ? args.who.trim()
          : "世界";
      return `你好，${who}！`;
    },
  });
}
