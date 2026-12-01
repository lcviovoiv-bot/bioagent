# 流水线

> 使用 Nextflow 准备、运行并复核可复现的标准化生物信息学流水线

**流水线（Pipelines）** 用于跨大批量样本执行确定性的多步骤分析流程。BioAgent 负责协助你准备输入样本表、核验参数配置并解读最终报告，底层的 **Nextflow** 引擎则在托管云端/超算集群上可靠调度每一个计算步骤。

> [!NOTE]
>
> 在 BioAgent Cloud 上，Pipelines 默认对所有用户开放；在专属托管与企业部署中，具体可用性取决于工作区配置。

## 查找与选用流水线

BioAgent 原生支持精选的版本化 [nf-core 社区](https://nf-co.re/) 流水线，同时也兼容符合规范的自定义 Nextflow 流程：

1. 点击左侧主导航中的 **Pipelines（流水线）**。
2. 在 **Pipelines** 标签页浏览精选流程（涵盖 RNA-seq、单细胞、体细胞/胚系变异检测等）。
3. 展开查看该流水线的 **Required inputs（必需输入）**、**Generated outputs（预期产物）** 与 **Pipeline topology（执行拓扑图）**。
4. 点击 **Run this pipeline**，系统会自动打开一个已挂载该流水线并预填启动提示词的新任务。

**Modules** 标签页列出了可自由拼接组装的模块与子工作流；你也可以在新任务首页的 **Explore BioAgent Capabilities** 中从流水线示例卡片起步。

## 准备与核验运行配置

1. 在任务中点击输入框旁的 **+ → Resources**。
2. 选择 **Pipelines** 并勾选目标流水线。
3. 使用 `@` 引用你的测序数据与样本元数据文件。
4. 先让 BioAgent 校验输入与配置，确认无误再启动：

```text
请为这些文件准备一次 nf-core/rnaseq 运行配置。先检查样本匹配关系与参考基因组参数，向我展示完整配置确认后再启动。
```

正式提交前务必核对三项：

* 所选流水线及版本号是否匹配当前实验类型；
* samplesheet 中的样本编号、配对关系与路径是否完全准确；
* 参考基因组、比对器及质控参数是否符合研究设计。

### 运行或构建自定义 Nextflow 流水线

你也可以自带私有 Nextflow 流程：上传 `main.nf`、所需模块/配置文件及输入数据，让 BioAgent 先检查依赖与预期输入输出再执行。

如果想把探索性分析固化为可复跑流程，可在任务中直接要求 BioAgent「将当前分析转为 Nextflow 流水线」，或在 **Pipelines** 页面点击 **Build a custom pipeline**。

## 实时监控执行进度

启动后，任务界面会自动打开进度视图；你也可以在右侧 **Compute → Runs** 中点击 **View progress** 追踪：

* 整体运行状态与各 Process 级并发进度；
* 实时日志与报错堆栈详情；
* 就绪后的 MultiQC 质控报告与产出文件。

在 **Runs** 面板可直接取消运行中作业，或从断点恢复（Resume）已中止的流水线。如果某步骤失败，直接让 BioAgent 诊断错误日志并给出修复方案——Nextflow 缓存机制通常允许修正参数后直接续跑已完成步骤。

## 复核产出与版本留痕

请将流水线汇总报告与具体科学结论一并核查，借助作业详情与输出血缘（lineage）确认每个文件出自哪个计算进程，并随项目一并归档流水线版本号、samplesheet、参考基因组与核心参数。

BioAgent 可高效辅助准备与解读，但方法学适用性验证与最终科学结论把关仍由研究者负责。

## 用测试配置快速体验

手头暂时没有自有测序数据时，可以用 `nf-core/rnaseq` 官方测试数据集走通全流程：

```text
请使用 test profile 运行 nf-core/rnaseq，启动前先向我展示配置，完成后总结运行过程与主要产出文件。
```

## 关于 Nextflow 与 nf-core

[Nextflow](https://www.nextflow.io/) 是由 [Seqera](https://seqera.io/) 及开源社区开发的科学工作流引擎。BioAgent 兼容 Nextflow 及精选 [nf-core](https://nf-co.re/) 流水线，但 BioAgent 为独立产品，与 Seqera 或 nf-core 无隶属、赞助或背书关系。

## 常见问题

> [accordion] 为什么左侧主导航里看不到 Pipelines？
>
> BioAgent Cloud 默认面向全员开启；专属托管与企业部署取决于工作区权限，如需开通请[联系支持](/docs/support/customer-support)。

> [accordion] 可以运行我们实验室自己的 Nextflow 流程吗？
>
> 可以。请一并上传 `main.nf`、依赖模块与配置文件及输入数据，先让 BioAgent 校验输入输出说明后再启动。

> [accordion] 流水线中途跑挂了怎么办？
>
> 直接在对话里让 BioAgent 解析报错日志并建议下一步：多数情况下修复输入或参数后即可从断点恢复已完成的步骤。

> [accordion] 没有测序数据也能先试用流水线功能吗？
>
> 可以，让 BioAgent 运行 `nf-core/rnaseq` 的官方 `test` profile 即可完整体验，详见[用测试配置快速体验](#用测试配置快速体验)。

## 相关指南

> [card] [技能](/docs/features/skills-and-capabilities)
>
> 选用能随数据结构灵活自适应的可复用科研工作流。

> [card] [模型与算力](/docs/features/models-and-compute)
>
> 了解 BioAgent 如何调度重负载计算与超算资源。

> [card] [资源](/docs/features/resources)
>
> 在提问中显式引入数据库、工具与软件包。

> [card] [查看与核验结果](/docs/tasks/review-results)
>
> 预览任务生成文件并核查背后的文献与代码。
