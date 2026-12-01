# 药物化学家：化合物系列分析与排序

> 将一组 SMILES 列表转化为经结构核查、在线校正并可导出交付团队的理化性质排序表

本实战演练面向药物化学研发人员，演示如何快速完成小规模候选化合物系列的理化性质画像。走完这 8 步后，你将得到带二维结构的排序结果表、在线校正过的化合物记录、三维蛋白-配体结合视图、完全透明可查的计算脚本，以及可直接导出分享的评估报告。

示例使用四个已上市公开激酶抑制剂：gefitinib、erlotinib、lapatinib 与 imatinib。随时可替换为你自己的化合物系列。

## 1. 粘贴 SMILES 系列并下达计算需求

在项目中点击 **+ Task** 新建任务。将化合物名称与 SMILES 按行粘贴到消息框，明确需要计算的理化指标、排序规则以及导出格式（同时要求保存 `.sdf` 文件，便于后续直接浏览化学结构）：

```text
请计算以下化合物的 MW、cLogP、氢键供体数（HBD）、氢键受体数（HBA）和 TPSA，并逐一检查是否满足 Lipinski 五规则。按 Lipinski 违规数升序、再按 TPSA 升序输出排序表，同时将结果保存为 CSV 和 SDF 文件。

gefitinib  COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1
erlotinib  COCCOc1cc2ncnc(Nc3cccc(c3)C#C)c2cc1OCCOC
lapatinib  CS(=O)(=O)CCNCc1ccc(o1)-c1ccc2ncnc(Nc3ccc(OCc4cccc(F)c4)c(Cl)c3)c2c1
imatinib   Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1
```

按回车发送。详见[运行任务](/docs/tasks/run-a-task)。

## 2. 审阅执行计划

若 BioAgent 先生成计划卡片，请核对指标清单、排序优先级与 CSV/SDF 产出格式是否与预期一致；如有出入，直接在消息框说明调整需求让其修订；确认无误后点击 **Yes, proceed with the plan**。

## 3. 以二维结构视图浏览结果

运行结束后，从右侧 **Results** 打开生成的 `.sdf` 文件，它会以 **2D table** 在对话旁展示每个分子的二维结构与理化数值；切至 **2D grid** 卡片网格可一目了然地逐个核对结构是否准确。生成的 CSV 文件同样会在 SMILES 列原位渲染二维结构。

详见[分子与化学结构](/docs/features/chemical-structures)。

## 4. 在线校正结构并重算

如果发现某个粘贴的 SMILES 漏了基团或键级有误：在表格中点击该结构上的铅笔图标（或在网格菜单选择 **Edit molecule**）打开内置编辑器修正，选择 **Save changes** 替换原条目（或 **Add as new molecule** 保留原记录）。为防止旧数值误标，替换结构默认清空同行旧属性，保存后直接让 BioAgent 重算即可：

```text
我已在 SDF 中校正了 lapatinib 的结构，请重新计算其理化性质并更新排序表。
```

也可以点击 **Add molecule** 补充新设计分子。

## 5. 在 3D 视图中检查结合构象

如需查看化合物与靶点蛋白的结合模式，点击消息框 **+ → Upload files** 上传公开 PDB 复合物结构（或对接产物 `.pdbqt`/`.cif`/`.mol2`），在侧栏点击即可于对话旁打开 Mol\* 3D 查看器，拖拽旋转、滚轮缩放聚焦结合口袋。对于化合物系列本身，可在 SDF 预览切换 **3D structure** 浏览三维构象。

## 6. 核查底层计算方法与代码

对外汇报前，点击回答上方的 **Show traces** 打开理化性质计算步骤，阅读 **Input** 卡片即可确认所用化学信息学工具包及 cLogP/TPSA 具体算法（如 Wildman-Crippen LogP）。也可在 Results 中点击文件行的定位图标（**View source in trace**）直达对应步骤，或通过 **Download → Execution Trace** 下载完整 Jupyter Notebook 存档。

## 7. 发起科学复核获取第二意见

点击最新回答底部的 **Review**，调用独立复核智能体评估指标选取、排序逻辑与边界条件是否合理，并根据反馈补充修正。详见[科学复核](/docs/features/scientific-review)。

## 8. 导出团队简报

让 BioAgent 整理成一页式结构化简报：

```text
请撰写一份一页式汇总报告，包含排序表、化合物结构说明、违反 Lipinski 规则的化合物及具体原因，以及每项理化性质的计算方法。
```

打开报告卡片，可划词点击 **Quote** 局部修改细节；审阅定稿后点击 **Export → Save as Word** 或 **Save as PDF** 导出分享。

## 常见问题

> [accordion] 可以直接上传文件而不是粘贴 SMILES 吗？
>
> 可以。将 SMILES 存为 `.smi`、`.csv` 或 `.sdf` 文件，通过 **+ → Upload files**（或 **My files in BioAgent**）附加到任务中再下达相同指令即可。

> [accordion] 为什么在线编辑分子结构后，同行原有计算值不见了？
>
> **Save changes** 默认清空同行其余属性以避免旧数值与新结构错配（除非你在 **Keep values** 手动勾选保留）。编辑完成后让 BioAgent 重新计算该行，或使用 **Add as new molecule** 保留原条目。

> [accordion] BioAgent 计算 cLogP 用的是哪种算法？
>
> 取决于当次运行的脚本。展开 **Show traces** 查看计算步骤的 **Input** 卡片即可看到完整代码；如果项目规范指定了特定方法，请在提问时直接写明。

## 相关指南

> [card] [分子与化学结构](/docs/features/chemical-structures)
>
> 查看、手绘与编辑小分子，以及在 3D 视图检查蛋白-配体复合物。

> [card] [运行任务](/docs/tasks/run-a-task)
>
> 发起任务、审阅计划并在执行中途纠偏。

> [card] [查看与核验结果](/docs/tasks/review-results)
>
> 核查每项数值背后的分析代码并导出 Word / PDF 报告。

> [card] [科学复核](/docs/features/scientific-review)
>
> 调用独立复核智能体对分析结论进行严谨审阅。
