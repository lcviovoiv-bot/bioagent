最终集成门禁：本分支堆叠 #265，WB1R 最终浏览器验收与合 main 须等 WB2R 审查合入，主控重签完整base后再跑；本包脚本修复可先并行。

# WB1R / WorkBuddy-1：真实多轮浏览器退修

2026-10-24，V3.7。状态只在15号登记；本包已派发，尚未收到新申领回执。完整base `1c169b02faf1ed63d18edb52eb51e2d6c22c6ea7`，目标main，分支 `workbuddy/bioagent-v35-wb1b-20261024`。原PR #266，本轮审查head `912460b4f008a9e28ce2dbf6be2352d1236e48bc`。

## 具体工作与反例

在 #266 原分支追加修复，不把其堆叠的 #265 当成已验收。先合最新 main，保留他人的提交；禁止 force push。组件只在真实反例证实需要时最小改动。

1. 先修 seed：借鉴已合 WB4B 的 contained fresh fixture 合同，但不得改 tests/browser/v35-wb4。新独占临时目录、拒已有 DB/链接越界、预检前不导入应用、使用安装好的 Prisma CLI，不使用 npx/accept-data-loss；env 必须先于 DB 依赖动态导入。seed-output 只留不可用样例，真实输出在临时目录。用 sentinel 证明原文件不变。
2. 修硬编码 E 工具路径，支持显式 BIOGENIUS_PLAYWRIGHT_DIR 和新证据目录，限制 loopback，无异常吞掉/静默跳过。
3. 在可达 BiomniWorkbench 上真正选择答案并提交：请求计数必须恰1且服务端结果存在；0次不是防重成功。没有 pending 卡、按钮点击失败、缺历史、错误状态都非零退出。
4. 覆盖 RNA部分答案→补组别/元数据→切蛋白话题、尚pending旧卡被拒（不能只观察已经submitted卡）、刷新原线程历史/卡状态精确恢复；再覆盖提交中切会话和响应乱序。可用本地延迟代理控制时序但请求仍到真实本地路由，不伪造服务端结果，注明模型为规则路径。
5. 提交桌面/390宽截图、网络状态和断言JSON；每个必须场景均有完成状态，失败保留。cookie不入日志。整套脚本必须 finally 关闭浏览器；超时失败保留证据。
验收：正常完整流程通过，刻意破坏卡片恢复/重复请求/乱序守卫任一项时 harness 必须失败；禁止只增加静态源码断言。

## 独占文件

- `src/components/workbench/biomni/BiomniWorkbench.tsx`
- `tests/biomni-active-clarification.test.tsx`
- `tests/browser/v35-wb1/`
- `docs/biomni-rebuild/evidence/v37-20261024/WB1R/`

其他文件只读；越界先报主控最小复现，不改共享台账、别人源码或生产配置。你不是独自在仓库，不reset/clean、不覆盖他人提交。主控负责集成、复审和串行合main。

## 开始、交付和授权

先回执owner/包ID、绝对worktree、分支、完整base SHA和文件锁。原PR从本轮head追加，先fetch精确ref再merge main；若head已变化暂停核对，不force推。存在堆叠时列出父依赖，主控未验收的父包不能冒充已合。跨包组合须等integration_gates完成及主控重签SHA；本包范围内准备和缺陷修复可并行。

用户允许任务必要依赖，优先已装工具；记录版本和安装目录。仅WB2R可改package/lock，其余用隔离外部工具目录。禁止更新OS/Codex、系统服务、生产数据库、真实天河/SSH/真实资金/外部短信/付费模型。测试先隔离env与临时DB，再加载应用；禁止accept-data-loss与npx隐式下载。

本地验证后可push并开/更新PR；所有commit、merge标题含[skip ci]。只有WB6R按说明在已合main触发本机workflow，禁止cloud分钟消耗。不得自行merge，主控逐包精确head复审后自动合main。交付附完整SHA、文件清单、命令/退出码、负例、未验项；证据必须绑定真实内容，不能只写工作目录父head。
