# 流水线

> 使用 Nextflow 准备、运行和审查科学工作流

Pipelines 对样本运行一系列定义好的分析步骤。BioAgent 可以帮助准备输入和解读结果，而 **Nextflow** 在托管云计算上协调工作流。

BioAgent 支持 [nf-core 社区](https://nf-co.re/)中选定的版本化 pipeline 和兼容的自定义 Nextflow 工作流。从主导航打开 **Pipelines** 浏览工作区中可用的已建立 pipeline。
你也可以从 **Capabilities** 中的 pipeline 示例开始。

## 准备运行

在任务中，通过 **+ Add → Resources** 添加 pipeline，并用 `@` 引用你的输入文件。让 BioAgent 检查输入和配置。例如：

```text theme={null}
为这些文件准备一次 nf-core/rnaseq 运行。先检查样本匹配和参数，
启动前把配置给我看。
```

启动前，请确认：

* pipeline 与你的分析匹配；
* 样本和元数据正确；以及
* 参考序列和参数适合你的研究。

你也可以提供自定义工作流。包含其 `main.nf`、所需模块或配置文件以及输入数据。让 BioAgent 检查文件并解释工作流的预期输入和输出。

## 监控与审查

在任务中，你可以查看：

* 总体和进程级别的进度；
* 日志和错误详情；以及
* 可用时查看报告和输出。

如果运行失败，让 BioAgent 解释错误并建议下一步。你可能可以恢复已完成的工作，或需要修正输入后重新运行。

将完成的输出与科学结果一起审查。运行详情和输出 lineage 可以帮助识别哪个进程生成了某个文件。将 pipeline 版本、输入、参考序列和参数与分析一起保留。

要在不使用自己的测序文件的情况下探索运行生命周期，可以让 BioAgent 使用 `nf-core/rnaseq` 测试 profile：

```text theme={null}
用 test profile 运行 nf-core/rnaseq。启动前先给我看配置，
运行后总结过程和输出。
```

确认方法和参数适合你的研究问题。在有代表性的数据上验证新的或修改过的工作流。BioAgent 可以帮助准备和解读运行，但研究人员仍需对审查方法和结果负责。

[Nextflow](https://www.nextflow.io/) 是由 [Seqera](https://seqera.io/) 及其贡献者社区开发的开源工作流系统。BioAgent 支持 Nextflow 和选定的 [nf-core](https://nf-co.re/) pipeline。BioAgent 和 BioAgent 是独立产品，与 Seqera 或 nf-core 没有关联、赞助或背书关系。
