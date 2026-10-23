# WorkBuddy-2 / WB-ADMIN-09R：后台消费字段守卫父子修正

2026-10-23 / V3.3。46号独立复审退修，取代本owner此前新包；未收到申领回执不记running。

base `5c4d0f7d59f178791597d2cecb071e7bf3b912df`；原PR #228，分支 `workbuddy/bioagent-admin-data-20261023`。

1. 暂停V3.1浏览器子分支写入；先在父228head5c4d0f7d59f178791597d2cecb071e7bf3b912df修guard，再将精确父补丁同步至子235headaaff016baff4d5f0ace137db5740e8735a246c2d，交两个完整SHA。不能把235新功能塞回父。

2. 验证所有实际消费字段：total为合法有限非负整数；notice/source/description/generatedAt等文本按DTO校验；series逐项形状与数值有限性；metrics拒绝NaN/Infinity。保留null日额度与缺window未知语义。

3. 合成反例：total={}、notice={}目前通过guard，实际React子节点会抛错；series=[null]亦通过。不要再用total字符串会调用缺失toLocaleString作证明，字符串本身有该方法。负例覆盖缺失/primitive/object/array。

4. 子235保持8字段安全投影；与当前main实际API联调，不采用候选继承旧raw manifest路由。guard通过之后再补真实浏览器导航/撤权/详情/390宽证据；SSR不计交互。

## 独占文件

- `src/components/admin/admin-console.tsx`
- `tests/admin-metric-window.test.tsx`
- `src/components/admin/reference-console.tsx`
- `tests/reference-console.test.tsx`
- `docs/biomni-rebuild/evidence/review-v30-20261023/workbuddy-2/`

先回执worktree绝对路径/完整base/文件锁。你不是独自在仓库，不覆盖他人；一身份只写一包。不自动下载依赖/运行时/浏览器，不操作生产/HPC/资金/付费模型。Prisma必须私有，临时DB保留sentinel。适用本地检查通过可自动push，所有提交加[skip ci]，回执完整SHA/命令/退出码/未验项；合main由主控串行自动处理。不得自行修改15/42台账；缺共享文件权限报告主控，不越锁。
