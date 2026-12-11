# C101 · MCP stdio 的 server stderr 尾巴在 Windows 上乱码

> **这是「定案」阶段的文件**（`AGENTS.md` 第 10 条 ③）。**状态在 `PLAN.md` 需求池那一格 —— 本文件不写状态。**
> **素材来源**：`C95` 收尾真机（`doc/plan/c95-mcp-hardening.md` 3.6 ③，2026-12-10）· 2026-12-11 本机实测（`TextDecoder` 对同一串 GBK 字节的三种行为）· `C36` 已在 `lib/process-output/` 解决的同类问题。
> ⚠️ **只搬事实，不发明方案**：下面每条"病根"都要能指回一条 file:line 或一次实测；指不回的写进第六节。

## 一、需求（池子行原文照搬）

| ID | 做什么（一句话） | 依据 |
|---|---|---|
| C101 | **MCP stdio 的 server stderr 尾巴在 Windows 上乱码**：`createStderrTail` 直接 `setEncoding("utf8")`，而 `cmd.exe` / 原生 exe 输出的是 GBK ⇒ 失败文本第三段整段乱码，恰好把"为什么起不来"糊掉 | 2026-12-10 `C95` 收尾真机（详案 3.6 ③）：`c95-probe` 那条 `lastError` 的 stderr 尾整段乱码；对照 `C36` 已把 bash 输出解码做进 `lib/process-output/`，MCP 这条没接上 |

## 二、依据（一手来源，逐条）

1. **现场（2026-12-10，真机）**：探针 server `statve-c95-no-such-cmd` 起不来，`lastError` 的第三段（`--- server stderr ---` 之后）整段是乱码 —— 而 `cmd.exe` 原本说的是「'statve-c95-no-such-cmd' 不是内部或外部命令」。原文记录在 `doc/plan/c95-mcp-hardening.md` 的 3.6 ③。
2. **代码落点**：`lib/mcp/manager/stdio/index.ts:326` —— `stream?.setEncoding("utf8");`，**无条件**。
3. **尾巴上限**：同文件 `:33` —— `const STDERR_TAIL_LIMIT = 2_000;`，单位是**字符**（不是字节），`slice(-2000)` 作用在已解码的字符串上。
4. **失败文本是三段**：同文件 `:302-314`（`connectFailureText`）—— ①卡在哪 ②试的命令 ③原因 + stderr 尾。stderr 尾的**唯一**取用点是 `:195` 的 `stderrTail.forError()`。
5. **解码那一刻信息就没了**：`setEncoding` 把 `Buffer` 变字符串时，解不出来的字节被换成 `U+FFFD`（Unicode 的"替换符"，写出来是 `�`），原始字节**没有留任何副本** —— 事后想"改按 GBK 再解一遍"也做不到。这是本项必须动**读取点**而不是只动显示层的原因。
6. **本机实测（2026-12-11，`node -e`，Node 自带 full-ICU）**：取 GBK 的「异步」四个字节 `0xd2 0xec 0xb2 0xbd`

   | 解的方式 | 结果 |
   |---|---|
   | `new TextDecoder("utf-8", { fatal: true })` | **抛** `TypeError: The encoded data was not valid for encoding utf-8` |
   | `new TextDecoder("utf-8")`（宽松，= 现在的行为） | `"�첽"` |
   | `new TextDecoder("gbk")` | `"异步"` ✅ |

   - ⚠️ 宽松那条特别值得记：**不是四个字节全变 `�`** —— `0xd2` 解不出来变 `�`，后面 `0xec 0xb2 0xbd` 恰好是合法的 UTF-8 三字节，被解成一个韩文音节「첽」。**"一半坏一半碰巧合法"正是「锟斤拷」这类乱码的成因**，也是"用肉眼看乱码猜原意"永远猜不准的原因。
   - `process.config.variables.icu_small === false`，`process.versions.icu === 77.1` ⇒ 本机 `gbk` 解码器可用（Node 18+ 官方安装包默认 full-ICU）。
7. **对照 `C36` 已经怎么解决的**：`lib/process-output/index.ts:47-52` 明写「接收端不再猜编码」，因为它**统一了输出端** —— `lib/tools/bash/bash-runner/index.ts:93` 用 `cmd /c "chcp 65001 >nul & pwsh …"` 把 stdout/stderr 一律转成 UTF-8。有统一输出端，接收端才敢固定 UTF-8。
8. **为什么 MCP 不能照抄第 7 条**：MCP server 是**第三方命令**（`npx` 拉的 node / python / 原生 exe），**输出端不归我们管**。而"用 `shell: true` 包一层 cmd"这条路，bash 那边已经否过 —— `bash-runner/index.ts:82`：「`shell:true` 是 Node 内部拼 `cmd /c`，转义不可控」。⇒ MCP 这边**只能做接收端兜底**，不能做输出端统一。

## 三、原状态格原文存档

```
C101 | MCP stdio 的 server stderr 尾巴在 Windows 上乱码：createStderrTail 直接 setEncoding("utf8")，而 cmd.exe / 原生 exe 输出的是 GBK ⇒ 失败文本第三段整段乱码，恰好把"为什么起不来"糊掉
原详细设计格：—　原验收格：—　原状态：未开始
```

## 四、详细设计

### 4.0 目标（一句话）

让失败文本的第三段 **按它真正的编码解**，而不是无条件当 UTF-8；且**任何情况下都不丢文本**（解不出来就退回现在的行为，宁可乱码也不空白）。

### 4.1 接口形状（对外不变）

`createStderrTail(transport)` 的签名与返回 `{ forError(): string }` **都不变**（调用点 `:195` 一行不动）。变化全在内部：收 `Buffer` → 累积原始字节 → `forError()` 时才解码。

**为什么要等到 `forError()` 才解**：错了才知道要看；失败前那 2KB 是白解的。而且"整块/逐行怎么判"必须**在有完整尾巴时**决定，边收边解就没法回头改判。

### 4.2 三条已拍板（**2026-12-11 用户定：①甲 · ②甲 · ③ 原始字节 8000**）

> 下面三张表的"理由"列留档用 —— 决定已经做了，别再回头重新论证一遍。

#### ① 解码函数住哪 —— **✅ 甲（`lib/process-output/`）**

| | 方案 | 理由 |
|---|---|---|
| **✅ 甲** | 新增到 **`lib/process-output/`**，导出纯函数 `decodeUntrustedOutput(bytes: Buffer): string`；MCP 侧只调用 | 这就是"接上 C36 那条线"：该模块的职责本来就是"把子进程输出变成人话"；且 `C9`（python 执行器）将来同样会撞 |
| 乙（未采用） | 留在 `lib/mcp/manager/stdio/` 内部，只导出给测试 | 「一个 adapter = 假设的 seam」（§10.8）：为单一消费者开公共模块是提前设计。**未采用的理由**：`lib/process-output/` 不是新模块，是给已有模块补一个纯函数（已有 `createOutputDecoder` / `readPwshErrors` 两个同族函数），而且"第三方输出"这个类别已经存在（MCP 就是），不是假想消费者 |

#### ② 逐行解码 vs 整块解码 —— **✅ 甲（逐行）**

| | 方案 | 代价 |
|---|---|---|
| **✅ 甲** | 按 `0x0A`（换行）切原始字节，**逐行**独立判编码 | 多几行代码；换来"混编码"也能救 |
| 乙（未采用） | 整块判一次 | 更短；但尾巴里**混编码是常态**（`npx` 包装器说 GBK、它拉起的 node 说 UTF-8），整块只能救一半 |

**"按 `0x0A` 切行不会切坏汉字"**是这条能成立的前提，可查：GBK 的尾字节范围是 **0x40–0xFE（不含 0x7F）**，`0x0A` 永远不可能出现在一个汉字中间。UTF-8 的多字节序列同理不含 `0x0A`。⇒ 切行安全，这是本设计的**依据**，不是假设。

#### ③ 兜底顺序与「不丢文本」 —— **已定（严格 UTF-8 → GBK → 宽松 UTF-8）**

每一行按这个顺序试，**任何一步失败都继续下一步**，绝不抛给调用方：

1. `new TextDecoder("utf-8", { fatal: true })` —— 严格 UTF-8（多数 node / python server）
2. `new TextDecoder("gbk")` —— 中文 Windows 的 `cmd.exe` / 原生 exe。**先 try 构造**：无 full-ICU 的环境构造会抛 `RangeError` ⇒ 跳过这一步（不假设环境一定带 gbk）
3. `new TextDecoder("utf-8")`（宽松）—— 与现在的行为完全一致；`�` 会回来，但**文本不会消失**

#### ④ 上限与截断（语义不变；原始字节 **8000** 已拍板）

**为什么 8000 够**：`C95` 那条真实报错全文 **233 字符**（`c95-mcp-hardening.md` 3.6 ②），8000 字节有 30 倍余量。

- `STDERR_TAIL_LIMIT = 2_000` **字符**保持不变（对外可见的尾巴长度、`forError()` 输出形状都不变）。
- 新增 `STDERR_RAW_LIMIT = 8_000` **字节**：原始字节只留最后 8KB。算术：GBK 2B/字 ⇒ ≈4000 字；UTF-8 汉字 3B ⇒ ≈2700 字；ASCII 1B ⇒ 8192 字 —— 三种都 ≥ 2000 ✓，所以"先按字节截、再按字符截"**不比现在少给**。
- 截断时**丢掉开头那条不完整的行**（截到第一个 `0x0A` 为止）：否则第一行会是"半个汉字"解出来的假乱码，比没有更误导。

### 4.3 明确不做

1. **不改 spawn 命令**（不加 `cmd /c chcp 65001 &`）：第三方命令，转义不可控（依据 8）。
2. **不做编码启发式猜测**（按字节频率 / 常见词打分）：两个候选 + `fatal` 检测已经够准；猜只会制造"看起来对了其实错了"的更坏情况。
3. **不保留原始字节副本给人看**：解码在产生点（对齐 `C95` ⑦ 的"洗在产生点"）⇒ `/mcp` 面板显示的是解码后的文本，**原始字节不留**。这是**已知代价**，写在这里而不是当 bug。

### 4.4 风险与不倒退的判据

- **不倒退**：编码既不是 UTF-8 也不是 GBK 时（Shift-JIS / Big5 / 二进制垃圾），落回第 3 步宽松 UTF-8 ⇒ **与今天的行为一模一样**，不会更糟。
- **性能**：失败路径上一次解 ~几十行 / 8KB，可忽略。
- **`gbk` 不一定有**：无 full-ICU 的环境第 2 步跳过 —— 那种环境下本项等于"不做变化"，需要如实写在收尾记录里。

## 五、验收（怎么算做完）

| # | 判据 |
|---|---|
| 1 | **纯函数单测**（住 `lib/process-output/index.test.ts`，与实现同目录 —— `AGENTS.md` 6.5）：① GBK 四字节 ⇒ `异步` ② UTF-8 中文原样 ③ **混行**（一行 GBK + 一行 UTF-8）⇒ 两行都对 ④ 两种都不是 ⇒ 不空、不抛（`�` 可接受）⑤ 尾巴超 8KB ⇒ 头部不完整行被丢 ⑥ 空 stderr ⇒ `""` ⑦ 构造 `gbk` 抛错时能回退（打桩） |
| 2 | **夹具用例**：新增 `lib/mcp/manager/stdio/fixture-gbk-stderr.mjs` —— 往 stderr 写一行 GBK「异步」+ 一行 UTF-8，然后让 `initialize` 报错退出；断言 `lastError` 里**同时**有「异步」和那行 UTF-8。**⚠️ 修之前必红**（红输出要留，对齐 `C95` ④ 的纪律：红 → 修 → 绿） |
| 3 | **真机**：`mcp.json` 里一台 server 的 `command` 改成不存在的命令（= `C95` 3.6 ③ 的复现路径）⇒ 第三段可读，不再是整段乱码；验完配置回原字节 |
| 4 | 闸门：`tsc --noEmit` 0 · `eslint` 0 · `prettier --check` 0 · 全量单测绿 · `check-plan` 0 · 红线（`lib/agent/index.ts`）零改动 |
| 5 | 收尾：本文件补记终态 + `PLAN.md` 池子改 `已交付`（ID 保留）+ W50 过程日志带 hash |

## 六、⚠️ 缺什么才能定案 / 开工

1. ~~4.2 的三条待拍板~~ —— **已拍（2026-12-11）**：①甲 解码函数住 `lib/process-output/` · ②甲 逐行 · ③ 原始字节 8000。**本项至此定案，可以开工**（开工动作 = 池子改 `进行中` + 从 `main` 拉 `feat/c101-stderr-encoding`）。
2. **无其它阻塞**：单测、GBK 夹具、真机复现三样都在本机能力范围内 —— 这也是它排在 `C100` 前面的原因（`C100` 已因平台范围延后，见 `c95-mcp-hardening.md` 3.3）。
3. **唯一的环境假设**：`TextDecoder("gbk")` 需要 Node 带 full-ICU（本机实测 `icu_small=false` / ICU 77.1）。无 ICU 的环境要能**优雅降级**（4.2③ 第 2 步跳过），验收 #1 的第 ⑦ 条就是为它写的。
