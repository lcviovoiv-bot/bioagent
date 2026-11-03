# 模型与计算

> 选择模型 profile 并了解 Biomni 如何运行计算工作

Biomni 将负责规划和推理的模型与运行代码、科学工具和大型 pipeline 的计算资源分开管理。

## 模型 profile

当模型选择器可用时，在输入框中选择一个 profile：

| Profile | 适用场景 | 用量 |
| - | - | - |
| **Standard** | 日常研究和分析 | 最低配额消耗 |
| **Fast** | 在更轻量模型上进行低延迟工作 | 中等配额消耗 |
| **Max** | 最 demanding 的推理和多模态工作 | 最高配额消耗 |

你可用的 profile 和模型可能因套餐和工作区而异。某些工作区还会提供 **Custom** 子菜单，可直接选择模型。

你可以在 agent 空闲时更改现有任务的 profile。忙碌的任务会保持当前 profile 直到该轮运行完成。

> [!TIP]
>
> 从 Standard 开始。当延迟比深度更重要时切换到 Fast，或当任务需要更强推理、图像/PDF 输入或复杂审查时切换到 Max。

## 计算工作

Biomni 在隔离的云工作区中运行代码。它可以使用 Python、R 和 shell 工具，创建文件并执行 notebook 单元格。对于更大的工作负载，它可以启动额外的 CPU、高内存或 GPU 机器，并提交受支持的 HPC 工具和 pipeline。

示例包括：

* 跨样本的并行处理；
* 高内存组装和基因组学工作流；
* GPU 支持的结构预测和设计；以及
* 用于常见测序分析的版本化 nf-core pipeline。

通过 Biomni MCP 启动的任务可以使用与在 web 或桌面端启动的任务相同的受支持 HPC 工具。这包括在你的部署中启用的 RFDiffusion、RFAntibody 和 RFD4-Proteina。工具可用性、账户权限和生物安全筛查适用于每个任务。

对于普通工作，你无需手动选择机器。描述数据集和约束条件；Biomni 会选择执行方式并在任务中报告长时间运行的后台活动。

## 用量与并发

模型调用和计算都计入用量。一个复杂任务即使也以一条消息开始，其消耗也可能远多于一个简短问题。套餐限制和并发任务容量显示在 Biomni Lab 中，并因套餐而异。

关于自助套餐和计费详情，请参阅 [Pricing FAQ](https://docs.biomni.phylo.bio/pricing-faq.md)。
