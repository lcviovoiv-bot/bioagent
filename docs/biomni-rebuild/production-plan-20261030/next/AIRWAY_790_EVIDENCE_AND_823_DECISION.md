# Airway 790 正式证据包与 823 追查/范围决策（2026-10-30）

> 性质：**证据整理与范围决策文档**。不改变任何工作项 `not_adjudicated` 状态，不构成 A01–A17 科学验收，不构成发布门禁通过。
> 关联：`NEXT04_AIRWAY_IMPLEMENTATION_PLAN.md`、`T17_AIRWAY_PROVENANCE_20261030.md`、`T17_AIRWAY_RECOMPUTE_20261030.md`、`T17_S1_S3_EVIDENCE_20261030.md`。

## 0. 结论摘要

| 项 | 结论 |
|---|---|
| 790 基线证据 | **完整度：高（可复核）**。输入/环境/节点/结果 hash/重算五件套齐全，cn6162 精确复现；两处小缺口见 §2.6 |
| 823 复现 | **未复现**。Round 49 归档结果/PLAN/基因域已找到（22,369 基因在现导出中 100% 命中），但 R 4.4.2 包版本锁、原始 64,102 上传件、dds/脚本缺失 |
| 823 vs 790 | **不同实验，不可混算**（基因域、设计、R 版本均不同） |
| 发布门禁 | **保持未通过**（NO_GO），直至 §5 端到端链路与 §4 用户裁决完成 |

## 1. 790 基线固定（E4，arm ID：`airway-baseline-790@cn6162`）

### 1.1 输入文件

| 文件 | 字节数 | SHA-256 | 行×列 | 说明 |
|---|---:|---|---|---|
| `airway_rawcounts.csv` | 2,287,691 | `69d93e59052f921cea64b82f9b207aebde9d6b9532a9d12cdba4a06ad5391736` | 63,678 × 9 | 表头 + 63,677 基因；`gene_id` + 8 样本 |
| `counts.tsv`（派生） | 2,287,691 | `407b9f8dfe619580b3b0bbaa0464aad7943e10deff4bae0e57c8a42f63ba5bb6` | 63,678 × 9 | `tr ',' '\t'` 派生；与旧 `export-contract/counts.tsv` 完全一致 |
| `airway_metadata.csv` | 331 | `c026c2282ccd03e6c4a5a1012664ad946d97aadbea95d4b44a980dec2d8a2e45` | 9 × 4 | 表头 + 8 样本；`sample,group,celltype,geo_id` |
| `metadata.tsv`（派生） | 331 | `b0b998498804c6cfc0db208c8f44b9dd15977933c286b5c7e5da6ef6364f166c` | 9 × 4 | 同上 |
| `metadata-3col.tsv` | 236 | `c6fa1a18ae2a9686754775b4fcb0f0029f74f4fed2252bb15536515dbc123ecd` | 9 × 3 | 与旧 3 列 `diff -q` 为空 |
| `airway.RData`（来源） | 5,651,312 | `98d05e82867ae4bed92295eb8863ab6c1aa694876f2b29b455c30a559f801cd0` | 63,677 × 8 | Bioconductor 3.22 `airway` 1.30.0（包 tarball `78f2179b…`） |

样本（8 个，4 对 cell line）：`SRR1039508/509/512/513/516/517/520/521`；control/treated 各 4。

### 1.2 行数与基因列口径（63,678 行 vs 63,677 基因）

- `counts.tsv` **63,678 行 = 1 行表头 + 63,677 个基因**；`n_genes=63,677` 指基因数，不是行数。报告/表头不得写成"63,678 基因"。
- 首列名 `gene_id`，值为 Ensembl ID（`ENSG…`）；8 个样本列名即 SRR 号，与 metadata `sample` 一一对应。
- 早期口径 64,102 基因（Round 49 上传件）与本导出 63,677 不同，属**输入差异**，见 §3.4。

### 1.3 脚本与参数

- 脚本：`airway-baseline-v2.R`（`/vol8/home/hnyy_lc/v4-final-20261030/source/scripts/biomni-audit/`）。
- 调用：`Rscript --vanilla airway-baseline-v2.R --counts counts.tsv --metadata metadata.tsv --outdir <out>`。
- 设计与统计（由 `airway_baseline_summary.tsv` 记录，非推测）：
  - design `~ cell + dex`；reference `untrt`；contrast `trt_vs_untrt`；shrinkage `apeglm`；transform `rlog`；
  - criterion `padj < 0.05 AND abs(shrunken log2FC) > 1`；BH-FDR。
- 输出：`airway_baseline_results.tsv`、`airway_baseline_summary.tsv`（及图件/中间件，按脚本）。

### 1.4 环境、节点与线程

| 项 | 值 |
|---|---|
| 节点 | `cn6162`（旧 baseline job 6385890，2026-10-26；本次同节点复跑） |
| R | 4.5.3 (2026-03-11)，aarch64-conda-linux-gnu，Ubuntu 20.04.5 |
| DESeq2 / apeglm | 1.50.2 / 1.32.0 |
| SummarizedExperiment / Biobase | 1.40.0 / 2.70.0 |
| BLAS/LAPACK | `libopenblasp-r0.3.34.so`，LAPACK 3.12.0 |
| 线程 | `OMP_NUM_THREADS=1`、`OPENBLAS_NUM_THREADS=1`（必须；多线程会改变浮点求和路径） |
| locale | `en_US.UTF-8`，TZ `Asia/Shanghai` |

sessionInfo 全文：`audit_20261029/tianhe-7239367-airway-session-info.txt`。

### 1.5 结果与重算

| 项 | 值 |
|---|---|
| 结果表 | `airway_baseline_results.tsv` |
| SHA-256 | `4a4a3abb98ad227470131a3c627b6d284556cc6671d74fc382d87b1dc1af3b27` |
| 与旧 baseline | 完全相同（同节点、同输入、同环境） |
| 汇总 | `n_genes=63677`、`n_samples=8`、`n_significant=790`、`n_up=436`、`n_down=354`、`n_padj_na=46895` |

重算命令（出自 `run_t17_s1_s3.sh`；列位按结果表 `$3=log2FoldChange`、`$7=padj`）：

```bash
awk -F'\t' 'NR>1 && $7!="NA" && $7!="" {
  if ($7+0 < 0.05 && ($3+0 > 1 || $3+0 < -1)) { n++; if ($3+0 > 0) up++; else down++ }
} END { print "n="n, "up="up, "down="down }' airway_baseline_results.tsv
# 期望：n=790 up=436 down=354
```

复跑命令（S2，必须 cn6162 + 单线程）：

```bash
srun --nodelist=cn6162 --cpus-per-task=1 --mem=8G --time=00:30:00 bash -lc '
  export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
  R=/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/r_bio/bin/Rscript
  "$R" --vanilla /vol8/home/hnyy_lc/v4-final-20261030/source/scripts/biomni-audit/airway-baseline-v2.R \
    --counts /vol8/home/hnyy_lc/v4-final-20261030/t17-evidence-20261030/counts.tsv \
    --metadata /vol8/home/hnyy_lc/v4-final-20261030/t17-evidence-20261030/metadata.tsv \
    --outdir /vol8/home/hnyy_lc/v4-final-20261030/airway-independent-cn6162
'
```

换节点会得到不同 hash（登录节点曾出现 `fcc2c526…`），属 CPU/BLAS 路径差异；**不得跨节点改容差凑 hash**。

### 1.6 证据完整度核对

| 要素 | 状态 | 证据 |
|---|---|---|
| 输入字节数/hash/行列 | ✅ | `t17-evidence-20261030/s1-input-freeze.txt`、`manifest.tsv` |
| CSV/TSV 等价 | ✅ | 同上（TSV=`407b9f8d…`，旧 export 同 hash） |
| 脚本与参数 | ✅（脚本本体在 HPC，未随文档归档） | `run_airway_threads.sh`、summary |
| 版本/sessionInfo | ✅ | `tianhe-7239367-airway-session-info.txt` |
| 节点/线程 | ✅ | 复算报告 + summary |
| 结果表 hash | ✅ | `4a4a3abb…` |
| 数值重算 | ✅ | `s3-result-recompute.txt`、`T17_S1_S3_EVIDENCE_20261030.md` |
| 产物 manifest 覆盖 outdir | ⚠️ **不完整** | `manifest.tsv` 只覆盖证据目录（8 个文件），未覆盖结果表/图件/PDF 所在 outdir；且 manifest 把自身记为 0 字节，`manifest.sha256` 未列入自身 |
| 平台 run/审批绑定 | ❌ 未建立 | 790 是手工 HPC 复跑，无平台 run ID/审批版本 |

## 2. 引用已存在证据

- `audit_20261029/t17-evidence-20261030/`：`s1-input-freeze.txt`（SHA-256 `d30a2380…`）、`s3-result-recompute.txt`（`bbe8c9a1…`）、`manifest.tsv`（`db3bd001…`）、`manifest.sha256`、输入副本（counts.csv/tsv、metadata.csv/tsv/-3col）。
- `audit_20261029/T17_S1_S3_EVIDENCE_20261030.md`：S1/S2/S3 结论文档。
- `audit_20261029/T17_AIRWAY_PROVENANCE_20261030.md/.json`：来源链（包 tarball、RData、DOI、PMID、GEO）与 frozen 契约 `airway-freeze-v2`（fingerprint `abcc5d3d…`；`sourceVerified=false` 是运行时自证限制，已由外部包 hash 核验）。
- `audit_20261029/T17_AIRWAY_RECOMPUTE_20261030.md`：cn6162 精确复现、节点差异解释、790 结果。
- `audit_20261029/tianhe-7239367-airway-session-info.txt`、`tianhe-7239367-airway-summary.tsv`：环境与汇总。
- HPC 远端：`/vol8/home/hnyy_lc/v4-final-20261030/t17-evidence-20261030/`、`/vol8/home/hnyy_lc/v4-final-20261030/airway-independent-cn6162/`。

> 本地证据可复核到 hash 级；远端目录本次未重新比对（无 HPC 会话），列为待复核项。

## 3. 823 追查（E2，Round 49）

### 3.1 已找到

目录：`docs/biomni-rebuild/rea-20261020/03_证据数据/第49轮_DE分析实证/`

| 文件 | 字节数 | SHA-256（本地） |
|---|---:|---|
| `PLAN.md` | 3,143 | `1fb3653f7120ecf16d8a21c60041683acbda9f19fcd72494ccc606a7f592dbfd` |
| `deseq2_results_annotated.csv` | 2,921,976 | `7cf30701fb4fcc940e0bf86d103127737dce3a0055ebfed0fa762171f3d2a870` |
| `deseq2_significant.csv` | 98,470 | `c6c93e71cb06ec6cf61a99ae000260bd9787f3f954c100a26d4524828bd6e0767` |
| `normalized_counts.csv` | 3,333,672 | `839609c9040b416d7e55a058189b75096d1903c25e74162e6b958eaae56bab7e` |
| `top100_genes.csv` / 4 张图 | — | 未逐一计算（图件仅作参照） |

关键事实：`deseq2_results_annotated.csv` = 22,370 行 = 表头 + **22,369 基因**（与"22,369 tested"一致）；`deseq2_significant.csv` = 824 行 = 表头 + **823**；重算 up/down = **454/369**，与 INDEX 一致。PLAN 记录：输入 64,102 基因 × 8 样本、配对设计、推荐 `~ celltype + group`、reference control、contrast treated vs control、padj<0.05 且 |log2FC|>1（shrunken）。

### 3.2 复现所需与现状

| 需要 | 现状 |
|---|---|
| 原始 64,102 基因上传件（`airway_rawcounts.csv`） | ❌ 未归档；现仅有 1.30.0 导出 63,677 基因 |
| 22,369 基因子集 / 预过滤规则 | ⚠️ 规则（"skill default"）未写明；但**22,369 个 Ensembl ID 可从归档结果反推**，且与现导出交集 = 22,369（100% 命中，0 缺失） |
| 设计/阈值 | ✅ PLAN + INDEX：`~ celltype + group`，padj<0.05 且 |log2FC|>1（shrunken） |
| R 4.4.2 及 DESeq2/apeglm 版本锁 | ❌ 仅有 INDEX 的 "R 4.4.2"；DESeq2/apeglm 具体版本未记录 |
| 运行脚本 / sessionInfo | ❌ 未归档 |
| `dds_object` RDS | ❌ 未归档（非必需，但缺它无法直接复算 dispersion） |
| 归档结果（对照基线） | ✅ 22,369 行 results + 823 significant |

### 3.3 已搜索位置

1. `rea-20261020/03_证据数据/第49轮_DE分析实证/`（找到上表；未见 dds/脚本/sessionInfo）。
2. `rea-20261020/INDEX.md:389–393`（823、22,369、R 4.4.2、454/369、归档说明）。
3. `rea-20261020/01_报告/`（第 49 轮报告、实时运行抓证：4081/951 与 16,139 过滤）。
4. `production-plan-20261030/`（`execution-backlog.json`、`frozen-acceptance-contracts.json`：仅验收文本提及 823/1018，无环境锁）。
5. `audit_20261029/`（T17 provenance/recompute/S1-S3、tianhe session）：**无** Round 49 的 R 4.4.2 包锁或原始上传件。
6. `airway-pkg-1.30.0/`：仅 `data/airway.RData`（1.30.0），非 Round 49 上传件。

### 3.4 823 vs 790 差异（不可混算）

| 维度 | E2 823 | E4 790 |
|---|---|---|
| 输入基因域 | 64,102（上传）→ 22,369 tested | 63,677（1.30.0 导出）→ 63,677 tested |
| 设计 | `~ celltype + group` | `~ cell + dex` |
| 参考/对比 | control / treated vs control | untrt / trt_vs_untrt |
| R / DESeq2 / apeglm | R 4.4.2；包版本未锁 | 4.5.3 / 1.50.2 / 1.32.0 |
| criterion | padj<0.05 且 |log2FC|>1（shrunken） | 同左，但域与版本不同 |
| 结果 | 823（454/369） | 790（436/354） |

**判定：823 与 790 是不同实验。790 不是 823 的真值，823 也不得硬编码为期望；任何报告必须分 arm 列示。**

### 3.5 823 复现判定：**未复现**，但路径已明确

可尝试路径（不改变"未复现"结论）：

1. 从现 63,677 导出按归档 22,369 个 Ensembl ID 取子集（交集已验证 100%）；
2. 用 PLAN 的 `~ celltype + group`、reference control、apeglm、同 criterion；
3. **必须**在 R 4.4.2 + 与 Round 49 相同的 DESeq2/apeglm 版本下运行；
4. 与 `deseq2_results_annotated.csv` 逐列比较（baseMean/LFC/lfcSE/stat/pvalue/padj），并核对 823/454/369。

风险：①包版本未知，用现环境跑出的数字不能称复现；②现导出与 64,102 上传件的计数值是否逐格一致未验证（只能靠重跑后 baseMean 对照）；③预过滤虽可由基因 ID 反推，但若上传件基因集/计数有差异，子集不成立。**在 ① ② 解决前，823 只能作为归档参照。**

## 4. 范围决策选项（需用户裁决）

> 决策前：发布门禁保持 **未通过**；本文件不构成任何放行。

**A. 批准 790 作为"发布科研基线（arm-limited）"（建议）**
- 条件：任何对外产物必须标 `airway-baseline-790@cn6162` + 输入 hash + criterion；不得声称复现 823；823 仅作 archived reference；门禁在 T16/T18/T25 端到端补齐前仍 NO_GO。
- 影响：可解除 NEXT-04 的"科学基线未定"阻塞，但发布仍等链路。

**B. 790 仅作内部开发/演示基线，对外发布前必须完成 823 追查或差异说明**
- 条件：内部报告可用 790；对外/客户交付需等 823 结论（找到 R 4.4.2 锁并复现，或正式声明 823 不可复现及原因）。
- 影响：更保守，NEXT-04 对外交付延后。

**C. 不批准任何 Airway 数值作为基线，直到 823 复现**
- 条件：先补齐 Round 49 环境锁与原始上传件；790 仅作工程验证。
- 影响：最保守，NEXT-04 实质阻塞；不建议，因为 790 的输入/环境/结果链已闭合。

需用户明确回答：
1. 选 A / B / C？
2. 若选 A：是否接受"arm-limited + 禁止 823 混算"作为对外表述？
3. 是否投入资源追 823 的 R 4.4.2 包版本与原始上传件（找不回则永久 archived reference）？

## 5. 端到端链路缺口（输入→批准→A1→工具→结果→下载/归档）

| 环节 | 现状 | 缺什么 | 对应工作项 |
|---|---|---|---|
| 输入 | 790 输入 hash/行列/等价转换已冻结；823 输入未归档 | 上传 API 校验、非法附件 422、跨项目拒绝 | T17、T18 |
| 批准 | 无 | 真实审批记录绑定 run/计划版本；修订后旧批准失效 | T18 |
| A1 执行 | 790 为手工 HPC R 脚本，非平台 A1 执行 | run ID、模型/配置快照、计费/执行台账、失败与取消终态 | T18、T05/T15（NEXT-02） |
| 工具链 | 脚本未注册为平台工具 | 工具注册/版本、参数校验、tool invocation 记录 | T10/T12、T28 |
| 结果 | 结果表 hash + 重算 ✅ | 报告/图件/PDF 的 artifact ID、manifest 覆盖 outdir、数值从表重算 | T16、T25 |
| 下载/归档 | 仅本地 audit 目录 | 鉴权下载、hash/bytes 校验、跨组织拒绝、过期预签名重签 | T16 |
| 反例 | 无 | 取消、撤权/撤销批准、跨组织访问、失败重试各一条真实反例 | T18 验收"失败/取消/修订均有证据" |

结论：**790 只闭合了"输入→结果"的科研可复算段**；"批准→A1→工具→下载/归档"与反例仍未建立，因此发布门禁不能通过。

## 6. 需用户/基础设施提供

1. **用户裁决 §4 的 A/B/C**，以及对外表述是否接受 arm-limited。
2. Round 49 的 **R 4.4.2 + DESeq2/apeglm 版本锁**、原始 64,102 上传件、运行脚本/sessionInfo（研究线/归档持有人）；找不到则确认 823 永久为 archived reference。
3. cn6162 Slurm 配额与 `/vol8` 挂载（本次证据来自既有运行，未重新执行）。
4. 真实审批账号/run、artifact store、跨组织账号（平台+安全）。
5. 报告渲染与 PDF 降级路径（产品工程）。
6. "1018" 的独立出处（找不到则永久 unresolved，禁止引用）。

## 7. 边界

- 本文档不修改代码、不 commit、不 push、不触发 CI。
- 790 证据可复核到 hash 与重算级；不覆盖平台链路，不构成发布批准。
- 823 明确 **未复现**；任何"790 复现 823"的表述均属错误。
- 所有工作项状态保持 `not_adjudicated`，门禁保持 **NO_GO** 直至 §5 与 §4 完成。
