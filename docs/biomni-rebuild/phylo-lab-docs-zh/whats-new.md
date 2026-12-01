# 更新动态

> 按时间倒序查看 BioAgent（智生云算）最新产品能力与算力更新

在工作台左侧导航栏打开 **更新日志（铃铛图标）** 也可随时查看最新条目与已读状态。

## 2026-12-01 · 化学与 HPC 算力升级、帮助中心改版

- **HPC 工具目录扩充至 68 项**：`gromacs-gpu` 与 `gromacs-cpu` 正式转为 GA；新增 `gnina`（CNN 打分小分子对接，dev）与 `opengerminal`（靶向表位纳米抗体与 scFv 设计，dev）。
- **化学结构预览门控与格式扩展**：新增编译期开关 `enableKetcherPreviews`（默认关闭），并支持 `.ket`、`.rxn`、`.cdxml`、`.cml` 与 `.xyz` 结构文件上传与格式识别。
- **帮助中心升级**：新增药物化学化合物排序、DMPK 非房室药代动力学（NCA）分析、靶点安全性评估三篇端到端工作流指南，以及基因组与病理影像内置查看器文档。

## 2026-11-23 · 化学小分子工作流与 Adaptive 模式

- **表格与网格内嵌 2D 化学结构**：`.sdf`、`.csv`、`.tsv`、`.smi` 文件自动识别 SMILES 列并以 RDKit 2D 结构渲染，支持 Ketcher 分子编辑器绘制与 V2000 `.mol` 往返修改。详见[小分子与化学结构](/docs/features/chemical-structures)。
- **计算化学与自由能工具上线**：OpenFold3、OpenFE Plan / Run、REINVENT4、Chemprop、OpenMM 与 GROMACS 已纳入 BioAgent HPC 工具目录。
- **Adaptive 自适应选模**：启动任务时可选择 **Adaptive** 档位，按首轮问题长度、附件规模与对话轮次自动在轻量与高推理能力模型间切换。详见[模型与算力](/docs/features/models-and-compute)。

## 2026-10-28 · 幻灯片与矢量图在线编辑

- 任务生成的 HTML 幻灯片可在结果侧栏直接演示、双击改字并导出。
- 生成的 SVG 科研配图支持在工作台查看并下载原图或位图。详见[复核与检查结果](/docs/tasks/review-results)。
