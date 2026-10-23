# WorkBuddy-5 / WB-REPORT-07R：运行报告来源白名单与整体资源预算

2026-10-23 / V3.0。状态 assigned_awaiting_ack，未收到本包回执不记running。

本包代码起点/patch-start：`a6ad93e630dd2b774bb0e76ce90d5af19fb0c9da`；分支 `workbuddy/bioagent-run-report-20261023`；PR目标 `main`；在原 PR #233 追加修正。

## 任务与验收

1. 继续原 #233，不重做报告功能。修 CTRL-233-origin-projection：metadata.origin 类型断言不是验证，不能原对象输出；按实际ArtifactOrigin判别分支重建白名单、验证字段语义与长度，丢弃额外sourceUri/debugSecret/rawArgs/token等。
2. 用正常worker可持久化的恶意extra-field fixture走真实JSON/HTML API，证明敏感额外字段和路径不输出；保持owner/project/run/revision及真实artifact hash关联，不将HTML转义等同脱敏。
3. 修 CTRL-233-total-budget：禁止全量无take事件/产物和无限Promise.all读bytes。加查询分页/数量上限、聚合字节与元数据/输出预算、有界并发，在读入前裁定；单文件16MiB不代表总量有界。
4. 截断/省略时提供真实截止游标、capturedAt、有限快照及未核验原因；不能悄悄漏项仍声称完整报告，未读真实字节不得verified。保留失败/取消/未执行语义，不编造科学指标。
5. 覆盖大量小事件/多产物、超长元数据、预算边界、运行期间追加事件和权限拒绝。无需新依赖或PDF。旧 #227 SSE背压另记待办，暂后于本报告隐私修正，不混入本PR。

## 独占写入文件

- `src/lib/agent/runtime/run-report.ts`
- `src/app/api/agent-runs/[id]/report/route.ts`
- `tests/agent-run-report.test.ts`
- `docs/biomni-rebuild/evidence/wave5-closeout-20261023/workbuddy-5/`

## 执行与回执

先读仓库AGENTS、相关已安装Next文档和42号总令。你不是独自在仓库，禁止reset/clean覆盖他人。只用已安装工具，不自动下载依赖、字体、浏览器或运行时。不得操作生产/HPC/资金/付费模型。

使用独立工作树、绝对临时DATABASE_URL；先设置环境再动态import Prisma单例；Prisma生成目录不得与其他工作树共享写入，不能隔离就回报该步骤未验。保留继承库sentinel hash前后对照。

回执 owner/task/工作树/branch/完整base SHA/文件锁确认/依赖；15号由主控唯一写入。一个身份同时只写一个任务；等待审查的旧包不得擅自新开并行修正。交完整新head、文件清单、原始命令/退出码、负例及未验项。

新测试必须提供实际执行命令；主控统一核对CI白名单是否包含，不能把CI全绿冒充新测试已跑。CI账户付款/额度导致job未启动属于外部阻塞，不改workflow掩盖，也不记为测试通过或代码失败。SSR不执行effects，未做浏览器就不能报交互通过；fixture不等于真实科学/HPC证据。
