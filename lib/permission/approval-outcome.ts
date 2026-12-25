// ============================================================
// 审批结果类型 —— 一个纯类型，住在 lib 是因为**两边都要用**
// ============================================================
// 消费方：
//   - `lib/toolApproval.ts`（挂起的确认 → resolve 成结果）
//   - `app/api/chat/route.ts`（弹框的返回值）
//   - `app/api/chat/_pipeline/approval`（决策纯函数）
//
// 为什么从 lib 出发而不是 app：lib 不许依赖 app（分层）。以前它住在
// `lib/permission/approval-log`，C52 删掉那个模块后，类型单独留在这里。
//
// 历史：2026-11-17（C55 补记 14）删过 `approved-session` / `approved-persist`。
// 2026-12-25（C146）用户改拍恢复**会话级**「本次会话允许」，但缩成
// `approved-for-session` 一档（一直允许 / 持久记忆仍不做）；落盘由 approve 路由的
// 会话 settings 写入负责，这里只表达用户点了哪一档。

/**
 * 用户在弹框里的选择：允许这一次 / 本次会话允许（C146）/ 拒绝 / 超时（超时按拒绝处理）。
 * `approved-for-session` 只在服务端成功把工具名写进会话 settings 之后才 resolve。
 */
export type ApprovalOutcome =
  "approved" | "approved-for-session" | "denied" | "timeout";
