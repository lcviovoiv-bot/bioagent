> **本分工已由用户撤销（2026-10-23）**。停止申领、开发、推送与合并；文件锁已释放归主控，已有代码及PR保留。以下为历史任务书。

> 当前UI范围纠正：[43号真实入口核实](../43_UI实际入口与重复派工纠正.md)。QC2旧组件迁移已停发；#220供复用，#222审查自身实际入口。下方旧派工相关前提作为历史保留，不继续照旧执行。

# Qclaw-2 — QC-UI-02

工作台计划、任务与DAG页面迁出HeroUI。

先读 [33总令](../33_六线并行与BiomniUI迁移.md) 和 [32对话协议](../32_动态对话改造启动令.md)。本任务不是独自在代码库作业，不回退别人的修改。

- owner: Qclaw-2
- branch: `qclaw/bioagent-workbench-native-ui-20261023`
- base SHA: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 新工作树建议: `D:/Bioserver/agent-worktrees/qclaw-2`；已有1号原工作树继续使用并回执真实路径。
- 申领/运行状态唯一来源: [15](../15_主控审查与派工.json)，配置文档不是开工证明。

## 独占文件

- `src/components/workbench/Workbench.tsx`
- `src/components/workbench/WorkflowPipeline.tsx`
- `src/components/workbench/PlanSummaryList.tsx`
- `src/components/workbench/PipelineCatalog.tsx`
- `src/components/workbench/PlanPane.tsx`
- `src/components/workbench/JobsPane.tsx`
- `tests/workbench-native-ui.test.tsx`
- `docs/biomni-rebuild/evidence/six-lane-20261023/qclaw-2/`

## 必做与验收

1. 在6个指定工作台文件移除 @heroui/react，替换Typography/Card/Chip/EmptyState/ScrollShadow等为有语义的原生DOM或现有本地组件。不得改ChatPane、全局CSS或创建另一个统一组件库。
2. 以第50轮布局/尺寸/排版/密度、当前Biomni风格壳体为参考，保留BioAgent命名和用户指定Codex浅色背景：#FFFFFF/#F9FCFC/#EEF5F5；不擅自回到暖米白。字体来源无许可证明继续系统fallback。
3. 保持计划确认/上传/警告复选框、任务修订、目录折叠、拖动/滚动和DAG资源信息；不能为视觉迁移删除运行状态、错误或权限信息。
4. 检查焦点、键盘、禁用/加载态、长名称/空态、390宽与桌面。必须提供真实浏览器页面操作证据（可用明确标注的本地fixture），不声称fixture证明科学或后端已运行。
5. 主控集中改旧heroui-adopt-wave框架绑定断言，你保留行为测试，不改它或其他agent文件；单独分支迁移过程中旧框架断言会失败应记录，不为绿测试重新导入HeroUI。

## 回执与交付

先按33总令模板回执（写明本人编号）；新2/3号在主控确认申领前只读核查，不抢另一个实例的文件。既有1号继续原已授权范围。只在清单内修改，新增文件先登记。共享契约/CI/schema/lockfile由主控，禁止自动安装、调用收费模型、真实资金操作、改生产服务/调度、合并main。

按变更运行必要检查；使用已安装 `node node_modules/tsx/dist/cli.mjs`、`node node_modules/typescript/bin/tsc --noEmit --incremental false`。临时DB先绑定再导入单例，核查继承数据库不变。缺依赖报告，不运行隐式下载。每包提交一个可复审PR（1号继续原PR），给完整head/文件/命令退出码/负例/证据与未验证项。禁止只交清单不做实现，外部证据缺失如实保留blocked部分。

