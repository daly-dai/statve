# C2 · 沙箱容器（含网络维度）—— 材料（未定案）

> 2026-12-22：用户先定「**接下来做 沙箱容器吧**」；同日稍后又定「**暂时不打算做网端 只打算做本地个人**」⇒ 按第八节的取舍：**C2 暂缓**（本地单机、个人使用，不做网络 / 共享部署）。行已挪到 `7.3.2` 末尾并标暂缓（见第九节）。
> 这是「攒材料」阶段：**先把已知事实 / 候选方向 / 要拍板的问题写下来，不是方案**。
> ⛔ **详细设计 / 验收还没写 → 还没定案，不进 7.3.1、不开工、不拉分支。**（AGENTS 第 10 条开工门禁）

## 一、需求（池子行原文）

| C2 | 沙箱容器（**2026-09-14 扩范围：加"网络维度"**——原设计只有文件/进程，网络是空白） | **codex `network-proxy` + Windows MXC**（最新侦察）/ OpenHands / DSH sandbox | — |
|---|---|---|---|

## 二、依据与已有研究

- **`workspace/精读走读-08-codex-sandboxing对照.md`**（codex 的 sandboxing）：
  - 心智：**沙箱 = 命令变换（wrapper）** —— 把「命令 + 权限策略」交给 `SandboxManager.transform()`，输出「被沙箱包过的命令」。原命令不改，外面套 OS 级限制。
  - `PermissionProfile`：读写根列表（read_roots / write_roots）+ 网络策略；`SandboxType` 按平台分实现；越界记录成事件（violation）。
  - 它当时给的 **C2 教学建议（2026-09 的旧建议，只作参考）**：不要直接上 bwrap/容器，先做「执行前变换」的接缝。⚠️ 现在用户要的是真的沙箱容器，不是只留接缝。
- **`workspace/精读走读-17-DSH-sandbox-shell对照.md`**（DSH sandbox + shell）：
  - `SandboxMode = read-only | workspace-write | danger-full-access` —— 只管**文件效果**；网络 / 进程可见性不在这个词里。
  - 后端要诚实报告 `Enforcement = full | partial`；要分 **denial（命令跑了、被沙箱拦下）** 与 **runner 失败（命令没跑，基础设施故障）**；按顺序「先 runner 失败，再 denial」。
  - `ShellRunResult` 正交结果（exitCode / signal / timedOut / aborted 各自独立）、credential scrub（清洗环境里的凭据）。
- **`doc/开源项目导航手册/codex.md`（2026-09-14 侦察）**：
  - `codex-rs/network-proxy/`：本地 HTTP 代理（3128）+ SOCKS5（8081）；域名白名单（`*.example.com` / `**.example.com`，全局 `*` 被拒）；`limited` 模式只放读；内网保护；**deny 永远赢过 allow；没有 allow 条目时默认全拒**。
  - Windows 沙箱：`windows-sandbox-rs`（旧版）与 `mxc-sandbox`（走 Microsoft **MXC `BaseContainerRunner`**，需 **Windows PSEC**；不碰 AppContainer / 不改 host ACL / 不提权）；以及 `windows-sandbox-service`。
  - MXC README（`E:\agents-read\codex\codex-rs\mxc-sandbox\README.md`）原话：`is_available()` 用 MXC 自己的**探测**（不是看 OS build 号）；需要真实可用的 PSEC 进程安全环境；**命令失败不自动回退到别的后端**（fail closed 的参考）；MXC 下 managed network 的 `allow_local_binding` 默认得到 `true`（如果最终生效为 `false` 是配置错误）；Windows 卷根授权不递归。
  - `network-proxy/README.md`：MITM（中间人代理）在 `limited` 模式或配置 MITM hook 时启用；CA 私钥只留代理内存；被启动命令通过环境变量拿到 CA 证书路径。`allow_upstream_proxy` 默认 true；`dangerously_allow_non_loopback_proxy` 默认 false。
- **`doc/plan/tool-escape-approval.md` / `doc/plan/chat-surface-dsh-alignment.md` 4.16**：C65 那条「bash 不参与越界判定 ⇒ YOLO 下 bash 事实上没有围栏」的既有洞；C93 是「YOLO 边界要不要统一」（未定案）。**C2 与它们有关，但不是同一件事**（C93 是审批规则，C2 是真的执行隔离）。

## 三、我们现在的实际情况（一手代码）

- **bash 跑在哪**：`lib/tools/bash/bash-runner/index.ts:145-162` —— 直接 `spawn("cmd", ["/d","/s","/c", buildWindowsCommandLine(command)], { cwd: options.cwd, stdio: ["ignore","pipe","pipe"], env: bashProcessEnv() })`（Windows）或 `spawn("bash", ["-c", command], …)`（非 Windows）。**没有 OS 级隔离**：和 server 同一用户权限、同一文件系统、同一网络。
  - `lib/tools/bash/index.ts` 文件头自己写着：「bash 绕得过路径沙箱（`cd ..` 一行就出去），它的安全不靠沙箱靠确认。」
  - `stdio[0] = "ignore"` → stdin 关着，交互式程序跑不起来（C26 已被判明确不做）。
  - 生命周期：超时/取消 → Windows `taskkill /t /f` 杀进程树；Unix SIGTERM → 5 秒后 SIGKILL。输出是滚动缓冲（留最新、丢最旧）；已经有 `BashResult`（output/stderr/exitCode/cancelled/truncated）。
  - 环境变量：`bashProcessEnv()` 把父进程环境原样展开（C47 已知未修：模型能读 key）。
- **现有 approvals**（`lib/approval-mode/index.ts`）：按会话的 `suggest | bypass | never` 三档，全在**内存**（C116 还没做持久化）。`bypass` 下不做审批，`never` 拒掉需要确认的；这套管的是「**问不问人**」，不是「**命令能碰什么**」。
- **文件工具**：自带应用层的路径围栏（`resolveInsideWorkspace` 等，`lib/permission/tool-escape`）——这是「同进程里的路径检查」，不是 OS 沙箱；bash 不参与这个检查。
- **工具装配**：`lib/tools/index.ts` 的 `createToolRegistry` 每请求建，bash 工具无 hooks；`BashRunner` 在 `lib/tools/bash/bash-runner/`。
- **C9（Python 代码执行器）** 写着「依赖 C2」；C2 的边界会间接决定 C9 怎么落地。

## 四、本机运行条件（2026-12-22 实测）

- **OS**：Windows 11 家庭中文版，`10.0.22631`（Build 22631）；`Get-ComputerInfo` 的 `HyperVisorPresent = True`。
- **Docker / Podman**：`docker`、`podman` 不在 PATH；`C:\Program Files\Docker`、Docker Desktop、Podman、WindowsApps 的 docker 均不存在。
- **WSL**：`wsl.exe` 在；`wsl --list --verbose` **没有列出任何 Linux 发行版**。
- **`wslc.exe` 在**（WSL 的容器 CLI，`C:\Program Files\WSL\wslc.exe`，文件版本 3.0.5.0）：
  - `wslc system info` 能看到客户端 + 服务器（会话管理器 3.0.5）在跑；
  - `wslc network list` 已有 `none` / `bridge` / `host` 三个网络；
  - `wslc run --help` 有 `--network`、`--mount` / `-v`、`--workdir`、`--memory`、`--cpus`、`--rm`、`-u` 等（Docker 风格的容器命令）；
  - **但 `wslc image list` 是空的；`wslc image pull alpine:3.20` 失败：访问 `registry-1.docker.io` 超时（`context deadline exceeded`，E_FAIL）**。
- ⇒ 这台机器上「能跑 Linux 容器的 CLI」看着有（`wslc`），**但还没有任何镜像、也拉不到 Docker Hub 的镜像**；能不能用它当 C2 的后端**还没验证**（需要内网镜像 / 本地导入 / 自定义网络）。
- 未测：Windows Sandbox 可选功能（查询要管理员；本机是家庭版）、MXC 的 PSEC 可用性。

## 五、要拍板的几个大问题（不拍就会做歪）

1. **C2 的「边界」保护谁、保护什么**：只管模型调 `bash` 时跑的命令？还是也包括文件工具 / 未来的 Python 执行器（C9）？网络维度是「被沙箱包住的命令不能联网」，还是连 server 自己的 `web_fetch` / `web_search` / 模型 API 也要按策略走？这两件事的实现位置完全不同。
2. **运行后端 / 目标平台**：我们是在**这台 Windows 本机**做（可用候选：`wslc` Linux 容器 / Docker Desktop / WSL2 发行版 / Windows 原生受限令牌 / MXC）？还是以后内网是 Linux 服务器？如果选 Linux 容器，**命令的 shell 语义会变**：现在是 Windows 上 `cmd → pwsh -EncodedCommand`（PowerShell 语法：`Get-ChildItem`、`$env:PATH`），Linux 容器里是 `bash -c`（`ls`、`$PATH`）——模型以前会写的 PowerShell 命令在容器里不认。这是兼容性的硬问题，必须先选边。
3. **与现有审批档位的关系**：是新增一个**独立的**「沙箱开 / 关 / 模式」（和 `suggest/bypass/never` 正交），还是把 sandbox 的 `read-only / workspace-write / danger-full-access` 并进现有三档？`bypass` 下还要不要强制沙箱？（C65 / C93 那条 YOLO 的洞要借它处理吗？）
4. **文件系统边界**：容器里挂哪个目录（workspace 可写挂载？`/tmp` 也写？HOME？）、Windows 路径 `E:\work-space\...` 与容器内路径怎么映射、文件权限 / 换行 / 符号链接 / 大小写；现有 C55 的「越界一次性通行证」要不要带到沙箱里（还是沙箱版直接拒绝越界）。
5. **网络默认策略**：默认「全拒」（`--network none`）？白名单（域名表 / 代理）？还是先「允许全部」只做文件隔离？（需求说 2026-09-14 扩了网络维度，不能不回答。）诚实提示：**代理只对守规矩走 `HTTP(S)_PROXY` 的客户端有效**，原始 socket 要靠容器网络隔离；MITM 代理会碰证书 / 隐私 / 复杂度。
6. **失败时怎么办**：容器 CLI / 镜像 / PSEC 不可用、容器起不来 → **拒绝执行（fail closed）** 还是回退到宿主直接跑？会不会「静默没沙箱」？（参考：MXC 明确不自动 fallback；DSH 要区分 denial 与 runner 失败。）
7. **寿命与性能**：每条命令一个一次性容器（`--rm`，干净但慢） vs 每个会话一个常驻容器（快、状态留，但要清理 / 重连 / `/reload`）。这与 C27 的 run 生命周期、同会话并发、取消怎么配合？
8. **镜像与资源**：用哪个镜像（有没有 node / pnpm / git / python / pwsh）、镜像大小、内网怎么拿到 / 离线打进去；CPU / 内存 / 超时；要不要清掉容器里的 env 凭据（C47）以免模型从环境读到宿主 key。
9. **工作验收的条件**：开发机现在连一个镜像都没有（见上）。真要做，必须先解决「从哪里拿镜像 / 能不能运行」；否则只能写 mock 测试，无法「别人能跑通」。

## 六、在此之前值得做的两个小验证（不改产品代码，先摸清可行性）

1. 用 `wslc` + 一个本地导入的镜像 / 公司镜像源，跑通「`--network none` + 挂一个临时目录 + 执行命令 + 读输出」，看 Windows 路径挂载、退出码、取消、速度。
2. 确定这台的机器上是否允许 / 能安装别的容器运行时（Docker Desktop 之类）——若不，`wslc` 是不是唯一的 Windows 本机候选；以及内网部署又会是什么平台（Linux？）。

**下一步**：等用户回答上面的 1–5（尤其 2 的后端/平台和 3 的与审批关系）之后，再把详细设计 + 验收写出来（会单独立为 ④ / ⑤ 两节），然后把 C2 从 `7.3.2` 搬到 `7.3.1`、从 `main` 拉分支开工。

## 七、可以参考 pi 吗？（2026-12-22 追问）

> 用户问：**「这个地方可以参考pi吗」**

**可以，但先说清一件事：pi 1.10.0 自己并没有「内置沙箱」，没有现成的实现能照搬。**

- `pi/packages/coding-agent/docs/index.md:39` 原话：Pi 的工具和扩展**以 Pi 进程的权限运行**；项目信任只控制加载哪些资源，**不沙箱化工具调用**。
- `docs/security.md:99` 把「缺少内置沙箱」列为已知边界（security report 一般不受理）；
- `docs/usage.md:27`：Pi 不是每个工具调用都问人，对不可信 / 无人值守的工作请用容器或别的沙箱。
- 当前 1.10.0 的 `examples/extensions/` 里没有独立的 sandbox 示例；有一个 `gondolin`（见下）。

### pi 给的是一张「隔离方式选择表」＋部署建议

`docs/containerization.md:1-28` 的四种方式（`Pi 跑在哪` / 隔离什么 / 谁能用）：

| 方式 | Pi 跑在哪 | 被隔离的是 | 说明 |
|---|---|---|---|
| Plain Docker | 整个容器 | Pi、内置工具、`!` 命令、扩展 | 最直接的整进程容器边界；挂载 `${PWD}:/workspace`、把 provider 凭证传进容器 |
| Docker Sandboxes | 托管沙箱 | 同上 | 真实 provider 凭证留在宿主，代理代换；需要 Docker 的托管产品 |
| OpenShell | 本地或远程沙箱 | 同上 | 有文件系统 / 进程 / 网络 / 凭证策略 |
| **Gondolin 扩展** | **宿主**（UI、会话、模型都在宿主） | **内置工具和 `!` 命令** | 工具的调用被送进本地 micro-VM；扩展自己另外做的工具仍在宿主上跑 |

它的几条重要提醒（`:16-28`）对 C2 直接适用：

- 隔离只能限制「你暴露进去的东西」——可写挂载仍能改宿主文件、挂了 `~/.pi/agent` 就会把凭证 / 设置 / 扩展 / 会话都暴露进去；
- 传进容器的环境变量、网络访问仍然是出口；**只隔离工具不等于约束宿主的 Pi 进程或扩展工具**；
- 只暴露必要的工作目录、凭证、网络目的地。

### 哪些能借、哪些不能借

- **能借**：先决定「**隔离整条进程**还是**只隔离工具**」这个边界问题。我们是本地 Web 应用（server + UI 在宿主），把整个 statve 塞进容器并不对路；**最接近的是 Gondolin 那种「宿主保住 loop / UI，把 bash（可能还有文件工具）送进沙箱」**。
  - 但 Gondolin 是 pi 的扩展示例，**要 Node ≥ 23.6**（我们的本机 Node 22.22，不满足）+ 要 QEMU；而且它只路由内置工具，**扩展自己注册的工具仍跑在宿主**（文档 `:16`）。它是个可参考的实现案例，不是拿来就用的 dependency。
- **能借**：它的部署建议（只挂工作区、不要挂 home 配置、小心环境变量 / credential 泄漏、可写挂载 = 可改宿主）。
- **借不到**：具体 OS 隔离的实现细节（受限令牌 / 命名空间 / 容器参数怎么生成）和网络白名单引擎——pi 文档只讲到「用容器 / 托管沙箱」；**这方面还是 codex（`sandboxing`、`network-proxy`、`windows-sandbox-rs`/`mxc-sandbox`）和 DSH（模式 / 错误分类 / 结果语义）的走读更有料**（见本文件第二节）。
- **pi 的 Gondolin 方案不是我们这台机器的现成答案**：这台没 QEMU / Node 不对 / 也没有 Docker；只能当参考。

**结论**：可以参考 pi 的「隔离哪一层、暴露什么」这两条原则和 Gondolin 的「宿主 loop + 工具进 micro-VM」形态；但**实现级设计还得基于我们这边能用的后端（wslc / Docker / WSL / Windows 原生）来定**——也就是上一节的第 2 题还是绕不过去。

## 八、pi 都没有，我们还需要单独做沙箱吗？（2026-12-22 追问）

> 用户问：**「pi都没有的话 我们需要单独做沙箱吗」**

**先答：不是「pi 没做所以不用做」，也不是「必须做」——这是一个按使用场景选的取舍。** 并且「做 C2」不等于「自己写一个沙箱引擎」：pi 自己也是让你用现成的 Docker / 托管沙箱 / Gondolin micro-VM；我们真要做，也应该只是**把现成的容器运行时包一层**。

### pi 的取舍是什么

pi 的默认假设是「**本地可信用户、你盯着它干活**」：它不是每次都问你（`usage.md:27`），它的安全边界也不包含「缺内置沙箱」（`security.md:99`）；它把「隔离」交给外部容器。这是**一个可以接受的产品选择**，不是疏忽。

### 我们这边的取舍表

| 我们打算怎么用 statve | 需要 C2 吗 |
|---|---|
| 自己在本地单机用、默认 `suggest`（每次 bash / 写操作都要你点允许）、工作区是可信的 | **可以不做**，和 pi 的信任模型一样，「你盯着 + 审批」 |
| 想开 `bypass`（YOLO：不弹审批直接跑）或让它无人值守长跑 | **建议做**——否则 bash 能读写你整个用户、能联网；这也正是 C93 那条「YOLO 下 bash 没有围栏」的已知洞 |
| 让它跑别人的仓库 / 不可信脚本 / 自动 `npm install` 执行依赖脚本 | 建议做（容器 / 虚拟机隔离）；否则这些代码以你的权限跑 |
| 部署到内网**共享服务器、多人访问** | 应该做，攻击面/误操作面都变大 |
| 只做图形界面、喂可信工作区、命令都人批 | 可以先不做；C2 本来就不是图形界面的前置条件 |

### 如果现在不做，要诚实记住的事

- 不能对外说「有沙箱 / 安全隔离」——只是「审批 + 工作区路径围栏」。bash **不**在路径围栏之内（`cd ..` 能出去），这是 `lib/tools/bash/index.ts` 头部自己写着的。
- `bypass` 下的风险仍在；想降低一点不一定要上容器，也可以做 **C93**（YOLO 边界）、**C47**（bash 继承父进程环境变量 → 读到 API key）这些更小的补丁；它们不能替代沙箱，但能减少已知洞。
- 等真出现上面的「需要」场景（自动化 / 跑不可信代码 / 共享部署）再做，也完全来得及；pi 就是这么做的。

### 建议

- 如果当前只是「**本地单机 + 图形界面 + 默认审批**」：**C2 可以暂缓、不是必须**；先把 GUI 做出来更值。
- 若目标里明确有「**无人值守 / YOLO / 内网共享**」：那才把它当必做，先按第五节拍后端 / 范围再做详案。
- 无论做不做，**都不要自己做 OS 沙箱引擎**：用现成的容器运行时（`wslc` / Docker / 托管沙箱）或（Windows）原生受限机制；我们的代码只负责「policy → 运行时参数 → 错误归因」这一层。

## 九、2026-12-22 追记：只做本地个人 ⇒ C2 暂缓

> 用户原话：**「暂时不打算做网端 只打算做本地个人」**

- 我按「**本地单机、个人使用**（不做网络端 / 共享部署）」理解。按第八节的取舍表：这种用法下**默认 `suggest` 审批 + 可信工作区**是自己主要防线，C2 的沙箱容器**不是必须的，先不做**。
- 状态：`PLAN.md` 的 **C2 行已挪到 `7.3.2` 末尾、依据里记了「暂缓」**（不再写「接下来做这一项」）。**没有详细设计、没有开工、没有分支**；材料保留在本文件，等以后有需要再翻。
- 仍要诚实记住（没有变）：**现在没有沙箱**——只有审批 + 文件工具的路径围栏；bash 不在路径围栏内、能读用户目录 / 联网；默认 `suggest` 会问人，`bypass` 下这层保护就没有了。
- 以后什么时候再翻它：想做**无人值守 / YOLO / 跑不可信代码 / 内网共享服务 / 公司合规要求隔离**时。更小的安全补丁 **C47（bash 继承父进程环境变量）**、**C93（YOLO 边界）** 仍在池子里，它们不能替代沙箱，但能减少已知的洞。
- 更远相关的：用户同时在想**桌面版**（C119、已有一份预研材料，不是本文件的事）。
