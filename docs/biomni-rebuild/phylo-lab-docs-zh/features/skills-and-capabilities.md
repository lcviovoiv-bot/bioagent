> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 技能

> 从经过验证的科学工作流开始

BioAgent 把通用研究智能体与可复用的 **技能** 结合起来。当你希望 BioAgent 遵循一套经过验证、可复用的工作流，而不是临时发挥时，就使用技能。

## 从这里开始

> [card] [在任务中使用技能](#在任务中使用技能)
>
> 找到一个工作流，把它附加到任务上。

> [card] [创建或改编技能](#创建你自己的技能)
>
> 复制一个技能、上传文件夹，或与 BioAgent 一起构建一个。

> [card] [共享技能](#共享技能)
>
> 把你拥有的技能共享给团队，或提交到社区。

### 技能、流水线还是资源？

| 你想要… | 从…开始 | 在哪里找到 |
| - | - | - |
| 遵循可复用、能适配你文件的科学方法（例如 DESeq2 差异表达流程） | **[技能](https://bioagent.cloud/docs/features/skills-and-capabilities.md)** | 左侧导航中的 **技能**，或输入框中的 **+ → 技能**（输入 `+`） |
| 每次都按同样方式运行成熟的版本化 Nextflow 工作流（例如 nf-core/rnaseq） | **[流水线](https://bioagent.cloud/docs/features/pipelines.md)** | 左侧导航中的 **流水线**（当工作区可用流水线时） |
| 让 BioAgent 指向特定数据库、工具或软件包（例如 PubMed） | **[资源](https://bioagent.cloud/docs/features/resources.md)** | 输入框中的 **+ → 资源**（输入 `@`） |
| 把数据交给 BioAgent | **文件** | **+ → 上传文件**，或 **从已上传文件中选择** |

它们可以组合使用。例如，在同一条请求中同时附加一个技能、一个数据库资源以及你的文件。

## 在任务中使用技能

当你知道要用哪个工作流时，就附加技能。不确定哪个合适？先[浏览技能中心](#浏览技能中心)：按科学目标搜索，并在使用前阅读技能的概览。

1. 在输入框中点击 **+** 并选择 **技能**，或直接在消息框里输入 `+`。
2. 搜索或浏览目录。技能按领域分组，例如转录组学、基因组与遗传学、分子设计。
3. 选择一个技能。它会以 chip 的形式出现在消息上方，通常还会附带一段可编辑的起始提示词。
4. 描述你的数据与目标，添加或选择文件，然后发送。

![输入框的 + 菜单，包含上传文件、资源、技能与连接器选项](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-composer-add-menu.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=3a00c713efaa56025f9c96b376212dcd)

+ 菜单会打开技能面板。

![技能面板，包含搜索框、分类列表与技能卡片](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-composer-panel.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=2ed156e9edfe444c7eb0830f2ad96c28)

按分类搜索或浏览技能。

![输入框中已附加 adme-ml-modeling 技能，以 chip 形式位于可编辑的起始提示词上方](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-composer-chip.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=a32134f4eeda4f5cca6ca3fae8b0647e)

选中的技能会以 chip 形式位于消息上方，并带有可编辑的起始提示词。

例如，附加一个差异表达技能后：

```text theme={null}
使用已附加的技能，按 @metadata.csv 中的样本分组，比较 @counts.csv 中的
处理组与对照组。在运行任何内容之前，先把设计、对比与过滤选择展示给我。
```

BioAgent 会在开始该轮时读取已附加的技能，并把它与你请求中的工作流结合起来。如果你要求先看选择，请在批准工作前检查它们。想确认使用了哪个技能与哪些步骤，可以在后续提问中询问 BioAgent，或把它的计划与技能概览对照。

### 显式使用与隐式使用

你可以直接点名技能，也可以让 BioAgent 选择：

| 用法 | 示例请求 |
| - | - |
| **显式** —— 你点名技能 | “用这些文件运行 `cis-eqtl-analysis`。” |
| **隐式** —— BioAgent 自行选择技能 | “我有基因型、表达量与协变量文件。帮我跑一次 cis-eQTL 分析。” |

从面板附加技能与点名技能效果相同。对于隐式使用，BioAgent 会把你的请求与每个技能的名称和描述匹配。描述通常决定匹配结果，因此请写清该技能的用途。

![显式使用会把选中的技能作为输入框 chip 附加；隐式使用则让 BioAgent 依据技能描述匹配请求。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-2-explicit-vs-implicit-use.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=cd9d18b8ca75d145b434ec62b2d89a61)

技能进入任务的两种方式。

> [!TIP]
>
> 只附加当前任务需要的技能：额外的指令会占用上下文，并可能把分析引向互相冲突的方向。你可以附加多个技能，并在提示词中把 BioAgent 限制在特定技能上，或让它跳过某个可选步骤。

## 浏览技能中心

在左侧栏选择 **技能**，查看你可用的所有技能。按名称或关键词搜索，按分类筛选，或按来源筛选：

* **我的** —— 你创建或复制的技能。
* **BioAgent** —— 由 Phylo 精选的技能。
* **团队** —— 你组织中共享的技能。
* **社区** —— 由其他 BioAgent 用户发布的技能。
* **共享给我** —— 有人直接共享给你的技能。在有此类内容时，组织工作区中会显示。

每张卡片都会说明技能用途与最后更新时间。右上角的 **新建技能** 可以开始创建你自己的技能。

![技能中心，包含搜索框、来源筛选，以及 bulk-omics-clustering、flow-cytometry-analysis 等精选技能卡片](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-hub.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=b261ce2211b82469edcb5b06200859ad)

技能中心，按 BioAgent 精选的技能筛选。

![技能中心的来源：我的、BioAgent、团队与社区，以及概览、文件、在对话中打开与复制技能操作。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-3-skill-hub-sources-and-actions.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=70afa5f4f9a98ae76951d9176bf1c110)

技能的来源，以及你可以对它做什么。

### 查看并复制技能

选择任意卡片打开技能，查看 BioAgent 究竟会遵循什么：

* **概览** 会展示主 markdown，也就是 BioAgent 加载的指导内容。
* **文件** 会列出整个包：`SKILL.md`、参考资料、脚本与示例。
* **更多（⋯）→ 在对话中打开** 会带着该技能开始一个任务。
* **更多（⋯）→ 复制技能** 会为 BioAgent、团队或社区技能创建你自己的可编辑版本。这是把精选技能适配到实验室约定最快的方式。对于你已经拥有的技能不显示该操作。

![coexpression-network 的技能详情页，包含概览与文件页签、包内文件列表，以及显示在对话中打开与复制技能的菜单](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-detail.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=b8205e4d0281f050e79db70cc2547916)

技能详情页，文件页签与更多菜单处于打开状态。

## 为项目自动附加技能

项目管理员可以把技能自动附加到项目中每个新任务的首条消息。当团队总是使用同一套工作流时，这很有用。

1. 选择项目名旁的齿轮并选择 **项目设置**，或打开 **设置 → 项目** 并选择该项目。
2. 滚动到 **自动附加技能** 并选择 **添加自动附加技能**。
3. 选择技能。更改会自动保存。

项目设置在任务创建时被捕获，因此更改只对新任务生效，不会影响已有对话。成员仍然可以在任务内添加其他技能。

![项目设置中的自动附加技能区块，包含添加自动附加技能按钮](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-project-auto-attach.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=d3287f6dc1e107d01aa3a5c7a3e32fca)

项目设置中的自动附加技能。

![项目管理员为新任务设置自动附加技能；已有任务保留启动时的技能。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-4-project-auto-attach.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=546e7618e110b45da6dacc621ad9fd9c)

自动附加的技能只对新任务生效。

## 技能是什么

技能是给智能体的一组可推广、灵活的指令：针对某一类工作的打包工作流。技能的范围可以从一个很窄的步骤，到完整的端到端分析。

```text theme={null}
cis-eqtl-analysis/
├─ SKILL.md
├─ references/
├─ scripts/
├─ examples/
└─ templates/
```

* **`SKILL.md` 是入口。** 它写明技能名称、何时使用，并告诉智能体该做什么。它是唯一必需的文件。
* **支持文件是可选的。** 参考资料存放详细方法与文献，脚本处理小型确定性步骤（例如校验或文件转换），示例与模板展示预期输出。
* **名称与描述决定何时使用。** BioAgent 会看到每个技能的名称与描述，当你的请求匹配时再加载完整指令。描述承载了大部分信号，因此请认真撰写。
* **你的技能默认私有。** 你创建、上传或复制的技能只有你可见，直到你与团队共享或提交到社区发布。Phylo 如何处理你的数据，见[隐私政策](https://phylo.bio/privacy)。

![技能文件夹：必需的 SKILL.md 与可选的 references、scripts、examples、templates；BioAgent 扫描描述，加载匹配的技能，并在需要时打开支持文件。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-1-anatomy-of-a-skill.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=4cc1df316513a37d388e2e4905e44220)

技能里有什么，以及 BioAgent 如何使用它。

## 创建你自己的技能

在技能中心选择 **新建技能**。你有三个起点：

* **与 BioAgent 一起创建** 会在对话中与智能体一起构建技能。最适合新工作流。
* **上传技能** 会引入已有的技能文件夹：`SKILL.md` 以及任何支持文件。
* 在 BioAgent、团队或社区技能的详情页上，**复制技能** 会给你一个可编辑版本用于改编。

![新建技能按钮展开，显示上传技能与与 BioAgent 一起创建](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-new-skill-menu.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=0e6fb6c1f68db5a3c2b00161ac2c5af3)

新建技能菜单。

### 分阶段构建，再创建

在写下任何内容之前，先把计划定下来。Phylo 用下面四段向 BioAgent 的提示词来构建自己的技能：

1. **定义任务。** 让 BioAgent 描述科学任务、它的使用场景与边界，以及与相关技能的区别。加上“先不要创建技能”。
2. **约定契约。** 让它提出必需输入、预期输出、假设、何时向你请求澄清，以及何时停止。
3. **选择方法。** 让它复核可用工具与文献，然后列出批准的方法、参数与任何许可限制。
4. **创建并测试。** 这时才让它创建技能，然后[测试它](#依赖之前先测试)。请分多次会话迭代，而不是一次长会话。

![与 BioAgent 一起创建、上传或复制技能，然后定义任务、约定输入输出、选择方法、创建并测试。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-5-ways-to-create-a-skill.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=709fcc6c42294f264aff9dda5a7c099a)

三种起点，然后四个构建阶段。

### 科学技能应该标准化什么

目标是减少临时发挥，并让关键选择可见。

| 方面 | 标准化什么 |
| - | - |
| **范围** | 它支持的分析与需要的输入。 |
| **方法** | 有效的方法与工具，以及科学家必须做的选择。 |
| **检查** | 运行前的检查，以及坏数据的停止条件。 |
| **报告** | 输出、参数、来源与局限性。 |

## 依赖之前先测试

![标准化范围、方法、检查与报告；测试路由、执行与科学正确性，可选的科学复核会消耗额外额度。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-6-standardize-and-test.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=f0691b4322e2fac2982a4152b8c850f7)

要标准化什么，以及如何测试。

| 测试 | 检查什么 |
| - | - |
| **路由** | 显式与隐式请求都能激活技能，包括模糊请求。相邻请求（例如向 eQTL 技能发送原始 reads）不会激活。 |
| **执行** | 小而有效的数据集能到达预期输出。无效输入（例如样本 ID 不匹配或缺少协变量）会让技能停止，而不是临时发挥。 |
| **科学正确性** | 结果与批准的参考运行一致，已知阳性信号与阴性对照表现符合预期，重复运行在应一致处保持一致。 |

BioAgent 可以生成合成的测试数据，并帮助设计测试。对于重要工作，请打开 **自动科学复核**（**设置 → 个性化**），让第二个智能体审计方法。它会消耗额外额度。见[科学复核](https://bioagent.cloud/docs/features/scientific-review.md)。

### 快速提示

* 第一版保持范围收窄，只有在可靠运行后才扩大。
* 在描述中写清正向与负向边界：它是 BioAgent 判断技能何时适用的主要信号。
* 在 `SKILL.md` 中写明参数，在输出中报告它们，并把每次失败转化为新的测试用例。
* 在每次分析中记录技能版本，在广泛使用修订版技能前重新测试。

## 共享技能

你创建、上传或复制的技能一开始都是私有的。要共享你拥有的技能，请在技能中心打开它并选择 **更多（⋯）**：

* **与团队共享**（在团队工作区中）会立即对你的团队可用。在组织工作区中，该操作显示为 **与组织共享**，同时还有 **与指定用户共享**。
* **设为私有** 会停止共享。
* **发布技能** 会请求 Phylo 审核并发布到 **社区**。审核完成前技能会显示 **发布待处理**，之后显示 **已发布** 或 **发布被拒绝**。**取消** 会撤回待处理或被拒绝的请求。组织工作区不支持社区发布。
* 发布之后，你的修改仍留在自己的草稿中。**重新发布** 会提交新一次审核，**取消发布** 会把技能从社区移除。

**复制技能** 会给你一份你拥有的独立副本。对原件的修改不会更新你的副本。

## 技能还是流水线？

| | 技能 | 流水线 |
| - | - | - |
| **行为** | 引导式、探索式：由智能体决定步骤 | 确定性、可重复：相同输入，相同输出 |
| **何时使用** | 正确路径取决于上下文、工作属于探索性，或输入会变化且需要解释 | 步骤已经确定、执行必须一致，或样本需要大规模并行运行 |

两者配合最好：技能可以准备、启动并检查一次[流水线](https://bioagent.cloud/docs/features/pipelines.md)运行。当某个技能总是走同一条路径时，把该路径固化为流水线，并让技能调用它。

![技能适应上下文，流水线大规模重复既定步骤，技能可以启动流水线并检查结果。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-7-skills-or-pipelines.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=67458da638221b80e4de83dfdc86fe67)

技能负责适应；流水线负责重复。技能可以启动流水线并检查其结果。

> [card] [浏览资源](https://bioagent.cloud/docs/features/resources.md)
>
> 可添加到请求中的数据库、工具与软件包。

> [card] [写出有力的请求](https://bioagent.cloud/docs/how-to-prompt.md)
>
> 为工作流补上所需的上下文与约束。
本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。
