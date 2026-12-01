# 药物化学：化合物系列性质分析与排序

> 将一组 SMILES 转化为可核验的理化性质排序表、2D/3D 结构视图与团队可读总结

本流程适用于需要快速评估先导化合物或苗头化合物系列的药物化学家。

## 1. 粘贴化合物系列并明确计算指标

新建任务后，将化合物名称与 SMILES 粘贴到输入框，并指明要计算的描述符、排序规则与导出格式（建议同时导出 CSV 与 SDF）：

```text
请为以下化合物计算 MW、cLogP、HBD、HBA 与 TPSA，并逐一检查 Lipinski 五规则违背数。
先按 Lipinski 违背数升序、再按 TPSA 升序排列，结果分别保存为 CSV 与 SDF 文件。

gefitinib  COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1
erlotinib  COCCOc1cc2ncnc(Nc3cccc(c3)C#C)c2cc1OCCOC
lapatinib  CS(=O)(=O)CCNCc1ccc(o1)-c1ccc2ncnc(Nc3ccc(OCc4cccc(F)c4)c(Cl)c3)c2c1
imatinib   Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1
```

## 2. 确认执行计划

在智能体给出计划卡片后，核对描述符定义、排序逻辑与输出文件名，确认无误再开始执行。

## 3. 用结构视图浏览与修订

1. 从任务结果打开 `.sdf` 或 `.csv`，在 2D 表格 / 网格中逐个核对结构。
2. 如需修改取代基或新增类似物，使用 Ketcher 编辑器原地保存或追加为新分子。
3. 对包含 3D 构象或对接姿势（如 GNINA / OpenFE / GROMACS 产物）的文件，在 3D 视图中检查结合口袋取向。

## 4. 核对计算代码并复核

查看执行记录中的 RDKit 脚本与参数，必要时触发 **科学复核（Scientific Review）** 检查异常值与边界条件，再导出总结交付团队。
