# Agent Harness 项目：整体评估与长期方案（骨架版）

> 本文件是"做中学"的长期路线图**骨架**：只放核心规则与计划列表，
> 各阶段/功能的详细施工方案在 `doc/plan/*.md`（开工对应项时才读）。
> 渐进式加载分层：
> | 层 | 文件 | 什么时候读 |
> |---|---|---|
> | **入口** | `PLAN.md` 顶部的**需求池**说明 | **新会话第一件事**：看池子 → 找**状态 = `进行中`** 的行 → 打开它「详细设计」格指的那份 `doc/plan/<名>.md` |
> | **需求池（本文件）** | `PLAN.md` | 加一行 / 挑这一批做什么 / 看全局规则 |
> | 详案 | `doc/plan/*.md` | **开工某一项时**才读对应文件 |
> | 架构与决策 | `ARCHITECTURE.md` | 加新东西前：长哪个接缝 · **已确认的决策（别再翻案）** |
> | 归档 | `doc/plan-archive/*.md` | 考古：查已完成阶段的历史决策 |
>
> 项目定位：**做中学的 Agent Harness 项目** —— **不是生产系统**（不需要多租户 / SLA / 合规），**但是作品**（判据见 §一），站在多个成熟开源项目肩上——参考系是 **pi / DSH / codex / smolagents / CodeWhale / Reasonix** 等 + 理论框架（《Agent Harness Engineering: A Survey》的 ETCLOVG 七层）。完整参考坐标系与"每个阶段抄谁"见 `ARCHITECTURE.md` 的第 0 · 1 节；参考项目清单见 `doc/开源项目导航手册/index.md`。
>
> 目标不是复制某一个项目，而是用 **Next.js + TypeScript** 写出一个保留各家核心思想、可一步步长成的 Agent。

---

## 一、当前前提与目的变更（**变了就改这里**）

> 这一章是**全文的前提** —— 下面所有判断都从它推。**前提变了先改这里，再改别处。**

### ⚠️ 目的变更（2026-09-14）

**原来**：目的是**学习** → 项目是**玩具**（功能存在即可 —— "按需"、"非核心"、"顺手件"、"刻意不开工" 都是这个前提下的合理判断）。
**现在**：目标是**作品** → 要求随之改变。

**判据**：**玩具** = 「我能跑通」；**作品** = 「**别人能跑通** + **知道它什么时候会失败**」。
**推论**：① 能力面不能有洞（阶段 C 从"按需" → **必须**）② 每个核心能力要有一条别人能复现的验证路径 ③ 包装是交付物的一部分。

**因此 PLAN 里一切「按需 / 非核心 / 顺手件 / 刻意不开工 / 推迟到…」的判词，全部作废**，按 §7.3 排期表重排。

### 当前前提

- **目的**：学习 / 玩具 → **作品**（2026-09-14 变更）
- **判据**：别人能跑通 + 知道它什么时候会失败
- **优先级轴**：功能面 > 质量与可信 > 包装与形态
- **章节改版（2026-09-14）**：原 §二「功能 → 模块 → 阶段 映射」已删（内容被 §7.3 完全覆盖）；原 §三「分阶段路线图」已并入 §7.3 —— Phase 0–5 进了排期表开头的「地基」块，Phase 6 的 4 条子项 → **B3** / **B8** / **A3 ✅** / monorepo 抽包（§7.3.5）。**两处内容现在都只有一份，在 §7.3**；章节编号随之重排为**连续**（**四/五/六/七 不动** —— 它们被外部引用，`§7.x` 更是全库高频）
- **已否掉的方案**（连理由记下来，免得下个会话重提）：
  - **模块地图重构**（按模块 × 前置/核心/优化 重排）—— 改动太大；收益用"功能 / 优化"两桶就拿到了
  - **迭代工作流**（功能迭代 ⇄ 技改迭代 + 收口清单）—— 是包装，且**不可查**
  - **V 层 benchmark 体系** —— 形态过重；改用小形态："每个核心能力有一条别人能跑的验证路径"
  - **删掉 A/B/C 编号** —— 文档 ~1200 处 + 48 条 commit message 引用，**不可逆**；改为"字母无含义"
- **落地判据**（提新机制前先回答）：**它的"检查方式"是什么？** 答不出 → 必然变形，别写进规则

---

## 二、历史归档（早期评估 / 答疑 / 施工单 —— **考古用**）

> 目录 `doc/plan-archive/`，**已决定的事都在结论里，别重新讨论**：
> `01-当前状态评估.md`（起步评估）· `02-四个直接问题回答.md`（**不换架构 / 不用 SDK / 手写 SSE** —— 结论全部兑现）· `07-phase0-实现要点.md`（DeepSeek 适配器施工单）
> 另：`.a5-notes-dsh.md`（A5 当时的 DSH 笔记，点文件）—— **保留**（2026-09-14 定）。

---

## 三、目标架构（高维度）——核心规则

对齐 pi 的三层架构（DSH / smolagents / CodeWhale / Reasonix 同构，只是切分粒度不同）——**完整分层见 `ARCHITECTURE.md` 第 2 节**：

> **三层架构图与完整分层见 `ARCHITECTURE.md` 第 0 节。**
> 本文件**不再重复画图** —— 一条信息只在一处（原图 2026-09-14 移出）。

- **模型适配层**：provider 差异关在这里。DeepSeek 的 OpenAI 兼容字段只在 `lib/deepseekModel/index.ts` 里出现，`runAgentLoop` 永远只看 `AssistantMessage`。
- **Agent 内核层**：越稳定越小越好。**agent-loop 是红线**：改引擎必须先精读 pi → 对比 → 展示 → 用户判断（AGENTS.md）。
- **产品运行层**：会话、终端、task、面板这些"麻烦但关键"的事都长在这里，是可替换、可迭代的部分。

抓住这些边界（pi 的核心教训）：
1. **LLM 边界**：进模型前把 `AgentMessage` 转成 provider 格式，出模型后把 provider 事件转回 `AssistantMessage`。
2. **副作用边界**：模型不能直接读写文件/执行命令，只能提 tool call；副作用发生在工具里，可被审批和权限拦截。
3. **可观测性边界**：引擎只负责产出事件，不负责展示和存储；展示（Event Timeline）和落盘（轨迹 Trace）由外部消费者完成。详案见 `doc/plan/observability.md`。

---

## 四、参考项目源码阅读地图

**参考项目清单**（`E:\agents-read` 下）：**唯一列表在 `doc/开源项目导航手册/index.md`**（每个项目一个文件：架构/功能→位置/搜索配方，按需打开）——新增/删除项目只改那里，PLAN 不各自维护，避免两套列表不同步。

---

## 五、原则（核心规则）

> **原 §五 的「暂缓 / 不要做」表已于 2026-09-14 清空** —— 目的从「学习 / 玩具」改为「作品」后逐条重审，**5 条全部有去向**（§五 不再另起一张与 §7.3 平行的表）：

| 原条 | 去向 |
| --- | --- |
| 同时接多家模型 | ✅ **翻为「要做」** → `C25 多模型支持`（§7.3.3 小功能） |
| 完整权限审批系统 | ✅ **已完成**（B1 审批四步，2026-08-26） |
| 漂亮动画 / 复杂 UI | **就是 `B3`**（UI V2 尺度升级 + 原语库）—— 不是「不做」 |
| 交互式 TTY 终端 | ✅ **翻为「低优先级要做」** → `C26 交互式 TTY 终端`（§7.3.3 小功能） |
| 一步到位做多 agent | **就是 `C3`**（子智能体，现为「大功能 · 必选」）—— 不是「不做」 |

> **判据（以后往这里加「不做」之前先过一遍）**：不做的理由是「**学习项目没必要**」→ **重审**；理由是「**工程上不划算**」→ 保留（→ 记进 **§7.3.6 条件触发**）。
> （原表摘自教学路线 `build-00-roadmap.md` 的「暂缓事项」+ pi 的教训）

**核心心法**：模型会变、工具会变、UI 会变，但 Agent Loop 相对稳定。让"稳定的内核"和"不稳定的外部"分离，你后面每一步都是在往对的位置加东西，而不是推倒重来。

---

## 六、横切文档（不属于任何单项，但开工会读到）

> **单项的详案在 §7.3 的「详细设计」列** —— 本节只放跨多项、或不属于任何单项的文档。
> （原 §六 是第二份详案索引，2026-09-14 收窄 —— 见「当前前提」）

| 文档 | 讲什么 |
| --- | --- |
| `doc/plan/far-map.md` | 远期功能地图（Top5 + 五规律）—— 很后期 |
| `doc/plan/agent-loop-purity.md`（+ `doc/01-*.md`） | agent-loop 纯净性改造（历史） |
| `doc/开源项目导航手册/index.md` | 参考项目导航卡 —— **参考项目唯一列表** |

---

## 七、综合长远规划（综述分类法 × 6 个项目）

> 来源：《Agent Harness Engineering: A Survey》（110+ 论文 / 23 系统的 harness 分类法，本地中文版 `E:\agents-read\Agent-Harness-Survey-ZH-main\`）+ 本地 6 个参考项目（pi / DSH / smolagents / CodeWhale / Reasonix）。详细版见 `workspace/综合长远规划.md`。
> 原则：**架构好的学架构，功能丰富的学功能**。每项标注"参考谁、详细设计在哪、怎么验收"——落地意义 = 每步都知道做什么、为什么、跟谁学。
> 定位：我们的项目 = mini-harness（综述分类法的实践投影）。**计划只有两桶：功能待办（必选）· 工程优化（可选）** —— 见 §7.3。
> 学术背书（binding-constraint thesis，综述第 1 章）：实证显示——只改进 harness（不碰模型）就能让基准提升 **10 倍**（改编辑工具格式）、+13.7 个百分点（Terminal-Bench 2.0 纯 harness 优化）。结论：**执行环境（harness）比模型本身更能决定现实世界的可靠性**（OpenAI 2026-02 已把 harness engineering 确立为独立学科）。我们做的正是 harness——方向有学术背书。

### 7.1 综述对照表（官方 ETCLOVG 七层 ↔ 我们 ↔ 差距）

> 分类法出处：综述第 2.3 节。**E/T/C/L 是结构性骨架，O/V/G 是控制平面**——综述把可观测性（O）和治理（G）提为独立层，因为它们"藏在工业系统商业平台里、开源生态最稀疏"，而这恰是我们的主战场（轨迹 + 审批）。

| 层 | 全称（回答的问题） | **差距**（这层缺什么 → 对应项） | 参考 |
|---|---|---|---|
| **E** | Execution Environment & Sandbox（代码在哪运行、什么沙箱约束） | bash 一行 `cd ..` 出围栏；无容器隔离 → **C2** | OpenHands / DSH sandbox |
| **T** | Tool Interface & Protocol（工具如何描述/发现/调用） | 无 MCP 外部工具源 → **C1**；edit 无 diff / 模糊匹配 → **B4** | Cline / smolagents mcp_client |
| **C** | Context & Memory Management（模型能看到什么） | 无记忆分层（回忆 / 遗忘 / 新鲜度）→ **B6**；无工作区记忆注入 → **B10** | pi compaction / Reasonix memory |
| **L** | Lifecycle & Orchestration（步骤如何组织、简单循环→复杂编排） | 无子智能体 / handoffs → **C3**；无 goal 三件套 → **C10** | DSH todo/subagent / CodeWhale todo_snapshot |
| **O** | Observability & Operations（如何测量追踪 / 成本 / 可靠性） | 无成本跟踪 → **C5**；轨迹视图还是 v1（密列表 / 检查器）→ **C20** | pi export-html / OpenHands 泳道 |
| **V** | Verification & Evaluation（轨迹→反馈 / 护栏 / 回归） | 无 benchmark；无「别人能跑的验证路径」（作品判据） | smolagents / DSH test-support |
| **G** | Governance & Security（权限 / 身份 / 策略 / 审计） | bash 不做危险分析 → **B7**；无沙箱容器 → **C2** | CodeWhale 四档 / Reasonix 静态分析 |

注：模型适配（TeachingModel 接口）与配置集中化不在七层内——综述把"模型本身"排除在研究范围外、配置属横切关注点（第 10 章），另设模块处理（见 §7.3）。



> **工具全景参考源（2026-08-24）**：开工任何"工具"相关项（B1/B7/新工具），查 `workspace/工具全景对比-7项目.md`（7 项目工具全景 + 缺口三档）与 `workspace/三项目横向对照-施工决策表.md` 第五节（工具参考源 + 裁决增补）——那里已把 7 个项目的工具名实读核对完毕，含 ask_user_question / web_search / 后台任务三件套 / 只读放行等新缺口与抄谁。

### 7.3 需求池（原「排期表」；**唯一的需求入口**）

> **本表是「有什么可做」的唯一入口 —— 它是索引，不是内容仓库。** 内容住 `doc/plan/<名>.md`；流程见 `AGENTS.md` 第 10 条。
> **四列**（2026-12-14 C42 定）：`# | 做什么（一句话）| 依据（跟谁学 / 触发条件）| 详细设计 · 验收`。**状态不占格子 —— 状态 = 这一行住在哪一节**：`7.3.1 当前在做`（进行中）· `7.3.2–7.3.5 未开始`（按四类分）· `7.3.7 已交付`。**所以「改状态」这个动作没有了，只剩下「搬那一行」** —— 每个 ID 在全文件只能出现一次，搬一半（改了没搬、搬了没删）会被 `scripts/check-plan.mjs` 当场报出来。
> **加一行 = 入池**：搬进对应分类的小节即可（`7.3.2–7.3.5`），**四格，一格不少**；**不建文件、不写验收、不排优先级**（那三样是后面的事）。
> **内容分工**：一项的**材料**（需求 / 各家怎么做 / 待拍板 / 详细设计 / 验收）全住 `doc/plan/<名>.md` —— **一句话放得下就不建文件，放不下了才建**（别预挖空壳）。**空壳 = 盘上没人指向的文件** —— `scripts/check-plan.mjs` 查这一条（没有入口就挂入口，或搬 `doc/plan-archive/`）。
> **开工门禁（搬了位置，没放松）**：**依据 + 详细设计·验收 两格齐才能开工** —— 而且 **「有文件」≠「能开工」**：那个文件里必须已经写出「详细设计」+「验收」两节（脚本跑一下会列出哪些项还差点火候）。
> **开工 / 收口**（2026-12-10 迭代退役；2026-12-14 C42 把状态改成区块；2026-12-18 分支改成一批一条）：**开工** = 一批工作从 `main` 拉一条分支 `feat/<短语>`（**一批可含一个或多个 plan，不必每个 plan 各开一条**，见 `AGENTS.md` 9.5）；每个 plan 进入时把那一行从分类小节**搬到 `7.3.1 当前在做`**。**收口** = 详案里**每条写终态**（完成 / 明确不做 + 理由，不许留 `—`）→ 把那一行**搬到 `7.3.7 已交付`**。**搬运一律走脚本**：`node scripts/plan-move.mjs <ID> --to doing|done --write`（默认干跑；搬完自动跑 `check-plan`，红了回滚）—— 命令不认识「原来排第几个」，落点永远是目标节末尾。**「在做什么」= `7.3.1` 里那几行**，`node scripts/check-plan.mjs` 每次直接报出来。
> **四类分节只是"大概齐的优先级暗示"**（必选 / 可选 / 项目级），**不是硬约束** —— 想先做后面的完全可以（2026-09-14 用户明示）。
> **编号**（`A5` / `B19` / `C24`）仅为稳定引用符，**字母无含义**（历史残留）；不复用、不重编。

**地基（Phase 0–5，已完成 · 无编号）** —— 早于 A 阶段，装的是「一个 agent 从零长出来」的骨架（**原「分阶段路线图」一节，2026-09-14 并入此处**）：

- **Phase 0 · 接入 DeepSeek（真实大脑）**（✅ 完成）：`lib/deepseekModel/index.ts`（流式 + 真实 token）+ MockModel 开关（`.env.local` `MOCK_MODE`）+ 轨迹打地基（L2）。施工单已归档：`doc/plan-archive/07-phase0-实现要点.md`。
- **Phase 1 · 单个会话 + 记忆**（✅ 完成）：JSONL 会话树 + `buildContext()` 回溯 + `compactIfNeeded`。详案：`doc/plan/phase-1-session.md`（含"真摘要"优化前史 → B2 落地）。
- **Phase 2 · 多个会话**（✅ 完成）：SessionManager + 前端会话列表；sessionId 校验防路径越界；清空 ≠ 删除。详案：`doc/plan/phase-2-sessions.md`。
- **Phase 3 · 文件增删改查**（✅ 完成）：read/write/edit/delete/grep/find + 路径沙箱 + 写操作全量弹框审批（60s 超时自动拒绝）。详案：`doc/plan/phase-3-tools.md`。
- **Phase 4 · 终端运行**（✅ 完成）：BashRunner（spawn 流式 + 两级终止 + run 级取消）+ bash 全量弹框。**2026-08-26 乱码根治**：受限语言模式下 cmd+chcp+EncodedCommand。详案：`doc/plan/phase-4-bash.md`。
- **Phase 5 · task 面板**（✅ 完成）：todo 是会话事件（非独立存储）；`todo_write` 整表替换幂等；面板只读展示；Reasonix 式关闭交互（未完成强制可见）。详案：`doc/plan/phase-5-todo.md`。

> 每完成一个阶段就 `git commit` —— Agent 项目的 bug 常跨协议 / loop / 工具 / 存储，阶段提交能帮你回到最近的可用点。


#### 7.3.1 当前在做（进行中）


> **这一节就是「现在在做什么」的全部答案** —— 空着 = 没有在做的东西。收工时把行搬去 `7.3.7`。

（当前没有在做的东西 —— 从下面四类里挑一行**两格齐**的搬上来。）

#### 7.3.2 功能待办 · 大功能（**必选**）

| # | 做什么 | 依据 | 详细设计 · 验收 |
|---|---|---|---|
| C3 | 子智能体 / handoffs | DSH subagent（8 种实现）；⚠️ **动红线文件** `lib/agent/index.ts`（改动前须精读 pi → 对比 → 展示 → 用户拍板） | — |
| B6 | **记忆分层**：会话 + 摘要已有，补"主动回忆/新鲜度" | **重找依据中**：CodeWhale native_memory · Codex memories · DSH 记忆扩展（Reasonix 停更，已剔除） | `doc/plan/b6-memory-layering.md`（第二版 · 材料已归位 · ⛔ 未定案） |
| C31 | **输入框改造**：纯文本 `<textarea>` → 结构化输入（片段模型 + 行内 chip）。用户 2026-09-16 提；须拍 **甲 / 乙 / 丙** + 与 C8·C14 的先后 | **待侦察**（DSH Web / opencode / codex / pi 的输入台 —— 尚未读过） | `doc/plan/c31-input-editor.md`（材料已归位 · 未定案） |
| C32 | **项目级 agent 配置目录 `.statve/`**（含项目级技能 **+ `mcp.json`**），与用户级合并。用户 2026-09-17 定「下个版本要加上」；**2026-12-07 定「肯定要支持项目级和全局两种级别的 mcp」，但「当前只做全局的，工作空间级别加到 plan 里就好」** ⇒ 本项现在**不排期**；⚠️ 技能的**读取**已支持两级（C50 的四层根，缺的是"面板能管 + 同名可见诊断"） | **待侦察**（Claude Code `.claude/` / codex / DSH / opencode —— 尚未读过） | `doc/plan/c32-project-config.md`（材料已归位 · 未定案） |
| C37 | **技能清单的规模策略**：可见技能上百时，提示词里那份清单怎么办（用户定性：**优化，不是缺陷**） | 用户 2026-09-17 提出 + 本机实测（21 条 / 4,390 字符）+ 各家一手对照；**触发条件：可见技能 > 40 条，或清单 > 8,000 字符** | `doc/plan/c37-skill-catalog-scale.md`（材料已归位 · 未定案） |
| C12 | **多模态输入通道**：人贴图（粘贴 / 拖拽 / 选择文件）+ 模型读图（`read_image`）+ 共用附件存储、能力门（按模型声明判断收不收图）、请求降级、每请求图片预算。**原行的 `move_file` 判不做**（bash 够灵活；pi / codex / DSH 都没有独立 move 工具，移动是补丁里的一个动词） | **DSH 一手**：`read_image`（`tool-fs/src/read-image.ts`）+ 输入框附件（`ui-attachment`、`file-intake.ts`）+ 能力门（`inputModalities`）+ 纯文本占位（`content.ts`）；**2026-12-14 实测**：`deepseek-v4-flash` 收 `image_url`（HTTP 200，prompt_tokens 219）；用户 2026-12-14 定「move_file 不必要 / read_image 有道理 / 输入框要能贴图」 | `doc/plan/c12-multimodal-input.md`（材料已归位 · ⛔ 未定案） |
| C4 | 定时任务 | DSH schedule | — |
| C7 | 设置页 | DSH settings / pi .pi/；← **依赖 C6（工作区）** | `doc/plan/c7-config.md` |
| C9 | 代码执行器（python） | smolagents local_python_executor；← **依赖 C2（沙箱）** | — |

| C119 | **桌面版**（把 statve 从本地 Web 应用做成桌面应用）：⚠️ **只是「可以考虑」**——要不要做、做成什么样、用什么技术（Electron / Tauri 这类把网页包成桌面程序的外壳）都还没调研没定 | 用户 2026-12-22：「干掉吧 倒是可以考虑一下 桌面版」（同一轮里决定不做 C26 TTY 终端、只做图形界面） | `doc/plan/c119-desktop.md`（预研材料已归位 · ⛔ 未定案：路线未拍板） |
| C2 | 沙箱容器（**2026-09-14 扩范围：加"网络维度"**——原设计只有文件/进程，网络是空白） | **codex `network-proxy` + Windows MXC**（最新侦察）/ OpenHands / DSH sandbox；**2026-12-22 用户定：只做本地个人、暂时不做网端 ⇒ 暂缓**（本地个人场景先不做沙箱，见详案第八节） | `doc/plan/c2-sandbox.md`（材料已归位 · ⛔ 未定案 · **暂缓**：不改设计、不开工） |
| C121 | **扩展状态持久化**：扩展用 `appendEntry` 一类 API 把自己的条目写进会话记录（跨重启还在，可按会话读回） | C117「后续规划」（见 `doc/plan/c117-extensions.md` 的「后续规划」）：v1 只有会话内存里的状态；参考 pi 的 `appendEntry` / `sessionManager`。⚠️ 要动 `SessionEntry` 联合、读取 / 分页、前端折叠 | — |
| C123 | **扩展用户交互 `ctx.ui`**：扩展能弹 confirm / select / input / notify 问用户 | C117「后续规划」；参考 pi 的 `ctx.ui`。要新 SSE 帧 + 前端组件 + 回答路由；按 11.8 先静态 demo | — |
| C124 | **扩展向对话发消息**：`sendMessage` / `sendUserMessage` —— 往对话里插消息 / 追问 / 排队 | C117「后续规划」；参考 pi 同名 API。要接 RunHub 队列、落盘、前端刷新 | — |
| C126 | **扩展注册模型 provider**：`registerProvider` / `setModel`（例：接公司内部模型端点） | C117「后续规划」；参考 pi。C25 多模型已落地，前置不再是问题；要接模型目录 / key / 选择器 | — |
| C128 | **自定义压缩**：扩展决定摘要方式（pi 的 `session_before_compact` 一类） | C117「后续规划」；要动压缩 / 摘要链 | — |
| C129 | **扩展每轮改上下文 / 消息**：每轮调模型前让扩展改历史 / 系统提示词（pi 的 `context` / `message_end` 改写） | C117「后续规划」；⚠️ **动红线 `lib/agent/index.ts`** → 先精读 pi → 对比 → 展示 → 用户拍板 → 独立 commit | — |
| C130 | **扩展自定义渲染 / 主题 / 工具卡**：控制消息 / 工具结果怎么显示 | C117「后续规划」；前端大工程，先静态 demo | — |
| B23 | **run 内上下文自保**：解除轮次上限后，引擎每轮之间不检查上下文长度，`maybeCompact` 只在 `runAgentLoop` 返回后跑（`app/api/chat/_pipeline/index.ts:241`）—— 超长 run 会一路累积到模型端报错才退出。补一个「每轮结束时询问调用方」的钩子（pi 现名 `prepareNextTurnWithContext`；旧名 `shouldStopAfterTurn` 已不存在）让 run 内能压缩 / 收尾 ⚠️ 动红线 `lib/agent/index.ts`（须先精读 pi → 对比 → 展示 → 用户拍板） | 2026-12-25 Developer 在验证「轮次上限 36 → 无上限」时发现 | — |

#### 7.3.3 功能待办 · 小功能（**必选**，按成本）

| # | 做什么 | 依据 | 详细设计 · 验收 |
|---|---|---|---|
| C5 | 遥测/分析面板 | pi usage-totals / DSH feedback；← 延伸自 A3（已完成） | — |
| C10 | goal 三件套 | DSH goal / CodeWhale goal / Reasonix update_goal | — |
| C11 | complete_step 证据签收 | Reasonix complete_step | — |
| C105 | **`@` 菜单里的「会话引用」候选**：选一条历史会话引入当前对话 | DSH 的 `@` 菜单同框返回文件 + 会话候选、codex 的 task mention（`@标题` → `thread://id`，提交时要求模型先 `read_thread`）；**用户 2026-12-14 定「先做文件引用，会话候选后面再说」⇒ 入池**。⚠️ 卡点不是 UI 而是**纯文本装不下会话 id**：文件路径本身唯一，标题会重名/被改，V1 只能走 `@会话:<id>` 这类文本约定，或等 C31 的片段模型把 id 装进去；模型侧还需要一把 `read_session`（现在没有） | — |
| C122 | **扩展的更多生命周期事件**：`message_update`（逐字流）、`session_start` / `session_end`、工具执行中 update 等（v1 已有 10 个只读事件） | C117「后续规划」；高频事件的性能 / 要不要 await 要评估 | — |
| C125 | **扩展设置**：`getSettings` / 每扩展配置的读取与保存（启用开关 / 信任清单与管理页 C137 一起） | C117「后续规划」；管理页归 C137（已入池） | — |
| C127 | **扩展注册 MCP server**：`registerMcpServer` 在运行时加一台 MCP | C117「后续规划」；参考 pi。接现有进程级 MCP host + 配置文件 | — |
| C131 | **扩展间事件总线 `api.events`**：扩展 A 发事件，扩展 B 收 | C117「后续规划」；2026-12-23 没选进 v1 | — |
| C142 | **会话列表支持拖拽排序与会话固定**：侧栏里可以拖拽调整会话顺序；可以把某个会话固定（置顶，不随最近活跃被顶下去） | 用户 2026-12-24 提出「拖拽排序和会话固定」；现状：侧栏按工作空间分组、组内按 `updatedAt` 倒序（`app/lib/session-groups/index.ts:112-114`），`SessionSummary` 只有 id / title / updatedAt / preview / cwd（`app/services/sessions/types.ts:9-18`），没有固定或手动顺序字段；参考项目待侦察 | — |

#### 7.3.4 工程优化待办（**可选** —— 想做就挑，按成本）

| # | 做什么 | 依据 | 详细设计 · 验收 |
|---|---|---|---|
| C134 | **长会话按需读取（核心）**：会话仍能完整拿到，但**每次只读需要的那一段**，不再「整份加载后再取想要的」。具体读法：最后一条 settings → 最近一条 settings（含旧 model/reasoning 折叠）；某页历史 → 按游标只读这一页；当前模型上下文 → 只读「最新压缩摘要 + 保留区 + 之后的新消息」；stats / todo / 模型配置 → 读目录卡。目录卡（可重建的派生索引：settings / stats / todo / 最新压缩点与保留区起点偏移 / 最后条 id）只是手段；缺失或对不上就全量重建。**不引入 SQLite** | 用户 2026-12-24 明确核心：「核心不就是……不需要每次都获取全部数据的情况下能够把完整的会话拿到吗……settings 配置、索引等等都是想着如何能够避开读取全部，然后再精确地获取我们想要的全部」；触发：2026-12-23 实测内部会话约 3 万条、启动卡死 +「好多同事一个会话走遍天下，能用到天荒地老」。现状全量读点与 file:line 见详案 | `doc/plan/long-session.md`（详细设计草案 + 验收草案 · ⛔ 未定案） |
| C135 | **长会话前端：转录稿虚拟滚动 / 渲染上限**：分页只保证首屏 50 条，用户翻上去仍会把几万条累积进 DOM；改成只渲染视口附近的回合（或给出可接受的渲染窗口上限），保持滚动位置补偿、流式最后一轮、自动补页语义 | `app/components/transcript-pane/index.tsx:99` 的 `canAutoFill` 会持续取页；`Transcript` 直接 `turns.map` 渲染全部（详案）；C115 交付了分页但未解决 DOM 累积 | `doc/plan/long-session.md`（设计待定 · ⛔ 未定案） |
| C136 | **长会话收尾：整文件读写改造**：`SessionManager.rename()` 全量读 + 重写整文件，`/api/chat/export` 同步 `readFileSync` 整份读；改名改头时不再重写整文件、导出改流式（以及评估 adoptFirstMessageAsTitle 的同类全量路径） | `lib/session/manager/index.ts:122-138`、`app/api/chat/export/route.ts:39`（详案）；否则大会话上重命名/导出会再次卡住 | `doc/plan/long-session.md`（待定案；可并入 C134 批次） |
| C118 | **pi 插件 → statve 插件 的转化脚本（后期）**：把按 pi 扩展接口写的插件自动改成我们的扩展 —— ⚠️ 怎么转（源码改写脚本 / 其他形式）还没定，能转多少能力也未知 | 用户 2026-12-22：「后期我们会做 pi 的插件 自动化改成我们的插件 可能会添加转化脚本」；**前置：C117 的自建扩展接口先定形** | —（未定案） |
| C28 | **会漂的东西改成「跑一下就报」**：① 状态列生成式 ② 判词扫描。判据 = **凡是「需要有人定期回头检查」的字段都会烂**（实测 10 处不一致） | 2026-09-14 对账实测 + 09-15 前提同步审计 | `doc/plan/c28-generated-status.md`（材料已归位 · ⚠️ ① 的旧设计已被 09-18 落地改写 · 未定案） |
| B21 | **前端状态派生 CSS 化（落点实施）**：B20 的两个落点（command-menu hover 去 JS 化 / 布尔类名 → `data-*`） | B20 方法论 | `doc/plan/b21-css-derived-state-rollout.md`（材料已归位 · 未定案） |
| B12 | **中断 / 崩溃会话自愈**：扫描尾部未配对 toolCall → **不改文件**，重建上下文时补合成 toolResult | Claude Code / pi resume | `doc/plan/b12-interrupted-session-heal.md`（材料已归位 · 未定案） ｜ 验收：手工构造孤儿 toolCall 会话文件 → 正常发消息不 400；合成结果进上下文且前端可见 |
| B5 | **hooks 注册表**：`beforeToolCall` 泛化成 `onBeforeTool` / `onAfterTool`。⚠️ **含 E5**（审批策略硬编码 → per-tool 重构） | CodeWhale / DSH hooks；⚠️ **动红线文件** `lib/agent/index.ts`；⭐ **C1 的 MCP 审批补丁会把规则留在两处，靠 E5 收口**（2026-12-01 拍：先补丁、E5 后做） | `doc/plan/b5-hooks-registry.md`（材料已归位 · 未定案） |
| C23 | **抽取降噪：把导航 / 页脚 / 图片链接从正文里剔掉**（2026-09-14 用户真机复跑给了**真实样本**：36氪频道矩阵 17 个品牌名，粗估 2000 字符 / 40%） | 反参照：opencode `core/src/tool/webfetch.ts` 与 DSH `tool-web/fetch.ts` 都**不**按标签删导航（它们只做 §7.14.4 那层"删不可见内容"） | `doc/plan/c23-extraction-denoise.md`（**C24 复查判：无法复查 · 等真样本** —— 见该文件 六） |
| B8 | **前端单元测试**（**非核心**）：纯函数层先行，组件 / hooks 层等「冻结信号」 | vitest + Testing Library（参考 DSH test-support） | `doc/plan/b8-frontend-tests.md`（材料已归位 · 未定案） |
| B7 | **终端加固**：bash 输出全量落盘 + shell 危险分析（重定向/嵌套检测） | Reasonix shellsafe | — |
| C46 | **hook 里「同步 setState / 读 ref」的 5 处重构**：C45 带理由豁免了这 5 处 —— ①「外部数据消失→关面板」「换项目→进 loading」「跑完→重拉列表」都是 effect 驱动的同步 setState ② `useStickyScroll` 在渲染期读 `ref.current`。修法要动组件/hook 的状态模型（改成派生值、或换 `useSyncExternalStore` 之类），**可能改行为、需真机验收** | React 官方「You Might Not Need an Effect」+ `eslint-plugin-react-hooks` v7（随 `eslint-config-next` 进来的 React Compiler 时代护栏）；**触发条件：删掉那 5 处 `eslint-disable` 注释即可复现**（这就是它的检查方式） | — |
| C47 | **`bash` 子进程继承父进程全部环境变量** —— 模型一条 `echo $env:DEEPSEEK_API_KEY` 就能把你的 key 读走（**既有暴露，非 C1 引入**）：是否清洗、清洗到什么程度 | 2026-09-22 实读 `lib/tools/bash/bash-runner/index.ts:105-115`（`bashProcessEnv` 把 `...base` 原样展开，**一个都不删**，只加了 NO_COLOR / TERM / PAGER / GIT_PAGER）+ `lib/config/index.ts:119`（key 从 `process.env` 读）+ 本机实测 `.env.local` 含该键；对照 **DSH `scrubbedParentEnv`**（删掉名字含 KEY / PASSWORD / SECRET / TOKEN 的变量 —— `doc/plan/c1-mcp.md` 5.6 有 file:line） | `doc/plan/c47-bash-env-scrub.md`（材料已归位 · 未定案；**2026-10-08 补官方 MCP 客户端包的「白名单」对照**） |
| C53 | **技能加载改成两阶段**：清单阶段只读 frontmatter（name + description），同名覆盖在清单层判；**选中之后**才读正文 + 递归列文件；`skill` 工具不再为 1 个技能全量扫 | 实测（2026-11-11，本机热缓存、每技能 17 文件）：30 技能 6.5ms / 300 技能 63ms / 1200 技能 ≈250ms，而**每条消息**都付一次；而清单只用到 name+desc。触发：用户「我一直以为咱们是只取 name+desc、选中再取详情」——现状是一次全读 | `doc/plan/c8-skills.md`（补记 12） |
| C54 | **技能清单的规模上限与检索**：清单变大时不截断，改成「共有 N 个，用检索找」；面板的模糊匹配同时看 description（现在只看 name/aliases） | 实测：1200 技能清单 ≈77k 字符（每轮都付 token），而前端模糊匹配 1200 条只要 152µs ⇒ 瓶颈在 token 不在过滤；⚠️ 上限只能封「给模型看的那一份」，扫描层与面板快照必须全量，否则模糊匹配会搜不到被截掉的技能 | `doc/plan/c8-skills.md`（补记 12） |
| C62 | **单回合重试**：把某一轮的 prompt 原样再发一次（**不替换历史**，历史里多一轮） | 用户 2026-11-18 定「暂时不做重试，加到 plan 里面」。⚠️ **语义坑**：用户会以为是「重新生成」，实际是「再问一遍」；要么把按钮改叫「再问一遍」，要么先做会话分叉（C18 / C27）。旁证：pi-web 那条路是 fork / edit（`MessageView.tsx:554-560`），它也没有裸的「重试这一条」 | `doc/plan/chat-surface-dsh-alignment.md` |
| C65 | **bash 的「本会话允许」**：弹框加一档「这个会话里不再问 bash」（只对 bash；写 / 改 / 删仍一次一问）。⚠️ **2026-11-18 已经实现过一版、当天撤回**：用户判「影响太大」—— `bash` 不参与越界判定（`classifyEscape` 的 `PATH_TOOLS` 里没有它），放行即等于 **YOLO 的 bash 部分**，命令访问工作空间外也不再问且无提示 | 用户 2026-11-18 两遍原话：「每次一 bash 我都需要点击审批，太烦了」→ 实现 → 「撤回 bash 所有的更改，这个影响太大了，单独加 plan」。设计材料、撤回根因、四条候选路线（A1 只放行"判得出在工作空间内"的 / A2 放行但留可见记录 / A3 真沙箱 C2 / A4 不做）全在 `doc/plan/chat-surface-dsh-alignment.md` 的 **4.16** | `doc/plan/chat-surface-dsh-alignment.md`（4.16 是设计材料，不是现状） |
| C66 | **块级流协议（C58 的"完整版"）**：把现在两条回调（`onDelta` / `onReasoningDelta`）统一成 pi 那种 canonical 事件 —— `text_start/delta/end` · `reasoning_*` · `toolcall_*` 各带 `contentIndex` + `partial` 快照，引擎只负责转发、**不认识 provider** | pi：`packages/ai/src/types.ts:831-848`（事件联合）+ `packages/agent/src/agent-loop.ts:424-451`（原样转发）；触发：2026-11-19 用户拍「C58 先做单模型简约版，完整版后面迟早要做」 | `doc/plan/chat-surface-dsh-alignment.md`（4.17 ③ 的分界判据） ｜ 验收：接 C25（第二家 provider）**之前**做；验收 = 引擎不再出现任何 provider 概念、下游只靠 contentIndex |
| C70 | **上下文固定开销读数**：在 C68 那个缓存命中环旁边显示「本次固定开销 ≈12.7k token（工作区记忆 9.5k / 工具定义 2.3k / 基础提示词 0.9k）」，让"提示词是不是太重"第一次有数字，而不是靠体感 | B10 定案讨论时的结论（用户 2026-11-27）：「该不该拆 `AGENTS.md`」**没有代码答案**，判据是**可观测**，不是字节数 ⇒ B10 详案 3.4 写明「建议另开一行池子」。数字出处：`createToolRegistry().definitions()` 序列化 8,594 B · `buildSystemPrompt()` 3,096 B · 工作区 `AGENTS.md` 41,166 B（2026-11-27 实测）。⭐ 它顺带能答另一个问题：**记忆这一节的读取有没有失败**（读失败今天是静默的，见详案 3.4 那条 ⚠️） | — |
| C71 | **系统提示词的产物可重放**：让"那次 run 模型到底看到了什么提示词"事后查得出来 —— 今天 `buildSystemPrompt()` 的返回值只流进 provider，**会话日志和轨迹里一个字都没有** | DSH 第一设计原则「model-visible state 能从会话日志重建」；pi 1.0.0 的形态更彻底 —— **系统提示词本身就是转录里的一个节点**，按名分节、改的时候只发**节的差量**（`core/system-prompt.ts:127-228`）。用户 2026-11-27 判定「落盘不该和 B10 混在一起」（B10 详案 §五）。⚠️ 走 pi 那条形态会**碰 `runAgentLoop` 的 `systemPrompt` 边界**（可能触红线 `lib/agent/index.ts`），所以它是独立一项，不是顺手改。2026-12-09：C87 定案「第一版只显示最新版本、不落盘」⇒ 多版本由本项承接；候选方案 a 全文 / b 指纹 / c pi 式已记档，推荐先 b 后 a | `doc/plan/prompt-replay.md`（材料；设计未定 ⛔） |
| C72 | **一次 turn 的工具输出总量上限**：现在 5 次工具调用各 50KB 就是 250KB（≈6 万 token）全进上下文，**逐工具有上限、合计没有闸** | codemode 那边对应的是 `MAX_OUTPUT_CHARS` / `MAX_OUTPUT_ITEMS`（16Mi / 10 万条）；我们的上限是分散的约定（`read_file` 50KB / `bash` 64K 字符 / `web_fetch` 1MiB），没有任何一处管合计。依据与"为什么现在不做"都在 `doc/plan/c69-mcp-tool-overload.md` 的 2.14 ③：**今天是工程理由不成立（前缀缓存 + 1M 窗口），不是"学习项目没必要"** ⇒ 条件触发，等真出现"一个 turn 读几十份文件" | `doc/plan/c69-mcp-tool-overload.md`（2.14 ③） |
| C73 | **新工作空间的种子 `AGENTS.md`**：新建工作空间时自动生成一份模板（几行标题 + 「在这里写下这个工作区的规矩」），让 B10 的注入有东西可吃 | B10 明确没做（详案 §五）：会让"文件不存在时行为不变"这条验收变糊 —— **先立判据，再给模板**。参考：codex 与 pi 都有各自的种子形态（未逐份核对，定案前要读） | — |
| C76 | **弹窗整体重做**：现在**三套**弹窗各长各的 —— ① 工具审批四档（`Y 允许` / `A 本会话允许` / `P 一直允许` / `N 拒绝`）② 越界危险提示 ③ `ask_user_question` 提问框。统一成一个原语（同一个遮罩 / 同一张卡 / 同一套按钮档位），并重画视觉 | 用户 2026-12-01 原话：「**所有的弹窗我都觉得不好看 我想重构**」。⚠️ **纯 UI** ⇒ 按 `AGENTS.md` 11.8 **必须先出静态 demo**（改前 vs 改后并排 + 真实文案），确认后才写 `app/`。⚠️ **与 `B5`（内核审批接口 per-tool 化）是两件事**：B5 管"谁决定要不要问"，本项只管"问的时候长什么样" —— 可以先后做，**不要混在一个 commit** | — |
| C84 | **给模型一把写 MCP 配置的工具**：它替你「装一台 MCP」时能真正落到 `<数据根>/mcp.json`；**凡是 AI 写的配置必须用户确认**（写的是 AI 的东西，这才是有意义的门）；顺带抄 pi-web 的**粘贴导入**（Claude / Cursor / VS Code 的 JSON 直接转成本应用格式） | 2026-12-03 真机：用户让 agent「配一下 weather」，模型把 `mcp-weather.json` **写进了会话工作空间** `E:\codeRead\zustand\`（格式完全正确），而真配置 `~/.statve/mcp.json` **压根不存在** ⇒ `/mcp` 永远 0 台。模型知道路径（`mcp_status` 的描述里就有），但文件工具被围栏锁死。参照 DSH 的 `mcp_connector_configure`（宿主写配置）与 pi-web 的 `lib/mcp-import.ts`（粘贴导入别家 JSON） | — |
| C88 | **MCP `resources` 原语**：让 server 提供的资源（文档 / 文件树 / 数据库行…）能被列出来并读进来 —— 三把工具：列资源 · 列资源模板 · 按 URI 读；只有声明了 resources 能力的 server 才注册它们 | 一手：pi 的 `extensions/mcp/resources.js` 就是这三把（`list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource`），连 `describeState` 都会标 `· resources`；DSH 也正好是这三把（我这边的工具列表里就有）。触发：接 docs / 文件树类 server 时 tools 不够用 —— **资源是 MCP 三大原语之一，我们只接了 tools**（2026-12-04 审计见 `c1-mcp` 9.18 之后） | — |
| C89 | **MCP `prompts` 原语**：把 server 声明的提示词模板（比如一个 `/review-pr`）列出来并取用 —— **先要定"取回来的模板怎么进对话"**：当作用户消息注入？还是给模型一把工具让它调？ | MCP 规范把 prompts 列为三大原语之一；⚠️ **一手先例薄**：pi 的 MCP 扩展（`dist/extensions/mcp/`）**不处理 prompts**（grep 无 `listPrompts` / `getPrompt`）⇒ "取回来怎么用"没有可抄的答案，语义得自己定（这也是为什么它单独一项、不是 C88 的附赠）。触发：用户接的 server 带 prompts（Claude 生态里 slash-command 类 server 常见） | — |
| C90 | **订阅 `notifications/tools/list_changed`**：server 在长连期间加了 / 换了工具，我们能立刻知道并刷新那一代工具清单，**不用等重连** | 我们代码自认没做：`lib/mcp/manager/index.ts:34` 的注释「第一版**不订阅 `listChanged`** ⇒ 长连期间 server 换了工具我们看不到，要等下一次重连（掉线/重启）才发现」。官方 client 支持订阅（`setNotificationHandler`，类型里明写 `notifications/tools/list_changed`）。⚠️ pi 的 MCP 扩展也没订阅（grep 无 `listChanged`）⇒ 没有一手实现可抄，只有官方 API。与 `doc/plan/c79-reload.md` 里的 **H3 层**（server 端清单变化）是同一件事 | — |
| C91 | **配置页里「卸载技能」**：把某个技能的整个目录（`SKILL.md` + references + scripts）删掉；**只允许删用户级技能根**，删前二次确认并列出将删的文件数 | C80 当初把「卸载」划出去（`doc/plan/c77-c80-config-dialog.md` 4.6：「卸载 / 扩展页……另开」）；它要的是**新的文件操作语义**（删目录 / 只认用户级 / 不可恢复怎么提示），不是把开关多做一档。⚠️ 同页的「pi 扩展」是另一半，将来一起看 | — |
| C92 | **配置页里「添加 / 编辑 MCP server」表单**：写回当前 `mcp.json`（尽量保留结构 / 键序 / 缩进），字段 = 别名 / `command`+`args` 或 `url` / `env` / `description` / `exposure` / `enabled`；**保存前要让人看出"这台危不危险"**。⭐ **`C95` ⑥ 转来一条护栏**：**名字已被占用就要先提示**（重名在 JSON 解析层不可检测 —— 手写两个同名 = 静默丢一台，见 `doc/plan/c95-mcp-hardening.md` 3.1 ⑥） | C77 当初把它划出去（`doc/plan/c77-c80-config-dialog.md` 4.6：「先做表单等于给用户一条『点了却连不上』的路」）。⭐ 它**依赖 C83 后半**（审批判据收窄成"只有明确声明破坏性才问"）—— 否则表单里"标危险"这件事没有接收方 ⇒ 本行应排在 C83 之后 | — |
| C93 | **YOLO 的边界要不要统一**：`bash` **不参与越界判定**（命令里路径无法静态解析）⇒ YOLO 下 bash 事实上**没有围栏**（能读任何文件），而**文件工具**越界仍被拒绝 —— 同一件事两种行为。两条路：**甲** 承认 YOLO = 无围栏（文件工具也放行，行为一致）／**乙** 把 bash 纳入命令级路径检测（更安全但一定会漏） | 2026-12-08 用户问「为啥没有超级模式 一律绿灯的」时核出来的不一致。设计原话（`doc/plan/tool-escape-approval.md` 4.2）：「bypass 下越界写成 allow，等于 YOLO 把围栏也关了」；但那条理由**已被 bash 破掉**（能跑命令 = 能读写任何文件）。⚠️ 真正的隔离靠 **C2**（容器沙箱，未做）⇒ 可能与 C2 一起做更划算 | — |
| C100 | **MCP 非 Windows 的进程树清理**（原 `C95` 的第 ③ 条，2026-12-10 拆出）：`killProcessTree` 现在遇非 win32 直接 `return false`，孙进程留孤儿。**⛔ 平台范围 = 只 Windows：暂时不考虑 macOS / Linux（2026-12-11 用户拍板）⇒ 本行延后，且不是「等一台机器」** | 从 `C95` ③ 拆出（c1-mcp 的 7.7 的 D8 已给设计：`detached: true` 拿进程组 + `process.kill(-pid)`）；**挪出的理由是验收不是设计** —— 开发机是 win32，这条写完无法自证。**⛔ 2026-12-11 又加一条：平台范围外** —— 别再把它当「顺手能做」的活；将来真要上 macOS / Linux，第一件事是改验收（要真 POSIX 环境自证，否则照第 0 条 = 一条新债） | `doc/plan/c95-mcp-hardening.md` 的 3.3（设计搬齐，缺验收形态与跨平台批次归属） |
| C107 | **codemode 脚本发现辅助补齐**：`describeTool()` / `describeNamespace()` / `ALL_TOOLS`、`exit()`、`console.log`（v1 只给 `api()` / `searchTools()` / `text()` / `return`） | pi-codemode 1.10 的 discovery 层（c69 4.10 决策 ⑦）；用户 2026-12-16 定「没做的可以加到 plan 里，现在不做不代表没用」；触发：v1 落地后发现 `api()` 仍不够用时 | — |
| C108 | **codemode 跨调用状态 `store()` / `load()`**：脚本之间保存 JSON 值、写进转录、可按分支恢复 | pi-codemode 1.10（`store`/`load` 写 custom entry）；触发：真出现「脚本 A 的结果要留给脚本 B」时 | — |
| C109 | **codemode 的 `image()` 与 `models.*`**：脚本返回图片块、访问模型目录 / 分类 / 图像生成 | pi-codemode 1.10；触发：与 C12 多模态 / C25 多模型一起做（c69 4.8 非目标） | — |
| C110 | **codemode 提示词预算内联声明（`inlineBudget`）**：把一部分工具签名按 token 预算写进 codemode 提示词节，减少 `api()` 往返（c69 的 B 方案） | pi 1.10 `codemodeSection` + c69 拍 A 方案（默认 0）；触发：v1 实跑发现每次新命名空间都要先查目录太烦 | — |
| C111 | **codemode 高级执行能力**：确定性重放（`start()` + seed）、脚本内并行、TS 声明渲染、脚本间共享状态 | pi-codemode 源码（c69 4.8 v1 明确不做）；触发：真需要重复执行 / 并行编排时再评估 | — |
| C112 | **MCP 逐工具覆盖 exposure（`toolExposure`）**：同一台 server 内把个别工具切到另一档（如默认 codemode、2 把只读工具 direct），支持精确名字 / `*` 通配、精确优先 | pi 的 `toolExposure`（c69 详案的「缺什么才能定案」第 8 条）；用户 2026-12-16 拍「v1 只按 server 配、逐工具覆盖进池子」；触发：真出现「同一台 server 想混搭档位」时 | — |
| C113 | **MCP 工具检索覆盖参数名 / 参数描述（含 `$ref`）**：`tool_search` / `searchTools` 除了工具名和描述，也能按参数名、参数描述命中（解析本地 `$ref` 并设遍历深度上限） | pi 在 1.1→1.7 修过 `$ref` 属性名搜不到（c69 详案 4.10 第 8 条 / 「缺什么才能定案」第 20 条）；用户 2026-12-16 拍 v1 只搜名字+描述，参数级搜索入池；触发：模型用参数名/参数描述搜不到需要的工具，或按 server 列举不够用时 | — |
| C132 | **扩展隔离（worker / 子进程）**：把扩展放进独立执行环境，带超时 / 资源上限 / 权限，兜住游离异步异常与同步死循环 | C117「后续规划」+ 详案第 9 节：v1 同进程无法隔离这两类；与 C2 沙箱方向一致，较重、可选 | — |
| C140 | **全站开关统一用 `ui/switch`**：把其余所有「开 / 关」控件都换成 C114 的新组件（后续新增的开关也只用它，不再各写一套）；真正的复选框（多选、风险确认）不算开关，不硬改。先盘点剩余落点；`directory-browser` 的「显示隐藏项」是原生复选框，是否也按开关处理待拍板 | 用户 2026-12-24：「然后新增一个plan 所有的开关都改成这个」；2026-12-24 盘点（搜 `role="switch"` / `type="checkbox"` / `aria-pressed`）：目前真正的开关只有配置弹框的 MCP / 技能两处，已随 C114 改完；其余是原生复选框、多选或筛选按钮 | — |
| C143 | **轨迹文件积例会无限增长**：每 run 一个 `trace.<runId>.jsonl`，给轨迹设计保留上限与清理（按会话的文件数 / 字节数 / 天数，或全局上限；只清 `trace.*.jsonl`，永不碰 `session.jsonl` 与目录卡；先定默认值与是否需要清理入口） | 2026-12-24 用户：「除了原始的 session 的还有很多衍生的 json 文件，会不会越来越多、该如何管控或者限制」。本机开发数据根实测：55 个会话 / 96 个轨迹文件；`session.jsonl` 合计 4.25MB，trace 合计 71.4MB（最大单文件 4.1MB vs session 0.49MB）⇒ 轨迹才是「好多 json 文件」的主来源（C134 的目录卡每会话只新增 1 个小文件，不按次增长） | —（待定案：先定保留策略） |
| C154 | **模型重试的轨迹事件**（原 B9 §3.4 拆出）：重试时发一条 `model_retry` 事件，让轨迹里看得见「这一轮重试过 N 次」 | 2026-12-29 读 pi 后定方向：pi 把重试分两层——provider 层（pi-ai `retryProviderRequest`，默认 `maxRetries=0`，无事件）在适配器内；**会话层**（`agent-session.ts` 的 `_prepareRetry`，默认 `maxRetries=3`）在 core 循环之外发出 `auto_retry_start/end`（`AgentSessionEvent extends AgentEvent` 自扩），**agent-core 一行不动**。照此：请求级重试留适配器（B9 已完成），事件由包在 `runAgentLoop` 外的 `app/api/chat/_pipeline` 自己发 → **大概不碰红线 `lib/agent/index.ts`**（待验证：适配器怎么把「重试了」传出来）；⚠️ pi 会话层会把失败那一轮从上下文投影里 omit（`_omitRecoveryAttempt`）再重跑，这条要做时一起想；⚠️ 而且 pi 的 `auto_retry_start/end` 是**整轮重跑**触发（轮结束看到 error 消息再跑一遍），不是「请求级重试」的通知——我们 B9 的重试发生在 `complete()` 内部，`_pipeline` 看不到；照 pi 走要么改成整轮重跑，要么让适配器有办法把「重试过」传出来（此条待定）。**pi-web 侧的做法（2026-12-29 读）**：它自己不做重试，只消费 pi 的 `auto_retry_start/end` 事件显示一条黄色提示条「正在重试（N/3）… — 原因」（`hooks/useAgentSession.ts:1809` 一个 `retryInfo` state；`components/ChatInput.tsx:1975` banner；`agent_start`/`agent_end` 时清掉），SSE 断流另用 `useSessionEventStream`（心跳 2.5 次无消息判死、1s 后重连）——即：**先有事件，界面只是一个 state + 一条 div**。**Owner 2026-12-29 的诉求（写进验收）**：用户侧可以静默，但**运维/开发侧必须能在轨迹里查到「为什么等了这么久」**——每条重试事件要带 `attempt / maxAttempts / delayMs / errorMessage（含状态码）`；用户那侧的横幅是可选的两回事，不要因为不做横幅就不记录 | **2026-12-29 形状已定（Planner）**：记录写在 `AssistantMessage.retry`（不新开条目类型），写进 session 本体 → 详案 `doc/plan/c154-retry-observability.md`（设计+验收已齐，可开工）：`AssistantMessage.retry.attempts[{at,status?,errorMessage?,delayMs?}]`；PiAiModel 挂 `StreamOptions.onResponse`（错误响应也回调，只有 `{status,headers}`，无正文/无 delay），DeepSeekModel 在 `postChatCompletion` 里累加；投影两条路径都是显式挑字段（已查实），要单测钉住；不改 session store / SessionEntry / 红线 |

| C163 | **超大尾部消息压不动**：压缩只压「保留区之前」；保留区按 token 预算找切点，但最后一条永远在保留区里——最后一条若是 user / assistant，切点就是它自己；若是 toolResult，切点回退到前一个 assistant，整条超大结果仍被留下。实测：最后一条 500 万字符时，`prepareCompaction` 只压掉前面 1 token，保留区仍 2,500,000 token（远超 1,048,576 窗口）；旧「保留最近 8 条」规则同样包含最后一条。补法两条路：① 通用工具输出上限 + 超限落盘（含 MCP / 扩展 / web_fetch / 用户输入）；② 尾部自身超预算时的策略（截断/落盘或把超大结果压进摘要，但不能丢掉当前用户问题） | 2026-12-30 Owner 提问「最后一条内容超大（好几兆），会把它压缩进去吗」；实测 `lib/session/store/index.ts` 的 `findKeepFrom`（最后一条 user / toolResult 两种形态）→ 保留区 token 仍 2.5M | — |


#### 7.3.5 项目级事项（不属于任何功能/优化）

| # | 做什么 | 依据 | 详细设计 · 验收 |
|---|---|---|---|
| C17 | **包装与开源**（README / 录屏 GIF / 在线 demo 评估 / 开源准备）—— **2026-09-14 定：快速迭代期先不做** | 自身经验 | `doc/plan/c17-packaging-opensource.md`（材料已归位 · 未定案） |
| C29 | **整体评价体系**：先调研现成的 → 评价维度 → 评一遍 statve 自己 → 固化成 skill + 收尾检查项。排期 = 大功能全完成之后 | 首要依据 `Agent-Harness-Survey-ZH-main` §8 + 6 个候选（一手） | `doc/plan/c29-evaluation-system.md`（材料已归位 · **开工先读 `doc/研究/agent评价标准-调研.md`**） |
| C38 | **沟通协议：把「讲明白」变成有检查方式的规则**（8 条病 + 4 个候选方向 · 2026-09-17 用户提出；原话 / 触发场景 / 检查方式全在详案里） | 用户 2026-09-17 原话 + C8 三天的真实样本（同一个决定被二次解释；a1/a2 两条 bug 是功能自己引发的返工） | `doc/plan/c38-communication-protocol.md`（材料已归位 · 未定案） ｜ 验收：—（定案后再写；**必须含"检查方式"**） |
| C41 | **仓库是 public、git 历史里有旧内容 —— 怎么处置**（2026-09-18 从退役的 `会话检查点.md` 收编；**已决但没落地**） | 2026-09-15 会话实测；关联 **C17** 的「敏感信息扫描」这条验收**从来没做过** | `doc/plan/c41-public-repo-history.md`（材料已归位 · 未定案） ｜ 验收：用户拍板三选一（转私有 / rewrite / 明确承担不改）+ 执行完复验 |

#### 7.3.6 条件触发（不排期，但连理由一起记着 —— 免得反复重提）

> **判据（2026-09-14 加）**：不做的理由是「**学习项目没必要**」→ **重审**；理由是「**工程上不划算**」→ 保留。

| 项 | 状态 | 复查结论（目的改为「作品」后） |
|---|---|---|
| **LSP 代码智能** | 💡 讨论中 | 原判理由含「**教学项目收益低**」→ 🔴 **该理由已失效**；但"要起语言服务器进程"是**真实的工程成本** → 作为高成本可选项留在讨论中 |
| **tool_search 工具发现** | ⏳ 条件触发 | 原判「工具超过 20 个才需要，现在 13 个」是**工程理由** → ✅ 仍成立。⚠️ **2026-11-27 改判触发条件**：原来假设工具是**渐进**膨胀（一个一个加，我们控制节奏），但 **MCP 是阶跃** —— 接一台 server 可能一次进来几十把，外部生态里 200 把 ≈ 100+KB（用户 2026-11-27 实测）。⇒ 触发条件从「等工具超过 20 个」改成「**接第一台 MCP server 之前必须定**」，已并入 **`C69`** |
| **codemode（脚本编排）** | ⏳ 条件触发 | 不做它**只丢一条能力**：**「脚本里调 MCP 工具」**。批量编排会退化成：多轮工具调用（20 步 = 20 次往返 + 20 份中间结果全进上下文）或 `bash` + 该 server 的 CLI（受审批打断）—— **`bash` 是我们的穷人版 codemode，只是脚本里调不到 MCP 工具**。**触发判据**：一个 turn 调 **10+ 次**同类 MCP 工具成为常态 / 任务跨 **3 台以上** server / 工具结果占上下文 **> 50%**（`C70` 的读数能看见）/ 用户反复提"批量抓取汇总"。⚠️ **前置是 `C2`（沙箱），不是 `C1`** —— 有沙箱它才便宜。三条"将来做不返工"的保险已进 C1 设计（`doc/plan/c1-mcp.md` 6.12）；净损失、四条不做的理由、pi 踩过的坑见 `doc/plan/c69-mcp-tool-overload.md` 2.14 |
| **monorepo 抽包**（`lib/` 抽成共享包） | ⏳ 条件触发 | 原 Phase 6：「若出现『内核要被多个入口复用』的需求，这是**换架构的正确时机**」→ **工程理由，仍成立** |
| **内存态 Map**（`toolApprovals` / `userAnswers` / `runControllers`） | ⏳ 条件触发 | 单进程 OK，**多进程失效**（外部评估 E6；原先只记在已删的「外部评估问题清单」里）。与 **C6 工作区 / 部署**相关，触发时处理 |
| **工具注册表生命周期改长驻**（会话级 / 进程级） | ⏳ 条件触发 | 现状是**每请求组装**（贴 pi create-harness；08-27 特意拆掉了 route.ts 顶部的模块级单例），`ToolContext` 的值因此可以在组装时焊进工具闭包。**用户 2026-09-16**：「**我不能给你肯定我们的注册表以后一定还是每次请求重建**……如果改动的话就是大改了，整个会话应该都是大改了」→ 故记为**条件触发**。**触发时要做的**：环境值不能再靠组装时焊死，必须改走 `execute` 的**运行时参数** —— **pi 的长驻形态就是这么做的**（`execute(toolCallId, params, onUpdate, toolContext, …)`）；⚠️ **会碰红线文件 `lib/agent/index.ts`** → 走红线流程（精读 pi → 对比 → 展示 → 用户拍板）。**为什么现在不做**：今天没有让它长驻的需求（14 个工具对象每请求重建的开销可忽略），提前做就是**为一个造不出来的场景动红线**。背景见 `doc/plan/c8-skills.md` §11.1 第 3 条 |

> **已从本表移出**：~~B22 衍生「刷新后重连正在跑的 run」~~ → **已升为排期项 `C27`**（见 §7.3 需求池，2026-09-14 定）。

**原判原文留档**（2026-09-14 之前写的，一个字没改）：

> **非核心/可选（暂不排期，条件触发）**：**LSP 代码智能**（重型依赖——要起语言服务器进程，教学项目收益低；真需要代码智能时再评估）和 **tool_search 工具发现**（工具超过 20 个才需要，现在 12 个；等工具膨胀时再评估）。这两项不是"不学"，是"条件触发"。
> **B22 衍生未来项（2026-09-02，用户暂不接受当前方案、记入优化项）**：**刷新后重连正在跑的 run**——B22 一期接受"刷新 = 放弃实时观察，回 A 看落盘结果"（runStore 内存态，刷新丢；服务端 run 仍继续跑完落盘）。要补实时需服务端 run **脱离请求生命周期**（run 与 POST 连接解耦、可重连订阅，opencode Session Runtime 形态），是独立大工程，条件触发（用户明确要时）。


#### 7.3.7 已交付（交付 / 并入的历史项 —— **别在这里找活干**）

> **这里放的是已收口的项**（交付 / 并入别项的历史，**别在这里找活干**）。搬过来时原「详细设计」「验收（交付证据）」两格合并进第 4 格，**一个字都没删**；搬进来 = 不再排期，引用它时按 ID 搜，编号永久保留。
> **有多少条？别在正文里写数字** —— 手写的计数就是 `C28` 说的"会漂的字段"（2026-12-14 就实测过：正文写 69、实际 70，因为最后一刻才把 C42 搬进来）。要读数跑 `node scripts/check-plan.mjs --list`，它是**唯一来源**。

| # | 做什么 | 依据 | 收口记录 · 交付证据 · 详案 |
|---|---|---|---|
| A1 | **Phase 5 task 面板** | DSH todo / CodeWhale todo_snapshot | 交付证据：模型产出任务清单，前端显示进度，刷新不丢 |
| B1 | **审批升级四步**：只读命令放行 / 分级模式 / 审批日志 / 面板 + 记忆 | Reasonix / CodeWhale / pi | 交付证据：✅ 四步全部落地（2026-08-26） ｜ `doc/plan/b1-approval.md` |
| B2 | **真摘要压缩**：拼贴 → 调模型生成结构化摘要（pi 六段 + DSH Files/Errors 两段；增量 previousSummary；经济性检查；MOCK 降级拼贴） | pi compaction + DSH + Reasonix | `doc/plan/b2-compaction.md` + `doc/02-*.md`（四家对照） |
| B22 | **多会话并行 run（session-owner 架构）**：run 的 owner 从 UI 变会话 —— 切会话不取消在跑的 run | DSH useProjection / opencode run-coordinator | 交付证据：✅ 浏览器人工验收场景 1-10 全过（09-04） ｜ `doc/plan/b22-multi-session-run.md` |
| A3 | **L3 Trace Viewer** | pi export-html / OpenHands 泳道（v2 见 C20） | 交付证据：✅ 8 条验收全过（2026-09-14） ｜ `doc/plan/observability.md` |
| A5 | **web_search / web_fetch** | DSH tool-web / codex 决策边界 / opencode webfetch | 交付证据：✅ 真机验收通过（2026-09-14） ｜ `doc/plan/a5-web-search.md` |
| C1 | **MCP 接入**：接 MCP server，把它的工具变成我们的工具 —— **但不一次全给模型**（`deferred` + `tool_search` 按需加载） | 官方 spec 2026-07-28 + 本地五家一手（smolagents / opencode / codex / langchainjs / DSH；**Cline 已划掉**，本机没有）+ pi 1.5.0 起内置 MCP（详案 §十一）。⭐ **2026-12-01 定案**：**B 路线**（官方 `@modelcontextprotocol/client@2.4` 的 `Client` + `StdioClientTransport`）、名字 64 / `[A-Za-z0-9_-]`、被改写才加 12 位 hash、整代原子换、安装层弹窗、连接常驻 + 懒连接 + 无限退避、**分级暴露（MCP 默认 `deferred`，内置 14 把 `direct`）** | 交付证据：见该文件 §七（7.1 单测 / 7.2 真机 / 7.3 失败清单 F1–F9 / 7.5 夹具；**7.2.1–7.2.2 是三次真机验收的原始记录**） ｜ `doc/plan/c1-mcp.md`（**已定案**：文件头「定案速览」+ 6.11 分级暴露 / 6.12 为 codemode 留的三条保险 / 6.13 能力声明 / 6.14 B 路线落地 / 6.15 instructions；验收 §七 v1） |
| C8 | **Skills**：`skill` 工具 + `/` 面板技能条目 + 裸名手势 `/名字` | DSH tool-skill / pi core/skills.ts / opencode / codex | 交付证据：✅ §5 十条验收全过（2026-09-17） ｜ `doc/plan/c8-skills.md` |
| C6 | **新增工作空间**：应用内目录浏览器（列一层目录 / 新建文件夹 / 面包屑 / 可手输路径）选一个文件夹，它成为一条**工作空间记录**；**每个会话都必须挂在一个已登记工作空间下** | DSH 一手对照（`host/directory-picker-browse` 的 list/createDirectory + 完全限定路径栅栏；`client/ui-directory-picker-browse` 的应用内对话框形态 —— 行号见详案 2.3）；触发：用户 2026-11-10 定 | 交付证据：见详案 5.1–5.3 ｜ `doc/plan/workspace.md`（**已定案**：16 条决策 + 设计 4.1–4.12 + 验收 5.1–5.3；**旧材料**见 `doc/plan/future-plans.md`） |
| C51 | **工作空间管理**：侧栏按工作空间分组，**每个组头直接新建会话**；组头菜单 = **重命名 / 打开文件夹 / 删除工作空间**（删记录不删会话） | DSH 的 workspace 注册表模型（`docs/subsystems/workspace.zh.md`：稳定 id + canonical path + 显示标题 + 会话归属校验）；触发：用户 2026-11-10 定「每个工作空间可以重命名、删除工作区、打开对应的文件夹」「每个工作空间的新增属于自己的会话」。⚠️ 视觉形态已拍板（原型文件已于 2026-12-10 清理） | 交付证据：见详案 5.1–5.2（I9–I11） ｜ `doc/plan/workspace.md`（设计 4.2b / 4.2d / 4.4 / 4.7b） |
| C33 | **围栏加固：跨盘符绝对路径能穿出工作区**（⚠️ 2026-09-16 真机撞出的**既有漏洞**：只读免审批的 `read_file` 读到了 C 盘，而工作区在 `E:`。09-16 决定「先不修，跟 C6 一起做」；**2026-09-21 用户拍板改成甲案：现在打** —— 因为 `isAbsolute(rel)` 是路径数学、与 root 从哪来无关，而 C33 与 C6 的池子行**在互相等**） | C8 详案 `doc/plan/c8-skills.md` 的 **11.2 节**（现象 / 根因 / 影响面 / 修法 / 用例 + 2026-09-21 施工记录）+ Node `path.relative` 的跨盘语义 | 交付证据：① 跨盘符绝对路径被拒（先红后绿的用例）② `read_file` 被挡 ③ `bash` 读同一资源照常（退出码 0） ｜ `doc/plan/c8-skills.md`（11.2 节即诊断与修法） |
| C34 | **工具规矩的归属**：文本住工具文件，提示词由注册表装配 | 五家一手对照（详案 §二） | 交付证据：✅ 代码 + 真机探针都过 ｜ `doc/plan/c34-tool-guidelines.md` |
| C35 | **反馈色不许复用「面」的 token**（白底上画白色）：中性壳之后「拿 `--paper` 当悬停 / 高亮」的浮层**反馈静默消失** —— 键盘选中也一起没了（**既有**缺陷，非 C8 T6 引入） | 用户 2026-09-16 报障「方向键上下选中没有了」+ 三处实证（`app/globals.css:35-36` · `command-menu.module.css` · `ui/menu/menu.module.css:50,83-86`）＋ **2026-09-20 全库审计**（状态/反馈类 13 处：9 处该改 · 1 处合法 · 5 处硬编码待收编） | 交付证据：① 审计清单逐处核过（13 行，每行写清坐在什么面上）② 甲/乙已拍板（选乙）+ 三点已定 ③ 12 处改用 `--feed-*`、1 处豁免、5 处硬编码收编，`scripts/check-feedback-tokens.mjs` 退出码 0 ④ 真机逐个点一遍：9 条路径的 hover 与键盘选中都看得见 ⑤ `ui-design.md` token 表补第四/第五次调整 ｜ `doc/plan/c35-feedback-colors.md`（**已定案**：审计清单 + 选乙 + 落点与判据） |
| C36 | **bash 错误流：可见、可读、可判**（2026-09-17 从一条**真实**会话记录里查出：模型一条命令 **18 个文件全报错、退出码 0、工具回「成功」**） | 会话记录 `.sessions/s_2026-09-17T00-18-22-102Z_sj9bo2.jsonl`（31-33 行原始证据）+ 本机双版本探针（5.1 与 pwsh 7.6.6）+ 五家一手对照（**file:line 全在详案**） | 交付证据：① `readPwshErrors` 解真 CLIXML 并去重计数 ② 判据抽纯函数后测四种组合（吸收 B19 那五条）③ bash 投稿进提示词 ④ T1 / T2 / T3 各自独立验收 ｜ `doc/plan/phase-4-bash.md` 的 **2026-09-17 追加节**（三个断点 / 实测 / 五家对照 / T1-T3 方案 / 明确不做 / 验收） |
| A4 | **ask_user_question** | DSH tool-ask-user / codex request_user_input | 交付证据：✅ 弹层 → 回答 → 继续 ｜ `doc/plan/a4-ask-user.md` |
| C13 | **斜杠命令面板**（`/compact` · `/clear` · `/export` + ContextMeter） | pi slash-commands / Reasonix commands | 交付证据：✅ 全链路可用（2026-09-01） ｜ `doc/plan/c13-slash-commands.md` |
| B14 | **上下文余量指示**（外部评估 B 级顺手件）：数据已齐（done 帧 stats.tokens + 压缩阈值在 config），只差读数盘加一格"上下文 X%" | Claude Code /context | 交付证据：✅ ContextMeter 圆环已挂在页面上（`app/page.tsx`，2026-09-01） ｜ `doc/plan/c13-slash-commands.md`（并入 C13 的竣工记录） |
| C15 | **开源仓库更新面板**（`/repos` 左右布局 + LLM 总结新增 commit） | git CLI + 复用 B2 模型管道 | 交付证据：✅ 5 文件 36 用例全绿（2026-09-01） ｜ `doc/plan/c15-repo-updater.md` |
| B10 | **工作区记忆文件注入**：`systemPrompt` 常量 → `createSystemPrompt(workspaceRoot)` 工厂，尾部拼接 `workspace/AGENTS.md`（⚠️ 池子这句话已过期，见详案 2.0） | Claude Code CLAUDE.md / pi AGENTS.md / Codex | 交付证据：见该文件 §四（5 条，第 5 条已真机跑通） ｜ `doc/plan/b10-workspace-memory.md`（**已定案**：四家一手对照 + 详细设计（A 方案：塞系统提示词）+ **无预算上限、只设 256KB 安全阀，超阀时交棒给模型自己去 read**（实测固定开销 11.7K→53K）+ 5 条验收；**落盘拆出去了**，不算这一项） |
| C40 | **思考过程渲染（`reasoning_content`）**：适配器**完全没捕获** ⇒ 推理模型的思考既不进上下文、也上不了界面 —— ⚠️ **与 C58 是同一件事**，已由 C58 交付（2026-11-19） | 参考项目怎么渲染 reasoning：**待侦察**（DSH / pi / opencode，**尚未读过，别当已有依据**） | `doc/plan/c40-reasoning-render.md`（材料已归位 · **已被 C58 吸收**，见该文件末尾补记） |
| A2 | **测试框架 vitest** | smolagents / DSH test-support | 交付证据：✅ tools 全测过、`pnpm test` 绿 ｜ `doc/plan/a2-vitest.md` |
| B16 | **引擎核心零测试补齐**：`runAgentLoop` + `deepseekModel` 的单测（block→isError / rewrite / 抛错不崩 / maxTurns；tool_call_id 配对 / 坏 JSON） | pi（引擎测试思想）/ DSH test-support | 交付证据：✅ 31 文件 263 用例全绿（2026-09-01） ｜ `doc/plan/b16-engine-tests.md` |
| B18 | **测试质量细节**：消灭弱断言 / 补 store 树语义 / `approval-memory` 显式 reset | 体检报告 2.2 节 | 交付证据：✅ 随 B16 一起完成（2026-09-01） ｜ `doc/plan/b18-test-quality.md` |
| B20 | **前端状态派生 CSS 化（方法论）**：结构位置→兄弟选择器 / 布尔→`data-*` / 尺寸→container query | DSH `chatperf` 三 commit + 决策笔记 | 交付证据：✅ 已记录（2026-09-01） ｜ `doc/plan/b20-css-derived-state.md`（**B21 动手前先读**） |
| B17 | **前端渲染优化**（②③⑤）+ **决策区输入框常驻**（④） | 体检报告前端专项 + 输入框常驻模式 | 交付证据：✅ 流式不再全树重渲；审批/提问时输入框被盖住且行为等价 ｜ `doc/plan/b17-frontend-race-and-render.md` |
| C19 | **存量模块「实现与单测同目录」收编**：20 处存量违规搬进 `<模块>/index.ts` | `AGENTS.md` 6.5 + 自家 `lib/tools/` 先例 | 交付证据：✅ 20 处 / 40 文件全搬完，git 认作改名（`dea7d1b`） ｜ `doc/plan/c19-module-colocation.md` |
| B19 | **bash 工具定义测试补齐**：`lib/tools/bash/index.ts`（`createBashTool`）零测试，其他 10 个工具都有 | 对齐 lib/tools 其他工具 index.test.ts | `doc/plan/b19-bash-tool-tests.md`（材料已归位 · 未定案） |
| C24 | **网络查询优化 —— web 后端整体复查**（用户 2026-09-14：「后端我们单独开一个网络查询优化 task，进行整体的复查」）：**不是加功能，是把 A5 这一整块从头到尾过一遍** | opencode `core/src/tool/`（`webfetch` + `websearch` + `tool-output-store` + `AGENTS.md`）/ DSH `packages/web/tool-web/` / codex `web.run` 决策边界 | 交付证据：① 9 条逐条有结论（修 / 不改 + 理由 / 开新项），不许留 `—` ② 判"要修"的按 11.5 先红后绿、独立 commit ③ 复查报告带证据（file:line / 真机样本 / .traces 引用）④ ⑨ 用真机轨迹（≥3 次）判，无样本不给结论 ⑤ `tsc` 0 + 全量绿 + `check-plan` 0 ｜ `doc/plan/c24-web-review.md`（**已定案**：范围定稿分三类 / 逐条查法与判定标准 / 新增验收定稿） |
| C22 | **工具输出的「超限不丢」两层**：现在是**截断即丢弃**，opencode 是**留一份 + 给路径**；第二件 = **生产者上限与模型上限分两层** | opencode `core/src/tool-output-store.ts` + `core/src/tool/AGENTS.md`（Output 节）／对照 langchain `webbrowser.ts`（"不把全文给模型"的 RAG 路线） | 已并入 C44（跟它，不跟本项） ｜ `doc/plan/c22-output-overflow.md`（**C24 复查已判**：活口升格 C44 / 其余不做 —— 见该文件 六） |
| B3 | **UI V2：尺度升级 + 原语库**（按钮 ≥34px 命中区 / 第一个原语 Menu / 面板 chrome 统一） | DSH `dsh-client-ui-primitives` + Reasonix 面板族（走读 18） | 交付证据：✅ ①尺度（`--hit: 34px` ×7 处）②Menu 原语接进会话行 ③④经 §10.8 评估收口 ⑤checklist 落地（2026-09-18 复核） ｜ `doc/plan/ui-design.md`（材料已归位 · 未定案） |
| C18 | **会话 + 压缩 联合重构**（产品化前置）：**A 档已收口**（砍树 + 撤兼容）· B 档消解 · C 档条件触发；余 ⑥「按工作目录分组」与 C6 绑一起 | DSH `session-format` / `session-projection` / `session-query` / `compaction` / `session-persistence-jsonl`（两层的 project/session 目录树）+ C6 工作区选择 —— 完整清单见详案 | 交付证据：✅ A 档 3 件 + 砍树（`10850dc`）已落地；B 档消解（2026-09-14，详见详案 §7 / §8） ｜ `doc/plan/session-compaction-refactor.md`（材料已归位 · 未定案） |
| B2.1 | **压缩打磨三件套**（DSH 走读 24 触发）：① compaction entry 补审计字段（被压消息 id 列表 + 摘要模型名）② "摘要必须更小" fail-closed 检查（摘要 ≥ 被压区域不落盘）③ tool-pairing balance 升级（替代"第一条不是 toolResult"单点修正）；B 类不抄（锁/KV cache/影子价格/错误分类/接口抽象——场景不需要） | DSH compaction（走读 24 施工单） | 已并入 C18（跟它，不跟本项） ｜ 原状态原文：💡 讨论中（条件触发：① 长期会话复盘时 ② 下次动 compact.ts 时 ③ 遇孤儿工具坑时）。⚠️ **若 C18 开工则并入 C18**（本项是"够用版打磨"，C18 是"重构级"——同一处别改两遍） ← 并入 C18 |
| C43 | **隐藏技能守卫用例的子串误报**：`lib/skill/index.test.ts` 用 `catalog` 的**子串**包含判断，而隐藏技能 `teach` 是可见技能 `slidev` 描述里 "teaching materials" 的子串 ⇒ **产品行为是对的**（隐藏技能确实没进清单），错的是断言的匹配方式 | 2026-09-20 全量单测实测（C36 T1 验收时撞见；`git stash` 摘掉 T1 改动后照样红 ⇒ 非 C36 引入）+ 本机技能根实读（9 个 `disable-model-invocation: true`） | 交付证据：✅ 判据改条目层（三处）+ 确定性回归用例（slidev/teach 那一对）+ 变异检验（换回子串 → 正好那条红）；全量 738 用例 0 failed ｜ `lib/skill/index.test.ts` 的 `catalogEntryNames`（判据落在**条目**层） |
| C45 | **ESLint + Prettier 接入**：现在提交前没有任何语法检查与代码格式化，全凭人眼看 —— 加静态检查 + 一键格式化，把 AGENTS.md 里那些"靠记性"的规矩（命名 / 分层 / 圈复杂度）变成"跑一下就报" | 同级项目 `E:\work-space\aI-admin-pro` 的实际配置（eslint flat config + 自定义硬规则 + prettier 三插件 + husky/lint-staged）+ Next 16 官方 ESLint 文档（`next lint` 在 16 已删除，改走 CLI + flat config + `eslint-config-next`）；触发：用户 2026-09-22 发现「我们项目没有语法检查和代码格式化」 | 交付证据：① `pnpm lint` 0 error 0 warning ② `pnpm format:check` 退出码 0 ③ tsc 0 ④ 单测全绿（格式化不改语义）⑤ 21 处死代码真删掉、不是 disable ⑥ **红线文件零改动**（`git diff` 不含 `lib/agent/index.ts`）⑦ 4 处查表函数豁免带理由注释 ⑧ 钩子实测挡得住 ⑨ `pnpm dev` 页面不变（✅ ①–⑧ 全过：单测 **748/748**、钩子 A/B 两侧实测、`pnpm lint`/`format:check`/`type-check` 三脚本退出码 0；⑨ 只做了**冒烟** —— `/` `/repos` `/api/sessions` 全 200、dev 日志无报错，**人工交互没点**（用户 09-22 明确不做真机），见详案 8.2） ｜ `doc/plan/c45-lint-format.md`（**已定案**：实测基线 3 张表 + 三条"为什么不能照抄" + 拍板记录 + 清理顺序 + 提交切分） |
| C48 | **会话存储按工作空间分组**（**乙**布局）：`<数据根>/sessions/<工作空间键>/<会话 id>/`，主日志 / 轨迹**同住一目录**；删会话 = 删目录。核心成本：**4 处各自拼的路径收成一个模块**（C52 删掉审批侧车后从 5 处降到 4 处），漏改不报错、只静默少东西 | DSH `session-persistence-jsonl` 的两层布局（`format.ts:225-269`：项目键有损、会话段单射、无 cwd 落 `_no-cwd`）+ 会话目录语义（原注释 "available for future session-local artifacts"）；触发：用户 2026-11-10 定「存储也需要分组」「按乙方案」 | 交付证据：见详案 5.1–5.3 ｜ `doc/plan/workspace.md`（同 C6：设计 4.1–4.4、4.9–4.10，验收 5.1–5.3） |
| C49 | **会话列表按工作空间分组显示**：组标题 = 工作空间**显示名**（同名靠重命名区分，不显示路径）；组头**始终显示**（它带 新建 / 重命名 / 打开 / 删除 四个动作）；每组先渲染 **5 条** + `展开其余 N 个` | 用户 2026-11-10 定「列表按照不同的工作空间分组」+「只显示文件夹名称」+「先加载前五个」；现状 `SessionSummary` 没有 `cwd`（`lib/session/manager/index.ts:30-37`），而 `cwd` 已写在会话头里 | 交付证据：见详案 5.1–5.2（I7） ｜ 同上（设计 4.4，分组是纯函数 `app/lib/session-groups`，node 可测） |
| C50 | **全局数据根 `~/.statve`**：sessions（+未来 mcp）住这里；资源读取顺序 **项目·statve > 项目·agents > 用户·statve > 用户·agents**，同 key 覆盖不合并 | DSH 的家目录 `~/.dsh`（`DSH_HOME` 可覆盖，`docs/config-catalog.zh.md:400,848,3360,3397`）；触发：用户 2026-11-10 定「数据根指定到 C 盘用户目录的 .statve」+「全局 skill/mcp 读 .statve 和 .agents，statve 优先」。⚠️ 作废 `lib/config/index.ts:131-138` 那条「技能只做一个根」的决策 | 交付证据：见详案 5.1（`lib/resources` 6 条） ｜ `doc/plan/workspace.md`（设计 4.1、4.8） |
| C52 | **删掉审批侧车 `approval.jsonl`**：审批决策已经逐条进轨迹（`tool_permission` 事件），侧车**只有人写、没人读** ⇒ 删模块 + 两处写入 + `delete()` 里的侧车分支 | 证据：`loadApprovalReceipts` / `replayApprovalReceipts` 的调用者只有测试；引擎在 `lib/agent/index.ts:271` 发 `tool_permission`；触发：用户 2026-11-10「我都有 trace 了，为啥还要 approval.jsonl」 | 交付证据：见详案 5.1 / I5 ｜ `doc/plan/workspace.md`（决策 16 + 4.12） |
| C55 | **越界 → 危险操作审批接线（4.6）**：模型读写工作空间外的文件时从「围栏直接抛错」改成「**先问人**」—— 危险样式弹框、列绝对路径、批准后**一次性**放行；只读 `bash` 命中越界痕迹时不再静默自动放行 | 三个纯函数早已落地并测过（27 条，`8122f3e`），但**接线**在 4.15 的 commit 切分里没有落点 ⇒ 详案 4.6 的 I4 验收过不了（详见 `doc/plan/tool-escape-approval.md` 2.3） | 交付证据：见该文件 5.1 / 5.2 ｜ `doc/plan/tool-escape-approval.md`（已定案：数据流 + 判定顺序 + 逐文件契约 + 两期切分；**七节补记推翻了 bash 二期，改成一律弹框**） |
| C56 | **会话侧栏收敛 + 选空间即开会话**：① 会话行从三行字（标题/预览/时间 ≈69px）压成**单行 34px**（时间靠右、悬停让位给 ⋯）② 登记工作空间成功后**立刻建一个空会话并选中**（空标题 + 回退文案「新会话」）③ 没有会话时输入台与发送按钮一起禁用并给出路 | DSH `ui-workspace/src/client/rows/Rows.module.css:112-126,181-244`（会话行 32px 单行、标题 14/20、时间 10/16 靠右）+ `ui-conversation/README.md:111`「Selecting a Workspace creates the Session … the first message is not required」；现状 `app/components/session-list/session-list.module.css:94-146`（三行 ≈69px）、`app/page.tsx:547-554`（登记完只关对话框）、`app/api/chat/route.ts:68-110`（无会话 ⇒ 404「会话不存在：default」） | 交付证据：见该文件 5 / 8.7 ｜ `doc/plan/session-sidebar-ux.md`（设计 + 验收 + **七节实施记录：会话归属** + **八节：状态点改成「未读结局」两轮返工 + 高亮贴边/浓度**） |
| C57 | **转录稿与输入台重排（对齐 DSH）**：去掉每条消息左侧「你 / AGENT / 时间」发言栏；用户消息改右对齐气泡、助手整宽；工具调用的「CALL 行 + 结果卡」合并成一条 24px 流程行；回合尾加「用时 · N 步」并可折叠整回合；间距改 4 / 12 / 16 三档；输入台收成「卡 + 工具栏（模式 chips / 上下文圆环 / 34px 发送圆）」 | DSH 一手源码：`ui-chat/src/client/chat/ChatView.module.css:86,91-98,140-144`（间距层级）、`ui-primitives/src/UserMessageBubble.module.css:1-11` + `ui-chat/src/client/chat/MessageItem.module.css:3-21`（右气泡与宽度上限）、`ui-primitives/src/DisclosureRow.module.css:30-40`（24px 流程行）、`ui-chat/src/client/chat/TurnProcessNodeView.module.css:1-18`（用时行）、`ui-conversation/src/client/skeleton/InputBar.module.css:54-92,273-434`（输入台三层） | 交付证据：见该文件 5 / 4.14 / 5.5 ｜ `doc/plan/chat-surface-dsh-alignment.md` |
| C58 | **思维链展示**：`reasoning_content` 现在**逐字丢弃**（`lib/deepseekModel/index.ts:328-332` 只读 `delta.content`）—— 收进消息、渲染成一条可展开的「思考」行（折叠 24px，摘要取最近一段首行）；P3 的实时增量要动红线文件，单列评审 | DSH `ui-chat/src/client/chat/ReasoningRow.tsx` + `ReasoningRow.module.css:41-71`（折叠高度/摘要规则/流式渐隐）、`ui-chat/src/client/reasoning-text.ts`（签名剥离）；实测 2026-11-17：同一个 `deepseek-v4-flash` 直连 API 确实流 `reasoning_content`（一问攒出 242 字符） | 交付证据：见该文件 4.17 ⑥ + 5 ｜ `doc/plan/chat-surface-dsh-alignment.md`（**4.17 定案**；4.8 / 4.9 是草案） |
| C59 | **草稿与会话绑定**：输入框内容按会话各自记住 —— 在 A 打了一半字切到 B，B 是 B 自己的草稿；切回 A 原文还在；发送后清空；会话被删则草稿作废（**草稿不给会话保命**：没发出去就该删） | 用户 2026-11-17 定「这其实是一个新功能，输入框的内容应该和会话绑定」；现状 `app/lib/use-command-menu.ts:67-92`（换会话只重取命令，输入是页面级单值）⇒ 草稿会跟着人串到另一个会话、按发送就发错会话 | 交付证据：见该文件 4.12 验收 1–4（+ 实施记录里的真机六步） ｜ `doc/plan/chat-surface-dsh-alignment.md`（四.12：设计 + **实施记录：A+B 方案 / 三个实施发现 / 已知取舍**） |
| C60 | **`read_file` 支持按行区间读**：加 `offset`（1 数起）/ `limit` 两个参数，上限 **2000 行 / 50KB，先到先停**，超限时给续读提示（`[Showing lines A-B of N. Use offset=C to continue.]`），`offset` 越界报错带总行数；顺带在 `bash` 的 `guidelines` 里写明「读文件用 `read_file`」 | pi `packages/coding-agent/src/core/tools/read.ts`（16.5KB）+ `truncate.ts`（8.7KB），commit `890f920`：`offset`/`limit` 在 `read.ts:14-18`、双上限在 `truncate.ts:1-2`、续读提示在 `read.ts:328-338`、越界报错在 `read.ts:312`；触发：2026-11-18 真机 —— `zustand/src/vanilla.ts`（185 行 / 5,799 字符）我们只给前 1,800 字符 = **33%**，模型绕道 `bash` 读剩余 ⇒ 一个会话 **6 次**审批弹框 | 交付证据：见详案 §五（5 条 + 1 条真机回归） ｜ `doc/plan/phase-3-tools.md`（2026-11-18 追加节：§三 依据 / §四 设计 / §五 验收） |
| C61 | **消息底部动作行**：助手回答下加一行右对齐、**悬停才现**的动作（首发只有「复制」：markdown 原文 + ✓「已复制」1.5s 复位）；失败 / 被停止的回合**常驻**；视觉 22px / 命中 32px | pi-web `components/MessageView.tsx:512-553`（`{/* Bottom row: action buttons + timestamp */}`：22px 高 / 11px 字 / hover 才现 / ✓ 反馈）。⚠️ 当时写了「不抄它的同行时间戳，理由是 assistant 时间戳是发送时刻」—— **那条理由已被 4.15 勘误推翻**（`timestamp` 在流读完装配最终消息时才写），时间戳那一半另立 **`C103`**（2026-12-14）。触发：用户 2026-11-18 定「复制可以做」+ 当时原型已确认（原型文件已于 2026-12-10 清理） | 交付证据：见该文件 5.5 ｜ `doc/plan/chat-surface-dsh-alignment.md`（4.14 设计 / 5.5 验收） |
| C63 | **图标治理**：把 `app/` 下 13 个内联 `<svg>` 收进 `app/components/ui/icons/`，统一成 24 网格 / stroke 1.75 / `currentColor` / 圆角端点；缺的图标按需从 lucide 抄路径（ISC 许可，注释署名），**不装依赖** | 实测 2026-11-18：13 个图标散在 8 个文件，**6 种 viewBox**（24/16/14/13/12/10）× **9 种线宽**（1.2–2）⇒ 并排就"不齐"；主参考 pi-web 同样手写（`SidebarIcons.tsx` 7,992 B / `FileIcons.tsx` / `ProviderIcon.tsx` / `ThinkingIcon.tsx`）；lucide-react 1.75.0（ISC、peer react ^19）只作**取材来源**。触发：用户 2026-11-18 问「lucide-react 能用吗 / 咱们图标好缺乏」，拍板**方案 B** | 交付证据：见该文件 §五（+ 新增 `ui/icons` 规格单测 12 条） ｜ `doc/plan/ui-icons.md`（**已定案 2026-12-14**：线宽 1.75 / 三例外全认（圆环 + PenMark 留原地、停止进库保实心）/ 检查走 `scripts/check-icons.mjs`；lucide 1.75.0 实际包已下载核实，11 条路径逐字记在 §四.5） |
| C64 | **代码体量预算（长期项）**：前端组件 `.tsx` 单文件 **≤ 500 行**（**物理行**，`split("\n").length`），超了必须拆分；判据做成 `scripts/check-size.mjs`（跑一下就报，违规退出码 1），范围 `app/**/*.tsx`（含 `page.tsx`，不含测试） | 用户 2026-11-18 定「前端的组件不能超过 500 行，超过必须拆分」。✅ **2026-11-20 第一批已拆**：`app/page.tsx` 722 → **479**（四刀：`Composer` / `TranscriptPane` / `StageTabs` / `EmptyHero`），全仓库 `.tsx` 已无超线文件；**判据改用 ESLint 内置 `max-lines`**（`max: 500`，作用 `app/**/*.tsx`，排除测试）—— 用户 2026-11-20 原话「不可以直接写到eslint里面吗 这样超过500就报错了 都不能提交代码了」，自建脚本 `check-size.mjs` 作废⇒ 第二批 2026-11-20：`components/transcript` 480 → **110**（六文件 + 6 个 CSS 模块）。⚠️ 口径坑：同一份内容 `Measure-Object -Line` 数 680、`split("\n")` 数 722 | 交付证据：见该文件 §五 + §九 ｜ `doc/plan/code-size-budget.md`（口径 + 现状 + page.tsx 的四刀 + 验收 5 条 + **§八 实施记录：四个坑 + 对账方法** + **§九 判据改判：自建脚本 → ESLint max-lines**） |
| C67 | **无会话时右栏只放一句话**：一个会话都没有时不再画「禁用的输入台」，改成居中一句「请选择会话，或在工作空间组头点 ＋ 新建。」；输入台因此可以假设"一定有会话"，`hasSession` 那整条禁用链删掉 | 用户 2026-11-20 原话「没有会话的时候 右侧能啥也不展示 提示他先去选择会话吗 这样的话 咱们也不需要苦恼什么禁用问题了」；**改判 C56 ③**（原文「没有会话时输入台与发送按钮一起禁用，并给出路」）。形态已确认（原型文件已于 2026-12-10 清理） | 交付证据：见该文件 九 ｜ `doc/plan/session-sidebar-ux.md`（九节：改判记录 + 设计 + 验收 + 判据沉淀） |
| C68 | **缓存命中量可见**：把 provider 返回的缓存命中 / 未命中 token 解析进统一 `Usage` 并显示出来（DeepSeek 的 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`，以及 OpenAI 风格的 `prompt_tokens_details.cached_tokens`） | 用户 2026-11-24 原话「命中率 单列一行池子」。实测：`lib/deepseekModel/index.ts:436-441` 与 `:593-596` 只取 `prompt_tokens` / `completion_tokens` / `total_tokens` —— **DeepSeek 响应里本来就有的命中数一次都没读过** ⇒ 「改系统提示词会不会废掉前缀缓存」全靠纸面推论，没有一次真实数字。延伸自 **C5**（遥测 / 分析面板） | 交付证据：见该文件 四 ｜ `doc/plan/c68-cache-hit-rate.md`（前置分析 + 详细设计 + 六条验收 + **实施记录**；已拍：字段名 `cachedInput` / **只做圆环面板 B**，A 与 C 不做） |
| C74 | **提示词第 2 行换成事实**：「你的工作空间是 `<绝对路径>`。所有文件操作都通过工具完成。」替掉「你运行在一个安全工作区（workspace/）内，只能通过工具与文件交互，不能直接改动文件系统」 | B10 真机验收时模型把这句话当「核心规矩」背了出来，追下去两件事：① 它是我们**自己写的基础提示词**，不是任何 AGENTS.md ② 里面的 `workspace/` **从 2026-11-11 起就过期了**（围栏根 = 会话 `cwd`，没有叫 `workspace/` 的固定目录）。三个断言里两个是同义反复（"只能通过工具"约束一个不存在的通道；"不能直接改"已被它蕴含），唯一有用的"活动范围有限"这个概念反而**没给最关键的信息：在哪**。一手对照：pi 只给一个 `<cwd>` 节放路径（`core/system-prompt.ts:178-180`）；codex 说「you and the user share one workspace」+ 专门一节讲审批机制（`base_instructions/default.md:1-8`） | 交付证据：见该文件 §五（5 条全过，第 5 条已真机） ｜ `doc/plan/c74-workspace-line.md`（详细设计 + 5 条验收） |
| C77 | **配置页面里的 MCP 管理**：设置页（C7）里加一节 —— 列 server（别名 / 状态 / 工具数 / `exposure`）· 添加 / 编辑 / 启用 / 禁用 · **同意框**（完整命令 / 标危险 / 可取消）· **读数面板** · 写回 `~/.statve/mcp.json` | C1 第一版只做「`/mcp` 命令 + 被动提醒」（2026-12-01 拍 A+D），**添加 server 仍要手写配置文件** —— 用户原话「后面我们肯定要在配置页面上加上这个」。一手依据：各家都是「配置文件永远是真相，图形页只是它的编辑器」（VS Code / Cursor / Cline / OpenCode / pi，见 `doc/plan/c1-mcp.md` 的 §十）⇒ 页面写回要保留格式、防并发改、给错误反馈，是另一个量级的工作量。⭐ **2026-12-02 用户补充**：页面要能对 MCP **动态加载 / 移除 / 启用 / 禁用** ⇒ 底层必须提供「**单项启停**」，而今天宿主只有「整份读 + 整份重建」；且 `mcp.json` **没有 `enabled` 字段**（pi 有：`{"名字":{"enabled":false}}`）—— 页面上的"禁用"不能靠删配置（用户会丢内容）。⭐ **2026-12-03 收编**：**读数面板 + 同意框从 C1 第 6 步移到这里**（它们与"配置页里的 MCP 管理"是同一块，单独做会被本项重写一遍；且本项是推广前置） | 交付证据：见该文件⑤（10 条验收） ｜ `doc/plan/c77-c80-config-dialog.md`（一手代码依据 + 详细设计；`c1-mcp.md` 9.6 · 9.12 的 T1/T2 就是这一页的后端） |
| C80 | **配置页面里的技能与扩展管理**：列已装技能 · 启停 · 卸载；将来同一张页面容纳 **pi 扩展** —— 与 `C77`（MCP 那一节）是一张页面的不同小节 | 用户 2026-12-02 原话：「以后要加上图形化的配置页面 **skill，拓展。mcp** 可以在配置页面进行动态的加载，移除 启用、禁用」。⚠️ **难点**：技能是**用户手写文件**（`~/.agents/skills/<名>/SKILL.md`），"启用/禁用"**不能写回 `SKILL.md`**（下次覆盖就丢），需要一份**独立的覆盖记录**，还要定它和 C50 的四层技能根怎么叠（谁赢）；今天技能只有作者声明的 `disable-model-invocation`，**没有用户级开关**。⚠️ 纯 UI ⇒ `AGENTS.md` 11.8 必须先出静态 demo。⭐ **2026-12-07 第三次改判**：上面那句「不能写回 `SKILL.md`」被推翻 —— 用户拍板改成**就写 `disable-model-invocation`**（零新状态文件，`skill-state.json` 删除），依据是 pi-web 的真实实现（`app/api/skills/route.ts:56` 就是改 `SKILL.md` 那一行），见该文件 ⑨ | 交付证据：见该文件⑤（10 条验收） ｜ `doc/plan/c77-c80-config-dialog.md` |
| C78 | **MCP 远程 HTTP 传输（C1 第二版）**：接 `StreamableHTTPClientTransport`，配置支持 `url` + `headers`（如 `X-API-Key`），**批准指纹要覆盖 url + headers** | C1 场景冒烟（2026-12-02）：拿真实需求压 —— 「装 GroundAPI MCP」被 `<第一版只支持 stdio>` 直接挡住；而它的官方配置就是 `url` + `X-API-Key`，这类 SaaS MCP **绝大多数是 HTTP** ⇒ 不做这一条等于挡掉一整类需求。官方包已导出 `StreamableHTTPClientTransport`（不用自研） | 交付证据：见该文件 ④（离线单测 + 显式开关的网络集成 + 真机三台 ready） ｜ `doc/plan/c78-mcp-http.md`（C1 6.8 列为第二版；9.11 有场景证据） |
| C79 | **`/reload` 命令：重置"进程里读一次就不再读"的静态配置** —— 一个**顶层**斜杠命令（不是 `/mcp reload` 子命令），重新加载 MCP 配置与批准记档、技能，以及**未来那些还没想好的静态配置**（用户原话含「未来肯定会支持 pi 的相关拓展」）⇒ 它要长成**可扩展的登记表**，不是一串写死的 if | 用户 2026-12-02 两次澄清原话：「不是 /mcp reload 是 /reload 这个命令会重新加载未来的一些静态配置（还没想好），mcp，skill，还有未来肯定会支持pi的相关拓展」。触发场景：改完 `~/.statve/mcp.json` **一点反应都没有、只能重启 dev server**（2026-12-02 真机撞到） | 交付证据：见该文件 ⑤（R6 的对象已随 C83 删批准门消失，见 ⑦） ｜ `doc/plan/c79-reload.md`（材料已归位 · **已定案并实施**：④详细设计 + ⑤验收 R1–R7；R1/R6 待真机） |
| C82 | **给模型一把只读的 `mcp_status` 工具**：它自己就能答「MCP 现在什么状态」，不再跑去翻别家客户端的配置；提示词里一个字的警告都不加 | 2026-12-03 真机事故：0 台 server ⇒ 提示词对 MCP 一字不提 ⇒ 模型去读 `~/.claude.json` / VS Code / Copilot 的配置，答「这台机器上几乎没有 MCP 服务器在运行」。参照 DSH：能力靠**工具描述**承载（`mcp_connector_status`），不靠散文 | 交付证据：见该文件 ⑤（0 台 / 待批准 / 已连上 三态各问一遍 + 9 条单测） ｜ `doc/plan/c82-mcp-status-tool.md`（④ 详细设计 / ⑤ 验收 已齐） |
| C83 | **MCP 信任模型重做**：删掉「每台一次 `/mcp approve` + 改配置就重批」这道门 —— 配置即授权，直接连；用户真正需要的是**开关**（`/mcp disable <别名>`）；调用审批收窄成「**只有明确声明破坏性的工具才问人**」，只读 / 没声明的不再弹框 | 用户 2026-12-03 原话：「approve weather 这个本身就是对用户的负担」「这玩意一点用没有 单纯添加心智负担」。一手对照 pi-web（`E:\work-space\pi-web-build`）：连接靠 `enable/disable` 开关 + 项目信任，**没有批准步骤**；调用只在「只读档 + 工具没标 `readOnlyHint`」时**策略阻断**、不弹框 —— 它自己的注释写着「it does not defend against a malicious server」。用户拍板「只在危险动作上弹框」 | 交付证据：见该文件 ⑧（修订版：新 server 写进 `mcp.json` 直接连 · `enabled` 开关生效 · 只有声明 destructive 的才弹框 · 内置工具弹框行为不变；⑨ 是 2026-12-07 的后半实施记录） ｜ `doc/plan/c83-mcp-trust.md`（④详细设计 / ⑤验收 已齐；**⑦ 是 2026-12-04 的改判补记** / ⑧ 是修订版验收） |
| C85 | **命令结果区块**：命令输出现在住在转录稿里 ⇒ **空会话整块被 `display:none`**（实测元素在、文本对、rect 0×0）、非空会话被压成一行 12.5px 浅灰且换行丢失；另外**打完完整命令按回车只补空格不执行**（命令面板吃掉第一个回车） | 2026-12-03 真机复现（playwright 走 UI：`POST /api/chat/command` 根本没发 / 发了但不可见）；原型已出（文件已于 2026-12-10 清理）；代码 `app/page.module.css` 的 `.stage[data-empty] > [data-role="transcript"]` 与 `app/lib/use-command-menu.ts` 的 `pickCommand` | 交付证据：见该文件 §四 + §五.4 ｜ `doc/plan/c85-command-result.md`（**✅ 已定案**：①「结果放哪」= `/mcp` 走对话消息 `notice`（2026-12-11 前已交付）② 回车语义拍 **A · 选中即运行**（2026-12-14，`19f5b75`：内置命令不补空格，技能仍补）） |
| C86 | **`tool_search` 的激活在「同一次 run 内」不生效**：搜到 6 把工具后逐把调用全是 `Tool not found`，模型只能退回抓网页；根因是**工具列表在请求开始时算成快照**（`toolRegistry.definitions()`），而执行侧注册表是活的 Map ⇒ 修法三条（A1 闭包 + 活视图 / B 引擎持活跃工具集（红线）/ C 换 codemode），**未定案**，见详案 4.4 | 2026-12-03 真机（会话 `s_2026-12-03T08-49-15-191Z_qmcbpg`）：`tool_search` 正确返回 weather 的 6 把 → `search_location` / `get_forecast` / `get_current_conditions` / `get_weather_summary` 四次调用全 `Tool not found` → 退回 `web_fetch` 抓 wttr.in 与 JMA 网页作答。单测 seam 是 `toolsForRequest(messages)`（跨请求重放），"同一次 run 内的下一轮"不在任何接缝上。pi 对照：`pi-coding-agent/dist/extensions/tool-search/tool.js` 文件头「loads the matches, so they are declared for the next model call」，走引擎的**活跃工具集** | 交付证据：见该文件 ⑤（新建会话一次问完不靠第二条消息补救 + 6 条单测） ｜ `doc/plan/c86-tool-search-activation.md`（④ 三方案 A1/B/C 对比 —— **2026-12-04 已定案 A1** · ⑤ 验收已写） |
| C87 | **「请求观察」页面**：把**每次请求真正发出去的东西**看见 —— 系统提示词全文、工具清单（含 schema）、上下文消息条数与首尾、模型名、审批模式。现在「轨迹」tab 只能看**发生过的动作**，看不到"模型当时被要求了什么" | 用户 2026-12-04 原话：「后面还需要搭建一个页面，当前 trace 看不到 系统提示词等数据 只能看到轨迹 但是系统提示词也很重要」。真实痛点：提示词某一节没生效（技能清单 / MCP 那一节 / 工作区记忆）时，只能靠读代码推断"它到底长什么样"；今天为核对"模型手上到底有哪些工具"也只能开 F12 抓 SSE。⚠️ 纯 UI ⇒ `AGENTS.md` 11.8 必须先出静态 demo；数据源可先复用 `GET /api/tools`（C86 顺手加的只读接口）。⚠️ **2026-12-04 实测约束**：服务重启后**不强刷页面**，看到的仍是旧的系统提示词（而提示词其实是每请求现算的 —— 说明缓存/旧状态在你**看它的那条链路**上）⇒ 这个视图必须**每次现取**（不许在客户端 store 或 HTTP 层缓存），验收要加一条「重启服务后**不强刷**也能看到新内容」 | 交付证据：见该文件 五 ｜ `doc/plan/request-inspector.md`（需求 / 依据 / 详细设计 / 验收 已齐） |
| C94 | **MCP 连接控制（两个入口、一个能力）**：① 给模型一把 `mcp_connect` —— 强制连接**指定的那一台**（`server` 必填；2026-12-08 拍板），**成功就把这台的工具注入本轮**；② 配置页每台 server 加「测试连接」按钮，配完点一下就知道通不通。共用底层的「**单台强制重连**」 | 用户 2026-12-08 两次原话：「没连接的时候就不能连接一下吗？**实际条件下很多任务并没有平替**，只能靠指定的 MCP」+「配置页面也需要有一个**测试链接**的按钮，配置完之后可以测试一下是否能联通」。⚠️ **12-04 删过一次 `reconnect`**（「有 /reload 就够了」）—— 现在加回来的理由变了：`/reload` 是**整个宿主重建**（所有台都断一次），而这里要**精准到一台** | 交付证据：见该文件 四 ｜ `doc/plan/c94-mcp-connect.md`（需求 / 依据 / 设计 / 验收 已齐；§九 真机验收记录） |
| C95 | **MCP 失败面加固 · 第一批（快赢四条）**：④ 握手**报错**那条路不杀进程树 ⑥ 重名 server 静默丢一台 ⑦ `lastError` 无上限无脱敏就进模型上下文 ⑨ MCP 四类连接事件进轨迹。**= 原 9 条里「单模块内、无需新语义决定」的那一组**；①②⑤⑧ 拆到 `C99`、③ 拆到 `C100` | 2026-12-08「整体过一遍」的三份只读审计（代码面 / 文档对账 / 失败面）；拆批依据 = 2026-12-10 读代码实测（各条落点见详案 2.1）+ 7.8 那次「P0 三条里一条是**误报**」的教训 | 交付证据：见该文件 五 ｜ `doc/plan/c95-mcp-hardening.md`（**已定案**：三条拆批依据 / 逐条落点与夹具 / ⑨ 已拍「落轨迹 + 轨迹页新增『服务活动』一节」，且拍的过程中翻掉了原方案） |
| C97 | **过程里的中途叙述改走 Markdown**：模型在工具调用之前写下的正文（如「分析完再提问」那一整段）现在按纯文本输出 —— `**`、`##`、表格管道符全是字面量，换行还被折叠；改为走 `<Markdown>`，字号仍 13px、标题只加粗不放大、表格压到 12.5px（**只修渲染，不改「算过程还是算回答」**） | 2026-12-09 现场：sdesign 会话第 14 条助手消息 = `reasoning 3,144` + **`text 1,964`** + `ask_user_question`，整段被判 `kind:"text"`、由 `step-view.tsx:35` 的 `<p>` 原样输出；用户原话「为什么这段内容没有进行md的渲染」。切法依据见 C57（`chat-surface-dsh-alignment.md:441`：最后一个非文本块之后才是回答），先例是思考行（`reasoning-row.module.css:76-91` 已用 CSS 把 `.markdown-body` 压回过程字号） | 交付证据：见该文件 四 ｜ `doc/plan/c97-process-markdown.md`（需求 / 依据 / 设计 / 验收 已齐） |
| C98 | **请求页可读性两处**：① 系统提示词长块按条目折行（名称列 + 悬挂缩进 + 框内筛选 + 滚动上限）② 技能卡按「进提示词 / 只许手动」分组 chip，卡头给三个数。**只改显示，不动系统提示词** | 2026-12-10 用户两轮原话：「技能展示呢边看起来太乱了」+「我看起来很麻烦 没有明显的分界 **我们不改动系统提示词**」。现场：技能清单块 **7,656 字符 / 30 条**（占提示词 74%），描述折行后从行首开始、与下一条同列；技能共 **40 个 / 30 进提示词 / 10 只许手动**，`join(" · ")` 把两个读数混没了。两份原型已拍板 | 交付证据：见该文件 四 ｜ `doc/plan/request-view-readability.md`（需求 / 依据 / 设计 / 验收 已齐） |
| C99 | **MCP 失败面加固 · 第二批（含待拍板的语义四条）**：① 调用响应取消（`signal` 被适配层丢掉 ⇒ 点停止仍等满 60s）② server 给的 `description` 无长度上限、无「来自外部」标注 ⑤ `dispose()` 不等在飞连接、`slotWaiters` 不清 ⇒ 关掉后还能再 spawn ⑧ 单次 MCP 调用最坏 180s | 同 `C95` 那次审计；①② = c1-mcp 的 7.7 的 D6/D7（当天已拍方向、未定落点）；⑤⑧ 来自失败面审计；拆批依据 = 每条各含一个要先拍板的语义（取消 / 标注 / dispose 契约 / 超时层级） | 交付证据：见该文件 3.2 ｜ `doc/plan/c95-mcp-hardening.md` 的 3.2（**已定案 2026-12-10**：三项决定已拍 —— ①甲 诚实最小 / ②丙 前缀+通则+400 字符 / ⑤丙 立即清（先证实审计）；⑧ 一张表 + 实测；预研事实在 3.2b） |
| C101 | **MCP stdio 的 server stderr 尾巴在 Windows 上乱码**：`createStderrTail` 直接 `setEncoding("utf8")`，而 `cmd.exe` / 原生 exe 输出的是 GBK ⇒ 失败文本第三段整段乱码，恰好把"为什么起不来"糊掉 | 2026-12-10 `C95` 收尾真机（详案 3.6 ③）：`c95-probe` 那条 `lastError` 的 stderr 尾整段乱码；对照 `C36` 已把 bash 输出解码做进 `lib/process-output/`，MCP 这条没接上 | 交付证据：见该文件 五（单测 6 条 + 真进程 stderr 2 条 + 真机复现；**1327 通过 / 2 跳过**） ｜ `doc/plan/c101-mcp-stderr-encoding.md`（**✅ 已定案并交付 2026-12-11**：①甲 解码纯函数住 `lib/process-output/` / ②甲 按 `0x0A` 逐行判编码 / ③ 原始字节留 8000B 再裁 2000 字符；三条理由在 4.2，收尾记录在 4.5） |
| C102 | **命令面板 ↑↓ 导航时滚动不跟随**：面板自己有 `max-height: 240px; overflow-y: auto`，但高亮是**JS 态**（焦点始终留在 textarea）⇒ 浏览器不会替我们滚动；超过一屏后选中项滚出可视区 ⇒ 既滚不动、又像"高亮没了" | 2026-12-14 用户真机原话「我的命令面板 上下键进行选择的时候 滚动条不跟着变化啊 超过面板的 选中效果也丢失了」；代码落点 `app/components/command-menu/command-menu.module.css:9-26`（滚动容器在、没人调它）与 `app/lib/use-command-menu.ts:328-357`（↑↓ 只改 `commandActiveIndex`，没有任何滚动动作） | 交付证据：✅ 见该文件 五（纯函数 4 条 + 真机三条：跨屏跟随 / 过滤回顶 / 鼠标不跳） ｜ `doc/plan/c102-command-menu-scroll.md`（**✅ 已定案并交付 2026-12-14**：算术进 `app/lib/command-panel` 的纯函数 `scrollShiftToReveal`，组件只读 rect + 改 `popup.scrollTop`；**不用 `scrollIntoView`**（会顺带滚页面）；组标题粘顶属视觉项，待拍、不阻塞） |
| C103 | **消息底部：时间 + 复制**：用户气泡**下方**「时间（左）· 复制（右）」，AI 回答下方「复制（左）· 时间（右）」，两侧互为镜像；**两者是同一块、一起悬停（hover）才现**（不是时间常驻），**底色 = 页面底色**、**无边框**、**间隔 32px**、**整簇贴自己那侧**（用户右 / AI 左，不做两边对齐）；回答的时间 = 回合内最晚消息时间戳（有回答时即回答流完的时刻，取不到就不显示） | 用户 2026-12-14 四遍原话：①「用户发出的消息 底部加上复制的功能和发送时间 … 左边是时间，右边是复制的icon，右对齐。ai回复的消息 右边是时间 左侧是复制的icon 左对齐」②「这些操作按钮和时间都是 展示在消息框的底部 鼠标hover的时候才能看见」（否掉 v1 的"时间常驻"）③「底部的操作项不需要和聊天框一样的背景颜色 。操作行的背景颜色和 背景一样就好了」（否掉 v2 的"框内底部"，位置定案为气泡下方）④「操作行不需要边框」「时间和复制按钮 中间大概gap32 整体右对齐」「ai… gap 32 左对齐 不要两边对齐」（否掉 v3 的 `space-between`）。一手对照：pi-web `MessageView.tsx:503-631`（用户行）· `:925-968`（回答行：复制在左、时间 `marginLeft:auto`）· `:236-247`（时间写法：今天时分、跨天带日期）· `ChatWindow.tsx:1022-1035`（流式尾巴不显示时间）；⚠️ 我们**故意不抄** pi-web 的三处：用户行顺序相反、时间跟着 hover 一起藏、间距 8→32 且不走 `marginLeft:auto`。DSH 只有复制、**没有**时间戳（grep 零命中）⇒ 时间那一半无 DSH 先例。⚠️ 开工前要理解的**旧判断勘误**：`chat-surface-dsh-alignment.md` 4.15 已证明 assistant `timestamp` 是**流读完时刻**（不是发送时刻），C61 当初"不跟时间戳"的理由作废 | 交付证据：见该文件 五（单测 6 条 + 闸门 + 真机 13 条；剪贴板那 2 条要人点一次） ｜ `doc/plan/c103-message-time-copy.md`（需求 / 依据 / 设计 / 验收 已齐并**已交付**；形态按用户四遍原话**全部定死** —— 一起悬停才现 / 一簇 + 32 / 贴侧 / 只有图标 / 透明底 / 无边框 / 气泡下方；原型 `workspace/prototype-message-meta.html` 只剩确认） |
| C104 | **侧栏会话：分批展开 + 收起**：组内 >5 条时先露 5 条；点「展开」**每次多露 10 条**（5 → 15 → 25…）直到全部，按钮始终写「展开其余 N 个」（N = 还没露出的数量，点一次 N 减 10）；全部露完后底部同一个位置变成「收起」，点它回前 5 条；组内 **≤5 条两个按钮都不出现**；档位只记在页面里（切会话保留、刷新回 5）；**「展开 / 收起」的文字左沿与会话标题对齐**（同一条竖线，32px） | 用户 2026-12-14 原话「侧边对话 目前只有展开 没有收起的功能 … 每次点击展开的时候 默认展开10条 展示完全部之后 底部展示收起按钮，点击收起 默认只展示当前会话的前五条 当时会话不找过五条 展开收起都不展示」+ 同日四问四答（步长 10 / 收起替换展开 / 只收当前组 / 页面内记住）。现状：`foldGroup` 只有两态（`app/lib/session-groups/index.ts:68-84`）、`expandedGroups: Set`（`session-list/index.tsx:63-69`）、按钮是一行 12px 文字（`workspace-group/index.module.css:120-138`）。⚠️ **参考项目没有可抄的分批展开**（DSH / pi-web grep 零命中）⇒ 交互是我们自己定的 | 交付证据：见该文件 五（纯函数 8 条 + 闸门 + 真机 9 条）+ 七 实施记录（`53bb9ed`） ｜ `doc/plan/c104-session-expand.md`（设计 + 验收已齐并**已交付**；实施记录见该文件 七 —— 步长按第二遍原话定为每次 +10、文案只留「展开其余 N 个」） |
| C30 | **改名：`Teaching Agent` / `agent-learn` → `statve`**（2026-09-16 用户拍板；「观测台」一并清理） | `workspace/agent命名-欧洲小语种候选.md` §5.5（占用矩阵，RDAP 实测）+ §2.1（词义） | 交付证据：✅ 代码 / UI / 文档全落地（`package.json` name · `app/layout.tsx` 标题 · `nameplate` wordmark · 提示词自称 · 护栏消息 · User-Agent）；旧三串 0 命中（2026-09-18 复核） ｜ `doc/plan/rename-statve.md`（补记 3：仓库名已改） |
| C42 | **`PLAN.md` 池子表结构收缩：6 列 → 4 列（`ID / 做什么 / 依据 / 去向`）+ 文末「已交付」区**（2026-09-18 定） | 2026-09-18 实测（列数 / 字符数）+ C19 的干跑先例 | 交付证据：✅ 2026-12-14 落地 —— 6 列 → **4 列**、状态从「一格」改成「小节」、`check-plan` 重写成「7 查 1 提示」（新增头号检查：**一个 ID 只能出现一次**）；未交付池子 45,689 → **17,033 字符（−63%）**，已交付的 69 项独立成 `7.3.7`；130 行 / 520 格做过子串自检（丢字 0 处） ｜ `doc/plan/c42-pool-table-shrink.md` |
| C14 | **@ 文件匹配**（file mention）：输入 `@` 触发文件模糊搜索（文件+文件夹）→ 选中注入模型上下文（代码编写时点名要读的代码/配置；用户 08-27 提，**排在 C13 之后做**） | Codex `mention_codec`/`fuzzy_file_search` + pi `file-processor`（已实读） | `doc/plan/c14-file-mention.md` ｜ **交付证据（2026-12-14）**：乙方案落地 —— 统一触发面板（`/` 与 `@` 共用）、`@path` 纯文本、**不注入内容**（与池子原文假设不同，见详案 2026-12-14 节）；三笔 `7928e38` / `1cf0529` / `b4efdb5`；单测 **1423 通过 / 2 跳过**，tsc·eslint·prettier·check-icons·check-plan 全 0；用户真机确认可提交；性能加固 `ed98219`（暖请求 120→24ms，详案 7.5） |
| C106 | **首页动效与视觉补齐（按已确认原型）**：给现有首页加动效；按原型补侧栏白色滑块 + 玻璃输入卡 + 手写弹簧动效；并加全局关闭动效的配置（`STATVE_ANIMATIONS=off`）与防绕过规则（AGENTS 11.11 + `app/lib/motion` 唯一出口 + `scripts/check-motion.mjs`） | 用户 2026-12-14「动态效果是 ok 的」「目前页面的元素不要改变 我们这次只增加动效」「方不方便增加一个全局配置 可以关闭动画效果」「效果一般般 没有 demo 好看」→ 选定「侧边栏的白色滑块 / 玻璃输入卡 / 弹簧动效」（预备轨、大标题明确不要；弹簧手写）；原型 `workspace/prototype-homepage.html` 的动效已确认；apple-design（WWDC《Designing Fluid Interfaces》）| 交付证据：首轮 CSS 动效 + 二次改版（白滑块 / 玻璃卡 / 手写弹簧）落地；tsc / lint / format / test（1434 通过 / 2 跳过，motion 9 用例）/ check-motion / check-icons / check-plan 全绿；见详案 `doc/plan/home-motion.md` 第七、八节（终态 5.3 + 实施记录 7/8） |
| C69 | **MCP 工具过载治理**：接多台 MCP server 后，工具定义会**一次**进来 200 把 / 100+KB 并常驻每一次请求 —— 后果是模型**选不准工具**，以及任一台 server 的列表一变就**废掉整段前缀缓存**。要在「暴露哪些工具、什么时机暴露、怎么保证顺序稳定」上定方案 | 用户 2026-11-27 原话「我们接触了一些 mcp 里面大概有 200 个方案，这 200 个 tool 相关的内容定义等等大概占了 100 多 K」。⚠️ **量级核对**：我们 14 把工具实测 **8,594 字节**（≈614 字节/把），200 把按此外推 ≈**120KB**；MCP 的 schema 通常更啰嗦，实际可能更高。⚠️ **一手依据未做**：各家怎么解（工具检索 / 分层暴露 / 描述瘦身 / 代码模式）都还没读源码。⚠️ **它是 `C1`（MCP 接入）的前置设计问题**，不是"以后再说" —— C1 做完第一天就会撞上 | 交付证据：全部切片落地（分支 `feat/c69-codemode`，`cc84109` → `325ffae` 共 16 个提交；公共流水线红线独立提交 `29c04f9`）｜ 全量单测 **1504 通过 / 2 跳过**；`tsc --noEmit`、ESLint、Prettier、`check-icons`、`check-motion`、`check-plan` 全绿；真实 weather MCP 冒烟 + 两次真机会话（weather 双城 codemode、sdesign 项目分析内置工具直调），用户 2026-12-17 确认满足预期 ｜ `doc/plan/c69-mcp-tool-overload.md`（验收 23 条；实施记录见「实施记录」；上限：脚本 30s 默认 / 120s 上限、内存 64 MiB、输出 20,000 字符、调用 50 次、并发 4） |
| C20 | **轨迹视图 v2：密列表 + 记录检查器 + 泳道总览**（A3 v1 形态保留可用，**这是优化项不是返工**） | DSH `packages/client/ui-trajectory`（`TrajectoryTable` / `TrajectoryTimeline` / 文案表 / 快照构建）—— file:line 见详案 | 交付证据：密列表 / 检查器 / 泳道总览 / 搜索已落地（分支 `feat/c20-trace-view-v2`，`ef30b39`）；全量单测 **1531 通过 / 2 跳过**，`tsc --noEmit`、ESLint、Prettier、`next build`、`check-plan` / `check-icons` / `check-motion` 通过；真实 weather 会话冒烟 16 条 / 5 轮 / 31.44s；用户 2026-12-17 确认「没啥问题」｜ `doc/plan/observability.md`（详细设计 + 实施记录） |
| C21 | **轨迹文件瘦身：更新事件（`message_update` / `reasoning_update`）里带了一个没人读的 `.message` 占位对象**——实测 130,682 条更新；删掉它整行少 20.19 MiB，占全部轨迹 39.9%（真正内容在 `delta` 里） | DSH `session-persistence-jsonl`（按类型裁剪 + 可选 zstd 压缩 + 分代文件 `session.vN.jsonl`）；2026-12-17 预研实测见详案 | `doc/plan/observability.md`（§6.3 已实施 · 未提交） |
| C96 | **轨迹 tab 慢：串行 N+1 全量拉取 + 全量事件传输** —— 每个 run 一次 HTTP 且**顺序 await**；每次请求把整份 JSONL 解成 entries 传前端（其中 98% 是 `message_update` / `reasoning_update` 增量）；`live` 时每 2s 整份重取；`TraceViewer` 一次 `map` 全部记录、无虚拟列表 | 2026-12-09 用户原话：「现在的轨迹就算是 很少的对话 也要渲染好久」。当天实测一个 6 run 的会话：**4.87MB / 14,552 条事件**（7,476 `message_update` + 6,816 `reasoning_update`，解析 116ms），而折叠后只有约百条记录 ⇒ 传了 **~99% 的中间态**。三处代码：`app/lib/use-traces.ts:60-75` 串行 fetch、`app/api/traces/[runId]/route.ts:68` 全量 `readTrace`、`app/components/trace-viewer/index.tsx:99` 全量 `map`。对照：同一会话的 `session.jsonl` 只有 **0.16MB / 62 条消息**（C87 的成本基线） | `doc/plan/observability.md`（§6.3 已实施 · 未提交） |
| B11 | **会话级运行锁**（外部评估 S3）：route.ts POST 入口 per-session 占用表（`Map<sessionId, runId>`），占用中返回 409 + 明确文案，finally 释放 | 所有成熟 harness 隐含前提 | 已并入 C27（跟它，不跟本项）｜验收：并发两请求同 session → 第二个 409；不同 session 不受影响 |
| C27 | **刷新后重连正在跑的 run**（2026-09-14 从「条件触发」**升为排期项**）：runStore 是内存态，刷新即丢 —— **在作品里是明显短板** | opencode `Session Runtime` 形态（run 与 POST 连接**解耦** + 可重连订阅）；对照我们的 `app/lib/run-store.ts`（内存态 zustand） | `doc/plan/c27-run-reconnect.md`（2026-12-18 第二版：与 C115 合并成一批；2026-12-21 已定案，N1–N10 全确认；并入 B11 会话级运行锁；交付 2026-12-21：b9c5710..f650167，用户验收「我暂时没测出问题」） |
| C115 | **长会话读取与切换性能**：刷新、切换、新建会话不再被会话文件的全文读取与解析卡住（列表只读摘要、历史先取尾部一页、取消过期加载、缓存按文件大小与修改时间复用） | 2026-12-18 真实长任务场景：刷新默认会话时旧历史加载不取消；Node 单线程被全文 JSON.parse 与同步读取占住，新建会话请求也要排队；DSH 实测最大会话 66.1MB / 121,588 行，全量 JSON.parse 约 486ms、内存约 1GB（量级参考，非 statve 基准）；与 C27 共用一条读取链路，合并设计见同一详案 | `doc/plan/c27-run-reconnect.md`（与 C27 共用详案；2026-12-21 已定案并交付，同一批 b9c5710..f650167，全量 1592/2） |
| C26 | **交互式 TTY 终端**（pty：能跑 `vim` / `top` / 交互式命令）。⚠️ **Windows 上是难点**（ConPTY） | pi / DSH 的终端面板；对照我们的 `BashRunner`（一次性 spawn + 流式，**无 pty**） | `doc/plan/c26-tty-terminal.md`（**明确不做**：只做图形界面、不做终端面板 —— 用户 2026-12-22；理由见该文件终态） |
| C25 | **多模型支持**：国内厂商（DeepSeek / 千问 Token Plan / 智谱 GLM / Kimi / MiniMax / 小米）+ 百炼等自定义 OpenAI 兼容厂商；配置页「模型」tab + 输入框模型选择器；内置厂商填 key 后「验证并获取模型」→ 只勾选要用的 1–N 个保存，之后列表/选择器只出现已勾选；自定义永远手填。共用弹框壳（配置定高 760 / 添加 700）并迁移配置、选文件夹 | 用户 2026-12-22 逐项确认（含验证拉列表、只在点验证时刷新、切模型容量检查与缺失 usage 降级）；pi `packages/ai`（pi-ai 1.11 已装，动态验证由我们调厂商列模型接口）；DSH `llm-pi-ai` 与 pi-web `ModelRuntime` 的接入/选择层可参考；`config.provider` + `TeachingModel` 接缝已留 | `doc/plan/c25-multi-provider.md`（详案 + 验收已定；2026-12-22 交付：`b9e8f54`（后端核心）、`6982442`（界面）+ docs 收尾提交；全量 1653 passed / 2 skipped；未做真实 key 真机） |
| C116 | **审批模式持久化到会话 settings**：审批模式不要放在全局变量里（刷新 / 重启会丢）；和模型、思考档位一起存进会话主日志的 `settings` 快照，刷新 / 重启 / 重开仍保留；旧会话没有记录时回退默认 | 用户 2026-12-23 原话：「顺便把审批数据的存储改一下 之前是放在全局变量里面的刷新之后就没了 现在把他和 思考 模型等等一起放在settings」；**C25 已定的地基**（`doc/plan/c25-multi-provider.md` 第十节）：`session.jsonl` 的 `settings` 快照「以后需要持久化的审批也放同一对象」「读当前快照 → 改本字段 → 写完整快照」；对照 DSH 用 `permission/preset` 写进 Session 日志、`current(session)` 从事件投影折叠 | `doc/plan/c116-approval-settings.md`（详案 + 验收已定；2026-12-23 交付：`3adc1ab`（后端）、`e451df0`（界面 / 错误反馈）、本 docs 收尾提交；全量 1669 passed / 2 skipped；未做真实 API 冒烟 / 浏览器手验） |
| C120 | **审批新增「完全权限」模式**：用户点了它之后，所有操作都不再被审批拦截；**从其他审批模式切换过来时必须先弹风险确认框（内容与 DSH 一致，样式沿用项目现有组件；勾选「我已了解风险，并愿意继续」后才能启用）** | 用户 2026-12-23 原话：「审批新增一个完全权限 用户如果点击这个权限 所有的操作都不会拦截」；同日追加：「还有就是当我从其他审批模型切换到完全审批的时候一定要出现 弹框 明确告知用户 存在的风险 文案和样式你直接抄 dsh的」→ 随后明确：「DSH 风险确认框 内容保持一致 样式不需要完全一模一样 基于当前项目现有的组件就行了」；对照 DSH 的 `danger-full-access` 预设（沙箱完全放开 + 不再询问批准，`packages/interaction/permission-presets/src/index.ts:197-206`）；与 C93（YOLO 的边界是否统一）相关但不是同一项 | `doc/plan/c120-full-permission.md`（详案 + 验收已定；2026-12-23 交付：`3adc1ab`（判定 / 围栏）、`e451df0`（确认框 / 图标 / 文案）、本 docs 收尾提交；全量 1669 passed / 2 skipped；未做真实 API 冒烟 / 浏览器手验） |
| C75 | **编排型调用的轨迹可见性**：当工具**内部再调工具**时（codemode / 子智能体 / 未来的编排工具），那些嵌套调用要能在轨迹里看见 —— 今天引擎只在"模型直接调用"时发事件，工具内部的调用**不发事件、不进消息**，于是一整段执行在黑箱里 | pi 的 `runToolCall` 注释原话「**Emits no events and adds no messages**」—— 它就是这么做设计的，代价是脚本内部成黑箱。而我们的作品判据是「别人能跑通 + **知道它什么时候会失败**」，黑箱正好削掉后半句。**触发：做 codemode 或 `C3`（子智能体）时必须同一批做**，否则只做了前半截。可用通路：工具自己往 `details` 里塞（`details` 已流到引擎），轨迹视图要能折叠展示嵌套 | ✅ 已交付（2026-12-23 收口）：Code Mode 场景随 C69 于 2026-12-17 完成（`22a09be..325ffae`）；事件带 `parentToolCallId`、公共流水线、轨迹折叠与展开界面已落地；定向测试 6 文件 80/80 通过，真实 weather MCP 并发嵌套冒烟见 C69；详案 `doc/plan/c75-nested-call-trace.md`。用户 2026-12-23 选甲：嵌套耗时为含审批等待的墙钟耗时，不改逻辑。**未来 C3 / 新编排工具仍须沿用同一事件契约并重新验收嵌套层** |
| C117 | **搭建 statve 自己的扩展机制**（extension：让第三方 / 我们自己给 statve 加能力的插件机制）：**能力面参照 pi 扩展**（给模型加工具、在工具调用前拦一下、订阅生命周期事件、注册 `/命令`、存扩展自己的状态、弹窗……）；**接口我们自己定，不做 pi 的 API 兼容** —— v1 范围：本地用户级文件 / `registerTool` + `tool_call` + `registerCommand` + `tool_result` + 只读生命周期事件 + 请求前注入一次 + `/reload`；每能力配示例扩展 + 作者指南 + 异常扩展隔离 | 用户 2026-12-22 定：「没必要强行兼容 pi 的拓展了，改成搭建我们自己的拓展」「具体可以参考 pi 的拓展，我们的内核和他很类似，拓展的作用可以完全参考他」；**同日又定：「这个优先级排到后面吧」⇒ 从大功能表首行挪到末行**（2026-12-21 曾定最高优先级，已改）；参考：pi 1.10 的扩展设计（只借「扩展能做什么」，不做接口兼容）与成本调研（结论：约 30–45 文件 / 3,000–5,500 行、9–17 提交 · 粗估） | `doc/plan/c117-extensions.md`（材料已归位 · **自建扩展机制** · v1 已交付：详细设计 + 实施步骤 + 验收 + 后续规划 + 实施结果与逐条终态；提交 `cc08902`（内核 / 示例 / 指南）→ `0354078`（接入与命令结果播报）→ `c9a5aae`（斜杠面板修复）→ 本 docs 收尾提交） |
| C114 | **配置弹框的开关换成 antd 形态，并独立成组件**：封装 `app/components/ui/switch`，Ant Design 5 Switch 外观（默认 44×22 胶囊 + 18px 圆钮、选中蓝 `#1677ff`；可选小号 28×16）；受控 `checked` + `onChange`、`disabled`、`loading`、`label`、`size`；替代 `config-dialog` 里的本地 `Switch`。**只做开关**，测试连接按钮保持现状 | 用户 2026-12-24：「封装一个antd 开关样式的组件 先出demo」＋看过 `workspace/prototype-antd-switch.html` 后「没问题 开始封装吧」；现状 `Switch` 住在 `config-dialog/panes.tsx`（36×18 直角方钮）；2026-12-17 的 30×18 黑色方案已被本次取代 | `doc/plan/c114-switch.md`（详细设计 + 验收） |
| C139 | **配置弹框「测试连接」按钮视觉重做**（原 C114 的后半，2026-12-24 拆出）：先出静态 demo，再决定是否抽成专用按钮组件；不混进开关这项 | 用户 2026-12-17：「测试连接按钮也是（不好看）」；2026-12-24 确认先只封装开关，按钮保持现状；2026-12-24 随全站 Button 替换改用新 Button | 已并入 C141（跟它，不跟本项） |
| C141 | **封装 antd 形态的 Button，并全站替换普通操作按钮**：按方案 B · 项目墨（`#111315`）封装 `app/components/ui/button`（primary / default / text × default / small，danger、loading、icon）；Switch 也改回项目墨；把 4.4 清单里 19 个组件的 35 个普通操作按钮统一换成 `Button`；展开 / 收起、标签页、选项、菜单项、纯图标、链接式小字与专用确认卡片保留原生 button | 用户 2026-12-24：「主题使用方案B，然后我们这次是打算想封装按钮组件 然后开始全站组件替换」；选色原型 `workspace/prototype-button-tone.html`；盘点与映射见详案 | `doc/plan/button-unification.md`（详细设计 + 验收；已交付 2026-12-24：新增 `ui/button`、Switch 改墨、35 处 / 19 文件替换；全量 1735 passed / 2 skipped） |
| C137 | **配置页的扩展管理**：配置弹框新增「扩展」tab —— 列出已装扩展（状态 / 加载失败原因、工具与命令），启用 / 禁用、二次确认后卸载；与技能 / MCP 一样以磁盘现状为准 | 用户 2026-12-24：「感觉逻辑与 skill、mcp 的管理页面都是类似的」；C117 后续规划把「扩展管理」记在 C80 名下，但 C80 已交付（配置弹框只做了 MCP + 技能，4.6 写明「卸载 / 扩展页另开」）⇒ 扩展管理一直没有真正待办。C125 的「依赖 C80」也随此改指 C137 | `doc/plan/extensions-admin.md`（详细设计 + 验收） |
| C138 | **请求观察页显示扩展工具来源**：工具清单的来源徽章从 builtin / mcp 增加 extension（带扩展 id），不再把扩展工具显示成「内置」 | C117 已知显示瑕疵（`RequestToolView.origin` 今天没有 extension 档；当时写「留给 C80」，而 C80 已交付没做）；用户 2026-12-24 要求把两个登记缺口都补进池子 | `doc/plan/extensions-admin.md`（详细设计 + 验收） |
| B15 | **自动会话命名**（外部评估 B 级顺手件）：首轮 assistant 回复完成后用首条用户消息（或小模型一句话）生成 title 更新会话（title 字段 + 改名接口都有） | Claude Code / DSH；**成本：顺手，半小时** | `doc/plan/b15-auto-session-title.md`（详细设计 + 验收 · 2026-12-24 定案）｜交付证据：✅ 发出第一句立刻显示首句标题（乐观更新），首轮成功后模型起短名（同模型 / 思考 off / 2s 等待），失败保留首句兜底、手动改名优先、后续轮不改；34 条新单测，全量 1804 passed；详案第六节 |
| C144 | **侧边栏视觉打磨（只动样子）**：侧栏的字体层级 / 留白 / 选中态 / 品牌行 / 底部配置入口；不改数据、不改交互语义 | 用户 2026-12-24 原话「顺便帮我优化一下侧边栏样式 目前的有点丑丑的」 | `doc/plan/c144-sidebar-polish.md`（详细设计 + 验收 · 2026-12-24 定案；含用户追加：相对时间 / 时间-⋯ 同格互换）｜交付证据：✅ `formatSessionAge`（刚刚 / N小时 / N天）+ 60s 心跳 + `.sessionTail` 同格互换 + 视觉提案；14 条新用例，全量 1804 passed；详案第六节 |
| B4 | **文件 diff 预览**（拆 B4a / B4b）：**B4b v1 = 工具行展开出红绿单栏 diff**（顶层 `edit_file` + `write_file` 新建），数据源 `toolCall.arguments`、不落盘；B4a 审批前 diff 与 B4b-2（write_file 覆盖、嵌套调用）不做 | DSH DiffBlock（一手）· pi TUI diff（一手） | 交付证据：B4b v1 已交付（提交 `0e394b4`；16 条单测 + 4 闸门全过；用户 2026-12-25 22:06 看过认可，sdesign 最新会话实测）｜ B4a ⛔ 另评 ｜ B4b-2 → **B24** ｜ `doc/plan/b4-diff-preview.md`（§七 详细设计 · §八 验收 · §十一 终态） |
| C145 | **`bash` 的 30 秒超时太短，且超时与「用户取消」共用同一句话**：① 默认超时 `config.bash.timeoutMs = 30_000`（`lib/config/index.ts:198`）—— 真实检查（`npx tsc` / `vitest` / `eslint`）跑不完就被杀；`bash` 的参数表只有 `command`，模型没法要更长的时限（`BashRunner.run` 本身已支持 `timeoutMs` 选项，只是工具没暴露）。② 超时定时器与 `signal.abort` 调的是同一个 `killProcess` ⇒ 结果只有 `cancelled: true`，回给模型的都是「[命令被终止：超时或用户取消]」（`lib/tools/bash/index.ts:71`）—— 模型分不清该不该重试 | 2026-12-25 实测（sdesign 会话 `s_2026-12-25T13-34-39-664Z_1bwycw`）：30 次 `bash` 里 4 次 `details.cancelled === true`，正好是 `npx tsc --noEmit` / `npx vitest run` / `esbuild … ; node smoke.cjs` / `npx eslint` 四条检查命令；整单的验证因此只能靠临时脚本 | `doc/plan/session-friction.md`（已定案：实施 + 验证方案）｜交付证据：✅ 默认 30 秒不变；新增可选 `timeoutMs`（上限 10 分钟）；超时 / 取消分开；详案 4.5 / 4.6 |
| C146 | **审批减负（审批改造）**：一次 run 里对同一工具的重复调用不再逐次弹框 —— 例如审批框加一档「本次 run 允许该工具」（只对当前 run、当前工具，不跨会话；`bash` 这类危险工具是否纳入另议） | 用户 2026-12-25：「运行期间我点审批 点了无数次 感觉都快点成弱智了」；实测 sdesign 会话 `s_2026-12-25T13-34-39-664Z_1bwycw`：55 轮、82 次工具，其中 18 次 `write_file` + 5 次 `edit_file` 在 suggest 模式下逐次弹框。相关：C65（`bash`「本会话允许」曾实现又撤回，因 `bash` 放行＝越界也不问）、C76（弹窗重做）、C120（full 模式） | `doc/plan/session-friction.md`（已定案：实施 + 验证方案）｜交付证据：✅ 审批卡 A「本次会话允许」+ 会话 settings 名单 + 可撤销 chip；真机 A 后同 run 6 次 bash 免问、撤销写盘成功；详案 4.5 / 4.6 |
| C147 | **运行中切换审批模式**：一次 run 正在跑的时候也允许改审批模式（如 suggest → bypass / full），改动对下一次工具调用立即生效；切到 full 走已有的风险确认框 | 用户 2026-12-25：「还不能中间改权限模式」；C116 已把审批模式存进会话 settings、C120 已加 full 模式；本条是「run 内可切」的增量 | `doc/plan/session-friction.md`（已定案：实施 + 验证方案）｜交付证据：✅ 运行中切模式生效（现读最新 settings）；真机 suggest→bypass 后写类工具直接执行；详案 4.5 / 4.6 |
| C148 | **`grep` 的 `path` 传文件路径会报 `ENOTDIR`（系统报错「不是目录」）**：`path` 的说明写的是「搜索起点目录」，但没拦文件路径 —— 传文件时进 `listFiles` 调 `readdir` 直接抛错；模型撞一次后改回 `bash` 的 `Select-String`（于是又要弹审批）。可考虑：允许传单个文件，或明确回一句「path 要目录；单文件用 `read_file`」 | 2026-12-25 实测（sdesign 第一次 run `s_2026-12-25T08-45-48-045Z_ys313t`：`grep` 有 3 次回 `ENOTDIR`，turn 5/6/24，session.jsonl 第 21/24/71 行）；`doc/研究/2026-12-25-二次确认会话复盘.md` 的「附带发现：界面显示的 4 分 17 秒是少算的」前一段；`lib/tools/grep/index.ts:29-33`（说明只写「目录」）、`:62`（直接调 `listFiles`）、`lib/tools/shared/index.ts:28`（`readdir`） | `doc/plan/session-friction.md`（已定案：实施 + 验证方案）｜交付证据：✅ `grep` / `find` 接受单文件；单测全绿；单文件真机未验（用户不再补验）；详案 4.5 / 4.6 |
| C149 | **长会话分页下，过程组头部的「用时 / 命令数 / 文件数」只按已加载的一页算**：`buildTranscript` 拿到的 `slice.messages` 只是 `/api/chat/messages` 默认一页 50 条，`timeRangeOf` 用这一页首尾算 `turn.durationMs`（`app/lib/transcript/index.ts:411-414`），页头读数因此少算。实测：页面显示「跑了 15 条命令 · 写了 10 个文件 · 4 分 17 秒」，该 run 实际 13 分 53 秒、30 条 `bash`。要做成按整回合（turn：一次用户发起到最终回答的整段）算 —— 服务端给回合级汇总或独立接口；或明确标「仅已加载」 | 2026-12-25 浏览器实测（sdesign 第二次 run `s_2026-12-25T13-34-39-664Z_1bwycw`）：「4 分 17 秒」= 最近 50 条消息的时间戳（ts）区间 13:44:13.507→13:48:30.868（257.36 秒）；`app/components/transcript/process-group.tsx:96`；C134/C135 管长会话分页/渲染，未覆盖这个读数口径 | `doc/plan/session-friction.md`（已定案：实施 + 验证方案）｜交付证据：✅ 仅已加载部分 + 命令 / 工具数 / 用时新读数；真机分页 13/25/1:49 → 21/53/4:38 → 28/67/4:58；详案 4.5 / 4.6 |
| B24 | **B4b-2 · 工具 diff 补全**：`write_file` 覆盖 / `delete_file`（整块红）/ `write_note` 覆盖 —— 服务端在写盘 / 删除前读一次旧文，算好的 hunk 存 `details.diff`（不存旧文全文；行数 400 / 旧文 256KB / 文本 16,000 字符三道上限，超了退老样式）；`line-diff` 挪到 `lib/` 共用 | B4b v1 的后续切片（§十二 PM 切法）+ Developer 四条核对；DSH DiffBlock（一手） | `doc/plan/b4-diff-preview.md`（**详细设计 §十三 + 验收 §十四 · 定案**；先补 delete 原型再动 app） |
| C151 | **codemode 嵌套调用里的 `edit_file` 也出 diff**：嵌套调用在转录里没有工具行（只在轨迹里按 `parentToolCallId` 折叠可见）——在轨迹视图的检查器里给它画 diff（v1 只接 `edit_file`，从 args 当场算；新 tab「改动」复用 `DiffBlock`；转录不动；嵌套 write/delete 另立一条） | B24 终态表的「明确不做」那一格：§13.9 划出去、另立一条；前置已交付：C75（嵌套调用带 `parentToolCallId`，轨迹里能折叠）+ C69（codemode） | `doc/plan/c151-nested-diff.md`（详细设计 §三 + 验收 §四 · 定案；先出原型再动 app）；**真机未目验**（2026-12-28 合并时未等 Owner 点「改动」tab，靠 Developer 的 jsdom 用例作证） |
| C152 | **轨迹详情面板默认收起**：现在面板常驻右侧（没选也显示最后一条，`?? latest` 兜底）；改成默认关、选中某条记录才开、头部 × 可手动关（再点已选中行也收起）；开/关 = `selectedId` 是否 null；泳道总览保留（不与 `selected` 绑定，只是不画虚线） | Owner 2026-12-28「目前轨迹详情是一直在右侧打开的…我想做轨迹详情可关闭 选中再展示，默认是关闭的 也可以手动关闭」；从 C151 拆出（PM/Developer/Alma 同意）；现状 `app/components/trace-viewer/index.tsx:71-73`（`?? latest`）· `:83-87`（`activeWindow` 由 `selected` 派生 ⇒ 直接删会把泳道总览一起弄没） | `doc/plan/c152-trace-inspector-collapsible.md`（详细设计 §三 + 验收 §四 · 定案；先出原型再动 app） |
| C153 | **轨迹里的 `write_file` 覆盖、`delete_file`、`write_note` 也出 diff**（顶层和嵌套都接，数据源是工具结果的 `details.diff`，判定复用 `stepDiffOf`） | C151 §3.1 注明「v1 不做，另立一条」；Owner 2026-12-28：「我只有 write_file 的轨迹」 | `doc/plan/c153-write-delete-note-diff.md`（详细设计 §三 + 验收 §四 · 定案；先出原型再动 app） |
| C150 | **工作空间可起别名**：给工作空间加一个自定义别名，用来区分同名的工作空间（本机现在就有两条都叫 `sdesign`） | 用户 2026-12-28 提出「工作空间可以起别名 目前就有两个名称重复的工作空间」；现状：`Workspace.title` 默认取文件夹末段、可通过 C51 重命名，但**允许重名**（`app/services/workspaces/types.ts`：「重名允许」）；本机 `~/.statve/workspaces.json` 里 `E:\\work-space\\sdesign` 与 `E:\\npm\\sdesign` 的 title 都是 `sdesign`。⚠️ 没定：别名跟现有「重命名」（侧栏组头 ⋯ →「重命名工作空间」，`app/components/workspace-group/index.tsx:78`）差在哪 —— 另存一个字段，还是重名时界面补路径 | `doc/plan/c150-workspace-name-fallback.md`（**明确不做** —— Owner 2026-12-28：「150不做了吧 功能都有了 没必要加标识了」；C51 重命名已够用；未写代码） |
| C39 | **流式 tool_call 的截断保护**：模型输出被截断（`stopReason="length"`）时，残缺 JSON 可能被 parse 成不完整对象**拿去执行** | pi 引擎的 `failToolCallsFromTruncatedMessage`；我们 `lib/deepseekModel/`（流式累积 + 一次 parse） | `doc/plan/c39-truncated-toolcall-guard.md`（详细设计 §三 + 验收 §四 · 定案 2026-12-29；无界面改动，不需原型）｜交付证据：✅ 2026-12-29 落地（`9bd5cce`；新增 `lib/tool-call-arguments/`、`runToolCall` 审批前拦截、`stopReasonFor` 保留 `length`；全量 vitest 1947 passed / 2 skipped） |
| B9 | **模型请求重试与退避**（外部评估 S1）：瞬时错误（429/5xx/超时）指数退避重试 2~3 次（`Retry-After` 头优先）、永久错误（401/400）fail-fast、请求加空闲超时兜底；重试过程发轨迹事件 | Claude Code / pi / DSH | `doc/plan/b9-model-retry.md`（详细设计 §三 + 验收 §四 · 定案 2026-12-29；无界面改动，不需原型；3.4 轨迹事件碰红线单独 commit） |
| C81 | **命令路由的前置条件改成「按需给」**：`POST /api/chat/command` 现在在执行**任何**命令之前都要求「模型可用」+「会话存在」；而今天 4 个内置命令里只有 `/compact` 两者都要（`/clear` `/export` 要会话，`/reload` 一个都不要） | 2026-12-03 验收 `/reload` 时撞出来的**既有缺陷**（`command/route.ts:56` 的 `selectModelSafe()`）：没 key 时连 `/clear`、`/reload` 都 400。推广形态是「每人装一份」，**刚装好、还没填 key** 那一刻最可能想先调配置。⚠️ 项目里已有正确范本：`repos/_lib/summarize` 缺 key 时 `degraded:true` **降级**而不是拒绝。⚠️ 与 `B5/E5`（"要不要问人"搬进工具声明）形状相似但**不是同一件事**，别合并 | `doc/plan/c81-command-preconditions.md`（详细设计 §三 + 验收 §四 · 定案 2026-12-29；无界面改动，不需原型） |
| C156 | **首字前长时间静默（186 秒无任何输出，界面看着像卡死）**：新会话首轮 `/apple-design` 注入技能正文（22,973 字符 / input 18,439 token）后，turn_start → 第一个 reasoning token 隔了 186.2 秒，之后 4.3 秒全部吐完。要查清是上游慢还是我们这边（B9 重试静默、无记录，现在分不出「重试在等」还是「上游排队」），以及等待期间要不要有「还在等模型」的反馈 | 2026-12-29 Owner 自测原话：「回复超级的慢 已经回复了 两分多种了 除了上下文注入没看到其他的回答」。一手数据：会话 `s_2026-12-29T07-24-59-417Z_a6lekl`（`E:\agents-read\deepseek-harness`），trace `turn_start` ts 1798529101172 → 首个 `reasoning_update` ts 1798529287390（186.2s）；消息 `replay.message.durationMs` 190565；`usage` input 18439 / output 1427 / cachedInput 0；模型 deepseek-flash、reasoning=high、api openai-completions。⚠️ 与 C154 相关：有了重试记录才回答得了「这 186 秒里有没有重试」 | 明确不做（Owner 2026-12-29 15:59 定：「卡顿感觉像是模型卡顿导致的 和我们的项目没啥关系」）· 一手数据留档：会话 s_2026-12-29T07-24-59-417Z_a6lekl（`E:\agents-read\deepseek-harness`），turn_start → 首个 reasoning_update 186.2s，整轮 190.8s，input 18439 / output 1427 / cachedInput 0，deepseek-flash · reasoning=high；首字节到达后 4.6s 吐完、stopReason=stop、无 error |
| C155 | **技能注入卡片（SkillCard，「上下文注入」那张卡）视觉风格与工具调用行不统一**：同一条过程里，工具行是一种样式、技能注入卡是另一种（虚线边 + 独立的 tag 色 + 自带展开/收起按钮），并排看像两套 UI。要么卡片改成与工具行同族的过程项，要么反过来统一样式 token | 2026-12-29 Owner 自测（`E:\agents-read\deepseek-harness` 新会话 `/apple-design`）：「使用 skill 的时候 skill 上下文注入整体的 ui 风格与样式和其他工具调用不统一」。⚠️ 界面改动 → 按 AGENTS 11.8 必须先出 HTML 原型再动代码 | `doc/plan/c155-skill-injection-row.md`（详细设计 §三 + 验收 §四 · 定案 2026-12-29；原型 `workspace/prototype-skill-injection-row.html` 已定稿并经 Owner 认可） |
| C159 | **封装 antd message 形态的轻提示组件 `ui/message`**：静态方法 `message.success / error / warning / info / loading / open / destroy / config`；默认 3 秒自动消失、`duration: 0` 不自动关、悬停或焦点暂停、同 key 更新、`maxCount` 限制；颜色用项目语义 token，图标走项目唯一图标体系；不引入 antd。**只封装组件** —— 根布局挂载与页面接入由后续会话接手 | 用户 2026-12-30：「我想新增一个 antd message 那样的组件，antd 的源码在 E:\npm\sdesign\node_modules\antd」→ 选定 statve 自研、照搬 antd 的用法与外观；原型 `workspace/prototype-message.html` 看过确认；同日明确「只需要封装好这个组件，后面的由其他会话接手」 | `doc/plan/c159-message.md` |
| C157 | **模型密钥的回显与来源收口**：① 编辑模型时密钥只回显掩码尾号（只显示末 4 位，不足 8 位全遮；完整 key 永不发到页面），内置厂商编辑保存不再强制重填 key（留空=保留）；② 移除环境变量里的模型密钥来源——模型配置判定、旧版单模型 env 模式、web_search 的 DEEPSEEK_API_KEY 三处全部改掉；web_search 改为复用「配置 → 模型」里保存的 DeepSeek key | 2026-12-29 Owner 报「模型编辑时密钥没有回显」，同日确认：只回显掩码尾号、环境变量密钥「三处全部移除」、web_search 复用模型配置里保存的 DeepSeek key；本机实测 `.env.local` 的 DEEPSEEK_API_KEY 与 `model-auth.json` 的 deepseek 条目是同一把（len 35） | `doc/plan/c157-model-keys.md` |
| C158 | **模型供应商里的单个模型可删除（含删除保护）**：模型行 + 编辑弹框两处入口；最后 1 个模型不允许删；删的是默认模型自动切到同供应商剩下第一个并在确认框说明；有运行中的会话在用则阻止删除；有历史会话用过（未运行）则二次确认并列出会话——会话记录不改写（DSH 式：提示不可用、重选后才能继续）；删整个供应商同样适用 | 2026-12-29 Owner 报「模型供应商里面的单个模型没办法删除 只能删除整个供应商」；同日拍板：两处都要／最后模型禁删／默认模型自动切＋二次确认说明／运行中阻止／历史会话二次确认（DSH 式）／删供应商同样拦；参考 pi-web（删除只改配置 `components/ModelsConfig.tsx:2307-2319,2438-2448,2501-2529`；服务端只写配置 `app/api/models-config/route.ts:21-38`）与 DSH（会话不改写 `session-models.host.spec.ts:601-639`；不可用选择提示重选 `ui-model-selection/README.md:64`） | `doc/plan/c158-single-model-delete.md` |
| C160 | **封装 antd Select 形态的下拉选择框 `ui/select`**：单选 + 输入搜索（`showSearch`）+ `options` 分组；`value/defaultValue/onChange`、`placeholder`、`disabled`、`allowClear`、`loading`、`size`、`filterOption`、`onSearch`、`optionRender/labelRender`、`notFoundContent`；外观跟项目输入框（34px / 12.5px / 6px 圆角 / 墨色聚焦），浮层照 antd（8px 圆角、白底、最多 256px 高、挂 body 防裁切、部分遮挡时自动翻上方）；键盘与读屏语义齐全；不引入 antd。**只封装组件** —— 页面替换与业务接入由后续会话接手 | 用户 2026-12-30：「我想再封装一个select下拉框组件 可以抄一下 antd的select」→ 选「B · 单选 + 搜索 + 分组」、外观「跟项目现有输入框」；原型 `workspace/prototype-select.html` 看过确认后「开始封装吧」；同日明确只要组件本身 | `doc/plan/c160-select.md` |
| C161 | **工具输出无上限（直接诱因）**：`list_files` 递归列出整棵树、不跳 `node_modules`（实测一次 58,351 行 / 339.6 万字符）；`find` 命中数也无上限。给两者加条数与字符上限、截断提示；`listFiles` 递归跳过 `node_modules`。`read_file` / `grep` / `bash` / `web_fetch` 已有上限 | 2026-12-30 真实会话 `s_2026-12-29T08-51-22-809Z_6851k8`（pi-web 工作空间）：`list_files(".")` 返回 58,351 行（56,547 行来自 node_modules）→ 估算约 170 万 token → 下一次请求 1,112,222 tokens 撞 1,048,576 上限，400 失败。对照 pi `ls` 默认最多 500 项 / 50KB（`ls.ts:22,61,154`） | `doc/plan/context-overflow-recovery.md`（详细设计 + 验收） |
| C162 | **压缩切点按 token**：`prepareCompaction` 现在在「消息条数 ≤ keepRecentMessages（默认 8）时直接放弃压缩」，且保留区按条数取——一条超大工具结果只要落在最近 8 条里就永远留在上下文。改为按 `keepRecentTokens` 预算从尾部找切点（切点只落在非 toolResult 消息上），去掉条数门槛；自动与手动 `/compact` 共用 | 2026-12-30 同一会话：仅 5 条消息 ≤ 8 ⇒ 溢出后 `maybeCompact` 返回 undefined，手动 `/compact` 也回「没有可压缩的历史。」；配置里 `keepRecentTokens: 20_000` 从未被使用；对照 pi `compaction.ts:791-818,861-925` 按 token 预算找切点 | `doc/plan/context-overflow-recovery.md`（详细设计 + 验收） |
| C44 | **工具输出超限「留一份 + 给定位」**（C24 ②⑧ 的一手对照产物）：我们现在是**截断即永久丢弃**（`reader.cancel()`，模型再也拿不到那部分），而**两家都做了**：opencode 的 `Materialization.settle` 带托管 `outputPaths`、DSH 有**通用 spill 栈**（`dsh-spill-local` + `dsh-spill-policy`，工具零改动、模型侧只多一句通知） | 一手对照见 `doc/plan/c24-web-review.md` 的 ⑧ 表（含 file:line）；C24 复查已确认这是**能力差距**而非美化 | `doc/plan/c164-c44-tool-output.md` |
| C164 | **所有工具输出统一封顶（公共出口）**：在「工具结果 → 消息」的唯一公共出口做一次字符上限（含扩展工具 / 未来新工具；MCP 已有 50,000 字符上限，内置工具大多各自有上限），不再靠每个工具自己记得写；超限部分「留一份 + 给定位」归 C44；单条封顶与 C72 的「一次 turn 合计上限」互补 | 2026-12-30 Owner 定方向：「最省事的方法是所有的 tools 增加输出上限」；现状：list_files / find 刚补（C161），MCP 50,000 字符（`lib/mcp/tools/index.ts:50,241`），codemode 20,000（`lib/codemode/index.ts:43`），web_fetch 200,000（`lib/config/index.ts:243`），扩展工具无上限（`lib/extensions/types.ts:27` 直接返回 string 或 ToolResult） | `doc/plan/c164-c44-tool-output.md` |
| C165 | **会话状态按 id 各自保留（切换只换当前指向）**：把「只留当前会话实时副本」的 N5/N8 改成每个会话一份状态、切换不清草稿 / 不断流 / 不删桶；历史页 LRU 只淘汰空闲且非当前的整只桶；模型选择器 / 审批模式 / 命令快照 / 轨迹按会话缓存或不串显示；保留新建 / 切换的用户意图保护 | 2026-12-30 用户：「自从我们只保留当前切换会话的缓存 竞态问题就特别的多」；2026-12-31 选甲方案「会话状态按 id 各自留一份，切换只换当前指向」。依据：`doc/plan/c27-run-reconnect.md` 的 N5/N8（第 541 / 642 / 676 行）是当时为省内存的选择，但之后多次竞态（`4e7e339`、LRU 认错当前、2026-12-30 的创建 / 切换 / 连点残留）都源于「切换 = 拆旧 + 重建」 | `doc/plan/session-state-per-id.md`（影响分析 + 详细设计草案，待拍板；待确认是否接受后台收帧的 CPU 代价） |
| C166 | **删除会话改用二次确认弹框 + 失败走 message**：`⋯ → 删除` 打开现成 `ui/modal`（`size="confirm"`，默认聚焦取消），删除失败用 `message.error`，移除侧栏顶部错误条 | 2026-12-31 Owner：「删除会话的时候 应该出现二次确认弹框 我们已经封装了」「报错的时候也应该使用 message 而不是把错误展示在左侧顶部」；现状是行内确认条 + `sessionActionError` 侧栏提示。**只做 UI，文件权限根因另一会话处理** | `doc/plan/session-delete-confirm.md`（详细设计 + 验收，已实施） |
| C167 | **前端二次确认与报错提示统一**：所有破坏性确认统一用 `ui/modal`（删除工作空间从行内确认条改居中弹框；`/clear` 补确认弹框）；所有“一次操作失败”统一用 `ui/message`，清掉侧栏顶部 / 输入框上方 / 配置行下 / 自建 toast 的散落报错；表单校验、加载失败、阻止确认的检查、持续状态留原地 | 用户 2026-12-31：「所有需要二次确认的操作 整体统一 全部使用model弹框」「历史遗留的二次确认还有报错提示 都是顺便找了个地方展示的」；现状实读见详案（无 `window.confirm`，遗留主要是行内确认条；`/clear` 无确认；错误提示至少 5 套落点） | `doc/plan/confirm-message-unify.md`（盘点 + 规则 + 验收；已实施：`/clear` 补确认、MCP 自建 toast 并入 `ui/message`、运行失败横幅保留；全量单测 2159 passed / 2 skipped） |

### 7.4 落地原则（核心规则）

1. **每步标注"参考谁"**：学的是思路不是代码；实现时对照参考项目源码（本地都有）
2. **一次收口一个 commit**：收口时小步提交，每步展示清单等确认
3. **先补思路再动手**：开工前先在 `doc/plan/<名>.md` 补详案 —— **PLAN 只留指针与一句摘要**
4. **验收标准先行**：两格（依据 + 详细设计·验收）没齐 = **未定案 = 不许开工**；而且「有文件」≠「能开工」—— 文件里得真写出「详细设计」「验收」两节（见 §7.3 顶部）
5. ~~B1 优先~~ → **已完成**（B1 审批四步，2026-08-26）；本条作废

> **计划增改与维护流程以 `AGENTS.md` 第 10 条为准** —— 本节不重复。
> （2026-09-14 去重：原文的「先在 7.3 排期表加一行 / 核心排 A/B 阶段 / 完善排 C 阶段」讲的是**旧结构**，已删。）
> **位置与状态**见 §7.3 顶部的说明；**「不做」记哪**见 §五。
