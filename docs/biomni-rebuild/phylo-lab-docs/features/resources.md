# Resources

> 指引 Biomni 使用科学数据库、工具和软件包

Resources 告诉 Biomni 你的请求需要哪个科学数据库、工具或软件包。添加 resource 为 Biomni 提供上下文；发送请求即开始工作。

Resources 面板是工作区可用目录的权威来源。它的更新频率高于本指南，且可能因套餐而异。

## 从这里开始

不确定是否需要 Resource？选择与你下一步匹配的起点：

| 你想要… | 从这里开始 | 在哪里找到 |
| - | - | - |
| 遵循可适配你文件的可复用科学方法，例如 DESeq2 差异表达工作流 | **[Skill](https://docs.biomni.phylo.bio/features/skills-and-capabilities.md)** | 左侧导航中的 **Skills**，或输入框中的 **+ → Skills**（键入 `+`） |
| 以相同方式每次运行已建立的版本化 Nextflow 工作流，例如 nf-core/rnaseq | **[Pipeline](https://docs.biomni.phylo.bio/features/pipelines.md)** | 左侧导航中的 **Pipelines**（当工作区中 pipelines 可用时） |
| 指引 Biomni 使用特定数据库、工具或软件包，例如 PubMed | **[Resource](https://docs.biomni.phylo.bio/features/resources.md)** | 输入框中的 **+ → Resources**（键入 `@`） |
| 提供你自己的数据给 Biomni | **Files** | **+ → Upload files** 或 **Select from uploaded files** |

你可以组合使用。例如，将一个 Skill 和一个数据库 Resource 附加到同一请求中，连同你的文件一起。

## 浏览 resources

1. 在任务中，选择输入框中的 **+** 并选择 **Resources**，或在消息框中键入 `@`。
2. 选择一个分类：**All**、**Database**、**Tools** 或 **Package**。当工作区中 pipelines 可用时，**Pipelines** 和 **Modules**（Nextflow 模块和子工作流）也会出现。
3. 按名称搜索并选择一个 resource。它会被添加到你的消息中。
4. 说明 Biomni 应如何使用它，然后发送。

各分类包含：

* **Database** — 科学数据源，例如 PubMed、UniProt、PDB、Ensembl、ClinVar、GEO、Open Targets 和 GWAS Catalog。
* **Tools** — 托管的科学功能和 HPC 工具。
* **Package** — 可用于基于代码分析的 Python、R 和命令行软件包。

要浏览目录的独立页面，请在面板底部选择 **Open resources page**（如显示）。该页面将 resource 按数据库、工具和软件包分组。

## 示例：从 PubMed 生成证据表

从 Database 分类中添加 **PubMed**，然后提问：

```text theme={null}
Search @PubMed for randomized studies published since 2022 on this intervention.
Build an evidence table with population, endpoint, effect size, and limitations.
```

收到回答后，打开几篇引用的研究，检查每一行是否与其来源匹配。

另一个工具示例：

```text theme={null}
Use @STAR for alignment and explain the reference build and parameters before
submitting the run.
```

## 附加 resource 不会运行它

Resource 是请求的上下文。Biomni 在工作过程中仍会自行选择并执行适当的工具调用。如果你要求使用特定方法，请明确说明并解释任何固定参数或验证标准。之后，询问 Biomni 实际使用了哪些数据库和工具。

> [!TIP]
>
> 你通常不需要按名称附加常见软件。当数据源或方法是科学要求的一部分时，才附加 resource。

## 托管计算和 pipelines

计算密集型工具和 nf-core pipeline 在普通分析工作区之外运行。Biomni 搜索当前注册表，阅读选定的工具或 pipeline 指南，提交作业，并在任务中报告完成情况。

可用性、版本、GPU 类型和资源限制可能因套餐和工作区而异。在规划工作流时，请使用产品内目录而非复制的工具列表。

要查找 pipeline，请在左侧导航中打开 **Pipelines**。关于准备和审查 Nextflow 运行的指南，请参阅 [Pipelines](https://docs.biomni.phylo.bio/features/pipelines.md)。
