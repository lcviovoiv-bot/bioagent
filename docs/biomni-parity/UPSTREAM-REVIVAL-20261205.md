# 上游 biomni 复活与台账真值重算（2026-12-05）

> 范围：`docs/biomni-parity/{README.md,PARITY-MATRIX.md,matrix.csv}`、`data/biomni-tools/upstream-coverage-20261205.json`、`src/lib/agent/biomni/a1-capabilities.ts`。
> 不在范围：`services/biomni-worker/{upstream_bridge.py,offline_tools.py,upstream_assets.py}`、`tests/`、`scripts/`（由其他改动负责）。
> 复算对象：`docs/biomni-parity/matrix.csv` 的 224 条工具行；40 条审计行按原口径原样保留。

## 1. 根因：bootstrap 链，不是「依赖没装」

`import biomni.tool.<domain>` 在**任何**解释器上都会先执行两个 `__init__.py`：

```
biomni/tool/__init__.py
  └── from biomni.utils import get_tool_decorated_functions
        └── biomni/utils.py  (module scope)
              ├── pandas / requests / tqdm / pydantic
              └── langchain_core（LangChain agent 的 tool 注册）
```

这条链只服务于 biomni 自己的 LangChain agent，**和工具函数体毫无关系**。结果是：即使把 numpy / pandas / scipy / sklearn / biopython / rdkit / opencv / matplotlib / PyPDF2 / pymed / requests / tqdm / langchain-core / nibabel 全部装齐，`import biomni.tool.genomics` 仍然失败——旧台账把它记成「依赖缺失」，于是 125 条 fail-closed 里混进了大量**假阻塞**。

第二条根因在 BioAgent 侧：`offline_tools.py` 的 fail-closed 条目是 2026-11 的**静态推断**，函数体直接 `raise ModuleNotFoundError("No module named 'xxx'")`。字符串写死，环境变了它不会变——`cv2` 明明装上了，条目还在喊缺 `cv2`。

## 2. 修法：合成包 shim + real-first

1. **合成包 shim**（`upstream_bridge.install_shim()`）：注入两个空 `ModuleType`（`biomni`、`biomni.tool`），`__path__` 指向真实目录。Python 于是正常执行 `biomni/tool/<domain>.py`，而两个 `__init__.py` 一次都不跑。这样失败原因只剩**真正的第三方包**，并且以 `BridgeUnavailable` 携带原始异常对象，可检查、不伪造。
2. **real-first**（`offline_tools.py`）：入口先问 `bridge.available(name)`，能绑定就直接调上游原码；只有上游真的绑不上时才精确 fail-closed，并在错误里带实测的 `No module named 'X'`。
3. **本文件负责的第三件事**：把台账从「静态推断」改成「实测 + receipt 新鲜度」双判据，并把每一条实测结果落进 sidecar。

## 3. 实测前后对比

### 3.1 台账口径（224 条工具行）

| 四态 | 重算前（静态推断口径） | 重算后（2026-12-05 实测） |
|---|---:|---:|
| full | 30 | **0** |
| partial | 69 | **210** |
| fail-closed | 125 | **14** |
| missing | 0 | **0** |

变化只有两个来源：`full→partial` 30 条（receipt 过期，§3.3）与 `fail-closed→partial` 111 条（上游可绑定，§3.2）。

### 3.2 上游可绑定（`upstream_bridge.probe()`）

| 解释器 | 上游函数 | 可绑定 | 域模块可导入 | 阻塞包 |
|---|---:|---:|---:|---|
| 参考运行时 `D:/biomni-parity-venv2`（3.11.9 + 科学栈） | 227 | **217** | **21 / 22** | `nnunet` |
| 裸 `python`（3.13.14，仅标准库） | 227 | 93 | 14 / 22 | `requests`(45) `numpy`(34) `gget`(19) `pandas`(18) `matplotlib`(10) `PyPDF2`(8) |

落到矩阵的 224 行：参考运行时 **214** 行可绑定、裸运行时 **91** 行（差 3 个上游函数不在矩阵里）。

参考运行时 = numpy 2.1.0 / pandas 2.3.3 / scipy 1.17.1 / sklearn 1.9.1 / biopython 1.88 / rdkit 2026.9.2 / opencv 5.0.0 / matplotlib 3.11.2 / PyPDF2 3.0.1 / pymed / requests / tqdm / langchain-core 1.9.0 / nibabel 5.5.0 / SimpleITK / scanpy / torch / gget / googlesearch / bs4。

> 环境注记（否则数字无法复现）：2026-12-05 00:45–01:25，参考 venv 正在被并发迁移（`D:/biomni-parity-venv` 被清空、`D:/biomni-parity-venv2` 从 7 个包装到 252 个包）。同一份代码在 00:45 测出 189 可绑定 / 19 域，装齐后测出 **217 / 21**。本文取 01:25 之后的稳定快照。`data/biomni-tools/upstream-coverage-20261205.json` 记录了当时的 `offlineToolsSha256`（`de39740d…`）与两个解释器的版本。

### 3.3 为什么 full 是 0，而不是 30

`data/biomni-tools/tool-oracle-receipts.json` 的 146 条记录录于 2026-12-01（`offlineToolsSha256 = 369b0694…`，上游 `400c1f36`）。当前树：

- `offline_tools.py` 已被改写（HEAD `3f4f2fe2…`，本次快照 `de39740d…`）→ **146 条记录的 mirror sha 全部不匹配**；
- `database / genomics / literature / microbiology / molecular_biology / pharmacology` 6 个上游模块随 #772 回填变更 → 其中 42 条记录的 upstream 模块 sha 也不匹配。

按 `README.md` 与 `tool-matrix.json` 的 `definitions.validated` 口径（fresh receipt 才可 full），**fresh receipt 归零，full 只能是 0**。30 条原 full 中 12 条只差 offline_tools.py 重录，18 条还要先复核上游模块（molecular_biology 11 / pharmacology 3 / literature 3 / microbiology 1）。入口本身没有退化——这是账本证据链断，不是能力丢失。

## 4. 台账修订清单（逐行）

共改 `coverage` 141 行、补 `gap` 实测注记（`matrix.csv` 列结构未动）。

**full → partial（30 行，全部因 receipt 过期）**

| 域 | 行数 | 工具 |
|---|---:|---|
| cell-molecular | 11 | `annotate_open_reading_frames` `align_sequences` `pcr_simple` `find_sequence_mutations` `get_oligo_annealing_protocol` `get_golden_gate_assembly_protocol` `get_bacterial_transformation_protocol` `design_primer` `design_verification_primers` `design_golden_gate_oligos` `golden_gate_assembly` |
| chem-pharma | 5 | `analyze_accelerated_stability_of_pharmaceutical_formulations` `run_3d_chondrogenic_aggregate_assay` `estimate_alpha_particle_radiotherapy_dosimetry` `analyze_circular_dichroism_spectra` `analyze_rna_secondary_structure_features` |
| db-lit-protocol | 5 | `query_pubmed` `extract_url_content` `extract_pdf_content` `list_local_protocols` `read_local_protocol` |
| lab-synth-glyco | 4 | `perform_crispr_cas9_genome_editing` `find_n_glycosylation_motifs` `predict_o_glycosylation_hotspots` `list_glycoengineering_resources` |
| micro-imm-phys | 3 | `quantify_biofilm_biomass_crystal_violet` `analyze_abr_waveform_p1_metrics` `analyze_fatty_acid_composition_by_gc` |
| imaging-path | 1 | `analyze_atp_luminescence_assay` |
| omics-support | 1 | `read_function_source_code` |

**fail-closed → partial（111 行）**：`offline_tools.install_upstream_first("auto")` 把 122 条 fail-closed 名字里的 81 条换成上游优先包装（模块可导入即执行 biomni 原码），另有 30 条 routed runner 行因上游可绑定而记为 partial。按域：cell-molecular 8、chem-pharma 18、db-lit-protocol 32、genetics-cancer 7、genomics 11、imaging-path 6、lab-synth-glyco 12、micro-imm-phys 11、omics-support 6。

**保持 fail-closed（14 行）**

| 域 | 工具 | 原因（实测） |
|---|---|---|
| imaging-path | `split_modalities` `prepare_input_for_nnunet` `create_segmentation_visualization` `calculate_similarity_metrics` `create_registration_visualization` `segment_with_nn_unet` `quick_rigid_registration` `quick_affine_registration` `quick_deformable_registration` `batch_register_images` | `No module named 'nnunet'`（bioimaging 整模块不可导入；需 GPU + 预训练权重） |
| db-lit-protocol | `query_scholar` | 无本地入口；产品裁决拒绝 Scholar 抓取 |
| db-lit-protocol | `get_protocol_details` | protocols.io token + 外网（`UPSTREAM_NEEDS_NETWORK`，故意不上游优先） |
| genomics | `generate_gene_embeddings_with_ESM_models` | 缺 esm 权重（同上，网络/权重类保留本地语义） |
| lab-synth-glyco | `get_pylabrobot_documentation_material` | 文档只在 GitHub zip 里（需外网） |

> 口径说明：这 4 条非 imaging 行的上游函数**能 import**，但调用一定失败（无入口 / 无 token / 无权重 / 无外网）。按「上游 bindable + 有本地入口 ⇒ 至少 partial」的机械口径会把它们算成 partial（于是得到 214 / 10）；本文不这么做，因为它们没有可执行的通路，算 partial 就是放水。

**两处硬错误已修**

1. `literature` 的真实阻塞链是 **PyPDF2 → bs4 → googlesearch**。旧台账（含 `a1-capabilities.ts`）只写 PyPDF2；实测在装好 PyPDF2 的运行时里会停在 `No module named 'googlesearch'`。现在写成三段链，并说明「只装 PyPDF2 不算解除」。
2. `src/lib/agent/biomni/a1-capabilities.ts` 文件头注释的「264 tool rows; 16 full / 72 partial / 50 fail-closed / 126 missing」与 README 的 30/69/125/0 自相矛盾。已改为与本次重算一致的 **0 full / 210 partial / 14 fail-closed / 0 missing**（审计行 13/11/6/10），并指向本文 §3。

## 5. 仍阻塞项

| 项 | 性质 | 结论 |
|---|---|---|
| `nnunet`（`biomni.tool.bioimaging`，10 条工具行） | 需 GPU + 权重（nnU-Net 预训练任务目录） | 参考运行时唯一模块级阻塞；非 pip 可解，保持 fail-closed |
| 外网 / 数据湖类（`query_*`、`blast_sequence`、`query_synapse`、DDInter、TxGNN、ARCHS4、IMA） | 函数级精确拒绝；`UPSTREAM_NEEDS_NETWORK` 里的名字故意不走上游优先 | 模块可导入、函数拒绝；保持 fail-closed（产品契约） |
| `esm` / `ViennaRNA` / `libsbml` / `pLannotate` / `Prokka` / `DeepPurpose` / `skimage` | 个别函数级缺包（**不是**模块级） | 旧台账把 `esm` 写成 genomics 的模块级阻塞是错的：genomics 在参考运行时可导入 |
| 146 条 oracle receipt 全部过期 | 证据链断，非能力问题 | 需 `record_oracle_receipts.py` 在新树上重录；重录后 12 条可立即回到 full |

## 6. 复现命令

两个解释器各一条（都在仓库根目录执行；`upstream_bridge.tool_root()` 默认解析到 `<repo>/upstream/biomni/biomni/tool`）：

```bash
# 参考运行时（3.11 + 科学栈）
D:/biomni-parity-venv2/Scripts/python.exe -c "import sys;sys.path.insert(0,'services/biomni-worker');import upstream_bridge as b,json;print(json.dumps(b.probe()['summary'],ensure_ascii=False,indent=1))"

# 裸 python（3.13，仅标准库）
python -c "import sys;sys.path.insert(0,'services/biomni-worker');import upstream_bridge as b,json;print(json.dumps(b.probe()['summary'],ensure_ascii=False,indent=1))"
```

单条工具的真实阻塞包：

```bash
D:/biomni-parity-venv2/Scripts/python.exe -c "import sys;sys.path.insert(0,'services/biomni-worker');import upstream_bridge as b,json;print(json.dumps(b.status('segment_with_nn_unet'),ensure_ascii=False,indent=1))"
```

台账重算的一次性脚本放在仓库外（`D:/tmp/parity/`，不进仓库）；它的产物是 `data/biomni-tools/upstream-coverage-20261205.json`，其中 `tools[]` 逐行记录 `ledgerBefore / ledgerAfter / entryKind / declaredPackage / staleFailClosedClaim / upstreamBindableReference / upstreamBindableStdlibOnly / blockerReference / blockerStdlibOnly`，足以逐条复核本文件的所有数字。
