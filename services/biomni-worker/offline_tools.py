"""Biomni 工具直通层：不重写、不包装、不改造。

产品决策（2026-12-14 变更）
--------------------------
从「离线重写 + 上游优先包装」改为 **Biomni 全量整合**：

* **全部整合**：Biomni 的工具以 **上游原码** 接入。本模块只做「工具名 → 上游
  模块」的映射，函数对象来自 `upstream/biomni/biomni/tool/<domain>.py` 本身。
* **不允许改写**：不重写、不简化、不用 stdlib 替代。`offline_tools.<name>` 与
  `biomni.tool.<domain>.<name>` 是同一个对象（`is` 成立），没有中间包装层。
* **先整合软件与功能，硬件缺陷后期解决**：GPU 权重、数据湖、外部服务、专用
  二进制这些运行期依赖，不再作为「不复刻」的理由。缺什么由部署环境补齐
  （装包、挂数据湖、申请 GPU、开放外网），不在代码层提前拒绝。
* **取消 fail-closed 契约**：以前 124 条「请求即失败」的桩全部删除。缺依赖时
  抛出的是上游真实的 `ModuleNotFoundError` / `ImportError` / `FileNotFoundError`
  / 网络异常，异常文本由上游代码决定，本模块不生成任何伪造错误。

加载策略
--------
PEP 562 惰性转发：模块导入时不 import 任何 biomni 模块，访问某个工具名时才
解析对应模块并缓存。这样

* 个别域模块因缺依赖导入失败，不会连累整个直通层加载；
* 缺依赖时的报错位置、类型、文案完全来自上游；
* 解析成功后 `globals()[name]` 就是上游函数对象本身。

已删除的历史机制
----------------
* 37 条 stdlib 重写实现（`entryKind=real`）与它们的酶表 / 密码子表等私有数据
* 16 条 `BATCH7_MIRRORS` 数值镜像、10 条 `C_BATCH_FAIL_CLOSED_MIRRORS` 桩
* `install_upstream_first()` 的「上游优先 + 回落本地桩」双路逻辑
* `_bridge_first()` 包装器、`_make_module_import_fail_closed()` 桩工厂
* `_stub_claim_is_stale()` / `_measured_missing_package()` 的缺包推断
* 本地 `run_python_repl` 与 `_PERSISTENT_NAMESPACE`（改由上游 support_tools 提供）

保留的兼容符号
--------------
外部代码若仍调用以下名字不会中断，但语义已改为「直通上游」：
`list_offline_tools` / `install_upstream_first` / `upstream_bridge_mode` /
`upstream_status` / `upstream_probe` / `OFFLINE_TOOLS_SCHEMA` / `OFFLINE_TOOLS` /
`FAIL_CLOSED_TOOLS`（现为空元组，保留以免旧代码 `for` 时报错）。
"""

from __future__ import annotations

import importlib
from typing import Any

OFFLINE_TOOLS_SCHEMA = "bioagent.offline-tools/v1"

#: 工具名 → 上游模块。**唯一**的知识本模块持有；函数体全部来自上游。
TOOL_MAP: dict[str, str] = {
    # biomni.tool.biochemistry
    "analyze_circular_dichroism_spectra": "biomni.tool.biochemistry",
    "analyze_itc_binding_thermodynamics": "biomni.tool.biochemistry",
    "analyze_protein_conservation": "biomni.tool.biochemistry",
    "analyze_rna_secondary_structure_features": "biomni.tool.biochemistry",
    # biomni.tool.bioengineering
    "perform_crispr_cas9_genome_editing": "biomni.tool.bioengineering",
    # biomni.tool.bioimaging
    "batch_register_images": "biomni.tool.bioimaging",
    "calculate_similarity_metrics": "biomni.tool.bioimaging",
    "create_segmentation_visualization": "biomni.tool.bioimaging",
    "prepare_input_for_nnunet": "biomni.tool.bioimaging",
    "preprocess_image": "biomni.tool.bioimaging",
    "quick_affine_registration": "biomni.tool.bioimaging",
    "quick_deformable_registration": "biomni.tool.bioimaging",
    "quick_rigid_registration": "biomni.tool.bioimaging",
    "segment_with_nn_unet": "biomni.tool.bioimaging",
    "split_modalities": "biomni.tool.bioimaging",
    # biomni.tool.cancer_biology
    "analyze_copy_number_purity_ploidy_and_focal_events": "biomni.tool.cancer_biology",
    "detect_and_annotate_somatic_mutations": "biomni.tool.cancer_biology",
    "detect_and_characterize_structural_variations": "biomni.tool.cancer_biology",
    # biomni.tool.database
    "_format_query_results": "biomni.tool.database",
    "get_hpo_names": "biomni.tool.database",
    # biomni.tool.genetics
    "analyze_cas9_mutation_outcomes": "biomni.tool.genetics",
    "analyze_crispr_genome_editing": "biomni.tool.genetics",
    "analyze_protein_phylogeny": "biomni.tool.genetics",
    "bayesian_finemapping_with_deep_vi": "biomni.tool.genetics",
    "fit_genomic_prediction_model": "biomni.tool.genetics",
    "identify_transcription_factor_binding_sites": "biomni.tool.genetics",
    "liftover_coordinates": "biomni.tool.genetics",
    "perform_pcr_and_gel_electrophoresis": "biomni.tool.genetics",
    "simulate_demographic_history": "biomni.tool.genetics",
    # biomni.tool.genomics
    "analyze_chromatin_interactions": "biomni.tool.genomics",
    "analyze_comparative_genomics_and_haplotypes": "biomni.tool.genomics",
    "analyze_genomic_region_overlap": "biomni.tool.genomics",
    "annotate_celltype_scRNA": "biomni.tool.genomics",
    "annotate_celltype_with_panhumanpy": "biomni.tool.genomics",
    "create_harmony_embeddings_scRNA": "biomni.tool.genomics",
    "create_scvi_embeddings_scRNA": "biomni.tool.genomics",
    "find_enriched_motifs_with_homer": "biomni.tool.genomics",
    "gene_set_enrichment_analysis": "biomni.tool.genomics",
    "generate_embeddings_with_state": "biomni.tool.genomics",
    "generate_gene_embeddings_with_ESM_models": "biomni.tool.genomics",
    "generate_transcriptformer_embeddings": "biomni.tool.genomics",
    "get_gene_set_enrichment_analysis_supported_database_list": "biomni.tool.genomics",
    "get_rna_seq_archs4": "biomni.tool.genomics",
    "get_uce_embeddings_scRNA": "biomni.tool.genomics",
    "interspecies_gene_conversion": "biomni.tool.genomics",
    "map_to_ima_interpret_scRNA": "biomni.tool.genomics",
    "perform_chipseq_peak_calling_with_macs2": "biomni.tool.genomics",
    "unsupervised_celltype_transfer_between_scRNA_datasets": "biomni.tool.genomics",
    # biomni.tool.glycoengineering
    "find_n_glycosylation_motifs": "biomni.tool.glycoengineering",
    "list_glycoengineering_resources": "biomni.tool.glycoengineering",
    "predict_o_glycosylation_hotspots": "biomni.tool.glycoengineering",
    # biomni.tool.immunology
    "analyze_atac_seq_differential_accessibility": "biomni.tool.immunology",
    "estimate_cell_cycle_phase_durations": "biomni.tool.immunology",
    "isolate_purify_immune_cells": "biomni.tool.immunology",
    # biomni.tool.lab_automation
    "get_pylabrobot_documentation_liquid": "biomni.tool.lab_automation",
    "get_pylabrobot_documentation_material": "biomni.tool.lab_automation",
    # biomni.tool.literature
    "advanced_web_search_claude": "biomni.tool.literature",
    "extract_pdf_content": "biomni.tool.literature",
    "extract_url_content": "biomni.tool.literature",
    "fetch_supplementary_info_from_doi": "biomni.tool.literature",
    "query_arxiv": "biomni.tool.literature",
    "query_pubmed": "biomni.tool.literature",
    "query_scholar": "biomni.tool.literature",
    "search_google": "biomni.tool.literature",
    # biomni.tool.microbiology
    "analyze_arsenic_speciation_hplc_icpms": "biomni.tool.microbiology",
    "annotate_bacterial_genome": "biomni.tool.microbiology",
    "count_bacterial_colonies": "biomni.tool.microbiology",
    "enumerate_bacterial_cfu_by_serial_dilution": "biomni.tool.microbiology",
    "predict_rna_secondary_structure": "biomni.tool.microbiology",
    "quantify_biofilm_biomass_crystal_violet": "biomni.tool.microbiology",
    "segment_cells_with_deep_learning": "biomni.tool.microbiology",
    "simulate_generalized_lotka_volterra_dynamics": "biomni.tool.microbiology",
    "simulate_microbial_population_dynamics": "biomni.tool.microbiology",
    # biomni.tool.molecular_biology
    "align_sequences": "biomni.tool.molecular_biology",
    "annotate_open_reading_frames": "biomni.tool.molecular_biology",
    "annotate_plasmid": "biomni.tool.molecular_biology",
    "design_golden_gate_oligos": "biomni.tool.molecular_biology",
    "design_knockout_sgrna": "biomni.tool.molecular_biology",
    "design_primer": "biomni.tool.molecular_biology",
    "design_verification_primers": "biomni.tool.molecular_biology",
    "digest_sequence": "biomni.tool.molecular_biology",
    "find_restriction_enzymes": "biomni.tool.molecular_biology",
    "find_restriction_sites": "biomni.tool.molecular_biology",
    "find_sequence_mutations": "biomni.tool.molecular_biology",
    "get_bacterial_transformation_protocol": "biomni.tool.molecular_biology",
    "get_golden_gate_assembly_protocol": "biomni.tool.molecular_biology",
    "get_oligo_annealing_protocol": "biomni.tool.molecular_biology",
    "golden_gate_assembly": "biomni.tool.molecular_biology",
    "pcr_simple": "biomni.tool.molecular_biology",
    # biomni.tool.pathology
    "analyze_atp_luminescence_assay": "biomni.tool.pathology",
    # biomni.tool.pharmacology
    "analyze_accelerated_stability_of_pharmaceutical_formulations": "biomni.tool.pharmacology",
    "analyze_radiolabeled_antibody_biodistribution": "biomni.tool.pharmacology",
    "calculate_physicochemical_properties": "biomni.tool.pharmacology",
    "docking_autodock_vina": "biomni.tool.pharmacology",
    "estimate_alpha_particle_radiotherapy_dosimetry": "biomni.tool.pharmacology",
    "grade_adverse_events_using_vcog_ctcae": "biomni.tool.pharmacology",
    "predict_admet_properties": "biomni.tool.pharmacology",
    "predict_binding_affinity_protein_1d_sequence": "biomni.tool.pharmacology",
    "query_drug_interactions": "biomni.tool.pharmacology",
    "run_3d_chondrogenic_aggregate_assay": "biomni.tool.pharmacology",
    "run_autosite": "biomni.tool.pharmacology",
    "run_diffdock_with_smiles": "biomni.tool.pharmacology",
    # biomni.tool.physiology
    "analyze_abr_waveform_p1_metrics": "biomni.tool.physiology",
    "analyze_endolysosomal_calcium_dynamics": "biomni.tool.physiology",
    "analyze_fatty_acid_composition_by_gc": "biomni.tool.physiology",
    "analyze_hemodynamic_data": "biomni.tool.physiology",
    "perform_cosinor_analysis": "biomni.tool.physiology",
    "simulate_thyroid_hormone_pharmacokinetics": "biomni.tool.physiology",
    # biomni.tool.protocols
    "get_protocol_details": "biomni.tool.protocols",
    "list_local_protocols": "biomni.tool.protocols",
    "read_local_protocol": "biomni.tool.protocols",
    "search_protocols": "biomni.tool.protocols",
    # biomni.tool.support_tools
    "clear_captured_plots": "biomni.tool.support_tools",
    "download_synapse_data": "biomni.tool.support_tools",
    "get_captured_plots": "biomni.tool.support_tools",
    "read_function_source_code": "biomni.tool.support_tools",
    "run_python_repl": "biomni.tool.support_tools",
    # biomni.tool.synthetic_biology
    "create_biochemical_network_sbml_model": "biomni.tool.synthetic_biology",
    "optimize_codons_for_heterologous_expression": "biomni.tool.synthetic_biology",
    # biomni.tool.systems_biology
    "compare_protein_structures": "biomni.tool.systems_biology",}

#: 兼容符号：历史上这里列的是「请求即失败」的工具。整合后没有拒绝项，恒为空。
FAIL_CLOSED_TOOLS: tuple[dict[str, Any], ...] = ()

#: 兼容符号：能力面展示用的元数据（不含实现）。由 TOOL_MAP 派生。
OFFLINE_TOOLS: tuple[dict[str, Any], ...] = tuple(
    {
        "name": name,
        "upstream_module": module,
        "parity": "upstream",
        "matrix_coverage": "full",
        "note": "Direct passthrough to the vendored upstream function.",
    }
    for name, module in sorted(TOOL_MAP.items())
)

def list_offline_tools() -> list[dict[str, Any]]:
    """返回工具清单（元数据副本，不含实现）。"""
    return [dict(entry) for entry in OFFLINE_TOOLS]


def _resolve(name: str) -> Any:
    """从上游模块取函数对象。失败就让上游的异常原样抛出。"""
    module_path = TOOL_MAP.get(name)
    if module_path is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module = importlib.import_module(module_path)
    try:
        return getattr(module, name)
    except AttributeError as error:
        raise AttributeError(
            f"{module_path} has no attribute {name!r}: the vendored upstream "
            f"snapshot and TOOL_MAP disagree"
        ) from error


def __getattr__(name: str) -> Any:
    """PEP 562：按需解析上游函数并缓存，不做任何包装。"""
    resolved = _resolve(name)
    globals()[name] = resolved
    return resolved


def __dir__() -> list[str]:
    return sorted(set(globals()) | set(TOOL_MAP))


def install_upstream_first(mode: str | None = None) -> dict[str, str]:
    """兼容旧调用点。整合后没有「本地 / 包装」两条路，恒为上游直通。

    Args:
        mode: 忽略。保留形参是为了不让旧调用点报 TypeError。

    Returns:
        ``{工具名: "upstream"}``，另带 ``"_mode": "upstream"``。
    """
    report = {name: "upstream" for name in TOOL_MAP}
    report["_mode"] = "upstream"
    return report


def upstream_bridge_mode() -> str:
    """返回当前生效模式。整合后只有一个模式。"""
    return "upstream"


def _bridge_module() -> Any:
    """取同目录的 upstream_bridge（诊断用，不参与工具调用）。"""
    try:
        return importlib.import_module("upstream_bridge")
    except Exception:  # noqa: BLE001 - 诊断工具缺失不影响工具直通
        return None


def upstream_status(names: Any = None) -> dict:
    """透传 `upstream_bridge.probe()`：哪些上游函数在当前解释器可绑定。

    这是诊断信息，不改变工具行为——工具调用永远走上游原码。
    """
    bridge = _bridge_module()
    if bridge is None:
        return {name: {"bound": None, "error": "upstream_bridge unavailable"} for name in TOOL_MAP}
    return bridge.probe(names)


def upstream_probe(names: Any = None) -> dict:
    """同 `upstream_status`，保留旧名字。"""
    return upstream_status(names)


def resolve(name: str) -> Any:
    """公开的解析入口，供能力面与探针脚本使用。"""
    return _resolve(name)


def bound_tools() -> dict[str, str | None]:
    """逐个尝试绑定，返回 ``{工具名: 错误信息或 None}``。

    只用于报告当前解释器的可绑定情况；不做缓存、不改变直通行为。
    """
    result: dict[str, str | None] = {}
    for name, module_path in sorted(TOOL_MAP.items()):
        try:
            importlib.import_module(module_path)
            getattr(importlib.import_module(module_path), name)
            result[name] = None
        except Exception as error:  # noqa: BLE001 - 报告用，原样记录
            result[name] = f"{type(error).__name__}: {error}"
    return result
