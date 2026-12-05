# Biomni 工具链资产复制台账（REPLICATION-LEDGER）

本文件由 `python scripts/fetch-biomni-assets.py --report` 依据 `data/biomni-assets/asset-manifest.json` 的实跑结果生成。
**status 不是人手填的**：manifest 的 `status` 由 `build-assets-lock.py --sync-manifest` 从 `ASSETS.lock.json` 派生回写（copied/blocked/delegated/pending）；资产级复制判定以 lock 为准。

## 总览

| 状态 | 条数 |
|---|---:|
| copied（主 artifact 完整且已实测；lock 词汇） | 18 |
| blocked（缺凭证/网络条件，或本体未落） | 12 |
| delegated（实时服务，只留端点契约） | 2 |
| pending（未完成，.part 可续传） | 1 |
| **合计** | **33** |

- 已落地并校验的字节总数：**10.3 GiB**（11,069,644,394 bytes）
- 最大的 3 个文件：
   1. `chatnt/model-00001-of-00004.safetensors` — 4.7 GiB（`chatnt`, sha256 `08ad2c4dfd29`）
   2. `state/model.safetensors` — 2.7 GiB（`state`, sha256 `3ebec58bd9e9`）
   3. `esm/model.safetensors` — 2.4 GiB（`esm`, sha256 `a08adabb949f`）

## 逐条结果

| # | id | 分组 | 来源 | 大小 | sha256(12) | 状态 | 失败原因 |
|---:|---|---|---|---:|---|---|---|
| 1 | `uce` | gpu_weights | `codeload.github.com/snap-stanford/UCE/tar.gz/refs/heads...` | 87.1 KiB | `cfd24a8c2773` | **blocked** | 权重文件 4layer_model.torch / uce-4L-33M：不在 GitHub 仓库内（仓库最大 blob 仅 0.30 MB，为 notebook），上游通过 Google Drive / Figs... |
| 2 | `state` | gpu_weights | `hf-mirror.com/arcinstitute/SE-600M/resolve/main/model.s...` | 3.0 GiB | `3ebec58bd9e9` | **copied** | - |
| 3 | `transcriptformer` | gpu_weights | `pypi.org/pypi/transcriptformer/json` | 94.9 KiB | `85a875e46499` | **blocked** | 权重 tf-sapiens / tf-exemplar / tf-metazoa（数 GB）：上游由 `transcriptformer download <model_type>` 从 HF 拉取，本机 hugg... |
| 4 | `esm` | gpu_weights | `hf-mirror.com/biohub/esm2_t33_650M_UR50D/resolve/main/m...` | 2.4 GiB | `a08adabb949f` | **copied** | - |
| 5 | `scgpt` | gpu_weights | `pypi.org/pypi/scgpt/json` | 845.1 KiB | `7de5d359dc56` | **blocked** | whole-human 权重与基因词表（several GB）：不在 PyPI 包内，上游走 HF / Google Drive；hf-mirror 上探 org 级 repo 均 404，Google Drive... |
| 6 | `chatnt` | gpu_weights | `hf-mirror.com/InstaDeepAI/ChatNT/resolve/main/model-000...` | 15.0 GiB | `08ad2c4dfd29` | **pending** | - |
| 7 | `txgnn` | gpu_weights | `pypi.org/pypi/txgnn/json` | 48.3 KiB | `c278c91ad4e1` | **blocked** | 预训练检查点与 PrimeKG 子图：上游托管在 Harvard Dataverse / Google Drive，本机均不可达 |
| 8 | `nnunet` | gpu_weights | `codeload.github.com/MIC-DKFZ/nnUNet/tar.gz/refs/tags/v2...` | 4.0 MiB | `d1fbdf741eab` | **blocked** | 预训练权重 https://zenodo.org/record/4003545/files/<TaskID>.zip?download=1 —— 本机 zenodo.org DNS 解析失败；直连 CERN IP（... |
| 9 | `diffdock` | gpu_weights | `codeload.github.com/gcorso/DiffDock/tar.gz/refs/tags/v1...` | 1.2 MiB | `77a860bf6545` | **blocked** | 权重 workdir/（score_model / confidence_model / translation_model / rotation_model 四件套）：上游 Biomni 通过 docker pu... |
| 10 | `vina` | gpu_weights | `github.com/ccsb-scripps/AutoDock-Vina/releases/download...` | 3.9 MiB | `f31f774f723b` | **copied** | - |
| 11 | `ima` | external_service | `raw.githubusercontent.com/snap-stanford/Biomni/400c1f36...` | 110.2 KiB | `74714f05594d` | **blocked** | IMA 图谱端点与图谱本体：无公开 URL，只在内部 DATA_ROOT 挂载（/dfs/project/bioagentos/data/singlecell/）与 IMA_SERVICE_ENDPOINT 中提供 |
| 12 | `synapse` | external_service | `raw.githubusercontent.com/snap-stanford/Biomni/400c1f36...` | 194.0 KiB | `7c0f8f000176` | **blocked** | SYNAPSE_AUTH_TOKEN（个人访问令牌）：https://www.synapse.org/ 返回 403（含浏览器 UA），未带 Authorization 头时所有 REST 调用被拒。令牌从 syn... |
| 13 | `addgene` | external_service | `www.addgene.org/50000/sequences/` | 287.4 KiB | `9c97524fbe33` | **delegated** | - |
| 14 | `archs4` | external_service | `maayanlab.cloud/archs4/` | 41.7 KiB | `a6ebf2ffc010` | **blocked** | - |
| 15 | `biomart` | external_service | `rest.ensembl.org/info/software?content-type=application...` | 453 B | `2e56831cafd5` | **delegated** | - |
| 16 | `ddinter` | external_service | `ddinter.scbdd.com/static/media/download/ddinter_downloa...` | 12.5 MiB | `a22ca451d2b7` | **copied** | - |
| 17 | `celltypist` | external_service | `celltypist.cog.sanger.ac.uk/models/Pan_Immune_CellTypis...` | 2.7 MiB | `f617fcd7863b` | **copied** | - |
| 18 | `macs2` | external_binary | `conda.anaconda.org/bioconda/linux-64/macs2-2.2.9.1-py31...` | 1.4 MiB | `5f10ab8cd30f` | **copied** | - |
| 19 | `homer` | external_binary | `conda.anaconda.org/bioconda/linux-64/homer-5.1-pl5321hc...` | 24.3 MiB | `4630e258837c` | **copied** | - |
| 20 | `cell_ranger` | external_binary | `cf.10xgenomics.com/releases/cell-exp/cellranger-8.0.0.t...` | - | `` | **blocked** | not all artifacts fetched yet |
| 21 | `bismark` | external_binary | `conda.anaconda.org/bioconda/linux-64/bismark-3.6.0-hfa8...` | 3.1 MiB | `571d88455880` | **copied** | - |
| 22 | `juicer` | external_binary | `codeload.github.com/aidenlab/juicer/tar.gz/refs/tags/1.6` | 844.8 KiB | `cef7783a2ddf` | **blocked** | juicer_tools.jar（约 40 MB，Java 版 .hic 读写工具）：不在 GitHub release assets 内（aidenlab/juicer 的 1.6 release assets ... |
| 23 | `cnvkit` | external_binary | `conda.anaconda.org/bioconda/linux-64/cnvkit-0.9.6-py37_...` | 234.7 KiB | `2bac22fcc22b` | **copied** | - |
| 24 | `ascat` | external_binary | `codeload.github.com/VanLoo-lab/ASCAT/tar.gz/refs/heads/...` | 30.6 MiB | `a7610afcf8b1` | **blocked** | R 运行时 + ASCAT 的 Bioconductor 依赖链（DNAcopy / GRanges / Rsamtools 等）：bioconda 无 bioconductor-ascat 与 r-ascat 包... |
| 25 | `lumpy` | external_binary | `conda.anaconda.org/bioconda/linux-64/lumpy-sv-0.3.1-py2...` | 4.3 MiB | `5d07bd452566` | **copied** | - |
| 26 | `snpeff` | external_binary | `conda.anaconda.org/bioconda/linux-64/snpeff-4.1l-5.tar.bz2` | 18.3 MiB | `5ead855c12f7` | **copied** | - |
| 27 | `cli_plink2` | cli_tools | `s3.amazonaws.com/plink2-assets/alpha6/plink2_linux_avx2...` | 9.8 MiB | `979d33601e5e` | **copied** | - |
| 28 | `cli_iqtree` | cli_tools | `github.com/iqtree/iqtree2/releases/download/v2.2.2.7/iq...` | 9.4 MiB | `7600a995810d` | **copied** | - |
| 29 | `cli_gcta` | cli_tools | `yanglab.westlake.edu.cn/software/gcta/bin/gcta-1.94.4-l...` | 24.0 MiB | `2a90449fd653` | **copied** | - |
| 30 | `cli_bwa` | cli_tools | `conda.anaconda.org/bioconda/linux-64/bwa-0.7.19-h577a1d...` | 638.9 KiB | `6914985666bd` | **copied** | - |
| 31 | `cli_fasttree` | cli_tools | `morgannprice.github.io/fasttree/FastTree.c` | 579.7 KiB | `975202a6b74c` | **copied** | - |
| 32 | `cli_muscle` | cli_tools | `github.com/rcedgar/muscle/releases/download/v5.3/muscle...` | 4.0 MiB | `318abeb951d7` | **copied** | - |
| 33 | `cli_homer` | cli_tools | `homer.ucsd.edu/homer/configureHomer.pl` | 24.3 MiB | `ccdaa3004a0e` | **copied** | - |

## 为什么这条不可达（具体证据）

### `uce` — UCE

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：1/1 个 artifact
- 缺口：权重文件 4layer_model.torch / uce-4L-33M：不在 GitHub 仓库内（仓库最大 blob 仅 0.30 MB，为 notebook），上游通过 Google Drive / Figshare 分发，两者在本机均不可达
- 补齐方式：仓库源码落地后仍需把权重放到 <repo>/model_files/，并 pip install 该仓库。weights_only 的缺口见 missing_required。

### `transcriptformer` — Transcriptformer

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：2/2 个 artifact
- 缺口：权重 tf-sapiens / tf-exemplar / tf-metazoa（数 GB）：上游由 `transcriptformer download <model_type>` 从 HF 拉取，本机 huggingface.co DNS 被投毒、hf-mirror 上未探到对应 repo（tahoebio/TranscriptFormer 与 czi-transcriptformer/TranscriptFormer-Human 均 404）
- 补齐方式：已复制完整 Python 包（含 download 子命令与 tokenizer 处理逻辑），到能访问 HF 的机器上执行 `transcriptformer download tf-sapiens` 即可补齐权重。

### `scgpt` — scGPT

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：2/2 个 artifact
- 缺口：whole-human 权重与基因词表（several GB）：不在 PyPI 包内，上游走 HF / Google Drive；hf-mirror 上探 org 级 repo 均 404，Google Drive 在本机不可达
- 补齐方式：Python 包与 API 已完整落地，权重缺口见 missing_required。

### `txgnn` — TxGNN

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：2/2 个 artifact
- 缺口：预训练检查点与 PrimeKG 子图：上游托管在 Harvard Dataverse / Google Drive，本机均不可达
- 补齐方式：Python 包（含 TxGNN 模型定义与 load 逻辑）已落地，权重缺口见 missing_required。

### `nnunet` — nnU-Net

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：2/2 个 artifact
- 缺口：预训练权重 https://zenodo.org/record/4003545/files/<TaskID>.zip?download=1 —— 本机 zenodo.org DNS 解析失败；直连 CERN IP（188.185.42.113 / 137.138.121.78 / 188.185.45.63）443 端口 TLS 握手失败，80 端口经代理返回 502；archive.org 镜像同样 000。这是唯一被记为 pip 无解 的硬阻塞，10 个 bioimaging 工具依赖它。
- 补齐方式：已取到 nnU-Net v2.4.1 完整源码（含 nnunetv2 全部入口与权重下载器），并记录 5 个可直接运行的补齐命令（见 ledger 的 nnU-Net 段）。凭证/网络条件：能把 zenodo.org 加入允许列表即可。

### `diffdock` — DiffDock

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：1/1 个 artifact
- 缺口：权重 workdir/（score_model / confidence_model / translation_model / rotation_model 四件套）：上游 Biomni 通过 docker pull rbgcsail/diffdock 获得，本机 Docker Hub 不可达（auth.docker.io 与 registry-1.docker.io 均 000）；GitHub release v1.1.3 的 assets 数为 0，workdir.zip 与 score_model.pt 直链均 404
- 补齐方式：已取到完整推理源码（inference.py + default_inference_args.yaml + 示例结构）。权重补齐需要能访问 Docker Hub 的机器：docker pull rbgcsail/diffdock。

### `ima` — IMA 图谱

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：1/1 个 artifact
- 需要的凭证：`IMA_SERVICE_ENDPOINT`
- 缺口：IMA 图谱端点与图谱本体：无公开 URL，只在内部 DATA_ROOT 挂载（/dfs/project/bioagentos/data/singlecell/）与 IMA_SERVICE_ENDPOINT 中提供
- 补齐方式：已从上游源码抽出调用契约（map_to_ima_interpret_scRNA 的入参、adata.obs 依赖、返回结构），可离线评审；在线查询仍需内网与端点。

### `synapse` — Synapse

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：1/1 个 artifact
- 需要的凭证：`SYNAPSE_AUTH_TOKEN`
- 缺口：SYNAPSE_AUTH_TOKEN（个人访问令牌）：https://www.synapse.org/ 返回 403（含浏览器 UA），未带 Authorization 头时所有 REST 调用被拒。令牌从 synapse.org 个人设置页生成，需登录账号。
- 补齐方式：已落地上游调用契约（repo-prod.prod.sagebase.org REST 端点、query/download 两段逻辑、错误分支）。拿到令牌后一条命令验证：curl -H "Authorization: Bearer $SYNAPSE_AUTH_TOKEN" https://repo-prod.prod.sagebase.org/repo/v1/entity/syn4939648

### `archs4` — ARCHS4

- 状态：**blocked**
- 复制范围：`full`
- 已落盘：2/2 个 artifact
- 补齐方式：已落地真实响应（服务首页 + 数据下载索引页）与上游 gget.archs4(gene, which='tissue') 的调用契约快照。整库 human_gene_v2.latest.h5 约 30 GB 量级，按需再拉；离线可用的是元数据与接口契约，表达值仍需在线查询或整库下载。

### `cell_ranger` — Cell Ranger

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：0/0 个 artifact
- 需要的凭证：`TENX_ACCOUNT_EMAIL`
- 缺口：10x Genomics 账号 + 接受 Cell Ranger EULA：https://cf.10xgenomics.com/releases/cell-exp/cellranger-8.0.0.tar.gz 与 7.2.0 均返回 403（含浏览器 UA），下载页 https://www.10xgenomics.com/support/software/cell-ranger/downloads 返回 429。无账号无令牌，纯凭证阻塞。
- 补齐方式：凭证到手后一条命令：curl -L -b 'session=<10x 登录 cookie>' -o cellranger-8.0.0.tar.gz https://cf.10xgenomics.com/releases/cell-exp/cellranger-8.0.0.tar.gz。参考转录组 refdata-gex-GRCh38-2024-A 另需同样授权。已落地 403 响应体作为证据。

### `juicer` — Juicer

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：1/1 个 artifact
- 缺口：juicer_tools.jar（约 40 MB，Java 版 .hic 读写工具）：不在 GitHub release assets 内（aidenlab/juicer 的 1.6 release assets 数为 0），也不在 bioconda（juicer / juicer_tools 两个包名均 404），上游由 juicer.sh 首次运行时从 aidenlab.org 懒下载
- 补齐方式：juicer.sh 主流程脚本已完整落地。补齐 jar：curl -L -o juicer_tools.jar https://hicfiles.s3.amazonaws.com/hiseq/juicer_tools.1.9.9_jcuda.0.14.jar（需能访问 aidenlab/S3 的 hicfiles 桶）。

### `ascat` — ASCAT

- 状态：**blocked**
- 复制范围：`partial_metadata`
- 已落盘：1/1 个 artifact
- 缺口：R 运行时 + ASCAT 的 Bioconductor 依赖链（DNAcopy / GRanges / Rsamtools 等）：bioconda 无 bioconductor-ascat 与 r-ascat 包（均 404），本机无 R，无法完成可执行状态的构建
- 补齐方式：ASCAT 的完整 R 源码已落地（含 ascat.prepareHTS / ascat.runAscat 主体）。构建需 R>=4.0 + Bioconductor 依赖；在有 R 的环境里 R CMD INSTALL ASCAT-master 即可。

## 复现命令

```bash
export BIOMNI_ASSET_ROOT=D:/biomni-assets
python scripts/fetch-biomni-assets.py --plan --probe   # 出预算
python scripts/fetch-biomni-assets.py --fetch all        # 下载（可断点续传）
python scripts/fetch-biomni-assets.py --verify            # 重算哈希比对
python scripts/fetch-biomni-assets.py --report            # 重新生成本文件
```

