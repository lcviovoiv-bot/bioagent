# BioAgent 工具链整合（GPU/权重 · 外部服务 · 具名外部程序）

> 状态：**已整合（按名可寻址）**。可运行性不在本次范围内——每一条都通过 A1 沙箱路由，
> 缺什么由条目自己的 `requires` 字段写清楚，聊天回合里永不伪造结果。

## 1. 整合了什么

| 组 | 数量 | 注册名 | 条目 |
|---|---|---|---|
| GPU / 权重 | 10 | `chain_*`，module `toolchain_gpu` | UCE、State、Transcriptformer、ESM、scGPT、ChatNT、TxGNN、nnU-Net、DiffDock、Vina |
| 外部服务 / 数据湖 | 7 | module `toolchain_service` | IMA 图谱、Synapse、Addgene、ARCHS4、Ensembl BioMart、DDInter、CellTypist 权重 |
| 具名外部程序 | 9 | module `toolchain_binary` | MACS2、HOMER、Cell Ranger、Bismark、Juicer、CNVkit、ASCAT、LUMPY、SnpEff |

合计 **26 条**注册条目（DiffDock 与 Vina 拆成两条）。

## 2. 代码位置

| 文件 | 作用 |
|---|---|
| `src/lib/agent/biomni/toolchain-integrations.ts` | 资产清单 `TOOLCHAIN_ASSETS`（26 条）+ `TOOLCHAIN_TOOLS` 注册条目 + `toolchainExecutor()` + `toolchainDigest()` |
| `src/lib/agent/biomni/registry.ts` | `ALL_BIOAGENT_TOOLS()` 拼接 `TOOLCHAIN_TOOLS`；`biomniCatalogDigest()` 追加工具链清单；MCP 重名检查纳入工具链 |
| `src/lib/agent/biomni/resource-retriever.ts` | 第五个检索源 `toolchain`：`chain_*` 可按名/中文短语命中，命中项带出上游函数名 |
| `src/lib/agent/biomni/data-lake.ts` | 生效目录 = 上游 76 项 + 平台补充 5 项（`BIOMNI_DATA_LAKE_SUPPLEMENT`）；`biomniUpstreamDataLakeCatalog()` 保留纯上游口径 |
| `src/lib/agent/biomni/data-lake-platform-supplement.json` | ARCHS4 / DDInter / CellTypist / IMA / Synapse 五项补充登记（只有 id + description） |
| `src/lib/agent/biomni/a1-capabilities.ts` | `failClosed` 四类 examples 补齐 26 条名字；Synapse 从 `data_lake` 分类规则移到 `external_network` |
| `tests/biomni-toolchain.test.ts` | 扩展层验收：26 条覆盖、名字唯一、SKU 真实存在、上游映射可审计、执行侧正确、不伪造结果 |
| `tests/resource-retriever-toolchain.test.ts` | 检索侧验收：26 条按 display 名与 `chain_<slug>` 逐条可命中 |

### 为什么单独一层，不塞进 `BIOAGENT_TOOLS`

`BIOAGENT_TOOLS` = 224 个上游函数 + 5 个产品调度器，被 parity 测试锁定。
工具链条目是**运行时资产声明**（权重/程序/服务），不是上游函数，混进去会让
「224 函数 1:1」无法用眼睛验证。所以：

- `BIOAGENT_TOOLS` → 上游对等层，数量不变；
- `ALL_BIOAGENT_TOOLS()` = 上游对等层 + 26 条工具链层 + 运行时 MCP 候选；
- `biomniTool()` / `run_biomni_tool` 走 `ALL_BIOAGENT_TOOLS()`，因此**按名可调**。

## 3. 调用方式

模型看到的系统提示里已经带上工具链清单（`toolchainDigest()`），调用方式与其它工具一致：

```
run_biomni_tool(tool="chain_macs2", args='{"sample_files":["tumor.bam"],"control_files":["input.bam"]}')
```

返回（无项目上下文时）：

```
「chain_macs2」（BioAgent toolchain_binary）需要 python / large-data，不能在对话中直接运行。
请在工作台中打开一个项目后再调用它，A1 需要项目上下文才能执行。
```

## 4. 与上游函数的对应关系（可审计）

10 条已有上游实现，条目只声明运行时资产，不写第二份实现；3 条上游确实没有，条目是唯一入口：

| 条目 | 上游函数 |
|---|---|
| UCE | `get_uce_embeddings_scRNA` |
| State | `generate_embeddings_with_state` |
| Transcriptformer | `generate_transcriptformer_embeddings` |
| ESM | `generate_gene_embeddings_with_ESM_models` |
| ChatNT | `query_chatnt` |
| TxGNN | `retrieve_topk_repurposing_drugs_from_disease_txgnn` |
| nnU-Net | `segment_with_nn_unet` |
| DiffDock | `run_diffdock_with_smiles` |
| Vina | `docking_autodock_vina` |
| IMA 图谱 | `map_to_ima_interpret_scRNA` |
| Synapse | `query_synapse`（+ `download_synapse_data`） |
| Addgene | `get_plasmid_sequence` |
| ARCHS4 | `get_rna_seq_archs4` |
| Ensembl BioMart | `interspecies_gene_conversion` |
| DDInter | `query_drug_interactions` |
| CellTypist 权重 | `unsupervised_celltype_transfer_between_scRNA_datasets` |
| MACS2 | `perform_chipseq_peak_calling_with_macs2` |
| HOMER | `find_enriched_motifs_with_homer` |
| Juicer | `analyze_chromatin_interactions` |
| CNVkit / ASCAT | `analyze_copy_number_purity_ploidy_and_focal_events` |
| LUMPY | `detect_and_characterize_structural_variations` |
| SnpEff | `detect_and_annotate_somatic_mutations` |
| **scGPT** | 上游无 → `chain_scgpt` 唯一入口 |
| **Cell Ranger** | 上游无 → `chain_cell_ranger` 唯一入口 |
| **Bismark** | 上游无 → `chain_bismark` 唯一入口 |

## 5. SKU 与「谁真的跑它」（重要，别误读）

路由到某个 SKU ≠ 那个 SKU 会执行这条资产。现网 SKU 的 runner 都不含这些资产本身，
所以每条资产额外声明了**执行侧**（`toolchainExecutor()`），并写进工具摘要：

| 执行侧 | 含义 | 条目 |
|---|---|---|
| `a1_gpu` | A1 GPU 沙箱加载权重推理 | 9 条（UCE/State/Transcriptformer/ESM/scGPT/ChatNT/TxGNN/nnU-Net/DiffDock） |
| `hpc_binary` | A1/HPC 侧调用可执行文件 | 10 条（Vina + 9 个具名程序） |
| `external_service` | A1 侧访问外部服务/只读数据湖 | 7 条 |

例如：`chain_macs2` 路由到 `chipseq-v1`，但 `chipseq-v1` 的 runner 是 **stub**，
真实能力是「读 narrowPeak/BED 做汇总，不跑 MACS2」；`chain_uce` 路由到 `scrna-seq-v1`，
而它是 **real** runner——但它跑的是 QC/log-norm/PCA/k-means，不含 UCE 模型。
两种情况在系统提示里都会带上「所属 SKU 的 runner 未包含该程序/模型」的句子。

## 6. 要跑通还缺什么（`requires` 摘要）
- **权重**：UCE-4L-33M、state-sd-4L、transcriptformer-sapiens-4096、esm2_t33_650M_UR50D、
  scgpt whole-human、ChatNT-8B、txgnn 检查点、nnU-Net v2 任务权重、diffdock 四件套、
  CellTypist 模型目录（Immune_All_Low.pkl 等）。
- **外部程序**：`macs2`、`findMotifsGenome.pl` + HOMER 注释包、`cellranger` + refdata-gex、
  `bismark` + bisulfite 索引、`juicer.sh`/`juicer_tools.jar` + Java、`cnvkit.py` + reference.cnn、
  R/ASCAT、`lumpy`/`lumpyexpress`、`snpEff.jar` + 物种库。
- **服务与数据**：IMA 图谱端点、`SYNAPSE_AUTH_TOKEN`、Addgene 外网、ARCHS4 表达矩阵（~30GB）、
  Ensembl BioMart 端点、DDInter 2.0 表、数据湖只读挂载（`BIOMNI_DATA_LAKE_PATH`）。
- **环境**：GPU + CUDA（GPU 组 10 条）、`--unshare-net` 关闭（外部服务组 7 条）。

## 7. 验证

```bash
npm test -- tests/biomni-toolchain.test.ts     # 10/10
npx tsx --import ./scripts/test-env.ts --test tests/agent-biomni-tools.test.ts tests/biomni-tool-readiness.test.ts
```

一次跑完的相关回归（113 条，0 失败）：`biomni-toolchain`、`agent-biomni-tools`、
`resource-retriever`、`resource-retriever-toolchain`、`biomni-data-lake`、`data-lake-manifest`、
`biomni-upstream-config-wiring`、`a1-capabilities`、`a1-tool-catalog`、`upstream-surface-retained`。

`tool-readiness` 会把 26 条标成 `routed_pending`（SKU 可解析）而不是 `native`，
因为这批条目本机没有权重/程序，登记不等于可运行。

## 8. 已知未收口（留给你决定）

1. **5 条数据湖补充项不在 `data-lake-manifest.json`**：manifest 的 `validateDataLakeManifest`
   要求 `sourceUrl` 必须以 biomni S3 前缀开头，而这 5 项不在该 S3 上分发；写进去就得编造路径+hash。
   因此它们是「在目录、未锁定」，`classifyDataLakeAccess()` 仍返回 `not_in_catalog`。
   要放开需改 manifest 合同（允许外部主机 + 无 hash 条目），属另一个决定。
2. **SKU runner 仍是 stub/gateway**：`chipseq-v1` / `methylation-v1` / `wgs-v1` / `tumor-mut-pack-v1` /
   `structure-query-v1` 的 runner 未装 MACS2 / Bismark / LUMPY / CNVkit-ASCAT / docking ，
   `chain_*` 能路由但跑不出结果；要真跑需在 HPC 侧装程序或给 A1 挂 GPU 权重。
3. **检索双源重叠**：同一资产会在 `data_lake` 源（答「文件在哪」）和 `toolchain` 源（答「怎么调、上游函数是谁」）
   各命中一次，实测互补，暂不做跨源去重。
