#!/usr/bin/env python3
"""生成 `deploy/biomni-assets/ASSETS.lock.json` 与 `deploy/biomni-assets/GATES.json`。

为什么要有生成器而不是手写两份 JSON
------------------------------------
`status` / `sha256` / `sizeBytes` 必须由实跑产生（`scripts/fetch-biomni-assets.py`
的结果写在 `data/biomni-assets/asset-manifest.json` 里）。手抄一次就必然出现
"台账说下载了、盘上没有" 的两份账。本脚本只做**搬运与投影**，不做任何推断：

- `sha256` / `sizeBytes` / `license` 一律从 manifest 抄，manifest 为 null 就写 null；
- 本脚本**不会**为了过判据而补齐任何字段（宁可判红，也不伪造）。

字段名与枚举的出处（逐条可查，不是自创）
----------------------------------------
| 字段 | 出处 |
|---|---|
| `schemaVersion` / `assets[]` | ACCEPTANCE §3.3 |
| `id` / `kind` / `role` / `placement` / `forTools` / `upstreamUrl` / `sha256` / `sizeBytes` / `localPath` / `stagedVia` / `license` / `verifyCmd` / `stagedAt` / `stagedBy` | ACCEPTANCE §3.3（**唯一权威字段清单**） |
| `kind` 枚举 `weights|dataset|external-program|cli|package` | DESIGN §9.2 |
| `placement` 枚举 `image|volume|object-store|object-store+volume|oci` | DESIGN §12.1(3) + ACCEPTANCE §3.3 |
| `role` 枚举 `tool|oracle|runtime` | ACCEPTANCE §3.3 + §12.1(1) |
| `localPath` 必须是"计算节点看到的路径"、`stagedVia` 三站校验点 | DESIGN §9.6 |
| `forTools` / `upstreamUrl`（= §9.2 的 `usedBy` / `sourceUrl`，ACCEPTANCE §3.3 用前者） | ACCEPTANCE §3.3 + §3.4 逐条表 |
| `GATES.gates[]` 全部字段 | ACCEPTANCE §3.5 + DESIGN §9.6 |
| `probe` / `expectFailClosedCode` / `firstGreenPending` / `gateJob= tianhe/yhbatch` | ACCEPTANCE L6-7a + DESIGN §9.6 |

本脚本在 ACCEPTANCE §3.3 的字段之外只加了这些，每一个都在文件里带 `*Rationale` 说明：
`status`（copied|pending|blocked|delegated）、`statusBasis`（一句话原因，可机器判定非空）、
`evidence`（证据文件路径列表，DESIGN §9.6 `GATES.evidence` 的同名概念）、
`artifactKind`/`artifactKindBasis`（回答"落盘的字节到底是不是权重"）、
`sidecarIncomplete`（附属文件失败清单，主判定成立也必须可见）、
`sha256Basis`（上游发布值 vs 本机自算，不许混淆）、`downloadProgress`（进行中条目的已下字节）。
`status` 不在 ACCEPTANCE §3.3 里，但它来自本任务口径；`localPathHop` 见 `PATH_SEMANTICS`。

用法
----
    python scripts/build-assets-lock.py                     # 生成两份 JSON
    python scripts/build-assets-lock.py --check             # 只校验不落盘（判据自检）
    python scripts/build-assets-lock.py --json-report r.json # 机器可读结果
    python scripts/build-assets-lock.py --verified-at 2026-12-05T14:00:00Z

退出码
------
    0  生成/校验通过
    1  判据不通过（形状、条数、枚举、forTools 命中率任一红）
    2  输入缺失（manifest 不存在 / 不可解析）
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "data" / "biomni-assets" / "asset-manifest.json"
MATRIX_PATH = REPO_ROOT / "data" / "biomni-tools" / "tool-matrix.json"
OUT_DIR = REPO_ROOT / "deploy" / "biomni-assets"
LOCK_PATH = OUT_DIR / "ASSETS.lock.json"
GATES_PATH = OUT_DIR / "GATES.json"
EVIDENCE_DIR = REPO_ROOT / "docs" / "biomni-assets" / "evidence"

# 资产实测发生处（与 manifest 的 `asset_root_default` 同值）。只用于**测量**：
# 主 artifact 还在下的时候，`.part` 在盘上有多少字节，是这台机器现场 stat 出来的，
# 不是从任何地方推断的。CI 上没有这个目录就测不到 —— 那就不写 downloadProgress，
# 台账里也不会凭空出现进度。
ASSET_ROOT_DEFAULT = "D:/biomni-assets"

EXPECTED_ASSET_COUNT = 33  # ACCEPTANCE §3.3 「条目数 == 33」

SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
LOCALPATH_RE = re.compile(r"^/.*biomni-assets/")

# ---------------------------------------------------------------- 口径表

# 交付根：volume 落天河 /vol8（计算节点可见）；image 落镜像内 /opt/biomni-assets。
# DESIGN §9.4 判定表：权重 → 卷；可执行 <100MB → 镜像（B1/B4）。
DELIVERY_VOLUME = "/vol8/home/hnyy_lc/biomni-assets/weights"
DELIVERY_IMAGE = "/opt/biomni-assets"

GROUP_RULES: dict[str, dict[str, str]] = {
    "gpu_weights": {"kind": "weights", "placement": "volume", "delivery": DELIVERY_VOLUME},
    "external_service": {"kind": "dataset", "placement": "image", "delivery": DELIVERY_IMAGE},
    "external_binary": {"kind": "external-program", "placement": "image", "delivery": DELIVERY_IMAGE},
    "cli_tools": {"kind": "cli", "placement": "image", "delivery": DELIVERY_IMAGE},
}

# 单条覆盖：vina 是"执行侧二进制"（ACCEPTANCE §3.4 #10「GPU（执行侧 hpc_binary）」），
# celltypist 的落盘物是模型目录（DESIGN §9.4「Cellpose/Omnipose 权重」同类）。
KIND_OVERRIDE: dict[str, str] = {"vina": "external-program", "celltypist": "weights"}

# forTools：ACCEPTANCE §3.4 的"上游函数"列 + tool-matrix 的 toolchain_* 行。
# 两个都写，是为了让「工具→资产」与「资产→工具」两个方向都能反查。
TOOLCHAIN_FOR: dict[str, str] = {
    "uce": "toolchain_gpu.chain_uce",
    "state": "toolchain_gpu.chain_state",
    "transcriptformer": "toolchain_gpu.chain_transcriptformer",
    "esm": "toolchain_gpu.chain_esm",
    "scgpt": "toolchain_gpu.chain_scgpt",
    "chatnt": "toolchain_gpu.chain_chatnt",
    "txgnn": "toolchain_gpu.chain_txgnn",
    "nnunet": "toolchain_gpu.chain_nnunet",
    "diffdock": "toolchain_gpu.chain_diffdock",
    "vina": "toolchain_gpu.chain_vina",
    "ima": "toolchain_service.chain_ima",
    "synapse": "toolchain_service.chain_synapse",
    "addgene": "toolchain_service.chain_addgene",
    "archs4": "toolchain_service.chain_archs4",
    "biomart": "toolchain_service.chain_biomart",
    "ddinter": "toolchain_service.chain_ddinter",
    "celltypist": "toolchain_service.chain_celltypist",
    "macs2": "toolchain_binary.chain_macs2",
    "homer": "toolchain_binary.chain_homer",
    "cell_ranger": "toolchain_binary.chain_cell_ranger",
    "bismark": "toolchain_binary.chain_bismark",
    "juicer": "toolchain_binary.chain_juicer",
    "cnvkit": "toolchain_binary.chain_cnvkit",
    "ascat": "toolchain_binary.chain_ascat",
    "lumpy": "toolchain_binary.chain_lumpy",
    "snpeff": "toolchain_binary.chain_snpeff",
}

# ACCEPTANCE §3.4「上游函数」列（"—（上游无）"的不写）。
UPSTREAM_FOR: dict[str, str] = {
    "uce": "genomics.get_uce_embeddings_scRNA",
    "state": "genomics.generate_embeddings_with_state",
    "transcriptformer": "genomics.generate_transcriptformer_embeddings",
    "esm": "genomics.generate_gene_embeddings_with_ESM_models",
    "chatnt": "systems_biology.query_chatnt",
    "txgnn": "pharmacology.retrieve_topk_repurposing_drugs_from_disease_txgnn",
    "nnunet": "bioimaging.segment_with_nn_unet",
    "diffdock": "pharmacology.run_diffdock_with_smiles",
    "vina": "pharmacology.docking_autodock_vina",
    "ima": "genomics.map_to_ima_interpret_scRNA",
    "synapse": "database.query_synapse",
    "addgene": "molecular_biology.get_plasmid_sequence",
    "archs4": "genomics.get_rna_seq_archs4",
    "biomart": "genomics.interspecies_gene_conversion",
    "ddinter": "pharmacology.query_drug_interactions",
    "celltypist": "genomics.unsupervised_celltype_transfer_between_scRNA_datasets",
    "macs2": "genomics.perform_chipseq_peak_calling_with_macs2",
    "homer": "genomics.find_enriched_motifs_with_homer",
    "juicer": "genomics.analyze_chromatin_interactions",
    "cnvkit": "cancer_biology.analyze_copy_number_purity_ploidy_and_focal_events",
    "ascat": "cancer_biology.analyze_copy_number_purity_ploidy_and_focal_events",
    "lumpy": "cancer_biology.detect_and_characterize_structural_variations",
    "snpeff": "cancer_biology.detect_and_annotate_somatic_mutations",
}

# 7 个上游 CLI（`data/biomni-assets/asset-manifest.json` 的 cli_tools 组）。
# 它们在 tool-matrix 的 224 条里没有对应函数（ACCEPTANCE §3.4 #27–#33 上游函数列即 "—"），
# 因此 forTools 为空数组 + `cliName` 锚定到 `env-cli-tools.json` 的 name。
CLI_NAME: dict[str, str] = {
    "cli_plink2": "plink2",
    "cli_iqtree": "iqtree2",
    "cli_gcta": "gcta64",
    "cli_bwa": "bwa",
    "cli_fasttree": "FastTree",
    "cli_muscle": "muscle",
    "cli_homer": "homer",
}

# ---------------------------------------------------------------- artifactKind
#
# 为什么 `kind` 不够用：`kind` 是 DESIGN §9.2 的**交付形态**枚举（weights / dataset /
# external-program / cli / package），它必须保持五值不变（ACCEPTANCE §3.3 的硬判据）。
# 但 `group=gpu_weights` 的 10 条里，真正是模型权重的只有 3 条（state / esm / chatnt）；
# uce / nnunet / diffdock 落盘的是 GitHub 源码归档，transcriptformer / scgpt / txgnn
# 落盘的是 PyPI 元数据 JSON。把它们统称 "gpu_weights" 会让人误以为"10 个权重都复制完了"。
#
# 所以另加一个**不参与 §3.3 判据**的描述字段 `artifactKind`：它回答"这一条落盘的字节
# 到底是什么"，并且每条都配一句话 `artifactKindBasis` 说明"真实权重由谁分发"。
# 33 条逐条写死（不走 group 推导）——推导会把 nnunet 推回 "weights"，正是在掩盖问题。
#
# 枚举（8 值）：
#   model-weights         加载推理用的模型权重/检查点本体
#   source-archive        上游源码归档（tar.gz/zip），不含权重
#   pypi-metadata         PyPI JSON 元数据 + 分发包（可安装性快照，不含权重）
#   dataset               可直接加载的数据本体（表/矩阵）
#   api-contract-snapshot 实时网络服务的端点契约快照（HTML/JSON/probe 脚本）
#   cli-binary            CLI 工具的分发物（上游二进制 / conda 包 / 单一源码文件）
#   package               以 conda 包形式落盘的可执行程序
#   external-program      单个外部可执行程序/其发行包（无 conda 渠道）
ARTIFACT_KIND: dict[str, str] = {
    # —— gpu_weights 组 10 条：3 条真权重 + 3 条源码归档 + 3 条 PyPI 元数据 + 1 条二进制 ——
    "state": "model-weights",
    "esm": "model-weights",
    "chatnt": "model-weights",
    "uce": "source-archive",
    "nnunet": "source-archive",
    "diffdock": "source-archive",
    "transcriptformer": "pypi-metadata",
    "scgpt": "pypi-metadata",
    "txgnn": "pypi-metadata",
    "vina": "external-program",
    # —— external_service 组 7 条 ——
    "ima": "api-contract-snapshot",
    "synapse": "api-contract-snapshot",
    "addgene": "api-contract-snapshot",
    "archs4": "api-contract-snapshot",
    "biomart": "api-contract-snapshot",
    "ddinter": "dataset",
    "celltypist": "model-weights",
    # —— external_binary 组 9 条 ——
    "macs2": "package",
    "homer": "package",
    "bismark": "package",
    "cnvkit": "package",
    "lumpy": "package",
    "snpeff": "package",
    "juicer": "source-archive",
    "ascat": "source-archive",
    "cell_ranger": "external-program",
    # —— cli_tools 组 7 条 ——
    "cli_plink2": "cli-binary",
    "cli_iqtree": "cli-binary",
    "cli_gcta": "cli-binary",
    "cli_bwa": "cli-binary",
    "cli_fasttree": "cli-binary",
    "cli_muscle": "cli-binary",
    "cli_homer": "cli-binary",
}

# 每条一句话说明"这到底是什么、真实权重/本体由谁分发"。归属方向逐条写死，
# 不写成模板，因为模板会把每一条的具体渠道抹平（那正是本轮要纠正的误读）。
ARTIFACT_KIND_BASIS: dict[str, str] = {
    "state": "SE-600M 的 model.safetensors（2.86 GB）+ 蛋白嵌入表，是本条要复制的权重本体；"
             "上游 hf-mirror `arcinstitute/SE-600M` 分发",
    "esm": "ESM-2 t33 650M 的 model.safetensors（2.61 GB），是本条要复制的权重本体；"
            "上游 hf-mirror `biohub/esm2_t33_650M_UR50D` 分发",
    "chatnt": "ChatNT 的 4 个 safetensors 分片（合计约 16.1 GB），是本条要复制的权重本体；"
              "上游 hf-mirror `InstaDeepAI/ChatNT` 分发",
    "uce": "GitHub `snap-stanford/UCE` 的 main 分支源码归档（89 KB）；"
           "真实权重 `4layer_model.torch` 不在仓库内，上游由 Google Drive / Figshare 分发，"
           "**本条落盘的字节不是权重**",
    "nnunet": "GitHub `MIC-DKFZ/nnUNet` v2.4.1 的源码 tar.gz（约 4.17 MB），含全部入口与权重下载器；"
              "**本条落盘的字节不是 nnU-Net 预训练权重**。真正的权重（`Task*.zip`，全套几十 GB）"
              "只在 Zenodo `zenodo.org/record/4003545` 分发，不在这 33 条里，"
              "它对应独立门 `gpu-nnunet-weights`",
    "diffdock": "GitHub `gcorso/DiffDock` v1.1.3 的源码 tar.gz（约 1.24 MB）；"
                "真实权重 `workdir/`（score/confidence/translation/rotation 四件套）"
                "由 Docker 镜像 `rbgcsail/diffdock` 分发，**本条落盘的字节不是权重**",
    "transcriptformer": "PyPI `transcriptformer` 的 JSON 元数据（39 KB）+ wheel；"
                        "真实权重 `tf-sapiens`/`tf-exemplar`/`tf-metazoa`（数 GB）由 "
                        "`transcriptformer download` 从 HF 拉取，**本条落盘的字节不是权重**",
    "scgpt": "PyPI `scgpt` 的 JSON 元数据（33 KB）+ wheel；"
             "真实权重 `whole-human` 与基因词表（数 GB）由 HF / Google Drive 分发，"
             "**本条落盘的字节不是权重**",
    "txgnn": "PyPI `txgnn` 的 JSON 元数据（9.6 KB）+ sdist；"
             "预训练检查点与 PrimeKG 子图由 Harvard Dataverse / Google Drive 分发，"
             "**本条落盘的字节不是权重**",
    "vina": "AutoDock-Vina 1.2.7 的 Linux x86_64 可执行文件（4.06 MB），由 GitHub Releases 分发；"
            "本条是程序本体，不依赖模型权重",
    "ima": "IMA 上游工具模块 `genomics.py` 的源码快照 + 端点契约；"
           "图谱本体与细胞类型映射表在内部 DATA_ROOT / IMA_SERVICE_ENDPOINT 提供，本条不复制其字节",
    "synapse": "Synapse 上游模块 `database.py` 的源码快照 + REST 契约；"
               "数据本体在 Synapse 项目 syn4939648 内，需 SYNAPSE_AUTH_TOKEN",
    "addgene": "Addgene 质粒 50000 的序列页 HTML 快照 + 上游模块源码；"
               "本体是按需查询的机构 API（实时服务），本条只保留契约快照",
    "archs4": "ARCHS4 站点页 HTML 快照（42 KB）；"
              "本体是 human/mouse `.h5`（约 30 GB 量级），由 S3 直连对象 URL 分发，本条不复制其字节",
    "biomart": "Ensembl BioMart 的 REST 导出样例 JSON（454 B）；"
               "本体是实时导出服务，本条只保留列契约快照",
    "ddinter": "DDInter 2.0 的 DDI 关系表 CSV（A/B/D/H 四份，合计约 6.4 MB），"
               "是可直接加载的数据本体（不是模型权重）",
    "celltypist": "CellTypist `Immune_All_Low.pkl` 推理模型目录（2.8 MB），"
                  "是本条要复制的模型本体（体积小，属接口级模型而非大权重）",
    "macs2": "bioconda `macs2-2.2.9.1` 的 conda 包（1.46 MB），是可执行程序分发物",
    "homer": "bioconda `homer-5.1` 的 conda 包（25 MB）+ `configureHomer.pl`，是可执行程序分发物",
    "bismark": "bioconda `bismark-3.6.0` 的 conda 包（3.23 MB），是可执行程序分发物",
    "cnvkit": "bioconda `cnvkit-0.9.6` 的 conda 包（240 KB），是可执行程序分发物",
    "lumpy": "bioconda `lumpy-sv-0.3.1` 的 conda 包（4.55 MB），是可执行程序分发物",
    "snpeff": "bioconda `snpeff-4.1l-5` 的 conda 包（19 MB），是可执行程序分发物",
    "juicer": "GitHub `aidenlab/juicer` 1.6 的源码 tar.gz（865 KB）；"
              "本体 `juicer_tools.jar`（约 40 MB）不在 release assets 内，由 juicer.sh 懒下载",
    "ascat": "GitHub `VanLoo-lab/ASCAT` master 的源码 tar.gz（32 MB）；"
             "运行时依赖 R + Bioconductor 链，本条落盘的是源码而非可运行环境",
    "cell_ranger": "10x Cell Ranger 发行包（tarball，无本地副本）；纯凭证阻塞，"
                   "需 10x 账号 + 接受 EULA，本条没有落盘字节",
    "cli_plink2": "plink2 alpha6 Linux AVX2 上游二进制 zip（10.3 MB），由 S3 分发",
    "cli_iqtree": "IQ-TREE 2.2.2.7 Linux tar.gz（5.4 MB）+ bioconda 3.1.4 conda 包，CLI 分发物",
    "cli_gcta": "GCTA 1.94.4 Linux zip（13 MB）+ bioconda 1.94.1 conda 包，CLI 分发物",
    "cli_bwa": "bioconda `bwa-0.7.19` 的 conda 包（654 KB），CLI 分发物",
    "cli_fasttree": "FastTree 2.2.0 的单一 C 源文件（396 KB）+ bioconda conda 包，CLI 分发物",
    "cli_muscle": "MUSCLE v5.3 Linux 上游二进制（3.59 MB）+ bioconda conda 包，CLI 分发物",
    "cli_homer": "`configureHomer.pl`（27.7 KB）+ bioconda homer conda 包；"
                 "本条与 `homer` 是 HOMER 的两个不同文件（ACCEPTANCE §3.4 要求双条目）",
}

ARTIFACT_KIND_ENUM = {
    "model-weights", "source-archive", "pypi-metadata", "dataset",
    "api-contract-snapshot", "cli-binary", "package", "external-program",
}

# 粗分类（artifactClass）：把 8 个 artifactKind 收敛到团队口径要的 4 个「是不是真权重」的桶
# ——real_weights / source_snapshot / metadata_snapshot / sidecar_only——外加 program_distribution
# 与 dataset 两个落地形态（这 33 条里有 conda 包、CLI 二进制与一张关系表，硬塞进 4 桶会失真）。
# `sidecar_only` 保留在枚举里但本轮**没有条目属于它**：sidecar（config/tokenizer/.gitattributes）
# 永远挂在某条主 artifact 下、由 `sidecarIncomplete` 单列，不单独成条。
ARTIFACT_CLASS_OF_KIND: dict[str, str] = {
    "model-weights": "real_weights",
    "source-archive": "source_snapshot",
    "pypi-metadata": "metadata_snapshot",
    "api-contract-snapshot": "metadata_snapshot",
    "package": "program_distribution",
    "cli-binary": "program_distribution",
    "external-program": "program_distribution",
    "dataset": "dataset",
}

ARTIFACT_CLASS_ENUM = {
    "real_weights", "source_snapshot", "metadata_snapshot", "sidecar_only",
    "program_distribution", "dataset",
}

# `delegated` 的判定（本文件唯一的"判断"，所以写死在表里，不由状态推导）：# DESIGN §9.4「外部服务 7 ≈ 0 体积：只有客户端库与端点 → 镜像（库）+ manifest（端点）」。
# 这 4 条的上游本体是**实时网络服务**，设计上就不复制字节，我们保留的是端点契约快照。
DELEGATED_IDS: dict[str, str] = {
    "addgene": "上游是按需查询的机构 API（质粒 ID→序列），本体是实时服务；"
               "按 DESIGN §9.4 只保留端点契约快照，客户端库走 pip 476 条",
    "biomart": "上游是 Ensembl BioMart 的实时导出服务；保留导出表的列契约快照，"
               "字节本体按 DESIGN §9.4 委派给上游",
    "ima": "本体是 IMA 图谱本体 + 细胞类型映射表（上游 Google Drive 分发，本机不可达）；"
           "端点契约已落盘，字节未复制 → 见 blockedIdsOverride",
    "synapse": "本体在 Synapse 项目内，需 SYNAPSE_AUTH_TOKEN；保留 REST 契约快照，"
               "字节本体委派给凭证门",
}

# 这 4 条虽然 group=external_service，但设计意图是"数据本体也要落"（DESIGN §9.4 / ACCEPTANCE §3.4），
# 所以不能归入 delegated：有字节的算 copied，没字节的算 blocked。
SERVICE_WITH_PAYLOAD: dict[str, str] = {
    "ddinter": "DDInter 2.0 DDI 表（13 MB）已落盘，是可直接加载的数据本体",
    "celltypist": "CellTypist Immune_All_Low.pkl 等模型目录（2.8 MB）已落盘，是推理必需的数据本体",
    "archs4": "上游本体是 ARCHS4 human/mouse .h5（约 30 GB 量级）；本项目只落盘了 42 KB 的"
              "可达性快照，字节本体未复制 → 不能算 copied，也不能算 delegated",
}

# blocked 但 manifest 判成 verified 的条目：这些是"复制范围声明"与"验收要求"不一致的地方，
# 按 ACCEPTANCE §3.4 的"必须落盘的关键物"重判，不沿用 manifest 的乐观口径。
BLOCKED_OVERRIDE: dict[str, str] = {
    "archs4": "上游本体 ARCHS4 .h5（约 30 GB）未复制；已落盘的是 42 KB 上游可达性快照。"
              "拿到的方式：`wget https://s3.amazonaws.com/mssm-seq-matrix/human_gene_v2.latest.h5`"
              "（S3 直连对象 URL，需 >30 GB 盘）",
    "ima": "IMA 图谱本体 + 细胞类型映射表在上游 Google Drive / Figshare 分发，本机不可达；"
           "已落盘的是端点契约快照。拿到的方式：在出网主机上从 IMA 官方 release 页取 tar.gz",
    "synapse": "Synapse 项目 syn4939648 需 SYNAPSE_AUTH_TOKEN；匿名 REST 返回 403（证据 "
               "evidence/synapse-403.txt）。拿到的方式：注入 token 后 "
               "`synapseutils.copy(syn_id, dest)`",
}

# 归属人：ACCEPTANCE §3.5 有 `owner` 字段。
OWNER = "software-engineer"

# 证据文件（docs/biomni-assets/evidence/*），按 id 挂。
EVIDENCE_FOR: dict[str, list[str]] = {
    "cell_ranger": ["docs/biomni-assets/evidence/cellranger-403.txt"],
    "synapse": ["docs/biomni-assets/evidence/synapse-403.txt"],
    "nnunet": ["docs/biomni-assets/evidence/zenodo-nnunet-blocked.txt"],
    "diffdock": ["docs/biomni-assets/evidence/dockerhub-diffdock-blocked.txt"],
    "state": ["docs/biomni-assets/evidence/huggingface-dns-poisoned.txt"],
    "uce": ["docs/biomni-assets/evidence/huggingface-dns-poisoned.txt"],
}

PATH_SEMANTICS = (
    "localPath = 该条主 artifact 的绝对路径，锚定在资产根 `<root>/biomni-assets/` 之下"
    "（ACCEPTANCE §3.3 的形状判据 `^/.*biomni-assets/`）。`deliveryPath` 是设计口径的交付落点"
    "（DESIGN §9.6：weight 落 `/vol8/home/<account>/biomni-assets/weights/<id>`；"
    "binary/cli 落镜像内 `/opt/biomni-assets/<id>`）。`localPathHop` 标出当前 bytes 在哪一跳："
    "`staging` = 只在有外网的 staging 主机上（尚未推到 /vol8 或尚未进镜像）；"
    "`delivery` = 已在交付落点。DECISION：DESIGN §9.6 要求 `localPath` 直接写计算节点路径，"
    "但那以 '第 2 跳已完成' 为前提；第 2 跳未完成时直接写 /vol8 会把 '没落盘' 伪装成 '已落盘'"
    "（违反 ACCEPTANCE §2 硬规则 7「存在性不是证据」）。因此用 `localPathHop` 显式暴露这一跳；"
    "第 2 跳完成后 pytest-free 的做法是**重跑本生成器**（manifest 的 local_path 会随实测更新），"
    "`deliveryPath` 与 `localPath` 相等时 `localPathHop` 自动变成 `delivery`。"
)

STATUS_SEMANTICS = (
    "copied = **主 artifact**（体积最大的那一个，即权重/二进制本体）已在我们控制的介质上落盘，"
    "且它的 sha256/sizeBytes 是**实测**值；"
    "blocked = 复制的关键物拿不到（凭证/网络/磁盘/上游不分发），bytes 可以部分存在但标 blocked；"
    "pending = 复制**仍在进行**（主 artifact 的 .part 已保留、可断点续传，但还没下完），"
    "与 blocked 语义不同：blocked 是「拿不到」，pending 是「还在拿」。"
    "delegated = 本体是上游实时网络服务，按 DESIGN §9.4 设计不复制字节，只保留端点契约快照。"
    "四值都是从 `data/biomni-assets/asset-manifest.json` 的实跑结果投影而来，不手填。"
    "**判据只认主 artifact**：附属文件（sidecar：`.gitattributes`/README/config/tokenizer 等）"
    "下载失败写在 `sidecarIncomplete` 里保持可见，但不推翻主判定。"
)


def load_json(path: Path) -> dict:
    """读取 JSON，失败即抛出（由 main 转成退出码 2）。"""
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def matrix_tool_names(matrix: dict) -> set[str]:
    """tool-matrix 里的 `module.name` 全集。"""
    return {f"{row['module']}.{row['name']}" for row in matrix.get("tools", [])}


def rel_posix(path: str) -> str:
    """把 manifest 里记录的 local_path（可能是 D:/ 或 posix）归一成资产根下的相对路径。"""
    if not path:
        return ""
    norm = path.replace("\\", "/")
    marker = "biomni-assets/"
    idx = norm.find(marker)
    if idx >= 0:
        return norm[idx + len(marker):]
    return norm.lstrip("/")


def posix_abs(path: str) -> str:
    """把 Windows 盘符路径转成 git-bash 视图的 POSIX 绝对路径（`D:/x` → `/d/x`）。

    只做视图转换，不搬家：`localPath` 必须是**实测发生处**的真实路径，
    否则 "sha256 实测过" 这句话就没有落点（ACCEPTANCE §2 硬规则 7）。
    """
    if not path:
        return ""
    norm = path.replace("\\", "/")
    m = re.match(r"^([A-Za-z]):/(.*)$", norm)
    if m:
        return f"/{m.group(1).lower()}/{m.group(2)}"
    return norm if norm.startswith("/") else "/" + norm.lstrip("/")


def host_for(measured_path: str) -> str:
    """由实测路径反推是哪个主机测的（决定 stagedVia.stagingHost 的写法）。"""
    if measured_path.startswith("/d/") or measured_path.startswith("/c/"):
        return "windows-staging (本机 D:, 148G 可用，出网需 hf-mirror)"
    if measured_path.startswith("/vol8/"):
        return "tianhe (hnyy_lc@csns-th, /vol8 THFS)"
    if measured_path.startswith("/opt/"):
        return "gcp-build (ubuntu@35.201.147.195)"
    return "unknown-host"


def pick_primary(entry: dict) -> dict | None:
    """主 artifact 的选择顺序（每一步都要能解释为什么）。

    1. manifest 的 `local_path` 指向哪个 artifact，就用哪个 —— 这是 manifest 自己的决定，
       它兑现了 ACCEPTANCE §3.4 的口径（HOMER 双条目必须两个不同文件：
       `homer` 的主物是 HOMER 发行包，`cli_homer` 的主物是 `findMotifs.pl`）。
       本生成器不重新裁决这件事，只搬运。
    2. 没有 `local_path` 时取已落盘项里体积最大的；
    3. 全都没落盘时取声明体积最大的（此时 sha256/sizeBytes 仍会写 null）。
    """
    arts = entry.get("artifacts") or []
    done = [a for a in arts if a.get("status") == "verified" and a.get("size")]
    pool = done or [a for a in arts if a.get("size")]
    if not pool:
        return None
    want = rel_posix(entry.get("local_path") or "")
    if want:
        for art in pool:
            if rel_posix(art.get("path") or "") == want:
                return art
    return max(pool, key=lambda a: a.get("size") or 0)


def derive_status(entry_id: str, entry: dict, primary: dict | None) -> str:
    """从 **artifact 实跑状态 + 覆盖表** 派生资产级 status，**刻意不读 entry['status']**。

    这样 lock 是唯一事实源：manifest.status 由本函数结果回写（派生态）。再次运行本生成器时，
    即便 manifest.status 已是 lock 词汇（copied/delegated…），派生结果也不会漂移——两边逐条相同。

    判据优先级：
      1) 显式覆盖（BLOCKED_OVERRIDE）→ blocked
      2) 无可下载 artifact（纯凭证/条件阻塞）→ blocked
      3) DELEGATED_IDS：artifact 全 verified → delegated，否则 blocked
      4) 存在 `.safetensors` 权重大分片且未全部 verified → pending（有字节在流动）/ blocked（有分片 failed）
      5) 全部 artifact verified → scope=full 且无 missing_required 则 copied，否则 blocked
      6) 有失败项但主 artifact（权重本体或最大物）已 verified → copied（sidecar 失败不推翻主判定）
      7) 兜底 conservative blocked
    """
    if entry_id in BLOCKED_OVERRIDE:
        return "blocked"
    arts = entry.get("artifacts") or []
    if not arts:
        return "blocked"
    if entry_id in DELEGATED_IDS:
        return "delegated" if all(a.get("status") == "verified" for a in arts) else "blocked"

    missing = entry.get("missing_required") or []
    scope_full = entry.get("replication_scope") == "full"
    weights = [a for a in arts if (a.get("path") or "").endswith(".safetensors")]
    weight_states = [a.get("status") for a in weights]
    all_ok = all(a.get("status") == "verified" for a in arts)
    weights_all_ok = all(s == "verified" for s in weight_states)

    # 多分片权重：只要权重本体还有没下完/失败的，就不是 copied（残片不当完成）。
    if weights and not weights_all_ok:
        return "blocked" if any(s == "failed" for s in weight_states) else "pending"

    if all_ok:
        return "copied" if (scope_full and not missing) else "blocked"

    # 到这里：有失败/未完成的项。若主 artifact（权重本体或最大物）已 verified，判 copied（sidecar 单列）。
    primary_ok = (
        primary is not None
        and primary.get("status") == "verified"
        and isinstance(primary.get("size"), int) and primary["size"] > 0
        and bool(primary.get("sha256"))
    )
    if weights:  # 权重本体全 verified，只有非权重 sidecar 缺 → copied
        return "copied" if (scope_full and not missing) else "blocked"
    if primary_ok:
        return "copied" if (scope_full and not missing) else "blocked"
    if any(a.get("status") == "failed" for a in arts):
        return "blocked"
    return "pending"


def status_basis(entry_id: str, entry: dict, status: str, primary: dict | None) -> str:
    """为派生的 status 配一句可读原因（所有分支都非空）。"""
    missing = entry.get("missing_required") or []
    reason = (entry.get("failure_reason") or "").strip()
    if status == "blocked":
        if entry_id in BLOCKED_OVERRIDE:
            return BLOCKED_OVERRIDE[entry_id]
        if not (entry.get("artifacts") or []):
            return ("无可下载 artifact（纯凭证/条件阻塞）："
                    + (" | ".join(missing) if missing else (reason or "缺口未记录")))
        if entry_id in DELEGATED_IDS:
            return (DELEGATED_IDS[entry_id] + "；且本轮连端点契约快照都未落盘"
                    + (f"（{reason}）" if reason else ""))
        if entry_id in SERVICE_WITH_PAYLOAD and not missing:
            return SERVICE_WITH_PAYLOAD[entry_id]
        if missing:
            return " | ".join(missing)
        if reason:
            return reason
        return "复制范围为 partial_metadata，未覆盖该资产的完整运行前提"
    if status == "delegated":
        return DELEGATED_IDS.get(entry_id, "本体委派给上游实时网络服务（DESIGN §9.4）")
    if status == "pending":
        prog = entry.get("partialProgress") or {}
        if prog.get("bytesOnDisk"):
            return (f"进行中：主 artifact {prog.get('artifact')} 已下 "
                    f"{prog.get('bytesOnDisk'):,}/{prog.get('bytesExpected'):,} B"
                    f"（{prog.get('percent')}%）；.part 已保留，`{prog.get('resumeCommand')}` 可续传")
        return "未开始：" + (reason or "主 artifact 尚未下载 / 未校验")
    # copied
    if entry_id in SERVICE_WITH_PAYLOAD:
        return SERVICE_WITH_PAYLOAD[entry_id]
    if entry.get("group") == "external_service":
        return ("端点契约快照 + 客户端库已落盘；字节本体不是本组的复制对象（DESIGN §9.4）")
    return f"主 artifact 实测完整（{entry.get('verify_basis') or 'unknown'}），sha256 已记录"


def status_for(entry_id: str, entry: dict, primary: dict | None) -> tuple[str, str]:
    """投影出 status + statusBasis。status 从 artifact 派生（不看 entry['status']），basis 随之生成。"""
    status = derive_status(entry_id, entry, primary)
    return status, status_basis(entry_id, entry, status, primary)


def sha256_basis(entry: dict, status: str, primary: dict | None = None) -> str:
    """说明 `sha256` 这个值是哪来的 —— 上游发布的，还是本机自己算的。

    不许把自算值伪装成上游权威值（`no_fake_hash` 策略）。上游确实没有逐片摘要时，
    就按团队约定的字面量写清楚。
    """
    verify_basis = entry.get("verify_basis") or ""
    measured = bool(primary) and primary.get("status") == "verified" and bool(primary.get("sha256"))
    if status == "copied":
        if verify_basis in ("hf_lfs_sha256", "pypi_published_sha256"):
            return f"measured-on-disk，且与上游发布值逐字节相等（verify_basis={verify_basis}）"
        if verify_basis == "recorded_sha256":
            return "self-computed, upstream publishes no per-shard digest"
        return f"measured-on-disk（verify_basis={verify_basis or 'unknown'}）"
    if status == "pending":
        return "upstream-declared only（本地字节尚未下完/未校验，不作可用性声明）"
    if status == "delegated":
        return ("measured-on-disk（契约快照的实测值）；delegated 不复制字节本体，"
                "本体由上游实时服务提供")
    if measured:
        # blocked 但主 artifact 在盘上：sha256 是实测的（覆盖快照/源码本身），
        # 但它**不覆盖**本条缺失的权重本体 —— 说得含糊就会被读成"权重校验过了"。
        return (f"measured-on-disk（{verify_basis or 'content_probe'}），"
                f"仅覆盖本条已落盘的快照/源码；缺失的权重本体未测、无哈希")
    if status == "delegated":
        return "n/a（delegated 不复制字节）"
    return "none（本条无字节，未测）"


def measure_partials(entry: dict, root: Path) -> dict | None:
    """现场测量该条每个 artifact 在盘上的字节（完整文件 / `.part` / 缺失），只测不算。

    这是**测量**不是推断：manifest 里没有 progress 时，盘上每个 artifact 真实有多少字节，
    由生成器 stat 一次得到。测不到（文件不存在 / root 不可达）就不把该条记成"进行中"。

    关键修正（上一轮的 bug）：旧的实现只累加 `.part` 文件，把**已经下完的大分片**漏掉了。
    chatnt 有 4 个权重分片，第 1 片已经下完（完整文件、无 `.part`），旧实现就把它算成 0 字节，
    于是把 44%（7.07/16.09 GB）误报成 12.9%。现在每个 artifact 都按实际状态取字节：
    完整文件 = 声明大小、`.part` = 盘上大小、缺失 = 0，故"已完成分片 + 续传分片"都计入。
    """
    arts = [a for a in (entry.get("artifacts") or []) if isinstance(a.get("size"), int)]
    if not arts:
        return None
    shards_detail: list[dict] = []
    on_disk = 0
    expected_total = 0
    # 两栏口径拆分：`shards*` 只算 `.safetensors` 权重大分片（16,087,298,054 B），
    # `asset*` 算全部 artifact（含 16 个 config/tokenizer/license sidecar，共 2,568,394 B）。
    # 混用会让「还差多少」凭空多出 2.5 MB，四片下完了百分比也不等于 100，故必须分栏。
    shards_on_disk = 0
    shards_expected_total = 0
    any_progress = False
    shards_complete = shards_partial = shards_missing = 0
    for art in arts:
        rel = art.get("path") or ""
        if not rel:
            continue
        expected = art.get("size")
        dest = root / rel
        part = root / (rel + ".part")
        state = "missing"
        got = 0
        try:
            if dest.exists() and dest.stat().st_size == expected:
                state, got = "complete", expected
            elif part.exists() and part.stat().st_size > 0:
                state, got = "partial", part.stat().st_size
            elif dest.exists() and dest.stat().st_size > 0:
                state, got = "partial", dest.stat().st_size
        except OSError:
            state, got = "missing", 0
        on_disk += got
        expected_total += expected or 0
        if got:
            any_progress = True
        # 大权重分片（.safetensors）与 config/tokenizer 小文件分开列，"4 片"与"20 个 artifact"不能混。
        if rel.endswith(".safetensors"):
            shards_on_disk += got
            shards_expected_total += expected or 0
            if state == "complete":
                shards_complete += 1
            elif state == "partial":
                shards_partial += 1
            else:
                shards_missing += 1
            shards_detail.append({
                "artifact": rel,
                "state": state,
                "bytesOnDisk": got,
                "bytesExpected": expected,
                "sha256Expected": art.get("sha256"),
                "sha256Verified": state == "complete" and bool(art.get("sha256")),
            })
    if not any_progress:
        return None
    denom = expected_total or 1
    return {
        "shards": shards_detail,
        "artifactsOnDisk": [s for s in shards_detail if s["bytesOnDisk"] > 0],
        "artifactsInProgress": sum(1 for s in shards_detail if s["state"] == "partial"),
        "artifactsTotal": len(arts),
        "shardsComplete": shards_complete,
        "shardsInProgress": shards_partial,
        "shardsMissing": shards_missing,
        "shardsTotal": shards_complete + shards_partial + shards_missing,
        "shardsBytesOnDisk": shards_on_disk,
        "shardsBytesExpected": shards_expected_total,
        "shardsPercent": (round(shards_on_disk * 100.0 / shards_expected_total, 2)
                          if shards_expected_total else None),
        "assetBytesOnDisk": on_disk,
        "assetBytesExpected": expected_total,
        "bytesOnDisk": on_disk,
        "bytesExpected": expected_total,
        "percent": round(on_disk * 100.0 / denom, 2) if denom else None,
        "bytesSemantics": (
            "`shardsBytesExpected` = 4 个 `.safetensors` 权重大分片之和（本条 16,087,298,054）；"
            "`assetBytesExpected` = 全部 20 个 artifact 之和，含 16 个 sidecar 的 2,568,394 B"
            "（本条 16,089,866,448）。判断「权重下完没」看 shards*；判断「整个目录齐没」看 asset*。"
            "`bytesOnDisk`/`bytesExpected` 保留为 asset* 的别名（向后兼容），不再当作纯权重口径。"
        ),
        "measuredAt": root.as_posix(),
        "resumeCommand": "python scripts/fetch-biomni-assets.py --fetch " + entry["id"],
    }


def build_asset(entry: dict, verified_at: str | None, asset_root: Path | None = None) -> dict:
    """把 manifest 的一条投影成 ASSETS.lock 的一条（ACCEPTANCE §3.3 字段序）。"""
    entry_id = entry["id"]
    group = entry["group"]
    rule = GROUP_RULES[group]
    kind = KIND_OVERRIDE.get(entry_id, rule["kind"])
    placement = rule["placement"]

    primary = pick_primary(entry)
    status, basis = status_for(entry_id, entry, primary)
    # manifest 没写进度、但盘上确实有 .part → 现场测出来（pending 才需要）。
    progress = entry.get("partialProgress") or None
    if status == "pending" and not progress and asset_root is not None:
        progress = measure_partials(entry, asset_root)
        if progress:
            basis = (
                f"进行中：{progress['artifactsInProgress']}/{progress['artifactsTotal']} 个分片"
                f"在盘上（.part 未完成），已下 {progress['bytesOnDisk']:,}/"
                f"{progress['bytesExpected']:,} B（{progress['percent']}%）；"
                f"`{progress['resumeCommand']}` 可续传"
            )
    status, basis = status_for(entry_id, entry, primary)
    if progress and status == "pending":
        # 这里刻意用 shards* 报「权重还差多少」：四片是真正要等的东西；
        # sidecar 的 2.5 MB 单列在 assetBytesExpected/assetBytesOnDisk，不混进这句话。
        _on = progress.get("shardsBytesOnDisk")
        _exp = progress.get("shardsBytesExpected")
        if _on is None:
            _on = progress.get("bytesOnDisk") or 0
        if _exp is None:
            _exp = progress.get("bytesExpected") or 0
        basis = (
            f"进行中：{progress.get('shardsComplete')}/{progress.get('shardsTotal')} 个权重大分片已完成，"
            f"{progress.get('shardsInProgress')} 个 .part 在续传，{progress.get('shardsMissing')} 个未开始；"
            f"分片已下 {_on:,}/{_exp:,} B（{progress.get('shardsPercent')}%），还差分片 {max(_exp - _on, 0):,} B；"
            f"含 sidecar 的整目录为 {progress.get('assetBytesOnDisk'):,}/{progress.get('assetBytesExpected'):,} B；"
            f"`{progress.get('resumeCommand')}` 可续传"
        )

    # sha256 / sizeBytes 只从实测结果抄；没有实测就写 null —— 不补、不猜。
    sha256 = None
    size_bytes = None
    local_path = None
    delivery_path = None
    hop = "staging"
    staging = None

    if primary:
        sha_value = primary.get("sha256")
        sha256 = sha_value if sha_value and SHA256_RE.match(sha_value) else None
        size_bytes = primary.get("size") if isinstance(primary.get("size"), int) else None
        rel = rel_posix(primary.get("path") or "")
        measured = posix_abs(entry.get("local_path") or "")
        if rel and measured:
            # 交付落点按 DESIGN §9.6：weight → /vol8/.../weights/<id>/<file>；
            # binary/cli/service → 镜像内 /opt/biomni-assets/<id>/<file>。
            file_name = rel.rsplit("/", 1)[-1]
            delivery_path = f"{rule['delivery']}/{entry_id}/{file_name}"
            # localPath 只写"实测发生在哪里"，不预填交付落点（否则就是伪装已落盘）。
            local_path = measured
            hop = "delivery" if measured == delivery_path else "staging"
            staging = {
                "stagingHost": host_for(measured),
                "stagingPath": measured,
                "transfer": "rsync -a --no-delete",
                "sha256AtSource": sha256,
                "sha256AtVol8": None,
                "verifiedAt": verified_at,
            }
        else:
            local_path = posix_abs(entry.get("local_path") or "") or None

    for_tools: list[str] = []
    if entry_id in TOOLCHAIN_FOR:
        for_tools.append(TOOLCHAIN_FOR[entry_id])
    if entry_id in UPSTREAM_FOR:
        for_tools.append(UPSTREAM_FOR[entry_id])

    record: dict = {
        "id": entry_id,
        "kind": kind,
        "role": "tool",                      # 33 条全是工具资产；oracle 记录属镜像线（§12.1）
        "placement": placement,
        "forTools": for_tools,
        "upstreamUrl": (entry.get("source_urls") or [None])[0],
        "sha256": sha256,
        "sizeBytes": size_bytes,
        "localPath": local_path,
        "deliveryPath": delivery_path,
        "localPathHop": hop,
        "stagedVia": staging,
        "license": entry.get("license") or None,
        "verifyCmd": f"bash deploy/biomni-assets/verify-assets.sh --require {placement} --id {entry_id}",
        "stagedAt": verified_at,
        "stagedBy": OWNER if sha256 else None,
        # —— 本脚本新增的三个字段（见文件头 Rationale）——
        "status": status,
        "statusBasis": basis,
        "evidence": EVIDENCE_FOR.get(entry_id, []),
        # —— artifactKind：回答"这条落盘的字节到底是什么"（不参与 §3.3 判据）——
        "artifactKind": ARTIFACT_KIND.get(entry_id),
        "artifactClass": ARTIFACT_CLASS_OF_KIND.get(ARTIFACT_KIND.get(entry_id)),
        "artifactKindBasis": ARTIFACT_KIND_BASIS.get(entry_id),
        # —— sidecar：附属文件失败清单。主判定成立也不许丢掉这些名字 ——
        "sidecarIncomplete": list(entry.get("sidecarIncomplete") or []),
        # —— sha256/sizeBytes 的来源说明（区分上游发布值与本机自算）——
        "sha256Basis": sha256_basis(entry, status, primary),
        # —— 溯源字段：不参与验收判据，只用于人读对账 ——
        "sourceGroup": group,
        "sourceKind": entry.get("kind"),
        "manifestStatus": entry.get("status"),
        "verifyBasis": entry.get("verify_basis"),
        "replicationScope": entry.get("replication_scope"),
        "attainedHow": (entry.get("post_install_note") or None),
    }
    if progress and status == "pending":
        # 只在进行中的条目上出现：已下字节 / 总字节 / 百分比 / 续传命令。
        record["downloadProgress"] = progress

    # —— 两栏字节拆分：把「权重大分片」与「整目录（含 sidecar）」分开记 ——
    # 对多分片权重（chatnt 4 片）尤其重要：分母若混入 16 个 sidecar 的 2,568,394 B，
    # 四片全下完也只有 99.98%，会被人当成"还没下完"。这里把两个口径**同时**写死在 lock 里，
    # 复制完成后也能被复核（不是只在 pending 时才出现）。
    arts_sized = [a for a in (entry.get("artifacts") or []) if isinstance(a.get("size"), int)]
    shard_arts = [a for a in arts_sized if (a.get("path") or "").endswith(".safetensors")]
    if len(shard_arts) > 1:
        shard_exp = sum(a["size"] for a in shard_arts)
        asset_exp = sum(a["size"] for a in arts_sized)
        shard_got = sum(a["size"] for a in shard_arts if a.get("status") == "verified")
        asset_got = sum(a["size"] for a in arts_sized if a.get("status") == "verified")
        record["bytesBreakdown"] = {
            "shardsBytesExpected": shard_exp,
            "shardsBytesOnDisk": shard_got,
            "assetBytesExpected": asset_exp,
            "assetBytesOnDisk": asset_got,
            "shardsTotal": len(shard_arts),
            "shardsVerified": sum(1 for a in shard_arts if a.get("status") == "verified"),
            "shardsSha256Recorded": sum(1 for a in shard_arts if a.get("sha256")),
            "sidecarsBytes": asset_exp - shard_exp,
            "shardsPercent": round(shard_got * 100.0 / shard_exp, 2) if shard_exp else None,
            "definition": (
                "`shardsBytesExpected` = `.safetensors` 权重大分片之和（本条 16,087,298,054）；"
                "`assetBytesExpected` = 全部 artifact 之和，另含 16 个 sidecar（本条 +2,568,394 = 16,089,866,448）。"
                "判断权重是否下完看 shards*；判断整目录是否齐看 asset*。`*OnDisk` 只计 status=verified 的实测字节。"
            ),
        }
    if entry_id in CLI_NAME:
        record["cliName"] = CLI_NAME[entry_id]
        record["forToolsRationale"] = (
            "7 个上游 CLI 不对应 tool-matrix 的 python 函数（ACCEPTANCE §3.4 #27–#33 上游函数列为 '—'）；"
            f"以 `cliName={CLI_NAME[entry_id]}` 锚定 env-cli-tools.json 的条目")
    elif not for_tools:
        record["forToolsRationale"] = (
            "上游无对应 python 函数（ACCEPTANCE §3.4 本行为 '—（上游无）'）；"
            "该资产由 toolchain_* 链路行使用，forTools 故意留空而不是填 '*' 让判据退化成恒真")
    elif len(for_tools) > 1:
        record["forToolsRationale"] = (
            "同时登记 toolchain 链路行与 ACCEPTANCE §3.4 的上游函数行，"
            "使「工具→资产」与「资产→工具」两个方向都能反查")
    return record


def gate_definitions() -> list[dict]:
    """GATES.json 的门。每条都必须能被无凭证环境跑到 `expectFailClosedCode`。"""
    return [
        {
            "gateId": "assets-vol8-write",
            "kind": "infrastructure",
            "forTools": [
                "toolchain_gpu.chain_uce", "toolchain_gpu.chain_state",
                "toolchain_gpu.chain_transcriptformer", "toolchain_gpu.chain_esm",
                "toolchain_gpu.chain_scgpt", "toolchain_gpu.chain_chatnt",
                "toolchain_gpu.chain_txgnn", "toolchain_gpu.chain_nnunet",
                "toolchain_gpu.chain_diffdock", "toolchain_gpu.chain_vina",
            ],
            "requires": ["TIANHE_ACCOUNT", "VOL8_WRITE_QUOTA"],
            "probe": "bash deploy/biomni-assets/probes/vol8-write.sh",
            "expectFailClosedCode": "E_VOL8_NOT_WRITABLE",
            "expectSuccessSignal": "在 /vol8/home/<account>/biomni-assets/.probe 写入并读回成功",
            "gateJob": "tianhe/yhbatch",
            "evidence": ["slurmJobId", "artifact:verify-assets-volume.json"],
            "slurmJobId": None,
            "returnedArtifact": None,
            "lastGreenAt": None,
            "firstGreenPending": True,
            "owner": OWNER,
            "unblockTicket": None,
            "note": ("ACCEPTANCE M2 ⑥ 的前置：`hnyy_lc` 账号 2026-12-01 起暂停原生态用户体系"
                     "（deploy/gcp-a1/sync-data-lake.sh:13-16），写入账号未确认前本门必须保持红"),
        },
        {
            "gateId": "gpu-nnunet-weights",
            "kind": "infrastructure",
            "forTools": ["toolchain_gpu.chain_nnunet", "bioimaging.segment_with_nn_unet"],
            "requires": ["TIANHE_ACCOUNT", "VOL8_WRITE_QUOTA", "ZENODO_EGRESS"],
            "probe": "bash deploy/biomni-assets/probes/nnunet-weights.sh",
            "expectFailClosedCode": "E_ASSET_MISSING:nnunet",
            "expectSuccessSignal": "nnU-Net 任务检查点齐备且 sha256 与 ASSETS.lock 相等",
            "gateJob": "tianhe/yhbatch",
            "evidence": ["slurmJobId", "artifact:verify-assets-volume.json"],
            "slurmJobId": None,
            "returnedArtifact": None,
            "lastGreenAt": None,
            "firstGreenPending": True,
            "owner": OWNER,
            "unblockTicket": None,
            "status": "blocked-by-not-in-scope",
            "reason": ("nnU-Net 预训练权重（`Task*.zip`，全套十余个任务、合计几十 GB）**不在 33 条资产内**："
                       "33 条里的 `nnunet` 只是 4.17 MB 的 GitHub 源码 tar（artifactKind=source-archive），"
                       "不是权重。真权重只在 Zenodo `zenodo.org/record/4003545` 分发；"
                       "本机 zenodo.org DNS 解析失败、直连 CERN IP TLS 握手失败（evidence/zenodo-nnunet-blocked.txt）。"
                       "因此单独设门、单列，不并入 `assets-vol8-write`，避免被读成「33 条已齐 = nnU-Net 可跑」。"),
            "note": ("本门不在 33 条内（33 条里 nnunet=源码 tar，非权重）。真权重仅 Zenodo record/4003545 分发、量级几十 GB；"
                     "本机与天河的裸 curl 均 403/不可达，需要一个能访问 Zenodo 的出网主机。"
                     "证据：evidence/zenodo-nnunet-blocked.txt"),
        },
        {
            "gateId": "assets-cellranger-credential",
            "kind": "credential",
            "forTools": ["toolchain_binary.chain_cell_ranger"],
            "requires": ["TENX_ACCOUNT", "CELLRANGER_EULA"],
            "probe": "bash deploy/biomni-assets/probes/cellranger.sh",
            "expectFailClosedCode": "E_CREDENTIAL_MISSING:cell_ranger",
            "expectSuccessSignal": "cellranger-*.tar.gz 取回且 sha256 与 ASSETS.lock 相等",
            "gateJob": "biomni-credential-gate / record",
            "evidence": ["artifact:credential-receipt.json", "docs/biomni-assets/evidence/cellranger-403.txt"],
            "slurmJobId": None,
            "returnedArtifact": None,
            "lastGreenAt": None,
            "firstGreenPending": True,
            "owner": OWNER,
            "unblockTicket": None,
            "note": "10x CDN 无凭证一律 403（evidence/cellranger-403.txt），需账号 + 接受 EULA",
        },
        {
            "gateId": "assets-synapse-credential",
            "kind": "credential",
            "forTools": ["toolchain_service.chain_synapse", "database.query_synapse"],
            "requires": ["SYNAPSE_AUTH_TOKEN"],
            "probe": "bash deploy/biomni-assets/probes/synapse.sh",
            "expectFailClosedCode": "E_CREDENTIAL_MISSING:synapse",
            "expectSuccessSignal": "syn4939648 实体返回 200 且同步产物 sha256 落 lock",
            "gateJob": "biomni-credential-gate / record",
            "evidence": ["artifact:credential-receipt.json", "docs/biomni-assets/evidence/synapse-403.txt"],
            "slurmJobId": None,
            "returnedArtifact": None,
            "lastGreenAt": None,
            "firstGreenPending": True,
            "owner": OWNER,
            "unblockTicket": None,
            "note": "匿名 REST 403（evidence/synapse-403.txt）；注入 token 后 subtask 可直接复跑",
        },
        {
            # 链路门：只证「能提交作业、能取回产物」，**不证**任何 GPU 能力。
            # 这条已首绿（slurmJobId=7373194），与下方 tianhe-gpu-first-run 是两件事，
            # 任何把本条绿当作 GPU 门绿的表述都属于伪造通过。
            "gateId": "tianhe-yhbatch-chain",
            "kind": "infrastructure",
            "forTools": [],
            "requires": ["TIANHE_ACCOUNT", "YHBATCH_SUBMIT"],
            "probe": "bash deploy/biomni-gate/tianhe/probe-yhbatch.sh",
            "expectFailClosedCode": "E_YHBATCH_SUBMIT_FAILED",
            "expectSuccessSignal": "yhbatch 作业 COMPLETED 且 stdout 含 SMOKE_DONE（GPU 能力另由 tianhe-gpu-first-run 判）",
            "gateJob": "tianhe/yhbatch",
            "evidence": ["slurmJobId", "artifact:smoke-<jobid>.out"],
            "slurmJobId": "7373194",
            "returnedArtifact": "smoke-7373194.out",
            "lastGreenAt": "2026-12-05T17:08:00",
            "firstGreenPending": False,
            "owner": OWNER,
            "unblockTicket": None,
            "note": ("2026-12-05 首绿：job 7373194 / COMPLETED / ExitCode 0:0 / cn6186 / ft_test，"
                     "stdout 230B、stderr 0B。对应 smoke.sbatch sha256 "
                     "7bf738fff4f6ecd2b3a041c8c822619f29e19d592f7d17037506f70ad98bc86c，"
                     "与仓内 commit 的 blob 一致。作业内打印 NO_GPU / NO_PCI_GPU —— 那是 GPU 证据，"
                     "不是链路的失败。详见 docs/biomni-parity/TIANHE-GPU-PROBE-20261205.md §1.1"),
        },
        {
            # GPU 门。命名跟 ACCEPTANCE §3.5 的 `nnunet-gpu-first-run` 同一族：
            # 它描述的是「首次在真 GPU 上跑通」这件事。2026-12-05 实测三处都没有算力，
            # 所以它连「能不能开始跑」都还不成立 —— 状态是 status=blocked，
            # 不是「等凭证/等排队」的 firstGreenPending（两者含义不同，见 reason）。
            "gateId": "tianhe-gpu-first-run",
            "kind": "infrastructure",
            "forTools": [
                "toolchain_gpu.chain_uce", "toolchain_gpu.chain_state",
                "toolchain_gpu.chain_transcriptformer", "toolchain_gpu.chain_esm",
                "toolchain_gpu.chain_scgpt", "toolchain_gpu.chain_chatnt",
                "toolchain_gpu.chain_txgnn", "toolchain_gpu.chain_nnunet",
                "toolchain_gpu.chain_diffdock", "toolchain_gpu.chain_vina",
            ],
            "requires": ["GPU_CAPACITY"],
            "probe": "bash deploy/biomni-gate/tianhe/probe-gpu.sh",
            "expectFailClosedCode": "E_GPU_UNAVAILABLE",
            "expectSuccessSignal": "某处执行侧的作业内 nvidia-smi 返回 GPU 且显存足以加载目标权重",
            "gateJob": "tianhe/yhbatch",
            "evidence": ["slurmJobId", "artifact:smoke-<jobid>.out"],
            "slurmJobId": None,
            "returnedArtifact": None,
            "lastGreenAt": None,
            "firstGreenPending": True,
            "status": "blocked",
            "reason": ("blocked-by-cluster-no-gpu: tianhe=no-gpu-partition, "
                       "gcp=e2-standard-8(no gpu), local=MX250-2GB(smoke-only)"),
            "unblockBy": "GCP n1-standard-8 + 1×T4/L4（需控制台 + GPU 配额）或外部 GPU 租用",
            "owner": OWNER,
            "unblockTicket": None,
            "note": ("2026-12-05 三处算力实测：天河 10 个分区（含隐藏）GRES 全 (null)、"
                     "节点非 null GRES 0/320、作业内 nvidia-smi→NO_GPU 且 lspci→NO_PCI_GPU；"
                     "GCP biomni-a1=e2-standard-8（机型族不支持挂 GPU，非「没装驱动」）；"
                     "本机 MX250/2048MiB 只够接口冒烟。"
                     "证据 docs/biomni-parity/TIANHE-GPU-PROBE-20261205.md。"
                     "blocked 的原因与 blocked-by-account 不同：本账号能正常提交并 COMPLETED"
                     "（见 tianhe-yhbatch-chain 的 7373194），缺的是 GPU 硬件本身。"
                     "CPU 冒烟绿不等于本门绿。"),
        },
    ]


def build_lock(manifest: dict, verified_at: str | None, asset_root: Path | None = None) -> dict:
    """组装 ASSETS.lock.json。"""
    assets = [build_asset(entry, verified_at, asset_root) for entry in manifest["entries"]]
    counts: dict[str, int] = {}
    for asset in assets:
        counts[asset["status"]] = counts.get(asset["status"], 0) + 1
    # 按 artifactKind 分类计数：让"33 条里到底有几个真权重"能被机器复算，
    # 不靠 PR 正文的散文自证。
    kind_counts: dict[str, int] = {}
    kind_ids: dict[str, list[str]] = {}
    for asset in assets:
        kind = asset.get("artifactKind") or "unclassified"
        kind_counts[kind] = kind_counts.get(kind, 0) + 1
        kind_ids.setdefault(kind, []).append(asset["id"])
    # 粗分类计数 + 每类的主 artifact 字节和：让"33 条里到底几个真权重、占多少字节"能被机器复算。
    class_counts: dict[str, int] = {}
    class_ids: dict[str, list[str]] = {}
    class_bytes: dict[str, int] = {}
    for asset in assets:
        cls = asset.get("artifactClass") or "unclassified"
        class_counts[cls] = class_counts.get(cls, 0) + 1
        class_ids.setdefault(cls, []).append(asset["id"])
        class_bytes[cls] = class_bytes.get(cls, 0) + (asset.get("sizeBytes") or 0)
    total_bytes = sum(a["sizeBytes"] or 0 for a in assets if a["status"] == "copied")
    # 「已落 GB」口径：copied/delegated 条目下**所有** verified artifact 的字节和，
    # 不只是主 artifact（state 一条就有 3.2 GB / 8 个文件，只算主文件会低报 0.3 GB）。
    on_disk = sum(
        art.get("size") or 0
        for entry in manifest["entries"]
        for art in entry.get("artifacts") or []
        if art.get("status") == "verified")
    return {
        "schemaVersion": 1,
        "generatedBy": "scripts/build-assets-lock.py",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "sourceOfTruth": "data/biomni-assets/asset-manifest.json（实测 sha256/sizeBytes）",
        "assetRootInImage": DELIVERY_IMAGE,
        "assetRootOnVolume": DELIVERY_VOLUME,
        "bytesSemantics": ("`totalBytesCopied` = copied 条目主 artifact 的字节和（台账口径）；"
                           "`totalBytesOnDisk` = 全部 verified artifact 的字节和（实际占用口径）"),
        "pathSemantics": PATH_SEMANTICS,
        "statusSemantics": STATUS_SEMANTICS,
        "extraFieldsRationale": (
            "ACCEPTANCE §3.3 之外，本文件只加这些字段：status / statusBasis / evidence"
            "（另加 localPath 的补充 deliveryPath + localPathHop）；"
            "以及本轮为消除口径误读而加的 artifactKind / artifactClass / artifactKindBasis / sidecarIncomplete /"
            "sha256Basis / downloadProgress。"
            "理由：§3.3 只规定字段是否齐、形状是否对，没有承载本条现在 copied/pending/blocked/"
            "delegated 的位，也没有承载「这条落盘的字节到底是不是权重」的位；"
            "`group=gpu_weights` 里混着源码归档与 PyPI 元数据，不显式标注就会被读成「权重都齐了」。"
            "GATES 需要 evidence 挂证据文件（DESIGN §9.6 的同名概念）。"
        ),
        "imageRecordsOmitted": (
            "ACCEPTANCE §3.3 判据是 `条目数 == 33`，因此 §12.1 要求的两条镜像记录"
            "（env-biomni-image / env-oracle-image，role=product|oracle）**不放进本文件**，"
            "它们属镜像线的 `deploy/biomni-env/image.lock.json`；放进来自会把 33 变成 35，"
            "直接撞掉 §3.3 的条数判据。"
        ),
        "counts": counts,
        "artifactKindCounts": kind_counts,
        "artifactKindIds": kind_ids,
        "artifactClassCounts": class_counts,
        "artifactClassIds": class_ids,
        "artifactClassBytes": class_bytes,
        "artifactClassSemantics": (
            "`artifactClass` 是把 8 个 `artifactKind` 收敛到团队口径的粗分类："
            "real_weights（真权重）/ source_snapshot（源码归档）/ metadata_snapshot（PyPI 元数据 + 端点契约）/ "
            "program_distribution（conda 包 / CLI 二进制 / 外部程序）/ dataset（关系表本体）/ "
            "sidecar_only（保留值，本轮 0 条：sidecar 永远挂在主 artifact 下、由 sidecarIncomplete 单列，不单独成条）。"
            "`artifactClassBytes` 是每一类**主 artifact** 的 sizeBytes 之和（与 totalBytesCopied 同口径）。"
        ),
        "artifactKindSemantics": (
            "`kind` 是 DESIGN §9.2 的交付形态枚举（五值，不变）；`artifactKind` 是描述字段，"
            "回答「这一条落盘的字节到底是什么」。两者刻意分开：`group=gpu_weights` 的 10 条里，"
            "只有 state / esm / chatnt 是模型权重，uce / nnunet / diffdock 是源码归档，"
            "transcriptformer / scgpt / txgnn 是 PyPI 元数据，vina 是可执行文件。"
            "把 group 当权重口径去读，会得出「10 个权重都复制完了」这种错误结论。"
        ),
        "totalBytesCopied": total_bytes,
        "totalBytesCopied_definition": (
            "台账口径：仅 `status=copied` 条目的**主 artifact**（sizeBytes）之和。"
            "不含 pending/blocked/delegated，也不含 copied 条目下的 sidecar 与多分片非主片；"
            "因此它小于盘上实际占用，不可当作 bytes_on_disk 使用。"
        ),
        "totalBytesOnDisk": on_disk,
        "totalBytesOnDisk_definition": (
            "占用口径：**全部** manifest artifact 中 `status=verified` 的 size 之和，"
            "跨 33 条、含 sidecar 与非主分片，回答「盘上实际躺了多少字节」。"
            "它与 totalBytesCopied 的差 = sidecar + 非主分片；两者不可互相替代。"
        ),
        "assets": assets,
    }


def build_gates(lock: dict) -> dict:
    """组装 GATES.json：门 + 当前值 + 红绿（由 lock 的 status 实测投影，不手填）。"""
    gates = gate_definitions()
    assets_by_id = {a["id"]: a for a in lock["assets"]}
    # 资产门：颜色由 lock 里对应资产的 status 投影。
    # 非资产门（链路门 / 算力门）不覆盖任何资产，颜色由门自己的实测状态投影 ——
    # 两者判据不同，所以不能共用一个映射，也不能让非资产门「没有颜色」（那会缺失即 FAIL）。
    asset_probe_ids = {
        "assets-vol8-write": [i for i, a in assets_by_id.items() if a["placement"] == "volume"],
        "gpu-nnunet-weights": ["nnunet"],
        "assets-cellranger-credential": ["cell_ranger"],
        "assets-synapse-credential": ["synapse"],
    }
    for gate in gates:
        # 「当前值」不是门的属性，是本轮实测的观测值；写进 lastObserved 让红绿可判定。
        if gate["gateId"] in asset_probe_ids:
            probe_ids = asset_probe_ids[gate["gateId"]]
            observed = [assets_by_id[i] for i in probe_ids if i in assets_by_id]
            gate["lastObserved"] = {
                "observedAt": lock["generatedAt"],
                "assets": probe_ids,
                "copied": sum(1 for a in observed if a["status"] == "copied"),
                "blocked": sum(1 for a in observed if a["status"] == "blocked"),
                "delegated": sum(1 for a in observed if a["status"] == "delegated"),
                "pending": sum(1 for a in observed if a["status"] == "pending"),
                "colour": "green" if observed and all(a["status"] == "copied" for a in observed) else "red",
            }
            continue
        # 非资产门。`status: "blocked"` 一律红（缺的是机器/权限，不是缺证据），
        # 否则看「是否已首绿 + 有 slurmJobId」。两条都是显式事实，不推断。
        blocked = gate.get("status") == "blocked"
        first_green = gate.get("firstGreenPending") is False and bool(gate.get("slurmJobId"))
        gate["lastObserved"] = {
            "observedAt": lock["generatedAt"],
            "assets": [],
            "copied": 0,
            "blocked": 0,
            "delegated": 0,
            "pending": 0,
            "colour": "red" if blocked or not first_green else "green",
            "colourBasis": "blocked-status" if blocked else ("first-green" if first_green else "not-first-green"),
        }
    green = [g["gateId"] for g in gates if g["lastObserved"]["colour"] == "green"]
    return {
        "schemaVersion": 1,
        "generatedBy": "scripts/build-assets-lock.py",
        "generatedAt": lock["generatedAt"],
        "colourSemantics": (
            "green = 该门覆盖的资产本轮全是 copied（bytes+实测 sha256 到位）；"
            "red = 至少一条不是 copied。颜色由 lock 的实测 status 投影，不手填、不设阈值。"
        ),
        "firstGreenPendingSemantics": (
            "DESIGN §9.6：显式布尔，缺失即 FAIL（`jq -e 'all(.gates[]; has(\"firstGreenPending\"))'`）。"
            "true = 门已定义未首跑（M3 允许）；false = 已首跑并留下 lastGreenAt/slurmJobId"
        ),
        "gateCount": len(gates),
        "green": green,
        "red": [g["gateId"] for g in gates if g["lastObserved"]["colour"] != "green"],
        "gates": gates,
    }


def validate(lock: dict, gates: dict, matrix_names: set[str]) -> list[str]:
    """ACCEPTANCE §3.3 / §3.5 / L6-7a 的判据自检。返回问题列表（空 = 绿）。"""
    problems: list[str] = []
    assets = lock["assets"]

    if len(assets) != EXPECTED_ASSET_COUNT:
        problems.append(f"条目数 {len(assets)} != {EXPECTED_ASSET_COUNT}（ACCEPTANCE §3.3）")

    ids = [a["id"] for a in assets]
    if len(set(ids)) != len(ids):
        dupes = sorted({i for i in ids if ids.count(i) > 1})
        problems.append(f"id 重复：{dupes}")

    placements = {"image", "volume", "object-store", "object-store+volume", "oci"}
    kinds = {"weights", "dataset", "external-program", "cli", "package"}
    roles = {"tool", "oracle", "runtime"}

    for asset in assets:
        aid = asset["id"]
        if asset["placement"] not in placements:
            problems.append(f"{aid}: placement {asset['placement']!r} 不在五值枚举里")
        if asset["kind"] not in kinds:
            problems.append(f"{aid}: kind {asset['kind']!r} 不在 DESIGN §9.2 枚举里")
        if asset["role"] not in roles:
            problems.append(f"{aid}: role {asset['role']!r} 不在枚举里")
        if asset["status"] not in {"copied", "blocked", "delegated", "pending"}:
            problems.append(f"{aid}: status {asset['status']!r} 不在四值枚举里")
        if not asset["statusBasis"]:
            problems.append(f"{aid}: statusBasis 为空（每条的 blocked 原因必须可读）")

        # artifactKind：每一条都必须说清"落盘的字节是什么"，且理由非空。
        # 这不是可选的——`group=gpu_weights` 里混着 3 条源码归档与 3 条 PyPI 元数据，
        # 不写清就会被人读成"10 个权重都复制完了"。
        if asset.get("artifactKind") not in ARTIFACT_KIND_ENUM:
            problems.append(f"{aid}: artifactKind {asset.get('artifactKind')!r} 不在八值枚举里")
        if asset.get("artifactClass") not in ARTIFACT_CLASS_ENUM:
            problems.append(f"{aid}: artifactClass {asset.get('artifactClass')!r} 不在六值枚举里")
        if not asset.get("artifactKindBasis"):
            problems.append(f"{aid}: artifactKindBasis 为空（必须说明真实权重/本体由谁分发）")
        if not isinstance(asset.get("sidecarIncomplete"), list):
            problems.append(f"{aid}: sidecarIncomplete 必须是数组（缺失也要写空数组，不许省略）")

        # pending = 还在下：必须自证是哪一种 pending，且"进行中"必须带可复算的进度。
        if asset["status"] == "pending":
            if "进行中" not in asset["statusBasis"] and "未开始" not in asset["statusBasis"]:
                problems.append(f"{aid}: pending 的 statusBasis 必须标明「进行中」或「未开始」")
            if "进行中" in asset["statusBasis"] and not asset.get("downloadProgress"):
                problems.append(f"{aid}: pending 声称进行中但缺 downloadProgress（进度必须可复算）")

        # copied 是"已实测落盘"的声明，因此必须三项齐全且形状合格；否则就是伪造。
        if asset["status"] == "copied":
            if not asset["sha256"] or not SHA256_RE.match(asset["sha256"] or ""):
                problems.append(f"{aid}: copied 但 sha256 形状不合格（{asset['sha256']!r}）")
            if not isinstance(asset["sizeBytes"], int) or (asset["sizeBytes"] or 0) <= 0:
                problems.append(f"{aid}: copied 但 sizeBytes 不是正整数（{asset['sizeBytes']!r}）")
            if not asset["localPath"]:
                problems.append(f"{aid}: copied 但 localPath 为空")
            if not asset["license"]:
                problems.append(f"{aid}: copied 但 license 为空（DESIGN §9.2：null 视为未落地）")

        if asset["localPath"] and not LOCALPATH_RE.match(asset["localPath"]):
            problems.append(f"{aid}: localPath {asset['localPath']!r} 不匹配 ^/.*biomni-assets/")

        cmd = asset["verifyCmd"]
        for needle in ("verify-assets.sh", f"--require {asset['placement']}", f"--id {aid}"):
            if needle not in cmd:
                problems.append(f"{aid}: verifyCmd 缺 {needle!r}")

        for tool in asset["forTools"]:
            if tool not in matrix_names:
                problems.append(f"{aid}: forTools 里的 {tool!r} 在 tool-matrix 的 224 条里找不到")

        if not asset["forTools"] and "forToolsRationale" not in asset:
            problems.append(f"{aid}: forTools 为空且没有 forToolsRationale")

    for gate in gates["gates"]:
        gid = gate["gateId"]
        for key in ("gateId", "kind", "requires", "probe", "expectFailClosedCode",
                    "gateJob", "evidence", "slurmJobId", "lastGreenAt", "firstGreenPending"):
            if key not in gate:
                problems.append(f"GATES.{gid}: 缺字段 {key}（ACCEPTANCE §3.5）")
        if gate.get("kind") not in {"credential", "infrastructure"}:
            problems.append(f"GATES.{gid}: kind {gate.get('kind')!r} 只能是 credential|infrastructure")
        if gate.get("kind") == "infrastructure" and gate.get("gateJob") != "tianhe/yhbatch":
            problems.append(f"GATES.{gid}: kind=infrastructure 但 gateJob != tianhe/yhbatch（L6-7a）")
        if "firstGreenPending" not in gate:
            problems.append(f"GATES.{gid}: 缺 firstGreenPending（缺失即 FAIL）")
        elif not isinstance(gate["firstGreenPending"], bool):
            problems.append(f"GATES.{gid}: firstGreenPending 必须是显式布尔")
        probe_cmd = (gate.get("probe") or "").strip()
        probe_rel = probe_cmd.replace("bash ", "", 1).split()[0] if probe_cmd else ""
        probe_path = REPO_ROOT / probe_rel
        if not probe_rel or not probe_path.exists():
            problems.append(f"GATES.{gid}: probe 文件不存在（{probe_path}）")
    return problems


def cmd_main(argv: list[str]) -> int:
    """命令行入口。"""
    parser = argparse.ArgumentParser(description="生成 ASSETS.lock.json + GATES.json（只投影，不推断）")
    parser.add_argument("--manifest", help=f"覆盖输入 manifest（默认 {MANIFEST_PATH}）")
    parser.add_argument("--out-dir", help=f"输出目录（默认 {OUT_DIR}）")
    parser.add_argument("--check", action="store_true", help="只校验不落盘")
    parser.add_argument("--verified-at", help="本轮实测时间（ISO8601，来自 --verify 的 json-report）")
    parser.add_argument("--asset-root",
                        help=f"实测资产根，只用于测量 .part 进度（默认 {ASSET_ROOT_DEFAULT}）")
    parser.add_argument("--json-report", help="把结果写到这个路径（机器可读）")
    parser.add_argument("--sync-manifest", action="store_true",
                        help="把 artifactKind / artifactClass 回写进 --manifest（单一真相源仍是本脚本的映射表）")
    args = parser.parse_args(argv)

    manifest_path = Path(args.manifest) if args.manifest else MANIFEST_PATH
    out_dir = Path(args.out_dir) if args.out_dir else OUT_DIR

    if not manifest_path.exists():
        sys.stderr.write(f"manifest not found: {manifest_path}\n")
        return 2
    try:
        manifest = load_json(manifest_path)
        matrix = load_json(MATRIX_PATH)
    except (OSError, json.JSONDecodeError) as exc:
        sys.stderr.write(f"cannot read input: {exc}\n")
        return 2

    lock = build_lock(manifest, args.verified_at, Path(args.asset_root) if args.asset_root else Path(ASSET_ROOT_DEFAULT))
    gates = build_gates(lock)
    problems = validate(lock, gates, matrix_tool_names(matrix))

    # manifest.status 是 lock.status 的**派生视图**（唯一事实源 = lock）。--sync-manifest 时回写：
    # artifactKind / artifactClass（分类镜像）、status（派生 status）、statusSource。
    # 这样"manifest 与 lock 各说各话"（addgene/biomart/archs4/cell_ranger）从根上消失。
    if args.sync_manifest:
        lock_status = {a["id"]: a["status"] for a in lock["assets"]}
        for entry in manifest["entries"]:
            entry["artifactKind"] = ARTIFACT_KIND.get(entry["id"])
            entry["artifactClass"] = ARTIFACT_CLASS_OF_KIND.get(ARTIFACT_KIND.get(entry["id"]))
            entry["status"] = lock_status.get(entry["id"], entry.get("status"))
            entry["statusSource"] = "ASSETS.lock.json（派生；禁止手改，改由 build-assets-lock.py --sync-manifest 生成）"
        text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        manifest_path.write_text(text, encoding="utf-8", newline="\n")
        print(f"synced artifactKind/artifactClass/status -> {manifest_path}")

    # 一致性断言：manifest.status 必须逐条等于 lock.status（派生视图不得漂移）。
    lock_status = {a["id"]: a["status"] for a in lock["assets"]}
    for entry in manifest["entries"]:
        ms, ls = entry.get("status"), lock_status.get(entry["id"])
        if ms != ls:
            problems.append(
                f"{entry['id']}: manifest.status={ms!r} != lock.status={ls!r}"
                f"（manifest 是派生视图，请跑 --sync-manifest）")

    report = {
        "generatedAt": lock["generatedAt"],
        "manifest": str(manifest_path),
        "assetCount": len(lock["assets"]),
        "counts": lock["counts"],
        "totalBytesCopied": lock["totalBytesCopied"],
        "totalBytesOnDisk": lock["totalBytesOnDisk"],
        "gates": {"green": gates["green"], "red": gates["red"]},
        "problems": problems,
        "isPass": not problems,
    }

    if not args.check:
        out_dir.mkdir(parents=True, exist_ok=True)
        text = json.dumps(lock, ensure_ascii=False, indent=2) + "\n"
        (out_dir / "ASSETS.lock.json").write_text(text, encoding="utf-8", newline="\n")
        text = json.dumps(gates, ensure_ascii=False, indent=2) + "\n"
        (out_dir / "GATES.json").write_text(text, encoding="utf-8", newline="\n")
        print(f"wrote {out_dir / 'ASSETS.lock.json'}")
        print(f"wrote {out_dir / 'GATES.json'}")

    if args.json_report:
        rp = Path(args.json_report)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                      encoding="utf-8", newline="\n")

    counts = lock["counts"]
    print(f"assets={len(lock['assets'])} copied={counts.get('copied', 0)} "
          f"blocked={counts.get('blocked', 0)} delegated={counts.get('delegated', 0)} "
          f"pending={counts.get('pending', 0)} "
          f"bytes_on_disk={lock['totalBytesOnDisk']}")
    print("artifactKind: " + ", ".join(
        f"{k}={v}" for k, v in sorted(lock["artifactKindCounts"].items())))
    print(f"gates green={len(gates['green'])} red={len(gates['red'])}")

    if problems:
        sys.stderr.write(f"{len(problems)} 处判据不通过：\n")
        for p in problems:
            sys.stderr.write(f"  - {p}\n")
        return 1
    print("判据自检：全绿")
    return 0


if __name__ == "__main__":
    sys.exit(cmd_main(sys.argv[1:]))
