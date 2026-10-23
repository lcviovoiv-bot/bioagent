# WorkBuddy-2 / WB-ADMIN-04R：后台父包形状守卫与参考库真实接线

2026-10-23 / V3.0。状态 assigned_awaiting_ack，未收到本包回执不记running。

本包代码起点/patch-start：`fede5627d193da11ab9364daf918bd0bac4a8987`；分支 `workbuddy/bioagent-reference-admin-ui-20261023`；PR目标 `workbuddy/bioagent-admin-data-20261023`；在原 PR #235 追加修正。

## 任务与验收

1. 本包按依赖顺序串行修两个相关PR，禁止并行改分支：先在 #228 原分支 head 6b601c357999bd5b444d5a70811449605507eacb 修数组元素guard；提交精确父SHA后再同步 #235 子分支修接线，不能把参考库新功能混入父包缺陷修正。
2. 父包 isConsoleData 验证 columns/rows/metrics 元素和渲染字段，对 null/primitive/坏列键稳定拒绝；保留合法null额度、缺window未知、统计口径/CSV行为。
3. #235 AdminConsole 按section在hooks前提前return，拆为稳定路由wrapper与通用hooks子组件；真实切换普通入口/resources/普通入口不得改变同组件hooks调用序列。
4. 按已合 #224 的8字段安全投影接详情：响应是 {manifest:{manifestSha256,resourceId,version,family,validation,license,fileCount,totalBytes},admin}。不再期待原始source/index/runtime/compatibleTools，也不要求后端恢复敏感字段。
5. 当前 effect 没有detail成功fetch/setDetail路径，DetailView不可达。清单没有固定版本时保持未核验；若用显式version/hash查询，真实调用既有详情端点并校验响应，不伪造版本/可用状态。
6. 列表元素usageClues、详情所需字段做运行时guard；撤权清空与generation隔离覆盖。与真实API DTO联调，提供导航/刷新/撤权/390px与桌面浏览器证据；SSR不执行effects，不能替代交互验收。28原目录、BioAgent品牌和Codex浅色保持。

## 独占写入文件

- `src/components/admin/admin-console.tsx`
- `src/components/admin/reference-console.tsx`
- `src/lib/ops/biomni/admin-navigation.ts`
- `src/components/admin/admin-shell.tsx`
- `tests/admin-metric-window.test.tsx`
- `tests/reference-console.test.tsx`
- `docs/biomni-rebuild/evidence/wave5-closeout-20261023/workbuddy-2/`

## 执行与回执

先读仓库AGENTS、相关已安装Next文档和42号总令。你不是独自在仓库，禁止reset/clean覆盖他人。只用已安装工具，不自动下载依赖、字体、浏览器或运行时。不得操作生产/HPC/资金/付费模型。

使用独立工作树、绝对临时DATABASE_URL；先设置环境再动态import Prisma单例；Prisma生成目录不得与其他工作树共享写入，不能隔离就回报该步骤未验。保留继承库sentinel hash前后对照。

回执 owner/task/工作树/branch/完整base SHA/文件锁确认/依赖；15号由主控唯一写入。一个身份同时只写一个任务；等待审查的旧包不得擅自新开并行修正。交完整新head、文件清单、原始命令/退出码、负例及未验项。

新测试必须提供实际执行命令；主控统一核对CI白名单是否包含，不能把CI全绿冒充新测试已跑。CI账户付款/额度导致job未启动属于外部阻塞，不改workflow掩盖，也不记为测试通过或代码失败。SSR不执行effects，未做浏览器就不能报交互通过；fixture不等于真实科学/HPC证据。

必须分别交父 #228 修正完整SHA与子 #235 同步后的完整SHA，并证明父修正为子提交祖先；两检查点由主控登记。isConsoleData已按父head核实位于admin-console.tsx:62，在现有文件锁内。
