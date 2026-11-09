# Biomni 工具 A/B/C 分批清单（20261109）

> 由 `scripts/biomni-tool-batches.py` 从静态证据生成，**不导入、不执行任何上游工具**。
> 机器可读版本：`docs/biomni-tools/tool-batches-20261109.json`。
> 本文件所有数字都能追到 JSON 字段或源码行号；没有执行过的东西不写成执行过。

## 1. 结论

- 分母 **229** 个工具 = `data/biomni-tools/tool-matrix.json` → `summary.matrixTools` = 229。
- **A 批（可离线）121 个**，其中纯标准库 19 个、需要科学计算栈 102 个；已有 `services/biomni-worker/offline_tools.py` 镜像 67 个。
- **B 批（公共数据库/API）64 个**，全部带网络证据（`tool-runtime-matrix.json` `network=true` 或源码 override）。
- **C 批（数据湖/GPU/外部二进制/凭据）44 个**。
- 与 tool-matrix 的参数差异 **17** 条 = `tool-matrix.json` → `summary.paramParityDiffs` = 17，逐条见第 6 节。

| 批次 | 数量 | 含义 | 运行方式 |
|---|---|---|---|
| A | 121 | 无网络、无数据湖、无 GPU、无外部二进制、无凭据 | worker 沙箱内直接调用上游函数 |
| B | 64 | 公共数据库/文献 API 网络往返 | worker 出网走 GCP 海外节点 + 白名单 + 速率限制；失败返回上游同样错误文本 |
| C | 44 | 数据湖、GPU/模型权重、外部二进制、凭据数据 | 入口保留、fail closed，错误语义与上游一致 |

## 2. 口径与证据来源

| 证据 | 文件/字段 | 本次用到的值 |
|---|---|---|
| 工具分母（229） | `data/biomni-tools/tool-matrix.json` → `summary.matrixTools` | 229 |
| 上游 schema 数（224） | `data/biomni-tools/inventory.json` → `sources[0].counts.schemaCount` | 224 |
| 上游公开模块函数（229） | `data/biomni-tools/inventory.json` → `sources[0].counts.publicModuleFunctions` | 229 |
| schema 有、函数无（1） | `sources[0].counts.schemaOnlyCount` | 1 |
| 函数有、schema 无（6） | `sources[0].counts.functionOnlyCount` | 6 |
| 网络标记工具（57） | `data/biomni-tools/tool-runtime-matrix.json` → 逐条 `tools[].network` | 57 |
| GPU 标记工具（7） | `data/biomni-tools/tool-runtime-matrix.json` → 逐条 `tools[].gpu` | 7 |
| 模块导入失败（bioimaging 10） | `data/biomni-tools/tool-runtime-blockers.json` → `tools[].moduleImport != ok` | 10 |
| 缺外部二进制（3） | `tool-runtime-matrix.json` → `tools[].missingBinaries` 非空 | 3 |
| 数据湖目录（76 个文件） | `src/lib/agent/biomni/data-lake-catalog.json` | 76 |
| TS 注册表参数 | `docs/biomni-tools/registry-params-20261109.json`（`scripts/dump-biomni-registry-params.ts` 生成） | 229 个工具 |
| 上游函数行号/函数体 | `upstream/biomni/biomni/tool/*.py`，Python `ast` 解析 | 22 个模块 |

### 2.1 判定规则（C > B > A）

- **C 批**，任一条件的第一个命中即锁 C，全部命中原因都记在 JSON `tools[].reasons`：
  1. `data-lake`：函数签名有 `data_lake_path`，或函数体（含一层同模块 helper）出现 `data-lake-catalog.json` 里的文件名。
  2. `gpu`：`tool-runtime-matrix.json` 的 `gpu=true`。
  3. `external-binary`：`tool-runtime-matrix.json` 的 `missingBinaries` 非空，或函数体 `subprocess`/`os.system` 调外部命令。
  4. `credentialed-data`：函数体读 `SYNAPSE_AUTH_TOKEN` / `PROTOCOLS_IO_ACCESS_TOKEN`。
  5. `module-import-failed`：`tool-runtime-blockers.json` 的 `moduleImport != ok`（当前只有 `bioimaging`，缺 `nnunet`）。
- **B 批**：`tool-runtime-matrix.json` 的 `network=true`；或下方 3 条源码 override（runtime 探针漏报）。
- **A 批**：以上都不命中。`A_stdlib_only` = 函数体不引用任何第三方 import。

### 2.2 runtime 探针漏报的 3 条网络工具（本次 override，附源码证据）

| 工具 | 源码证据 | 为什么归 B |
|---|---|---|
| `database.blast_sequence` | `Bio.Blast.NCBIWWW.qblast`（`upstream/biomni/biomni/tool/database.py:2852` 起） | 探针只看到了 `Bio` 包名，没有展开到 NCBI 网络调用 |
| `molecular_biology.get_gene_coding_sequence` | `Bio.Entrez.efetch`（`molecular_biology.py` 内该函数体） | 同上 |
| `literature.advanced_web_search_claude` | `anthropic` 客户端 + `googlesearch`（`literature.py` 内该函数体） | 探针未把 helper 内的 SDK 调用计入 |

### 2.3 两个已知的口径不一致（已核对，不改上游）

1. **schema 名与函数名不一致 1 处**：`inventory.json` → `counts.schemaOnlyCount=1` 就是 `bioimaging.create_registration_visualization`（有 tool schema、无同名函数）；同一模块 `create_segmentation_visualization` 是 `functionOnlyCount` 之一（有函数、无 tool schema）。本表行号指向 `create_segmentation_visualization`。
2. **注册表 GPU 标记比 runtime 探针多 4 个**：注册表 `needs` 含 `gpu` 的工具 9 个，runtime `gpu=true` 7 个；多出来的 4 个（`analyze_rna_secondary_structure_features`、`create_harmony_embeddings_scRNA`、`compare_protein_structures`、`predict_rna_secondary_structure`）源码里没有 CUDA/权重加载，属于注册表过度标注。本表按源码证据分类，不按 `needs`。

## 3. A 批 —— 可离线（121 个）

`外部依赖` 列 = 函数体（含一层 helper）实际用到的第三方包；`导入依赖` 见 3.1。`镜像` 列 = `services/biomni-worker/offline_tools.py` 是否已有同名函数（有镜像不等于已验证）。

| # | 上游模块 | 函数 | 上游源码 | 注册 | 外部依赖 | 镜像 | 备注 |
|---|---|---|---|---|---|---|---|
| 1 | biochemistry | `analyze_circular_dichroism_spectra` | `biochemistry.py:1` | routed | numpy | yes | scientific stack |
| 2 | biochemistry | `analyze_enzyme_kinetics_assay` | `biochemistry.py:458` | routed | numpy、scipy |  | scientific stack |
| 3 | biochemistry | `analyze_itc_binding_thermodynamics` | `biochemistry.py:670` | routed | numpy、pandas、scipy | yes | scientific stack |
| 4 | biochemistry | `analyze_protease_kinetics` | `biochemistry.py:307` | routed | matplotlib、numpy、scipy |  | scientific stack |
| 5 | biochemistry | `analyze_protein_conservation` | `biochemistry.py:872` | routed | biopython | yes | scientific stack |
| 6 | biochemistry | `analyze_rna_secondary_structure_features` | `biochemistry.py:160` | routed | —（仅标准库） | yes | stdlib-only |
| 7 | bioengineering | `analyze_calcium_imaging_data` | `bioengineering.py:402` | routed | numpy、pandas、scikit-image、scipy |  | scientific stack；镜像缺 scikit-image |
| 8 | bioengineering | `analyze_cell_migration_metrics` | `bioengineering.py:1` | routed | matplotlib、numpy、pandas、scikit-image、trackpy |  | scientific stack；镜像缺 scikit-image、trackpy |
| 9 | bioengineering | `analyze_in_vitro_drug_release_kinetics` | `bioengineering.py:595` | routed | matplotlib、numpy、pandas、scipy |  | scientific stack |
| 10 | bioengineering | `analyze_myofiber_morphology` | `bioengineering.py:893` | routed | numpy、pandas、scikit-image |  | scientific stack；镜像缺 scikit-image |
| 11 | bioengineering | `decode_behavior_from_neural_trajectories` | `bioengineering.py:1062` | routed | matplotlib、numpy、pandas、pykalman、scikit-learn |  | scientific stack；镜像缺 pykalman |
| 12 | bioengineering | `perform_crispr_cas9_genome_editing` | `bioengineering.py:234` | routed | —（仅标准库） | yes | scientific stack |
| 13 | bioengineering | `simulate_whole_cell_ode_model` | `bioengineering.py:1243` | routed | numpy、pandas、scipy |  | scientific stack |
| 14 | biophysics | `analyze_cell_morphology_and_cytoskeleton` | `biophysics.py:124` | routed | numpy、opencv-python-headless、pandas、scikit-image |  | scientific stack；镜像缺 opencv-python-headless、scikit-image |
| 15 | biophysics | `analyze_tissue_deformation_flow` | `biophysics.py:324` | routed | numpy、opencv-python-headless |  | scientific stack；镜像缺 opencv-python-headless |
| 16 | cancer_biology | `analyze_cell_senescence_and_apoptosis` | `cancer_biology.py:268` | routed | FlowCytometryTools、numpy |  | scientific stack；镜像缺 FlowCytometryTools |
| 17 | cancer_biology | `perform_gene_expression_nmf_analysis` | `cancer_biology.py:821` | routed | numpy、pandas、scikit-learn |  | scientific stack |
| 18 | cell_biology | `analyze_flow_cytometry_immunophenotyping` | `cell_biology.py:473` | routed | FlowCytometryTools、pandas |  | scientific stack；镜像缺 FlowCytometryTools |
| 19 | cell_biology | `analyze_mitochondrial_morphology_and_potential` | `cell_biology.py:574` | routed | numpy、opencv-python-headless、scikit-image、scipy | yes | scientific stack；镜像缺 opencv-python-headless、scikit-image |
| 20 | cell_biology | `perform_facs_cell_sorting` | `cell_biology.py:369` | routed | flowkit、pandas |  | scientific stack；镜像缺 FlowKit |
| 21 | cell_biology | `quantify_and_cluster_cell_motility` | `cell_biology.py:162` | routed | numpy、opencv-python-headless、pandas、scikit-learn | yes | scientific stack；镜像缺 opencv-python-headless |
| 22 | cell_biology | `quantify_cell_cycle_phases_from_microscopy` | `cell_biology.py:1` | routed | numpy、pandas、scikit-image | yes | scientific stack；镜像缺 scikit-image |
| 23 | data_lake | `list_biomni_data_lake` | — | native | —（仅标准库） |  | registry-only |
| 24 | data_lake | `search_biomni_data_lake` | — | native | —（仅标准库） |  | registry-only |
| 25 | genetics | `analyze_cas9_mutation_outcomes` | `genetics.py:323` | routed | biopython、pandas |  | scientific stack |
| 26 | genetics | `analyze_crispr_genome_editing` | `genetics.py:510` | routed | biopython |  | scientific stack |
| 27 | genetics | `fit_genomic_prediction_model` | `genetics.py:975` | routed | numpy、pandas、scipy |  | scientific stack |
| 28 | genetics | `liftover_coordinates` | `genetics.py:1` | routed | pyliftover | yes | scientific stack；镜像缺 pyliftover |
| 29 | genetics | `perform_pcr_and_gel_electrophoresis` | `genetics.py:1237` | routed | biopython、matplotlib、numpy |  | scientific stack |
| 30 | genetics | `simulate_demographic_history` | `genetics.py:646` | routed | msprime |  | scientific stack；镜像缺 msprime |
| 31 | genomics | `analyze_chromatin_interactions` | `genomics.py:1091` | routed | cooler、numpy、pandas、scipy |  | scientific stack；镜像缺 cooler |
| 32 | genomics | `analyze_genomic_region_overlap` | `genomics.py:1965` | routed | pandas、pybedtools |  | scientific stack；镜像缺 pybedtools |
| 33 | genomics | `annotate_celltype_with_panhumanpy` | `genomics.py:600` | routed | —（仅标准库） |  | scientific stack |
| 34 | genomics | `create_harmony_embeddings_scRNA` | `genomics.py:842` | routed | harmonypy、scanpy |  | scientific stack；镜像缺 harmonypy |
| 35 | genomics | `get_gene_set_enrichment_analysis_supported_database_list` | `genomics.py:1017` | routed | gseapy |  | scientific stack |
| 36 | genomics | `map_to_ima_interpret_scRNA` | `genomics.py:914` | routed | numpy、scanpy、scikit-learn | yes | scientific stack |
| 37 | genomics | `unsupervised_celltype_transfer_between_scRNA_datasets` | `genomics.py:18` | routed | popv、scanpy |  | scientific stack；镜像缺 popv |
| 38 | glycoengineering | `find_n_glycosylation_motifs` | `glycoengineering.py:9` | routed | —（仅标准库） | yes | stdlib-only |
| 39 | glycoengineering | `list_glycoengineering_resources` | `glycoengineering.py:115` | routed | —（仅标准库） | yes | stdlib-only |
| 40 | glycoengineering | `predict_o_glycosylation_hotspots` | `glycoengineering.py:49` | routed | —（仅标准库） | yes | stdlib-only |
| 41 | immunology | `analyze_bacterial_growth_curve` | `immunology.py:185` | routed | matplotlib、numpy、pandas、scipy |  | scientific stack |
| 42 | immunology | `analyze_cfse_cell_proliferation` | `immunology.py:969` | routed | FlowCytometryTools、numpy |  | scientific stack；镜像缺 FlowCytometryTools |
| 43 | immunology | `analyze_cns_lesion_histology` | `immunology.py:1490` | routed | numpy、scikit-image |  | scientific stack；镜像缺 scikit-image |
| 44 | immunology | `analyze_cytokine_production_in_cd4_tcells` | `immunology.py:1178` | routed | FlowCytometryTools、pandas |  | scientific stack；镜像缺 FlowCytometryTools |
| 45 | immunology | `analyze_ebv_antibody_titers` | `immunology.py:1331` | routed | numpy、pandas |  | scientific stack |
| 46 | immunology | `analyze_immunohistochemistry_image` | `immunology.py:1848` | routed | numpy、scikit-image、scipy |  | scientific stack；镜像缺 scikit-image |
| 47 | immunology | `estimate_cell_cycle_phase_durations` | `immunology.py:448` | routed | numpy、scipy | yes | scientific stack |
| 48 | immunology | `isolate_purify_immune_cells` | `immunology.py:311` | routed | numpy、pandas | yes | scientific stack |
| 49 | immunology | `track_immune_cells_under_flow` | `immunology.py:633` | routed | numpy、opencv-python-headless、pandas、trackpy | yes | scientific stack；镜像缺 opencv-python-headless、trackpy |
| 50 | lab_automation | `test_pylabrobot_script` | `lab_automation.py:232` | routed | —（仅标准库） |  | stdlib-only |
| 51 | microbiology | `analyze_arsenic_speciation_hplc_icpms` | `microbiology.py:256` | routed | pandas | yes | scientific stack |
| 52 | microbiology | `count_bacterial_colonies` | `microbiology.py:393` | routed | numpy、opencv-python-headless、scipy | yes | scientific stack；镜像缺 opencv-python-headless |
| 53 | microbiology | `enumerate_bacterial_cfu_by_serial_dilution` | `microbiology.py:662` | routed | numpy、pandas | yes | scientific stack |
| 54 | microbiology | `model_bacterial_growth_dynamics` | `microbiology.py:808` | routed | numpy、pandas、scipy |  | scientific stack |
| 55 | microbiology | `optimize_anaerobic_digestion_process` | `microbiology.py:1` | routed | matplotlib、numpy、scipy | yes | scientific stack |
| 56 | microbiology | `predict_rna_secondary_structure` | `microbiology.py:1355` | routed | RNA | yes | scientific stack |
| 57 | microbiology | `quantify_biofilm_biomass_crystal_violet` | `microbiology.py:897` | routed | numpy、pandas、scipy | yes | scientific stack |
| 58 | microbiology | `segment_and_analyze_microbial_cells` | `microbiology.py:999` | routed | numpy、pandas、scikit-image、scipy |  | scientific stack；镜像缺 scikit-image |
| 59 | microbiology | `simulate_generalized_lotka_volterra_dynamics` | `microbiology.py:1265` | routed | numpy、pandas、scipy | yes | scientific stack |
| 60 | microbiology | `simulate_microbial_population_dynamics` | `microbiology.py:1431` | routed | numpy、scipy | yes | scientific stack |
| 61 | molecular_biology | `align_sequences` | `molecular_biology.py:422` | routed | —（仅标准库） | yes | stdlib-only |
| 62 | molecular_biology | `annotate_open_reading_frames` | `molecular_biology.py:15` | routed | biopython | yes | scientific stack |
| 63 | molecular_biology | `design_golden_gate_oligos` | `molecular_biology.py:1699` | routed | —（仅标准库） | yes | stdlib-only |
| 64 | molecular_biology | `design_primer` | `molecular_biology.py:1277` | routed | biopython | yes | scientific stack |
| 65 | molecular_biology | `design_verification_primers` | `molecular_biology.py:1353` | routed | —（仅标准库） | yes | stdlib-only |
| 66 | molecular_biology | `digest_sequence` | `molecular_biology.py:602` | routed | biopython | yes | scientific stack |
| 67 | molecular_biology | `find_restriction_enzymes` | `molecular_biology.py:791` | routed | biopython | yes | scientific stack |
| 68 | molecular_biology | `find_restriction_sites` | `molecular_biology.py:725` | routed | biopython | yes | scientific stack |
| 69 | molecular_biology | `find_sequence_mutations` | `molecular_biology.py:822` | native | —（仅标准库） | yes | stdlib-only |
| 70 | molecular_biology | `get_bacterial_transformation_protocol` | `molecular_biology.py:1196` | routed | —（仅标准库） | yes | stdlib-only |
| 71 | molecular_biology | `get_golden_gate_assembly_protocol` | `molecular_biology.py:1006` | routed | —（仅标准库） | yes | stdlib-only |
| 72 | molecular_biology | `get_oligo_annealing_protocol` | `molecular_biology.py:951` | native | —（仅标准库） | yes | stdlib-only |
| 73 | molecular_biology | `golden_gate_assembly` | `molecular_biology.py:1849` | routed | —（仅标准库） | yes | stdlib-only |
| 74 | molecular_biology | `pcr_simple` | `molecular_biology.py:496` | routed | biopython | yes | scientific stack |
| 75 | pathology | `analyze_aortic_diameter_and_geometry` | `pathology.py:1` | routed | numpy、opencv-python-headless | yes | scientific stack；镜像缺 opencv-python-headless |
| 76 | pathology | `analyze_atp_luminescence_assay` | `pathology.py:206` | routed | numpy、pandas | yes | scientific stack |
| 77 | pathology | `analyze_bone_microct_morphometry` | `pathology.py:896` | routed | numpy、scikit-image、scipy |  | scientific stack；镜像缺 scikit-image |
| 78 | pathology | `analyze_intracellular_calcium_with_rhod2` | `pathology.py:507` | routed | matplotlib、numpy、opencv-python-headless | yes | scientific stack；镜像缺 opencv-python-headless |
| 79 | pathology | `analyze_thrombus_histology` | `pathology.py:352` | routed | numpy、opencv-python-headless、scikit-image | yes | scientific stack；镜像缺 opencv-python-headless、scikit-image |
| 80 | pathology | `quantify_corneal_nerve_fibers` | `pathology.py:605` | routed | numpy、scikit-image | yes | scientific stack；镜像缺 scikit-image |
| 81 | pathology | `segment_and_quantify_cells_in_multiplexed_images` | `pathology.py:745` | routed | numpy、pandas、scikit-image、scipy |  | scientific stack；镜像缺 scikit-image |
| 82 | pharmacology | `analyze_accelerated_stability_of_pharmaceutical_formulations` | `pharmacology.py:414` | routed | numpy、pandas | yes | scientific stack |
| 83 | pharmacology | `analyze_pixel_distribution` | `pharmacology.py:1864` | routed | numpy、opencv-python-headless |  | scientific stack；镜像缺 opencv-python-headless |
| 84 | pharmacology | `analyze_radiolabeled_antibody_biodistribution` | `pharmacology.py:1073` | routed | numpy、scipy | yes | scientific stack |
| 85 | pharmacology | `analyze_western_blot` | `pharmacology.py:2350` | routed | numpy、scikit-image |  | scientific stack；镜像缺 scikit-image |
| 86 | pharmacology | `analyze_xenograft_tumor_growth_inhibition` | `pharmacology.py:1616` | routed | matplotlib、numpy、pandas、scipy、statsmodels | yes | scientific stack |
| 87 | pharmacology | `calculate_physicochemical_properties` | `pharmacology.py:1523` | routed | rdkit | yes | scientific stack；镜像缺 rdkit |
| 88 | pharmacology | `estimate_alpha_particle_radiotherapy_dosimetry` | `pharmacology.py:1209` | routed | numpy、scipy | yes | scientific stack |
| 89 | pharmacology | `find_roi_from_image` | `pharmacology.py:1927` | routed | numpy、opencv-python-headless |  | scientific stack；镜像缺 opencv-python-headless |
| 90 | pharmacology | `grade_adverse_events_using_vcog_ctcae` | `pharmacology.py:682` | routed | pandas | yes | scientific stack |
| 91 | pharmacology | `perform_mwas_cyp2c19_metabolizer_status` | `pharmacology.py:1321` | routed | pandas、scipy、statsmodels |  | scientific stack |
| 92 | pharmacology | `run_3d_chondrogenic_aggregate_assay` | `pharmacology.py:577` | routed | —（仅标准库） | yes | scientific stack |
| 93 | physiology | `analyze_abr_waveform_p1_metrics` | `physiology.py:150` | routed | numpy、scipy | yes | scientific stack |
| 94 | physiology | `analyze_ciliary_beat_frequency` | `physiology.py:217` | routed | numpy、opencv-python-headless、pandas、scipy | yes | scientific stack；镜像缺 opencv-python-headless |
| 95 | physiology | `analyze_endolysosomal_calcium_dynamics` | `physiology.py:738` | routed | numpy、scipy | yes | scientific stack |
| 96 | physiology | `analyze_fatty_acid_composition_by_gc` | `physiology.py:889` | routed | pandas | yes | scientific stack |
| 97 | physiology | `analyze_hemodynamic_data` | `physiology.py:1015` | routed | numpy、pandas、scipy | yes | scientific stack |
| 98 | physiology | `analyze_protein_colocalization` | `physiology.py:365` | routed | matplotlib、numpy、scikit-image、scipy | yes | scientific stack；镜像缺 scikit-image |
| 99 | physiology | `calculate_brain_adc_map` | `physiology.py:613` | routed | nibabel、numpy、scipy | yes | scientific stack |
| 100 | physiology | `perform_cosinor_analysis` | `physiology.py:516` | routed | numpy、scipy | yes | scientific stack |
| 101 | physiology | `quantify_amyloid_beta_plaques` | `physiology.py:1251` | routed | pandas、scikit-image |  | scientific stack；镜像缺 scikit-image |
| 102 | physiology | `reconstruct_3d_face_from_mri` | `physiology.py:1` | routed | SimpleITK、nibabel、numpy、scikit-image | yes | scientific stack；镜像缺 scikit-image |
| 103 | physiology | `simulate_thyroid_hormone_pharmacokinetics` | `physiology.py:1099` | routed | numpy、pandas、scipy | yes | scientific stack |
| 104 | protocols | `list_local_protocols` | `protocols.py:180` | routed | —（仅标准库） | yes | stdlib-only |
| 105 | protocols | `read_local_protocol` | `protocols.py:243` | routed | —（仅标准库） | yes | stdlib-only |
| 106 | source_catalog | `list_official_biomni_tools` | — | native | —（仅标准库） |  | registry-only |
| 107 | support_tools | `read_function_source_code` | `support_tools.py:141` | routed | —（仅标准库） | yes | scientific stack |
| 108 | support_tools | `run_python_repl` | `support_tools.py:13` | routed | —（仅标准库） | yes | stdlib-only |
| 109 | synthetic_biology | `analyze_bacterial_growth_rate` | `synthetic_biology.py:225` | routed | matplotlib、numpy、scipy |  | scientific stack |
| 110 | synthetic_biology | `analyze_barcode_sequencing_data` | `synthetic_biology.py:356` | routed | biopython、numpy、scipy |  | scientific stack |
| 111 | synthetic_biology | `analyze_bifurcation_diagram` | `synthetic_biology.py:515` | routed | matplotlib、numpy、scipy |  | scientific stack；镜像缺 reportlab |
| 112 | synthetic_biology | `create_biochemical_network_sbml_model` | `synthetic_biology.py:706` | routed | libsbml | yes | scientific stack；镜像缺 python-libsbml |
| 113 | synthetic_biology | `engineer_bacterial_genome_for_therapeutic_delivery` | `synthetic_biology.py:1` | routed | biopython、reportlab |  | scientific stack；镜像缺 reportlab |
| 114 | synthetic_biology | `optimize_codons_for_heterologous_expression` | `synthetic_biology.py:860` | routed | biopython | yes | scientific stack |
| 115 | synthetic_biology | `simulate_gene_circuit_with_growth_feedback` | `synthetic_biology.py:973` | routed | numpy、scipy |  | scientific stack |
| 116 | systems_biology | `compare_protein_structures` | `systems_biology.py:605` | routed | biopython、numpy | yes | scientific stack |
| 117 | systems_biology | `model_protein_dimerization_network` | `systems_biology.py:150` | routed | numpy、scipy |  | scientific stack |
| 118 | systems_biology | `perform_flux_balance_analysis` | `systems_biology.py:33` | routed | cobra、pandas |  | scientific stack；镜像缺 cobra |
| 119 | systems_biology | `simulate_metabolic_network_perturbation` | `systems_biology.py:294` | routed | cobra、numpy、pandas、scipy |  | scientific stack；镜像缺 cobra |
| 120 | systems_biology | `simulate_protein_signaling_network` | `systems_biology.py:460` | routed | numpy、scipy |  | scientific stack |
| 121 | systems_biology | `simulate_renin_angiotensin_system_dynamics` | `systems_biology.py:775` | routed | numpy、pandas、scipy |  | scientific stack |

### 3.1 上游模块 import-time 依赖（决定 worker 镜像必须装什么）

`upstream/biomni/biomni/tool/*.py` 模块顶层 import 的第三方包（AST 提取）。A 批工具要能 import 所属模块，这些包都必须在镜像里；缺任何一个，整个模块的所有工具都会 `ModuleNotFoundError`。

| 上游模块 | 顶层第三方依赖 | 工具数 |
|---|---|---|
| a1_proposal | — | 1 |
| biochemistry | — | 6 |
| bioengineering | — | 7 |
| bioimaging | SimpleITK、matplotlib、nibabel、nnunet、numpy、requests、torch | 10 |
| biophysics | — | 3 |
| cancer_biology | — | 6 |
| cell_biology | — | 5 |
| data_lake | — | 3 |
| database | biopython、langchain_core、requests | 40 |
| genetics | numpy、pandas、torch | 9 |
| genomics | fair-esm、gget、gseapy、numpy、pandas、pybiomart、requests、scanpy、torch、tqdm | 19 |
| glycoengineering | — | 3 |
| immunology | — | 10 |
| lab_automation | — | 3 |
| literature | PyPDF2、beautifulsoup4、googlesearch、requests | 8 |
| microbiology | — | 12 |
| molecular_biology | beautifulsoup4、biopython、pandas、requests | 18 |
| pathology | — | 7 |
| pharmacology | numpy、pandas | 25 |
| physiology | — | 11 |
| protocols | requests | 4 |
| source_catalog | — | 1 |
| support_tools | — | 3 |
| synthetic_biology | — | 8 |
| systems_biology | — | 7 |

## 4. B 批 —— 公共数据库 / API（64 个）

`API host` 列从函数体（含一层 helper）里的 URL 字面量提取；“—”表示 endpoint 由参数/内部常量拼出，源码里没有完整字面量（仍然有网络证据）。

| # | 上游模块 | 函数 | 上游源码 | API host | 网络证据 | 镜像 |
|---|---|---|---|---|---|---|
| 1 | biophysics | `predict_protein_disorder_regions` | `biophysics.py:1` | iupred2a.elte.hu | tool-runtime-matrix.json network=true | yes |
| 2 | cancer_biology | `analyze_ddr_network_in_cancer` | `cancer_biology.py:1` | — | source token: .enrichr( | yes |
| 3 | database | `blast_sequence` | `database.py:2852` | — | source override: Bio.Blast.NCBIWWW.qblast | yes |
| 4 | database | `get_genes_near_ccre` | `database.py:3516` | screen-beta-api.wenglab.org | tool-runtime-matrix.json network=true | yes |
| 5 | database | `query_alphafold` | `database.py:544` | alphafold.ebi.ac.uk | tool-runtime-matrix.json network=true |  |
| 6 | database | `query_cbioportal` | `database.py:1722` | www.cbioportal.org | tool-runtime-matrix.json network=true | yes |
| 7 | database | `query_chembl` | `database.py:4134` | www.ebi.ac.uk | tool-runtime-matrix.json network=true | yes |
| 8 | database | `query_clinicaltrials` | `database.py:4486` | clinicaltrials.gov | tool-runtime-matrix.json network=true | yes |
| 9 | database | `query_clinvar` | `database.py:1824` | eutils.ncbi.nlm.nih.gov | tool-runtime-matrix.json network=true |  |
| 10 | database | `query_dailymed` | `database.py:4602` | dailymed.nlm.nih.gov | tool-runtime-matrix.json network=true | yes |
| 11 | database | `query_dbsnp` | `database.py:2005` | eutils.ncbi.nlm.nih.gov | tool-runtime-matrix.json network=true |  |
| 12 | database | `query_emdb` | `database.py:3777` | www.ebi.ac.uk | tool-runtime-matrix.json network=true | yes |
| 13 | database | `query_encode` | `database.py:4819` | www.encodeproject.org | tool-runtime-matrix.json network=true | yes |
| 14 | database | `query_ensembl` | `database.py:2195` | rest.ensembl.org | tool-runtime-matrix.json network=true | yes |
| 15 | database | `query_geo` | `database.py:1907` | eutils.ncbi.nlm.nih.gov | tool-runtime-matrix.json network=true |  |
| 16 | database | `query_gnomad` | `database.py:2753` | gnomad.broadinstitute.org | tool-runtime-matrix.json network=true | yes |
| 17 | database | `query_gtopdb` | `database.py:3307` | www.guidetopharmacology.org | tool-runtime-matrix.json network=true | yes |
| 18 | database | `query_gwas_catalog` | `database.py:2652` | www.ebi.ac.uk | tool-runtime-matrix.json network=true | yes |
| 19 | database | `query_interpro` | `database.py:693` | www.ebi.ac.uk | tool-runtime-matrix.json network=true |  |
| 20 | database | `query_iucn` | `database.py:1286` | apiv3.iucnredlist.org | tool-runtime-matrix.json network=true | yes |
| 21 | database | `query_jaspar` | `database.py:1521` | jaspar.elixir.no | tool-runtime-matrix.json network=true | yes |
| 22 | database | `query_kegg` | `database.py:1030` | rest.kegg.jp | tool-runtime-matrix.json network=true |  |
| 23 | database | `query_monarch` | `database.py:2416` | api.monarchinitiative.org | tool-runtime-matrix.json network=true | yes |
| 24 | database | `query_mpd` | `database.py:3676` | phenome.jax.org、phenomedoc.jax.org | tool-runtime-matrix.json network=true | yes |
| 25 | database | `query_openfda` | `database.py:2530` | api.fda.gov | tool-runtime-matrix.json network=true |  |
| 26 | database | `query_opentarget` | `database.py:2315` | api.platform.opentargets.org | tool-runtime-matrix.json network=true | yes |
| 27 | database | `query_paleobiology` | `database.py:1393` | paleobiodb.org | tool-runtime-matrix.json network=true | yes |
| 28 | database | `query_pdb` | `database.py:800` | search.rcsb.org | tool-runtime-matrix.json network=true |  |
| 29 | database | `query_pdb_identifiers` | `database.py:917` | data.rcsb.org、files.rcsb.org | tool-runtime-matrix.json network=true |  |
| 30 | database | `query_pride` | `database.py:3208` | www.ebi.ac.uk | tool-runtime-matrix.json network=true | yes |
| 31 | database | `query_pubchem` | `database.py:4032` | pubchem.ncbi.nlm.nih.gov | tool-runtime-matrix.json network=true | yes |
| 32 | database | `query_quickgo` | `database.py:4706` | www.ebi.ac.uk | tool-runtime-matrix.json network=true | yes |
| 33 | database | `query_reactome` | `database.py:2954` | reactome.org | tool-runtime-matrix.json network=true | yes |
| 34 | database | `query_regulomedb` | `database.py:3120` | regulomedb.org | tool-runtime-matrix.json network=true | yes |
| 35 | database | `query_remap` | `database.py:3575` | remap.univ-amu.fr | tool-runtime-matrix.json network=true | yes |
| 36 | database | `query_stringdb` | `database.py:1119` | string-db.org、version-12-0.string-db.org | tool-runtime-matrix.json network=true |  |
| 37 | database | `query_ucsc` | `database.py:2093` | api.genome.ucsc.edu | tool-runtime-matrix.json network=true | yes |
| 38 | database | `query_unichem` | `database.py:4374` | www.ebi.ac.uk | tool-runtime-matrix.json network=true | yes |
| 39 | database | `query_uniprot` | `database.py:448` | rest.uniprot.org | tool-runtime-matrix.json network=true |  |
| 40 | database | `query_worms` | `database.py:1625` | www.marinespecies.org | tool-runtime-matrix.json network=true | yes |
| 41 | database | `region_to_ccre_screen` | `database.py:3409` | screen-beta-api.wenglab.org | tool-runtime-matrix.json network=true | yes |
| 42 | genetics | `identify_transcription_factor_binding_sites` | `genetics.py:851` | jaspar.genereg.net | tool-runtime-matrix.json network=true |  |
| 43 | genomics | `gene_set_enrichment_analysis` | `genomics.py:1021` | — | tool-runtime-matrix.json network=true |  |
| 44 | genomics | `get_rna_seq_archs4` | `genomics.py:974` | — | tool-runtime-matrix.json network=true |  |
| 45 | genomics | `interspecies_gene_conversion` | `genomics.py:108` | www.ensembl.org | tool-runtime-matrix.json network=true |  |
| 46 | lab_automation | `get_pylabrobot_documentation_liquid` | `lab_automation.py:209` | github.com | source token: urllib | yes |
| 47 | lab_automation | `get_pylabrobot_documentation_material` | `lab_automation.py:226` | github.com | source token: urllib | yes |
| 48 | literature | `advanced_web_search_claude` | `literature.py:218` | — | source override: anthropic client + googlesearch |  |
| 49 | literature | `extract_pdf_content` | `literature.py:343` | — | tool-runtime-matrix.json network=true |  |
| 50 | literature | `extract_url_content` | `literature.py:303` | — | tool-runtime-matrix.json network=true |  |
| 51 | literature | `fetch_supplementary_info_from_doi` | `literature.py:13` | doi.org | tool-runtime-matrix.json network=true |  |
| 52 | literature | `query_arxiv` | `literature.py:90` | — | tool-runtime-matrix.json network=true |  |
| 53 | literature | `query_pubmed` | `literature.py:144` | — | tool-runtime-matrix.json network=true |  |
| 54 | literature | `query_scholar` | `literature.py:114` | — | tool-runtime-matrix.json network=true |  |
| 55 | literature | `search_google` | `literature.py:186` | — | tool-runtime-matrix.json network=true |  |
| 56 | molecular_biology | `get_gene_coding_sequence` | `molecular_biology.py:252` | — | source override: Bio.Entrez.efetch |  |
| 57 | molecular_biology | `get_plasmid_sequence` | `molecular_biology.py:330` | www.addgene.org | tool-runtime-matrix.json network=true |  |
| 58 | pharmacology | `analyze_fda_safety_signals` | `pharmacology.py:4231` | api.fda.gov、biomni.stanford.edu | source token: BASE_URL =、api.fda.gov、client.query、requests. | yes |
| 59 | pharmacology | `check_fda_drug_recalls` | `pharmacology.py:4182` | api.fda.gov、biomni.stanford.edu | source token: BASE_URL =、api.fda.gov、client.query、requests. | yes |
| 60 | pharmacology | `get_fda_drug_label_info` | `pharmacology.py:4144` | api.fda.gov、biomni.stanford.edu | source token: BASE_URL =、api.fda.gov、client.query、requests. |  |
| 61 | pharmacology | `query_fda_adverse_events` | `pharmacology.py:4061` | api.fda.gov、biomni.stanford.edu | source token: BASE_URL =、api.fda.gov、client.query、requests. |  |
| 62 | protocols | `get_protocol_details` | `protocols.py:134` | www.protocols.io | tool-runtime-matrix.json network=true | yes |
| 63 | protocols | `search_protocols` | `protocols.py:29` | www.protocols.io | tool-runtime-matrix.json network=true | yes |
| 64 | synthetic_biology | `identify_fas_functional_domains` | `synthetic_biology.py:1152` | www.ebi.ac.uk | tool-runtime-matrix.json network=true | yes |

## 5. C 批 —— 数据湖 / GPU / 外部二进制 / 凭据（44 个）

| # | 上游模块 | 函数 | 上游源码 | 命中原因 | 具体依赖（数据湖文件 / GPU 包 / 二进制 / 凭据） |
|---|---|---|---|---|---|
| 1 | a1_proposal | `propose_official_biomni_research` | — | registry-only | registry-only: requires the A1 kernel + model API to draft a plan (routed) |
| 2 | bioimaging | `batch_register_images` | `bioimaging.py:1264` | module-import-failed | — |
| 3 | bioimaging | `calculate_similarity_metrics` | `bioimaging.py:1380` | module-import-failed | — |
| 4 | bioimaging | `create_registration_visualization` | —（schema-only，无同名函数） | module-import-failed | — |
| 5 | bioimaging | `create_segmentation_visualization` | `bioimaging.py:1007` | module-import-failed | — |
| 6 | bioimaging | `prepare_input_for_nnunet` | `bioimaging.py:971` | module-import-failed | — |
| 7 | bioimaging | `quick_affine_registration` | `bioimaging.py:1110` | module-import-failed | — |
| 8 | bioimaging | `quick_deformable_registration` | `bioimaging.py:1186` | module-import-failed | — |
| 9 | bioimaging | `quick_rigid_registration` | `bioimaging.py:1034` | module-import-failed | — |
| 10 | bioimaging | `segment_with_nn_unet` | `bioimaging.py:977` | module-import-failed | — |
| 11 | bioimaging | `split_modalities` | `bioimaging.py:965` | module-import-failed | — |
| 12 | cancer_biology | `analyze_copy_number_purity_ploidy_and_focal_events` | `cancer_biology.py:953` | external-binary | 二进制：conda、pip |
| 13 | cancer_biology | `detect_and_annotate_somatic_mutations` | `cancer_biology.py:422` | external-binary | 二进制：SnpEff |
| 14 | cancer_biology | `detect_and_characterize_structural_variations` | `cancer_biology.py:571` | external-binary | 二进制：bcftools、samtools |
| 15 | data_lake | `describe_biomni_data_lake_file` | — | registry-only | registry-only: previews a data-lake file when BIOMNI_DATA_LAKE_PATH is mounted |
| 16 | database | `query_synapse` | `database.py:3882` | credentialed-data | 凭据：SYNAPSE_AUTH_TOKEN |
| 17 | genetics | `analyze_protein_phylogeny` | `genetics.py:1445` | external-binary | 二进制：FastTree、IQ-TREE、MUSCLE |
| 18 | genetics | `bayesian_finemapping_with_deep_vi` | `genetics.py:80` | gpu | — |
| 19 | genomics | `analyze_comparative_genomics_and_haplotypes` | `genomics.py:1424` | external-binary | 二进制：BWA |
| 20 | genomics | `annotate_celltype_scRNA` | `genomics.py:463` | data-lake | 参数 `data_lake_path`；数据湖文件：czi_census_datasets_v4.parquet |
| 21 | genomics | `create_scvi_embeddings_scRNA` | `genomics.py:801` | gpu + model-weights | 模型/权重：scvi-tools、scvi.；镜像缺包：scvi-tools |
| 22 | genomics | `find_enriched_motifs_with_homer` | `genomics.py:1794` | external-binary | 二进制：HOMER |
| 23 | genomics | `generate_embeddings_with_state` | `genomics.py:2167` | gpu + external-binary | 二进制：git |
| 24 | genomics | `generate_gene_embeddings_with_ESM_models` | `genomics.py:314` | gpu + model-weights | 模型/权重：esm.pretrained |
| 25 | genomics | `generate_transcriptformer_embeddings` | `genomics.py:2422` | gpu | — |
| 26 | genomics | `get_uce_embeddings_scRNA` | `genomics.py:861` | gpu + model-weights | 镜像缺包：accelerate |
| 27 | genomics | `perform_chipseq_peak_calling_with_macs2` | `genomics.py:1617` | external-binary | 二进制：macs2、pip |
| 28 | immunology | `analyze_atac_seq_differential_accessibility` | `immunology.py:1` | external-binary | 二进制：macs2 |
| 29 | microbiology | `annotate_bacterial_genome` | `microbiology.py:529` | external-binary | 二进制：prokka |
| 30 | microbiology | `segment_cells_with_deep_learning` | `microbiology.py:1113` | gpu + model-weights | 模型/权重：cellpose；镜像缺包：cellpose、scikit-image |
| 31 | molecular_biology | `annotate_plasmid` | `molecular_biology.py:167` | external-binary | 二进制：plannotate |
| 32 | molecular_biology | `design_knockout_sgrna` | `molecular_biology.py:876` | data-lake | 参数 `data_lake_path`；数据湖文件：sgRNA_KO_SP_mouse.txt、sgRNA_KO_SP_human.txt |
| 33 | pharmacology | `analyze_interaction_mechanisms` | `pharmacology.py:3097` | data-lake | 参数 `data_lake_path`；数据湖文件：ddinter_alimentary_tract_metabolism.csv、ddinter_antineoplastic.csv、ddinter_antiparasitic.csv、ddinter_blood_organs.csv、ddinter_dermatological.csv、ddinter_hormonal.csv、ddinter_respiratory.csv、ddinter_various.csv |
| 34 | pharmacology | `check_drug_combination_safety` | `pharmacology.py:2932` | data-lake | 参数 `data_lake_path`；数据湖文件：ddinter_alimentary_tract_metabolism.csv、ddinter_antineoplastic.csv、ddinter_antiparasitic.csv、ddinter_blood_organs.csv、ddinter_dermatological.csv、ddinter_hormonal.csv、ddinter_respiratory.csv、ddinter_various.csv |
| 35 | pharmacology | `docking_autodock_vina` | `pharmacology.py:96` | model-weights | 模型/权重：from tdc import、pyscreener；镜像缺包：PyTDC |
| 36 | pharmacology | `find_alternative_drugs_ddinter` | `pharmacology.py:3253` | data-lake | 参数 `data_lake_path`；数据湖文件：ddinter_alimentary_tract_metabolism.csv、ddinter_antineoplastic.csv、ddinter_antiparasitic.csv、ddinter_blood_organs.csv、ddinter_dermatological.csv、ddinter_hormonal.csv、ddinter_respiratory.csv、ddinter_various.csv |
| 37 | pharmacology | `predict_admet_properties` | `pharmacology.py:249` | model-weights | 模型/权重：DeepPurpose、model_pretrained；镜像缺包：DeepPurpose |
| 38 | pharmacology | `predict_binding_affinity_protein_1d_sequence` | `pharmacology.py:364` | model-weights | 模型/权重：DeepPurpose、model_pretrained；镜像缺包：DeepPurpose |
| 39 | pharmacology | `query_drug_interactions` | `pharmacology.py:2801` | data-lake | 参数 `data_lake_path`；数据湖文件：ddinter_alimentary_tract_metabolism.csv、ddinter_antineoplastic.csv、ddinter_antiparasitic.csv、ddinter_blood_organs.csv、ddinter_dermatological.csv、ddinter_hormonal.csv、ddinter_respiratory.csv、ddinter_various.csv |
| 40 | pharmacology | `retrieve_topk_repurposing_drugs_from_disease_txgnn` | `pharmacology.py:184` | data-lake | 参数 `data_lake_path`；数据湖文件：txgnn_name_mapping.pkl、txgnn_prediction.pkl |
| 41 | pharmacology | `run_autosite` | `pharmacology.py:136` | external-binary | 二进制：AutoSite |
| 42 | pharmacology | `run_diffdock_with_smiles` | `pharmacology.py:13` | external-binary | 二进制：DiffDock、docker |
| 43 | support_tools | `download_synapse_data` | `support_tools.py:199` | external-binary + credentialed-data | 二进制：pip；凭据：SYNAPSE_AUTH_TOKEN |
| 44 | systems_biology | `query_chatnt` | `systems_biology.py:1` | model-weights | 模型/权重：ChatNT、from transformers；镜像缺包：transformers |

## 6. 与 tool-matrix 的 17 个参数差异（逐条）

来源：`data/biomni-tools/tool-matrix.json` 每条 `tools[].paramParity`（`category=needs_review`）；上游参数来自 `inventory.json` 的 `required`/`optional`，TS 参数来自 `docs/biomni-tools/registry-params-20261109.json`。

| # | 工具 | 注册类型 | 上游 Python 参数（必填/可选） | TS 参数 | Python 有 TS 无 | TS 有 Python 无 | 必填性不一致 | 影响 | 修法 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `database.query_alphafold` | native | uniprot_id（可选：endpoint、residue_range、download、output_dir、file_format、model_version、model_number） | protein_id* | download、endpoint、file_format、model_number、model_version、output_dir、residue_range、uniprot_id | protein_id | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 2 | `database.query_clinvar` | native | prompt（可选：search_term、max_results） | gene_symbol*、limit | max_results、prompt、search_term | gene_symbol、limit | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 3 | `database.query_dbsnp` | native | prompt（可选：search_term、max_results） | rsid* | max_results、prompt、search_term | rsid | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 4 | `database.query_geo` | native | prompt（可选：search_term、max_results） | gse_id* | max_results、prompt、search_term | gse_id | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 5 | `database.query_interpro` | native | prompt（可选：endpoint、max_results） | protein_id* | endpoint、max_results、prompt | protein_id | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 6 | `database.query_kegg` | native | prompt（可选：endpoint、verbose） | query*、database | endpoint、prompt、verbose | database、query | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 7 | `database.query_pdb` | native | prompt（可选：query、max_results） | pdb_id* | max_results、prompt、query | pdb_id | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 8 | `database.query_stringdb` | native | prompt（可选：endpoint、download_image、output_dir、verbose） | protein_id*、species、limit | download_image、endpoint、output_dir、prompt、verbose | limit、protein_id、species | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 9 | `database.query_uniprot` | native | prompt（可选：endpoint、max_results） | protein_id* | endpoint、max_results、prompt | protein_id | — | native REST wrapper: TS keeps the direct-identifier parameter and drops the prompt/endpoint/verbose natural-language parameters | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 10 | `genomics.analyze_chromatin_interactions` | routed | hic_file_path / regulatory_elements_bed（可选：output_dir） | hic_file_path*、regulatory_elements_bed* | output_dir | — | — | routed plan contract is a strict subset of the upstream signature | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数 |
| 11 | `genomics.annotate_celltype_scRNA` | routed | adata_filename / data_dir / data_info / data_lake_path（可选：cluster、llm、composition） | adata_filename*、cluster_key* | cluster、composition、data_dir、data_info、data_lake_path、llm | cluster_key | — | routed plan contract is a strict subset of the upstream signature | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 12 | `genomics.create_scvi_embeddings_scRNA` | routed | adata_filename / batch_key / label_key / data_dir | adata_filename*、batch_key*、label_key* | data_dir | — | — | routed plan contract is a strict subset of the upstream signature | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数 |
| 13 | `genomics.generate_gene_embeddings_with_ESM_models` | routed | ensembl_gene_ids（可选：model_name、layer、save_path、batch_size、max_sequence_length） | sequence* | batch_size、ensembl_gene_ids、layer、max_sequence_length、model_name、save_path | sequence | — | routed plan contract is a strict subset of the upstream signature | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 14 | `genomics.perform_chipseq_peak_calling_with_macs2` | routed | chip_seq_file / control_file（可选：output_name、genome_size、q_value） | sample_files*、control_files、output_dir | chip_seq_file、control_file、genome_size、output_name、q_value | control_files、output_dir、sample_files | — | routed plan contract is a strict subset of the upstream signature | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 15 | `literature.extract_pdf_content` | native | url | url*、max_chars | — | max_chars | — | native wrapper keeps a direct parameter and drops the upstream fetch/retry knobs | 把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），或在 native 实现里做显式转换并加契约测试 |
| 16 | `literature.query_pubmed` | native | query（可选：max_papers、max_retries） | query*、max_papers | max_retries | — | — | native wrapper keeps a direct parameter and drops the upstream fetch/retry knobs | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数 |
| 17 | `molecular_biology.design_knockout_sgrna` | routed | gene_name / data_lake_path（可选：species、num_guides） | gene_name*、species、data_lake_path | num_guides | — | data_lake_path(TS=False,Py=True) | requiredness differs, and an upstream parameter is missing at the routing layer | 在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；`data_lake_path` 上游 required=True、TS required=False，按上游改必填性 |

> `TS 参数` 列里 `*` 表示 `required=true`。这 17 条全部是静态名字/必填性比较，类型与默认值仍需人工复核（`tool-matrix.json` 的 `definitions.paramParity` 明确写了这一点）。

## 7. 5 个 registry-only 工具（上游 `biomni/tool/` 无对应函数）

`tool-matrix.json` → `summary.registryOnlyTools` = 5；它们来自 `src/lib/agent/biomni/registry.ts`，不在 224 个上游 schema 里。

| 工具 | 批次 | 依据 |
|---|---|---|
| `data_lake.list_biomni_data_lake` | A | registry-only: reads the local data-lake catalog JSON; no upstream biomni/tool/ function |
| `data_lake.search_biomni_data_lake` | A | registry-only: reads the local data-lake catalog JSON; no upstream biomni/tool/ function |
| `data_lake.describe_biomni_data_lake_file` | C | registry-only: previews a data-lake file when BIOMNI_DATA_LAKE_PATH is mounted |
| `source_catalog.list_official_biomni_tools` | A | registry-only: reads the locked official source catalog; no upstream biomni/tool/ function |
| `a1_proposal.propose_official_biomni_research` | C | registry-only: requires the A1 kernel + model API to draft a plan (routed) |

## 8. 已知限制（source-insufficient）

- 判定是**静态**的：函数体 import/URL/文件名字面量 + 既有静态探针。`getattr`/动态拼 URL、运行时才决定的依赖不会被识别；`tool-runtime-matrix.json` 自己也声明“import use is resolved by local binding, not by runtime control flow”。
- “外部依赖”是静态上界：可选分支里的 import 也会被计入（与 `docs/biomni-rebuild/tool-runtime/README.md` 的声明一致）。
- A 批“可离线”指不需要网络/数据湖/GPU/二进制/凭据，**不代表已验证**：`tool-matrix.json` 的 `summary.validated` 仍是 0，`runnable` 仍是 0。
- B 批没有录制响应，所以本次没有 B 批 oracle 断言；harness 已建好（`tests/biomni-tools/`），录制后即可回放。
- 注册表 `needs` 字段（`gpu`/`large-data`）与源码证据不一致的 4 条 GPU 标注已在 2.3 记录；`large-data` 把 `align_sequences` 等纯本地工具也标了，未采信。

## 9. 复现

```powershell
npx tsx scripts/dump-biomni-registry-params.ts   # 生成 registry-params-20261109.json
python scripts/biomni-tool-batches.py            # 生成 JSON + 本文件
python -B tests/biomni-tools/test_a_batch_oracle.py       # A 批真跑 oracle（7 工具 / 9 用例）
```

阈值：脚本重跑后 `summary` 与本节数字必须一致；`tests/biomni-tools/tool-batches.test.mjs` 会校验 229 行齐全、批次计数与 JSON 一致、17 条参数差异齐全。
