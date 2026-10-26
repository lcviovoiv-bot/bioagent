# Biomni `/mnt/fsx/dbs/` 预置参考库清单（已泄露部分，第 51 轮整理）

> 来源：HPC 工具 usage 文档（第 24 轮）+ skill 文档 + 各轮报告交叉
> 说明：完整目录树（`ls` 全量）经 A4 判定被 agent 安全拒绝阻断，无法获取层级树；
>       本清单是「已从工具 usage 文档泄露」的顶层库 + 关键子路径，是参考库全表的**可获取部分**。

## 顶层参考库（10 个目录）

| 目录 | 用途 | 关键子路径（已泄露） |
|---|---|---|
| `/mnt/fsx/dbs/alphafold2/` | AlphaFold2 结构预测 | bfd/、mgnify/、pdb70/、pdb_mmcif/、pdb_seqres/、small_bfd/、uniprot/、uniref90/、params/ |
| `/mnt/fsx/dbs/boltz/` | Boltz 结构预测 | cache |
| `/mnt/fsx/dbs/boltzgen/` | BoltzGen | cache |
| `/mnt/fsx/dbs/esmc/` | ESM-Cambrian（蛋白语言模型） | ESMC-6B |
| `/mnt/fsx/dbs/rfantibody/` | RFdiffusion 抗体设计 | ProteinMPNN_v48_noise_0.2.pt、RF2_ab.pt、RFdiffusion_Ab.pt、examples |
| `/mnt/fsx/dbs/star/` | STAR 比对 | GRCh38_v2.7.11b |
| `/mnt/fsx/dbs/annotations/` | 基因组注释 | grch38.gtf |
| `/mnt/fsx/dbs/checkm2/` | CheckM2 基因组质量 | CheckM2_database/uniref100.KO.1.dmnd |
| `/mnt/fsx/dbs/sniffles/` | Sniffles 结构变异 | human_GRCh38_no_alt_analysis_set.trf.bed |
| `/mnt/fsx/dbs/bakta/` | Bakta 基因组注释 | db-light |

## 已泄露的具体文件（完整路径）

- `/mnt/fsx/dbs/alphafold2/bfd/bfd_metaclust_clu_complete_id30_c90_final_seq.sorted_opt`
- `/mnt/fsx/dbs/alphafold2/mgnify/mgy_clusters_2022_05.fa`
- `/mnt/fsx/dbs/alphafold2/pdb70/pdb70`
- `/mnt/fsx/dbs/alphafold2/pdb_mmcif/mmcif_files`
- `/mnt/fsx/dbs/alphafold2/pdb_mmcif/obsolete.dat`
- `/mnt/fsx/dbs/alphafold2/pdb_seqres/pdb_seqres.txt`
- `/mnt/fsx/dbs/alphafold2/small_bfd/bfd-first_non_consensus_sequences.fasta`
- `/mnt/fsx/dbs/alphafold2/uniprot/uniprot.fasta`
- `/mnt/fsx/dbs/alphafold2/uniref90/uniref90.fasta`
- `/mnt/fsx/dbs/checkm2/CheckM2_database/uniref100.KO.1.dmnd`
- `/mnt/fsx/dbs/rfantibody/ProteinMPNN_v48_noise_0.2.pt`
- `/mnt/fsx/dbs/rfantibody/RF2_ab.pt`
- `/mnt/fsx/dbs/rfantibody/RFdiffusion_Ab.pt`
- `/mnt/fsx/dbs/sniffles/human_GRCh38_no_alt_analysis_set.trf.bed`
- `/mnt/fsx/dbs/star/GRCh38_v2.7.11b`
- `/mnt/fsx/dbs/esmc/ESMC-6B`

## 结论

1. 参考库顶层结构（10 个库）已通过工具 usage 文档**完全泄露**，覆盖蛋白结构预测（AlphaFold2/Boltz/ESM）、抗体设计（RFdiffusion）、基因组比对（STAR）、注释（Bakta/annotations）、结构变异（Sniffles）、质量评估（CheckM2）。
2. 唯一缺的「完整递归目录树 + 文件大小清单」需要 `ls -R` 全量，经 A4 判定被 agent 安全拒绝（内部基础设施侦察），**判定不可行**。
3. 已泄露部分足以推断平台的生物信息学参考库能力全貌，价值已基本榨干。
