# DMPK 科学家：完成可复核的 PK 分析

> 从血药浓度-时间数据表出发，生成方法与代码完全透明可核验的非房室（NCA）参数表、曲线图与正式报告

本实战演练面向 DMPK 与药代动力学科学家，展示如何在 BioAgent 中完成一次经得起审计的非房室模型分析（NCA）。BioAgent 不把计算藏在黑盒界面后：你先在计划阶段敲定计算规则，再在结果阶段逐行核验生成每个数值的代码，最终导出参数表、浓度-时间曲线与完整报告。

示例采用一组模拟单次口服给药研究数据：12 名受试者 24 小时内 10 个采样点，存为 `pk_study.csv`，每行一条采样记录（列名为 `subject`、`time_h`、`conc_ng_mL`、`dose_mg`）。实战时替换为你的真实数据即可。

## 1. 上传浓度-时间数据文件

在项目中点击 **+ Task** 新建任务，点击 **+ → Upload files**（或直接把 CSV 拖进输入框）。保持「每行一个采样点」的整洁格式，并在列名中写明物理单位（如 `time_h`、`conc_ng_mL`、`dose_mg`），避免智能体猜测单位换算。

详见[导入你的数据](/docs/data/bring-in-your-data)。

## 2. 明确下达 NCA 计算与绘图规范

在提问中提前写清需要输出的参数、AUC 积分规则、末端消除相选点要求以及绘图尺度，可省去多轮来回确认：

```text
请对 pk_study.csv 运行非房室药代动力学分析（NCA）。每行为一条采样记录，包含 subject、time_h、conc_ng_mL 和 dose_mg（单次口服给药）。
请为每位受试者计算 Cmax、Tmax、AUC0-t、AUC0-inf、末端半衰期（t1/2）与表观清除率（CL/F），并按几何均值和几何 CV% 汇总。
AUC 请采用 linear-up / log-down 梯形法，并明确报告每位受试者用于拟合末端消除斜率（lambda_z）的采样点。绘制个体及平均浓度-时间曲线（线性坐标与半对数坐标各一张），并生成含参数表和图表的完整报告。
```

按回车或点击 **Send** 发送。

## 3. 在计划卡片中锁定计算方法

如果存在会影响结果的细节（例如低于定量下限 BLQ 样本如何处理），BioAgent 会先提问澄清；随后展示多步执行计划并询问 **Does this plan look good to you?**。确认计划已准确包含 linear-up/log-down 规则与末端相判定标准后点击 **Yes, proceed with the plan**，如需微调直接回复修改即可。

## 4. 实时跟踪进度并随时纠偏

消息下方的状态行与右侧 **To-dos** 清单会实时推进。如果中途发现方法细节需要补充，直接发消息排队纠偏，无需推倒重来。

## 5. 检查参数表与半对数曲线

报告生成后点击 **Click to view full report** 在对话旁展开，并在 **Results** 打开各图表（点击 **Click to enlarge** 全屏查看）。建议**优先检查半对数坐标曲线**，肉眼确认每位受试者的末端消除相线性拟合是否合理。若要求以 SVG 输出图表，还可在内置图表编辑器中直接微调坐标轴标签与图例配色，见[在线编辑 SVG 科研图表](/docs/tasks/review-results#在线编辑-svg-科研图表)。

## 6. 核查每个参数背后的分析代码

点击回答上方的 **Show traces** 打开具体计算步骤，在 **Input** 卡片逐行审阅梯形积分、末端回归与几何 CV% 实现代码，在 **Output** 核对中间诊断日志。也可在 Results 中点击文件行的 **View source in trace** 直达对应步骤，或直接打开 **execution_trace** 目录下的 Jupyter Notebook（`.ipynb`）逐格复核。

## 7. 针对异常个体追问并触发科学复核

直接在当前任务中基于既有结果继续深挖；也可点击回答底部的 **Review** 发起独立科学复核：

```text
7 号受试者的末端消除相看起来偏短，请列出拟合 lambda_z 所选的具体时间点与校正 R²，并标出所有 AUC0-inf 外推比例超过 20% 的受试者。
```

## 8. 导出报告与可复跑代码包

在报告标签页点击 **Export → Save as Word** 或 **Save as PDF**；同时在 **Results** 顶部点击 **Download → Execution Trace** 下载包含全部 Jupyter Notebook 的 ZIP 包，确保报告与分析脚本一并归档备查。

## 常见问题

> [accordion] BioAgent 有专门的内置 NCA 黑盒模块吗？
>
> 没有。BioAgent 是在隔离 Notebook 环境中编写并运行透明可审计的 Python / R 分析代码，因此先在计划阶段锁定算法并在 **Show traces** 中核查代码尤为重要。

> [accordion] 可以在 BioAgent 之外本地复跑这套 PK 分析吗？
>
> 可以。在 **Results** 顶部点击 **Download → Execution Trace** 下载完整 Jupyter Notebook 压缩包，即可在本地 Python / R 环境中独立复现。

> [accordion] 除了 NCA，还能做房室模型拟合吗？
>
> 可以。在首条消息或后续追问中直接说明所需房室结构（如一房室/二房室口服吸收模型）及权重方式，并在执行计划与代码轨迹中核查模型方程和拟合优度。

## 相关指南

> [card] [运行任务](/docs/tasks/run-a-task)
>
> 回答澄清问题、确认执行计划并在运行中实时纠偏。

> [card] [查看与核验结果](/docs/tasks/review-results)
>
> 查找结果文件、审查执行代码并导出 Word / PDF 报告。

> [card] [导入你的数据](/docs/data/bring-in-your-data)
>
> 上传浓度-时间数据文件并附加到任务中。

> [card] [科学复核](/docs/features/scientific-review)
>
> 调用独立复核智能体对方法学与结论进行审阅。
