# WB2R / WorkBuddy-2：原生UI语义与活跃页面验收退修

2026-10-24，V3.7。状态只在15号登记；本包已派发，尚未收到新申领回执。完整base `1c169b02faf1ed63d18edb52eb51e2d6c22c6ea7`，目标main，分支 `workbuddy/bioagent-v35-wb2b-20261024`。原PR #265，本轮审查head `3f99579b49ce3b7060c0357862607cd9030eae80`。

## 具体工作与反例

在 #265 原分支修，不重写已合登录/忘记密码逻辑。你是唯一可改 package/lock 的外部身份；其他人需要依赖向你登记。

1. Chip soft variant 不能覆盖 color；success/danger/warning/accent 保留状态语义与胶囊样式。Typography sm/heading level 的字号须映射。加入实际渲染断言，而不只扫描关键词。
2. 说明旧 Workbench 七组件链无生产调用；不要声称访问 /workbench 就验收了旧链。可以保留孤立组件并明确仅兼容，或在精确清单内删除已证实死代码并同步引用测试；不得大目录改写。
3. 浏览器 workbenchRendered=false 必须失败；找可达 NewTaskView/真实线程内容。修 heriouiRuntimeEvidence 拼写；请求记录0不是结论，需同样断言没有运行时资源且错误时失败。背景要比较实际计算色，透明 aside 应向有色祖先求有效背景；不能以存在 aside 证明分区。
4. seed 与浏览器 fixture 应使用 fresh contained 临时库，拒覆盖/链接越界，禁止 accept-data-loss；不得写生产/既有 DB。测试账号输出外置，工具依赖路径可配置。加失败检测负例。
5. 仓库级src扫描+manifest/唯一lock一致，移除包后干净 npm ci 与 build、可达登录/工作台/后台桌面390宽验证。记录依赖/版本。为现有 React lifecycle tests 提供可在 npm ci 后解析的 jsdom devDependency（现主控外部工具jsdom27.0.0，需核对Node22兼容），同步唯一有效lock，不新增双lock。
验收：现有auth同步锁回归不退化；原生语义用例和真实活跃页面断言通过；不以旧证据false字段当成功。

## 独占文件

- `src/app/globals.css`
- `package.json`
- `package-lock.json`
- `pnpm-lock.yaml`
- `tests/heroui-login.test.ts`
- `tests/heroui-adopt-wave.test.ts`
- `tests/heroui-removal.test.ts`
- `tests/workbench-native-ui.test.tsx`
- `src/components/workbench/ChatPane.tsx`
- `src/components/workbench/Workbench.tsx`
- `src/components/workbench/WorkflowPipeline.tsx`
- `src/components/workbench/PlanSummaryList.tsx`
- `src/components/workbench/PlanPane.tsx`
- `src/components/workbench/PipelineCatalog.tsx`
- `src/components/workbench/JobsPane.tsx`
- `docs/biomni-rebuild/evidence/v35-20261023/WB2B/`
- `src/components/workbench/native-ui.tsx`
- `tests/browser/v35-wb2/`
- `tests/native-workbench-primitives.test.tsx`
- `docs/biomni-rebuild/evidence/v37-20261024/WB2R/`

其他文件只读；越界先报主控最小复现，不改共享台账、别人源码或生产配置。你不是独自在仓库，不reset/clean、不覆盖他人提交。主控负责集成、复审和串行合main。

## 开始、交付和授权

先回执owner/包ID、绝对worktree、分支、完整base SHA和文件锁。原PR从本轮head追加，先fetch精确ref再merge main；若head已变化暂停核对，不force推。存在堆叠时列出父依赖，主控未验收的父包不能冒充已合。跨包组合须等integration_gates完成及主控重签SHA；本包范围内准备和缺陷修复可并行。

用户允许任务必要依赖，优先已装工具；记录版本和安装目录。仅WB2R可改package/lock，其余用隔离外部工具目录。禁止更新OS/Codex、系统服务、生产数据库、真实天河/SSH/真实资金/外部短信/付费模型。测试先隔离env与临时DB，再加载应用；禁止accept-data-loss与npx隐式下载。

本地验证后可push并开/更新PR；所有commit、merge标题含[skip ci]。只有WB6R按说明在已合main触发本机workflow，禁止cloud分钟消耗。不得自行merge，主控逐包精确head复审后自动合main。交付附完整SHA、文件清单、命令/退出码、负例、未验项；证据必须绑定真实内容，不能只写工作目录父head。
