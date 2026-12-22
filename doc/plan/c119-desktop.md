# C119 桌面版预研

> **状态：2026-12-22 预研材料 · ⛔ 未定案。** 这里只有「事实 + 候选路线 + 待拍板」，详细设计、验收还没有写（没定路线，不能写）。
> 触发：用户 2026-12-22「帮我预研一下桌面端」，随后「不行的话 你就参考一下 其他项目 譬如dsh 别在呢边空想」；同日再追问「没有其他的方案吗」⇒ 第二轮补的候选在**第十一节**。
> 下面标「本机实测」的数字是 2026-12-22 在这台 Windows 机器上的静态统计，**不等于安装包下载体积**；外部文档全部检索于同一天，官方来源列在最后一节。**没有做过任何运行验证**（没起 Electron 原型）——这一点在「缺什么才能定案」里再说一次。

## 一、需求（池子行原文）

| # | 做什么 | 依据 | 详细设计 · 验收 |
|---|---|---|---|
| C119 | **桌面版**（把 statve 从本地 Web 应用做成桌面应用）：⚠️ **只是「可以考虑」**——要不要做、做成什么样、用什么技术（Electron / Tauri 这类把网页包成桌面程序的外壳）都还没调研没定 | 用户 2026-12-22：「干掉吧 倒是可以考虑一下 桌面版」（同一轮里决定不做 C26 TTY 终端、只做图形界面） | —（未定案） |

## 二、先看清楚：今天的 statve 是怎么跑起来的

```
今天：终端里 `pnpm dev` ──▶ Next 服务 :3000 ──▶ 浏览器访问 http://localhost:3000
```

- 启动方式没有别的：`package.json:5-16` 只有 `next dev` / `next build` / `next start`（README.md 的「快速开始」也是终端 + 浏览器）。
- 前端一律用**相对路径**请求本站 `/api/...`（例：`app/services/chat/index.ts:86-92` 的 `/api/chat/run/stream`；整个 `app/` 下搜不到写死的 `localhost:3000`）。⇒ 换端口不会打断它。
- 数据根默认 `~/.statve`（`STATVE_HOME` 可覆盖，`lib/config/index.ts:117`），会话 JSONL 在那里。
- **有三处路径挂在「进程从哪个目录启动」上**：repoBaselines `.repo-updates`、repoLogs `workspace/更新日志`（`lib/config/index.ts:143-151`）；codemode 用 `process.cwd()/package.json` 解析 `quickjs-wasi`（`lib/codemode/index.ts:103-110`）。桌面化成子进程后，cwd（当前工作目录）不再等于仓库根——这三处会先炸。
- 服务端真的在用本机能力：
  - `bash` 起 `cmd /d /s /c`（Windows）或 `bash -c`，杀进程用 `taskkill`（`lib/tools/bash/bash-runner/index.ts:152-158`、`:201-205`）
  - 打开工作空间文件夹：`explorer.exe`（`app/api/workspaces/open/route.ts:56-65`）
  - MCP 的 stdio（标准输入输出）连接直接 spawn `npx -y ...`，依赖 PATH（`lib/mcp/manager/stdio/index.ts:137-140`）
  - codemode 起 Node 的 `worker_threads`（同一进程里的工作线程）+ QuickJS（一个用 WebAssembly 跑的 JS 引擎）执行脚本（`lib/codemode/index.ts:98-120`）
  - 流式回答走 SSE（Server-Sent Events，服务器持续往一条 HTTP 连接里推事件）：`app/api/chat/_lib/stream-response.ts` + `app/api/chat/run/stream/route.ts`
- Next 16.5.0 要求 Node ≥ 20.9.0（`node_modules/next/package.json` 的 `engines`）；本机 Node v22.22.0。
- `next.config.ts` 是空的——**没有** `output: 'standalone'`（Next 的「只产出运行必需文件」的打包模式）。

**结论（一句话）**：不能靠 `file://` 打开一个静态页面就当桌面端。服务端路由要读写文件、起子进程、做流式推送，所以**至少得有一个 Node 进程在本地跑着**。要么原样跑现有 Next 服务，要么把后端重写——重写与「参考 DSH」不是一条路，不在本轮考虑里。

## 三、三个参考项目实际是怎么做的（一手）

### 3.1 DeepSeek Harness（DSH）—— Electron 壳 + 本地 Host 服务

来源：本地源码 `E:\agents-read\deepseek-harness`（0.3.0-rc.4）的 `apps/desktop`、`apps/desktop-host`；以及本机安装目录 `D:\deepseek-harness\resources`。

```
双击 exe
  └─ Electron 主进程
       ├─ spawn 一个「Electron 的 Node 模式」子进程，跑本机 Host（127.0.0.1，端口由系统随机分配）
       └─ BrowserWindow 加载 dsh-app://app/（包内打包好的静态前端）
             └─ /api 等请求由主进程带凭据转发给 Host
```

- **壳**：Electron `^44.11.5` + electron-builder `^26.17.0` + electron-updater `^6.8.9`（`apps/desktop/package.json`）。
- **进程**：Electron 主进程**用 `process.execPath`（Electron 自己的可执行文件）起子进程**，并给它环境变量 `ELECTRON_RUN_AS_NODE=1`（也就是「让 Electron 只当 Node 用，不开窗口」）；不是另装一个 node，也不是 `utilityProcess`（`apps/desktop/src/node-environment.ts:12-17`；`host-process.ts:254-272`；README.md:154）。
- **本地服务**：子进程带参数 `--no-open --host 127.0.0.1 --port 0` 启动，**端口由操作系统随机分配**（避免和 Web 版的 3080 撞）；启动就绪后通过 Node IPC（父子进程间通信，stdio 的第 4 项 `'ipc'`）把 URL 回报给主进程（`apps/desktop-host/src/index.ts:57-62`、`:176-179`；`apps/desktop/src/host-process.ts:258-272`）。
- **前端**：不是 `http://` 页面，而是 Electron 注册的自定义协议 `dsh-app://app/`：静态资源从应用包里的 `dsh-web-frontend/dist` 取，其余请求由主进程带凭据转发给本机 Host（`apps/desktop/src/main.ts:870-886`）。
- **安全**：每次启动给 Host 生成**随机凭据**，经 IPC 下发；主进程持有、渲染页拿不到（README.md:40-44）。
- **生命周期**：关窗口默认不退出而是隐藏到托盘；退出前会问 Host「有没有在跑的任务」，有就弹确认（README.md:78-88）。
- **数据目录**：`~/.dsh`（`DSH_HOME` 可覆盖）；Desktop 独占 `profiles/desktop`。
- **更新**：electron-updater；**本机 `D:\deepseek-harness\resources\app-update.yml` 写着 `provider: generic`、`channel: stable`**、还有发布者证书名。Windows 是 NSIS 安装包（electron-builder-config 用 asar、files、extraResources：`electron-builder-config.mjs:134,151-177`）。
- **体积（本机实测，已解包安装目录）**：总计 1,123.2 MB —— `app.asar` 233.5 MB、`app.asar.unpacked` 263.3 MB、`resources/runtime` 257.9 MB。runtime 里带**独立 Node 24.22.3、pnpm 11.28.5、Python 3.12.14**（`resources/runtime/versions.json` 等）。**这是完整产品的重量（含给插件/Office 用的运行时），不是 statve 必须背的重量。**
- **代码量**：`apps/desktop/src` 下 80 多个源文件（`main.ts` 94 KB），配了托盘、更新对话框、快捷键、诊断……⇒ **完整桌面产品远不止一个 BrowserWindow。**
- **对我们最有借鉴价值的 4 条**：① Electron 的 Node 模式子进程跑「本来就能在 Node 跑的本地服务」；② `--port 0` 随机端口 + 只绑 `127.0.0.1`；③ 启动就绪用 IPC 回传；④ 每次启动发随机凭据（因为本机 HTTP 服务会被别的网页碰到，见第四节末）。

### 3.2 pi-web —— 没有壳：CLI 起 Next + 自动开浏览器

来源：本地源码 `E:\agents-read\pi-web`（0.22.2）。

- `pi-web` 命令 `spawn(process.execPath, [next bin, ...])` 起 `next start`，默认 `127.0.0.1:30141`，**等首页能访问了再打开系统浏览器**（`bin/pi-web.js:122-171`；`bin/pi-web-options.js:134-139`）。
- 管理子进程生命周期：SIGINT/SIGTERM 转发、5 秒超时强杀、Windows 用 `taskkill /T /F`；有 `stop/open/status` 子命令（`bin/process-lifecycle.js:59-89`；`bin/pi-web-commands.js`）。
- 更新：`pi-web update` 走 npm 全局安装最新版（`bin/pi-web-update.js`）。
- `package.json` 里**没有** Electron/Tauri/Wails；`downloads/`、`scripts/` 是空的 ⇒ **它没有做桌面壳**（未找到尝试痕迹）。
- 它和 statve 现状最像：**一个 Node 启动器 + 浏览器**。说明「把今天的样子包装得能双击」可以完全不碰 Electron。

### 3.3 Reasonix —— Wails（Go + 系统 WebView）

来源：本地源码 `E:\codeRead\DeepSeek-Reasonix` 的 `desktop/`。

- 桌面是 Wails v2.12.0（Go 的桌面框架，用系统自带的网页控件 WebView 显示界面：Windows 上是 WebView2），见 `desktop/go.mod`、`desktop/wails.json`、`desktop/README.md:28-43`。
- **它的后端本来就是 Go**：Go 的控制层直接绑定给 WebView，前端 `go:embed` 进二进制，**没有本地 HTTP 服务**（`desktop/main.go:33-34`、`:105-120`；README.md:3-6）。
- 单文件 `reasonix-desktop.exe` 本机实测 76.2 MB；自更新是 latest.json + minisign 验签 + selfupdate（README.md:98-121）。
- **对 statve 的意义**：它省下的体积是因为**后端是 Go 写的**。statve 后端是 Next.js（Node），照抄 Wails 要么用 Go/Rust 重写后端，要么在 Wails 壳里再带一个 Node 运行时——那就不省了，也不比 Electron 简单。
- Tauri（Rust 宿主 + 系统 WebView）同理：官方 Next.js 指南只支持**静态导出**（`output: 'export'`，没有服务端），并写明 *Tauri doesn't support server-based solutions*；要保留服务端就得自己带 Node 的 sidecar（随包分发的额外程序），官方示例用的是 `@yao-pkg/pkg` 打包 Node 应用；Node 自带的单文件方案 SEA 目前仍是 Stability 1.1（活跃开发中，非稳定）。

## 四、候选路线对照（事实 + 取舍）

| 路线 | 做成什么样 | 后端要重写吗 | 优点 | 代价 / 风险 | 参考 |
|---|---|---|---|---|---|
| **A. Electron 壳 + 本地 Next**（DSH 同构的简化版） | 双击 exe → 主进程 spawn 子进程跑 Next 生产服务（127.0.0.1 随机端口）→ BrowserWindow 打开 `http://127.0.0.1:端口` | 不用；Next 加 `output: 'standalone'`，处理包内路径 | 单一语言 TS；Electron 自带 Chromium + Node，用户不用装 Node；DSH 验证过同构做法；官方更新器成熟 | 安装包大：Electron 官方说「多数 Electron 应用超过 100 MB、压缩后通常 80–100 MB」；检索日官方 v45.8.2 的 `win32-x64` zip（**仅框架、不含应用**）151.3 MiB。要学主进程 / preload（预加载脚本）/ 打包 / 签名；要做到 DSH 那种完成度还得有托盘、退出确认、单实例、凭据 | DSH |
| **B. Tauri 2 壳 + Node sidecar** | Rust 壳用系统 WebView2 显示界面，同时带一个 Node 程序跑 Next | 不用重写后端，但要多维护一个 Node sidecar | 壳本身很小（官方：最小 Tauri 应用可小于 600 KB） | 要同时会 Rust 和 TS；官方 Next 指南不支持 server 方案；要自己带 Node（检索时 Node 26 `win-x64` zip 约 41 MB，另加 Next 产物）；Windows 10 可能缺 WebView2（Win11 预装；官方说可带约 2 MB 的引导器或 >250 MB 的固定版运行时）；更新要自备签名密钥和更新源 | Tauri 官方文档 |
| **C. 不做壳：pi-web 式启动器 + PWA** | 一条启动脚本/命令：起 Next 服务 → 自动开浏览器；再加 manifest（Web 应用清单），在 Edge/Chrome 里「安装应用」得到独立窗口；Edge 可设随 Windows 登录自启 | 不用 | 成本最低、最接近现有 pi-web 形态；不加新运行时；不写桌面壳代码 | 不是「安装包」：没有应用身份/签名/自动更新体系；仍依赖本机 Node；状态栏等浏览器 UI 仍可能出现；要自己管理服务启停与端口；PWA 不是装上就离线（离线由 Service Worker 缓存决定，后端仍要本机服务在跑） | pi-web + MDN/Edge |
| **D. 不做**（保持现状） | 终端 + 浏览器 | 不用 | 零成本 | 要开终端；关掉终端服务就停 | 现状 |

**两条 A/C 都要面对的安全事实**：Next 的 `next dev` / `next start` **默认 hostname 是 `0.0.0.0`**（监听所有网卡），桌面场景应显式 `-H 127.0.0.1`。而且本机 HTTP 服务会被用户浏览器里的任意网页「顺手」发请求——CSRF（跨站请求伪造：恶意网页借你浏览器向 localhost 发状态变更请求）、DNS 重绑定（恶意域名把解析改到 127.0.0.1 来绕过同源判断）；CORS（跨源读取限制）只拦「读响应」，不拦「产生副作用」。OWASP / WICG 都有明确说明。DSH 的对策就是「只绑 127.0.0.1 + 每次启动随机凭据」。**statve 现在没有任何登录 / token** ⇒ 真做桌面版，这大概是必须先补的一课，不能只拿 BrowserWindow 把 localhost 装进去就完事。

## 五、对 statve 的影响面（开工前估价）

若最终选 A（Electron + 现有 Next）：
- 新增（大概率）一个 `desktop/` 顶层目录：主进程、preload、builder 配置。**不需要动 `lib/agent/index.ts`（红线文件）、也不需要动业务接口**——这是「加一层壳」，正是参考项目证明过的切法。
- `next.config.ts` 加 `output: 'standalone'`；另加打包步骤复制 `.next/static` 与 `public`（Next 官方文档说这两样 standalone 默认不拷贝）。⚠️ 官方还说 Windows 上 standalone 的符号链接可能需管理员权限或开发者模式，回退到 junction（目录联接）时产物带绝对路径、**不可搬迁**——这一点必须真机验证，不能想当然。
- 需要审计 3 处 `process.cwd()` 锚点：`lib/config/index.ts:143-151`、`lib/codemode/index.ts:103-110`（见第二节）。
- **API key / 环境变量**：现在是仓库里的 `.env.local`。打包后用户机器上没有仓库，key 存哪要定（DSH 有自己的设置体系，statve 没有设置页——C7）。
- **外部命令**：`bash` 用 Windows 自带的 `cmd`（OK）；MCP 的 `npx` 与 repos 面板的 `git` 依赖用户 PATH。Electron 内部有 Node，但从资源管理器启动的 GUI 程序继承的是系统/用户环境变量（DSH README:192 说 Windows 不用探测登录 shell），用户没装 Node 时 `npx` 子进程未必能起。DSH 为此把 Node + pnpm 都打包了（体积的由来之一）。
- 量级参考（不是安装包大小）：本机 statve `node_modules` 约 544 MB、`.next` 约 422 MB（含 dev 缓存）。

**我没查清、需要验证的**：Next standalone + `worker_threads`（codemode）+ `quickjs-wasi` 在 Electron 的 Node 子进程里能不能跑；`next start` 能否像 DSH 的 Host 那样用一个随机端口（要写代码试）；打包后 `explorer.exe`、`taskkill`、`npx` 这些外部命令的 PATH；以及 Electron 主进程退出时子进程是否干净退出。**没验证过，不许对工时/难度打包票。**

## 六、待拍板（按顺序）

1. **你要的「桌面端」是哪一档？**（这一条决定一切）
   - **甲「只是不想开终端」**：双击就开、有独立窗口 → 走 **C** 就够（pi-web 式启动器 + PWA 窗口），成本低、可逆；不值得为它背上 Electron 那套体积和签名更新负担。
   - **乙「像一个正常软件那样装着用」**：安装包、自己的图标、托盘、关窗后台继续跑、自动更新 → 走 **A**（DSH 同构的 Electron 壳）。
   - **丙「想给别人装 / 不想让用户先装 Node」**：也归 A；同时要面对 Windows SmartScreen（未签名文件首次运行会弹「Windows 已保护你的电脑」；自签名证书与未签名待遇相同；公开 CA 的签名证书也要先攒声誉）与证书成本。
2. **平台范围？** statve 现在有大量 Windows 专属逻辑（`explorer.exe`、`taskkill`、`cmd`、win32 路径比较）⇒ 建议第一版只做 Windows；macOS / Linux 不在这轮。
3. **v1 要不要自动更新与签名？** 建议先不做——先把「Electron 起得来、关得干净」走通。DSH 的桌面壳 80 多个源文件就是「产品化」的真实重量。
4. **要不要先做一次最小验证（spike，先写一小段真代码试通）？** 现在只知道「DSH 这样能跑」，不等于 statve 的这些部件在 Electron 子进程里能跑（见第五节末）。

**我的倾向（待你拍板）**：如果只是自己用、图个不用开终端——**不写 Electron**，参考 pi-web 加一个 `statve start`（起生产 Next 服务 + 自动开浏览器），再看要不要补 PWA 清单得到独立窗口；如果目标是把 statve 做成能交付的「作品」，再参考 DSH 做 Electron 壳（A），先 Windows-only、先不做签名/自动更新，并把「只绑 127.0.0.1 + 每启动随机凭据」一起纳入设计。**Tauri / Wails 暂不推荐**——它们省掉的壳体积，会被「还得带一个 Node」或「重写后端」吃回去。

## 七、⛔ 详细设计（未写）

还没定路线，不能写。

## 八、⛔ 验收（未写）

还没定路线，不能写。

## 九、⚠️ 缺什么才能定案

- 用户对第六节 1–4 的拍板（尤其是第 1 条：甲 / 乙 / 丙哪一档）。
- 如果选 A：一次 statve 的最小原型验证结果（Electron 起 Next standalone；随机端口；SSE 流式；退出清理；codemode worker + quickjs-wasi；bash；MCP；cwd 路径）。没跑之前，第五节的估价都不算数。
- 是否要「别人能装」：决定代码签名、安装器、更新源的投入。
- 另：现有 `app/api/workspaces` 的目录选择能不能换成 Electron 原生目录对话框（DSH 做了）——不是定案必需，现状的选择器能用。

## 十、来源（2026-12-22 检索）

**本地一手源码**
- DSH：`E:\agents-read\deepseek-harness\apps\desktop\`（README.md、src/main.ts、src/host-process.ts、src/node-environment.ts、scripts/electron-builder-config.mjs、package.json）；`apps\desktop-host\src\index.ts`；本机安装 `D:\deepseek-harness\resources\`（app-update.yml、runtime\versions.json、文件大小）。
- pi-web：`E:\agents-read\pi-web\bin\`、`package.json`、`README.md`。
- Reasonix：`E:\codeRead\DeepSeek-Reasonix\desktop\`（go.mod、wails.json、main.go、README.md）。
- statve 本仓：`package.json`、`next.config.ts`、`lib/config/index.ts`、`lib/codemode/index.ts`、`lib/tools/bash/bash-runner/index.ts`、`app/api/workspaces/open/route.ts`、`lib/mcp/manager/stdio/index.ts`。

**官方文档（外部）**
- Electron：[进程模型](https://www.electronjs.org/docs/latest/tutorial/process-model) · [安全清单](https://www.electronjs.org/docs/latest/tutorial/security) · [Why Electron（体积）](https://www.electronjs.org/docs/latest/why-electron) · [自动更新](https://www.electronjs.org/docs/latest/tutorial/updates) · [utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process) · [代码签名](https://www.electronjs.org/docs/latest/tutorial/code-signing) · [v45.8.2 发布资产](https://github.com/electron/electron/releases/tag/v45.8.2)
- Tauri：[架构](https://v2.tauri.app/concept/architecture/) · [Next.js 指南（只支持静态导出）](https://v2.tauri.app/start/frontend/nextjs/) · [sidecar](https://v2.tauri.app/develop/sidecar/) · [Node.js as a sidecar](https://v2.tauri.app/learn/sidecar-nodejs/) · [Windows 安装器 / WebView2](https://v2.tauri.app/distribute/windows-installer/) · [updater](https://v2.tauri.app/plugin/updater/) · [生命周期威胁模型](https://v2.tauri.app/security/lifecycle/)
- Microsoft：[WebView2 分发](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) · [PWA 与自启动](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/ux) · [SmartScreen 声誉](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)
- Next.js：[output: 'standalone'](https://nextjs.org/docs/app/api-reference/config/next-config-js/output) · [CLI（-H / -p）](https://nextjs.org/docs/app/api-reference/cli/next) · [allowedDevOrigins](https://nextjs.org/docs/app/api-reference/config/next-config-js/allowedDevOrigins)
- Node.js：[Single Executable Applications（Stability 1.1）](https://nodejs.org/api/single-executable-applications.html) · [Node 26 下载目录](https://nodejs.org/dist/latest-v26.x/)
- MDN：[Making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable) · [display](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/display) · [Service Workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)
- 安全：[OWASP CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) · [WICG Local Network Access](https://wicg.github.io/local-network-access/)

## 十一、第二轮：还有哪些方案（2026-12-22 追问「没有其他的方案吗」）

把「桌面化」拆成两个问题看：**谁画窗口**（自带 Chromium 的壳 / 系统 WebView 轻壳 / 直接用已有浏览器）和**谁跑后端**（原样 Node/Next、换运行时、重写后端）。上面四节是三条主路；下面这些是其余能找到的候选（检索日 2026-12-22，来源都是官方文档/官方仓库/官方提交）。

| 方案 | 是什么 | 对 statve 意味着什么 | 来源 |
|---|---|---|---|
| **绿色便携版**（自带 Node 的文件夹 + 双击启动器） | Node 官方 zip 解压出来的 `node.exe` + `.next/standalone` 产物 + 一个 `start.cmd`：双击起服务并开浏览器；可整包 zip 拷给别人 | **「不想让用户装 Node、又想拷给别人、又不想上 Electron」的现实选项**。代价：没有安装器 / 自动更新 / 托盘；Next standalone 的静态资源要手拷；Windows symlink 有坑（见第五节）；体积 ≈ Node zip 约 41 MB + Next 产物 | Node 下载目录、Next output 文档 |
| **NW.js** | Chromium + Node 一体的另一套桌面运行时：主进程能用 Node，窗口可以打开 `http://127.0.0.1` | 能做（先起本地 HTTP 再开窗，是官方 API 的组合），但体积与 Electron 同档：v0.123.0 `win-x64` zip 约 216 MiB（仅运行时）；参考项目与文档生态不如 Electron | [Getting Started](https://docs.nwjs.io/For%20Users/Getting%20Started/) · [Package and Distribute](https://docs.nwjs.io/For%20Users/Package%20and%20Distribute/) · [versions.json](https://nwjs.io/versions.json) |
| **系统 WebView 轻壳 + 带 Node**（Neutralino / Photino / Wails v3 / Pake） | 壳用系统 WebView2，本身很小：Neutralino 官称约 2 MB、Photino 官称 exe 通常 <1 MB、Wails v3 约 10 MB；Pake 是 Tauri 的「网址转桌面」命令行器，README 称安装器通常 <10 MB | 壳**不带** Node ⇒ 要么另起一个 Node 进程跑 Next（sidecar），要么重写后端；要多会一门语言（Rust / Go / C#），且没有现成的 Next 服务端集成。Pake 只负责开窗，仍需另起服务 | [Neutralino](https://neutralino.js.org/docs/) · [Photino 对比](https://docs.tryphotino.io/Photino-Comparison-with-Electron) · [Wails FAQ](https://v3.wails.io/faq/) · [Pake](https://github.com/tw93/Pake/blob/main/README.md) |
| **Deno desktop / `deno compile`** | Deno 2.8 起 `deno compile` 官方支持 Next.js；2.9+ 的 `deno desktop` 自带窗口 + 运行时（WebView 或 CEF 后端），官方称 Next App Router / Pages Router 可跑 | **新出现、看起来最接近「一个运行时全包」的候选**：不用 Electron、也不自己带 Node。但 statve 的 `child_process`、`worker_threads`、SSE、quickjs-wasi 都跑在 Deno 的 Node 兼容层上，**都要实测**；官方说 Windows 自动更新暂不支持；WebView hello-world 约 66 MB（压缩约 19 MB），CEF 后端仅框架约 150 MB | [deno desktop](https://docs.deno.com/runtime/desktop/) · [Frameworks](https://docs.deno.com/runtime/desktop/frameworks/) · [Distribution](https://docs.deno.com/runtime/desktop/distribution/) · [Auto-update](https://docs.deno.com/runtime/desktop/auto_update/) · [compile](https://docs.deno.com/runtime/reference/cli/compile/) |
| **Bun compile / Electrobun** | `bun build --compile` 产出带 Bun 运行时的单 exe，官方给过 Next standalone 示例；Electrobun v2 = Bun 主进程 + 系统 WebView + 内置更新，官网称 hello-world 约 1 MB | 同样要实测 Bun 对 Next 的兼容；`bun compile` 的 AOT（提前编译）官方仍标 experimental；Electrobun 很新、没有 Next 集成文章。列为观察项，不建议第一版押注 | [Bun compiler](https://bun.sh/docs/compiler) · [libraries](https://bun.sh/docs/compiler/libraries) · [Electrobun](https://docs.electrobun.dev/electrobun/guides/what-is-electrobun/) |
| **Electron 现成脚手架**（Nextron / next-electron-server / electron-vite） | Nextron 仍用静态导出 `output: 'export'`；next-electron-server 生产从 `/out` 提供静态文件；electron-vite 是 Vite 构建工具、不是 Next 运行时 | ❌ 前两者要求**静态导出**——没有 Next 服务端（statve 的 API / 子进程会没）；electron-vite 与 Next 无关 | [Nextron](https://github.com/saltyshiomix/nextron) · [next-electron-server](https://www.npmjs.com/package/next-electron-server) · [electron-vite](https://github.com/alex8088/electron-vite/releases/tag/v6.0.0) |
| **PWABuilder → MSIX** | 把已上线的 PWA 打成 Windows 安装包（`.msix` 主包，Edge 托管；另有 classic 引导包） | ❌ 面向公开 HTTPS 站点；本地 Node 后端不在包里，仍要另起服务，没解决 statve 的问题 | [Microsoft Learn](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/pwa/turn-your-website-pwa) · [PWABuilder 文档](https://blog.pwabuilder.com/docs/what-is-a-classic-package/) |
| **浏览器 `--app=URL` 窗口** | Chromium 的 `--app` 参数：开一个地址栏/应用菜单都没有的最小窗口（不是安装版 PWA） | 可以当「启动器路线」的窗口形态之一（launcher 调 `msedge --app=...`）；Chrome/Edge 的正式帮助文档没查到条目，依据是 Chromium 的提交说明 | [Chromium 提交](https://chromium.googlesource.com/ios-chromium-mirror/+/6f521b7ecbe14beca7cf93e68593da19fa96aba4%5e%21) |

**第二轮的两点结论**

- 真正多出来、值得考虑的有两条：**绿色便携版**（把「不用装 Node」补上，又不上 Electron）和 **Deno desktop**（新运行时，官方已支持 Next；但兼容性和 Windows 自动更新都是未知，先当候选观察）。
- 其余大多是「系统 WebView 小壳 + 仍然是 Node 后端」的组合：**壳小 ≠ 总成本小**——Node 还得带、子进程还得管，而且多一门语言；现成的 Electron/Next 脚手架多数只支持静态导出，不能直接用。

## 十二、Rust 呢（2026-12-22 追问）

Rust 不是一个单独方案，它对应三条代价差一个数量级的路线：

| 路线 | 做什么 | 能保住现有 Next 后端吗 | 代价 |
|---|---|---|---|
| **Tauri 2（Rust 壳）+ Node sidecar** | Rust 进程做宿主、窗口、托盘、更新；界面仍用系统 WebView2 显示现有的 React 前端；用 sidecar（随包分发的外部程序）起一个 Node 进程跑现有 Next 服务，WebView 打开 `http://127.0.0.1:端口` | 能（业务代码基本不动） | 壳小（官方：最小 Tauri 应用可小于 600 KB），**但 Node 省不掉**：Node 官方 win-x64 zip 约 41 MB + Next 产物；Tauri 官方 Next.js 指南只支持静态导出、写明不支持 server-based 方案；官方 Node sidecar 示例用 `@yao-pkg/pkg`；构建要装 Rust 工具链 + MSVC 构建工具；两门语言 + 两个进程（启停、端口、退出清理）；更新要自备签名密钥和更新源；Win10 可能缺 WebView2 |
| **用 Rust 重写后端** | 用 Rust（如 axum 这类 HTTP 框架，或 Tauri 的 Rust 命令）重写 agent loop / 工具 / 会话 / 审批 / MCP / 流式推送；前端可继续用 React，也可连 UI 一起用 Rust 写 | 不能——原后端退役 | 这是重写整个 harness，不是桌面化。本机量级：`lib/` 非测试 92 个文件 17,671 行、`app/api/` 51 个文件 5,584 行、28 个 `route.ts`（不含测试与前端）；且 PLAN.md:16 写明项目是「用 Next.js + TypeScript」写的，选它等于改项目定位。**不建议在桌面预研里选它** |
| **Rust 底层壳 / 纯 Rust UI 框架** | 用 wry（Tauri 的底层窗口库）自己写最小壳；或 Dioxus / egui / iced / Slint 这类 Rust UI 框架 | 不带 Node 就仍要 sidecar；纯 Rust UI 则要把界面全部重写 | 比 Tauri 更底层或更重；UI 全重写，桌面预研里没有理由选 |
| 参考事实 | Reasonix 选 Go + Wails 是因为**它后端本来就是 Go**（见 3.3）；DSH（和我们最像的完整产品）在 Rust/Tauri 都存在的年代仍然选 Electron（见 3.1）；三个参考项目里**没有一个**走「Tauri + Next 服务端 sidecar」 | | |

**一句话**：只要后端还是 Next.js/TypeScript，Rust 只能当「画窗口 + 管进程」的壳（Tauri），**Node 省不掉**；想靠 Rust 把 Node 省掉，就等于用 Rust 重写整个 statve。Tauri 的真实收益是壳小、内存低、能学 Rust/Tauri；真实代价是多一门语言、多一套构建链（Rust + MSVC 构建工具），而且没有参考项目替我们趟过「Tauri + Next 服务端 sidecar」这条路。
