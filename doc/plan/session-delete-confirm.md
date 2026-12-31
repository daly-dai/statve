# C166 · 删除会话改用二次确认弹框 + 失败走 message

> 状态见 `PLAN.md`（状态 = 那一行住在哪一节，这里不写）。
> 依据：2026-12-31 Owner 反馈；代码实读（2026-12-31）；原型 `workspace/prototype-session-delete-confirm.html`（用户确认使用现成 Modal / message）。

## 一、需求

2026-12-31 Owner 原话：

> 删除会话报错 帮我看看咋回事 EPERM: operation not permitted, unlink '...session.jsonl.tmp'
> 还有就是 删除会话的时候 应该出现二次确认弹框 我们已经封装了
> 报错的时候也应该使用 message 而不是把错误展示在左侧顶部

范围：**只做 UI 整改**（文件权限根因由另一个会话处理）。

## 二、依据 / 现状

- 现状删除会话是**行内确认条**：`app/components/session-list/session-row.tsx` 在点 `⋯ → 删除` 后把那一行原地替换成红字确认条；确认后由 `SessionList` 调页面传入的 `onDelete`。
- 现状错误提示：`useSessions` 把 rename / remove 的异常写进 `run-store` 的 `sessionActionError`，`SessionList` 在侧栏列表顶部渲染一条带关闭按钮的红边提示条。
- 现成组件：`app/components/ui/modal`（`size="confirm"` 的居中确认弹框，含遮罩、Esc、Tab 圈定、默认聚焦 `initialFocusRef`）、`app/components/ui/message`（顶部居中的 `message.error`，全局 `MessageHost` 已挂在 `app/layout.tsx`）、`app/components/ui/button`。
- 历史决策：`doc/plan/ui-design.md` 曾记录「删除确认从居中弹框改行内确认条」；本次按 Owner 2026-12-31 的反馈**反转为居中确认弹框**（不改写历史原文，以本项为准）。

## 三、详细设计

1. **删除确认改回居中弹框**（`SessionList`）：
   - `⋯ → 删除` 只设置 `pendingDelete`，不直接删除。
   - 用现成 `Modal`，`size="confirm"`，标题 `删除会话「<标题>」？`，正文说明「删除后不可恢复。该会话的全部消息与轨迹会一起删除。」。
   - 底部 `取消`（默认聚焦 + `initialFocusRef`，回车不误删）与 `删除`（`Button variant="primary" danger`）。
   - Esc / 点遮罩 / 点 ✕ 都只关闭弹框，不删除。
   - `SessionRow` 不再持有行内确认态（去掉 `confirmingDelete` / `onConfirmDelete` / `onCancelDelete` 与行内确认条 DOM / CSS）。
2. **失败提示走 `message.error`**（`useSessions`）：
   - `remove` 失败：`message.error("删除会话失败：" + e.message)`，保留 `console.warn` 便于排查。
   - `rename` 失败：`message.error("重命名失败：" + e.message)`（同一个旧错误条承载两种错误，去掉条后必须一起迁走）。
   - 删除 `run-store` 的 `sessionActionError` 状态与 `set/clearSessionActionError`，移除 `SessionList` 顶部的错误条及 `.actionError*` CSS。
3. **不新增样式 token / 不新造组件**：弹框样式复用 `ui/modal`、正文/底栏沿用已有确认弹框的排版，`message` 复用现有全局队列；不新增图标。
4. **测试 seam**：`use-sessions` 测试 mock `ui/message`，钉住「remove / rename 失败 → 调用 `message.error` 且本地列表不被改动」；`run-store` 测试移除 `sessionActionError` 初始化字段。
5. **不做**：不改服务端删除语义、不改 `lib/session/manager` 的原子写、不改文件权限/完整性标签（另一会话负责）；不把工作空间删除的确认条一起改（本次只针对会话删除）。

## 四、验收

- [x] 点会话行 `⋯ → 删除` 出现居中确认弹框；默认焦点在「取消」；Esc / 遮罩 / ✕ 只关闭不删除。
- [x] 点弹框「删除」才发 `DELETE /api/sessions?id=...`；成功后列表刷新、当前会话逻辑不变。
- [x] 删除失败时顶部居中显示 `message.error("删除会话失败：...")`，侧栏顶部不再出现错误条。
- [x] 重命名失败同样走 `message.error`，不留在侧栏顶部。
- [x] `node node_modules/typescript/bin/tsc --noEmit` 通过。
- [x] 相关单测：`app/lib/use-sessions/index.test.tsx` + `app/lib/run-store/index.test.ts` 共 14 passed / 0 failed。
- [x] `node node_modules/eslint/bin/eslint.js` 对改动文件通过。
- [ ] 真机浏览器点一遍（需要重启未被沙箱降级的 dev server 后由用户确认；截图自测默认不做）。

## 五、实施记录与终态（2026-12-31）

- **改了什么**：
  - `app/components/session-list/index.tsx`：接入 `Modal` / `Button`，居中确认弹框 + 默认聚焦取消；移除 `sessionActionError` 错误条。
  - `app/components/session-list/session-row.tsx`：删除行内确认态（`confirmingDelete` / `onConfirmDelete` / `onCancelDelete` 与相关 DOM）。
  - `app/components/session-list/session-list.module.css`：删 `.actionError*` / `.sessionConfirm` / `.confirmText` / `.confirmActions`；加 `.confirmCopy` / `.confirmFooter`。
  - `app/lib/use-sessions/index.ts`：rename / remove 失败改调 `message.error`。
  - `app/lib/run-store/index.ts` + `index.test.ts`：删除 `sessionActionError` 状态与方法。
  - `app/lib/use-sessions/index.test.tsx`：新增两条失败提示单测。
- **测了什么**：`tsc --noEmit` exit 0；`vitest run app/lib/use-sessions/index.test.tsx app/lib/run-store/index.test.ts` → 14 passed / 0 failed；三个改动源码文件 ESLint exit 0。
- **终态**：
  - 删除会话二次确认弹框：**完成**。
  - 删除/重命名失败改用 `message.error`、移除侧栏顶部错误条：**完成**。
  - 真机浏览器验收：**待用户重启 dev server 后确认**；其余代码与单测已完成。
  - 文件权限 / EPERM 根因：**明确不做**（另一会话处理，不属于本项）。
- **原型**：`workspace/prototype-session-delete-confirm.html`（改前 vs 改后并排，用户已确认用现成组件）。
