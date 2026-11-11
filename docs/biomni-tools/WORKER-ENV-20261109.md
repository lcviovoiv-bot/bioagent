# Worker 镜像依赖清单（Biomni 上游环境快照，2026-11-09）

> 依据 `upstream/biomni/biomni_env/` 的 5 个文件：`environment.yml`、`r_packages.yml`、
> `install_cli_tools.sh`、`cli_tools_config.json`、`new_software_v008.sh`，外加同目录的
> `fixed_env.yml` / `bio_env.yml` / `setup.sh` / `install_r_packages.R` 作为固定版本与安装路径的证据。
>
> 本文只做**环境声明盘点与缺失项对照**，不声称镜像已构建或工具已验证。上游快照版本：
> `400c1f366b96a35ca253e13c9b06c5076af41d65`（`data/biomni-tools/README.md:7`）。

## 1. 结论（先看这 5 条）

1. **上游默认环境几乎不 pin**：`environment.yml`（39 行）只有 **3 个版本约束**（`python=3.11` L7、`numpy==2.1` L10、`langgraph==0.3.18` L18），其余 **28 个 pip 包无版本**（L11–L39 共 30 个 pip 条目）。
2. **固定版本要从 `fixed_env.yml` 取**：742 行、**714 条依赖**（235 条 conda + 479 条 pip），其中 **711 条带版本/范围约束**，只有 3 条不 pin（`aiobotocore`、`boto3`、`botocore`，L247/L287-288）。
3. **R 与 CLI 工具是两套独立安装**：`r_packages.yml` 只有 2 个 conda 包（`r-essentials` L6、`r-base>=4.4` L6），`install_r_packages.R` 再装 18 个 CRAN/Bioc 包（无版本）；`cli_tools_config.json` 7 个 CLI 工具里只有 **3 个能从 URL 推出固定版本**（PLINK2 build 20250129 / IQ-TREE v2.2.2.7 / GCTA 1.94.4），BWA/FastTree/HOMER 跟仓库 HEAD。
4. **BioAgent 现有 CPU 镜像只覆盖上游的一小部分**：`docs/biomni-rebuild/tool-runtime/requirements/cpu.txt` 40 条，上游默认层 pip 30 条 + 固定层 479 条。`data/biomni-tools/tool-runtime-remediation.json` 记录 **28 个缺失 Python 包、4 个缺失二进制**；`bioimaging` 因 `nnunet` 导入失败（`data/biomni-tools/tool-runtime-blockers.json`、`evidence/cpu-module-smoke.json`）。
5. **Python 版本不一致**：上游 `python=3.11`（L7）/ `fixed_env.yml` `python=3.11.13`（L200）；BioAgent 镜像基于 `python:3.12-slim-bookworm`（`Dockerfile.tools.cpu:4`、`Dockerfile.core:4`）。要么把 worker 固定到 3.11.x，要么在 manifest 登记这个偏离。

## 2. 上游环境文件清单

| 文件 | 行数 | 作用 | 关键行 |
|---|---|---|---|
| `environment.yml` | 39 | 基础环境（`conda env create`） | L1 `name: biomni_e1`；L7 `python=3.11`；L9 `pip:` |
| `bio_env.yml` | 70 | E1 生信工具层 | 11 条 conda 依赖（L7–L17）+ 51 条 pip 依赖（L19–L70） |
| `r_packages.yml` | 7 | R 基础 | L6 `r-essentials`、`r-base>=4.4` |
| `install_r_packages.R` | 132 | CRAN/Bioc 追加 | L47–L59 CRAN 11 个；L62–L69 Bioc 6 个；L89 WGCNA；L110 clusterProfiler |
| `install_cli_tools.sh` | 912 | CLI 安装器 | L106 `CONFIG_FILE="cli_tools_config.json"`；L759 主流程；L866 `--auto` 非交互 |
| `cli_tools_config.json` | 94 | 7 个 CLI 工具 | L2–L93 `tools[]` |
| `new_software_v008.sh` | 18 | v0.0.8 增量 | L3–L18（16 条安装命令，`uv` 重复一次） |
| `fixed_env.yml` | 742 | 固定版本快照 | L200 `python=3.11.13`；L507 `numpy==2.1.0` |
| `setup.sh` | 232 | E1 全流程入口 | L171 `bio_env.yml`；L175 `r_packages.yml`；L179 `Rscript install_r_packages.R`；L184 CLI |

## 3. environment.yml（39 行）

- 结构：`name: biomni_e1`（L1）、channels（L2–L5：conda-forge/defaults/bioconda）、`python=3.11`（L7）、`pip`（L8）、`pip:`（L9）。
- **30 个 pip 条目**（L10–L39）：`numpy==2.1`(L10)、`pandas`(L11)、`matplotlib`(L12)、`scipy`(L13)、`statsmodels`(L14)、`scikit-learn`(L15)、`gradio`(L16)、`langchain`(L17)、`langgraph==0.3.18`(L18)、`langchain-openai`(L19)、`langchain-anthropic`(L20)、`langchain-ollama`(L21)、`langchain-community`(L22)、`openai`(L23)、`beautifulsoup4`(L24)、`lxml`(L25)、`tqdm`(L26)、`seaborn`(L27)、`networkx`(L28)、`requests`(L29)、`pyyaml`(L30)、`jupyter`(L31)、`notebook`(L32)、`ipykernel`(L33)、`pytest`(L34)、`transformers`(L35)、`sentencepiece`(L36)、`mcp`(L37)、`tooluniverse`(L38)、`python-dotenv`(L39)。
- 固定版本：**3/31**（含 `python`）。注意 `numpy==2.1` 是 range 式 pin（不是 `==2.1.0`），`fixed_env.yml` L507 给的是 `numpy==2.1.0`。

## 4. bio_env.yml / r_packages.yml / install_r_packages.R

`bio_env.yml`（70 行）：

- conda 依赖 11 个（L7–L17）：`blast`、`samtools`、`bowtie2`、`bwa`、`bedtools`、`fastqc`、`trimmomatic`、`mafft`、`gseapy`、`mageck`、`plannotate`。全部无版本；`fixed_env.yml` 对应 pin 为 `blast=2.16.0`(L30)、`samtools=1.22.1`(L215)，而 **`mageck=0.5.9.5`(L142) 与 `plannotate=1.2.0`(L186) 在 fixed_env 里是注释掉的**。
- pip 依赖 51 个（L19–L70）：`scanpy`、`biopython`、`biopandas`、`biotite`、`opencv-python`、`rdkit`、`macs2`、`pymc3`、`cryosparc-tools`、`lifelines`、`scikit-image`、`googlesearch-python`、`PyPDF2`、`gget`、`faiss-cpu`、`cellxgene-census`、`scikit-bio`、`pymed`、`arxiv`、`scholarly`、`umap-learn`、`scrublet`、`scvelo`、`scvi-tools`、`harmony-pytorch`、`pyliftover`、`pytdc==0.4.0`、`pysam`、`pyfaidx`、`pyranges`、`pybedtools`、`openmm`、`pystan`、`igraph`、`pyscenic`、`cooler`、`trackpy`、`flowcytometrytools`、`cellpose`、`viennarna`、`PyMassSpec`、`python-libsbml`、`cobra`、`reportlab`、`hmmlearn`、`msprime`、`tskit`、`cyvcf2`、`pykalman`、`community`、`fanc`。
- 注意 `fixed_env.yml` 把 `pymc3` 依赖链的 `pystan==3.10.0`(L596) 和 `httpstan==4.13.0`(L391) 注释掉了，`bio_env.yml` 仍要求 `pymc3`/`pystan`。

R：

- `r_packages.yml`（7 行）：`name: biomni_e1`(L1)、channels(L2–L5)、`r-essentials`(L6)、`r-base>=4.4`(L6)。
- `install_r_packages.R`：CRAN 11 个（L47–L59：ggplot2、lme4、dplyr、tidyr、readr、stringr、Matrix、Rcpp、devtools、remotes、harmony）；Bioconductor 6 个（L62–L69：DESeq2、dada2、xcms、flowCore、edgeR、limma）；另加 WGCNA（L89）+ WGCNA 依赖（L91、L97）+ clusterProfiler（L110）。**全部无版本约束**，走 CRAN/BiocManager 当前版本。
- `data/biomni-rebuild/tool-runtime/README.md:30` 记录运行时矩阵 **R-tagged 工具 = 0**：即上游 224 个工具函数没有声明 R 依赖，R 只影响 `A1` 交互式分析环境，不阻塞工具镜像（但会影响“与上游 E1 一致”的声明）。

## 5. CLI 工具（install_cli_tools.sh + cli_tools_config.json）

`cli_tools_config.json`（94 行）定义 7 个工具；安装器按平台从 `downloads` 取 URL（L419–L430），
`--auto` 非交互模式由 `BIOMNI_AUTO_INSTALL=1` 触发（L866–L883）。

| # | 工具 | binary | 固定版本？ | 证据 |
|---|---|---|---|---|
| 1 | PLINK 2.0 | `plink2` | **是**，`alpha6` / `plink2_linux_avx2_20250129.zip` | `cli_tools_config.json:9` |
| 2 | IQ-TREE | `bin/iqtree2` | **是**，`v2.2.2.7` | `:22-24` |
| 3 | GCTA | `gcta64` | **是**，linux `1.94.4`（mac 1.94.1/1.94.3） | `:35-37` |
| 4 | BWA | `bwa` | 否，`git clone https://github.com/lh3/bwa.git`（HEAD） | `:48-50`、`install_cli_tools.sh:262` |
| 5 | FastTree | `FastTree` | 否，下载 `FastTree.c` 源码现场编译（gcc，`-O3`） | `:61-63`、`install_cli_tools.sh:216` |
| 6 | MUSCLE | `muscle` | **是**，`v5.3`（`muscle-linux-x86.v5.3`；无 macos_intel 条目） | `:74-75` |
| 7 | HOMER | `bin/findMotifs.pl` | 否，`configureHomer.pl` 安装脚本（`-install -local … -b`） | `:86-88`、`install_cli_tools.sh:143-197` |

安装器依赖：`wget` 或 `curl`（L13–L22）、`jq`（L25–L35，缺失时 `conda install -y -c conda-forge jq`）、
`unzip`/`tar`/`gcc`/`git`（按工具分支）。**这些系统依赖在 BioAgent 镜像里没有声明**（见第 7 节）。

## 6. new_software_v008.sh（18 行，v0.0.8 增量）

| 行 | 命令 | 固定版本 |
|---|---|---|
| L3 | `pip install transformers sentencepiece langchain-google-genai langchain_ollama mcp` | 否 |
| L4 | `pip install lazyslide` | 否 |
| L5 | `pip install "git+https://github.com/YosefLab/popV.git@refs/pull/100/head"` | PR ref，非版本 |
| L6 | `pip install uv` | 否 |
| L7 | `sudo apt-get install git-lfs` | 否 |
| L8 | `git lfs install` | — |
| L9 | `pip install pybiomart` | 否 |
| L10 | `pip install fair-esm` | 否 |
| L11 | `uv pip install transcriptformer` | 否 |
| L12 | `uv` | 否（重复） |
| L13 | `pip install "zarr>=2.0,<3.0"` | **范围** pin |
| L14 | `uv tool install arc-state` | 否 |
| L15 | `pip install nnunet nibabel nilearn` | 否 |
| L16 | `pip install mi-googlesearch-python` | 否 |
| L17 | `pip install git+https://github.com/pylabrobot/pylabrobot.git` | git HEAD |
| L18 | `conda install weasyprint` | 否 |

其中 `langchain-google-genai` 在 `fixed_env.yml:440` 是注释掉的，v008 又要求装；`nnunet` 正是 `bioimaging` 模块导入失败的原因（`tool-runtime-blockers.json`）。

## 7. 固定版本基线（建议 worker 镜像按此 pin）

来源 `fixed_env.yml`（742 行，714 条依赖，711 条带版本约束）。关键版本：

| 组件 | 版本 | fixed_env.yml |
|---|---|---|
| Python | `3.11.13` | L200 |
| numpy | `2.1.0` | L507 |
| pandas | `2.3.1` | L157 |
| scipy | `1.15.0` | L635 |
| matplotlib-base | `3.10.5` | L144 |
| biopython | `1.85`（conda） | L29 |
| torch | `2.7.1` | L700 |
| transformers | `4.54.1` | L705 |
| scanpy | `1.11.4` | L628 |
| scvi-tools | `1.3.3` | L639 |
| cellpose | `4.0.6` | L291 |
| rdkit | `2025.3.5` | L608 |
| macs2 | `2.2.9.1`（pip；另有 conda `macs2=2.2.9.1` 声明在 L466） | L466 |
| viennarna | `2.7.0` | L720 |
| blast（conda） | `2.16.0` | L30 |
| samtools（conda） | `1.22.1` | L215 |
| gseapy | `1.1.9` | L69 |
| msprime | `1.3.4` | L482 |
| pyliftover | `0.4.1` | L579 |
| cooler | `0.10.4` | L303 |
| pybedtools | `0.12.0` | L568 |
| bwa（conda） | `0.7.19` | L36 |
| bedtools（conda） | `2.31.1` | L28 |
| R base | `>=4.4`（非精确） | `r_packages.yml:6` |

**不要直接照抄 `environment.yml` 建镜像**：它只有 3 个 pin，且 Python 3.11 与现有镜像的 3.12 冲突。建议：
① 用 `fixed_env.yml` 的 711 个 pin 作为 lock 基线；② 用 `new_software_v008.sh` 的 16 条增量补齐 v0.0.8；
③ v008 未给版本的条目（`nnunet`、`transcriptformer`、`arc-state`、`lazyslide`、`pylabrobot`、`popV@PR100`）必须由我们自己 pin 到具体 commit/tag 并写进 `docs/biomni-tools/WORKER-ENV-*.md` 的下一版。

## 8. 与现有 BioAgent worker 镜像的差距

现有声明（`docs/biomni-rebuild/tool-runtime/`）：

| 层 | 文件 | 条数 |
|---|---|---|
| core | `requirements/core.txt` | 16 |
| cpu（实际 `cpu-20261107` 镜像用） | `requirements/cpu.txt` | 40 |
| bio | `requirements/bio.txt` | 18 |
| imaging | `requirements/imaging.txt` | 3 |
| chem | `requirements/chem.txt` | 5 |
| ml | `requirements/ml.txt` | 4 |
| network | `requirements/network.txt` | 13 |
| binaries | `requirements/binaries.txt` | 0（注释：samtools/bcftools/bwa apt + macs2 pip） |

- 镜像 `biogenius/biomni-tools:cpu-20261107`：1,158,416,019 bytes，22/23 模块导入成功，唯一失败 `bioimaging → nnunet`（`evidence/cpu-image.json`、`evidence/cpu-module-smoke.json`）。
- 静态缺口：**28 个缺失 Python 包**（`tool-runtime-remediation.json` → `summary.uniqueMissingPackages`）：DeepPurpose、FlowCytometryTools、FlowKit、PyTDC、accelerate、anthropic、arxiv、cellpose、cobra、cooler、googlesearch-python、harmonypy、msprime、opencv-python-headless、popv、pybedtools、pykalman、pyliftover、pymed、python-libsbml、python-louvain、rdkit、reportlab、scholarly、scikit-image、scvi-tools、trackpy、transformers。
  - 这些正是 A 批里 44 个工具“可离线但镜像缺包”的清单（见 `docs/biomni-tools/tool-batches-20261109.json` 每条 A 行的 `missingPackages`；A 批共 121 个，其中 44 个有缺包）。
- **4 个缺失二进制**（同文件 `summary.uniqueMissingBinaries`）：`bcftools`、`bwa`、`macs2`、`samtools`（注意 `Dockerfile.tools.cpu:9` 已 apt 装 samtools/bcftools/bwa，`Dockerfile.core` 没有；`macs2` 需 pip）。
- **7 个 CLI 工具只覆盖 1 个**：BWA（若用 apt/git）在镜像里；`plink2`、`iqtree2`、`gcta64`、`FastTree`、`muscle`、HOMER 都缺，`cli_tools_config.json` 的 7 个工具无一写进 `requirements/binaries.txt`。
- **R 完全没装**：`r-essentials`、`r-base>=4.4`、18 个 CRAN/Bioc 包都不在镜像声明里；对工具函数无阻塞（R-tagged 0），但影响与上游 E1 环境的一致性声明。
- **v0.0.8 增量缺**：`lazyslide`、`popV@PR100`、`uv`、`git-lfs`、`transcriptformer`、`zarr<3`、`arc-state`、`nnunet`、`nilearn`、`mi-googlesearch-python`、`pylabrobot`、`weasyprint` 都不在 `requirements/*.txt` 里。
- **Python 版本**：镜像 3.12 vs 上游 3.11.13（见第 1 节第 5 条）；`bio_env_py310.yml`（`python=3.10` + `cnvkit`/`samtools`/`bedtools`）是给 `analyze_copy_number_purity_ploidy_and_focal_events` 的专用环境，BioAgent 侧没有对应层。

## 9. 缺失项 checklist（按批次落地顺序）

1. **先补 A 批 44 个工具的镜像缺包**（scikit-image / opencv / rdkit / cobra / python-libsbml / reportlab / FlowKit / FlowCytometryTools / pykalman / trackpy / msprime / cooler / pybedtools / pyliftover / harmonypy / popv / python-louvain）——这些离线可算，只差构建层。
2. **补 `nnunet` + SimpleITK** 以解开 `bioimaging` 10 个工具的模块导入（C 批，fail closed 之外的唯一导入级阻塞）。
3. **B 批出网白名单**：`query_*` 覆盖的 host 见 `tool-batches-20261109.json` 每个 B 行的 `apiHosts`（如 `rest.uniprot.org`、`eutils.ncbi.nlm.nih.gov`、`www.ebi.ac.uk`、`api.fda.gov`），配速率限制；失败文本与上游一致。
4. **C 批数据湖/GPU/凭据**：**13 个**数据湖文件引用（`ddinter_*.csv` 8 个、`sgRNA_KO_SP_*.txt` 2 个、`txgnn_*.pkl` 2 个、`czi_census_datasets_v4.parquet` 1 个）+ **7 个** `data_lake_path` 参数工具、7 个 GPU 工具、2 个 Synapse 凭据工具；入口保留 fail closed，不装进通用镜像。
5. **CI 同镜像**：把 `docs/biomni-rebuild/tool-runtime/Dockerfile.tools.cpu`（或新的 3.11 基线）作为 CI 的唯一工具镜像，并由 `data/biomni-tools/tool-execution-receipts.json` 记录真实执行回执；当前回执 `total 4 / runnable 3 / validated 0`，不能当作验证。

## 10. 复现

```powershell
# 上游环境声明（只读）
Get-Content upstream/biomni/biomni_env/environment.yml
Get-Content upstream/biomni/biomni_env/r_packages.yml
Get-Content upstream/biomni/biomni_env/cli_tools_config.json
Get-Content upstream/biomni/biomni_env/new_software_v008.sh
# 固定版本基线
Select-String -Path upstream/biomni/biomni_env/fixed_env.yml -Pattern 'python=|numpy==|torch==|scanpy=='
# 现有缺口
Get-Content data/biomni-tools/tool-runtime-remediation.json | Select-String uniqueMissingPackages
Get-Content docs/biomni-rebuild/tool-runtime/evidence/cpu-module-smoke.json
```

## 11. 已知限制

- 本文数字来自静态文件，没有实际 `conda env create` / `docker build` 验证；`fixed_env.yml` 的 711 个 pin 是否可在同一 solver 下协调未验证。
- `bio_env.yml` / `environment.yml` 的依赖总数按行数统计（11 + 51 / 30），不是解析后的包名去重数；`fixed_env.yml` 的 714 条按 YAML 列表条目统计。
- 上游 `README.md:18` 说 E1 安装“>10 小时、≥30 GB 磁盘”，`fixed_env.yml` 路线“≥13 GB”；BioAgent 现有 CPU 镜像 1.16 GB，两者不是同一量级，A/B/C 分批正是为此。
