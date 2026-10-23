# WorkBuddy-2 — WB-ADMIN-03

接通后台窗口/口径展示并收口真实查询回归。

先读[36总令](../36_WorkBuddy六包启动令.md)、[35复审](../35_WB123与QC13交付复审.md)。你不是独自在仓库工作，不回退别人修改。

- branch: `workbuddy/bioagent-admin-data-20261023`
- base: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 继续 PR #223，patch_start_sha: `0062c11bca3bbfab508e423855334e13882619c3`，不新建重复PR。

## 独占文件

- `src/lib/ops/biomni/console-data.ts`
- `src/lib/ops/biomni/console-types.ts`
- `src/lib/ops/biomni/catalog.ts`
- `src/app/api/ops/biomni/console/route.ts`
- `tests/bioagent-admin-console.test.ts`
- `tests/biomni-admin-data-integrity.test.ts`
- `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2/`
- `src/components/admin/admin-console.tsx`
- `tests/admin-metric-window.test.tsx`

## 必做与验收

1. 继续#223，从0062c11追加，保留595e0b8的搜索/null修正及0062的28入口矩阵。台账登记交付不代表当前包整体验收完成。
2. 将已返回的ConsoleWindow真正渲染到admin-console：时间区间/时区/定义可见，趋势的近N个UTC日与卡片全量累计明确区分。旧响应缺window时显示未知，不默认为日窗口。
3. 日限额null用未设日上限而非无限钱包；钱保持整数分输入、元展示；CSV导出保持范围说明/列值语义，无内部URI/机密正文。空账本0与统计不可用null不能合并。
4. 保留平台super门禁及撤权后清空数据，搜索/分页/分面采用相同过滤范围。统计window/body.type校验不得把错误接口响应伪装成可用列表。
5. 先完成全项目tsc与两个真实API套件/哨兵隔离，再做本地浏览器（无新安装）验证window/null/搜索/撤权。可标fixture，但不据此宣称真实生产数据已验。禁止改admin-shell/management-forms/auth/schema或九类缺模型功能。

## 交付

回执身份编号、实际独占工作树、完整base/head、branch、文件和git status后按36执行；4/5/6新实例主控确认后写入。提交完整SHA、真实命令/退出码、负例、证据与未验证项。1/2/3继续原PR，4/5/6各一个新PR。共享CI/依赖/schema/auth/账务/worker由主控；不得安装、收费调用、写生产、擅自合并。不把helper/fixture/SSR当真实端到端。
