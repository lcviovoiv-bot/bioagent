# Skills

> 从经过验证的科学工作流开始

Biomni 将通用研究 agent 与可复用的 **Skills** 结合。当你希望 Biomni 遵循经过测试的可复用工作流而非即兴发挥时，使用 Skill。

## 从这里开始

> [card] [使用 Skill](#use-a-skill-in-a-task)
>
> 找到一个工作流并将其附加到任务中。

> [card] [创建或改编 Skill](#create-your-own-skill)
>
> 复制 Skill、上传文件夹，或与 Biomni 一起构建。

> [card] [分享 Skill](#share-a-skill)
>
> 将你拥有的 Skill 分享给团队，或提交到 Community。

### Skill、Pipeline 还是 Resource？

| 你想要… | 从这里开始 | 在哪里找到 |
| - | - | - |
| 遵循可适配你文件的可复用科学方法，例如 DESeq2 差异表达工作流 | **[Skill](https://docs.biomni.phylo.bio/features/skills-and-capabilities.md)** | 左侧导航中的 **Skills**，或输入框中的 **+ → Skills**（键入 `+`） |
| 以相同方式每次运行已建立的版本化 Nextflow 工作流，例如 nf-core/rnaseq | **[Pipeline](https://docs.biomni.phylo.bio/features/pipelines.md)** | 左侧导航中的 **Pipelines**（当工作区中 pipelines 可用时） |
| 指引 Biomni 使用特定数据库、工具或软件包，例如 PubMed | **[Resource](https://docs.biomni.phylo.bio/features/resources.md)** | 输入框中的 **+ → Resources**（键入 `@`） |
| 提供你自己的数据给 Biomni | **Files** | **+ → Upload files** 或 **Select from uploaded files** |

你可以组合使用。例如，将一个 Skill 和一个数据库 Resource 附加到同一请求中，连同你的文件一起。

## 在任务中使用 Skill

当你知道想用哪个工作流时，附加一个 Skill。不确定哪个适合？先[浏览 Skill Hub](#browse-the-skill-hub)：按科学目标搜索并阅读 Skill 的 Overview 后再使用。

1. 在输入框中选择 **+** 并选择 **Skills**，或直接在消息框中键入 `+`。
2. 搜索或浏览目录。Skills 按领域分组，例如 Transcriptomics、Genomics & Genetics 和 Molecular Design。
3. 选择一个 Skill。它会作为标签显示在你的消息上方，通常带有一个可编辑的起始提示。
4. 描述你的数据和目标，添加或选择文件，然后发送。

![输入框的 + 菜单，包含 Upload files、Resources、Skills 和 Connectors 选项](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-composer-add-menu.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=3a00c713efaa56025f9c96b376212dcd)

+ 菜单打开 Skills 面板。

![Skills 面板，包含搜索框、分类列表和 Skill 卡片](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-composer-panel.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=2ed156e9edfe444c7eb0830f2ad96c28)

按分类搜索或浏览 Skills。

![输入框中 adme-ml-modeling skill 作为标签附加在可编辑的起始提示上方](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-composer-chip.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=a32134f4eeda4f5cca6ca3fae8b0647e)

选中的 Skill 以标签形式显示在消息上方，带有可编辑的起始提示。

例如，附加一个差异表达 Skill 后：

```text theme={null}
Using the attached Skill, compare treated and control samples in @counts.csv
using the sample groups in @metadata.csv. Show me the design, contrast, and
filtering choices before running anything.
```

Biomni 在开始该轮工作时读取附加的 Skill，并遵循其工作流与你的请求一起执行。如果你要求先查看选择，请在批准工作前检查它们。要确认使用了哪个 Skill 和哪些步骤，在后续消息中询问 Biomni 或将其计划与 Skill 的 Overview 进行比较。

### 显式和隐式使用

你可以指定 Skill，或让 Biomni 自行选择：

| 使用方式 | 示例请求 |
| - | - |
| **显式** — 你指定 Skill | "Use `cis-eqtl-analysis` with these files." |
| **隐式** — Biomni 选择 Skill | "I have genotype, expression, and covariate files. Help me run a cis-eQTL analysis." |

从面板附加 Skill 的效果等同于指定它。对于隐式使用，Biomni 会将你的请求与每个 Skill 的名称和描述进行匹配。描述通常决定匹配结果，因此请清楚地说明 Skill 的用途。

![显式使用将选定的 Skill 作为输入框标签附加；隐式使用让 Biomni 将请求与 Skill 描述匹配。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-2-explicit-vs-implicit-use.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=cd9d18b8ca75d145b434ec62b2d89a61)

Skill 加入任务的两种方式。

> [!TIP]
>
> 仅附加当前任务需要的 Skills：多余的指令会消耗上下文，并可能将分析拉向相互矛盾的方向。你可以附加多个 Skills，你的提示可以限制 Biomni 使用特定的 Skills 或要求它跳过某个可选步骤。

## 浏览 Skill Hub

在左侧导航栏中选择 **Skills** 查看你可用的所有 Skill。按名称或关键词搜索，按分类筛选，或按来源筛选：

* **Mine** — 你创建或复制的 Skills。
* **Biomni Lab** — 由 Phylo 策展的 Skills。
* **Team** — 在你的组织中共享的 Skills。
* **Community** — 其他 Biomni Lab 用户发布的 Skills。
* **Shared with Me** — 有人直接分享给你的 Skills。当你有此类 Skills 时，在组织工作区中显示。

每张卡片说明 Skill 的用途和最后更新时间。**New skill**（右上角）可创建你自己的 Skill。

![Skill Hub，包含搜索框、来源筛选器和策展 Skill 卡片，如 bulk-omics-clustering 和 flow-cytometry-analysis](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-hub.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=b261ce2211b82469edcb5b06200859ad)

Skill Hub，筛选为 Biomni Lab 策展的 Skills。

![Skill Hub 来源 Mine、Biomni Lab、Team 和 Community，带有 Overview、Files、Open in chat 和 Copy skill 操作。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-3-skill-hub-sources-and-actions.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=70afa5f4f9a98ae76951d9176bf1c110)

Skills 的来源以及你可以对它们执行的操作。

### 查看和复制 Skill

选择任意卡片打开 Skill，查看 Biomni 将遵循的确切内容：

* **Overview** 显示主要 markdown，即 Biomni 加载的指导内容。
* **Files** 列出整个包：`SKILL.md`、参考文献、脚本和示例。
* **More (⋯) → Open in chat** 启动一个附加了该 Skill 的任务。
* **More (⋯) → Copy skill** 创建你自己的可编辑版本，适用于 Biomni Lab、Team 或 Community Skill。这是将策展 Skill 适配到你实验室规范的最快方式。对你已拥有的 Skills 不显示此项。

![coexpression-network 的 Skill 详情页，包含 Overview 和 Files 标签页、包文件列表，以及显示 Open in chat 和 Copy skill 的菜单](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-detail.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=b8205e4d0281f050e79db70cc2547916)

Skill 详情页，Files 标签页和 More 菜单已打开。

## 自动附加 Skills 到项目

项目管理员可以将 Skills 自动附加到项目中每个新任务的首条消息。当团队始终使用同一工作流时，这很有用。

1. 选择项目名称旁的齿轮并选择 **Project settings**，或打开 **Settings → Projects** 并选择该项目。
2. 滚动到 **Auto attached skills** 并选择 **Add auto attached skill**。
3. 选择 Skills。更改会自动保存。

项目设置在任务创建时被捕获，因此更改仅适用于新任务，不适用于已有对话。成员仍可在任务中添加其他 Skills。

![项目设置的 Auto attached skills 部分，带有 Add auto attached skill 按钮](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-project-auto-attach.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=d3287f6dc1e107d01aa3a5c7a3e32fca)

项目设置中的自动附加 Skills。

![项目管理员为新任务设置自动附加 Skills；现有任务保留其启动时的 Skills。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-4-project-auto-attach.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=546e7618e110b45da6dacc621ad9fd9c)

自动附加的 Skills 仅适用于新任务。

## Skill 是什么

Skill 是 agent 的一组可泛化、灵活的指令：针对特定类型工作的打包工作流。Skills 的范围从单个狭窄步骤到完整的端到端分析不等。

```text theme={null}
cis-eqtl-analysis/
├─ SKILL.md
├─ references/
├─ scripts/
├─ examples/
└─ templates/
```

* **`SKILL.md` 是入口。** 它命名 Skill、说明何时使用，并告诉 agent 做什么。它是唯一必需的文件。
* **辅助文件是可选的。** References 存放详细方法和文献，scripts 处理小型确定性步骤如验证或文件转换，examples 和 templates 展示预期输出。
* **名称和描述决定何时使用。** Biomni 查看每个 Skill 的名称和描述，当你的请求匹配时加载完整指令。描述承载了大部分信号，因此请仔细编写。
* **你的 Skills 默认是私有的。** 你创建、上传或复制的 Skills 仅对你可见，直到你与团队分享或提交到 Community 发布。关于 Phylo 如何处理你的数据，请参阅[隐私政策](https://phylo.bio/privacy)。

![一个 Skill 文件夹，包含必需的 SKILL.md 和可选的 references、scripts、examples 和 templates；Biomni 扫描描述，加载匹配的 Skill 并在需要时打开辅助文件。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-1-anatomy-of-a-skill.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=4cc1df316513a37d388e2e4905e44220)

Skill 的内部结构以及 Biomni 如何使用它。

## 创建你自己的 Skill

在 Skill Hub 中，选择 **New skill**。你有三个起点：

* **Create with Biomni Lab** 在与 agent 的对话中构建 Skill。最适合新工作流。
* **Upload skill** 导入已有的 Skill 文件夹：`SKILL.md` 加上任何辅助文件。
* **Copy skill**，在 Biomni Lab、Team 或 Community Skill 的详情页上，为你提供一个可编辑的版本来改编。

![New skill 按钮打开，显示 Upload skill 和 Create with Biomni Lab](https://mintcdn.com/phylo/zbyIb9gGnwwgtfmB/images/skills-new-skill-menu.png?fit=max\&auto=format\&n=zbyIb9gGnwwgtfmB\&q=85\&s=0e6fb6c1f68db5a3c2b00161ac2c5af3)

New skill 菜单。

### 分阶段构建，然后创建

在写入任何内容之前先确定计划。Phylo 用以下四个提示来构建自己的 Skills：

1. **定义任务。** 让 Biomni 描述科学任务、其用例和边界，以及它与相关 Skills 的区别。加上"Do not create the skill yet."
2. **达成约定。** 让它提出所需输入、预期输出、假设、何时向你请求澄清以及何时停止。
3. **选择方法。** 让它审查可用工具和文献，然后命名批准的方法、参数和任何许可限制。
4. **创建，然后测试。** 只有现在才让它创建 Skill，然后[测试它](#test-before-you-rely-on-it)。在多次会话中而非一次长会话中迭代完善。

![通过 Biomni 创建、上传或复制 Skill，然后定义任务、约定输入输出、选择方法、创建并测试。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-5-ways-to-create-a-skill.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=709fcc6c42294f264aff9dda5a7c099a)

三种创建方式，然后四个构建阶段。

### 科学 Skill 应该标准化什么

目标是减少即兴发挥，使关键选择可见。

| 方面 | 需要标准化的内容 |
| - | - |
| **范围** | 它支持的分析和所需的输入。 |
| **方法** | 有效的方法和工具，以及科学家必须做出的选择。 |
| **检查** | 运行前的检查以及坏数据的停止条件。 |
| **报告** | 输出、参数、provenance 和局限性。 |

## 在依赖之前先测试

![标准化范围、方法、检查和报告；测试路由、执行和科学正确性，可选的科学审查需额外消耗积分。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-6-standardize-and-test.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=f0691b4322e2fac2982a4152b8c850f7)

需要标准化什么以及如何测试。

| 测试 | 检查内容 |
| - | - |
| **路由** | 显式和隐式请求能激活 Skill，包括模糊的请求。相邻请求（如 eQTL Skill 收到原始 reads）不会激活。 |
| **执行** | 小型有效数据集能到达预期输出。无效输入（如样本 ID 不匹配或缺少协变量）使 Skill 停止而非即兴发挥。 |
| **科学正确性** | 结果与批准的参考运行匹配，已知阳性信号和阴性对照表现如预期，重复运行在应该一致的地方一致。 |

Biomni 可以生成合成测试数据并帮助设计测试。对于重要工作，开启 **Auto scientific review**（**Settings → Personalization**），让第二个 agent 审计方法。它会消耗额外积分。参阅 [Scientific Review](https://docs.biomni.phylo.bio/features/scientific-review.md)。

### 快速提示

* 保持第一版本的范围尽量窄，只有在可靠运行后才扩展。
* 编写描述时包含正向和负向边界：它是 Biomni 决定 Skill 何时适用的主要信号。
* 在 `SKILL.md` 中声明参数，在输出中报告它们，并将每次失败转化为新的测试用例。
* 在每次分析中记录 Skill 版本，并在广泛使用修改后的 Skill 之前重新测试。

## 分享 Skill

你创建、上传或复制的 Skills 初始为私有。要分享你拥有的 Skill，在 Skill Hub 中打开它并选择 **More (⋯)**：

* **Share with team**（在团队工作区中）会立即将其提供给你的团队。在组织工作区中此项显示为 **Share with organization**，**Share with specific users** 也可用。
* **Make private** 停止分享。
* **Publish skill** 请求 Phylo 审查以发布到 **Community**。Skill 在审查完成前显示 **Publish pending**，之后显示 **Published** 或 **Publish rejected**。**Cancel** 撤回待处理或被拒绝的请求。Community 发布在组织工作区中不可用。
* 发布后，你的编辑保留在你自己的草稿中。**Republish** 提交它们进行新审查，**Unpublish** 从 Community 中移除该 Skill。

**Copy skill** 为你创建一份你拥有的独立副本。对原始版本的更改不会更新你的副本。

## Skills 还是 pipelines？

|  | Skill | Pipeline |
| - | - | - |
| **行为** | 引导式和探索性：agent 决定步骤 | 确定性和可重复：相同输入，相同输出 |
| **使用时机** | 正确路径取决于上下文、工作是探索性的，或输入多样需要解读 | 步骤已建立、执行必须一致，或样本大规模并行运行 |

它们配合使用效果最佳：Skill 可以准备、启动和检查 [pipeline](https://docs.biomni.phylo.bio/features/pipelines.md) 运行。当 Skill 反复走同一路径时，将该路径固化为 pipeline 并让 Skill 调用它。

![Skills 适配上下文，pipelines 大规模重复已建立的步骤，Skill 可以启动 pipeline 并检查其结果。](https://mintcdn.com/phylo/hnQ3ag3949XqypFV/images/skills-guide/fig-7-skills-or-pipelines.png?fit=max\&auto=format\&n=hnQ3ag3949XqypFV\&q=85\&s=67458da638221b80e4de83dfdc86fe67)

Skills 适配；pipelines 重复。Skill 可以启动 pipeline 并检查其结果。

> [card] [浏览 resources](https://docs.biomni.phylo.bio/features/resources.md)
>
> 可添加到请求中的数据库、工具和软件包。

> [card] [编写有效的请求](https://docs.biomni.phylo.bio/how-to-prompt.md)
>
> 添加工作流所需的上下文和约束。
