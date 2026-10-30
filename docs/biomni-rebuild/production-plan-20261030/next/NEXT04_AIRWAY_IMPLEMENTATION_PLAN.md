# NEXT-04 Airway 科研闭环实施规划（2026-10-30）

> 定位：**实施规划，不是科研验收通过**。全部 1,686 工作项的 `implementation_status = not_adjudicated`，发布状态 `NO_GO_until_implementation_and_candidate_validation_complete`；`validation-result.json` 的 `pass` 只表示映射结构通过，明确 `not_validated`：application behavior / scientific correctness / production readiness。
>
> 规范来源：`docs/biomni-rebuild/production-plan-20261030/` 下 `execution-backlog.json`、`task-contracts.json`、`frozen-acceptance-contracts.json`、`section-task-links.json`、`asset-task-links.json`、`LATEST_PLAN_RECONCILIATION_20261030.md`。
>
> 研究基线：`bff7cbd9`。语料规模：750 资产 / 143 Markdown / 2,415 正文分段（1,415 来自 86 份报告 + 1,000 来自 57 份 Markdown 附件）/ 41 任务 / 1,686 工作项；处置分布 implement 840、reference 328、correction 325、verification 193；P0 757、P1 929。

## 1. 范围

NEXT-04 = T16（artifact manifest 与权限下载）+ T17（冻结 Airway 输入与科学验收）+ T18（首个真实科研纵向闭环）+ T25（报告与离线复现包）+ T28（全面工具验证与独立科研评测）中**与 Airway 闭环相关的部分**。

- 仅属这五个任务的核心工作项：按任务计数 T16 17、T17 11、T18 10、T25 22、T28 36（合计 96，跨任务重复后**去重 55 个**）；另有 400+ 项与 T01/T28 等交叉的共享项，不因本规划而改变状态。
- 本规划只裁决：输入口径、脚本/环境、验收与证据的对应关系，以及 3 个最小可执行切片。**不改产品代码、不 commit、不 push、不宣称验收通过。**

## 2. 数据口径裁决（核心：823 vs 790 不能混算）

### 2.1 四个历史口径

| 口径 | 出处 | 检验基因数 | 设计 / 过滤 | 软件环境 | 结果 |
|---|---|---|---|---|---|
| E1 早期 agent 运行 | `rea-20261020/01_报告/Biomni实时运行抓证_20261020.md`（"Genes kept after filter: 16139 of 64102"） | 16,139 / 64,102 | `~ celltype + group`，表达过滤后 | 当次运行环境（未完整冻结） | padj<0.05 **4,081**（2,190 up / 1,891 down）；强效应 **951**；GSEA 25 通路 |
| E2 823 归档 | `rea-20261020/INDEX.md:389`；`03_证据数据/第49轮_DE分析实证/` | **22,369** | 预过滤后 DESeq2 + Wald + apeglm | **R 4.4.2**（DESeq2/apeglm 版本未在索引中冻结） | padj<0.05 且 \|log2FC\|>1 → **823**（454 up / 369 down）；Top：SPARCL1 +4.56、DUSP1 +2.94 |
| E3 "1018" | 仅出现在验收文本"823/1018 与 4081/951 按过滤收缩阈值分列" | 未定位 | 未定位 | 未定位 | **未裁决变体**：语料中找不到独立出处，禁止引用、禁止并入任何一组 |
| E4 790（T17 baseline-v2） | `audit_20261029/T17_AIRWAY_RECOMPUTE_20261030.md`、`tianhe-7239367-airway-summary.tsv` | **63,677** | `~ cell + dex`，reference `untrt`，contrast `trt_vs_untrt`，apeglm | **R 4.5.3 / DESeq2 1.50.2 / apeglm 1.32.0 / SE 1.40.0**，cn6162，OMP=1 OPENBLAS=1 | padj<0.05 且 \|shrunken LFC\|>1 → **790**（436 up / 354 down）；padj NA 46,895 |

### 2.2 裁决建议

1. **823 与 790 是两个不同实验，不可相加、不可互证、不可互称"复现"。** 差异至少三层：检验基因域（22,369 vs 63,677）、R/Bioconductor/DESeq2/apeglm 版本（4.4.2 vs 4.5.3 系）、过滤与独立过滤（independent filtering 改变 padj）。把 790 说成"复现 823 的 790 个子集"，或把 823 当 790 的科学真值，都是口径错误。
2. **唯一可接受的数值比较**：同一 arm、同一输入 hash、同一环境、同一脚本、同一 criterion 下的逐列 diff。已冻结容差（log2FC 1e-6 / padj 1e-12）只在 cn6162 同节点复现时成立；换节点产生 `fcc2c526…` 差异是 CPU/BLAS 路径，不是输入或代码差异（见 T17 复算报告），必须在证据中显式记录节点。
3. **4081/951 是第三个 arm**（16,139 过滤 + `~ celltype + group`），单独冻结；951 是"强效应"子集，不是 823/790 的同口径阈值结果。
4. **1018 在回到原文前不得出现在报告、图表或验收表**；当前状态记为 `unresolved_variant`。
5. **64,102 vs 63,677 本身就是输入差异**：早期报告用 64,102 基因域，airway 1.30.0 导出为 63,677。任何"823 vs 790"的解释必须先声明这一层，否则归因错误。
6. **CSV/TSV 口径**：权威输入是 `airway_rawcounts.csv`（SHA-256 `69d93e59…`）与 `airway_metadata.csv`（`c026c228…`）；TSV 为派生文件（`tr ',' '\t'`）。旧 `export-contract/counts.tsv` 的 SHA-256 `407b9f8d…` 必须与派生 TSV 完全一致；metadata 旧 3 列、新 4 列（多 `geo_id`），模型只读前 3 列，差异必须记录而非静默丢弃。
   - 风险：`tr` 不是 CSV 解析器，当前成立仅因数据无引号内逗号；切片 S1 必须断言 `NF=9`、无 CR、行数 63,678。

### 2.3 结论口径（写进报告的方式）

报告必须并排列出 arm 表（E1/E2/E4；E3 标 unresolved），每行给：输入 hash、gene universe、设计、软件版本、criterion、DEG/up/down、节点、结果文件 hash。**禁止**出现单一"Airway 显著基因数"而不带 arm 标签；**禁止**把 823 硬编码为期望值（`frozen-acceptance-contracts` A04 已明确"不能强制 823 行"）。

## 3. 工作项映射（id / acceptance / evidence_required）

> 完整 acceptance/evidence 原文见 `execution-backlog.json`；下表为 Airway 闭环直接相关的核心项与要点。`disposition`：implement / verification / correction / reference。

### 3.1 T17（11 项，全部直接相关）

| work_item | disposition | 验收要点 | 证据要点 |
|---|---|---|---|
| WP-780ebf6245bd | correction | 64102×8 输入 hash 可追溯；823/1018 与 4081/951 按过滤收缩阈值分列；不要求固定 DEG 数/PCA 分离 | 输入 manifest、独立重算、QC 与差异说明 |
| WP-c86482c15186 | correction | 同上（1.3 DE 完整结果段） | 同上 |
| WP-67008a65302b | correction | 同上（结论段） | 同上 |
| WP-4acddbbf85e8 | correction | 同上（实测案例段） | 同上 |
| WP-e672e10ebfef | correction | 输入/设计/过滤/注释/数据库版本固定；GSEA/ORA 逐表重算；不给通路方向预设正确答案 | 独立重算及通路版本、结果差异表 |
| WP-4bed073774ae | verification | **CSV/TSV 对应关系可校验；823 与 790 不同实验分开；结果逐列对照锁定基线；报告结论可由代码/输入重算** | 输入 hash、R 脚本与 sessionInfo、数值 diff、图表及 run 谱系 |
| WP-7a476da48bc1 | implement | 评测输入与答案不进入 agent 检索；每项分数有完整样本分母与运行版本；已有答案暴露不得称盲测 | 数据来源与划分 hash、冻结评测协议、逐样本结果 |
| WP-4456c31be973 | reference | 源路径/章节/版本可追溯；引用不计为本项目实现或验收通过 | 同 WP-7a476… |
| WP-7f7ea8850692 | implement | 22,935,521 与 subset 4M 分母分开；下载来源/许可/hash 与选取规则齐全 | bff7cbd9 第 56 轮 worked_example 7–15 行 + 实现/验证记录 |
| WP-940ec5d12a9d | implement | 同上（chr22 release112 独立 oracle 包） | 同上 16–23 行 |
| WP-d19dbb667433 | implement | 不沿用旧 oracle 数值；真实多样本全基因组合并后再进入科学设计校验 | 同上 69–72 行 |

### 3.2 T16（17 项，Airway 产物链路相关）

| work_item | disposition | 验收要点 | 证据要点 |
|---|---|---|---|
| WP-271ef9f7bdfa | implement | 下载权限与原 run 一致；notebook 引用不依赖宿主绝对路径 | 执行 notebook 作为 run artifact + 校验和 |
| WP-227a166fd558 / WP-dbf9a188b75f | implement | path 精确匹配；下载 hash/bytes 可校验；过期预签名可重签；跨组织拒绝 | lineage 与五种 Nextflow 报告转稳定 artifact ID |
| WP-22abc8c4cf78 | verification | 每件非空可解析；17 结果/12 下载与另一 36 结果分列；报告数值源于表 | 结果表、normalized counts、图件、RDS、PLAN 入 artifact |
| WP-242d76658c18 / WP-65689d739b3b | implement | 图表非空可解析；数值从表重算；失败不伪成功；含脚本/环境/输入/输出 manifest | PDF 报告与复现包；引擎失败/超时明确降级 |
| WP-6de30cc2613a / WP-6fa1dc32f1a0 | implement | 数值可从表重算；PNG/SVG/PDF 无裁切；示意图不生成实验数据 | 真实 metrics 与 artifact 生成四图组 |
| WP-04f48c901602 | implement | 每产物有 hash/来源；DE 入口拒绝把 TPM 冒充原始计数 | counts/TPM/QC/BAM/bigWig 收集 |
| WP-af17634caf31 / WP-7c18de78319d | implement | STAR 特殊行不入矩阵；每图表来源可追溯；缺件明确失败 | 计数矩阵/基因 metadata/QC/PDF/README manifest |
| WP-126fd063e07a / WP-626c93645020 | implement | zip 可重放且 manifest 完整；未 HPC 运行明确注明 | 最终 repo/zip/reports/比较结果/验证等级 |
| WP-7e88d7894a06 / WP-53f4534918c6 | verification | 零字节/丢失产物不能标完成；testdata 路径仅登记引用 | fetchngs 八产物与会话 49 文件索引 |
| WP-110e26bb6803 | implement | 每值可追溯 run/参考/分母；无 BAM 或 truth 标 not_compared 而非 0 | VCF/index/concordance/QC/图件/PDF manifest |

### 3.3 T18（10 项，闭环与独立重算）

| work_item | disposition | 验收要点 | 证据要点 |
|---|---|---|---|
| WP-780ebf6245bd / WP-c86482c15186 / WP-67008a65302b / WP-4acddbbf85e8 | correction | 64102×8 hash 可追溯；不同口径分列；不预设 DEG 数 | 输入 manifest、独立重算、QC 与差异说明 |
| WP-22abc8c4cf78 | verification | 17 结果/12 下载与另一 36 结果分列；数值源于表 | artifact 入库与下载 |
| WP-e672e10ebfef | correction | 版本固定；GSEA/ORA 逐表重算；不预设通路方向 | 独立重算 + 结果差异表 |
| WP-4bed073774ae | verification | CSV/TSV 可校验；823/790 分开；逐列对照 | 输入 hash、sessionInfo、diff、run 谱系 |
| WP-50350806ea2e / WP-e90fab74a41a | verification | 真实输入有来源/hash；正例产物齐全；错参考负例阻断；不预设显著结果 | chr22 airway、四样本 Salmon、小鼠 build 错配三场景 |
| WP-d029a3e41ed6 | verification | 正例与错 build/缺 truth/错 model 负例；保留失败与成本；独立重算关键指标 | 短读 WES 双 caller、VCF-only、HG002 WGS truth |

### 3.4 T25（22 项，报告与复现包）

核心与 T16 重叠（artifact、PDF、manifest、比较 spec）。本规划要求的额外口：

| work_item | disposition | 验收要点 |
|---|---|---|
| WP-2798bd35b23b | implement | 各图数值可重算；零结果/缺数据不画虚构图；标签与分母可辨 |
| WP-33b7246ce76e | implement | 提取文本与所有页面可读；页数/5KB 只作结构检查，不是质量或科学通过 |
| WP-d36575f2ec72 / WP-1762105a7700 | implement | 缺文件/列须修 spec 后复测；identical/differs/not_compared 分开，不自动等于科学等效 |
| WP-4bed073774ae | verification | 同 T17：输入/过滤/版本/容差冻结，823 与 790 分开 |

### 3.5 T28（36 项，Airway 相关子集）

| work_item | disposition | 验收要点 |
|---|---|---|
| WP-7a476da48bc1 / WP-4456c31be973 | implement / reference | 评测输入与答案隔离检索；分数有完整分母与版本；答案暴露不得称盲测 |
| WP-7f7ea8850692 / WP-940ec5d12a9d / WP-d19dbb667433 | implement | chr22 4M oracle 包冻结；22,935,521 与 4M 分母分开；accession 替换生成新 manifest |
| WP-d2ae62b655fb / WP-03a4ee7ea72f | correction | DbQA520/SeqQA600/HLE52 共 1,172 题来源 manifest + 独立 held-out；不同基准保留差异 |
| WP-b17d37c54c74 / WP-1fa4e0af9837 | implement | HLE/LAB-Bench 题集与洗牌 seed 锁定；拒答标签与 accuracy/coverage/refrain 独立重算 |
| WP-dca399f8564a / WP-26d2b6c0589b | verification / implement | 函数调用评分精确匹配；结构化提取与真实结果分开，保留解析失败/拒答 |

> T28 其余 25 项属 variant calling / 评测框架（WES、WGS、GIAB 等），不在 Airway 切片内，不得因本规划被标完成。

## 4. 任务 → 数据/脚本 → 验收 → 证据

| 任务 | 需要的数据/脚本 | 验收 | 证据 |
|---|---|---|---|
| T17 | `airway.RData`（SHA-256 `98d05e82…`）；`airway_rawcounts.csv`（`69d93e59…`）/`airway_metadata.csv`（`c026c228…`）；`export_airway_counts.R`、`convert_airway.sh`、`check_airway.R`、`airway-baseline-v2.R`；r_bio 环境 R 4.5.3 | 输入/来源/环境三证齐全；790 在 cn6162 精确复现；823 作为独立 arm 说明 | `T17_AIRWAY_PROVENANCE_20261030.json/.md`、`T17_AIRWAY_RECOMPUTE_20261030.md`、`tianhe-7239367-airway-session-info.txt`、`tianhe-7239367-airway-summary.tsv`、cn6162 结果哈希 `4a4a3abb…` |
| T16 | 真实 run 的 notebook、结果表、图件、PDF、PLAN；artifact store | 每件 hash/bytes/mime/来源；稳定 artifact ID；跨组织下载拒绝；过期预签名可重签 | manifest JSON + 下载负例 + run/artifact 谱系 |
| T18 | 上传→审批→claim→执行→恢复→下载全链；chr22/Salmon/小鼠 build 负例 | 全链一次跑通；失败/取消/修订各有证据；独立重算关键统计 | e2e 运行记录、SSE/DB 行、失败与成本、独立 R 重算 diff |
| T25 | 结果表 → 报告模板 → PDF/SVG/PNG；复现包 zip | 报告数值从表重算；zip 实际 replay 才可标"可复现"；无占位图 | 报告、图件 hash、replay 日志、manifest |
| T28 | held-out 题集、划分 hash、评测协议、chr22 oracle | 开发/held-out 隔离；逐样本分母；失败与成本保留；不得盲测名义 | 评测协议、逐样本结果、失败台账 |

## 5. 三个最小可执行切片

> 全部在**隔离环境**执行；未执行即 `blocked`，不得以静态检查替代。切片均不修改产品代码。

### S1 — 输入冻结与 CSV/TSV 等价（T17 前置，~5 分钟）

- **输入**：`/vol8/home/hnyy_lc/t22-smoke/airway-data/{airway.RData,airway_rawcounts.csv,airway_metadata.csv}`（本地镜像：`E:\ResDomain\audit_20261029\airway-real-20261030\` 与 `airway-pkg-1.30.0\airway\data\airway.RData`）。
- **命令**：
  ```bash
  cd /vol8/home/hnyy_lc/t22-smoke/airway-data
  sha256sum airway.RData airway_rawcounts.csv airway_metadata.csv
  tr ',' '\t' < airway_rawcounts.csv > airway_rawcounts.tsv
  tr ',' '\t' < airway_metadata.csv  > airway_metadata.tsv
  sha256sum airway_rawcounts.tsv airway_metadata.tsv
  wc -l airway_rawcounts.tsv airway_metadata.tsv          # 63678 / 9
  awk -F'\t' 'NR==1{print "cols="NF} NR>1 && NF!=9{print "BAD_ROW",NR}' airway_rawcounts.tsv | head
  grep -c $'\r' airway_rawcounts.tsv airway_metadata.tsv  # 0 / 0
  diff <(cut -d, -f1-3 airway_metadata.csv | tr ',' '\t') airway_metadata.tsv
  ```
- **预期**：RData `98d05e82…`、counts.csv `69d93e59…`、metadata.csv `c026c228…`；counts.tsv `407b9f8d…`（须等于旧 export-contract/counts.tsv）；TSV 63,678 行 × 9 列、metadata 9 行 × 4 列；无 CR；前 3 列 diff 为空。
- **失败判据**：任一 hash 不符、出现 `BAD_ROW`、行数/列数不符、或 diff 非空 → 停止，不进入 S2。

### S2 — cn6162 精确复现 790（T17 核心，~10 分钟）

- **输入**：S1 的 TSV；`airway-baseline-v2.R`（`/vol8/home/hnyy_lc/v4-final-20261030/source/scripts/biomni-audit/`）；r_bio 环境。
- **命令**：
  ```bash
  srun --nodelist=cn6162 --cpus-per-task=1 --mem=8G --time=00:30:00 bash -lc '
    export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
    R=/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/r_bio/bin/Rscript
    "$R" --vanilla /vol8/home/hnyy_lc/v4-final-20261030/source/scripts/biomni-audit/airway-baseline-v2.R \
      --counts   /vol8/home/hnyy_lc/t22-smoke/airway-data/airway_rawcounts.tsv \
      --metadata /vol8/home/hnyy_lc/t22-smoke/airway-data/airway_metadata.tsv \
      --outdir   /vol8/home/hnyy_lc/v4-final-20261030/airway-independent-cn6162-rerun
    sha256sum /vol8/home/hnyy_lc/v4-final-20261030/airway-independent-cn6162-rerun/airway_baseline_results.tsv
  '
  ```
- **预期**：结果表 SHA-256 `4a4a3abb98ad227470131a3c627b6d284556cc6671d74fc382d87b1dc1af3b27`；summary 790 / 436 up / 354 down / padj NA 46,895；sessionInfo 为 R 4.5.3 + DESeq2 1.50.2 + apeglm 1.32.0。
- **失败判据**：hash 不符时先核对节点（非 cn6162 已知会不同）、CPU/BLAS 环境与 locale；仍不符则记 `failed`，不得改容差迎合结果。

### S3 — 产物 manifest + 报告数值重算（T16+T25 最小，~5 分钟）

- **输入**：S2 的 outdir（结果表、normalized counts、图件、PDF、sessionInfo）。
- **命令**：
  ```bash
  cd /vol8/home/hnyy_lc/v4-final-20261030/airway-independent-cn6162-rerun
  find . -type f -printf '%P\t%s\n' | sort > files.tsv
  : > manifest.tsv
  while IFS=$'\t' read -r p s; do
    printf '%s\t%s\t%s\n' "$(sha256sum "$p" | cut -d' ' -f1)" "$s" "$p" >> manifest.tsv
  done < files.tsv
  test -s manifest.tsv && ! awk -F'\t' '$2==0{print "ZERO",$3}' manifest.tsv | grep -q ZERO
  # 从结果表重算，不得从 summary 复制
  awk -F'\t' 'NR==1{for(i=1;i<=NF;i++)h[$i]=i} NR>1{ \
    padj=$h["padj"]; lfc=$h["log2FoldChange"]; \
    if(padj!="NA" && padj+0<0.05 && (lfc+0>1 || lfc+0<-1)){n++; if(lfc+0>0)u++; else d++}} \
    END{print "n="n" up="u" down="d}' airway_baseline_results.tsv
  ```
- **预期**：manifest 覆盖 outdir 每个文件、无 0 字节、每行有 hash；重算 `n=790 up=436 down=354`，与 `summary.tsv` 完全一致；报告引用的图件均在 manifest 中且可解析（`file`/`pdfinfo` 非空）。
- **失败判据**：存在 0 字节/缺失文件；重算与 summary 不一致；图件无法解析；报告数字无法回溯到表 → 该项 `blocked`，不得用示意图补位。

### 不计入切片的 823 复现

E2/823 的复现需要 Round 49 归档的 `dds_object`/`PLAN.md` 与 R 4.4.2 环境（DESeq2/apeglm 同版本）+ 22,369 检验基因的预过滤规则。**当前缺这些冻结件，823 只能作为归档参照**；不得用 790 环境"复现 823"后声称闭环。补齐后单列 arm，不并入 E4。

## 6. 缺口与需外部提供

| 缺口 | 影响工作项 | 需要谁提供 |
|---|---|---|
| E2/823 的 `dds_object`、PLAN、R 4.4.2 + DESeq2/apeglm 历史版本、22,369 预过滤规则 | T17 WP-e672…、WP-4bed…、T18 correction 组 | 第 49 轮归档持有人 / 研究线 |
| "1018" 的独立出处与原 criterion | T17 验收文本、T25 报告 | 研究线（找不到则永久标 unresolved，不进报告） |
| cn6162 Slurm 配额、节点可用性、`/vol8` 挂载、r_bio 环境 | S2、T17、T18 | 天河/HPC 管理员 |
| 真实审批账号、run、artifact store、跨组织账号（负例） | T16、T18 | 平台/运维 + 安全 |
| 报告渲染器与 PDF 引擎（失败/超时降级路径） | T25 | 产品工程 |
| held-out 题集与检索隔离环境 | T28 WP-7a476…、WP-d2ae… | 评测线 |
| 64,102 基因域对应的旧包/注释版本 | 口径解释 | 研究线 |

## 7. 风险与红线

1. **不得混算**：823、1018（未决）、4081/951、790 各自独立成 arm；报告必须带 arm 标签、输入 hash、环境与 criterion。
2. **不得硬编码 DEG 数**：790 不是科学真值，只是该 arm 在该环境下的结果；A04 已明确"不能强制 823 行"。
3. **不得跨节点伪造一致性**：非 cn6162 的 hash 差异必须如实记录，不能改容差或换节点凑 hash。
4. **报告数字必须从表重算**；示意图不得生成实验数据，空图不得补位。
5. **未运行 = blocked**；`node --check`、静态扫描、结构校验都不构成科研验收。
6. **证据必须可定位**：commit/输入 hash/命令/结果/负例五件套；本规划自身不产生任何验收状态变更。

## 8. 附：55 个核心工作项 id（按任务，含跨任务重复）

- **T17（11）**：WP-780ebf6245bd、WP-c86482c15186、WP-67008a65302b、WP-4acddbbf85e8、WP-e672e10ebfef、WP-4bed073774ae、WP-7a476da48bc1、WP-4456c31be973、WP-7f7ea8850692、WP-940ec5d12a9d、WP-d19dbb667433
- **T18（10）**：WP-780ebf6245bd、WP-c86482c15186、WP-22abc8c4cf78、WP-67008a65302b、WP-4acddbbf85e8、WP-e672e10ebfef、WP-4bed073774ae、WP-50350806ea2e、WP-e90fab74a41a、WP-d029a3e41ed6
- **T16（17）**：WP-271ef9f7bdfa、WP-7e88d7894a06、WP-53f4534918c6、WP-227a166fd558、WP-dbf9a188b75f、WP-e60c9a10b653、WP-242d76658c18、WP-65689d739b3b、WP-22abc8c4cf78、WP-04f48c901602、WP-126fd063e07a、WP-af17634caf31、WP-6de30cc2613a、WP-626c93645020、WP-7c18de78319d、WP-6fa1dc32f1a0、WP-110e26bb6803
- **T25（22）**：WP-271ef9f7bdfa、WP-7e88d7894a06、WP-53f4534918c6、WP-227a166fd558、WP-dbf9a188b75f、WP-e60c9a10b653、WP-242d76658c18、WP-65689d739b3b、WP-22abc8c4cf78、WP-4bed073774ae、WP-04f48c901602、WP-126fd063e07a、WP-d36575f2ec72、WP-af17634caf31、WP-6de30cc2613a、WP-626c93645020、WP-1762105a7700、WP-7c18de78319d、WP-6fa1dc32f1a0、WP-110e26bb6803、WP-2798bd35b23b、WP-33b7246ce76e
- **T28（36，Airway 相关子集）**：WP-7a476da48bc1、WP-4456c31be973、WP-7f7ea8850692、WP-940ec5d12a9d、WP-d19dbb667433、WP-d2ae62b655fb、WP-03a4ee7ea72f、WP-b17d37c54c74、WP-1fa4e0af9837、WP-dca399f8564a、WP-26d2b6c0589b；其余 25 项为评测框架/variant calling，不属 Airway 切片。
