# WorkBuddy-2 / WB-ADMIN-10R：父子守卫补齐及撤销参考库接口回退

2026-10-23 / V3.4。assigned_awaiting_ack，不因任务发布记为running。

第一阶段base `5c4d0f7d59f178791597d2cecb071e7bf3b912df`；分支 `workbuddy/bioagent-admin-data-20261023`；原/关联PR #228。本轮交付 #242 head `115cb35f4b729c1f7d56bca010137bcea4ae50d5` 已登记待复审，不能替代本包前置。WB3代码修正目标main，证据243保持纯文档；WB1/2子PR保留现有堆叠base直到主控放行。

## 任务与验收

1. 父228仍为5c4d0f7d，先完成46号缺口：校验total有限非负整数、notice/source/description/generatedAt等消费文本、series逐项结构与有限值、metrics NaN/Infinity；保留null额度和缺window未知。total={}、notice={}、series=[null]必须拒绝。

2. 主控裁定242越界route不是可接受的新安全修复：main早已合224的projectReferenceManifest+referenceErrorStatus，242重新回传error.message会回退路径脱敏/状态映射。该API文件仅授权恢复当前main既有实现/消除242反向差异，禁止新增API功能或修改registry。

3. 先父228精确补丁，再同步子235 aaff016b；检查点主控复审通过后才更新242 115cb35f并以main安全endpoint重做联调。三个PR串行处理，不把子功能塞父、不整目录merge旧分支。若恢复API差异需rebase，保留用户改动且先给最小冲突清单。

4. 已有浏览器证据保留为历史；新增证据绑定新父/子/242三个完整SHA，覆盖8字段详情、版本/hash、稳定400/404/409/503、403清空、乱序/切路由和390宽。只模拟API的场景明确标mock，不将其等同真实后端。

## 独占文件

- `src/components/admin/admin-console.tsx`
- `tests/admin-metric-window.test.tsx`
- `src/components/admin/reference-console.tsx`
- `tests/reference-console.test.tsx`
- `src/app/api/ops/references/[resourceId]/route.ts`
- `docs/biomni-rebuild/evidence/v31-repair-20261023/workbuddy-2/`

## 执行规则

先回执owner/task/绝对worktree路径/完整base SHA/分支/文件锁。你不是独自在仓库，不reset/clean覆盖他人，不强推他人提交。一个身份同时只写一阶段；跨PR按任务书检查点串行，不能把互不相关修正混一个PR。已交付head冻结，开始修正时明确patch-start；不得追逐远端latest。

只用已安装工具，不自动下载依赖、字体、浏览器、运行时。遵守仓库AGENTS及相关Next文档；不改生产数据库/HPC/真实资金/付费模型。Prisma生成目录私有，临时DATABASE_URL先于动态import绑定，保留sentinel哈希与目录对照。

本地实际运行适用检查后可自动push本人任务分支，提交信息含[skip ci]；合main由主控精确复审/组合通过后串行自动处理，不需再次申请用户确认。不冒充云端CI通过，不把SSR/mock/合成数据视为真实浏览器/科学/生产验收。交付完整head、文件清单、命令/退出码、原始证据及未验项。15号与42配置由主控唯一写入。

## 冻结阶段清单

- #228：`5c4d0f7d59f178791597d2cecb071e7bf3b912df`；分支 `workbuddy/bioagent-admin-data-20261023`；目标 `main`。
- #235：`aaff016baff4d5f0ace137db5740e8735a246c2d`；分支 `workbuddy/bioagent-reference-admin-ui-20261023`；目标 `workbuddy/bioagent-admin-data-20261023`。
- #242：`115cb35f4b729c1f7d56bca010137bcea4ae50d5`；分支 `workbuddy/bioagent-admin-browser-20261023`；目标 `workbuddy/bioagent-reference-admin-ui-20261023`。

每个阶段先交完整head给主控复审，获得下一阶段明确释放后才同步父补丁并回执新patch-start；原候选SHA不能被冒充成同步后的SHA。
