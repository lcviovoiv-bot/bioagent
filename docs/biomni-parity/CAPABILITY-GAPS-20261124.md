# 结果区与协作能力：代码级盘点（2026-11-24，构建 f5463530）

只读盘点，未改任何代码。仓库 `E:/tmp/biomni-release` HEAD=`9895afbf`。

## 结论汇总

| 报告指控 | 代码层结论 | 证据 |
|---|---|---|
| 结果菜单缺「从文件定位计算步骤」 | **零实现** | `TaskDock.tsx:890-925` 菜单只有两项；`run-results.ts` 无 `stepId`/`producedBy`/`sourcePath` 之外的步骤关联字段；i18n 无「溯源/定位步骤」文案 |
| 结果菜单缺「单独导出执行笔记本」 | **零实现** | `src/app/api/**` 全仓 grep `ipynb\|notebook` 为 0；i18n 无「笔记本」文案；`PipelinesView.tsx` 里出现的 notebook 是技能说明文本，不是导出功能 |
| 逐文件分享 | **未实现** | `src/app/api/share/route.ts` 与 `[token]/route.ts` 只接 `conversationId`（2 处），无 `fileId` 粒度 |
| 双账号邀请与撤销 | **项目级未实现；组织级已实现** | `prisma/schema.prisma` 有 `OrganizationMember`(48) / `OrganizationInvitation`(63) / `ShareLink`(1263)，**没有** `ProjectMember`；`src/app/api/projects/**` 下无 member/invite 路由；组织级路由齐全：`/api/organizations/[id]/invitations`、`/invitations/[invitationId]`、`/invitations/accept`、`/invitations/lookup` |
| 跨项目移动 | **未实现** | `src/app/api/**` 与 `src/lib/**` 无 `moveToProject` / `transferProject`；grep 命中项全部来自 `skills-content-captured.ts` 的技能说明正文，不是代码 |
| 技能挂载后顶部不显示技能标签 | **前端缺陷** | 2026-11-24 16:02 实测：`clinical-trial-design-simulation` 挂载成功（提交按钮可用、A1 生成内容生效、产物落库），但 `topbarSkill` 为 `undefined`，标签栏没渲染 chip。不影响执行，影响可见性 |

## 结果区菜单的实际能力（实测 + 代码双证）

`verify27s.js` 抓到的菜单项：`全部打包下载（1 个文件）`、`复制文件清单`。
代码 `TaskDock.tsx` 的 `role="menu"` 内只有两个 `role="menuitem"`，分别调 `downloadZip()`、`copyList()`。

即结果区当前能做的只有：打包下载、复制清单、单件 `<a download>` 下载、预览。没有步骤溯源，没有 notebook 导出。

## 需要澄清的措辞差异

报告写「仍缺完整验收」，容易被理解为「功能在、只是没验」。实际盘点结果是：
- 逐文件分享、跨项目移动、项目级邀请：**代码不存在**
- 结果区两项：**代码不存在**

组织级邀请/撤销是真实存在的，所以「双账号邀请与撤销」若要验收，应指向**组织维度**而非项目维度，且需要第二个真实账号（本次未执行，缺凭据）。

## 未执行的部分

- 双账号实测：缺第二个账号凭据，未做。
- 组织级邀请的端到端（发邀请→接受→撤销）：API 存在但未实跑，需要两个账号 + 邮件/链接通道。
