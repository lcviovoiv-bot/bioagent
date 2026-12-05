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

本脚本在 ACCEPTANCE §3.3 的字段之外**只加了三个**，每一个都在文件里带 `*Rationale` 说明：
`status`（copied|blocked|delegated）、`statusBasis`（一句话原因，可机器判定非空）、
`evidence`（证据文件路径列表，DESIGN §9.6 `GATES.evidence` 的同名概念）。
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

# `delegated` 的判定（本文件唯一的"判断"，所以写死在表里，不由状态推导）：
# DESIGN §9.4「外部服务 7 ≈ 0 体积：只有客户端库与端点 → 镜像（库）+ manifest（端点）」。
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
    "copied = 字节已在我们控制的介质上落盘，且 sha256/sizeBytes 是**实测**值；"
    "blocked = 复制的关键物拿不到（凭证/网络/磁盘/上游不分发），bytes 可以部分存在但标 blocked；"
    "delegated = 本体是上游实时网络服务，按 DESIGN §9.4 设计不复制字节，只保留端点契约快照。"
    "三值都是从 `data/biomni-assets/asset-manifest.json` 的实跑结果投影而来，不手填。"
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


def status_for(entry_id: str, entry: dict, primary: dict | None) -> tuple[str, str]:
    """投影出 status + statusBasis。所有分支都写原因，不留空的 basis。"""
    if entry_id in BLOCKED_OVERRIDE:
        return "blocked", BLOCKED_OVERRIDE[entry_id]

    manifest_status = entry.get("status") or "pending"
    manifest_reason = (entry.get("failure_reason") or "").strip()
    missing = entry.get("missing_required") or []

    if manifest_status == "verified" and not missing:
        if entry_id in DELEGATED_IDS:
            return "delegated", DELEGATED_IDS[entry_id]
        if entry.get("group") == "external_service":
            # external_service 里没被显式归入 delegated / payload 的，按 copied 处理并说明。
            return "copied", ("端点契约快照 + 客户端库已落盘；"
                              "字节本体不是本组的复制对象（DESIGN §9.4）")
        basis = SERVICE_WITH_PAYLOAD.get(entry_id) or (
            f"manifest 判定 verified（{entry.get('verify_basis') or 'unknown'}），"
            f"主 artifact 实测 sha256 已记录")
        return "copied", basis

    if entry_id in DELEGATED_IDS and manifest_status != "verified":
        # delegated 且未 verified：本体委派给上游，但契约快照都没拿到 → 仍是 blocked。
        return "blocked", (DELEGATED_IDS[entry_id] + "；且本轮连端点契约快照都未落盘"
                           + (f"（{manifest_reason}）" if manifest_reason else ""))

    if entry_id in SERVICE_WITH_PAYLOAD:
        return "blocked", SERVICE_WITH_PAYLOAD[entry_id]

    if manifest_status == "blocked":
        reason = " | ".join(missing) if missing else manifest_reason
        return "blocked", reason or "manifest 判定 blocked 但未记录原因（见 evidence/）"

    if manifest_status == "failed":
        return "blocked", f"实跑失败：{manifest_reason or '下载/校验失败，未记录原因'}"

    if manifest_status == "pending":
        return "blocked", ("pending（尚未实跑到底）：" + (manifest_reason or "未下载 / 未校验"))

    return "blocked", f"未识别状态 {manifest_status}；保守判 blocked"


def build_asset(entry: dict, verified_at: str | None) -> dict:
    """把 manifest 的一条投影成 ASSETS.lock 的一条（ACCEPTANCE §3.3 字段序）。"""
    entry_id = entry["id"]
    group = entry["group"]
    rule = GROUP_RULES[group]
    kind = KIND_OVERRIDE.get(entry_id, rule["kind"])
    placement = rule["placement"]

    primary = pick_primary(entry)
    status, basis = status_for(entry_id, entry, primary)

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
        # —— 溯源字段：不参与验收判据，只用于人读对账 ——
        "sourceGroup": group,
        "sourceKind": entry.get("kind"),
        "manifestStatus": entry.get("status"),
        "verifyBasis": entry.get("verify_basis"),
        "replicationScope": entry.get("replication_scope"),
        "attainedHow": (entry.get("post_install_note") or None),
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
            "note": ("nnU-Net 预训练权重仅 Zenodo 分发（evidence/zenodo-nnunet-blocked.txt）；"
                     "本机与天河的裸 curl 均 403/不可达，需要一个带浏览器 UA 的出网主机"),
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


def build_lock(manifest: dict, verified_at: str | None) -> dict:
    """组装 ASSETS.lock.json。"""
    assets = [build_asset(entry, verified_at) for entry in manifest["entries"]]
    counts: dict[str, int] = {}
    for asset in assets:
        counts[asset["status"]] = counts.get(asset["status"], 0) + 1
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
            "ACCEPTANCE §3.3 之外，本文件只加三个字段：status / statusBasis / evidence"
            "（另加 localPath 的补充 deliveryPath + localPathHop）。"
            "理由：§3.3 只规定字段是否齐、形状是否对，没有承载本条现在 copied/blocked/delegated 的位；"
            "GATES 需要 evidence 挂证据文件（DESIGN §9.6 的同名概念）。"
        ),
        "imageRecordsOmitted": (
            "ACCEPTANCE §3.3 判据是 `条目数 == 33`，因此 §12.1 要求的两条镜像记录"
            "（env-biomni-image / env-oracle-image，role=product|oracle）**不放进本文件**，"
            "它们属镜像线的 `deploy/biomni-env/image.lock.json`；放进来自会把 33 变成 35，"
            "直接撞掉 §3.3 的条数判据。"
        ),
        "counts": counts,
        "totalBytesCopied": total_bytes,
        "totalBytesOnDisk": on_disk,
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
        if asset["status"] not in {"copied", "blocked", "delegated"}:
            problems.append(f"{aid}: status {asset['status']!r} 不在三值枚举里")
        if not asset["statusBasis"]:
            problems.append(f"{aid}: statusBasis 为空（每条的 blocked 原因必须可读）")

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
    parser.add_argument("--json-report", help="把结果写到这个路径（机器可读）")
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

    lock = build_lock(manifest, args.verified_at)
    gates = build_gates(lock)
    problems = validate(lock, gates, matrix_tool_names(matrix))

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
          f"bytes_on_disk={lock['totalBytesOnDisk']}")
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
