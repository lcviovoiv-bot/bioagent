# 审查中未验证事项的验证记录（2026-10-10）

本文记录对 `docs/` 之外的代码审查中四项"未验证"结论的实际核对结果。所有操作均为只读（天河 `--dry-run` 求解、生产机只读 `git`/`grep`、本机跑测试），没有在生产机或 `/data/projects` 写入任何内容。

## ① 天河 aarch64 上 R 与 Bioconductor 绘图包的可安装性

环境：`ln2`（`aarch64`），`micromamba 2.9.0`，根 `~/biomni-e1`，环境目录 `~/biomni-e1/mamba-root/envs/`。

**已存在的环境（纠正此前"R 仍在安装"的说法）**

| 环境 | 解释器 | 已有绘图相关包 |
| --- | --- | --- |
| `r_bio` | R 4.5.3 (`aarch64-conda-linux-gnu`) | ggplot2 4.0.3、ggrepel、ggridges、patchwork、cowplot、survival、clusterProfiler 4.18.4、enrichplot 1.30.5、ggtree 4.0.5、DESeq2、edgeR、limma |
| `biomni_e1` | Python 3.11.16 | matplotlib 3.11.2、seaborn 0.13.2、adjustText、lifelines、pandas 3.0.6、numpy 2.1.0、scipy、statsmodels、gseapy、pydeseq2 |
| `sc_quant` | 无 python/Rscript | 空壳，未使用 |
| `salmon110` | 未检查 | 未检查 |

`r_bio` 缺少：ComplexHeatmap、EnhancedVolcano、survminer、svglite、ragg、Cairo、circlize、maftools。`biomni_e1` 没有 scanpy / squidpy。

**dry-run 求解结果（不安装任何东西）**

- 联网：ln2 无直连互联网（DNS 无法解析镜像域名）。经反向 SOCKS `127.0.0.1:18095` 访问清华镜像返回 200；`127.0.0.1:18081` 是云端 agent 链路，仅放行 `biogenius.online`，不可用于装包。
- 单次组合求解成功：`r-base=4.5`、ggplot2、ggrepel、svglite、ragg、Cairo、viridis、scales、ggbeeswarm、ggridges、patchwork、cowplot、survminer 0.5.2、survival、circlize 0.4.18、**ComplexHeatmap 2.26.1**、**EnhancedVolcano 1.28.2**、clusterProfiler、enrichplot、**maftools 2.26.0**、ggtree 4.0.5。共 372 个包、下载 185 MB，用时 60 s。
- **`bioconductor-plotgardener` 在 bioconda `linux-aarch64`/`noarch` 上不存在**（求解报 does not exist）。基因组轨迹图不能依赖它。
- 早先分组求解出现 `exit=124`，原因是 4 次求解各自经 SOCKS 重复下载 flat repodata 超时，不是依赖冲突；合并为一次求解后通过。

结论：R 绘图栈在天河 aarch64 上**可以安装**，除 plotgardener 外全部满足。这只证明求解通过，**不等于包能正常出图**（运行期的 Cairo/字体/系统库需要在天河上实际渲染验证）。

## ② 线上生产服务与本地 HEAD 的一致性

- 云主机 `VM-0-16-ubuntu`，应用目录 `/opt/biogenius/app`（属主 `biogenius`，权限 `drwx------`，仅 root/biogenius 可读，需要 `sudo -n`）。
- 线上 `HEAD=5d73002`，分支 `main`，提交日期 2026-10-09 12:17，标题 `Publish first-wave GEO pages ... (#112)`。
- 线上**不包含**本地 `main`（`014a800`）和审查起点 `6fc25a4`：这两个对象在线上仓库里不存在（`Not a valid object name`）。
- 线上工作区有 **184 个未提交变更文件**。`.next/BUILD_ID` 构建于 2026-10-09 21:27，晚于 HEAD 提交，说明线上运行的是带本地修改的构建。
- `HPC_ADAPTER="tianhe-yh"`，`biogenius.service` 与 `biogenius-gateway.service` 均为 active。

结论：**线上代码与本地仓库不一致，且线上有大量未入库修改。** 本报告对线上行为的任何推断都只能基于本地代码，不能保证与线上一致。部署前需要先弄清这 184 个文件，避免覆盖。

## ③ 测试基线（本地 Windows，`main` @ `014a800`）

`npm test`：795 个测试，748 通过，**46 失败**，1 跳过，耗时约 420 s。`main` 本身不是绿的。

失败集中在 22 个测试文件，其中 `wgs-wes-call`（12）、`sqlite-additive`（7）、`plot-volcano`（4）最多。

本机环境导致的失败（不代表产品缺陷）：

- `python3` 解析到 Microsoft Store 占位程序，Python 子进程无输出，断言表现为 `undefined`。
- 本机 Python 3.14 未安装 matplotlib / numpy，`plot-volcano` 相关用例失败。
- `spawnSync npx ENOENT`、`bash` 是 WSL 启动器、临时目录 `EPERM`，涉及 `sqlite-additive`、`control-proxy` 等。
- 没有 `Rscript`。

因此：**这台机器不能作为 Python/R 绘图代码的可信测试环境。** TypeScript 单元测试可以对照 46 个失败的基线做回归比较；Python/R 绘图必须在天河（或 Linux 开发机）上验证。`bioserver` 在本次检查时 SSH 超时，未能使用。

## ④ 随机数与种子的实际使用

- `src/lib/plan/analysis-script.ts` 生成的交付 `analysis.py`：设置 `random.seed(SEED)` 但之后没有任何随机调用，种子对结果无影响。
- `src/lib/plan/plot_figures.py`：不使用随机数。
- 天河 `pipelines/tianhe/analysis.py`：自带 `kmeans(points, k, seed=1)`，使用 `random.Random(seed)`，**结果是确定的**。但三处调用（`scrna`、`flow`、`spatial-domains`）都用默认 `seed=1`，**从未接收计划种子**。
- TS runner：`mulberry32` 使用固定种子（7、17）或调用方传入的种子。

结论（修正此前表述）：交付物里展示的种子（由 `planId` 哈希得到）和天河实际使用的种子（固定 1）**是两个不同的数**。重复运行结果一致，所以分析本身可重复；但交付的"种子"字段不能解释结果，属于溯源信息不准确，而不是不确定性。

## 5. 更正（实现阶段发现）

此前评审里的「259 个图种、28 个渲染族、3D/分子/MSA/系统发育树回退为通用散点图并计费」**在本仓库 main 中不成立**，也不在生产机 `src/lib/plot/` 里：

- `PLOT_KINDS` 只有 `volcano | pca | bar`（`src/lib/plot/captions.ts`），仓库内没有 `kind-family.ts`。
- 实际存在的绘图缺陷：
  1. 天河 `plot_pro`（`pipelines/tianhe/analysis.py`）只画玩具火山图：前 80 行、无坐标轴、阈值写死、忽略 `kind`。
  2. `runPlot` 里 `pca` 实际画的是「样本均值柱状图」，kind 与图不符。
  3. `runPlot` 在 matplotlib 失败时静默改用 TS 手写 SVG，交付物不报告降级。
  4. `local-analyze` 在出图失败后吞掉异常，仍交付表格并结算。
  5. `plot-pro-v1` 的 TS 实现（`real/runners/plot-pro.ts`）有真实统计，但 SVG 无坐标轴刻度、字号 8–15px、`sans-serif`、无 PDF。
- 统计部分（PCA、KM、log-rank、Welch）是真实计算，不是占位。

据此，优化范围收敛为上述 5 项，而不是「拒绝 259 种里的不支持图种」。