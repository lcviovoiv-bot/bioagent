# WB3R / WorkBuddy-3：账务caller矩阵隔离与真实契约校正

2026-10-24，V3.7。状态只在15号登记；本包已派发，尚未收到新申领回执。完整base `1c169b02faf1ed63d18edb52eb51e2d6c22c6ea7`，目标main，分支 `workbuddy/bioagent-v35-wb3b-20261024`。原PR #264，本轮审查head `46300dc71bf8dedadc38eb2acdda24dba8f19655`。

## 具体工作与反例

在 #264 原分支追加，首先只修测试隔离，未修前不得执行该测试。先设置唯一随机 DATABASE_URL，再动态导入 @prisma/client、src/lib/db、billing等DB依赖；显式 installed CLI；finally断开所有连接并清理。以预设继承 sentinel库执行，比较文件哈希+schema+内容，证明零修改。

fake必须忠实标注为 TS caller/local HTTP boundary，不是Go ledger本身。基于当前真实Go：重复 freeze 当前报错不能假装返回既有bill；重复 settle/forfeit 实际200 existing，不能一律造409。单独保留真实409的兼容负例但写明用途。模拟用户session认证拒绝，不接受任意cookie就称真实鉴权。

本包可并行完成隔离、unknown与当前Go响应合同修正；最终“响应丢失后安全恢复”交付须待 WB4R 合 main、主控给新base后组合真实Go实现复验。不要为让测试绿而把 fake 改成尚不存在的理想服务。

验收覆盖 freeze响应丢失、同job重试/对账、不同owner/金额冲突、cancel确认/unknown、无mirror不能释放、control启用本地wallet不变、关闭control旧local分支可用。禁止双权威补余额、猜测远端成功或将unknown置success。TS源码若无已复现缺陷可零改；Go文件本包只读。

## 独占文件

- `tests/go-authoritative-caller-matrix.test.ts`
- `src/lib/billing/plan-confirm-freeze.ts`
- `src/lib/agent/runtime/billing.ts`
- `src/lib/payments/control-credit.ts`
- `docs/biomni-rebuild/evidence/v37-20261024/WB3R/`

其他文件只读；越界先报主控最小复现，不改共享台账、别人源码或生产配置。你不是独自在仓库，不reset/clean、不覆盖他人提交。主控负责集成、复审和串行合main。

## 开始、交付和授权

先回执owner/包ID、绝对worktree、分支、完整base SHA和文件锁。原PR从本轮head追加，先fetch精确ref再merge main；若head已变化暂停核对，不force推。存在堆叠时列出父依赖，主控未验收的父包不能冒充已合。跨包组合须等integration_gates完成及主控重签SHA；本包范围内准备和缺陷修复可并行。

用户允许任务必要依赖，优先已装工具；记录版本和安装目录。仅WB2R可改package/lock，其余用隔离外部工具目录。禁止更新OS/Codex、系统服务、生产数据库、真实天河/SSH/真实资金/外部短信/付费模型。测试先隔离env与临时DB，再加载应用；禁止accept-data-loss与npx隐式下载。

本地验证后可push并开/更新PR；所有commit、merge标题含[skip ci]。只有WB6R按说明在已合main触发本机workflow，禁止cloud分钟消耗。不得自行merge，主控逐包精确head复审后自动合main。交付附完整SHA、文件清单、命令/退出码、负例、未验项；证据必须绑定真实内容，不能只写工作目录父head。
