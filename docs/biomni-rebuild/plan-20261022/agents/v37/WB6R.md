# WB6R / WorkBuddy-6：本机CI完整覆盖与集成head门禁

2026-10-24，V3.7。状态只在15号登记；本包已派发，尚未收到新申领回执。完整base `1c169b02faf1ed63d18edb52eb51e2d6c22c6ea7`，目标main，分支 `workbuddy/bioagent-v37-wb6r-20261024`。新建PR，不向旧包叠层。

## 具体工作与反例

#237已合main，run39938668925确为pull_request事件、仅ci的catalog-drift和settle-and-figures两个job绿；其他工作流及本批新增测试的集成head证据尚缺。你负责补覆盖，不重装runner/注册常驻服务、不读取runner凭据。

四workflow锁定现有 [self-hosted, Windows, X64]，禁止cloud fallback。加入可在main显式触发的workflow_dispatch；依旧所有提交/merge标题[skip ci]。用户同意本机CI验证，触发只用已合main，不运行任意不受信任分支。

补精确新增测试清单，至少动态澄清、notifications API+迁移、SSE lifecycle、下载pane、archive Unicode、参考库mount合同、账务caller矩阵、科学input snapshot和fake-only smoke；注意npm test默认*.test.ts遗漏tsx。每个文件在日志有实际执行证据，不因“workflow绿”假设白名单中不存在的测试已跑。纯transport smoke禁止回退真实SSH；fixture DB先隔离。

WB2R唯一拥有package/lock，所需jsdom/dev工具向WB2R申请，本包不改manifest。浏览器验收若缺依赖/环境可独立blocked，不可伪称CI已验真实UI。清理workflow重复测试步骤需保持唯一覆盖清单且有差集检测；不扩大到无关全量系统改造。

可以先并行准备workflow/覆盖守卫；真正执行存在隔离缺陷的caller/browser seed测试前必须等WB1R/2R/3R/5R修好且主控合入、重新给完整集成base；Go恢复最终证明也等WB4R。任何依赖未到，G0仍open，禁止把前序缺陷绕过去。

在一次性checkout运行四workflow对应命令并验证plan build/validator生成无漂移。计划生成器属于主控，不擅改，若失败给精确diff。集成main运行四个workflow后记录run/job/head/event、测试数量/skips与失败；发现失败退回owner，不能skip新增测试、伪造checks或把外部阻塞豁免当通过。


## 独占文件

- `.github/workflows/agent-guards.yml`
- `.github/workflows/ci.yml`
- `.github/workflows/public-brand.yml`
- `.github/workflows/sku-matrix.yml`
- `scripts/check-reviewed-ci-coverage.mjs`
- `tests/reviewed-ci-coverage.test.ts`
- `docs/biomni-rebuild/evidence/v37-20261024/WB6R/`

其他文件只读；越界先报主控最小复现，不改共享台账、别人源码或生产配置。你不是独自在仓库，不reset/clean、不覆盖他人提交。主控负责集成、复审和串行合main。

## 开始、交付和授权

先回执owner/包ID、绝对worktree、分支、完整base SHA和文件锁。原PR从本轮head追加，先fetch精确ref再merge main；若head已变化暂停核对，不force推。存在堆叠时列出父依赖，主控未验收的父包不能冒充已合。跨包组合须等integration_gates完成及主控重签SHA；本包范围内准备和缺陷修复可并行。

用户允许任务必要依赖，优先已装工具；记录版本和安装目录。仅WB2R可改package/lock，其余用隔离外部工具目录。禁止更新OS/Codex、系统服务、生产数据库、真实天河/SSH/真实资金/外部短信/付费模型。测试先隔离env与临时DB，再加载应用；禁止accept-data-loss与npx隐式下载。

本地验证后可push并开/更新PR；所有commit、merge标题含[skip ci]。只有WB6R按说明在已合main触发本机workflow，禁止cloud分钟消耗。不得自行merge，主控逐包精确head复审后自动合main。交付附完整SHA、文件清单、命令/退出码、负例、未验项；证据必须绑定真实内容，不能只写工作目录父head。
