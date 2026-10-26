# WB5R / WorkBuddy-5：参考库快照与执行分支门禁退修

2026-10-24，V3.7。状态只在15号登记；本包已派发，尚未收到新申领回执。完整base `1c169b02faf1ed63d18edb52eb51e2d6c22c6ea7`，目标main，分支 `workbuddy/bioagent-v35-wb5b-20261024`。原PR #263，本轮审查head `a9b8635c20c336f5cdfd87df7e8049208f804dcc`。

## 具体工作与反例

在 #263 原分支修三个已审反例，保留未验证能力的拒绝状态：

1. 计划 bindings 与 mount snapshot 按 resourceId/version/manifestSha256 严格集合全等；拒绝重复/缺失/额外/版本或hash替换，即使owner/project/run/inputHash/revision均相同也不能替换获批资源。严格解析，不靠非空长度比较。
2. 本包没有真实Linux consumer，生产批准入口对所有非空mount继续 reference_mount_adapter_unavailable。kind=verified_readonly_consumer + no-op prepare不是隔离证明；合同测试录音executor不得接到生产批准门禁。当前快照解析/重验统一只能contract_only，不从manifest.available升级为已隔离。
3. adapter按最终选中的分支拒绝：execution=a1 + plan.biomniTool 或 params.biomniTool 实际仍走native，必须遇mount就拒绝；reviewed/native全部覆盖，不能只检查传入的execution字符串。

测试要覆盖真实approve→worker拒绝链（随机本地临时DB、先设env再动态导入）、同scope版本/hash替换、重复binding、两种native字段混用、no-op consumer。不得真实mount/SSH/HPC，不改权限/模式位就声称隔离。
登记 partial/blocked 与合同测试通过是两个层次，不能为追求还原UI把后端不可用伪造成功。

## 独占文件

- `src/app/api/agent-runs/[id]/plans/[revision]/approve/route.ts`
- `src/lib/references/registry.ts`
- `src/lib/references/readonly-mount.ts`
- `services/biomni-worker/worker.ts`
- `services/biomni-worker/adapter.ts`
- `src/lib/agent/runtime/reference-mounts.ts`
- `tests/agent-runtime-reference-mounts.test.ts`
- `docs/biomni-rebuild/evidence/v35-20261023/WB5B/`
- `docs/biomni-rebuild/evidence/v37-20261024/WB5R/`

其他文件只读；越界先报主控最小复现，不改共享台账、别人源码或生产配置。你不是独自在仓库，不reset/clean、不覆盖他人提交。主控负责集成、复审和串行合main。

## 开始、交付和授权

先回执owner/包ID、绝对worktree、分支、完整base SHA和文件锁。原PR从本轮head追加，先fetch精确ref再merge main；若head已变化暂停核对，不force推。存在堆叠时列出父依赖，主控未验收的父包不能冒充已合。跨包组合须等integration_gates完成及主控重签SHA；本包范围内准备和缺陷修复可并行。

用户允许任务必要依赖，优先已装工具；记录版本和安装目录。仅WB2R可改package/lock，其余用隔离外部工具目录。禁止更新OS/Codex、系统服务、生产数据库、真实天河/SSH/真实资金/外部短信/付费模型。测试先隔离env与临时DB，再加载应用；禁止accept-data-loss与npx隐式下载。

本地验证后可push并开/更新PR；所有commit、merge标题含[skip ci]。只有WB6R按说明在已合main触发本机workflow，禁止cloud分钟消耗。不得自行merge，主控逐包精确head复审后自动合main。交付附完整SHA、文件清单、命令/退出码、负例、未验项；证据必须绑定真实内容，不能只写工作目录父head。
