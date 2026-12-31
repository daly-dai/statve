"use client";

// ============================================================
// useNewSkillSession —— 「＋ 手动创建技能」的接线（C80 ⑩，2026-12-07）
// ============================================================
// 用户拍的是 A 方案：**不自己写表单**，而是开一条新会话、把一句**带着目标目录的
// 引导语**预填进输入框，让 `skill-creator` 带着走它的工作流（它本来就会先问"要做什么"）。
//
// 四步：丢掉当前的空会话 → 切回"对话"视图 → 建一条新会话 → 往**那个新 id** 写草稿。
//
// 为什么是 hook 而不是页面里几行（`AGENTS.md` 11.9 的分界）：
//   · 页面有 `max-lines: 500` 的硬限，这段要碰四个页面能力，没地方放；
//   · 它不是纯函数 —— 全是副作用调用，没有数据变换。
//   （唯一能单测的部分 `skillCreatorPrefill` 抽成了纯函数，见同目录 index.test.ts）
// 为什么草稿要**按 id 写**（`seedDraft` 而不是普通写入）：`create()` 之后
//   `currentId` 还没变（React 状态更新是异步的），按"当前会话"写会写进**上一条**。
// ============================================================

import { useCallback } from "react";
import type { GroupableSession, SessionGroup } from "../session-groups";

/**
 * 手动建技能时，新会话挂在哪个工作空间。
 *
 * 判据：**当前选中的会话属于哪个工作空间**，新会话就挂哪个。用户正在看 A 的会话、
 * 点「手动创建技能」，新会话却出现在 B —— 根因就是调用方曾拿 `groups[0]` 当"当前"，
 * 而第一组只是"工作空间记录最近改过的那个"（2026-12-24 用户报的 bug）。
 *
 * 只有**没有当前会话可归属**时（一条会话都没有 / 列表还没回来）才回退到第一组；
 * 一个工作空间都没有 ⇒ 空串（hook 返回 undefined ⇒ 按钮禁用）。
 */
export function skillCreationWorkspaceId<T extends GroupableSession>(
  groups: readonly SessionGroup<T>[],
  currentId: string,
): string {
  const current = groups.find((group) =>
    group.sessions.some((session) => session.id === currentId),
  );
  return (current ?? groups[0])?.workspaceId ?? "";
}

/**
 * 预填进输入框的那一句。
 *
 * ⭐ **为什么把绝对路径写进去**（2026-12-07 用户原话：「默认生成的那句话里面包含这个地址
 * 就直接告诉 AI」）：模型**不知道**新技能该写到哪 —— 它看到的技能清单里只有名字和描述；
 * 而它的文件工具围栏根就是**会话工作空间**，不给地址它会往那里写，产出落在
 * `<工作空间>/.agents/skills/` 这种**面板看不见**的地方。
 *
 * 几个刻意的细节：
 *   · 开头是 `/skill-creator ` —— 名字边界靠空白切（`findSkillInvocations`），
 *     **必须有尾空格**，否则后面那句会粘成名字的一部分；
 *   · 路径末尾带一个分隔符（`\`）—— 模型往下拼名字时不会粘成 `skillsfoo`；
 *   · 最后一句「不要写到当前工作空间里」是**反向指路**：只给根目录时，模型仍可能
 *     因为"围栏只允许写工作空间"而退回那里。这句把它的默认行为挡住。
 *
 * ⚠️ 已知：这个根在文件工具的围栏**外面**，所以模型可能得改用 `bash` 才写得进去
 *    （`bash` 没有路径围栏，但会弹审批）。这属于"用户知情的路径"，不在这里解决 ——
 *    要么接受审批，要么另开一条只对技能根生效的白名单（见详案 ⑩ 10.6）。
 */
export function skillCreatorPrefill(skillsRoot: string): string {
  return (
    `/skill-creator 新技能请存到 ${skillsRoot}\\ 下面：` +
    "一个技能一个文件夹，里面放 SKILL.md。不要写到当前工作空间里。"
  );
}

export function useNewSkillSession(input: {
  /** 用哪个工作空间开会话（调用方取**当前选中会话所在**的那个）；空串 = 一个都没有 */
  workspaceId: string;
  /** 丢掉"建了没用"的当前会话（页面已有的那个行为） */
  discardUntouched: () => void;
  /** 切回"对话"视图 —— 新会话没有轨迹可看，停在上一个会话的轨迹里会显得没切换 */
  showChat: () => void;
  /** 建会话，返回新 id；失败返回空串（调用方那边是 `useSessions().create`） */
  create: (workspaceId: string) => Promise<string>;
  /** 给**指定会话**写草稿（此刻那个会话还不是"当前会话"） */
  seedDraft: (id: string, text: string) => void;
}): ((skillsRoot: string) => Promise<void>) | undefined {
  const { workspaceId, discardUntouched, showChat, create, seedDraft } = input;

  const start = useCallback(
    async (skillsRoot: string) => {
      // 这层判据此时恒为假（下面 `undefined` 那条已经挡住了），留着是第二道保险：
      // 将来若有别的入口绕开返回值直接用这个回调，也不会往空 id 上写草稿
      if (workspaceId === "") return;

      showChat();

      const id = await create(workspaceId);
      // 建失败（返回空串）就到此为止：不预填，免得写出一条幽灵草稿
      if (id === "") return;
      // 新会话切过去之后再丢旧的空会话（2026-12-30）：先丢的话旧当前会话会
      // 短暂从列表里消失，卡片顶部反查不到工作空间名 → 标签闪一下。
      discardUntouched();
      seedDraft(id, skillCreatorPrefill(skillsRoot));
    },
    [workspaceId, discardUntouched, showChat, create, seedDraft],
  );

  // 没有工作空间 ⇒ `undefined`：调用方把它当"这个动作不存在"（按钮 disabled）。
  // 让 hook 自己决定要不要给回调，页面就不用再写一次 `groups.length > 0 ? … : undefined`
  return workspaceId === "" ? undefined : start;
}
