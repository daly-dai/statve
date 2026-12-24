// ============================================================
// SessionManager —— 会话目录级操作（Phase 2 多会话）
// ============================================================
//
// 布局（唯一一处拼法在 `lib/session/paths`）：
//   <根>/<工作空间键>/<会话目录>/session.jsonl
//                                  /trace.<runId>.jsonl
//
// 本模块管「会话本身」：list / create / rename / delete / locate。
// 对话读写不在这里——那是 JsonlSessionStore 的事（每请求新建）。
//
// 为什么方法都自己扫目录、不留内存索引（2026-11-11）：
//   索引会与磁盘漂移（删了目录索引还在 / 手工放进来的会话查不到），而这里
//   一次 readdir 的量级是「几十个项目 × 几十个会话」，代价远小于"两个真相"。
//
// 为什么列表要扫**所有**项目目录：会话不再有"当前工作区"这个概念 ——
//   侧栏是按工作空间分组的全量列表，所以 `list()` 天然是全局的。
// ============================================================

import {
  readFile,
  readdir,
  rename as renameFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type { SessionEntry } from "../../types";
import { DEFAULT_SESSION_TITLE } from "../../types";
import { config } from "../../config";
import { firstMessageTitle } from "../../session-title";
import { JsonlSessionStore } from "../store";
import {
  forgetSessionReadCache,
  hasAnyMessage,
  readSessionHeader,
  readSessionSummary,
} from "../read";
import {
  encodeSegment,
  isValidSessionId,
  projectDir,
  sessionDir,
  sessionLogPathIn,
} from "../paths";

/**
 * 新会话的默认标题（2026-11-17 用户定）。
 * 用户发出第一条消息后由 `adoptFirstMessageAsTitle` 换成那句话；
 * 所以这个字符串同时是"默认名"，也是"还可以被自动改名"的判据。
 * ⚠️ 定义在 `lib/types.ts`（协议层，前端也要用它判断"这是不是新会话"）。
 */
export { DEFAULT_SESSION_TITLE };

export type SessionSummary = {
  id: string;
  title?: string;
  /** 文件最后修改时间（毫秒），用作「最近活跃」排序与展示 */
  updatedAt: number;
  /** 首条用户消息的文本（截断），列表里给个上下文提示 */
  preview?: string;
  /** 会话所属工作空间的 canonical 路径（来自会话头），分组就靠它 */
  cwd: string;
};

/** 一个会话在磁盘上的三样东西：目录、主日志、工作空间路径 */
export type SessionLocation = {
  dir: string;
  logPath: string;
  cwd: string;
};

export class SessionManager {
  /** 会话根（`config.paths.sessions`），下面一层是工作空间键、再一层是会话目录 */
  constructor(private readonly root: string) {}

  /** 扫全部分组列出所有会话，按最近活跃倒序 */
  async list(): Promise<SessionSummary[]> {
    const summaries: SessionSummary[] = [];

    for (const found of await scanSessions(this.root)) {
      const summary = await readSessionSummary(found.logPath);
      // 坏会话跳过，不挂掉整个列表（半创建的目录 / 手工放进去的垃圾）
      if (summary) summaries.push(summary);
    }

    return summaries.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 新建空会话：先写临时目录再整体改名；title 不传就用默认名；返回生成的 id */
  async create(input: { cwd: string; title?: string }): Promise<string> {
    const id = generateSessionId();
    const targetDir = sessionDir(this.root, input.cwd, id);
    // 临时目录与目标同在「项目目录」下 ⇒ rename 是同一文件系统内的原子操作。
    // 为什么要原子：半创建的会话目录 = 列表里一条打不开的会话（有目录、没头）。
    const tempDir = join(
      projectDir(this.root, input.cwd),
      `.tmp-${encodeSegment(id)}-${Math.random().toString(36).slice(2, 8)}`,
    );

    // 复用 JsonlSessionStore 写头：文件不存在时 loadOrCreate 会建目录 + 写头。
    // 实例用完即弃（没有消息可读），这只是「借它的写头逻辑」。
    new JsonlSessionStore({
      filePath: sessionLogPathIn(tempDir),
      cwd: input.cwd,
      sessionId: id,
      // 2026-11-17 用户定：新会话就叫「新会话」，等第一条消息发出去再改成那句话
      title: input.title?.trim() || DEFAULT_SESSION_TITLE,
    });

    await renameFile(tempDir, targetDir);
    return id;
  }

  /** 重命名：只改文件第一行（头）的 title，其余行不动 */
  async rename(id: string, title: string): Promise<void> {
    const location = await this.locate(id);
    if (!location) throw new Error(`会话不存在：${id}`);

    const raw = await readFile(location.logPath, "utf8");
    const lines = raw.split("\n");
    if (!lines[0]?.trim()) {
      throw new Error(`会话文件为空：${id}`);
    }
    const header = JSON.parse(lines[0]) as SessionEntry;
    if (header.type !== "session") {
      throw new Error(`会话文件头损坏：${id}`);
    }
    // title 为空串 = 清除显示名，回退用 preview/id
    lines[0] = JSON.stringify(
      title.trim()
        ? { ...header, title: title.trim() }
        : { ...header, title: undefined },
    );

    await writeLinesAtomically(location.logPath, lines);
  }

  /**
   * 把「用户说的第一句话」变成标题（2026-11-17 用户定）。
   *
   * 新会话默认叫「新会话」；用户发出第一条消息之后，标题换成那句话——
   * 侧栏就不用再看到一片「新会话」。
   *
   * 三个条件全满足才改，缺一不可（改错了就是把用户起过的名字盖掉）：
   *   ① 会话里**还没有任何消息**（这是第一条）；
   *   ② 头里的 title 为空，或仍是默认的「新会话」（用户手动改过名 ⇒ 不动）；
   *   ③ 替进来的文本非空。
   *
   * 返回 `true` = 改了。**不抛业务错误**（找不到会话 / 文件坏了就返回 false）：
   * 它挂在发消息的路径上，标题改不动不该让这次对话失败。
   */
  async adoptFirstMessageAsTitle(id: string, text: string): Promise<boolean> {
    const title = firstMessageTitle(text);
    if (!title) return false;

    try {
      const location = await this.locate(id);
      if (!location) return false;

      // ① 已经有消息了 ⇒ 这不是"第一句话"。只扫到第一条消息就停，不读全文件
      if (await hasAnyMessage(location.logPath)) return false;

      const header = await readSessionHeader(location.logPath);
      if (!header) return false;
      // ② 用户起过名字 ⇒ 不动
      const current = header.title?.trim();
      if (current && current !== DEFAULT_SESSION_TITLE) return false;

      const lines = (await readFile(location.logPath, "utf8")).split("\n");
      if (!lines[0]?.trim()) return false;
      lines[0] = JSON.stringify({ ...header, title });
      await writeLinesAtomically(location.logPath, lines);
      forgetSessionReadCache(location.logPath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * B15：把模型起的短标题写进文件头 —— **只当当前 title 还等于首句兜底时**。
   *
   * 资格判据沿用「标题里存的就是那个值」，所以：
   *   · 用户手动改过名 ⇒ header.title !== 兜底 ⇒ 返回 false，人的名字永远赢；
   *   · 会话不存在 / 文件坏 / 新标题为空 ⇒ false，不抛业务错误（挂在 run 收尾路径上）。
   * 调用时机由 route 保证：首轮成功、run 还活跃（改名 / 下一轮都进不来）→ 无并发对手。
   */
  async applyGeneratedTitle(
    id: string,
    title: string,
    firstUserMessage: string,
  ): Promise<boolean> {
    const next = firstMessageTitle(title);
    const expected = firstMessageTitle(firstUserMessage);
    if (!next || !expected) return false;
    try {
      const location = await this.locate(id);
      if (!location) return false;
      const header = await readSessionHeader(location.logPath);
      if (!header) return false;
      if (header.title?.trim() !== expected) return false;

      const lines = (await readFile(location.logPath, "utf8")).split("\n");
      if (!lines[0]?.trim()) return false;
      lines[0] = JSON.stringify({ ...header, title: next });
      await writeLinesAtomically(location.logPath, lines);
      forgetSessionReadCache(location.logPath);
      return true;
    } catch {
      return false;
    }
  }

  /** 删除整个会话目录（含全部轨迹）。会话层不再需要知道轨迹布局：目录就是边界 */
  async delete(id: string): Promise<void> {
    const location = await this.locate(id);
    if (!location) throw new Error(`会话不存在：${id}`);
    // force: 目录已空/只剩轨迹也能删干净；recursive: 轨迹与日志一起走
    await rm(location.dir, { recursive: true, force: true });
    forgetSessionReadCache(location.logPath);
  }

  /**
   * 删除**某个工作空间下的全部会话**（删工作空间的连带动作）。
   *
   * 为什么要有它（2026-11-11 用户定："所有会话必须有对应的工作空间，粗暴一点"）：
   * 删工作空间必须是"记录 + 它名下的会话一起走"—— 否则删完的记录会被下一次
   * bootstrap 又补回来（盘上还有会话的 cwd），删了等于没删。
   *
   * 返回删掉的会话数（界面要用它说"共删除 N 个会话"）。
   */
  async deleteSessionsWithCwd(cwd: string): Promise<number> {
    let deleted = 0;

    for (const found of await scanSessions(this.root)) {
      const location = await readLocation(found);
      if (!location || location.cwd !== cwd) continue;
      await rm(location.dir, { recursive: true, force: true });
      forgetSessionReadCache(location.logPath);
      deleted += 1;
    }

    return deleted;
  }

  /**
   * 只在「一条对话消息都没有」时删除。
   * 返回 `true` = 真删了；`false` = 里面已经有内容，**一个字节不动**。
   *
   * 什么时候用（2026-11-17 用户定）：「新增工作空间会自动开一条会话」，
   * 用户**切换走**的那一刻，如果这条会话还是空的，就把它删掉 ——
   * 侧栏不留一条"没人说过话"的会话。
   *
   * 为什么服务端要再判一次（客户端明明知道当前会话是不是空的）：客户端的视图可能
   * 是**过期的**（会话还没加载完 / 另一个标签页刚在里面说过话），而删除不可逆 ——
   * 所以判据以**磁盘**为准，这就是"fail-closed"（拿不准就不删）。
   */
  async deleteIfEmpty(id: string): Promise<boolean> {
    const location = await this.locate(id);
    if (!location) throw new Error(`会话不存在：${id}`);
    // 有内容 ⇒ 一个字节不动（这是本方法存在的全部意义）
    try {
      if (await hasAnyMessage(location.logPath)) return false;
    } catch {
      return false; // 读坏 = 拿不准 = 不删（fail-closed）
    }
    await this.delete(id);
    return true;
  }

  /**
   * 按 id 找会话（扫所有项目目录，拿目录名与 `encodeSegment(id)` 比）。
   * 为什么用编码比而不是读头里的 id：编码是**单射**的，比一次字符串就知道
   * 是不是同一个会话；读头则要为每个候选都开文件。
   */
  async locate(id: string): Promise<SessionLocation | undefined> {
    const dirName = encodeSegment(id);

    for (const found of await scanSessions(this.root)) {
      if (found.dirName !== dirName) continue;
      return readLocation(found);
    }
    return undefined;
  }
}

// ------------------------------------------------------------
// 生产环境的单例
// ------------------------------------------------------------
/**
 * 会话根来自 `config.paths.sessions`（唯一配置入口）。
 * 为什么放这里而不是每个路由各 new 一个：根只有一个，"会话在哪"的答案也只该
 * 有一份；测试要换根时直接 `new SessionManager(临时目录)`，不碰这个单例。
 * ⚠️ 必须写在 class 之后：class 声明有 TDZ（暂时性死区），写在前面会 ReferenceError。
 */
export const sessionManager = new SessionManager(config.paths.sessions);

// ------------------------------------------------------------
// 模块级纯函数
// ------------------------------------------------------------

/** 会话 id 合法性：只允许字母/数字/下划线/连字符。
 *  为什么必须校验：id 会拼进文件路径，不校验就能用 `../../x` 越界读写
 *  ——这是 tools.ts 路径沙箱（resolveInsideWorkspace）的精神在会话层的补课。 */
export { isValidSessionId };

export function generateSessionId(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const random = Math.random().toString(36).slice(2, 8);
  return `s_${stamp}_${random}`;
}

/** 扫出来的一层：会话目录 + 目录名（比 id 用） */
type FoundSession = {
  dir: string;
  dirName: string;
  logPath: string;
};

/** 会话根 → 所有「看起来像会话目录」的位置。读不到目录就返回空（还没建过会话） */
async function scanSessions(root: string): Promise<FoundSession[]> {
  const found: FoundSession[] = [];

  for (const projectPath of await listProjectDirs(root)) {
    const entries = await readdir(projectPath, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      // `.tmp-*` 是 create() 中途的临时目录：它不是会话，别列也别匹配
      if (!entry.isDirectory() || entry.name.startsWith(".tmp-")) continue;
      found.push({
        dir: join(projectPath, entry.name),
        dirName: entry.name,
        logPath: sessionLogPathIn(join(projectPath, entry.name)),
      });
    }
  }

  return found;
}

async function listProjectDirs(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name));
}

/** 读会话头拿工作空间路径；头坏了就没有「地点」可言，返回 undefined 让调用方跳过 */
async function readLocation(
  found: FoundSession,
): Promise<SessionLocation | undefined> {
  const header = await readSessionHeader(found.logPath);
  if (!header) return undefined;
  return { dir: found.dir, logPath: found.logPath, cwd: header.cwd };
}

/**
 * 原子替换整个会话文件：先写同目录 `.tmp`，再 rename 覆盖。
 *
 * 为什么必须原子：写回是「全量读 → 改首行 → **全量写回**」，实测最大会话 124KB。
 * 直接 writeFile 到目标路径时，若进程在写回中途被杀——**dev server 随改代码反复
 * 重启，这个窗口天天出现**——文件会被截断成半截 JSON，会话永久损坏。同目录内的
 * rename 在同一文件系统上是原子的：任何时刻崩溃，要么看到完整旧内容、要么看到
 * 完整新内容，最坏只留一个 `.tmp` 残骸。
 */
async function writeLinesAtomically(
  logPath: string,
  lines: string[],
): Promise<void> {
  const tmpPath = `${logPath}.tmp`;
  await writeFile(tmpPath, lines.join("\n"), "utf8");
  await renameFile(tmpPath, logPath);
}
