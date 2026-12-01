# 小分子与化学结构

> 在 BioAgent 中查看、绘制、编辑小分子结构，并在 3D 视图中检查蛋白与配体复合物

BioAgent 支持对化合物库进行 2D 结构渲染、通过 Ketcher 结构编辑器绘制并发送分子，以及对蛋白与配体结构文件进行 3D 预览。基因组轨道、质粒图谱与数字病理切片请见[查看基因组与病理影像文件](/docs/viewers/genomics-and-imaging)。

## 浏览化合物系列

| 文件格式 | 打开方式 |
| - | - |
| `.sdf` | 以 **2D 表格**、**2D 网格** 或 **3D 结构** 视图打开 |
| `.csv`、`.tsv`、`.smi`、`.smiles` | 自动识别 SMILES 列并就地渲染 2D 结构 |
| `.mol` | 默认使用 3D 结构视图；开启 `enableKetcherPreviews` 后提供 2D/3D Ketcher 联合预览 |
| `.ket`、`.rxn`、`.cdxml`、`.cml` | 开启 `enableKetcherPreviews` 后使用 Ketcher 结构预览，未开启时安全回退为文本预览 |
| `.pdb`、`.pdbqt`、`.cif`、`.mmcif`、`.mmtf`、`.mol2`、`.xyz` | 在 3D 结构视图中检查空间构象与对接姿势 |

## 绘制与编辑分子

1. 在任务输入框打开 **绘制分子**，或从任务结果文件的结构预览点击 **编辑分子**。
2. 在 Ketcher 画布中绘制或修改结构（固定导出标准 V2000 molblock）。
3. 选择保存方式：
   - **Save changes（原地替换）**：更新当前行结构，并在 **Keep values** 中勾选需要保留的关联属性列。
   - **Add as new molecule（新增分子）**：将新结构追加到文件末尾，不改动原始行。

> 仅任务结果文件在智能体空闲且体积在限制内时支持编辑；只读分享回放中的文件仅可预览。
