// tool_call + block：在工具执行前拦住对 .env / .env.* 的读取和修改。
//
// 注意：这里只检查文件工具的 path 参数。bash 之类不经过 path 的路径
// （例如 `cat .env`）需要有意识地另写规则，不能假装它已经被保护。
import type { ExtensionApi } from "@/lib/extensions";

const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"]);
const ENV_PATH = /(^|[\\/])\.env(?:\.|$)/;

export default function protectEnv(statve: ExtensionApi) {
  statve.on("tool_call", (event) => {
    if (!FILE_TOOLS.has(event.toolName)) return undefined;
    if (typeof event.args.path !== "string") return undefined;
    if (!ENV_PATH.test(event.args.path)) return undefined;
    return { action: "block", reason: "不允许读取或修改 .env 文件" };
  });
}
