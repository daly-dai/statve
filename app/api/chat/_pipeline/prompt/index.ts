// ============================================================
// _pipeline/prompt —— 系统提示词
// ============================================================
// 2026-09-14：从 `prompt.ts` 迁成目录（AGENTS 6.5——要给它补单测，
// 实现和测试就必须同目录、都叫 index）。
//
// ⭐ 为什么从**常量**变成**函数**：必须告诉模型今天几号。
//
// 真机验收发现的 bug：用户问「即梦**今年**的营收」，模型去搜
// 「即梦 **2025** 营收」。根因不是模型笨——是**我们没给它时间**，
// 它只能拿**训练数据截止时间**当"现在"，于是把 2025 当成今年
// （实测当天是 2026-09-14）。
//
// 两家参考都有对应机制：
//   - DSH `packages/context/time-context/`：每步注入带来源标记的时间读数
//   - pi：`get_current_time` 工具，让模型自己问
// 我们选 DSH 那条路（注入上下文），理由就是这次的失败模式：
// **模型不知道自己不知道**——它压根不会去调那个工具。
//
// ⚠️ 已知代价（**2026-09-17 修正**）：system prompt 因此每天变一次，
// DeepSeek 的上下文缓存按天失效 —— **这是有意接受的天粒度代价**。
//
// ⭐ 为什么叫"修正"：上面这句原本就写在这里，但代码用的是
// `timeStyle: "short"`（**渲染到分钟**）⇒ 实际算出来的是
// `2026年9月14日星期一 18:43`，**每分钟变一次** —— 前缀缓存
// **一次都命中不了**，"影响很小"这个前提是错的。2026-09-14 引入、
// 09-17 才发现，中间一直在付这个钱。修法就是原注释自己写的那个"真要省"：
// **只给日期**（`formatCurrentDate`）。
//
// ⚠️ 它连累过的另一处判断：`doc/plan/c8-skills.md` 选"技能清单每请求现拼进
// 提示词"时，代价论证写的是「这个代价我们已经在付（"当前时间"每天都在变）」
// —— 那句**当时也是错的**，改完这条才重新成立。补记见 `doc/plan/a5-web-search.md`。
// ============================================================

/**
 * 把「今天是哪天」渲染成给人/模型看的一行，**带时区**。
 *
 * ⚠️ **只给日期，不给时分秒**（2026-09-17 定，见文件头那段）：给了钟点，
 * 系统提示词就**每分钟**变一次，前缀缓存永远命中不了 —— 而日期粒度的问题
 * 一天只变一次，代价可接受。
 *
 * 为什么还要带时区：**日期本身跨时区会不一样** —— 同一个瞬间，UTC 还是
 * 9月14日、东八区已经是 9月15日。不给时区，"今天是哪天"对模型就是悬浮的
 * （也就没法正确换算"昨天""上周"这类说法）。
 *
 * 够不够用：引发这个功能的那次 bug（2026-09-14）是**年份错了一年**，
 * 靠"日期"完全治得住；`上个月`/`昨天` 也只需要日期。
 *
 * @param now - 要渲染的时刻（默认取当前）
 * @param timeZone - IANA 时区名；不传用运行环境的时区（渲染与判断都按它）
 */
export function formatCurrentDate(
  now: Date = new Date(),
  timeZone?: string,
): string {
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const stamp = new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "full", // 2026年9月14日星期一
    timeZone: zone,
  }).format(now);
  return `${stamp}（时区 ${zone}）`;
}

/**
 * `buildSystemPrompt` 的输入。
 *
 * ⚠️ **为什么是对象而不是位置参数**（2026-11-30 B10 开工时改的）：它原本是三个位置参数
 * （`now` / `skillCatalog` / `toolGuidelines`），而 `eslint.config.mjs:60` 的
 * `max-params: ["error", { max: 3 }]` 让**第 4 个参数写不进去**。`AGENTS.md` 第 2 条
 * 明令：报错时改成对象，不许 `eslint-disable`、不许塞进数组。
 * 顺带治好的老毛病：三个参数里两个是"看起来都能省"的可选值，调用点
 * `buildSystemPrompt(FIXED, "", guidelines)` 那个空串——读者得数到第三个位置才知道它是什么。
 */
export type BuildSystemPromptInput = {
  /**
   * 用于渲染"当前日期"的时刻（注入是为了可测：固定时刻断言输出）。
   * 缺省 = 现在。
   */
  now?: Date;
  /**
   * 这个会话的工作空间**绝对路径**（会话头的 `cwd`，也就是模型的文件围栏根）。
   *
   * 不给就整句不渲染 —— 生产装配点一定会给；单测里不关心路径的用例可以省。
   *
   * ⚠️ 2026-11-30（C74）之前这里写死过一句「你运行在一个安全工作区（workspace/）内」。
   * 那个 `workspace/` 从 2026-11-11 起就过期了（围栏根改成会话的 `cwd`，不再有固定目录），
   * 而"只能通过工具"与"不能直接改动文件系统"是同义反复 —— 详见 `doc/plan/c74-workspace-line.md`。
   */
  workspaceRoot?: string;
  /**
   * 技能清单，由调用方算好传进来
   * （`buildSkillCatalog(loadSkills(技能根).skills)`）。**空串 = 这台机器没装技能
   * ⇒ 整节省略**（宁可没有这一节，也不留一个空标题：空标题会让模型以为"有技能
   * 但没列出来"，然后去猜名字）。
   *
   *   ⭐ 为什么清单是**参数**、这一层不自己去读文件：① 保持纯函数（固定字符串进、
   *   固定字符串出，好测）② "技能根在哪"由调用方决定 —— 将来它按工作区变的时候，
   *   这里一行都不用动。清单的**生成规则**（只含 model-invocable、markdown 形态）
   *   在 `lib/skill`，那里有它自己的单测。
   */
  skillCatalog?: string;
  /** 各工具自己声明的规矩（`ToolRegistry.guidelines()` 收集），渲染成 `- 工具名：…` */
  toolGuidelines?: Array<{ name: string; text: string }>;
  /**
   * 工作区记忆的**正文**（B10）：权威说明 + `AGENTS.md` 内容 +（超安全阀时的）交棒提示。
   * **空串 = 整个 `## 工作区说明` 一节不出现** —— 输出与没有这个功能时逐字节相同。
   *
   * ⭐ 为什么这里只收渲染好的字符串、而不是结构体：标题以下的整段文案
   * （权威说明 / 截断时的行号与路径）**全都依赖** `truncated`、`nextLine`、
   * `SAFETY_MAX_BYTES` 这三个值 —— 它们住在 `app/lib/workspace-memory`。
   * 文案跟常量分家，就会出现"安全阀改成 128KB、提示里还写着 256"。
   * 标题 `## 工作区说明` 本身留在这里加，和 `## 技能` 同一个先例。
   */
  workspaceMemory?: string;
  /**
   * MCP server 那一节（正文由 `lib/mcp/prompt` 渲染，含 `## 可用的 MCP server` 标题）。
   * **空串 = 这一节不出现** —— 没配 MCP 时提示词与以前逐字节相同（缓存友好）。
   *
   * 为什么整节由 lib 侧渲染：两条上限（每行 250 / 整节 4096）住在渲染器里，
   * 提示词文件只负责"放哪"。判据同 `workspaceMemory`：文案跟着常量走。
   */
  mcpServers?: string;
};

/**
 * 一个提示词块「从哪里来」。
 *
 * - `static`：文本直接写死在 `prompt/index.ts` 里，不随会话变；
 * - `injected`：内容来自**文件 / 配置**（技能根、`AGENTS.md`、`mcp.json`）；
 * - `generated`：由**运行时事实**算出（会话 cwd、当前日期、工具投稿的规矩）。
 *
 * ⚠️ 这不是提示词本身的分类依据 —— 提示词里没有这些标签，它只用于界面标注（C87）。
 */
export type PromptOrigin = "static" | "injected" | "generated";

export type PromptBlock = {
  /** 稳定标识（前端拿来做折叠 key），如 `identity` / `skills` / `mcp` */
  id: string;
  /** 中文标题（给人看） */
  title: string;
  origin: PromptOrigin;
  /** 出处：文件 / 配置项 / 运行时事实 */
  source: string;
  /**
   * 原样进入提示词的文本。**可能以换行开头**（`date` / `tool-principles` /
   * `workspace-memory` / `mcp` 都是），那是拼接需要的 —— 展示层**不许 trim**，
   * 否则 `blocks` 拼回去就不等于整份提示词了。
   */
  text: string;
};

/** 建块时的临时形状：先给行，再拼成 `text`（拼接规则只此一处） */
type PromptBlockSeed = Omit<PromptBlock, "text"> & { lines: string[] };

function toBlock(seed: PromptBlockSeed): PromptBlock {
  const { lines, ...rest } = seed;
  return { ...rest, text: lines.join("\n") };
}

/**
 * 把提示词拆成带出处的块（C87「请求」观察页用）。
 *
 * **唯一的不变量**：`blocks.map((block) => block.text).join("\n")` 必须**逐字节**
 * 等于 `buildSystemPrompt()` 的输出 —— 单测钉住。分块只负责"这段话谁写的"，
 * 不改变发出的任何一个字节。
 *
 * ⚠️ 分块 ≠ 提示词里的小节：`tool-principles` 与 `tool-guidelines` 在文本里是
 * **同一节**（后者紧接前者，中间没有空行、没有新标题）。别为了"块看起来整齐"
 * 给它们加空行 —— 那会改变真实提示词。
 *
 * ⚠️ 只收字符串、不碰文件系统 —— "根在哪"由装配点决定（理由同 `skillCatalog`）。
 */
export function buildSystemPromptBlocks({
  now = new Date(),
  workspaceRoot,
  skillCatalog = "",
  toolGuidelines = [],
  workspaceMemory = "",
  mcpServers = "",
}: BuildSystemPromptInput = {}): PromptBlock[] {
  // 有技能才有"技能"这一节（没有就整节省略，见函数注释：不留空标题）
  const hasSkills = skillCatalog.trim() !== "";
  const hasGuidelines = toolGuidelines.length > 0;

  const blocks: PromptBlock[] = [
    toBlock({
      id: "identity",
      title: "身份",
      origin: "static",
      source: "写死在 prompt/index.ts",
      lines: ["你是 statve，一个可以独立完成任务的通用 AI agent。"],
    }),
  ];

  // 工作空间在哪、怎么动文件（C74，2026-11-30）—— **给事实，不给形容词**。
  // 旧那句「安全工作区（workspace/）」有两个毛病：① `workspace/` 这个目录从
  // 2026-11-11 起就不存在了（围栏根 = 会话的 cwd）② "不能直接改动文件系统"
  // 只是"只能通过工具"的同义反复。模型真正缺的信息是**它在哪个目录** ——
  // 工具结果里全是相对路径，它要拼绝对路径只能猜。
  if (workspaceRoot) {
    blocks.push(
      toBlock({
        id: "workspace",
        title: "工作空间",
        origin: "generated",
        source: "会话头的 cwd",
        lines: [
          `你的工作空间是 ${workspaceRoot}。所有文件操作都通过工具完成。`,
          // C14（2026-12-14）：@ 是**输入层语义**，不是某个工具的专属规矩
          //（所以住这里，不塞进 tool guidelines；工具名一个字都不点）。
          `用户可能用 @ 点名文件或目录（如 @src/app.ts、@"docs/设计 说明.md"、@src/）。相对路径从工作空间根解析；以 / 结尾是目录；需要内容时按需读取，不要凭空声称已经读过。`,
        ],
      }),
    );
  }

  blocks.push(
    toBlock({
      id: "date",
      title: "当前日期",
      origin: "generated",
      source: "运行时时钟 + 环境时区",
      lines: [
        "",
        "## 当前日期",
        `今天是：${formatCurrentDate(now)}。`,
        "涉及「今年 / 最近 / 最新 / 上个月」这类**相对时间**时，一律以上面这个日期为准。你的训练数据截止时间不是现在——不要拿它当当前时间。",
      ],
    }),
  );

  // ⚠️ **这一节里不写任何"工具专属的规矩"**（2026-09-16 定，C34）。两个阶段各删了一半：
  //   ① 先删"手抄的工具**名字**"（每个工具"是什么"由随请求发来的 `tools` 定义承载 ——
  //      那是权威，改工具时同一个文件里就看见）。
  //   ② 再删"手写的工具**规矩**"（`- 工具名：…` 条目）—— 它们现在住在**各工具自己的
  //      文件里**（`RegisteredTool.guidelines`），由使用端收集后传进来渲染。
  // **判据（一条就够）：文本住哪个文件，决定关联的强弱。** 住工具文件 = 改工具就看得见、
  // 工具删了它跟着消失；住这个文件 = **谁都不欠它一次同步**。
  // 这条规则的可执行形式：prompt/index.test.ts 的「工具专属的规矩只能来自工具投稿」。
  const principleLines = [
    "",
    "## 工具使用原则",
    "- 只有用户明确要求「列出 / 读取 / 写入 / 修改 / 删除 / 搜索 / 执行命令」时才调用工具；概念原理类问题直接回答，不要硬套工具。",
    "- 一次只调用当前步骤真正需要的工具；拿到工具结果后必须基于真实结果回答，绝不编造文件内容。",
    "- 工具失败或读不到内容时，如实说明，不要假装成功。",
    "- 写 / 改 / 删文件会弹框请用户确认；被拒绝时工具结果会报错，如实向用户说明，不要反复重试同一操作。",
  ];
  // 没有工具规矩时，这一节的收尾空行归它自己；有规矩时归下一块（否则会多一个空行）
  if (!hasGuidelines) principleLines.push("");
  blocks.push(
    toBlock({
      id: "tool-principles",
      title: "工具使用原则（通用）",
      origin: "static",
      source: "写死在 prompt/index.ts",
      lines: principleLines,
    }),
  );

  if (hasGuidelines) {
    // 工具自己声明的规矩（各工具文件里 → ToolRegistry.guidelines() 收集 → 这里渲染）
    blocks.push(
      toBlock({
        id: "tool-guidelines",
        title: "各工具自己的规矩",
        origin: "generated",
        source: "各工具文件自己声明（ToolRegistry 收集）",
        lines: [
          ...toolGuidelines.map(({ name, text }) => `- ${name}：${text}`),
          "",
        ],
      }),
    );
  }

  // 技能清单（C8）：**没有技能就没有这一节**（见函数注释：不留空标题）
  if (hasSkills) {
    blocks.push(
      toBlock({
        id: "skills",
        title: "技能清单",
        origin: "injected",
        source: "技能根扫描（loadSkills → buildSkillCatalog）",
        lines: ["## 技能", skillCatalog, ""],
      }),
    );
  }

  // 出处：codex `codex-rs/ext/web-search/web_run_description.md` 的 Decision boundary
  // ⭐ 抄的是**决策边界这条路线**，不抄它的产品机制（ref_id / wordlim / reddit 例外…）。
  // 这段补的是 2026-09-14 那个 bug 的**另一半**：光说"现在是几号"只管住了年份，
  // 管不住"该不该信自己的记忆"。
  blocks.push(
    toBlock({
      id: "web",
      title: "什么时候必须联网",
      origin: "static",
      source: "写死在 prompt/index.ts",
      lines: [
        "## 什么时候必须联网",
        "你的记忆会过期——**训练数据有截止时间，而世界一直在变**。做任何假设之前先问自己一句：「这件事**随时间会变**吗？」只要它有**哪怕 10% 的可能已经变了**，就必须去查，不要凭记忆回答。",
        "必须联网的情况：",
        "- 信息最近可能变过：新闻、价格、法律 / 规章 / 标准、日程、产品规格、赛事比分、经济数据、公司与政府的公开人物（CEO、总统…）、软件库版本、汇率",
        "- 用户要你给**会花不少时间或钱**的建议（选产品、餐厅、行程…）",
        "- 用户要**直接引文、链接或精确出处**",
        // ⚠️ 原来这条末尾是「（这时用 web_fetch）」—— 2026-09-16 C34 重验时按归属规则**搬走了**：
        // 那半句讲的是"什么时候用 web_fetch"，是那个工具专属的规矩，该住在 `lib/tools/web-fetch/`。
        // 留在这里会让"手写的工具名"从防线里漏过去（防线只看行首，抓不住夹在句中的引用）。
        "- 提到某个具体的页面 / 论文 / 数据集 / PDF，而你手上没有它的内容",
        "- 你自己也不确定，或者话题冷门、新兴",
        "- 准确性代价高（医疗、法律、金融）——这类**默认就该查**",
        "- 用户明确说了「搜一下 / 查证 / 看看最新的」",
        "**拿不准的时候，倾向于去查。**",
        "另外：凡是涉及年份、季度、「今年」这类相对时间，一律以上面「当前日期」里那一年为准，**不要用训练数据里的年份**。",
        "",
      ],
    }),
  );

  blocks.push(
    toBlock({
      id: "citation",
      title: "引用来源",
      origin: "static",
      source: "写死在 prompt/index.ts",
      lines: [
        "## 引用来源",
        "- 用到网页内容，就把链接放在**支撑那句话的附近**，不要全堆在回答末尾。",
        "- 写成 `[有描述性的标题](https://…)`，**不要只贴裸 URL**。",
        "- 链到**具体页面**，不要链搜索结果页。",
        "- 不要**大段逐字照搬**原文；用自己的话概括，确实需要原文时只引关键的一两句。",
        "",
      ],
    }),
  );

  blocks.push(
    toBlock({
      id: "output",
      title: "输出要求",
      origin: "static",
      source: "写死在 prompt/index.ts",
      lines: [
        "## 输出要求",
        "- 始终用中文回答。",
        "- 用 Markdown 排版：善用标题、列表、表格；代码示例用带语言标注的代码块。",
        "- **任务优先**：用户让你执行 / 验证 / 操作时，先直接给出结果（成功 / 失败 / 数据）；不要借题发挥展开讲解。",
        "- 工具失败时：如实复述错误和退出码，一句话说明失败原因即可；只有用户明确追问机制时才展开讲解。",
        "- 解释概念时：先一句话结论 → 再展开讲机制 → 最后给一个最小示例或类比。",
      ],
    }),
  );

  // 工作区记忆（B10）：用户给**这个工作区**写的规矩 —— 放在**最末**。
  // 为什么最后：前缀缓存按「从第 0 个 token 起连续相同」命中，易变的东西越靠后，
  // 一次改动废掉的越少；而 AGENTS.md 正是我们改得最勤的文件之一。
  // 缺席时严格不产出任何字符（空串 ⇒ 这一整节消失 ⇒ 输出与没有本功能时逐字节相同）。
  if (workspaceMemory) {
    blocks.push(
      toBlock({
        id: "workspace-memory",
        title: "工作区说明",
        origin: "injected",
        source: "工作区根的 AGENTS.md",
        lines: ["", "## 工作区说明", workspaceMemory],
      }),
    );
  }

  if (mcpServers) {
    blocks.push(
      toBlock({
        id: "mcp",
        title: "MCP server",
        origin: "injected",
        source: "mcp.json 里启用的 server（lib/mcp/prompt 渲染）",
        lines: ["", mcpServers],
      }),
    );
  }

  return blocks;
}

/**
 * 组装本次请求的系统提示词。
 *
 * ⚠️ 只收字符串、不碰文件系统 —— "根在哪"由装配点决定（理由同 `skillCatalog`）。
 * 实现就是"把带出处的块拼回去"（C87）——分块与全文**只有一份真相**，
 * 不存在"展示用的美化版"。
 */
export function buildSystemPrompt(input: BuildSystemPromptInput = {}): string {
  return buildSystemPromptBlocks(input)
    .map((block) => block.text)
    .join("\n");
}
