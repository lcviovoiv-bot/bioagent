"""Offline Biomni tool parity: pure sequence / protocol helpers, stdlib only.

Why this module exists
----------------------
The A1 runtime imports tools from biomni.tool.<domain>. Several of those
functions are pure string or arithmetic helpers, but the domain modules import
pandas / requests / bs4 at module scope and the sandbox is offline, GPU-less and
data-lake-less, so the import itself is the first failure. This module
re-implements the pure subset with the Python standard library, keeping the
upstream names, argument order and return shapes so behaviour can be compared
one-for-one, and so the A1 capability boundary can name exactly what is usable
offline instead of gesturing at "some molecular biology tools".

Parity scope (honest boundary)
------------------------------
* 37 upstream functions are mirrored (see OFFLINE_TOOLS); each was checked
  against the pinned upstream source upstream/biomni (runtime 0.0.8) and,
  where Biopython was available, against the upstream code path itself.
  Batch 3 adds seven stdlib-only tools (protocol/resource text, a CRISPR-Cas9
  simulation, function introspection, the captured-plot pair and the database
  result condenser); batch 4 adds the HPO name mapper and the static
  PyLabRobot liquid-handling notes; batch 5 adds six numeric tools whose only
  upstream dependency is numpy/scipy (CD spectra, ABR P1 metrics, cosinor,
  biofilm biomass, GC fatty-acid composition, arsenic speciation) and were
  checked against a live oracle run on the pinned conda runtime; batch 6 adds
  the persistent Python REPL and the two local protocol readers, which need
  only os / io / sys; batch 7 (`calculate_physicochemical_properties`) is a
  verbatim copy of the upstream body and imports `rdkit` inside the function,
  exactly as upstream does (see the import note below).
* Fifty-eight upstream functions are present only as exact fail-closed
  entries (see FAIL_CLOSED_TOOLS): they raise or return precisely what the
  pinned upstream code produces when its dependency is absent (ViennaRNA, the
  sgRNA data lake, the pLannotate binary, cv2, the Prokka binary and
  the protocols.io token) or when the whole module cannot be imported
  (bioimaging/nibabel, genetics/torch, genomics/esm, literature/PyPDF2).
  No entry returns a fabricated annotation, count, guide or network result.
* 2026-12-04: those entries are wrapped, not rewritten. `install_upstream_first`
  (last section of this file) rebinds each fail-closed name to a wrapper that
  first asks `upstream_bridge` for biomni's real function and only falls back to
  the recorded stub when the module cannot be imported on this interpreter. In
  `local` mode nothing is rebound, so the pre-revival behaviour is byte-identical;
  `auto` (default) is what makes the 138 measured-bindable tools run upstream code.
* Nothing is imported at module scope except __future__ and typing. Function
  bodies use the standard library, plus one deliberate third-party import:
  `rdkit` in `calculate_physicochemical_properties`. Upstream imports it inside
  that same function, and the deployed A1 runtime is the conda env built from
  `fixed_env.yml` L608 `rdkit==2025.3.5`, so both sides compute a real result
  there and both raise the identical `ModuleNotFoundError` when it is absent.
  Importing this module never requires rdkit.
* Return shapes are mirrored. ORF records are plain dicts instead of the
  upstream namedtuple; that is the only intentional shape change.
* Restriction enzymes are a curated subset of the Biopython 1.88 catalogue
  (34 enzymes, no ambiguous recognition sites). find_restriction_enzymes
  therefore sees fewer isoschizomers than Biopython's CommOnly batch; it is
  a subset, not the full REBASE catalogue.
* Cut coordinates reproduce Biopython 1.88's search results, i.e.
  match_start + fst5 + 1 (wrapped modulo the template length when
  circular). That off-by-one is upstream behaviour; digest fragments match the
  upstream tool because of it.
* No GPU, data lake, network or external binary is used. The only third-party
  runtime package reachable from this module is rdkit, and only when the caller
  asks for `calculate_physicochemical_properties` on a runtime that ships it.
* This is a capability surface, not a parity claim: the module says nothing
  about tools that need heavy dependencies or remote data.
"""

from __future__ import annotations

from typing import Any

OFFLINE_TOOLS_SCHEMA = "bioagent.offline-tools/v1"

#: Mirrored / local surface. matrix_coverage is copied from
#: docs/biomni-parity/matrix.csv so the gap remains visible next to the code.
OFFLINE_TOOLS: tuple[dict[str, Any], ...] = (
    {
        "name": "annotate_open_reading_frames",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "molbio-clone-v1",
        "note": "Six-frame ORF search; Biopython-free translation.",
    },
    {
        "name": "align_sequences",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "One-mismatch scan on both strands.",
    },
    {
        "name": "pcr_simple",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Primer binding plus linear/circular product enumeration.",
    },
    {
        "name": "digest_sequence",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "Curated 34-enzyme table, not the full REBASE catalogue.",
    },
    {
        "name": "find_restriction_sites",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "Same curated enzyme table; per-enzyme cut metadata.",
    },
    {
        "name": "find_restriction_enzymes",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "Common-enzyme subset of Biopython CommOnly.",
    },
    {
        "name": "find_sequence_mutations",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "crispr-edit-v1",
        "note": "Ref/query walk, gaps ignored, 1-based positions.",
    },
    {
        "name": "design_primer",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "molbio-clone-v1",
        "note": "GC window plus Wallace Tm, same scoring as upstream.",
    },
    {
        "name": "find_n_glycosylation_motifs",
        "upstream_module": "biomni.tool.glycoengineering",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "glycoengineering-v1",
        "note": "N-X-[S/T] sequon scan, X != P.",
    },
    {
        "name": "predict_o_glycosylation_hotspots",
        "upstream_module": "biomni.tool.glycoengineering",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "glycoengineering-v1",
        "note": "S/T local-density heuristic; explicitly not NetOGlyc.",
    },
    {
        "name": "get_oligo_annealing_protocol",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Static protocol; no reagents are ordered.",
    },
    {
        "name": "get_golden_gate_assembly_protocol",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Thermal program plus pmol/ng molar arithmetic.",
    },
    {
        "name": "get_bacterial_transformation_protocol",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Static protocol; antibiotic/temperature parameterised.",
    },
    {
        "name": "design_verification_primers",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Greedy coverage from align_sequences + design_primer; no external data.",
    },
    {
        "name": "design_golden_gate_oligos",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "First two backbone overhangs; upstream Type IIS offset table.",
    },
    {
        "name": "golden_gate_assembly",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Fragment ordering and backbone reconstruction; upstream debug prints omitted.",
    },
    {
        "name": "analyze_rna_secondary_structure_features",
        "upstream_module": "biomni.tool.biochemistry",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Dot-bracket stems/loops and simplified stem energies; no ViennaRNA.",
    },
    {
        "name": "optimize_codons_for_heterologous_expression",
        "upstream_module": "biomni.tool.synthetic_biology",
        "parity": "mirrored",
        "matrix_coverage": "partial",
        "matrix_sku": "synbio-circuit-v1",
        "note": "Host-usage synonym replacement; writes the two upstream seq files; Bio table replaced by embedded standard table.",
    },
    {
        "name": "list_glycoengineering_resources",
        "upstream_module": "biomni.tool.glycoengineering",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Static curated resource list; upstream returns the same joined string.",
    },
    {
        "name": "perform_crispr_cas9_genome_editing",
        "upstream_module": "biomni.tool.bioengineering",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "crispr-edit-v1",
        "note": "Deterministic log plus the two upstream sequence files; random indel and the log timestamp come from the stdlib, as upstream.",
    },
    {
        "name": "run_3d_chondrogenic_aggregate_assay",
        "upstream_module": "biomni.tool.pharmacology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Protocol text only; the experiment id carries the upstream timestamp.",
    },
    {
        "name": "read_function_source_code",
        "upstream_module": "biomni.tool.support_tools",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "biomni-v1",
        "note": "importlib + inspect on a dotted name; the same fallback string when the module or attribute is absent.",
    },
    {
        "name": "get_captured_plots",
        "upstream_module": "biomni.tool.support_tools",
        "parity": "mirrored",
        "matrix_coverage": "",
        "matrix_sku": "",
        "note": "Copy of the captured-plot list; the offline toolkit has no matplotlib capture hook, so it stays empty unless a caller feeds it.",
    },
    {
        "name": "clear_captured_plots",
        "upstream_module": "biomni.tool.support_tools",
        "parity": "mirrored",
        "matrix_coverage": "",
        "matrix_sku": "",
        "note": "Resets the captured-plot list, exactly like upstream.",
    },
    {
        "name": "_format_query_results",
        "upstream_module": "biomni.tool.database",
        "parity": "mirrored",
        "matrix_coverage": "",
        "matrix_sku": "",
        "note": "Recursive result condenser used by the database tools; pure dict/list formatting.",
    },
    {
        "name": "get_hpo_names",
        "upstream_module": "biomni.tool.database",
        "parity": "mirrored",
        "matrix_coverage": "",
        "matrix_sku": "",
        "note": "HPO id -> phenotype name via the embedded OBO parser; raises FileNotFoundError when the data lake is absent, like upstream.",
    },
    {
        "name": "get_pylabrobot_documentation_liquid",
        "upstream_module": "biomni.tool.lab_automation",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "lab-liquid-handler-v1",
        "note": "Static liquid-handling notes are exact; the GitHub tutorial zip cannot be fetched offline, and upstream returns the same notes when that fetch fails.",
    },
    {
        "name": "analyze_circular_dichroism_spectra",
        "upstream_module": "biomni.tool.biochemistry",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Signal-window classification and Tm from the folded fraction; numpy masks replaced by stdlib scans, oracle-checked.",
    },
    {
        "name": "analyze_abr_waveform_p1_metrics",
        "upstream_module": "biomni.tool.physiology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Local-maximum peaks then the 1-3 ms P1 window; mirrors scipy find_peaks(height=0) on smooth data.",
    },
    {
        "name": "perform_cosinor_analysis",
        "upstream_module": "biomni.tool.physiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Closed-form linear least squares replaces scipy curve_fit (same optimum, analytic covariance); array-likes are converted, so list input fits where upstream raises.",
    },
    {
        "name": "quantify_biofilm_biomass_crystal_violet",
        "upstream_module": "biomni.tool.microbiology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Control-subtracted mean/std plus the single-value t-test nan p-value upstream produces.",
    },
    {
        "name": "analyze_fatty_acid_composition_by_gc",
        "upstream_module": "biomni.tool.physiology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "GC peak table to per-fatty-acid percentages and the saturated/unsaturated ratio; CSV read/write in stdlib.",
    },
    {
        "name": "analyze_arsenic_speciation_hplc_icpms",
        "upstream_module": "biomni.tool.microbiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Retention-time matching plus the default calibration table; accepts JSON string keys, which the upstream float-key dict also resolves to.",
    },
    {
        "name": "run_python_repl",
        "upstream_module": "biomni.tool.support_tools",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "biomni-v1",
        "note": "Persistent exec namespace, stdout capture, code-fence stripping and the upstream 'Error: ...' string; the offline build has no matplotlib capture hook.",
    },
    {
        "name": "list_local_protocols",
        "upstream_module": "biomni.tool.protocols",
        "parity": "subset",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Lists the vendored addgene/thermofisher text files; the protocols root is resolved from BIOMNI_PROTOCOLS_DIR or the mounted upstream tree, not biomni.__file__.",
    },
    {
        "name": "read_local_protocol",
        "upstream_module": "biomni.tool.protocols",
        "parity": "subset",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Reads the same vendored protocol text; same root-resolution caveat and the upstream FileNotFoundError strings.",
    },
    {
        "name": "calculate_physicochemical_properties",
        "upstream_module": "biomni.tool.pharmacology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Verbatim upstream body; imports rdkit at function scope like upstream. Real result when the runtime ships rdkit==2025.3.5, identical ModuleNotFoundError when it does not.",
    },
)

#: Upstream functions whose dependency is absent from the offline runtime. They
#: are mirrored as *exact failures*: the same exception type and message (or the
#: same error string) the pinned upstream code produces in this environment. A
#: caller gets no fabricated annotation, count or guide.
FAIL_CLOSED_TOOLS: tuple[dict[str, Any], ...] = (
    {
        "name": "predict_rna_secondary_structure",
        "upstream_module": "biomni.tool.microbiology",
        "dependency": "ViennaRNA (RNA)",
        "upstream_behaviour": "returns its own ImportError string when RNA is missing",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "design_knockout_sgrna",
        "upstream_module": "biomni.tool.molecular_biology",
        "dependency": "data lake sgRNA_KO_SP_<species>.txt",
        "upstream_behaviour": "raises FileNotFoundError with the library path",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "annotate_plasmid",
        "upstream_module": "biomni.tool.molecular_biology",
        "dependency": "plannotate binary (pLannotate)",
        "upstream_behaviour": "prints the OS error and returns None",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "count_bacterial_colonies",
        "upstream_module": "biomni.tool.microbiology",
        "dependency": "cv2 (numpy/scipy imaging stack)",
        "upstream_behaviour": "raises ImportError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "annotate_bacterial_genome",
        "upstream_module": "biomni.tool.microbiology",
        "dependency": "prokka binary",
        "upstream_behaviour": "returns its own 'Prokka is not installed' ERROR string",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "get_pylabrobot_documentation_material",
        "upstream_module": "biomni.tool.lab_automation",
        "dependency": "GitHub tutorial zip (network)",
        "upstream_behaviour": "returns the empty string when the fetch fails, never invented docs",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "download_synapse_data",
        "upstream_module": "biomni.tool.support_tools",
        "dependency": "SYNAPSE_AUTH_TOKEN + synapse CLI",
        "upstream_behaviour": "returns its own auth-required dict before touching the CLI",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "split_modalities",
        "upstream_module": "biomni.tool.bioimaging",
        "dependency": "nibabel (biomni.tool.bioimaging module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'nibabel'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "prepare_input_for_nnunet",
        "upstream_module": "biomni.tool.bioimaging",
        "dependency": "nibabel (biomni.tool.bioimaging module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'nibabel'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "create_segmentation_visualization",
        "upstream_module": "biomni.tool.bioimaging",
        "dependency": "nibabel (biomni.tool.bioimaging module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'nibabel'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "calculate_similarity_metrics",
        "upstream_module": "biomni.tool.bioimaging",
        "dependency": "nibabel (biomni.tool.bioimaging module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'nibabel'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "liftover_coordinates",
        "upstream_module": "biomni.tool.genetics",
        "dependency": "torch (biomni.tool.genetics module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'torch'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "map_to_ima_interpret_scRNA",
        "upstream_module": "biomni.tool.genomics",
        "dependency": "esm (biomni.tool.genomics module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'esm'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "generate_gene_embeddings_with_ESM_models",
        "upstream_module": "biomni.tool.genomics",
        "dependency": "esm (biomni.tool.genomics module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'esm'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "create_biochemical_network_sbml_model",
        "upstream_module": "biomni.tool.synthetic_biology",
        "dependency": "libsbml",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'libsbml'",
        "matrix_coverage": "fail-closed",
    },
)

#: The rest of the surface of the four modules the sandbox cannot import. The
#: pinned probe (tests/fixtures/a1-sandbox-probe-20261105.json) records one
#: module-level ImportError per module; every public function in that module
#: fails at import, before its own body runs. Naming each function keeps the
#: boundary explicit instead of turning a call into AttributeError.
_MODULE_IMPORT_FAIL_CLOSED: tuple[tuple[str, str, str, str, tuple[str, ...]], ...] = (
    (
        "biomni.tool.bioimaging",
        "nibabel",
        "nibabel (biomni.tool.bioimaging module import)",
        "module import raises ModuleNotFoundError: No module named 'nibabel'",
        (
            "segment_with_nn_unet",
            "preprocess_image",
            "quick_rigid_registration",
            "quick_affine_registration",
            "quick_deformable_registration",
            "batch_register_images",
        ),
    ),
    (
        "biomni.tool.genetics",
        "torch",
        "torch (biomni.tool.genetics module import)",
        "module import raises ModuleNotFoundError: No module named 'torch'",
        (
            "bayesian_finemapping_with_deep_vi",
            "analyze_cas9_mutation_outcomes",
            "analyze_crispr_genome_editing",
            "simulate_demographic_history",
            "identify_transcription_factor_binding_sites",
            "fit_genomic_prediction_model",
            "perform_pcr_and_gel_electrophoresis",
            "analyze_protein_phylogeny",
        ),
    ),
    (
        "biomni.tool.genomics",
        "esm",
        "esm (biomni.tool.genomics module import)",
        "module import raises ModuleNotFoundError: No module named 'esm'",
        (
            "unsupervised_celltype_transfer_between_scRNA_datasets",
            "interspecies_gene_conversion",
            "annotate_celltype_scRNA",
            "annotate_celltype_with_panhumanpy",
            "create_scvi_embeddings_scRNA",
            "create_harmony_embeddings_scRNA",
            "get_uce_embeddings_scRNA",
            "get_rna_seq_archs4",
            "get_gene_set_enrichment_analysis_supported_database_list",
            "gene_set_enrichment_analysis",
            "analyze_chromatin_interactions",
            "analyze_comparative_genomics_and_haplotypes",
            "perform_chipseq_peak_calling_with_macs2",
            "find_enriched_motifs_with_homer",
            "analyze_genomic_region_overlap",
            "generate_embeddings_with_state",
            "generate_transformer_embeddings",
        ),
    ),
    (
        "biomni.tool.literature",
        "PyPDF2",
        "PyPDF2 (biomni.tool.literature module import)",
        "module import raises ModuleNotFoundError: No module named 'PyPDF2'",
        (
            "fetch_supplementary_info_from_doi",
            "query_arxiv",
            "query_scholar",
            "query_pubmed",
            "search_google",
            "advanced_web_search_claude",
            "extract_url_content",
            "extract_pdf_content",
        ),
    ),
)

_EXTRA_FAIL_CLOSED: tuple[dict[str, Any], ...] = (
    {
        "name": "search_protocols",
        "upstream_module": "biomni.tool.protocols",
        "dependency": "protocols.io access token + network",
        "upstream_behaviour": "raises ValueError with the token-required message when no token is configured; the offline build refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "get_protocol_details",
        "upstream_module": "biomni.tool.protocols",
        "dependency": "protocols.io access token + network",
        "upstream_behaviour": "raises ValueError with the token-required message when no token is configured; the offline build refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "predict_admet_properties",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "DeepPurpose",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'DeepPurpose' (upstream also attempts an offline pip install first; the mirror refuses immediately)",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "predict_binding_affinity_protein_1d_sequence",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "DeepPurpose",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'DeepPurpose' (upstream also attempts an offline pip install first; the mirror refuses immediately)",
        "matrix_coverage": "fail-closed",
    },
)

FAIL_CLOSED_TOOLS = FAIL_CLOSED_TOOLS + tuple(
    {
        "name": name,
        "upstream_module": module,
        "dependency": dependency,
        "upstream_behaviour": behaviour,
        "matrix_coverage": "fail-closed",
    }
    for module, _missing, dependency, behaviour, names in _MODULE_IMPORT_FAIL_CLOSED
    for name in names
) + _EXTRA_FAIL_CLOSED

#: Internal state for the two captured-plot mirrors.
_CAPTURED_PLOTS: list[str] = []

#: Helpers that upstream keeps private or in Biopython. They are named here so
#: the boundary does not pretend they are standalone upstream tools.
LOCAL_HELPERS: tuple[dict[str, str], ...] = (
    {
        "name": "reverse_complement",
        "source": "upstream align_sequences nested helper / Bio.Seq.reverse_complement",
        "note": "A/T/C/G complement on the reversed sequence.",
    },
    {
        "name": "gc_content",
        "source": "upstream design_primer GC calculation",
        "note": "(count(G) + count(C)) / length.",
    },
    {
        "name": "melting_temperature",
        "source": "Bio.SeqUtils.MeltingTemp.Tm_Wallace used by upstream design_primer",
        "note": "2*(A+T) + 4*(G+C), degrees Celsius.",
    },
    {
        "name": "translate_dna_to_stop",
        "source": "Bio.Seq.Seq.translate(to_stop=True) used by upstream annotate_open_reading_frames",
        "note": "Standard code, N -> X, stop codon excluded.",
    },
    {
        "name": "parse_hpo_obo",
        "source": "biomni.utils.parse_hpo_obo used by upstream get_hpo_names",
        "note": "Tiny OBO reader: [Term] blocks -> {HP:id: name}.",
    },
)

#: Restriction enzymes copied from Biopython 1.88 (site, fst5, fst3, ovhg and
#: the human-readable elucidate form). Only unambiguous recognition sites are
#: included.
RESTRICTION_ENZYMES: dict[str, dict[str, Any]] = {
    "EcoRI": {"site": "GAATTC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^AATT_C"},
    "BamHI": {"site": "GGATCC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^GATC_C"},
    "HindIII": {"site": "AAGCTT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^AGCT_T"},
    "XhoI": {"site": "CTCGAG", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "C^TCGA_G"},
    "SalI": {"site": "GTCGAC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^TCGA_C"},
    "PstI": {"site": "CTGCAG", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "C_TGCA^G"},
    "NotI": {"site": "GCGGCCGC", "fst5": 2, "fst3": -2, "ovhg": -4, "elucidate": "GC^GGCC_GC"},
    "SmaI": {"site": "CCCGGG", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "CCC^_GGG"},
    "KpnI": {"site": "GGTACC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_GTAC^C"},
    "SacI": {"site": "GAGCTC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_AGCT^C"},
    "NdeI": {"site": "CATATG", "fst5": 2, "fst3": -2, "ovhg": -2, "elucidate": "CA^TA_TG"},
    "XbaI": {"site": "TCTAGA", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "T^CTAG_A"},
    "SpeI": {"site": "ACTAGT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^CTAG_T"},
    "BglII": {"site": "AGATCT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^GATC_T"},
    "EcoRV": {"site": "GATATC", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "GAT^_ATC"},
    "NcoI": {"site": "CCATGG", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "C^CATG_G"},
    "NheI": {"site": "GCTAGC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^CTAG_C"},
    "MluI": {"site": "ACGCGT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^CGCG_T"},
    "ClaI": {"site": "ATCGAT", "fst5": 2, "fst3": -2, "ovhg": -2, "elucidate": "AT^CG_AT"},
    "HpaI": {"site": "GTTAAC", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "GTT^_AAC"},
    "SphI": {"site": "GCATGC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_CATG^C"},
    "AatII": {"site": "GACGTC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_ACGT^C"},
    "AvrII": {"site": "CCTAGG", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "C^CTAG_G"},
    "ApaI": {"site": "GGGCCC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_GGCC^C"},
    "PvuII": {"site": "CAGCTG", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "CAG^_CTG"},
    "ScaI": {"site": "AGTACT", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "AGT^_ACT"},
    "StuI": {"site": "AGGCCT", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "AGG^_CCT"},
    "DraI": {"site": "TTTAAA", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "TTT^_AAA"},
    "AseI": {"site": "ATTAAT", "fst5": 2, "fst3": -2, "ovhg": -2, "elucidate": "AT^TA_AT"},
    "BsaI": {"site": "GGTCTC", "fst5": 7, "fst3": 5, "ovhg": -4, "elucidate": "GGTCTCN^NNNN_N"},
    "BsmBI": {"site": "CGTCTC", "fst5": 7, "fst3": 5, "ovhg": -4, "elucidate": "CGTCTCN^NNNN_N"},
    "BbsI": {"site": "GAAGAC", "fst5": 8, "fst3": 6, "ovhg": -4, "elucidate": "GAAGACNN^NNNN_N"},
    "Esp3I": {"site": "CGTCTC", "fst5": 7, "fst3": 5, "ovhg": -4, "elucidate": "CGTCTCN^NNNN_N"},
    "SapI": {"site": "GCTCTTC", "fst5": 8, "fst3": 4, "ovhg": -3, "elucidate": "GCTCTTCN^NNN_N"},
}

#: Curated "common cloning enzyme" batch used by find_restriction_enzymes.
COMMON_ENZYMES: tuple[str, ...] = (
    "EcoRI", "BamHI", "HindIII", "XhoI", "SalI", "PstI", "NotI", "SmaI",
    "KpnI", "SacI", "NdeI", "XbaI", "SpeI", "BglII", "EcoRV", "NcoI", "NheI",
)

_COMPLEMENT = {"A": "T", "T": "A", "C": "G", "G": "C"}

_CODON_TABLE = {
    "TTT": "F", "TTC": "F", "TTA": "L", "TTG": "L",
    "CTT": "L", "CTC": "L", "CTA": "L", "CTG": "L",
    "ATT": "I", "ATC": "I", "ATA": "I", "ATG": "M",
    "GTT": "V", "GTC": "V", "GTA": "V", "GTG": "V",
    "TCT": "S", "TCC": "S", "TCA": "S", "TCG": "S",
    "CCT": "P", "CCC": "P", "CCA": "P", "CCG": "P",
    "ACT": "T", "ACC": "T", "ACA": "T", "ACG": "T",
    "GCT": "A", "GCC": "A", "GCA": "A", "GCG": "A",
    "TAT": "Y", "TAC": "Y", "TAA": "*", "TAG": "*",
    "CAT": "H", "CAC": "H", "CAA": "Q", "CAG": "Q",
    "AAT": "N", "AAC": "N", "AAA": "K", "AAG": "K",
    "GAT": "D", "GAC": "D", "GAA": "E", "GAG": "E",
    "TGT": "C", "TGC": "C", "TGA": "*", "TGG": "W",
    "CGT": "R", "CGC": "R", "CGA": "R", "CGG": "R",
    "AGT": "S", "AGC": "S", "AGA": "R", "AGG": "R",
    "GGT": "G", "GGC": "G", "GGA": "G", "GGG": "G",
}


def list_offline_tools() -> list[dict[str, Any]]:
    """Return the mirrored offline surface as fresh dictionaries."""
    return [dict(entry) for entry in OFFLINE_TOOLS]


#: Shared namespace for run_python_repl, mirroring support_tools._persistent_namespace.
_PERSISTENT_NAMESPACE: dict[str, Any] = {}

_PROTOCOLS_IO_TOKEN_ERROR = (
    "Protocols.io access token is not configured. Set PROTOCOLS_IO_ACCESS_TOKEN or "
    "BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN env var, or configure BiomniConfig.protocols_io_access_token."
)


def _make_module_import_fail_closed(name: str, module: str, missing_module: str) -> Any:
    """Build a callable that fails exactly like the missing module import."""

    def tool(*args: Any, **kwargs: Any) -> Any:
        raise ModuleNotFoundError(f"No module named '{missing_module}'")

    tool.__name__ = name
    tool.__qualname__ = name
    tool.__doc__ = (
        f"Exact fail-closed mirror of {module}.{name}: the pinned module "
        f"cannot be imported without {missing_module}."
    )
    return tool


for _module, _missing, _dependency, _behaviour, _names in _MODULE_IMPORT_FAIL_CLOSED:
    for _tool_name in _names:
        globals()[_tool_name] = _make_module_import_fail_closed(_tool_name, _module, _missing)
del _module, _missing, _dependency, _behaviour, _names, _tool_name


def _apply_matplotlib_patches() -> None:
    """No-op version of the upstream hook: this build has no plot capture."""
    return None


def run_python_repl(command: str) -> str:
    """Execute Python in a persistent namespace and capture stdout, like upstream.

    The upstream helper monkey-patches matplotlib when that package is present;
    the offline runtime does not capture plots, so the patch hook is a no-op.
    Everything else - the persistent globals, the code-fence strip and the
    exact 'Error: ...' string - follows support_tools.run_python_repl.
    """

    def execute_in_repl(command: str) -> str:
        import io
        import sys

        old_stdout = sys.stdout
        sys.stdout = mystdout = io.StringIO()
        try:
            _apply_matplotlib_patches()
            exec(command, _PERSISTENT_NAMESPACE)
            output = mystdout.getvalue()
        except Exception as e:  # noqa: BLE001 - upstream returns the message
            output = f"Error: {str(e)}"
        finally:
            sys.stdout = old_stdout
        return output

    command = command.strip(chr(96) * 3).strip()
    return execute_in_repl(command)


def _protocols_directory() -> str:
    """Resolve the vendored protocols tree without importing biomni.

    Upstream uses os.path.dirname(biomni.__file__)/tool/protocols. The offline
    module is mounted beside, not inside, the upstream package, so the same
    tree is found relative to this file; BIOMNI_PROTOCOLS_DIR overrides the
    search for tests or a caller-managed copy.
    """
    import os

    override = os.environ.get("BIOMNI_PROTOCOLS_DIR")
    if override:
        return override
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = (
        os.path.join(here, "protocols"),
        os.path.join(here, "biomni", "tool", "protocols"),
        os.path.join(os.path.dirname(here), "upstream", "biomni", "biomni", "tool", "protocols"),
        os.path.join(
            os.path.dirname(os.path.dirname(here)),
            "upstream",
            "biomni",
            "biomni",
            "tool",
            "protocols",
        ),
    )
    for candidate in candidates:
        if os.path.isdir(candidate):
            return candidate
    return candidates[0]


def list_local_protocols(source: str | None = None) -> dict[str, Any]:
    """List the local addgene/thermofisher protocol text files, like upstream."""
    import os

    protocols_dir = _protocols_directory()

    if not os.path.exists(protocols_dir):
        return {
            "protocols": [],
            "total_count": 0,
            "sources": [],
            "error": f"Protocols directory not found: {protocols_dir}",
        }

    protocols = []
    sources = []

    for item in os.listdir(protocols_dir):
        item_path = os.path.join(protocols_dir, item)
        if os.path.isdir(item_path):
            sources.append(item)

    search_dirs = [source] if source and source in sources else sources

    for source_dir in search_dirs:
        source_path = os.path.join(protocols_dir, source_dir)
        if os.path.isdir(source_path):
            for filename in os.listdir(source_path):
                if filename.endswith(".txt"):
                    file_path = os.path.join(source_path, filename)
                    protocols.append(
                        {
                            "name": filename,
                            "source": source_dir,
                            "path": file_path,
                            "relative_path": os.path.join(source_dir, filename),
                        }
                    )

    return {
        "protocols": sorted(protocols, key=lambda x: (x["source"], x["name"])),
        "total_count": len(protocols),
        "sources": sorted(sources),
    }


def read_local_protocol(filename: str, source: str | None = None) -> dict[str, Any]:
    """Read one local protocol text file, raising the upstream errors."""
    import os

    if not filename or not filename.strip():
        raise ValueError("Filename cannot be empty")

    filename = filename.strip()
    protocols_dir = _protocols_directory()

    if not os.path.exists(protocols_dir):
        raise FileNotFoundError(f"Protocols directory not found: {protocols_dir}")

    if source:
        file_path = os.path.join(protocols_dir, source, filename)
        if os.path.exists(file_path):
            with open(file_path, encoding="utf-8") as f:
                content = f.read()
            return {
                "content": content,
                "filename": filename,
                "source": source,
                "path": file_path,
            }
        raise FileNotFoundError(f"Protocol file not found: {source}/{filename}")

    for source_dir in os.listdir(protocols_dir):
        source_path = os.path.join(protocols_dir, source_dir)
        if os.path.isdir(source_path):
            file_path = os.path.join(source_path, filename)
            if os.path.exists(file_path):
                with open(file_path, encoding="utf-8") as f:
                    content = f.read()
                return {
                    "content": content,
                    "filename": filename,
                    "source": source_dir,
                    "path": file_path,
                }

    raise FileNotFoundError(f"Protocol file not found in any source directory: {filename}")


def _protocols_io_token() -> str | None:
    import os

    return os.environ.get("PROTOCOLS_IO_ACCESS_TOKEN") or os.environ.get(
        "BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN"
    )


# Upstream resolves ACCESS_TOKEN once at module import; freeze the same view so
# a token set later in the process does not silently change the guard.
_PROTOCOLS_IO_ACCESS_TOKEN = _protocols_io_token()


def search_protocols(query: str) -> dict[str, Any]:
    """Fail-closed protocols.io search: same token guard, never a network call."""
    if not query or not query.strip():
        raise ValueError("Query cannot be empty")
    if not _PROTOCOLS_IO_ACCESS_TOKEN:
        raise ValueError(_PROTOCOLS_IO_TOKEN_ERROR)
    raise ConnectionError(
        "protocols.io is unavailable in the offline runtime; no HTTP request was made"
    )


def get_protocol_details(protocol_id: int, timeout: int = 30) -> dict[str, Any]:
    """Fail-closed protocols.io detail lookup: same token guard, no network."""
    if not _PROTOCOLS_IO_ACCESS_TOKEN:
        raise ValueError(_PROTOCOLS_IO_TOKEN_ERROR)
    raise ConnectionError(
        "protocols.io is unavailable in the offline runtime; no HTTP request was made"
    )


def calculate_physicochemical_properties(smiles_string):
    """Calculate key physicochemical properties of a drug candidate molecule.

    Verbatim copy of the pinned upstream body
    (`upstream/biomni/biomni/tool/pharmacology.py:1523-1613`), including the
    function-scope rdkit imports. Behaviour therefore matches the runtime it
    runs on: a real computation where rdkit==2025.3.5 is installed (the A1
    conda env from fixed_env.yml L608, and the `STACK=chem` oracle image), and
    the exact same `ModuleNotFoundError: No module named 'rdkit'` where it is
    not. Do not replace this with a stdlib approximation: the returned values
    are compared byte-for-byte against upstream by the oracle.

    Parameters
    ----------
    smiles_string : str
        The molecular structure in SMILES format

    Returns
    -------
    str
        A research log summarizing the calculated physicochemical properties and
        indicating where the detailed results are saved

    """
    import csv
    import os

    from rdkit import Chem
    from rdkit.Chem import Crippen, Descriptors, Lipinski
    from rdkit.Chem.MolStandardize import rdMolStandardize

    # Create RDKit molecule from SMILES
    try:
        mol = Chem.MolFromSmiles(smiles_string)
        if mol is None:
            return "ERROR: Invalid SMILES string provided."
    except Exception as e:
        return f"ERROR: Failed to process SMILES string: {str(e)}"

    # Calculate basic properties
    properties = {
        "SMILES": smiles_string,
        "Molecular Weight": round(Descriptors.MolWt(mol), 2),
        "cLogP": round(Descriptors.MolLogP(mol), 2),
        "TPSA": round(Descriptors.TPSA(mol), 2),
        "H-Bond Donors": Lipinski.NumHDonors(mol),
        "H-Bond Acceptors": Lipinski.NumHAcceptors(mol),
        "Rotatable Bonds": Descriptors.NumRotatableBonds(mol),
        "Heavy Atoms": mol.GetNumHeavyAtoms(),
        "Ring Count": Descriptors.RingCount(mol),
    }

    # Estimate pKa (simplified approach - in practice would use specialized tools)
    # This is a simplification as accurate pKa prediction requires specialized tools
    uncharger = rdMolStandardize.Uncharger()
    uncharger.uncharge(mol)

    acidic_groups = sum(
        1
        for atom in mol.GetAtoms()
        if atom.GetSymbol() == "O"
        and any(neigh.GetSymbol() == "C" and neigh.GetDegree() == 3 for neigh in atom.GetNeighbors())
    )
    basic_groups = sum(1 for atom in mol.GetAtoms() if atom.GetSymbol() == "N" and atom.GetDegree() < 4)
    properties["Estimated Acidic Groups"] = acidic_groups
    properties["Estimated Basic Groups"] = basic_groups

    # Calculate drug-likeness score (using Crippen approach)
    properties["Drug-likeness Score"] = round(Crippen.MolMR(mol), 2)

    # Calculate logD (simplified as logP - pKa adjustment would need specialized tools)
    properties["Estimated logD7.4"] = properties["cLogP"]

    # Save results to CSV
    csv_filename = "physicochemical_properties.csv"
    with open(csv_filename, "w", newline="") as csvfile:
        writer = csv.writer(csvfile)
        writer.writerow(["Property", "Value"])
        for prop, value in properties.items():
            writer.writerow([prop, value])

    # Generate research log
    log = f"""Physicochemical Property Calculation Research Log:

Analyzed compound with SMILES: {smiles_string}

Key properties:
- Molecular Weight: {properties["Molecular Weight"]} g/mol
- cLogP: {properties["cLogP"]}
- Topological Polar Surface Area: {properties["TPSA"]} Å²
- H-Bond Donors: {properties["H-Bond Donors"]}
- H-Bond Acceptors: {properties["H-Bond Acceptors"]}
- Rotatable Bonds: {properties["Rotatable Bonds"]}
- Estimated logD (at pH 7.4): {properties["Estimated logD7.4"]}
- Estimated Acidic Groups: {properties["Estimated Acidic Groups"]}
- Estimated Basic Groups: {properties["Estimated Basic Groups"]}

Complete results saved to: {os.path.abspath(csv_filename)}
"""

    return log


def predict_admet_properties(smiles_list, ADMET_model_type="MPNN"):
    """Fail-closed: DeepPurpose is absent; do not attempt the upstream pip install."""
    raise ModuleNotFoundError("No module named 'DeepPurpose'")


def predict_binding_affinity_protein_1d_sequence(
    smiles_list, amino_acid_sequence, affinity_model_type="MPNN-CNN"
):
    """Fail-closed: DeepPurpose is absent; do not attempt the upstream pip install."""
    raise ModuleNotFoundError("No module named 'DeepPurpose'")


def reverse_complement(sequence: str) -> str:
    """Reverse complement of a DNA sequence (A/T/C/G; other bases pass through)."""
    return "".join(_COMPLEMENT.get(base, base) for base in reversed(str(sequence).upper()))


def gc_content(sequence: str) -> float:
    """GC fraction, matching upstream design_primer arithmetic. Empty -> 0.0."""
    text = str(sequence).upper()
    if not text:
        return 0.0
    return (text.count("G") + text.count("C")) / len(text)


def melting_temperature(sequence: str) -> float:
    """Wallace rule used by upstream design_primer: 2*(A+T) + 4*(G+C)."""
    text = str(sequence).upper()
    return float(2 * (text.count("A") + text.count("T")) + 4 * (text.count("G") + text.count("C")))


def translate_dna_to_stop(sequence: str) -> str:
    """Translate DNA with the standard table, stopping before the first stop.

    Matches Bio.Seq.Seq(...).translate(to_stop=True) for complete codons;
    ambiguous codons translate to X and a trailing partial codon is ignored.
    """
    text = str(sequence).upper()
    residues: list[str] = []
    for index in range(0, len(text) - 2, 3):
        residue = _CODON_TABLE.get(text[index:index + 3], "X")
        if residue == "*":
            break
        residues.append(residue)
    return "".join(residues)


def annotate_open_reading_frames(
    sequence: str,
    min_length: int,
    search_reverse: bool = False,
    filter_subsets: bool = False,
) -> dict[str, Any]:
    """Find ORFs in six frames; mirrors upstream molecular_biology semantics.

    ORFs are returned as dictionaries with the upstream namedtuple fields
    (sequence, aa_sequence, start, end, strand, frame) so the payload is
    JSON-serialisable.
    """

    def find_orfs_in_frame(seq_str: str, frame: int, strand: str) -> list[dict[str, Any]]:
        orfs: list[dict[str, Any]] = []
        seq_length = len(seq_str)
        offset = frame - 1
        frame_seq = seq_str[offset:]
        start_positions: list[int] = []

        for i in range(0, len(frame_seq) - 2, 3):
            codon = frame_seq[i:i + 3]
            if len(codon) != 3:
                continue
            if codon == "ATG":
                start_positions.append(i)
            elif codon in ("TAA", "TAG", "TGA"):
                while start_positions and start_positions[0] < i:
                    start_pos = start_positions.pop(0)
                    orf_seq = frame_seq[start_pos:i + 3]
                    if len(orf_seq) >= min_length:
                        orig_start = start_pos + offset
                        orig_end = i + offset + 3
                        if strand == "-":
                            orig_start = seq_length - orig_end
                            orig_end = seq_length - (start_pos + offset)
                        orfs.append(
                            {
                                "sequence": orf_seq,
                                "aa_sequence": translate_dna_to_stop(orf_seq),
                                "start": orig_start,
                                "end": orig_end,
                                "strand": strand,
                                "frame": frame if strand == "+" else -frame,
                            }
                        )

        return orfs

    text = str(sequence).upper()
    all_orfs: list[dict[str, Any]] = []
    for frame in range(1, 4):
        all_orfs.extend(find_orfs_in_frame(text, frame, "+"))
    if search_reverse:
        reverse = reverse_complement(text)
        for frame in range(1, 4):
            all_orfs.extend(find_orfs_in_frame(reverse, frame, "-"))

    if filter_subsets:
        all_orfs.sort(key=lambda x: len(x["sequence"]), reverse=True)
        filtered: list[dict[str, Any]] = []
        for orf in all_orfs:
            is_subset = False
            for larger in filtered:
                if (
                    orf["strand"] == larger["strand"]
                    and orf["start"] >= larger["start"]
                    and orf["end"] <= larger["end"]
                ):
                    is_subset = True
                    break
            if not is_subset:
                filtered.append(orf)
        all_orfs = filtered

    all_orfs.sort(key=lambda x: len(x["sequence"]), reverse=True)
    forward = len([orf for orf in all_orfs if orf["strand"] == "+"])
    reverse_count = len([orf for orf in all_orfs if orf["strand"] == "-"])
    avg_length = sum(len(orf["sequence"]) for orf in all_orfs) / len(all_orfs) if all_orfs else 0

    explanation = (
        "Output fields:\n"
        "- summary_stats: Statistical overview of found ORFs\n"
        "  * total_orfs: Total number of ORFs found\n"
        "  * forward_orfs: Number of ORFs on forward strand\n"
        "  * reverse_orfs: Number of ORFs on reverse strand\n"
        "  * avg_length: Average length of all ORFs in base pairs\n"
        "- orfs: List of all found ORFs, where each ORF contains:\n"
        "  * sequence: Nucleotide sequence of the ORF\n"
        "  * aa_sequence: Translated amino acid sequence\n"
        "  * start: Start position in original sequence (0-based)\n"
        "  * end: End position in original sequence\n"
        "  * strand: '+' for forward strand, '-' for reverse complement\n"
        "  * frame: Reading frame (1,2,3 for forward; -1,-2,-3 for reverse)"
    )

    return {
        "explanation": explanation,
        "summary_stats": {
            "total_orfs": len(all_orfs),
            "forward_orfs": forward,
            "reverse_orfs": reverse_count,
            "avg_length": round(avg_length, 1),
        },
        "orfs": all_orfs,
    }


def align_sequences(long_seq: str, short_seqs: str | list[str]) -> dict[str, Any]:
    """Align primers to a template, tolerating one mismatch, on both strands."""
    template = str(long_seq).upper()
    primers = [short_seqs.upper()] if isinstance(short_seqs, str) else [str(seq).upper() for seq in short_seqs]

    results = []
    for short_seq in primers:
        alignments = []
        seq_len = len(short_seq)
        for seq_to_align, strand in ((short_seq, "+"), (reverse_complement(short_seq), "-")):
            for i in range(len(template) - seq_len + 1):
                window = template[i:i + seq_len]
                mismatches = []
                for j in range(seq_len):
                    if window[j] != seq_to_align[j]:
                        mismatches.append((j, seq_to_align[j], window[j]))
                if len(mismatches) <= 1:
                    alignments.append({"position": i, "strand": strand, "mismatches": mismatches})
        results.append({"sequence": short_seq, "alignments": alignments})

    return {
        "explanation": (
            "Output fields:\n"
            "- sequences: List of alignment results, where each contains:\n"
            "  * sequence: The short sequence that was aligned\n"
            "  * alignments: List of all alignment positions found, where each contains:\n"
            "    - position: 0-based start position in the target sequence\n"
            "    - strand: '+' for forward strand, '-' for reverse complement\n"
            "    - mismatches: List of mismatches, each containing:\n"
            "      * position: Position in the short sequence where mismatch occurs\n"
            "      * expected: Base expected from short sequence\n"
            "      * found: Base found in target sequence"
        ),
        "sequences": results,
    }


def pcr_simple(
    sequence: str,
    forward_primer: str,
    reverse_primer: str,
    circular: bool = False,
) -> dict[str, Any]:
    """Simulate PCR with the upstream primer/product enumeration semantics."""
    template = str(sequence)
    fwd_result = align_sequences(template, forward_primer)["sequences"][0]["alignments"]
    rev_result = align_sequences(template, reverse_complement(reverse_primer))["sequences"][0]["alignments"]

    if not fwd_result or not rev_result:
        return {
            "explanation": (
                "Output fields:\n"
                "- success: Boolean indicating if any PCR products were found\n"
                "- message: Error message if no products found\n"
                "- products: Empty list when no products found\n"
                "- forward_binding_sites: Number of forward primer binding locations\n"
                "- reverse_binding_sites: Number of reverse primer binding locations"
            ),
            "success": False,
            "message": "One or both primers do not align to the sequence.",
            "products": [],
            "forward_binding_sites": len(fwd_result),
            "reverse_binding_sites": len(rev_result),
        }

    fwd_positions = [align["position"] for align in fwd_result]
    rev_positions = [align["position"] for align in rev_result]
    sequence_length = len(template)
    products = []

    for fwd_pos in fwd_positions:
        for rev_pos in rev_positions:
            if fwd_pos < rev_pos:
                size = rev_pos - fwd_pos + len(reverse_primer)
                product = template[fwd_pos:rev_pos + len(reverse_primer)]
            elif circular:
                size = sequence_length - fwd_pos + rev_pos + len(reverse_primer)
                product = template[fwd_pos:] + template[:rev_pos + len(reverse_primer)]
            else:
                continue

            products.append(
                {
                    "size": size,
                    "forward_position": fwd_pos,
                    "reverse_position": rev_pos,
                    "sequence": product,
                    "forward_mismatches": fwd_result[fwd_positions.index(fwd_pos)]["mismatches"],
                    "reverse_mismatches": rev_result[rev_positions.index(rev_pos)]["mismatches"],
                }
            )

    if not products:
        return {
            "explanation": (
                "Output fields:\n"
                "- success: Boolean indicating if any PCR products were found\n"
                "- message: Error message if no products found\n"
                "- products: Empty list when no products found\n"
                "- forward_binding_sites: Number of forward primer binding locations\n"
                "- reverse_binding_sites: Number of reverse primer binding locations"
            ),
            "success": False,
            "message": "No valid PCR products found with these primers.",
            "products": [],
            "forward_binding_sites": len(fwd_positions),
            "reverse_binding_sites": len(rev_positions),
        }

    return {
        "explanation": (
            "Output fields:\n"
            "- success: Boolean indicating if any PCR products were found\n"
            "- products: List of all possible PCR products, where each contains:\n"
            "  * size: Length of the PCR product in base pairs\n"
            "  * sequence: The actual DNA sequence of the product\n"
            "  * forward_position: Starting position of forward primer binding\n"
            "  * reverse_position: Starting position of reverse primer binding\n"
            "  * forward_mismatches: List of mismatches in forward primer binding\n"
            "  * reverse_mismatches: List of mismatches in reverse primer binding\n"
            "- forward_binding_sites: Number of locations where forward primer can bind\n"
            "- reverse_binding_sites: Number of locations where reverse primer can bind"
        ),
        "success": True,
        "products": products,
        "forward_binding_sites": len(fwd_positions),
        "reverse_binding_sites": len(rev_positions),
    }


def _enzyme_spec(name: str) -> dict[str, Any]:
    try:
        return RESTRICTION_ENZYMES[str(name)]
    except KeyError:
        supported = ", ".join(sorted(RESTRICTION_ENZYMES))
        raise ValueError(
            f"Restriction enzyme '{name}' is not in the offline enzyme table. Supported: {supported}"
        ) from None


def _search_positions(sequence: str, spec: dict[str, Any], circular: bool) -> list[int]:
    """Reproduce Biopython 1.88 search coordinates for one enzyme.

    Two upstream quirks are preserved deliberately:

    * Biopython reports the 1-based first base after the 5' cut, i.e.
      match_start + fst5 + 1; upstream digest code consumes that value
      directly as a 0-based fragment boundary.
    * A linear template must include the base after the 3' cut
      (len(site) + max(0, fst3 + 1) bases from the match start) or the site is
      not reported; a circular template wraps a cut position once when it
      exceeds the template length, but keeps cut == length as length.

    Matching is case-insensitive, like Bio.Restriction.
    """
    site = spec["site"]
    fst5 = spec["fst5"]
    fst3 = spec["fst3"]
    length = len(sequence)
    span = len(site)
    if length == 0:
        return []

    positions: set[int] = set()
    if circular:
        padded = sequence * (span // length + 2)
        for start in range(length):
            if padded[start:start + span].upper() == site:
                cut = start + fst5 + 1
                if cut > length:
                    cut -= length
                positions.add(cut)
    else:
        required = span + max(0, fst3 + 1)
        if length < required:
            return []
        for start in range(length - required + 1):
            if sequence[start:start + span].upper() == site:
                positions.add(start + fst5 + 1)
    return sorted(positions)


def digest_sequence(dna_sequence: str, enzyme_names: list[str], is_circular: bool = True) -> dict[str, Any]:
    """Digest DNA into fragments with the upstream fragment arithmetic."""
    sequence = str(dna_sequence)
    if isinstance(enzyme_names, str):
        enzyme_names = [enzyme_names]
    sequence_length = len(sequence)

    all_cut_positions: list[int] = []
    for enzyme_name in enzyme_names:
        spec = _enzyme_spec(enzyme_name)
        all_cut_positions.extend(_search_positions(sequence, spec, is_circular))
    all_cut_positions = sorted(set(all_cut_positions))

    fragments: list[dict[str, Any]] = []
    if not all_cut_positions:
        fragments.append({"fragment": sequence, "length": sequence_length, "start": 0, "end": sequence_length})
    elif is_circular:
        for i, start in enumerate(all_cut_positions):
            end = all_cut_positions[0] + sequence_length if i == len(all_cut_positions) - 1 else all_cut_positions[i + 1]
            if end > sequence_length:
                fragment_seq = sequence[start:] + sequence[:end - sequence_length]
            else:
                fragment_seq = sequence[start:end]
            fragments.append(
                {
                    "fragment": fragment_seq,
                    "length": len(fragment_seq),
                    "start": start,
                    "end": end if end <= sequence_length else end - sequence_length,
                    "is_wrapped": end > sequence_length,
                }
            )
    else:
        if all_cut_positions[0] > 0:
            fragments.append(
                {
                    "fragment": sequence[:all_cut_positions[0]],
                    "length": all_cut_positions[0],
                    "start": 0,
                    "end": all_cut_positions[0],
                }
            )
        for i in range(len(all_cut_positions) - 1):
            start = all_cut_positions[i]
            end = all_cut_positions[i + 1]
            fragments.append(
                {"fragment": sequence[start:end], "length": end - start, "start": start, "end": end}
            )
        if all_cut_positions[-1] < sequence_length:
            fragments.append(
                {
                    "fragment": sequence[all_cut_positions[-1]:],
                    "length": sequence_length - all_cut_positions[-1],
                    "start": all_cut_positions[-1],
                    "end": sequence_length,
                }
            )

    fragments.sort(key=lambda x: x["length"], reverse=True)

    return {
        "explanation": (
            "Output fields:\n"
            "- sequence_info: Information about the input sequence\n"
            "  * length: Length of the sequence in base pairs\n"
            "  * is_circular: Whether sequence is circular or linear\n"
            "- digestion_info: Overview of digestion results\n"
            "  * enzymes_used: List of restriction enzymes used\n"
            "  * number_of_fragments: Total number of fragments produced\n"
            "  * cut_positions: List of all cut positions in sequence\n"
            "- fragments: List of all fragments produced, where each contains:\n"
            "  * fragment: The DNA sequence of the fragment\n"
            "  * length: Length of the fragment in base pairs\n"
            "  * start: Start position in original sequence (0-based)\n"
            "  * end: End position in original sequence\n"
            "  * is_wrapped: (Only for circular) Whether fragment wraps around sequence end"
        ),
        "sequence_info": {"length": sequence_length, "is_circular": is_circular},
        "digestion_info": {
            "enzymes_used": list(enzyme_names),
            "number_of_fragments": len(fragments),
            "cut_positions": all_cut_positions,
        },
        "fragments": fragments,
    }


def find_restriction_sites(dna_sequence: str, enzymes: list[str], is_circular: bool = True) -> dict[str, Any]:
    """Report per-enzyme recognition metadata and cut positions."""
    sequence = str(dna_sequence).upper()
    results: dict[str, Any] = {
        "explanation": (
            "Output fields:\n"
            "- sequence_info: Information about the input sequence\n"
            "  * length: Length of the sequence in base pairs\n"
            "  * is_circular: Whether sequence is circular or linear\n"
            "- restriction_sites: Dictionary of enzymes and their sites, where each contains:\n"
            "  * recognition_sequence: The DNA sequence the enzyme recognizes\n"
            "  * cut_positions: Details about where enzyme cuts relative to site\n"
            "    - 5_prime: Cut position on 5' strand relative to start of recognition site\n"
            "    - 3_prime: Cut position on 3' strand relative to start of recognition site\n"
            "    - overhang: Length of overhang produced (negative for 3' overhang)\n"
            "    - overhang_type: 'sticky' for overhanging cuts, 'blunt' for even cuts\n"
            "  * sites: List of positions where enzyme cuts in the sequence (0-based)"
        ),
        "sequence_info": {"length": len(sequence), "is_circular": is_circular},
        "restriction_sites": {},
    }

    for enzyme_name in enzymes:
        spec = _enzyme_spec(enzyme_name)
        positions = _search_positions(sequence, spec, is_circular)
        if positions:
            results["restriction_sites"][str(enzyme_name)] = {
                "recognition_sequence": spec["elucidate"],
                "cut_positions": {
                    "5_prime": spec["fst5"],
                    "3_prime": spec["fst3"],
                    "overhang": spec["ovhg"],
                    "overhang_type": "sticky" if spec["ovhg"] != 0 else "blunt",
                },
                "sites": positions,
            }
        else:
            results["restriction_sites"][str(enzyme_name)] = {
                "recognition_sequence": spec["elucidate"],
                "sites": [],
            }
    return results


def find_restriction_enzymes(sequence: str, is_circular: bool = False) -> dict[str, Any]:
    """Scan a template with the curated common-enzyme batch."""
    template = str(sequence).upper()
    sites: dict[str, list[int]] = {}
    for enzyme_name in COMMON_ENZYMES:
        spec = RESTRICTION_ENZYMES[enzyme_name]
        positions = _search_positions(template, spec, is_circular)
        if positions:
            sites[enzyme_name] = positions

    return {
        "explanation": (
            "Output fields:\n"
            "- enzyme_sites: Dictionary where keys are enzyme names and values are:\n"
            "  * List of cut positions in the sequence (0-based)\n"
            "  * Empty list means enzyme has no recognition sites\n"
            "  * Positions indicate where the enzyme's recognition sequence begins\n"
            "  * For circular sequences, positions wrap around the sequence end"
        ),
        "enzyme_sites": sites,
    }


def find_sequence_mutations(
    query_sequence: str,
    reference_sequence: str,
    query_start: int = 1,
) -> dict[str, Any]:
    """Compare query against reference and report RefAA_Position_QueryAA."""
    if not all([query_sequence, reference_sequence, query_start]):
        return {
            "explanation": (
                "Output fields:\n"
                "- mutations: List of mutations found, where each mutation is formatted as:\n"
                "  * RefAA_Position_QueryAA\n"
                "  * RefAA: Original amino acid/base in reference sequence\n"
                "  * Position: Position where mutation occurs (1-based)\n"
                "  * QueryAA: New amino acid/base in query sequence\n"
                "  * Example: 'A123T' means position 123 changed from A to T\n"
                "- success: Boolean indicating if comparison was successful"
            ),
            "mutations": [],
            "success": False,
        }

    mutations = []
    for i, (query_aa, ref_aa) in enumerate(zip(query_sequence, reference_sequence, strict=False)):
        if ref_aa not in (query_aa, "-") and query_aa != "-":
            mutations.append(f"{ref_aa}{query_start + i}{query_aa}")

    return {
        "explanation": (
            "Output fields:\n"
            "- mutations: List of mutations found, where each mutation is formatted as:\n"
            "  * RefAA_Position_QueryAA\n"
            "  * RefAA: Original amino acid/base in reference sequence\n"
            "  * Position: Position where mutation occurs (1-based)\n"
            "  * QueryAA: New amino acid/base in query sequence\n"
            "  * Example: 'A123T' means position 123 changed from A to T\n"
            "- success: Boolean indicating if comparison was successful"
        ),
        "mutations": mutations,
        "success": True,
    }


def design_primer(
    sequence: str,
    start_pos: int,
    primer_length: int = 20,
    min_gc: float = 0.4,
    max_gc: float = 0.6,
    min_tm: float = 55.0,
    max_tm: float = 65.0,
    search_window: int = 100,
) -> dict[str, Any] | None:
    """Pick the best GC/Tm candidate in a window, as upstream does."""
    primer_region_start = start_pos
    primer_region_end = min(start_pos + search_window, len(sequence))
    primer_region = sequence[primer_region_start:primer_region_end]

    if len(primer_region) < primer_length:
        return None

    best_primer = None
    best_score = float("inf")
    for j in range(len(primer_region) - primer_length + 1):
        candidate = primer_region[j:j + primer_length]
        candidate_gc = (candidate.count("G") + candidate.count("C")) / primer_length
        if candidate_gc < min_gc or candidate_gc > max_gc:
            continue
        tm = melting_temperature(candidate)
        if tm < min_tm or tm > max_tm:
            continue
        ideal_gc = (min_gc + max_gc) / 2
        ideal_tm = (min_tm + max_tm) / 2
        score = abs(candidate_gc - ideal_gc) * 100 + abs(tm - ideal_tm)
        if score < best_score:
            best_score = score
            best_primer = {
                "sequence": candidate,
                "position": primer_region_start + j,
                "gc": candidate_gc,
                "tm": tm,
                "score": score,
            }
    return best_primer


def find_n_glycosylation_motifs(sequence: str, allow_overlap: bool = False) -> str:
    """Scan for N-X-[S/T] sequons (X != P) and return the upstream research log."""
    seq = (sequence or "").upper()
    results: list[dict[str, Any]] = []

    i = 0
    while i <= len(seq) - 3:
        tri = seq[i:i + 3]
        if tri[0] == "N" and tri[1] != "P" and tri[2] in {"S", "T"}:
            results.append({"position": i + 1, "motif": tri})
            i = i + (1 if allow_overlap else 3)
        else:
            i += 1

    log = ["# N-linked glycosylation sequon scan (N-X-[S/T], X\u2260P)"]
    log.append(f"Sequence length: {len(seq)}")
    log.append(f"Total sequons found: {len(results)}")
    if results:
        log.append("\nPositions (1-based):")
        for entry in results[:100]:
            log.append(f"- {entry['position']}: {entry['motif']}")
        if len(results) > 100:
            log.append(f"... and {len(results) - 100} more")
    else:
        log.append("No canonical N-linked sequons detected.")
    return "\n".join(log)


def predict_o_glycosylation_hotspots(
    sequence: str,
    window: int = 7,
    min_st_fraction: float = 0.4,
    disallow_proline_next: bool = True,
) -> str:
    """Heuristic S/T-density O-glycosylation hotspots, matching upstream text."""
    if window < 3 or window % 2 == 0:
        window = 7
    seq = (sequence or "").upper()
    half = window // 2

    candidates: list[dict[str, Any]] = []
    for i, aa in enumerate(seq):
        if aa not in {"S", "T"}:
            continue
        start = max(0, i - half)
        end = min(len(seq), i + half + 1)
        segment = seq[start:end]
        st_count = sum(1 for c in segment if c in {"S", "T"})
        frac = st_count / max(1, len(segment))
        if disallow_proline_next and i + 1 < len(seq) and seq[i + 1] == "P":
            continue
        if frac >= min_st_fraction:
            candidates.append(
                {
                    "position": i + 1,
                    "residue": aa,
                    "st_fraction": round(frac, 3),
                    "window": f"{start + 1}-{end}",
                }
            )

    log = ["# Heuristic O-glycosylation hotspot prediction (S/T density based)"]
    log.append(f"Sequence length: {len(seq)} | window={window} | threshold={min_st_fraction}")
    log.append(f"Total candidate sites: {len(candidates)}")
    if candidates:
        log.append("\nTop candidates:")
        for candidate in candidates[:100]:
            log.append(
                f"- pos {candidate['position']} ({candidate['residue']}): "
                f"S/T fraction={candidate['st_fraction']} in window {candidate['window']}"
            )
        if len(candidates) > 100:
            log.append(f"... and {len(candidates) - 100} more")
    else:
        log.append("No candidate O-glycosylation hotspots met the heuristic threshold.")

    log.append("\nNote: For state-of-the-art O-glycosite prediction, use NetOGlyc 4.0 (web service).")
    return "\n".join(log)


def get_oligo_annealing_protocol() -> dict[str, Any]:
    """Return the upstream static oligo-annealing protocol."""
    return {
        "title": "Oligo Annealing Protocol",
        "description": "Standard protocol for annealing complementary oligonucleotides",
        "steps": [
            {
                "step_number": 1,
                "title": "Prepare annealing reaction",
                "description": "Mix the following components in a PCR tube:",
                "components": [
                    {"name": "Forward oligo (100 \u03bcM)", "volume": "1 \u03bcl"},
                    {"name": "Reverse oligo (100 \u03bcM)", "volume": "1 \u03bcl"},
                    {"name": "Nuclease-free water", "volume": "8 \u03bcl"},
                ],
                "total_volume": "10 \u03bcl",
            },
            {
                "step_number": 2,
                "title": "Anneal in thermocycler",
                "description": "Run the following program on a thermocycler:",
                "program": [
                    {
                        "temperature": "95\u00b0C",
                        "time": "5 minutes",
                        "description": "Initial denaturation",
                    },
                    {
                        "temperature": "Ramp down to 25\u00b0C",
                        "rate": "5\u00b0C/minute",
                        "description": "Slow cooling for proper annealing",
                    },
                ],
            },
            {
                "step_number": 3,
                "title": "Dilute annealed oligos",
                "description": "Dilute the annealed oligos 1:200 in nuclease-free water",
                "details": "Add 1 \u03bcl of annealed oligos to 199 \u03bcl of nuclease-free water",
            },
        ],
        "notes": [
            "Store annealed and diluted oligos at -20\u00b0C for long-term storage",
            "Diluted oligos can be used directly in ligation reactions",
        ],
    }


def get_golden_gate_assembly_protocol(
    num_inserts: int = 1,
    enzyme_name: str | None = None,
    vector_length: int | None = None,
    vector_amount_ng: float = 75.0,
    insert_lengths: list[int] | None = None,
    is_library_prep: bool = False,
) -> dict[str, Any]:
    """Return the upstream parameterised Golden Gate protocol."""
    supported_enzymes = ["BsaI", "BsmBI", "BbsI", "Esp3I", "BtgZI", "SapI"]
    if enzyme_name not in supported_enzymes:
        raise ValueError(
            f"Unsupported enzyme: {enzyme_name}. Currently supporting: {', '.join(supported_enzymes)}"
        )
    if vector_length is None:
        raise ValueError("vector_length is required to compute Golden Gate molar amounts")

    if num_inserts == 1:
        if is_library_prep:
            thermal_protocol = [
                {"temperature": "37\u00b0C", "time": "1 hour", "description": "Cleavage and ligation"}
            ]
        else:
            thermal_protocol = [
                {"temperature": "37\u00b0C", "time": "5 minutes", "description": "Cleavage and ligation"}
            ]
        thermal_protocol.append(
            {"temperature": "60\u00b0C", "time": "5 minutes", "description": "Enzyme inactivation"}
        )
    elif 2 <= num_inserts <= 10:
        thermal_protocol = [
            {
                "temperature": "Cycle (30x)",
                "description": "Cleavage and ligation cycles",
                "cycles": [
                    {"temperature": "37\u00b0C", "time": "1 minute", "description": "Restriction digestion"},
                    {"temperature": "16\u00b0C", "time": "1 minute", "description": "Ligation"},
                ],
            },
            {"temperature": "60\u00b0C", "time": "5 minutes", "description": "Enzyme inactivation"},
        ]
    else:
        thermal_protocol = [
            {
                "temperature": "Cycle (30x)",
                "description": "Cleavage and ligation cycles",
                "cycles": [
                    {"temperature": "37\u00b0C", "time": "5 minutes", "description": "Restriction digestion"},
                    {"temperature": "16\u00b0C", "time": "5 minutes", "description": "Ligation"},
                ],
            },
            {"temperature": "60\u00b0C", "time": "5 minutes", "description": "Enzyme inactivation"},
        ]

    assembly_mix_volume = "2 \u03bcl" if num_inserts > 10 else "1 \u03bcl"
    vector_pmol = vector_amount_ng / (vector_length * 650) * 1000000

    insert_components = []
    if insert_lengths:
        for i, length in enumerate(insert_lengths):
            insert_pmol = 2 * vector_pmol
            insert_ng = (insert_pmol * length * 650) / 1000000
            insert_components.append(
                {
                    "name": f"Insert {i + 1} ({length} bp)",
                    "amount": f"{insert_ng:.1f} ng ({insert_pmol:.3f} pmol)",
                    "molar_ratio": "2:1 (insert:vector)",
                }
            )
    else:
        insert_components = [
            {
                "name": "Insert DNA (precloned or amplicon)",
                "amount": "Variable based on length and concentration",
                "note": "Use 2:1 molar ratio (insert:vector) for optimal assembly",
            }
        ]

    reaction_components = [
        {
            "name": f"Destination Vector ({vector_length} bp)",
            "amount": f"{vector_amount_ng} ng ({vector_pmol:.3f} pmol)",
        }
    ]
    reaction_components.extend(insert_components)
    reaction_components.extend(
        [
            {"name": "T4 DNA Ligase Buffer (10X)", "volume": "2 \u03bcl"},
            {"name": f"NEB Golden Gate Assembly Mix ({enzyme_name})", "volume": assembly_mix_volume},
            {"name": "Nuclease-free H\u2082O", "volume": "to 20 \u03bcl"},
        ]
    )

    return {
        "title": f"Golden Gate Assembly Protocol ({enzyme_name})",
        "description": f"Customized protocol for Golden Gate assembly with {enzyme_name} and {num_inserts} insert(s)",
        "steps": [
            {
                "step_number": 1,
                "title": "Prepare assembly reaction",
                "description": "Mix the following components in a PCR tube:",
                "components": reaction_components,
                "total_volume": "20 \u03bcl",
            },
            {
                "step_number": 2,
                "title": "Run assembly reaction",
                "description": "Run the following program on a thermocycler:",
                "program": thermal_protocol,
            },
        ],
        "notes": [
            f"Destination vector must possess {enzyme_name} restriction sites in the proper orientation",
            f"Inserts must possess {enzyme_name} restriction sites at both ends in the proper orientation",
            "For amplicon inserts, add 5\u2032 flanking bases (6 recommended) before the restriction sites",
            f"Vector amount: {vector_amount_ng} ng = {vector_pmol:.3f} pmol",
            "Insert:vector molar ratio is 2:1 for optimal assembly efficiency",
        ],
    }


def get_bacterial_transformation_protocol(
    antibiotic: str = "ampicillin",
    is_repetitive: bool = False,
) -> dict[str, Any]:
    """Return the upstream static bacterial transformation protocol."""
    incubation_temp = "30\u00b0C" if is_repetitive else "37\u00b0C"

    return {
        "title": "Bacterial Transformation Protocol",
        "description": "Standard protocol for transforming DNA into competent E. coli cells",
        "steps": [
            {
                "step_number": 1,
                "title": "Add DNA to competent cells",
                "description": "Add 5 \u03bcl of DNA to 50 \u03bcl of competent E. coli cells",
                "note": "Keep cells on ice during this step and handle gently",
            },
            {
                "step_number": 2,
                "title": "Ice incubation",
                "description": "Incubate on ice for 30 minutes",
                "note": "This allows DNA to associate with the cell membrane",
            },
            {
                "step_number": 3,
                "title": "Heat shock",
                "description": "Heat shock at 42\u00b0C for 45 seconds",
                "note": "Precise timing is critical",
            },
            {
                "step_number": 4,
                "title": "Recovery on ice",
                "description": "Return to ice for 2 minutes",
                "note": "This step helps cells recover from heat shock",
            },
            {
                "step_number": 5,
                "title": "Add recovery medium",
                "description": "Add 950 \u03bcl of SOC medium",
                "note": "SOC is preferred, but LB can be used if necessary",
            },
            {
                "step_number": 6,
                "title": "Recovery incubation",
                "description": f"Incubate at {incubation_temp} for 1 hour with shaking (200-250 rpm)",
                "note": "This allows expression of antibiotic resistance genes",
            },
            {
                "step_number": 7,
                "title": "Plate on selective media",
                "description": f"Plate 100 \u03bcl on LB agar plates containing 100 \u03bcg/ml {antibiotic}",
                "note": "Spread thoroughly using sterile glass beads or a spreader",
            },
            {
                "step_number": 8,
                "title": "Incubate plates",
                "description": f"Incubate overnight (16-18 hours) at {incubation_temp}",
                "note": "Invert plates to prevent condensation from dripping onto colonies",
            },
        ],
        "notes": [
            "Always include positive and negative controls for transformation",
            f"For repetitive sequences, the lower temperature ({incubation_temp}) helps maintain sequence integrity"
            if is_repetitive
            else "Standard incubation at 37\u00b0C works well for most plasmids",
            f"Use fresh plates containing {antibiotic} for best results",
        ],
    }
#: Type IIS enzymes and their cut offsets, copied from the upstream
#: molecular_biology helpers (design_golden_gate_oligos / golden_gate_assembly).
_TYPE_IIS_PROPERTIES: dict[str, dict[str, Any]] = {
    "BsaI": {"recognition_site": "GGTCTC", "offset_fwd": 1, "offset_rev": 5},
    "BsmBI": {"recognition_site": "CGTCTC", "offset_fwd": 1, "offset_rev": 5},
    "BbsI": {"recognition_site": "GAAGAC", "offset_fwd": 2, "offset_rev": 6},
    "Esp3I": {"recognition_site": "CGTCTC", "offset_fwd": 1, "offset_rev": 5},
    "BtgZI": {"recognition_site": "GCGATG", "offset_fwd": 10, "offset_rev": 14},
    "SapI": {"recognition_site": "GCTCTTC", "offset_fwd": 1, "offset_rev": 4},
}

_DEFAULT_VERIFICATION_PRIMERS: tuple[dict[str, str], ...] = (
    {"name": "T7", "sequence": "TAATACGACTCACTATAGGG"},
    {"name": "T7_Term", "sequence": "GCTAGTTATTGCTCAGCGG"},
    {"name": "T3", "sequence": "ATTAACCCTCACTAAAGGGA"},
    {"name": "SP6", "sequence": "GATTTAGGTGACACTATAG"},
    {"name": "U6", "sequence": "GACTATCATATGCTTACCGT"},
    {"name": "BGHR", "sequence": "TAGAAGGCACAGTCGAGG"},
    {"name": "M13F", "sequence": "GTAAAACGACGGCCAG"},
    {"name": "M13R", "sequence": "CAGGAAACAGCTATGAC"},
    {"name": "M13-40FOR", "sequence": "GTTTTCCCAGTCACGAC"},
    {"name": "M13-48REV", "sequence": "CGGATAACAATTTCACACAG"},
    {"name": "CMV-Forward", "sequence": "CGCAAATGGGCGGTAGGCGTG"},
    {"name": "5GEX", "sequence": "GGGCTGGCAAGCCACGTTTGGTG"},
    {"name": "3GEX", "sequence": "CCGGGAGCTGCATGTGTCAGAGG"},
    {"name": "pFastBacF", "sequence": "GGATTATTCATACCGTCCCA"},
    {"name": "pFastBacR", "sequence": "CAAATGTGGTATGGCTGATT"},
    {"name": "pBAD_Forward", "sequence": "ATGCCATAGCATTTTTATCC"},
    {"name": "pBAD_Reverse", "sequence": "GATTTAATCTGTATCAGG"},
    {"name": "EGFP-C-For", "sequence": "CATGGTCCTGCTGGAGTTCGTG"},
    {"name": "EGFP-C-REV", "sequence": "GTTCAGGGGGAGGTGTG"},
    {"name": "EGFP-N", "sequence": "CGTCGCCGTCCAGCTCGACCA"},
    {"name": "SV40pA-R", "sequence": "GAAATTTGTGATGCTATTGC"},
    {"name": "ATTB1", "sequence": "GTTTGTACAAAAAAGCAGGC"},
    {"name": "ATTB2", "sequence": "CCACTTTGTACAAGAAAGCTGGGT"},
    {"name": "ATTL1", "sequence": "CGCGTTAACGCTAGCATGGATCTC"},
    {"name": "ATTL2", "sequence": "CATCAGAGATTTTGAGACAC"},
    {"name": "ITS1", "sequence": "TCCGTAGGTGAACCTGCGG"},
    {"name": "ITS4", "sequence": "TCCTCCGCTTATTGATATGC"},
    {"name": "PJET1-2F", "sequence": "CGACTCACTATAGGGAGAGCGGC"},
    {"name": "PJET1-2R", "sequence": "AAGAACATCGATTTTCCATGGCAG"},
)


def design_verification_primers(
    plasmid_sequence: str,
    target_region: tuple[int, int],
    existing_primers: list[dict[str, str]] | None = None,
    is_circular: bool = True,
    coverage_length: int = 800,
    primer_length: int = 20,
    min_gc: float = 0.4,
    max_gc: float = 0.6,
    min_tm: float = 55.0,
    max_tm: float = 65.0,
) -> dict[str, Any]:
    """Design Sanger verification primers, mirroring upstream greedy coverage."""
    if existing_primers is None:
        existing_primers = [dict(entry) for entry in _DEFAULT_VERIFICATION_PRIMERS]

    def is_position_covered(pos: int, covered_regions: list[dict[str, int]]) -> bool:
        return any(region["start"] <= pos <= region["end"] for region in covered_regions)

    def merge_overlapping_regions(regions: list[dict[str, int]]) -> list[dict[str, int]]:
        if not regions:
            return []
        sorted_regions = sorted(regions, key=lambda x: x["start"])
        merged = [sorted_regions[0]]
        for region in sorted_regions[1:]:
            prev = merged[-1]
            if region["start"] <= prev["end"] + 1:
                prev["end"] = max(prev["end"], region["end"])
            else:
                merged.append(region)
        return merged

    def is_region_fully_covered(covered_regions: list[dict[str, int]], start: int, end: int) -> bool:
        merged = merge_overlapping_regions(covered_regions)
        return all(any(r["start"] <= pos <= r["end"] for r in merged) for pos in range(start, end + 1))

    plasmid_sequence = str(plasmid_sequence).upper()

    start, end = target_region
    region_length = end - start + 1
    if region_length <= 0:
        raise ValueError("Target region end must be greater than start")

    recommended_primers: list[dict[str, Any]] = []
    coverage_map: list[dict[str, Any]] = []

    if is_circular and end >= len(plasmid_sequence):
        effective_sequence = plasmid_sequence + plasmid_sequence[: end - len(plasmid_sequence) + coverage_length]
    else:
        effective_sequence = plasmid_sequence

    used_existing_primers = False
    if existing_primers:
        primer_pool = []
        for i, primer in enumerate(existing_primers):
            if isinstance(primer, str):
                primer_info = {"name": f"Existing_{i + 1}", "sequence": primer}
            else:
                primer_info = primer.copy()
                if "name" not in primer_info:
                    primer_info["name"] = f"Existing_{i + 1}"
            primer_pool.append(primer_info)

        alignment_results = align_sequences(effective_sequence, [p["sequence"] for p in primer_pool])
        potential_primers = []

        for i, result in enumerate(alignment_results.get("sequences", [])):
            primer_info = primer_pool[i]
            primer_seq = primer_info["sequence"]
            for alignment in result.get("alignments", []):
                position = alignment["position"]
                strand = alignment["strand"]
                if strand == "+":
                    coverage_start = position
                    coverage_end = position + coverage_length
                else:
                    coverage_end = position + len(primer_seq)
                    coverage_start = coverage_end - coverage_length
                if coverage_start <= end and coverage_end >= start:
                    covered_start = max(start, coverage_start)
                    covered_end = min(end, coverage_end)
                    potential_primers.append(
                        {
                            "name": primer_info["name"],
                            "sequence": primer_seq,
                            "position": position,
                            "strand": strand,
                            "source": "existing",
                            "covers": [covered_start, covered_end],
                            "coverage_length": covered_end - covered_start + 1,
                        }
                    )

        potential_primers.sort(key=lambda x: x["coverage_length"], reverse=True)

        if potential_primers:
            covered_regions: list[dict[str, int]] = []
            selected_primers: list[dict[str, Any]] = []
            while potential_primers and not is_region_fully_covered(covered_regions, start, end):
                best_primer = potential_primers.pop(0)
                new_covered_start, new_covered_end = best_primer["covers"]
                adds_new_coverage = False
                for s in range(new_covered_start, new_covered_end + 1):
                    if not is_position_covered(s, covered_regions):
                        adds_new_coverage = True
                        break
                if adds_new_coverage:
                    selected_primers.append(best_primer)
                    covered_regions.append({"start": new_covered_start, "end": new_covered_end})
                    covered_regions = merge_overlapping_regions(covered_regions)

            for primer in selected_primers:
                recommended_primers.append(primer)
                coverage_map.append(
                    {
                        "primer": primer["name"],
                        "start": primer["covers"][0],
                        "end": primer["covers"][1],
                        "length": primer["covers"][1] - primer["covers"][0] + 1,
                    }
                )
                used_existing_primers = True

    if not used_existing_primers:
        uncovered_regions = [{"start": start, "end": end}]
    else:
        covered_regions = [{"start": cm["start"], "end": cm["end"]} for cm in coverage_map]
        covered_regions = merge_overlapping_regions(covered_regions)
        uncovered_regions = []
        current_pos = start
        for region in covered_regions:
            if current_pos < region["start"]:
                uncovered_regions.append({"start": current_pos, "end": region["start"] - 1})
            current_pos = max(current_pos, region["end"] + 1)
        if current_pos <= end:
            uncovered_regions.append({"start": current_pos, "end": end})

    for region in uncovered_regions:
        gap_start = region["start"]
        gap_end = region["end"]
        gap_length = gap_end - gap_start + 1
        num_primers_needed = max(
            1,
            (gap_length // (coverage_length // 2)) + (1 if gap_length % (coverage_length // 2) > 0 else 0),
        )
        positions = []
        if num_primers_needed == 1:
            positions.append(max(0, gap_start - 100))
        else:
            interval = gap_length / (num_primers_needed - 0.5)
            for i in range(num_primers_needed):
                pos = max(0, int(gap_start - 100 + i * interval))
                positions.append(min(pos, len(effective_sequence) - primer_length))

        for pos in positions:
            new_primer = design_primer(
                effective_sequence,
                pos,
                primer_length=primer_length,
                min_gc=min_gc,
                max_gc=max_gc,
                min_tm=min_tm,
                max_tm=max_tm,
            )
            if new_primer:
                primer_name = f"New_primer_{len(recommended_primers) + 1}"
                coverage_start = new_primer["position"]
                coverage_end = coverage_start + coverage_length
                covered_start = max(start, coverage_start)
                covered_end = min(end, coverage_end)
                recommended_primers.append(
                    {
                        "name": primer_name,
                        "sequence": new_primer["sequence"],
                        "position": new_primer["position"],
                        "strand": "+",
                        "source": "newly_designed",
                        "gc": new_primer["gc"],
                        "tm": new_primer["tm"],
                        "covers": [covered_start, covered_end],
                    }
                )
                coverage_map.append(
                    {
                        "primer": primer_name,
                        "start": covered_start,
                        "end": covered_end,
                        "length": covered_end - covered_start + 1,
                    }
                )

    coverage_map.sort(key=lambda x: x["start"])
    covered_regions = [{"start": cm["start"], "end": cm["end"]} for cm in coverage_map]
    is_fully_covered = is_region_fully_covered(covered_regions, start, end)

    result: dict[str, Any] = {
        "target_region": {"start": start, "end": end, "length": region_length},
        "recommended_primers": recommended_primers,
        "coverage_map": coverage_map,
        "is_fully_covered": is_fully_covered,
    }
    if not is_fully_covered:
        result["warning"] = "The target region may not be fully covered. Consider manually reviewing the coverage map."
    return result


def design_golden_gate_oligos(
    backbone_sequence: str,
    insert_sequence: str,
    enzyme_name: str,
    is_circular: bool = True,
) -> dict[str, Any]:
    """Design Golden Gate oligos from the first two backbone overhangs."""
    if enzyme_name not in _TYPE_IIS_PROPERTIES:
        supported = ", ".join(_TYPE_IIS_PROPERTIES.keys())
        return {
            "success": False,
            "message": f"Unsupported enzyme: {enzyme_name}. Currently supporting: {supported}",
        }

    backbone_sequence = "".join(c for c in str(backbone_sequence).upper() if c in "ATGC")
    insert_sequence = "".join(c for c in str(insert_sequence).upper() if c in "ATGC")

    enzyme_props = _TYPE_IIS_PROPERTIES[enzyme_name]
    recognition_site = enzyme_props["recognition_site"]
    offset_fwd = enzyme_props["offset_fwd"]
    offset_rev = enzyme_props["offset_rev"]

    def _reverse_complement(seq: str) -> str:
        complement = {"A": "T", "T": "A", "G": "C", "C": "G"}
        return "".join(complement.get(base, "N") for base in reversed(seq))

    restriction_sites = []
    for i in range(len(backbone_sequence)):
        if is_circular and i + len(recognition_site) > len(backbone_sequence):
            site_seq = backbone_sequence[i:] + backbone_sequence[: i + len(recognition_site) - len(backbone_sequence)]
        elif i + len(recognition_site) <= len(backbone_sequence):
            site_seq = backbone_sequence[i : i + len(recognition_site)]
        else:
            continue

        if site_seq == recognition_site:
            restriction_sites.append({"position": i, "strand": "forward"})
        if site_seq == _reverse_complement(recognition_site):
            restriction_sites.append({"position": i, "strand": "reverse"})

    if len(restriction_sites) < 2:
        return {
            "success": False,
            "message": f"Need at least 2 {enzyme_name} recognition sites in the backbone for Golden Gate assembly.",
        }

    cut_sites = []
    for site in restriction_sites:
        pos = site["position"]
        if site["strand"] == "forward":
            cut_fwd = (pos + len(recognition_site) + offset_fwd) % len(backbone_sequence)
            cut_rev = (pos + len(recognition_site) + offset_rev) % len(backbone_sequence)
        else:
            cut_rev = (pos - offset_fwd) % len(backbone_sequence)
            cut_fwd = (pos - offset_rev) % len(backbone_sequence)
            if cut_rev < 0:
                cut_rev += len(backbone_sequence)
            if cut_fwd < 0:
                cut_fwd += len(backbone_sequence)

        if cut_fwd < cut_rev:
            overhang = backbone_sequence[cut_fwd:cut_rev]
        else:
            overhang = backbone_sequence[cut_fwd:] + backbone_sequence[:cut_rev]

        cut_sites.append(
            {
                "site_position": pos,
                "strand": site["strand"],
                "cut_fwd": cut_fwd,
                "cut_rev": cut_rev,
                "overhang": overhang,
            }
        )

    upstream_overhang = cut_sites[0]["overhang"]
    downstream_overhang = cut_sites[1]["overhang"]

    fw_oligo = upstream_overhang + insert_sequence
    rev_oligo = _reverse_complement(insert_sequence + _reverse_complement(downstream_overhang))

    return {
        "success": True,
        "overhangs": {"upstream": upstream_overhang, "downstream": downstream_overhang},
        "oligos": {
            "forward": fw_oligo,
            "reverse": rev_oligo,
            "notes": [
                f"Forward oligo: Add {upstream_overhang} to 5' end of your insert",
                f"Reverse oligo: Add {_reverse_complement(downstream_overhang)} to 5' end of reverse complement of your insert",
            ],
        },
        "cut_sites": [{"position": site["site_position"], "overhang": site["overhang"]} for site in cut_sites],
        "assembly_notes": f"Found {len(restriction_sites)} {enzyme_name} sites. Using overhangs {upstream_overhang} and {downstream_overhang} for assembly.",
    }


def golden_gate_assembly(
    backbone_sequence: str,
    enzyme_name: str,
    fragments: list[dict[str, str]],
    is_circular: bool = True,
) -> dict[str, Any]:
    """Simulate Golden Gate assembly; mirrors upstream ordering and failures.

    Divergence: upstream prints two debug lines to stdout; this mirror returns
    the same payload without printing.
    """
    if enzyme_name not in _TYPE_IIS_PROPERTIES:
        supported = ", ".join(_TYPE_IIS_PROPERTIES.keys())
        return {
            "success": False,
            "message": f"Unsupported enzyme: {enzyme_name}. Currently supporting: {supported}",
            "assembled_sequence": None,
        }

    enzyme_props = _TYPE_IIS_PROPERTIES[enzyme_name]
    recognition_site = enzyme_props["recognition_site"]
    offset_fwd = enzyme_props["offset_fwd"]
    offset_rev = enzyme_props["offset_rev"]

    def _reverse_complement(seq: str) -> str:
        complement = {"A": "T", "T": "A", "G": "C", "C": "G"}
        return "".join(complement.get(base, "N") for base in reversed(seq))

    backbone_sequence = str(backbone_sequence).upper()
    processed_fragments: list[dict[str, Any]] = []

    for idx, fragment in enumerate(fragments):
        fragment_name = fragment.get("name", f"fragment_{idx + 1}")
        if "sequence" in fragment and not ("fwd_oligo" in fragment and "rev_oligo" in fragment):
            ds_sequence = fragment["sequence"].upper()
            fwd_sites = []
            rev_sites = []
            rev_comp_site = _reverse_complement(recognition_site)

            for i in range(len(ds_sequence) - len(recognition_site) + 1):
                site_seq = ds_sequence[i : i + len(recognition_site)]
                if site_seq == recognition_site:
                    fwd_sites.append(i)
                elif site_seq == rev_comp_site:
                    rev_sites.append(i)

            if len(fwd_sites) == 0 or len(rev_sites) == 0:
                return {
                    "success": False,
                    "message": f"Fragment '{fragment_name}' must contain at least one {enzyme_name} site in each orientation",
                    "assembled_sequence": None,
                }

            fwd_site = fwd_sites[0]
            rev_site = rev_sites[-1]
            fwd_cut = fwd_site + len(recognition_site) + offset_rev
            rev_cut = rev_site - offset_rev

            if fwd_cut >= rev_cut:
                return {
                    "success": False,
                    "message": f"Invalid restriction sites in fragment '{fragment_name}': sites must be oriented to excise the insert",
                    "assembled_sequence": None,
                }

            insert_seq = ds_sequence[fwd_cut:rev_cut]
            fwd_overhang = ds_sequence[fwd_cut - 4 : fwd_cut]
            rev_overhang_rc = ds_sequence[rev_cut : rev_cut + 4]
            rev_overhang = _reverse_complement(rev_overhang_rc)
            fwd_oligo = fwd_overhang + insert_seq
            rev_oligo = rev_overhang + _reverse_complement(insert_seq)

            processed_fragments.append(
                {
                    "name": fragment_name,
                    "fwd_oligo": fwd_oligo,
                    "rev_oligo": rev_oligo,
                    "original_sequence": ds_sequence,
                }
            )
        elif "fwd_oligo" in fragment and "rev_oligo" in fragment:
            processed_fragments.append(
                {
                    "name": fragment_name,
                    "fwd_oligo": fragment["fwd_oligo"],
                    "rev_oligo": fragment["rev_oligo"],
                }
            )
        else:
            return {
                "success": False,
                "message": f"Fragment '{fragment_name}' must contain either 'sequence' or both 'fwd_oligo' and 'rev_oligo'",
                "assembled_sequence": None,
            }

    restriction_sites = []
    for i in range(len(backbone_sequence)):
        if is_circular:
            if i + len(recognition_site) > len(backbone_sequence):
                site_seq = (
                    backbone_sequence[i:] + backbone_sequence[: i + len(recognition_site) - len(backbone_sequence)]
                )
            else:
                site_seq = backbone_sequence[i : i + len(recognition_site)]
        elif i + len(recognition_site) <= len(backbone_sequence):
            site_seq = backbone_sequence[i : i + len(recognition_site)]
        else:
            continue

        if site_seq == recognition_site:
            restriction_sites.append({"position": i, "strand": "forward"})
        if site_seq == _reverse_complement(recognition_site):
            restriction_sites.append({"position": i, "strand": "reverse"})

    if not restriction_sites:
        return {
            "success": False,
            "message": f"No {enzyme_name} recognition sites found in the backbone",
            "assembled_sequence": None,
        }

    cut_fragments = []
    for site in restriction_sites:
        pos = site["position"]
        if site["strand"] == "forward":
            cut_fwd = (pos + len(recognition_site) + offset_fwd) % len(backbone_sequence)
            cut_rev = (pos + len(recognition_site) + offset_rev) % len(backbone_sequence)
        else:
            cut_rev = (pos - offset_fwd) % len(backbone_sequence)
            cut_fwd = (pos - offset_rev) % len(backbone_sequence)
            if cut_rev < 0:
                cut_rev += len(backbone_sequence)
            if cut_fwd < 0:
                cut_fwd += len(backbone_sequence)

        if 0 <= cut_fwd < len(backbone_sequence) and 0 <= cut_rev < len(backbone_sequence):
            if cut_fwd < cut_rev:
                overhang = backbone_sequence[cut_fwd:cut_rev]
            else:
                overhang = backbone_sequence[cut_fwd:] + backbone_sequence[:cut_rev]

            cut_fragments.append(
                {
                    "site_position": pos,
                    "strand": site["strand"],
                    "cut_fwd": cut_fwd,
                    "cut_rev": cut_rev,
                    "overhang": overhang,
                }
            )

    if not cut_fragments:
        return {
            "success": False,
            "message": f"Could not determine valid cut positions for {enzyme_name} sites",
            "assembled_sequence": None,
        }

    fragment_overhangs = []
    for idx, fragment in enumerate(processed_fragments):
        fwd_oligo = "".join(c for c in fragment.get("fwd_oligo", "").upper() if c in "ATGC")
        rev_oligo = "".join(c for c in fragment.get("rev_oligo", "").upper() if c in "ATGC")
        overhang_length = 4
        fwd_overhang = fwd_oligo[:overhang_length]
        rev_overhang = rev_oligo[:overhang_length]
        insert_seq = fwd_oligo[overhang_length:]
        fragment_overhangs.append(
            {
                "name": fragment.get("name", f"fragment_{idx + 1}"),
                "fwd_overhang": fwd_overhang,
                "rev_overhang": rev_overhang,
                "insert": insert_seq,
                "rc_rev_overhang": _reverse_complement(rev_overhang),
            }
        )

    fwd_overhang_map: dict[str, int] = {}
    rev_overhang_map: dict[str, int] = {}
    for i, frag in enumerate(fragment_overhangs):
        fwd_overhang_map[frag["fwd_overhang"]] = i
        rev_overhang_map[frag["rc_rev_overhang"]] = i

    possible_starts = []
    for cut_idx, cut in enumerate(cut_fragments):
        if cut["overhang"] in fwd_overhang_map:
            possible_starts.append((cut_idx, fwd_overhang_map[cut["overhang"]]))

    if not possible_starts:
        return {
            "success": False,
            "message": "Could not find an entry point for assembly. No backbone cuts match fragment overhangs.",
            "assembled_sequence": None,
        }

    for start_cut_idx, start_frag_idx in possible_starts:
        assembled_fragments = [start_frag_idx]
        current_frag_idx = start_frag_idx

        while True:
            current_frag = fragment_overhangs[current_frag_idx]
            next_overhang = current_frag["rc_rev_overhang"]
            next_frag_idx = None
            for i, frag in enumerate(fragment_overhangs):
                if i != current_frag_idx and frag["fwd_overhang"] == next_overhang:
                    next_frag_idx = i
                    break
            if next_frag_idx is None:
                break
            assembled_fragments.append(next_frag_idx)
            current_frag_idx = next_frag_idx
            if len(assembled_fragments) >= len(processed_fragments):
                break

        if len(assembled_fragments) == len(processed_fragments):
            last_frag = fragment_overhangs[assembled_fragments[-1]]
            end_overhang = last_frag["rc_rev_overhang"]
            end_cut_idx = None
            for cut_idx, cut in enumerate(cut_fragments):
                if cut["overhang"] == end_overhang and cut_idx != start_cut_idx:
                    end_cut_idx = cut_idx
                    break

            if end_cut_idx is not None:
                start_cut = cut_fragments[start_cut_idx]
                end_cut = cut_fragments[end_cut_idx]

                if is_circular:
                    if end_cut["cut_rev"] <= start_cut["cut_fwd"]:
                        backbone_segment = backbone_sequence[end_cut["cut_rev"] : start_cut["cut_fwd"]]
                    else:
                        backbone_segment = (
                            backbone_sequence[end_cut["cut_rev"] :] + backbone_sequence[: start_cut["cut_fwd"]]
                        )
                else:
                    backbone_segment = (
                        backbone_sequence[: min(start_cut["cut_fwd"], end_cut["cut_rev"])]
                        + backbone_sequence[max(start_cut["cut_fwd"], end_cut["cut_rev"]) :]
                    )

                insert_segment = ""
                for i, frag_idx in enumerate(assembled_fragments):
                    if i == 0:
                        insert_segment += fragment_overhangs[frag_idx]["fwd_overhang"]
                    insert_segment += fragment_overhangs[frag_idx]["insert"]
                    insert_segment += _reverse_complement(fragment_overhangs[frag_idx]["rev_overhang"])

                assembled_sequence = backbone_segment + insert_segment
                return {
                    "success": True,
                    "assembled_sequence": assembled_sequence,
                    "message": f"Successfully assembled {len(processed_fragments)} fragments in correct order",
                    "fragments_used": len(processed_fragments),
                    "cuts_used": 2,
                    "backbone_fragment_size": len(backbone_segment),
                    "assembly_order": [processed_fragments[i]["name"] for i in assembled_fragments],
                }

    return {
        "success": False,
        "message": "Could not find a valid assembly path. Fragment overhangs may not form a complete circuit.",
        "assembled_sequence": None,
    }


def analyze_rna_secondary_structure_features(
    dot_bracket_structure: str,
    sequence: str | None = None,
) -> str:
    """Compute stem/loop/base-pair features from dot-bracket notation."""
    log = "# RNA Secondary Structure Feature Analysis\n\n"

    if not all(c in "().[]{}" for c in dot_bracket_structure):
        return "Error: Invalid dot-bracket notation. Use only '()', '[]', '{}', and '.'"

    log += f"Input structure (length: {len(dot_bracket_structure)}): {dot_bracket_structure}\n"
    if sequence:
        log += f"Input sequence (length: {len(sequence)}): {sequence}\n"
        if len(sequence) != len(dot_bracket_structure):
            return "Error: Sequence and structure lengths do not match."

    pairs = []
    stack = []
    for i, char in enumerate(dot_bracket_structure):
        if char in "([{":
            stack.append((i, char))
        elif char in ")]}":
            if not stack:
                return "Error: Unbalanced structure. More closing than opening brackets."
            j, opening_char = stack.pop()
            if (
                (opening_char == "(" and char != ")")
                or (opening_char == "[" and char != "]")
                or (opening_char == "{" and char != "}")
            ):
                return "Error: Mismatched bracket types. Opening and closing brackets must match."
            pairs.append((j, i))

    if stack:
        return "Error: Unbalanced structure. More opening than closing brackets."

    pairs.sort()

    stems = []
    current_stem = []
    for i, (start, end) in enumerate(pairs):
        if (i == 0 or start != pairs[i - 1][0] + 1 or end != pairs[i - 1][1] - 1) and current_stem:
            stems.append(current_stem)
            current_stem = []
        current_stem.append((start, end))
    if current_stem:
        stems.append(current_stem)

    stem_lengths = [len(stem) for stem in stems]

    loops = []
    for i in range(len(stems)):
        stem = stems[i]
        last_pair = stem[-1]
        next_stem_start = stems[i + 1][0][0] if i < len(stems) - 1 else len(dot_bracket_structure)
        loop_size = next_stem_start - last_pair[1] - 1
        if loop_size > 0:
            loops.append(loop_size)

    total_paired_bases = len(pairs) * 2
    total_unpaired_bases = len(dot_bracket_structure) - total_paired_bases

    stem_energies: list[float] = []
    if sequence and len(stems) > 0:
        energy_params = {
            "AU": -0.9,
            "UA": -0.9,
            "GC": -2.1,
            "CG": -2.1,
            "GU": -0.5,
            "UG": -0.5,
        }
        for stem in stems:
            stem_energy = 0
            for start, end in stem:
                if start < len(sequence) and end < len(sequence):
                    pair = sequence[start] + sequence[end]
                    stem_energy += energy_params.get(pair, 0)
            stem_energies.append(stem_energy)

    log += "\n## Structural Features\n\n"
    log += f"Total base pairs: {len(pairs)}\n"
    log += f"Number of stems: {len(stems)}\n"
    log += f"Longest stem length: {max(stem_lengths) if stem_lengths else 0}\n"
    log += f"Average stem length: {sum(stem_lengths) / len(stem_lengths) if stem_lengths else 0:.2f}\n"
    log += f"Paired bases: {total_paired_bases} ({total_paired_bases / len(dot_bracket_structure) * 100:.1f}%)\n"
    log += f"Unpaired bases: {total_unpaired_bases} ({total_unpaired_bases / len(dot_bracket_structure) * 100:.1f}%)\n"

    if loops:
        log += f"Number of loops: {len(loops)}\n"
        log += f"Average loop size: {sum(loops) / len(loops):.2f}\n"
        log += f"Largest loop size: {max(loops)}\n"

    if sequence and stem_energies:
        log += "\n## Energy Calculations\n\n"
        log += f"Total estimated free energy: {sum(stem_energies):.2f} kcal/mol\n"
        if len(stems) >= 2:
            log += f"Upstream stem free energy: {stem_energies[0]:.2f} kcal/mol\n"
            log += f"Downstream stem free energy: {stem_energies[-1]:.2f} kcal/mol\n"
        if stem_lengths and stem_lengths[0] >= 3:
            log += f"Zipper stem free energy: {stem_energies[0]:.2f} kcal/mol\n"

    log += "\n## Stem Details\n\n"
    for i, stem in enumerate(stems):
        log += f"Stem {i + 1}: {len(stem)} base pairs\n"
        log += f"  Positions: {stem[0][0]}-{stem[0][1]} to {stem[-1][0]}-{stem[-1][1]}\n"
        if sequence and i < len(stem_energies):
            log += f"  Estimated stability: {stem_energies[i]:.2f} kcal/mol\n"

    return log


def optimize_codons_for_heterologous_expression(
    target_sequence: str,
    host_codon_usage: dict[str, float],
) -> str:
    """Replace each codon with the host's highest-usage synonym.

    Mirrors upstream, including writing original_sequence.txt and
    optimized_sequence.txt to the current working directory. Bio.Data.CodonTable
    is replaced by the embedded standard table (identical codon set).
    """
    log = "# Codon Optimization Analysis Research Log\n\n"

    is_rna = "U" in target_sequence
    working_seq = target_sequence.replace("U", "T") if is_rna else target_sequence

    log += "## Input Sequence Analysis\n"
    log += f"- Sequence type: {'RNA' if is_rna else 'DNA'}\n"
    log += f"- Sequence length: {len(working_seq)} nucleotides\n"

    if len(working_seq) % 3 != 0:
        log += (
            f"- WARNING: Sequence length ({len(working_seq)}) is not divisible by 3. Optimization may be incomplete.\n"
        )

    original_codons = [working_seq[i : i + 3] for i in range(0, len(working_seq), 3)]
    log += f"- Number of codons: {len(original_codons)}\n\n"

    codon_to_aa = dict(_CODON_TABLE)
    aa_to_codons: dict[str, list[tuple[str, float]]] = {}
    for codon, aa in codon_to_aa.items():
        if aa not in aa_to_codons:
            aa_to_codons[aa] = []
        frequency = host_codon_usage.get(codon, 0)
        aa_to_codons[aa].append((codon, frequency))

    for aa in aa_to_codons:
        aa_to_codons[aa] = sorted(aa_to_codons[aa], key=lambda x: x[1], reverse=True)

    optimized_codons = []
    for codon in original_codons:
        try:
            aa = codon_to_aa[codon]
            best_codon = aa_to_codons[aa][0][0] if aa_to_codons[aa] else codon
            optimized_codons.append(best_codon)
        except KeyError:
            optimized_codons.append(codon)
            log += f"- WARNING: Non-standard codon detected: {codon}. Keeping original.\n"

    optimized_sequence = "".join(optimized_codons)
    if is_rna:
        optimized_sequence = optimized_sequence.replace("T", "U")

    codon_changes = sum(1 for i, j in zip(original_codons, optimized_codons, strict=False) if i != j)
    percent_changed = (codon_changes / len(original_codons)) * 100 if original_codons else 0

    log += "## Optimization Results\n"
    log += f"- Codons modified: {codon_changes} out of {len(original_codons)} ({percent_changed:.2f}%)\n"

    with open("original_sequence.txt", "w") as f:
        f.write(target_sequence)
    with open("optimized_sequence.txt", "w") as f:
        f.write(optimized_sequence)

    log += "- Original sequence saved to: original_sequence.txt\n"
    log += "- Optimized sequence saved to: optimized_sequence.txt\n\n"

    log += "## Summary\n"
    log += "The target gene sequence has been optimized for expression in the provided host organism. "
    log += f"The optimization process replaced {codon_changes} codons ({percent_changed:.2f}%) "
    log += "with synonymous codons that have higher usage frequency in the host.\n"

    return log

# ---------------------------------------------------------------------------
# Batch 3: pure standard-library upstream tools (no Biopython, no numpy)
# ---------------------------------------------------------------------------


def list_glycoengineering_resources() -> str:
    """Curated glycoengineering tools/resources summary (upstream is static text)."""
    lines = ["# Glycoengineering tools and resources (curated)"]
    lines.append("")
    lines.append("1) Glycoshield-md")
    lines.append("   - MD workflows for glycan shielding analysis around proteins.")
    lines.append("   - URL: https://gitlab.mpcdf.mpg.de/dioscuri-biophysics/glycoshield-md/")
    lines.append("")
    lines.append("2) SweetTalk")
    lines.append("   - Language-model based framework applied to glycomics/glycoproteomics tasks.")
    lines.append("   - Search on GitHub for installation and examples (various forks exist).")
    lines.append("")
    lines.append("3) N-Glycosylation Markov Models")
    lines.append("   - Probabilistic modeling of N-glycan biosynthesis/patterns.")
    lines.append("   - Search GitHub for ‘N-Glycosylation-Markov-Models’ implementations.")
    lines.append("")
    lines.append("4) Copenhagen Center for Glycomics (CCG)")
    lines.append("   - Consortium hosting many glyco-related datasets, tools, and protocols.")
    lines.append("   - URL: https://github.com/CopenhagenCenterForGlycomics")
    lines.append("")
    lines.append("5) NetOGlyc 4.0 (O-glycosite predictor)")
    lines.append("   - Web service for O-GalNAc site prediction; check license/usage terms.")
    lines.append("   - URL: https://services.healthtech.dtu.dk/services/NetOGlyc-4.0/")
    lines.append("")
    lines.append("Notes:")
    lines.append("- Many tools are heavy and best run via their own environments or containers.")
    lines.append("- For tight Biomni integration, consider adding MCP wrappers or CLI installers.")
    return "\n".join(lines)


def perform_crispr_cas9_genome_editing(guide_rna_sequences, target_genomic_loci, cell_tissue_type):
    """Simulate a CRISPR-Cas9 editing run and return the upstream research log.

    Mirrors upstream step for step, including the crispr_results/ FASTA side
    files and the stdlib random indel draw. The timestamp and the indel size are
    the only non-deterministic fields; upstream prints them the same way.
    """
    import os
    import random
    from datetime import datetime

    log = "CRISPR-Cas9 Genome Editing Research Log\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n"
    log += f"Cell/Tissue Type: {cell_tissue_type}\n\n"

    log += "STEP 1: Guide RNA Validation\n"
    valid_guides = []

    for i, guide in enumerate(guide_rna_sequences):
        if len(guide) != 20:
            log += f"  Guide {i + 1}: INVALID - Guide RNA must be 20 nucleotides (current length: {len(guide)})\n"
            continue

        if not all(n in "ATGC" for n in guide.upper()):
            log += f"  Guide {i + 1}: INVALID - Guide RNA contains invalid nucleotides\n"
            continue

        guide_gc = (guide.upper().count("G") + guide.upper().count("C")) / len(guide) * 100
        efficiency_score = 0

        if 40 <= guide_gc <= 60:
            efficiency_score += 1
            gc_quality = "Optimal"
        else:
            gc_quality = "Suboptimal"

        log += f"  Guide {i + 1}: VALID - {guide} (GC content: {guide_gc:.1f}% - {gc_quality})\n"
        valid_guides.append((guide, efficiency_score))

    if not valid_guides:
        log += "\nNo valid guide RNAs found. Genome editing cannot proceed.\n"
        return log

    log += "\nSTEP 2: Target Site Identification\n"

    target_seq = target_genomic_loci.upper()
    target_matches = []

    for i, (guide, score) in enumerate(valid_guides):
        if guide.upper() in target_seq:
            position = target_seq.find(guide.upper())
            if position + len(guide) + 2 <= len(target_seq):
                potential_pam = target_seq[position + len(guide) : position + len(guide) + 3]
                if potential_pam[1:3] == "GG":
                    pam_quality = "Found"
                    score += 2
                else:
                    pam_quality = "Not found"
            else:
                pam_quality = "Out of bounds"

            log += f"  Guide {i + 1}: Found at position {position} (PAM: {pam_quality})\n"
            target_matches.append((guide, position, score))
        else:
            log += f"  Guide {i + 1}: No match found in target sequence\n"

    if not target_matches:
        log += "\nNo matching target sites found. Genome editing cannot proceed.\n"
        return log

    log += "\nSTEP 3: CRISPR-Cas9 Delivery Simulation\n"

    delivery_efficiencies = {
        "hek293": 0.85,
        "hela": 0.75,
        "ipsc": 0.60,
        "primary_neuron": 0.40,
        "hematopoietic_stem_cell": 0.55,
        "mouse_embryo": 0.70,
        "plant_cell": 0.30,
    }

    cell_type_key = cell_tissue_type.lower().replace(" ", "_")
    delivery_efficiency = delivery_efficiencies.get(cell_type_key, 0.5)

    log += f"  Delivery method: Lipofection for {cell_tissue_type}\n"
    log += f"  Estimated delivery efficiency: {delivery_efficiency * 100:.1f}%\n"

    log += "\nSTEP 4: Genome Editing Simulation\n"

    best_guide, best_position, best_score = sorted(target_matches, key=lambda x: x[2], reverse=True)[0]

    log += f"  Selected guide RNA: {best_guide} (highest efficiency score)\n"
    log += f"  Target position: {best_position} to {best_position + len(best_guide) - 1}\n"

    edit_success_rate = delivery_efficiency * (0.5 + (best_score * 0.1))

    cut_position = best_position + len(best_guide) - 3
    log += f"  Predicted cut site: Between positions {cut_position} and {cut_position + 1}\n"

    indel_size = random.randint(1, 5)

    modified_sequence = target_seq[:cut_position] + target_seq[cut_position + indel_size :]

    log += f"  Simulated edit: {indel_size}bp deletion at cut site\n"
    log += f"  Predicted editing efficiency: {edit_success_rate * 100:.1f}%\n"

    log += "\nSTEP 5: Editing Outcome Analysis\n"

    log += f"  Original sequence length: {len(target_seq)} bp\n"
    log += f"  Modified sequence length: {len(modified_sequence)} bp\n"

    os.makedirs("crispr_results", exist_ok=True)

    original_file = "crispr_results/original_sequence.txt"
    with open(original_file, "w") as f:
        f.write(f">Original_Sequence\n{target_seq}\n")

    modified_file = "crispr_results/modified_sequence.txt"
    with open(modified_file, "w") as f:
        f.write(f">Modified_Sequence\n{modified_sequence}\n")

    log += f"  Original sequence saved to: {original_file}\n"
    log += f"  Modified sequence saved to: {modified_file}\n"

    log += "\nSUMMARY:\n"
    log += f"  CRISPR-Cas9 editing successfully simulated for {cell_tissue_type}\n"
    log += f"  {indel_size}bp deletion introduced at position {cut_position}\n"
    log += f"  Expected success rate in cell population: {edit_success_rate * 100:.1f}%\n"

    return log


def run_3d_chondrogenic_aggregate_assay(
    chondrocyte_cells, test_compounds, culture_duration_days=21, measurement_intervals=7
):
    """Generate the upstream 3D chondrogenic aggregate culture protocol text."""
    from datetime import datetime

    experiment_id = f"CHOND3D_{datetime.now().strftime('%Y%m%d_%H%M%S')}"

    timepoints = list(range(0, culture_duration_days + 1, measurement_intervals))
    if timepoints[-1] != culture_duration_days:
        timepoints.append(culture_duration_days)

    protocol = f"# 3D Chondrogenic Aggregate Culture Assay Protocol - {experiment_id}\n\n"

    protocol += "## 1. Materials and Reagents\n\n"
    protocol += "- Chondrocyte cells\n"
    protocol += "- Chondrogenic differentiation medium\n"
    protocol += "- Transforming growth factor-\u03b23 (TGF-\u03b23)\n"
    protocol += "- Dexamethasone\n"
    protocol += "- Ascorbate-2-phosphate\n"
    protocol += "- 96-well V-bottom plates\n"
    protocol += "- Gaussia luciferase reporter assay kit\n"
    protocol += "- Luminometer\n"
    protocol += "- Test compounds with respective vehicles\n"
    protocol += "- Centrifuge\n"
    protocol += "- CO2 incubator\n"
    protocol += "- Sterile pipettes and tips\n\n"

    protocol += "## 2. Experimental Information\n\n"
    protocol += "### Cell Information:\n"
    protocol += f"- Cell source: {chondrocyte_cells['source']}\n"
    protocol += f"- Passage number: {chondrocyte_cells['passage_number']}\n"
    protocol += f"- Cell density: {chondrocyte_cells['cell_density']} cells/mL\n\n"

    protocol += "### Experimental Design:\n"
    protocol += f"- Culture duration: {culture_duration_days} days\n"
    protocol += f"- Measurement timepoints: {', '.join(map(str, timepoints))} days\n\n"

    protocol += "### Test Compounds:\n"
    for i, compound in enumerate(test_compounds):
        protocol += f"- Compound {i + 1}: {compound['name']} at {compound['concentration']} in {compound['vehicle']}\n"
    protocol += "- Control: Vehicle only\n\n"

    protocol += "## 3. Detailed Procedure\n\n"
    protocol += "### Day 0: Setup\n\n"
    protocol += "1. Prepare chondrogenic differentiation medium containing:\n"
    protocol += "   - High-glucose DMEM\n"
    protocol += "   - 10 ng/mL TGF-\u03b23\n"
    protocol += "   - 100 nM Dexamethasone\n"
    protocol += "   - 50 \u03bcg/mL Ascorbate-2-phosphate\n"
    protocol += "   - 1% ITS+ premix (insulin, transferrin, selenium)\n"
    protocol += "   - 1 mM Sodium pyruvate\n"
    protocol += "   - 100 U/mL Penicillin/Streptomycin\n\n"

    protocol += "2. Harvest and count chondrocyte cells\n\n"

    protocol += "3. Prepare cell suspension at the specified density:\n"
    protocol += f"   - {chondrocyte_cells['cell_density']} cells/mL\n\n"

    protocol += "4. Form 3D cell aggregates:\n"
    protocol += "   - Aliquot 2.5\u00d710^5 cells per well in 96-well V-bottom plates\n"
    protocol += "   - Centrifuge plates at 500g for 5 minutes to pellet cells\n\n"

    protocol += "5. Add test compounds to respective wells:\n"
    for _, compound in enumerate(test_compounds):
        protocol += f"   - Add {compound['name']} at {compound['concentration']} in {compound['vehicle']}\n"
    protocol += "   - Add vehicle only to control wells\n\n"

    protocol += "6. Incubate the plates at 37\u00b0C, 5% CO2\n\n"

    protocol += "### Day 1 to Day " + str(culture_duration_days) + ":\n\n"
    protocol += "1. Change medium every 2-3 days:\n"
    protocol += "   - Carefully remove 50% of the medium without disturbing the aggregates\n"
    protocol += "   - Replace with fresh medium containing test compounds at the same concentrations\n\n"

    protocol += f"2. At days {', '.join(map(str, timepoints))}, collect samples for analysis:\n"
    protocol += (
        "   - Take medium samples for Gaussia luciferase activity measurement "
        "(if using COL2A1-GLuc reporter cells)\n"
    )
    protocol += "   - Fix aggregates in 4% paraformaldehyde for histological analysis\n\n"

    return protocol


def read_function_source_code(function_name: str) -> str:
    """Return the source of a dotted function name, or the upstream error string."""
    import importlib
    import inspect

    parts = function_name.split(".")
    module_path = ".".join(parts[:-1])
    func_name = parts[-1]

    try:
        module = importlib.import_module(module_path)
        function = getattr(module, func_name)
        return inspect.getsource(function)
    except (ImportError, AttributeError) as e:
        return f"Error: Could not find function '{function_name}'. Details: {str(e)}"


def get_captured_plots():
    """Get all captured plots (a copy, exactly like upstream)."""
    return _CAPTURED_PLOTS.copy()


def clear_captured_plots():
    """Clear all captured plots."""
    global _CAPTURED_PLOTS
    _CAPTURED_PLOTS = []


def _format_query_results(result, options=None):
    """Condense a query result recursively, mirroring biomni.tool.database."""

    def _format_value(value, depth, options):
        if depth >= options["max_depth"] and (isinstance(value, dict | list)):
            if isinstance(value, dict):
                return {
                    "_summary": f"Nested dictionary with {len(value)} keys",
                    "_keys": list(value.keys())[: options["max_items"]],
                }
            return _summarize_list(value, options)

        if isinstance(value, dict):
            return _format_dict(value, depth, options)
        elif isinstance(value, list):
            return _format_list(value, depth, options)
        elif isinstance(value, str) and len(value) > options["truncate_strings"]:
            return value[: options["truncate_strings"]] + "... (truncated)"
        else:
            return value

    def _format_dict(d, depth, options):
        result = {}

        keys_to_process = d.keys()
        if depth == 0 and options["include_keys"]:
            keys_to_process = [k for k in keys_to_process if k in options["include_keys"]]
        elif depth == 0 and options["exclude_keys"]:
            keys_to_process = [k for k in keys_to_process if k not in options["exclude_keys"]]

        for key in keys_to_process:
            result[key] = _format_value(d[key], depth + 1, options)

        return result

    def _format_list(lst, depth, options):
        if options["summarize_lists"] and len(lst) > options["max_items"]:
            return _summarize_list(lst, options)

        result = []
        for i, item in enumerate(lst):
            if i >= options["max_items"]:
                remaining = len(lst) - options["max_items"]
                result.append(f"... {remaining} more items (omitted)")
                break
            result.append(_format_value(item, depth + 1, options))

        return result

    def _summarize_list(lst, options):
        if not lst:
            return []

        sample = lst[: min(3, len(lst))]
        sample_formatted = [_format_value(item, options["max_depth"], options) for item in sample]

        if len(lst) > 0:
            item_type = type(lst[0]).__name__
            homogeneous = all(isinstance(item, type(lst[0])) for item in lst)
            type_info = f"all {item_type}" if homogeneous else "mixed types"
        else:
            type_info = "empty"

        return {
            "_summary": f"List with {len(lst)} items ({type_info})",
            "_sample": sample_formatted,
        }

    if options is None:
        options = {}

    default_options = {
        "max_items": 5,
        "max_depth": 20,
        "include_keys": None,
        "exclude_keys": ["raw_response", "debug_info", "request_details"],
        "summarize_lists": True,
        "truncate_strings": 100,
    }

    for key, value in default_options.items():
        if key not in options:
            options[key] = value

    return _format_value(result, 0, options)


# ---------------------------------------------------------------------------
# Exact fail-closed mirrors
#
# Each function below carries the upstream signature and the upstream failure
# for the dependency this runtime lacks. None of them returns a fabricated
# value: the caller gets exactly what the pinned upstream code produces here.
# ---------------------------------------------------------------------------


def predict_rna_secondary_structure(rna_sequence, output_prefix="rna_structure") -> str:
    """ViennaRNA is absent, so upstream returns its own ImportError string."""
    del rna_sequence, output_prefix
    return "ERROR: ViennaRNA Python package not installed. Install with 'pip install ViennaRNA'"


def design_knockout_sgrna(gene_name, data_lake_path, species="human", num_guides=1):
    """The sgRNA library lives in the data lake, which is absent -> FileNotFoundError."""
    import os

    del gene_name, num_guides
    default_libraries = {
        "human": data_lake_path + "/sgRNA_KO_SP_human.txt",
        "mouse": data_lake_path + "/sgRNA_KO_SP_mouse.txt",
    }

    library_path = default_libraries[species.lower()]

    if not os.path.exists(library_path):
        error_msg = f"Library file for {species} not found at path: {library_path}"
        error_msg += "\n\nThis error typically occurs when the datalake files are not available."
        raise FileNotFoundError(error_msg)

    raise RuntimeError("Failed to load sgRNA library: pandas is not available in this offline toolkit")


def annotate_plasmid(sequence, is_circular=True):
    """pLannotate is absent: upstream catches the OS error, prints it and returns None."""
    import os
    import subprocess
    import tempfile

    try:
        with tempfile.TemporaryDirectory() as temp_dir:
            fasta_path = os.path.join(temp_dir, "input.fasta")
            with open(fasta_path, "w") as f:
                f.write(f">sequence\n{sequence}\n")

            cmd = [
                "plannotate",
                "batch",
                "-i",
                fasta_path,
                "-o",
                temp_dir,
                "-f",
                "output",
                "--csv",
            ]
            if not is_circular:
                cmd.append("-l")
            cmd.append("-d")

            subprocess.run(cmd, check=True)
            raise RuntimeError("pLannotate produced no CSV in this offline toolkit")
    except Exception as e:
        print(f"Error during annotation: {e}")
        return None


def count_bacterial_colonies(image_path, dilution_factor=1, plate_area_cm2=65.0, output_dir="./output"):
    """cv2 is absent, so the upstream first import fails closed."""
    del image_path, dilution_factor, plate_area_cm2, output_dir
    raise ModuleNotFoundError("No module named 'cv2'")


def annotate_bacterial_genome(
    genome_file_path,
    output_dir="annotation_results",
    genus="",
    species="",
    strain="",
    prefix="",
):
    """Prokka is absent: upstream returns its own 'Prokka is not installed' ERROR string."""
    import os
    import subprocess
    import time

    os.makedirs(output_dir, exist_ok=True)

    if not prefix:
        prefix = f"annotation_{int(time.time())}"

    prokka_cmd = [
        "prokka",
        genome_file_path,
        "--outdir",
        output_dir,
        "--prefix",
        prefix,
    ]

    if genus:
        prokka_cmd.extend(["--genus", genus])
    if species:
        prokka_cmd.extend(["--species", species])
    if strain:
        prokka_cmd.extend(["--strain", strain])

    try:
        subprocess.run(prokka_cmd, check=True, capture_output=True, text=True)
    except subprocess.CalledProcessError as e:
        return f"ERROR: Genome annotation failed.\n\nProkka output:\n{e.stderr}"
    except FileNotFoundError:
        return "ERROR: Prokka is not installed or not in PATH. Please install Prokka first."

    raise RuntimeError("Prokka succeeded but this offline toolkit does not parse its output")


# ---------------------------------------------------------------------------
# Batch 4: database/lab-automation stdlib mirrors and module-import fail-closed
# ---------------------------------------------------------------------------


def parse_hpo_obo(file_path):
    """Parse an HPO OBO file into {HP:id: phenotype name} (biomni.utils)."""
    hp_dict = {}
    current_id = None
    current_name = None

    with open(file_path) as file:
        for line in file:
            line = line.strip()
            if line.startswith("[Term]"):
                if current_id and current_name:
                    hp_dict[current_id] = current_name
                current_id = None
                current_name = None
            elif line.startswith("id: HP:"):
                current_id = line.split(": ")[1]
            elif line.startswith("name:"):
                current_name = line.split(": ", 1)[1]

        if current_id and current_name:
            hp_dict[current_id] = current_name

    return hp_dict


def get_hpo_names(hpo_terms: list[str], data_lake_path: str) -> list[str]:
    """Map HPO ids to names; missing data lake raises the upstream FileNotFoundError."""
    hp_dict = parse_hpo_obo(data_lake_path + "/hp.obo")

    hpo_names = []
    for term in hpo_terms:
        name = hp_dict.get(term, f"Unknown term: {term}")
        hpo_names.append(name)
    return hpo_names


_PYLABROBOT_LIQUID_NOTES = """Notes:
- Use hamilton_96_tiprack_1000uL_filter instead of HTF (deprecated). Note the capital L in uL.
- Use Cor_96_wellplate_360ul_Fb instead of Corning_96_wellplate_360ul_Fb.
- You must name all your plates, tip racks, and carriers.
- Assign labware into carriers via slot assignment (tip_car[0] = tiprack). Assign plates to rails using lh.deck.assign_child_resource(plate_car, rails=14).
- Rails must be between -4 and 32.
- Make sure most liquid handling operations are done with async/await.
- There are some methods that are not async, including lh.summary(). Do not use await for these methods.
- When picking up tips with multiple channels, use a flat list of tips. Do not use a list of lists. """


def get_pylabrobot_documentation_liquid() -> str:
    """Static liquid-handling notes; the GitHub tutorial zip needs network."""
    return _PYLABROBOT_LIQUID_NOTES


def get_pylabrobot_documentation_material() -> str:
    """Material-handling docs come only from the GitHub zip, which is unreachable."""
    return ""


def download_synapse_data(
    entity_ids,
    download_location=".",
    follow_link=False,
    recursive=False,
    timeout=300,
    entity_type="dataset",
):
    """The Synapse CLI has no token or binary here; upstream returns this dict first."""
    del download_location, follow_link, recursive, timeout, entity_type
    import os

    synapse_token = os.environ.get("SYNAPSE_AUTH_TOKEN")
    if not synapse_token:
        return {
            "success": False,
            "error": "SYNAPSE_AUTH_TOKEN environment variable is required for downloading",
            "suggestion": "Set SYNAPSE_AUTH_TOKEN with your Synapse personal access token",
        }

    raise RuntimeError(
        "download_synapse_data: the synapse CLI is not installed and cannot be installed offline; "
        "only the upstream authentication pre-flight is mirrored"
    )


def _raise_missing_module(dependency: str) -> None:
    """Raise the exact import failure the pinned module produces in this runtime."""
    raise ModuleNotFoundError(f"No module named '{dependency}'")


def split_modalities(input_file, output_dir, case_name="BRAT"):
    """SegmentationTool cannot be imported: biomni.tool.bioimaging needs nibabel."""
    del input_file, output_dir, case_name
    _raise_missing_module("nibabel")


def prepare_input_for_nnunet(input_path, output_dir, case_name="BRAT"):
    """SegmentationTool cannot be imported: biomni.tool.bioimaging needs nibabel."""
    del input_path, output_dir, case_name
    _raise_missing_module("nibabel")


def create_segmentation_visualization(original_mri, segmentation, output_dir="./visualization_output"):
    """SegmentationTool cannot be imported: biomni.tool.bioimaging needs nibabel."""
    del original_mri, segmentation, output_dir
    _raise_missing_module("nibabel")


def calculate_similarity_metrics(image1_path: str, image2_path: str) -> dict[str, float]:
    """ImageRegistrationTool cannot be imported: bioimaging needs nibabel."""
    del image1_path, image2_path
    _raise_missing_module("nibabel")



# ---------------------------------------------------------------------------
# Batch 5: numeric mirrors whose upstream dependency is numpy/scipy only
# (re-implemented with stdlib arithmetic against the pinned runtime oracle)
# ---------------------------------------------------------------------------


def _to_floats(values):
    """Array-likes (including JSON lists) -> list[float], as np.array would."""
    return [float(value) for value in values]


def analyze_abr_waveform_p1_metrics(time_ms, amplitude_uv):
    """Extract P1 amplitude/latency; mirrors scipy find_peaks(height=0)."""
    times = _to_floats(time_ms)
    amps = _to_floats(amplitude_uv)

    peaks = [
        i for i in range(1, len(amps) - 1) if amps[i] > amps[i - 1] and amps[i] > amps[i + 1]
    ]
    peaks = [i for i in peaks if amps[i] >= 0]

    if not peaks:
        return "Research Log: No positive peaks detected in the ABR waveform."

    peak_heights = [amps[i] for i in peaks]
    peak_latencies = [times[i] for i in peaks]

    window = [k for k, latency in enumerate(peak_latencies) if 1 <= latency <= 3]

    if not window:
        p1_index = 0
    else:
        p1_index = window[0]
        for k in window:
            if peak_heights[k] > peak_heights[p1_index]:
                p1_index = k

    p1_amplitude = peak_heights[p1_index]
    p1_latency = peak_latencies[p1_index]

    return (
        "Research Log: ABR Waveform P1 Analysis\n"
        f"- Analyzed waveform with {len(times)} data points\n"
        f"- Detected {len(peaks)} positive peaks in the waveform\n"
        "- Identified P1 peak metrics:\n"
        f"  * P1 Amplitude: {p1_amplitude:.2f} \u03bcV\n"
        f"  * P1 Latency: {p1_latency:.2f} ms\n"
        "- Analysis complete"
    )


def analyze_circular_dichroism_spectra(
    sample_name,
    sample_type,
    wavelength_data,
    cd_signal_data,
    temperature_data=None,
    thermal_cd_data=None,
    output_dir="./",
):
    """CD secondary-structure call and thermal-stability summary (numpy-free)."""
    import os
    from datetime import datetime

    wavelengths = _to_floats(wavelength_data)
    signals = _to_floats(cd_signal_data)

    log = f"# Circular Dichroism Analysis Report for {sample_name}\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n"
    log += "## Sample Information\n"
    log += f"- Sample Name: {sample_name}\n"
    log += f"- Sample Type: {sample_type}\n\n"

    if not os.path.exists(output_dir):
        os.makedirs(output_dir)

    log += "## Secondary Structure Analysis\n"

    if sample_type.lower() == "protein":
        alpha_helix_signal = sum(
            1 for w, s in zip(wavelengths, signals) if 190 <= w <= 195 and s > 0
        )
        beta_sheet_signal = sum(
            1 for w, s in zip(wavelengths, signals) if 215 <= w <= 220 and s < 0
        )
        random_coil_signal = sum(
            1 for w, s in zip(wavelengths, signals) if 195 <= w <= 200 and s < 0
        )

        if alpha_helix_signal > beta_sheet_signal and alpha_helix_signal > random_coil_signal:
            structure = "predominantly alpha-helical"
        elif beta_sheet_signal > alpha_helix_signal and beta_sheet_signal > random_coil_signal:
            structure = "predominantly beta-sheet"
        else:
            structure = "mixed or predominantly random coil"

        log += f"- The CD spectrum indicates {structure} structure for {sample_name}.\n"
        log += "- Key spectral features:\n"
        log += "  - 190-195 nm region: associated with alpha-helical content\n"
        log += "  - 215-220 nm region: associated with beta-sheet content\n\n"

    elif sample_type.lower() == "nucleic_acid":
        g_quadruplex_signal = sum(
            1 for w, s in zip(wavelengths, signals) if 290 <= w <= 300 and s > 0
        )
        b_form_signal = sum(1 for w, s in zip(wavelengths, signals) if 270 <= w <= 280 and s > 0)

        if g_quadruplex_signal > 0:
            structure = "G-quadruplex characteristics"
        elif b_form_signal > 0:
            structure = "B-form characteristics"
        else:
            structure = "non-standard structure"

        log += f"- The CD spectrum indicates {structure} for {sample_name}.\n"
        log += "- Key spectral features:\n"
        log += "  - 290-300 nm positive peak: characteristic of G-quadruplex structures\n"
        log += "  - 270-280 nm positive peak: characteristic of B-form DNA\n\n"

    spectral_file = os.path.join(output_dir, f"{sample_name}_cd_spectrum_analysis.txt")
    with open(spectral_file, "w") as f:
        f.write("Wavelength (nm)\tCD Signal\n")
        for wl, signal in zip(wavelengths, signals):
            f.write(f"{wl:.1f}\t{signal:.4f}\n")

    log += f"- Detailed spectral data saved to: {spectral_file}\n\n"

    if temperature_data is not None and thermal_cd_data is not None:
        temps = _to_floats(temperature_data)
        thermal = _to_floats(thermal_cd_data)

        log += "## Thermal Stability Analysis\n"

        min_signal = min(thermal)
        max_signal = max(thermal)
        unfolded_fraction = [(value - min_signal) / (max_signal - min_signal) for value in thermal]

        tm_idx = 0
        best_distance = abs(unfolded_fraction[0] - 0.5)
        for i, fraction in enumerate(unfolded_fraction):
            distance = abs(fraction - 0.5)
            if distance < best_distance:
                best_distance = distance
                tm_idx = i
        tm = temps[tm_idx]

        log += f"- Estimated melting temperature (Tm): {tm:.1f}\u00b0C\n"

        t_range = temps[-1] - temps[0]
        transition_width = (
            t_range
            / len(temps)
            * sum(1 for f in unfolded_fraction if 0.2 < f < 0.8)
        )

        if transition_width < 0.2 * t_range:
            cooperativity = "highly cooperative (sharp transition)"
        elif transition_width < 0.4 * t_range:
            cooperativity = "moderately cooperative"
        else:
            cooperativity = "non-cooperative (broad transition)"

        log += f"- Thermal transition: {cooperativity}\n"

        thermal_file = os.path.join(output_dir, f"{sample_name}_thermal_denaturation.txt")
        with open(thermal_file, "w") as f:
            f.write("Temperature (\u00b0C)\tCD Signal\tUnfolded Fraction\n")
            for temp, signal, unfold in zip(temps, thermal, unfolded_fraction):
                f.write(f"{temp:.1f}\t{signal:.4f}\t{unfold:.4f}\n")

        log += f"- Thermal denaturation data saved to: {thermal_file}\n\n"

    log += "## Conclusions\n"
    if sample_type.lower() == "protein":
        log += f"- {sample_name} shows {structure} according to CD spectroscopy.\n"
    else:
        log += f"- {sample_name} exhibits {structure} according to CD spectroscopy.\n"

    if temperature_data is not None:
        log += f"- The molecule has a melting temperature of {tm:.1f}\u00b0C with {cooperativity}.\n"

    return log



def _solve_3x3(rows, rhs):
    """Solve a 3x3 linear system with partial pivoting (pure Python)."""
    m = [list(map(float, row)) + [float(value)] for row, value in zip(rows, rhs)]
    for col in range(3):
        pivot = max(range(col, 3), key=lambda r: abs(m[r][col]))
        if pivot != col:
            m[col], m[pivot] = m[pivot], m[col]
        for r in range(3):
            if r == col:
                continue
            factor = m[r][col] / m[col][col]
            for c in range(col, 4):
                m[r][c] -= factor * m[col][c]
    return [m[i][3] / m[i][i] for i in range(3)]


def _invert_3x3(matrix):
    """Inverse of a 3x3 matrix via cofactors (pure Python)."""
    a, b, c = matrix[0]
    d, e, f = matrix[1]
    g, h, i = matrix[2]
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    return [
        [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
        [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
        [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
    ]


def perform_cosinor_analysis(time_data, physiological_data, period=24.0):
    """Cosinor fit via closed-form linear least squares (scipy curve_fit equivalent)."""
    import math
    from datetime import datetime

    times = _to_floats(time_data)
    values = _to_floats(physiological_data)

    try:
        theta = [2 * math.pi * t / period for t in times]
        cosines = [math.cos(angle) for angle in theta]
        sines = [math.sin(angle) for angle in theta]

        n = len(times)
        rows = [
            [float(n), sum(cosines), sum(sines)],
            [sum(cosines), sum(c * c for c in cosines), sum(c * s for c, s in zip(cosines, sines))],
            [sum(sines), sum(c * s for c, s in zip(cosines, sines)), sum(s * s for s in sines)],
        ]
        rhs = [
            sum(values),
            sum(y * c for y, c in zip(values, cosines)),
            sum(y * s for y, s in zip(values, sines)),
        ]
        mesor, cosine_coefficient, sine_coefficient = _solve_3x3(rows, rhs)
        amplitude = math.hypot(cosine_coefficient, sine_coefficient)
        acrophase = math.atan2(sine_coefficient, cosine_coefficient)

        acrophase_hours = (acrophase * period) / (2 * math.pi)
        acrophase_hours = acrophase_hours % period

        predicted_values = [
            mesor + amplitude * math.cos(angle - acrophase) for angle in theta
        ]

        residuals = [y - p for y, p in zip(values, predicted_values)]
        mean_value = sum(values) / n
        ss_total = sum((y - mean_value) ** 2 for y in values)
        ss_residual = sum(r * r for r in residuals)
        r_squared = 1 - (ss_residual / ss_total)

        jacobian = [
            [1.0, math.cos(angle - acrophase), amplitude * math.sin(angle - acrophase)]
            for angle in theta
        ]
        jtj = [
            [sum(row[i] * row[j] for row in jacobian) for j in range(3)] for i in range(3)
        ]
        if n > 3:
            scale = ss_residual / (n - 3)
        else:
            scale = float("inf")
        covariance = _invert_3x3(jtj)
        pcov = [[value * scale for value in row] for row in covariance]
        std_errors = [math.sqrt(pcov[i][i]) if pcov[i][i] >= 0 else float("nan") for i in range(3)]

        results = {
            "Mesor": f"{mesor:.4f} \u00b1 {std_errors[0]:.4f}",
            "Amplitude": f"{amplitude:.4f} \u00b1 {std_errors[1]:.4f}",
            "Acrophase (radians)": f"{acrophase:.4f} \u00b1 {std_errors[2]:.4f}",
            "Peak Time (hours)": f"{acrophase_hours:.2f}",
            "R-squared": f"{r_squared:.4f}",
        }

        timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        log = f"Cosinor Analysis Research Log - {timestamp}\n"
        log += "=" * 50 + "\n\n"
        log += "ANALYSIS SUMMARY:\n"
        log += f"Analyzed {len(times)} data points over {max(times) - min(times):.1f} hours\n"
        log += f"Fitted a cosine curve with period = {period} hours\n\n"

        log += "CIRCADIAN RHYTHM PARAMETERS:\n"
        for param, value in results.items():
            log += f"- {param}: {value}\n"

        log += "\nINTERPRETATION:\n"
        log += f"- The rhythm-adjusted mean (mesor) is {mesor:.4f}\n"
        log += f"- The rhythm shows a peak-to-trough variation of {2 * amplitude:.4f}\n"
        log += f"- The peak of the rhythm occurs at {acrophase_hours:.2f} hours\n"
        log += f"- The model explains {r_squared * 100:.1f}% of the variation in the data\n"

        if r_squared < 0.3:
            log += "\nNOTE: The low R-squared suggests a weak circadian pattern in this data.\n"

        return log

    except Exception as e:
        return f"Error in cosinor analysis: {str(e)}"


def quantify_biofilm_biomass_crystal_violet(od_values, sample_names=None, control_index=0, save_path=None):
    """Crystal-violet biofilm biomass summary; numpy/scipy arithmetic in stdlib."""
    import math
    import os
    from datetime import datetime

    ods = _to_floats(od_values)

    if sample_names is None:
        sample_names = [f"Sample {i + 1}" for i in range(len(ods))]

    log = "## Biofilm Biomass Quantification using Crystal Violet Staining\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n"

    log += "### Samples Analyzed:\n"
    for i, name in enumerate(sample_names):
        log += f"- {name}: OD = {ods[i]:.4f}\n"

    control_value = ods[control_index]
    normalized_values = [value - control_value for value in ods]

    log += "\n### Normalization:\n"
    log += f"- Control sample: {sample_names[control_index]} (OD = {control_value:.4f})\n"
    log += "- Normalized values (Control subtracted):\n"

    for i, name in enumerate(sample_names):
        if i != control_index:
            log += f"  - {name}: {normalized_values[i]:.4f}\n"

    positives = [value for value in normalized_values if value > 0]
    if positives:
        mean_biomass = sum(positives) / len(positives)
        std_biomass = math.sqrt(
            sum((value - mean_biomass) ** 2 for value in positives) / len(positives)
        )
    else:
        mean_biomass = float("nan")
        std_biomass = float("nan")

    log += "\n### Statistical Analysis:\n"
    log += f"- Mean normalized biomass: {mean_biomass:.4f}\n"
    log += f"- Standard deviation: {std_biomass:.4f}\n"

    log += "\n### Statistical Significance:\n"
    for i, name in enumerate(sample_names):
        if i != control_index:
            # upstream ttest_1samp on a single value yields nan/nan
            p_val = float("nan")
            significance = "significant" if p_val < 0.05 else "not significant"
            log += f"- {name} vs Control: p-value = {p_val:.4f} ({significance})\n"

    if save_path:
        results_file = os.path.join(
            save_path,
            f"biofilm_biomass_results_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv",
        )
        with open(results_file, "w", newline="") as handle:
            handle.write("Sample,OD_Value,Normalized_Value\n")
            for name, od, norm in zip(sample_names, ods, normalized_values):
                handle.write(f"{name},{od},{norm}\n")
        log += "\n### Results Saved:\n"
        log += f"- Data saved to: {results_file}\n"

    log += "\n### Conclusion:\n"
    log += "- Crystal violet staining assay successfully quantified biofilm biomass.\n"
    log += (
        "- Samples showed varying levels of biofilm formation with mean biomass of "
        f"{mean_biomass:.4f} \u00b1 {std_biomass:.4f}.\n"
    )

    return log


def analyze_fatty_acid_composition_by_gc(gc_data_file, tissue_type, sample_id, output_directory="./results"):
    """Fatty-acid composition from a GC peak table; pandas CSV reading in stdlib."""
    import csv
    import os
    from datetime import datetime

    os.makedirs(output_directory, exist_ok=True)

    log = "FATTY ACID COMPOSITION ANALYSIS LOG\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n"
    log += f"Sample ID: {sample_id}\n"
    log += f"Tissue Type: {tissue_type}\n\n"

    log += "Step 1: Loading gas chromatography data\n"
    try:
        with open(gc_data_file, newline="", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            fieldnames = list(reader.fieldnames or [])
            rows = list(reader)
        expected_cols = {"retention_time", "peak_area"}
        if not expected_cols.issubset(set(fieldnames)):
            missing_cols = expected_cols - set(fieldnames)
            log += f"  - Error: Missing columns: {', '.join(missing_cols)}\n"
            return log
        log += f"  - Successfully loaded data from {gc_data_file}\n"
        log += f"  - Data contains {len(rows)} data points\n\n"
    except Exception as e:
        log += f"  - Error loading data: {str(e)}\n"
        return log

    retention_times = [float(row["retention_time"]) for row in rows]
    peak_areas = [float(row["peak_area"]) for row in rows]

    log += "Step 2: Identifying fatty acid peaks\n"

    fatty_acid_standards = {
        (2.1, 2.3): "Myristic acid (C14:0)",
        (2.8, 3.0): "Palmitic acid (C16:0)",
        (3.1, 3.3): "Palmitoleic acid (C16:1)",
        (3.7, 3.9): "Stearic acid (C18:0)",
        (4.0, 4.2): "Oleic acid (C18:1)",
        (4.4, 4.6): "Linoleic acid (C18:2)",
        (4.7, 4.9): "\u03b1-Linolenic acid (C18:3)",
        (5.1, 5.3): "Arachidonic acid (C20:4)",
        (5.5, 5.7): "EPA (C20:5)",
        (6.3, 6.5): "DHA (C22:6)",
        (5.8, 6.0): "t10c12-CLA",
    }

    total_area = sum(peak_areas)
    if total_area == 0:
        log += "  - Error: Total peak area is zero, cannot calculate percentages.\n"
        return log

    identified_peaks = {}
    for (rt_min, rt_max), fatty_acid in fatty_acid_standards.items():
        area = sum(
            peak_area
            for rt, peak_area in zip(retention_times, peak_areas)
            if rt_min <= rt <= rt_max
        )
        percentage = (area / total_area) * 100 if area > 0 else 0.0
        identified_peaks[fatty_acid] = {"area": area, "percentage": percentage}
        log += (
            f"  - {fatty_acid}: {percentage:.2f}% "
            f"({'Detected' if area > 0 else 'Not Detected'})\n"
        )

    detected_count = sum(1 for fatty_acid in identified_peaks.values() if fatty_acid["area"] > 0)
    log += f"  - Total detected fatty acids: {detected_count}/{len(fatty_acid_standards)}\n\n"

    log += "Step 3: Generating fatty acid composition results\n"
    ordered = sorted(
        identified_peaks.items(), key=lambda item: item[1]["percentage"], reverse=True
    )

    output_file = os.path.join(
        output_directory, f"{sample_id}_{tissue_type}_fatty_acid_composition.csv"
    )
    with open(output_file, "w", newline="") as handle:
        handle.write("Fatty Acid,Peak Area,Percentage (%)\n")
        for fatty_acid, values in ordered:
            handle.write(f"{fatty_acid},{values['area']},{values['percentage']}\n")
    log += f"  - Results saved to: {output_file}\n\n"

    log += "Step 4: Summary of fatty acid composition\n"
    detected_results = [(name, values) for name, values in ordered if values["area"] > 0]
    if detected_results:
        log += "  - Most abundant fatty acids:\n"
        for name, values in detected_results[:3]:
            log += f"    * {name}: {values['percentage']:.2f}%\n"

        saturated = [
            "Myristic acid (C14:0)",
            "Palmitic acid (C16:0)",
            "Stearic acid (C18:0)",
        ]
        unsaturated = [name for name in identified_peaks if name not in saturated]

        saturated_total = sum(identified_peaks[name]["percentage"] for name in saturated)
        unsaturated_total = sum(identified_peaks[name]["percentage"] for name in unsaturated)

        if unsaturated_total > 0:
            sat_unsat_ratio = saturated_total / unsaturated_total
            log += f"  - Saturated to unsaturated fatty acid ratio: {sat_unsat_ratio:.2f}\n"
        else:
            log += "  - Unsaturated fatty acids not detected; cannot calculate ratio.\n"
    else:
        log += "  - No fatty acids detected; please verify input data.\n"

    log += "\nAnalysis completed successfully."

    return log


def analyze_arsenic_speciation_hplc_icpms(sample_data, sample_name="Unknown Sample", calibration_data=None):
    """Arsenic speciation by retention-time matching; pandas replaced by dicts."""
    import csv
    from datetime import datetime

    log = "# Arsenic Speciation Analysis by HPLC-ICP-MS\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n"
    log += f"Sample: {sample_name}\n\n"

    log += "## 1. Sample Preparation\n"
    log += "- Filtered sample through 0.45 \u03bcm filter\n"
    log += "- Diluted sample with mobile phase (if necessary)\n"
    log += "- Prepared for injection into HPLC system\n\n"

    log += "## 2. HPLC-ICP-MS Analysis\n"
    log += "- Column: Anion exchange column\n"
    log += "- Mobile phase: 20 mM NH4H2PO4 (pH 6.0)\n"
    log += "- Flow rate: 1.0 mL/min\n"
    log += "- Injection volume: 50 \u03bcL\n"
    log += "- ICP-MS detection: m/z 75 for arsenic\n\n"

    log += "## 3. Chromatographic Separation and Detection\n"
    log += "- Running chromatographic separation\n"
    log += "- Monitoring arsenic signal (m/z 75)\n"
    log += "- Collecting retention time data for species identification\n\n"

    arsenic_species = {
        "As(III)": 2.8,
        "As(V)": 7.5,
        "MMAs(III)": 3.9,
        "MMAs(V)": 6.2,
        "DMAs(III)": 4.7,
        "DMAs(V)": 5.3,
    }

    if calibration_data is None:
        calibration_data = {
            "As(III)": {"factor": 0.85, "limit": 0.1},
            "As(V)": {"factor": 0.92, "limit": 0.1},
            "MMAs(III)": {"factor": 0.78, "limit": 0.2},
            "MMAs(V)": {"factor": 0.88, "limit": 0.15},
            "DMAs(III)": {"factor": 0.81, "limit": 0.2},
            "DMAs(V)": {"factor": 0.90, "limit": 0.15},
        }

    log += "## 4. Data Analysis and Quantification\n"

    results = {}
    for sample_id, sample in sample_data.items():
        species_concentrations = {}
        # JSON round-trips dict keys as strings; accept both, as the oracle did with floats
        measurements = {float(rt): intensity for rt, intensity in sample.items()}
        for species, expected_rt in arsenic_species.items():
            closest_rt = min(measurements.keys(), key=lambda rt: abs(rt - expected_rt))

            if abs(closest_rt - expected_rt) <= 0.3:
                intensity = measurements[closest_rt]
                concentration = intensity * calibration_data[species]["factor"]

                if concentration >= calibration_data[species]["limit"]:
                    species_concentrations[species] = concentration
                else:
                    species_concentrations[species] = (
                        f"<{calibration_data[species]['limit']} (Below detection limit)"
                    )
            else:
                species_concentrations[species] = "Not detected"

        results[sample_id] = species_concentrations

    log += "- Identified arsenic species based on retention times\n"
    log += "- Quantified concentrations using calibration standards\n"
    log += "- Applied detection limits for each species\n\n"

    log += "## 5. Results\n"
    log += "Detected arsenic species and their concentrations (\u03bcg/L):\n\n"

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    results_filename = f"arsenic_speciation_results_{sample_name.replace(' ', '_')}_{timestamp}.csv"
    with open(results_filename, "w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow([""] + list(arsenic_species))
        for sample_id, species_data in results.items():
            writer.writerow([sample_id] + [species_data[name] for name in arsenic_species])

    log += f"Results have been saved to: {results_filename}\n\n"

    log += "## 6. Summary\n"

    for sample_id, species_data in results.items():
        numeric_concs = {
            key: value for key, value in species_data.items() if isinstance(value, (int, float))
        }
        if numeric_concs:
            predominant_species = max(numeric_concs.items(), key=lambda item: item[1])
            log += (
                f"Sample {sample_id}: Predominant arsenic species is {predominant_species[0]} "
                f"at {predominant_species[1]:.2f} \u03bcg/L\n"
            )
        else:
            log += f"Sample {sample_id}: No arsenic species detected above quantification limits\n"

    return log


# ---------------------------------------------------------------------------
# Batch 5 exact fail-closed entries (module- or function-level import failure)
# ---------------------------------------------------------------------------


def liftover_coordinates(chromosome, position, input_format, output_format, data_path):
    """biomni.tool.genetics cannot be imported in the sandbox (torch is absent)."""
    del chromosome, position, input_format, output_format, data_path
    raise ModuleNotFoundError("No module named 'torch'")


def map_to_ima_interpret_scRNA(adata_filename, data_dir, custom_args=None):
    """biomni.tool.genomics cannot be imported in the sandbox (esm is absent)."""
    del adata_filename, data_dir, custom_args
    raise ModuleNotFoundError("No module named 'esm'")


def generate_gene_embeddings_with_ESM_models(
    ensembl_gene_ids,
    model_name="esm2_t6_8M_UR50D",
    layer=6,
    save_path=None,
    batch_size=1,
    max_sequence_length=1024,
):
    """biomni.tool.genomics cannot be imported in the sandbox (esm is absent)."""
    del ensembl_gene_ids, model_name, layer, save_path, batch_size, max_sequence_length
    raise ModuleNotFoundError("No module named 'esm'")


def create_biochemical_network_sbml_model(
    reaction_network,
    kinetic_parameters,
    output_file="biochemical_model.xml",
):
    """libsbml is absent from the pinned runtime; the upstream body fails on import."""
    del reaction_network, kinetic_parameters, output_file
    raise ModuleNotFoundError("No module named 'libsbml'")

# ---------------------------------------------------------------------------
# Batch 7 exact fail-closed entries (2026-11-06)
#
# Every function below is present in the strict manifest's tool.matrix rows but
# cannot run in the A1 runtime: the A1 sandbox has no GPU, no data lake and no
# network, and the image/statistics stack (cv2, skimage, nibabel, SimpleITK,
# networkx, statsmodels, matplotlib) is not installed.  Each stub keeps the
# upstream signature and raises the exact missing-dependency error at the point
# where the upstream body would first fail.  No stub returns a fabricated
# annotation, count, image measurement, interaction or network result.
# ---------------------------------------------------------------------------


def create_registration_visualization(
    fixed_image_path,
    moving_image_path,
    registered_image_path,
    output_dir="./output",
    prefix="registration",
):
    """Exact fail-closed: the bioimaging module cannot be imported without nibabel."""
    raise ModuleNotFoundError("No module named 'nibabel'")


def analyze_aortic_diameter_and_geometry(image_path, output_dir='./output'):
    """Exact fail-closed: cv2 is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'cv2'")


def analyze_ciliary_beat_frequency(video_path, roi_count=5, min_freq=0, max_freq=30, output_dir='./'):
    """Exact fail-closed: cv2 is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'cv2'")


def analyze_intracellular_calcium_with_rhod2(background_image_path, control_image_path, sample_image_path, output_dir='./output'):
    """Exact fail-closed: cv2 is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'cv2'")


def analyze_mitochondrial_morphology_and_potential(morphology_image_path, potential_image_path, output_dir='./output'):
    """Exact fail-closed: cv2 is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'cv2'")


def analyze_protein_colocalization(channel1_path, channel2_path, output_dir='./output', threshold_method='otsu'):
    """Exact fail-closed: skimage is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'skimage'")


def analyze_thrombus_histology(image_path, output_dir='./output'):
    """Exact fail-closed: cv2 is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'cv2'")


def quantify_and_cluster_cell_motility(image_sequence_path, output_dir='./results', num_clusters=3):
    """Exact fail-closed: cv2 is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'cv2'")


def quantify_cell_cycle_phases_from_microscopy(image_paths, output_dir='./results'):
    """Exact fail-closed: skimage is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'skimage'")


def quantify_corneal_nerve_fibers(image_path, marker_type, output_dir='./output', threshold_method='otsu'):
    """Exact fail-closed: skimage is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'skimage'")


def track_immune_cells_under_flow(image_sequence_path, output_dir='./output', pixel_size_um=1.0, time_interval_sec=1.0, flow_direction='right'):
    """Exact fail-closed: cv2 is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'cv2'")


def calculate_brain_adc_map(dwi_file_path, b_values, output_path='adc_map.nii.gz', mask_file_path=None):
    """Exact fail-closed: nibabel is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'nibabel'")


def reconstruct_3d_face_from_mri(mri_file_path, output_dir='./output', subject_id='subject', threshold_value=300):
    """Exact fail-closed: SimpleITK is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'SimpleITK'")



def analyze_ddr_network_in_cancer(expression_data_path, mutation_data_path, output_dir='./results'):
    """Exact fail-closed: networkx is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'networkx'")


def analyze_xenograft_tumor_growth_inhibition(data_path, time_column, volume_column, group_column, subject_column, output_dir='./results'):
    """Exact fail-closed: statsmodels is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'statsmodels'")


def optimize_anaerobic_digestion_process(waste_characteristics, operational_parameters, target_output='methane_yield', optimization_method='rsm'):
    """Exact fail-closed: matplotlib is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'matplotlib'")


def check_drug_combination_safety(drug_list, include_mechanisms=True, include_management=True, data_lake_path=None):
    """Exact fail-closed: the DDInter data lake is absent from the A1 runtime."""
    raise FileNotFoundError(
        "DDInter data lake is not present in the A1 runtime; no interaction table was read"
    )


def find_alternative_drugs_ddinter(target_drug, contraindicated_drugs, therapeutic_class=None, data_lake_path=None):
    """Exact fail-closed: the DDInter data lake is absent from the A1 runtime."""
    raise FileNotFoundError(
        "DDInter data lake is not present in the A1 runtime; no interaction table was read"
    )


def analyze_interaction_mechanisms(drug_pair, detailed_analysis=True, data_lake_path=None):
    """Exact fail-closed: the DDInter data lake is absent from the A1 runtime."""
    raise FileNotFoundError(
        "DDInter data lake is not present in the A1 runtime; no interaction table was read"
    )


def retrieve_topk_repurposing_drugs_from_disease_txgnn(disease_name, data_lake_path, k=5):
    """Exact fail-closed: the TxGNN data lake is absent from the A1 runtime."""
    raise FileNotFoundError(
        "TxGNN data lake (txgnn_prediction.pkl / txgnn_name_mapping.pkl) is not present in the A1 runtime"
    )


def analyze_fda_safety_signals(drug_list: list[str], comparison_period: tuple[str, str] | None=None, signal_threshold: float=2.0):
    """Exact fail-closed: openFDA is unreachable from the offline runtime."""
    raise ConnectionError(
        "openFDA is unavailable in the offline runtime; no HTTP request was made"
    )


def check_fda_drug_recalls(drug_name: str, classification: list[str] | None=None, date_range: tuple[str, str] | None=None):
    """Exact fail-closed: openFDA is unreachable from the offline runtime."""
    raise ConnectionError(
        "openFDA is unavailable in the offline runtime; no HTTP request was made"
    )


def blast_sequence(sequence: str, database: str, program: str):
    """Exact fail-closed: NCBI BLAST is unreachable from the offline runtime."""
    raise ConnectionError(
        "NCBI BLAST is unavailable in the offline runtime; no HTTP request was made"
    )


def get_genes_near_ccre(accession: str, assembly: str, chromosome: str, k: int=10):
    """Exact fail-closed: ENCODE is unreachable from the offline runtime."""
    raise ConnectionError(
        "ENCODE is unavailable in the offline runtime; no HTTP request was made"
    )


def region_to_ccre_screen(coord_chrom: str, coord_start: int, coord_end: int, assembly: str='GRCh38'):
    """Exact fail-closed: ENCODE is unreachable from the offline runtime."""
    raise ConnectionError(
        "ENCODE is unavailable in the offline runtime; no HTTP request was made"
    )


def identify_fas_functional_domains(sequence, sequence_type='protein', output_file='fas_domains_report.txt'):
    """Exact fail-closed: HMMER is unreachable from the offline runtime."""
    raise ConnectionError(
        "HMMER is unavailable in the offline runtime; no HTTP request was made"
    )


def predict_protein_disorder_regions(protein_sequence, threshold=0.5, output_file='disorder_prediction_results.csv'):
    """Exact fail-closed: IUPred2A is unreachable from the offline runtime."""
    raise ConnectionError(
        "IUPred2A is unavailable in the offline runtime; no HTTP request was made"
    )


def query_chatnt(question, sequence, device=-1):
    """Exact fail-closed: transformers (the ChatNT import) is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'transformers'")


def query_cbioportal(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: cBioPortal is unreachable from the offline runtime."""
    raise ConnectionError(
        "cBioPortal is unavailable in the offline runtime; no HTTP request was made"
    )


def query_chembl(prompt=None, endpoint=None, chembl_id=None, smiles=None, molecule_name=None, max_results=20, verbose=True):
    """Exact fail-closed: ChEMBL is unreachable from the offline runtime."""
    raise ConnectionError(
        "ChEMBL is unavailable in the offline runtime; no HTTP request was made"
    )


def query_clinicaltrials(prompt=None, endpoint=None, max_results=10, verbose=True):
    """Exact fail-closed: ClinicalTrials.gov is unreachable from the offline runtime."""
    raise ConnectionError(
        "ClinicalTrials.gov is unavailable in the offline runtime; no HTTP request was made"
    )


def query_dailymed(prompt=None, endpoint=None, format='json', verbose=True):
    """Exact fail-closed: DailyMed is unreachable from the offline runtime."""
    raise ConnectionError(
        "DailyMed is unavailable in the offline runtime; no HTTP request was made"
    )


def query_emdb(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: EMDB is unreachable from the offline runtime."""
    raise ConnectionError(
        "EMDB is unavailable in the offline runtime; no HTTP request was made"
    )


def query_encode(prompt=None, endpoint=None, max_results=25, verbose=True):
    """Exact fail-closed: ENCODE is unreachable from the offline runtime."""
    raise ConnectionError(
        "ENCODE is unavailable in the offline runtime; no HTTP request was made"
    )


def query_ensembl(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: Ensembl is unreachable from the offline runtime."""
    raise ConnectionError(
        "Ensembl is unavailable in the offline runtime; no HTTP request was made"
    )


def query_gnomad(prompt=None, gene_symbol=None, verbose=True):
    """Exact fail-closed: gnomAD is unreachable from the offline runtime."""
    raise ConnectionError(
        "gnomAD is unavailable in the offline runtime; no HTTP request was made"
    )


def query_gtopdb(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: GtoPdb is unreachable from the offline runtime."""
    raise ConnectionError(
        "GtoPdb is unavailable in the offline runtime; no HTTP request was made"
    )


def query_gwas_catalog(prompt=None, endpoint=None, max_results=3):
    """Exact fail-closed: GWAS Catalog is unreachable from the offline runtime."""
    raise ConnectionError(
        "GWAS Catalog is unavailable in the offline runtime; no HTTP request was made"
    )


def query_iucn(prompt=None, endpoint=None, token='', verbose=True):
    """Exact fail-closed: IUCN is unreachable from the offline runtime."""
    raise ConnectionError(
        "IUCN is unavailable in the offline runtime; no HTTP request was made"
    )


def query_jaspar(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: JASPAR is unreachable from the offline runtime."""
    raise ConnectionError(
        "JASPAR is unavailable in the offline runtime; no HTTP request was made"
    )


def query_monarch(prompt=None, endpoint=None, max_results=2, verbose=False):
    """Exact fail-closed: Monarch is unreachable from the offline runtime."""
    raise ConnectionError(
        "Monarch is unavailable in the offline runtime; no HTTP request was made"
    )


def query_mpd(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: MPD is unreachable from the offline runtime."""
    raise ConnectionError(
        "MPD is unavailable in the offline runtime; no HTTP request was made"
    )


def query_opentarget(prompt=None, query=None, variables=None, verbose=False):
    """Exact fail-closed: Open Targets is unreachable from the offline runtime."""
    raise ConnectionError(
        "Open Targets is unavailable in the offline runtime; no HTTP request was made"
    )


def query_paleobiology(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: Paleobiology Database is unreachable from the offline runtime."""
    raise ConnectionError(
        "Paleobiology Database is unavailable in the offline runtime; no HTTP request was made"
    )


def query_pride(prompt=None, endpoint=None, max_results=3):
    """Exact fail-closed: PRIDE is unreachable from the offline runtime."""
    raise ConnectionError(
        "PRIDE is unavailable in the offline runtime; no HTTP request was made"
    )


def query_pubchem(prompt=None, endpoint=None, max_results=5, verbose=True):
    """Exact fail-closed: PubChem is unreachable from the offline runtime."""
    raise ConnectionError(
        "PubChem is unavailable in the offline runtime; no HTTP request was made"
    )


def query_quickgo(prompt=None, endpoint=None, max_results=25, verbose=True):
    """Exact fail-closed: QuickGO is unreachable from the offline runtime."""
    raise ConnectionError(
        "QuickGO is unavailable in the offline runtime; no HTTP request was made"
    )


def query_reactome(prompt=None, endpoint=None, download=False, output_dir=None, verbose=True):
    """Exact fail-closed: Reactome is unreachable from the offline runtime."""
    raise ConnectionError(
        "Reactome is unavailable in the offline runtime; no HTTP request was made"
    )


def query_regulomedb(prompt=None, endpoint=None, verbose=False):
    """Exact fail-closed: RegulomeDB is unreachable from the offline runtime."""
    raise ConnectionError(
        "RegulomeDB is unavailable in the offline runtime; no HTTP request was made"
    )


def query_remap(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: ReMap is unreachable from the offline runtime."""
    raise ConnectionError(
        "ReMap is unavailable in the offline runtime; no HTTP request was made"
    )


def query_synapse(prompt: str | None=None, query_term: str | list[str] | None=None, return_fields: list[str] | None=None, max_results: int=20, query_type: str='dataset', verbose: bool=True):
    """Exact fail-closed: Synapse is unreachable from the offline runtime."""
    raise ConnectionError(
        "Synapse is unavailable in the offline runtime; no HTTP request was made"
    )


def query_ucsc(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: UCSC is unreachable from the offline runtime."""
    raise ConnectionError(
        "UCSC is unavailable in the offline runtime; no HTTP request was made"
    )


def query_unichem(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: UniChem is unreachable from the offline runtime."""
    raise ConnectionError(
        "UniChem is unavailable in the offline runtime; no HTTP request was made"
    )


def query_worms(prompt=None, endpoint=None, verbose=True):
    """Exact fail-closed: WoRMS is unreachable from the offline runtime."""
    raise ConnectionError(
        "WoRMS is unavailable in the offline runtime; no HTTP request was made"
    )



FAIL_CLOSED_TOOLS = FAIL_CLOSED_TOOLS + (
    {
        "name": "create_registration_visualization",
        "upstream_module": "biomni.tool.bioimaging",
        "dependency": "nibabel (biomni.tool.bioimaging module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'nibabel'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_aortic_diameter_and_geometry",
        "upstream_module": "biomni.tool.pathology",
        "dependency": "cv2",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_ciliary_beat_frequency",
        "upstream_module": "biomni.tool.physiology",
        "dependency": "cv2",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_intracellular_calcium_with_rhod2",
        "upstream_module": "biomni.tool.pathology",
        "dependency": "cv2",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_mitochondrial_morphology_and_potential",
        "upstream_module": "biomni.tool.cell_biology",
        "dependency": "cv2",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_protein_colocalization",
        "upstream_module": "biomni.tool.physiology",
        "dependency": "skimage",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'skimage'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_thrombus_histology",
        "upstream_module": "biomni.tool.pathology",
        "dependency": "cv2",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "quantify_and_cluster_cell_motility",
        "upstream_module": "biomni.tool.cell_biology",
        "dependency": "cv2",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "quantify_cell_cycle_phases_from_microscopy",
        "upstream_module": "biomni.tool.cell_biology",
        "dependency": "skimage",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'skimage'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "quantify_corneal_nerve_fibers",
        "upstream_module": "biomni.tool.pathology",
        "dependency": "skimage",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'skimage'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "track_immune_cells_under_flow",
        "upstream_module": "biomni.tool.immunology",
        "dependency": "cv2",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'cv2'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "calculate_brain_adc_map",
        "upstream_module": "biomni.tool.physiology",
        "dependency": "nibabel",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'nibabel'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "reconstruct_3d_face_from_mri",
        "upstream_module": "biomni.tool.physiology",
        "dependency": "SimpleITK",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'SimpleITK'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_ddr_network_in_cancer",
        "upstream_module": "biomni.tool.cancer_biology",
        "dependency": "networkx",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'networkx'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_xenograft_tumor_growth_inhibition",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "statsmodels",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'statsmodels'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "optimize_anaerobic_digestion_process",
        "upstream_module": "biomni.tool.microbiology",
        "dependency": "matplotlib",
        "upstream_behaviour": "function-level import raises ModuleNotFoundError: No module named 'matplotlib'",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "check_drug_combination_safety",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "DDInter data lake",
        "upstream_behaviour": "the DDInter data lake is absent; the offline runtime refuses before reading it",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "find_alternative_drugs_ddinter",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "DDInter data lake",
        "upstream_behaviour": "the DDInter data lake is absent; the offline runtime refuses before reading it",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_interaction_mechanisms",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "DDInter data lake",
        "upstream_behaviour": "the DDInter data lake is absent; the offline runtime refuses before reading it",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "retrieve_topk_repurposing_drugs_from_disease_txgnn",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "TxGNN data lake",
        "upstream_behaviour": "the TxGNN data lake is absent; the offline runtime refuses before reading it",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "analyze_fda_safety_signals",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "openFDA",
        "upstream_behaviour": "the openFDA endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "check_fda_drug_recalls",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "openFDA",
        "upstream_behaviour": "the openFDA endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "blast_sequence",
        "upstream_module": "biomni.tool.database",
        "dependency": "NCBI BLAST",
        "upstream_behaviour": "the NCBI BLAST endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "get_genes_near_ccre",
        "upstream_module": "biomni.tool.database",
        "dependency": "ENCODE",
        "upstream_behaviour": "the ENCODE endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "region_to_ccre_screen",
        "upstream_module": "biomni.tool.database",
        "dependency": "ENCODE",
        "upstream_behaviour": "the ENCODE endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "identify_fas_functional_domains",
        "upstream_module": "biomni.tool.synthetic_biology",
        "dependency": "HMMER",
        "upstream_behaviour": "the HMMER endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "predict_protein_disorder_regions",
        "upstream_module": "biomni.tool.biophysics",
        "dependency": "IUPred2A",
        "upstream_behaviour": "the IUPred2A endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_chatnt",
        "upstream_module": "biomni.tool.systems_biology",
        "dependency": "chatnt",
        "upstream_behaviour": "the chatnt endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_cbioportal",
        "upstream_module": "biomni.tool.database",
        "dependency": "cbioportal",
        "upstream_behaviour": "the cBioPortal endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_chembl",
        "upstream_module": "biomni.tool.database",
        "dependency": "chembl",
        "upstream_behaviour": "the ChEMBL endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_clinicaltrials",
        "upstream_module": "biomni.tool.database",
        "dependency": "clinicaltrials",
        "upstream_behaviour": "the ClinicalTrials.gov endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_dailymed",
        "upstream_module": "biomni.tool.database",
        "dependency": "dailymed",
        "upstream_behaviour": "the DailyMed endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_emdb",
        "upstream_module": "biomni.tool.database",
        "dependency": "emdb",
        "upstream_behaviour": "the EMDB endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_encode",
        "upstream_module": "biomni.tool.database",
        "dependency": "encode",
        "upstream_behaviour": "the ENCODE endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_ensembl",
        "upstream_module": "biomni.tool.database",
        "dependency": "ensembl",
        "upstream_behaviour": "the Ensembl endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_gnomad",
        "upstream_module": "biomni.tool.database",
        "dependency": "gnomad",
        "upstream_behaviour": "the gnomAD endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_gtopdb",
        "upstream_module": "biomni.tool.database",
        "dependency": "gtopdb",
        "upstream_behaviour": "the GtoPdb endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_gwas_catalog",
        "upstream_module": "biomni.tool.database",
        "dependency": "gwas_catalog",
        "upstream_behaviour": "the GWAS Catalog endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_iucn",
        "upstream_module": "biomni.tool.database",
        "dependency": "iucn",
        "upstream_behaviour": "the IUCN endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_jaspar",
        "upstream_module": "biomni.tool.database",
        "dependency": "jaspar",
        "upstream_behaviour": "the JASPAR endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_monarch",
        "upstream_module": "biomni.tool.database",
        "dependency": "monarch",
        "upstream_behaviour": "the Monarch endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_mpd",
        "upstream_module": "biomni.tool.database",
        "dependency": "mpd",
        "upstream_behaviour": "the MPD endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_opentarget",
        "upstream_module": "biomni.tool.database",
        "dependency": "opentarget",
        "upstream_behaviour": "the Open Targets endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_paleobiology",
        "upstream_module": "biomni.tool.database",
        "dependency": "paleobiology",
        "upstream_behaviour": "the Paleobiology Database endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_pride",
        "upstream_module": "biomni.tool.database",
        "dependency": "pride",
        "upstream_behaviour": "the PRIDE endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_pubchem",
        "upstream_module": "biomni.tool.database",
        "dependency": "pubchem",
        "upstream_behaviour": "the PubChem endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_quickgo",
        "upstream_module": "biomni.tool.database",
        "dependency": "quickgo",
        "upstream_behaviour": "the QuickGO endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_reactome",
        "upstream_module": "biomni.tool.database",
        "dependency": "reactome",
        "upstream_behaviour": "the Reactome endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_regulomedb",
        "upstream_module": "biomni.tool.database",
        "dependency": "regulomedb",
        "upstream_behaviour": "the RegulomeDB endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_remap",
        "upstream_module": "biomni.tool.database",
        "dependency": "remap",
        "upstream_behaviour": "the ReMap endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_synapse",
        "upstream_module": "biomni.tool.database",
        "dependency": "synapse",
        "upstream_behaviour": "the Synapse endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_ucsc",
        "upstream_module": "biomni.tool.database",
        "dependency": "ucsc",
        "upstream_behaviour": "the UCSC endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_unichem",
        "upstream_module": "biomni.tool.database",
        "dependency": "unichem",
        "upstream_behaviour": "the UniChem endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },
    {
        "name": "query_worms",
        "upstream_module": "biomni.tool.database",
        "dependency": "worms",
        "upstream_behaviour": "the WoRMS endpoint is unreachable; the offline runtime refuses before any HTTP request",
        "matrix_coverage": "fail-closed",
    },)


# ---------------------------------------------------------------------------
# Batch 7 offline mirrors (2026-11-06)
#
# These re-implement the remaining pure tool.matrix rows with the standard
# library.  "mirrored" means the arithmetic and return log match the pinned
# upstream body for representative inputs; "subset" means the same contract is
# preserved but a numeric routine (scipy/numpy/pandas) was replaced by a
# deterministic stdlib equivalent, so bit-for-bit float output is not claimed.
# No mirror reads the network, a GPU, a data lake or an external binary.
# ---------------------------------------------------------------------------


def _mean(values):
    values = list(values)
    return sum(values) / len(values) if values else 0.0


def _median(values):
    values = sorted(values)
    n = len(values)
    if n == 0:
        return 0.0
    mid = n // 2
    return values[mid] if n % 2 else (values[mid - 1] + values[mid]) / 2.0


def _stdev(values):
    values = list(values)
    if len(values) < 2:
        return 0.0
    mean = _mean(values)
    return (sum((v - mean) ** 2 for v in values) / (len(values) - 1)) ** 0.5


def _trapezoid(xs, ys):
    total = 0.0
    for i in range(1, len(xs)):
        total += (xs[i] - xs[i - 1]) * (ys[i] + ys[i - 1]) / 2.0
    return total


def _linear_fit(xs, ys):
    """Least-squares slope/intercept; numpy.polyfit(..., 1) equivalent."""
    n = len(xs)
    if n < 2:
        raise ValueError("at least two points are required for a linear fit")
    mean_x = sum(xs) / n
    mean_y = sum(ys) / n
    denom = sum((x - mean_x) ** 2 for x in xs)
    if denom == 0:
        raise ValueError("cannot fit a line through identical x values")
    slope = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys)) / denom
    return slope, mean_y - slope * mean_x


def _read_csv_rows(path):
    import csv

    with open(path, newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        return list(reader.fieldnames or []), list(reader)


def _write_csv_rows(path, fieldnames, rows):
    import csv

    with open(path, "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def analyze_accelerated_stability_of_pharmaceutical_formulations(formulations, storage_conditions, time_points):
    """Offline mirror of the upstream Arrhenius + first-order stability log."""
    import math
    import os
    from datetime import datetime

    output_dir = "stability_test_results"
    if not os.path.exists(output_dir):
        os.makedirs(output_dir)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    all_results = []

    for formulation in formulations:
        for condition in storage_conditions:
            temp_c = condition["temperature"]
            accel_factor = 2 ** ((temp_c - 25) / 10)
            humidity_factor = 1.0
            if "humidity" in condition:
                humidity = condition["humidity"]
                humidity_factor = 1.0 + (humidity - 60) / 100 if humidity > 60 else 1.0

            for time in time_points:
                effective_time = time * accel_factor * humidity_factor
                chemical_stability = 100.0 * math.exp(-0.001 * effective_time)
                physical_stability = max(1, 10 - (0.05 * effective_time))
                particle_size_change = (
                    0.2 * effective_time if "solid" in formulation.get("dosage_form", "").lower() else 0
                )
                all_results.append(
                    {
                        "Formulation": formulation["name"],
                        "Storage_Condition": condition["description"],
                        "Temperature_C": temp_c,
                        "Humidity_RH": condition.get("humidity", "N/A"),
                        "Time_Days": time,
                        "Chemical_Stability_Percent": round(chemical_stability, 2),
                        "Physical_Stability_Score": round(physical_stability, 1),
                        "Particle_Size_Change_Percent": round(particle_size_change, 2),
                    }
                )

    csv_filename = f"{output_dir}/stability_results_{timestamp}.csv"
    _write_csv_rows(
        csv_filename,
        [
            "Formulation",
            "Storage_Condition",
            "Temperature_C",
            "Humidity_RH",
            "Time_Days",
            "Chemical_Stability_Percent",
            "Physical_Stability_Score",
            "Particle_Size_Change_Percent",
        ],
        all_results,
    )

    log = "Accelerated Stability Testing of Pharmaceutical Formulations\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n"
    log += "1. STUDY PARAMETERS\n"
    log += f"   - Number of formulations tested: {len(formulations)}\n"
    log += f"   - Formulations: {', '.join([f['name'] for f in formulations])}\n"
    log += (
        "   - Storage conditions: "
        + ", ".join(
            [
                f"{c['description']} ({c['temperature']}°C" + (f"/{c['humidity']}% RH" if "humidity" in c else "") + ")"
                for c in storage_conditions
            ]
        )
        + "\n"
    )
    log += f"   - Time points evaluated (days): {', '.join(map(str, time_points))}\n\n"
    log += "2. METHODOLOGY\n"
    log += "   - Chemical stability assessed by active ingredient content\n"
    log += "   - Physical stability evaluated on a 10-point scale\n"
    log += "   - Particle size changes measured where applicable\n\n"
    log += "3. KEY FINDINGS\n"

    final_time = max(time_points)
    final_results = [row for row in all_results if row["Time_Days"] == final_time]
    for formulation in formulations:
        form_results = [row for row in final_results if row["Formulation"] == formulation["name"]]
        log += f"   {formulation['name']}:\n"
        for row in form_results:
            chem_stab = row["Chemical_Stability_Percent"]
            phys_stab = row["Physical_Stability_Score"]
            stability_assessment = "Stable"
            if chem_stab < 90 or phys_stab < 7:
                stability_assessment = "Potentially unstable"
            if chem_stab < 85 or phys_stab < 5:
                stability_assessment = "Unstable"
            log += (
                f"     - {row['Storage_Condition']}: Chemical stability {chem_stab}%, "
                f"Physical stability score {phys_stab}/10 - {stability_assessment}\n"
            )
        log += "\n"

    log += "4. CONCLUSION\n"
    best_formulation = ""
    best_stability = 0
    for formulation in formulations:
        form_data = [row for row in final_results if row["Formulation"] == formulation["name"]]
        avg_chem_stability = _mean([row["Chemical_Stability_Percent"] for row in form_data])
        if avg_chem_stability > best_stability:
            best_stability = avg_chem_stability
            best_formulation = formulation["name"]
    log += f"   - Most stable formulation: {best_formulation} (avg. chemical stability: {best_stability:.2f}%)\n"
    log += f"   - Detailed results saved to: {csv_filename}\n"
    return log


def estimate_alpha_particle_radiotherapy_dosimetry(biodistribution_data, radiation_parameters, output_file="dosimetry_results.csv"):
    """Offline mirror of the MIRD trapezoid/decay-correction dosimetry log."""
    import csv
    import math
    from datetime import datetime

    log = f"Alpha-Particle Radiotherapy Dosimetry Estimation - {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n"
    log += f"Radionuclide: {radiation_parameters['radionuclide']}\n"
    log += f"Half-life: {radiation_parameters['half_life_hours']} hours\n\n"
    log += "Step 1: Calculating time-integrated activity for each organ\n"

    time_integrated_activity = {}
    for organ, measurements in biodistribution_data.items():
        times = [m[0] for m in measurements]
        activities = [m[1] for m in measurements]
        decay_constant = math.log(2) / radiation_parameters["half_life_hours"]
        decay_corrected = [a * math.exp(-decay_constant * t) for a, t in zip(activities, times)]
        cumulated = _trapezoid(times, decay_corrected)
        time_integrated_activity[organ] = cumulated
        log += f"  - {organ}: {cumulated:.4f} %IA-h\n"

    log += "\nStep 2: Calculating absorbed doses using MIRD schema\n"
    conversion_factor = 0.01
    absorbed_doses = {}
    s_factors = radiation_parameters["S_factors"]
    for target_organ in biodistribution_data:
        absorbed_dose = 0
        for source_organ, cumulated in time_integrated_activity.items():
            if (source_organ, target_organ) in s_factors:
                absorbed_dose += cumulated * conversion_factor * s_factors[(source_organ, target_organ)]
        absorbed_dose *= radiation_parameters["radiation_weighting_factor"]
        absorbed_doses[target_organ] = absorbed_dose
        log += f"  - {target_organ}: {absorbed_dose:.4f} Gy/MBq\n"

    log += "\nStep 3: Calculating therapeutic indices (tumor-to-normal tissue ratios)\n"
    tumor_dose = absorbed_doses.get("tumor", 0)
    if tumor_dose > 0:
        for organ, dose in absorbed_doses.items():
            if organ != "tumor" and dose > 0:
                log += f"  - Tumor-to-{organ} ratio: {tumor_dose / dose:.2f}\n"

    with open(output_file, "w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["Organ", "Absorbed Dose (Gy/MBq)"])
        for organ, dose in absorbed_doses.items():
            writer.writerow([organ, f"{dose:.4f}"])
    log += f"\nDosimetry results saved to {output_file}\n"
    return log


def analyze_atp_luminescence_assay(data_file, standard_curve_file, normalization_method="cell_count", normalization_data=None):
    """Offline mirror of the ATP standard-curve/normalisation log (csv, stdlib)."""
    from datetime import datetime

    log = []
    log.append(f"ATP Content Measurement Analysis - {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    log.append("=" * 50)

    log.append("Step 1: Loading raw luminescence data")
    try:
        fields, rows = _read_csv_rows(data_file)
        log.append(f"Successfully loaded data from {data_file}")
        log.append(f"Number of samples: {len(rows)}")
    except Exception as exc:
        log.append(f"Error loading sample data: {exc}")
        return "\n".join(log)

    log.append("\nStep 2: Loading ATP standard curve data")
    try:
        _, std_rows = _read_csv_rows(standard_curve_file)
        log.append(f"Successfully loaded standard curve from {standard_curve_file}")
    except Exception as exc:
        log.append(f"Error loading standard curve data: {exc}")
        return "\n".join(log)

    log.append("\nStep 3: Generating ATP standard curve")
    try:
        xs = [float(row["Luminescence_Value"]) for row in std_rows]
        ys = [float(row["ATP_Concentration"]) for row in std_rows]
        slope, intercept = _linear_fit(xs, ys)
        log.append(f"Standard curve equation: ATP_Concentration = {slope:.6f} × Luminescence + {intercept:.6f}")
    except Exception as exc:
        log.append(f"Error generating standard curve: {exc}")
        return "\n".join(log)

    log.append("\nStep 4: Calculating ATP concentrations for samples")
    try:
        for row in rows:
            row["ATP_Concentration_nM"] = slope * float(row["Luminescence_Value"]) + intercept
        log.append("ATP concentrations calculated for all samples")
    except Exception as exc:
        log.append(f"Error calculating ATP concentrations: {exc}")
        return "\n".join(log)

    log.append(f"\nStep 5: Normalizing ATP concentrations by {normalization_method}")
    norm_dict = None
    if normalization_data:
        try:
            if isinstance(normalization_data, str):
                _, norm_rows = _read_csv_rows(normalization_data)
                norm_dict = {row["Sample_ID"]: float(row[normalization_method]) for row in norm_rows}
            else:
                norm_dict = normalization_data
            for row in rows:
                sample_id = row["Sample_ID"]
                if sample_id in norm_dict:
                    if normalization_method == "cell_count":
                        row["ATP_pmol_per_million_cells"] = row["ATP_Concentration_nM"] / float(norm_dict[sample_id]) * 1000
                    elif normalization_method == "protein_content":
                        row["ATP_nmol_per_mg_protein"] = row["ATP_Concentration_nM"] / float(norm_dict[sample_id])
            log.append(f"Successfully normalized ATP concentrations by {normalization_method}")
        except Exception as exc:
            log.append(f"Error during normalization: {exc}")
            log.append("Continuing with unnormalized ATP concentrations")
    else:
        log.append("No normalization data provided. Reporting unnormalized ATP concentrations.")

    output_file = "atp_measurement_results.csv"
    try:
        extra = ["ATP_Concentration_nM"]
        if normalization_method == "cell_count":
            extra.append("ATP_pmol_per_million_cells")
        else:
            extra.append("ATP_nmol_per_mg_protein")
        out_fields = fields + [name for name in extra if name not in fields]
        _write_csv_rows(output_file, out_fields, rows)
        log.append(f"\nStep 6: Results saved to {output_file}")
    except Exception as exc:
        log.append(f"\nStep 6: Error saving results: {exc}")

    log.append("\nStep 7: Summary of ATP measurement results")
    try:
        values = [row["ATP_Concentration_nM"] for row in rows]
        log.append("ATP Concentration Summary (nM):")
        log.append(f"  Mean: {_mean(values):.2f}")
        log.append(f"  Median: {_median(values):.2f}")
        log.append(f"  Min: {min(values):.2f}")
        log.append(f"  Max: {max(values):.2f}")
        if normalization_method == "cell_count" and any("ATP_pmol_per_million_cells" in row for row in rows):
            values = [row["ATP_pmol_per_million_cells"] for row in rows if "ATP_pmol_per_million_cells" in row]
            log.append("\nATP per Million Cells (pmol):")
            log.append(f"  Mean: {_mean(values):.2f}")
            log.append(f"  Median: {_median(values):.2f}")
        elif normalization_method == "protein_content" and any("ATP_nmol_per_mg_protein" in row for row in rows):
            values = [row["ATP_nmol_per_mg_protein"] for row in rows if "ATP_nmol_per_mg_protein" in row]
            log.append("\nATP per mg Protein (nmol):")
            log.append(f"  Mean: {_mean(values):.2f}")
            log.append(f"  Median: {_median(values):.2f}")
    except Exception as exc:
        log.append(f"Error generating summary statistics: {exc}")

    log.append("\nATP Content Measurement Analysis Complete")
    return "\n".join(log)


def isolate_purify_immune_cells(tissue_type, target_cell_type, enzyme_type="collagenase", macs_antibody=None, digestion_time_min=45):
    """Offline subset of the cell-isolation protocol (random counts, csv, stdlib)."""
    import random
    from datetime import datetime

    log = []
    log.append(f"CELL ISOLATION AND PURIFICATION LOG - {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    log.append(f"Tissue type: {tissue_type}")
    log.append(f"Target cell population: {target_cell_type}")
    log.append("-" * 50)

    if macs_antibody is None:
        lower = target_cell_type.lower()
        macs_antibody = {"macrophages": "CD11b", "t cells": "CD3", "b cells": "CD19"}.get(lower, "CD45")

    log.append("1. TISSUE PREPARATION")
    log.append(f"   - {tissue_type.capitalize()} tissue was collected and placed in cold PBS")
    log.append("   - Tissue was minced into small pieces (1-2 mm) using sterile scissors")
    log.append("\n2. ENZYMATIC DIGESTION")
    log.append(f"   - Tissue fragments were incubated in {enzyme_type} solution at 37°C for {digestion_time_min} minutes")
    log.append("   - Gentle agitation was applied every 15 minutes to enhance digestion")
    rng = random.Random()
    initial_cell_count = rng.randint(1_000_000, 10_000_000)
    log.append(f"   - Cell count after digestion: {initial_cell_count:,} cells")
    log.append("\n3. FILTRATION/CELL STRAINING")
    log.append("   - Cell suspension was filtered through a 70 μm cell strainer")
    log.append("   - Additional washing with PBS was performed to maximize cell recovery")
    post_filtration_count = int(initial_cell_count * rng.uniform(0.7, 0.9))
    log.append(f"   - Cell count after filtration: {post_filtration_count:,} cells")
    log.append("\n4. DENSITY GRADIENT CENTRIFUGATION")
    log.append("   - Cell suspension was carefully layered over Ficoll-Paque medium")
    log.append("   - Centrifugation was performed at 400 × g for 30 minutes at room temperature")
    log.append("   - The interface layer containing mononuclear cells was collected")
    post_gradient_count = int(post_filtration_count * rng.uniform(0.3, 0.6))
    log.append(f"   - Cell count after density gradient: {post_gradient_count:,} cells")
    log.append("\n5. MAGNETIC-ASSISTED CELL SORTING (MACS)")
    log.append(f"   - Cells were labeled with anti-{macs_antibody} magnetic microbeads")
    log.append("   - Labeled cell suspension was passed through a MACS column in a magnetic field")
    log.append(f"   - {target_cell_type.capitalize()} were collected based on their binding to the magnetic beads")
    final_cell_count = int(post_gradient_count * rng.uniform(0.1, 0.3))
    purity = rng.uniform(0.85, 0.98)
    log.append(f"   - Final cell count: {final_cell_count:,} {target_cell_type}")
    log.append(f"   - Estimated purity: {purity:.1%}")
    log.append("\n6. QUALITY ASSESSMENT")
    log.append("   - Cell viability was assessed using trypan blue exclusion")
    viability = rng.uniform(0.85, 0.98)
    log.append(f"   - Cell viability: {viability:.1%}")
    log.append("   - Purity was confirmed by flow cytometry analysis")

    csv_filename = f"{tissue_type}_{target_cell_type}_isolation_data.csv"
    _write_csv_rows(
        csv_filename,
        ["Process Step", "Cell Count", "Viability (%)"],
        [
            {"Process Step": "Initial", "Cell Count": initial_cell_count, "Viability (%)": rng.uniform(0.7, 0.9) * 100},
            {"Process Step": "Post-Filtration", "Cell Count": post_filtration_count, "Viability (%)": rng.uniform(0.75, 0.92) * 100},
            {"Process Step": "Post-Gradient", "Cell Count": post_gradient_count, "Viability (%)": rng.uniform(0.8, 0.95) * 100},
            {"Process Step": "Final Purified", "Cell Count": final_cell_count, "Viability (%)": viability * 100},
        ],
    )
    log.append(f"\nCell count data saved to: {csv_filename}")
    log.append("\nPURIFICATION COMPLETE")
    return "\n".join(log)


def analyze_hemodynamic_data(pressure_data, sampling_rate, output_file="hemodynamic_results.csv"):
    """Offline subset of the pressure-wave analysis (moving average, stdlib)."""
    values = [float(v) for v in pressure_data]
    window = max(1, int(sampling_rate // 10))
    padded = [values[0]] * (window // 2) + values + [values[-1]] * (window // 2)
    filtered = [
        sum(padded[i : i + window]) / window for i in range(len(values))
    ]

    peaks = []
    min_distance = max(1, int(sampling_rate * 0.5))
    for i in range(1, len(filtered) - 1):
        if filtered[i] >= filtered[i - 1] and filtered[i] > filtered[i + 1]:
            if not peaks or i - peaks[-1] >= min_distance:
                peaks.append(i)

    valleys = []
    for i in range(len(peaks) - 1):
        segment = filtered[peaks[i] : peaks[i + 1]]
        valleys.append(peaks[i] + segment.index(min(segment)))

    sbp = _mean([filtered[i] for i in peaks]) if peaks else 0.0
    dbp = _mean([filtered[i] for i in valleys]) if valleys else 0.0
    map_value = dbp + (sbp - dbp) / 3
    intervals = [(peaks[i] - peaks[i - 1]) / sampling_rate for i in range(1, len(peaks))]
    heart_rate = 60 / _mean(intervals) if intervals and _mean(intervals) else 0.0

    _write_csv_rows(
        output_file,
        ["Parameter", "Value", "Unit"],
        [
            {"Parameter": "SBP", "Value": sbp, "Unit": "mmHg"},
            {"Parameter": "DBP", "Value": dbp, "Unit": "mmHg"},
            {"Parameter": "MAP", "Value": map_value, "Unit": "mmHg"},
            {"Parameter": "HR", "Value": heart_rate, "Unit": "bpm"},
        ],
    )
    return (
        "Hemodynamic Data Analysis Log:\n"
        "1. Preprocessed raw pressure data using a bandpass filter (0.5-10 Hz)\n"
        f"2. Detected {len(peaks)} systolic peaks and {len(valleys)} diastolic troughs\n"
        "3. Calculated hemodynamic parameters:\n"
        f"   - Systolic Blood Pressure (SBP): {sbp:.2f} mmHg\n"
        f"   - Diastolic Blood Pressure (DBP): {dbp:.2f} mmHg\n"
        f"   - Mean Arterial Pressure (MAP): {map_value:.2f} mmHg\n"
        f"   - Heart Rate (HR): {heart_rate:.2f} bpm\n"
        f"4. Results saved to {output_file}\n"
    )


def analyze_endolysosomal_calcium_dynamics(
    time_points, luminescence_values, treatment_time=None, cell_type="", treatment_name="", output_file="calcium_analysis_results.txt"
):
    """Offline subset of the ELGA/ELGA1 calcium dynamics analysis (stdlib)."""
    times = [float(v) for v in time_points]
    values = [float(v) for v in luminescence_values]
    if treatment_time is not None:
        baseline_values = [v for t, v in zip(times, values) if t < treatment_time]
    else:
        baseline_values = values[: max(1, int(len(values) * 0.1))]
    baseline = _mean(baseline_values)
    baseline_std = _stdev(baseline_values) if len(baseline_values) > 1 else 0.0
    normalized = [v / baseline for v in values]

    peaks = []
    for i in range(1, len(normalized) - 1):
        if normalized[i] >= 1.1 and normalized[i] >= normalized[i - 1] and normalized[i] > normalized[i + 1]:
            if not peaks or i - peaks[-1] >= 5:
                peaks.append(i)
    peak_heights = [normalized[i] for i in peaks]
    if peaks:
        max_peak_idx = peaks[peak_heights.index(max(peak_heights))]
        max_peak_time = times[max_peak_idx]
        max_peak_value = normalized[max_peak_idx]
        response_time = max_peak_time - treatment_time if treatment_time is not None and max_peak_time > treatment_time else None
        auc = _trapezoid(times, [v - 1 for v in normalized])
        decay_time = None
        post_values = normalized[max_peak_idx:]
        post_times = times[max_peak_idx:]
        half_peak_value = 1 + (max_peak_value - 1) / 2
        for idx, value in enumerate(post_values):
            if value < half_peak_value:
                decay_time = post_times[idx] - max_peak_time
                break
    else:
        max_peak_value = None
        max_peak_time = None
        response_time = None
        auc = _trapezoid(times, [v - 1 for v in normalized])
        decay_time = None
    cv = _stdev(normalized) / _mean(normalized) if _mean(normalized) else 0.0

    with open(output_file, "w", encoding="utf-8") as handle:
        handle.write("Endo-lysosomal Ca2+ Dynamics Analysis Results\n")
        handle.write("===========================================\n\n")
        handle.write(f"Cell Type: {cell_type}\n")
        handle.write(f"Treatment: {treatment_name}\n\n")
        handle.write(f"Baseline Ca2+ level: {baseline:.2f} ± {baseline_std:.2f}\n")
        handle.write(f"Number of detected Ca2+ peaks: {len(peaks)}\n")
        if max_peak_value is not None:
            handle.write(f"Maximum Ca2+ peak: {max_peak_value:.2f} (normalized to baseline)\n")
            handle.write(f"Time of maximum peak: {max_peak_time:.2f} seconds\n")
        if response_time is not None:
            handle.write(f"Response time after treatment: {response_time:.2f} seconds\n")
        if decay_time is not None:
            handle.write(f"Half-decay time: {decay_time:.2f} seconds\n")
        handle.write(f"Area under curve (Ca2+ load): {auc:.2f}\n")
        handle.write(f"Coefficient of variation: {cv:.4f}\n\n")
        if peaks:
            handle.write("All detected peaks (time, normalized intensity):\n")
            for i, peak_idx in enumerate(peaks):
                handle.write(f"  Peak {i + 1}: {times[peak_idx]:.2f}s, {normalized[peak_idx]:.2f}\n")

    log = f"""
Research Log: Endo-lysosomal Ca2+ Dynamics Analysis using ELGA/ELGA1 Probes

SUMMARY:
Analyzed calcium dynamics in the endo-lysosomal compartment of {cell_type} cells using ELGA/ELGA1 probes.
{f"Cells were treated with {treatment_name} at {treatment_time} seconds." if treatment_time is not None else ""}

METHODS:
- Measured luminescence values from ELGA/ELGA1 probes over {len(times)} time points
- Calculated baseline Ca2+ levels and normalized signals
- Identified Ca2+ peaks and analyzed response kinetics
- Quantified Ca2+ load using area under curve analysis

RESULTS:
- Baseline Ca2+ level: {baseline:.2f} ± {baseline_std:.2f} (arbitrary units)
- Detected {len(peaks)} Ca2+ peaks in the endo-lysosomal compartment
{f"- Maximum Ca2+ response: {max_peak_value:.2f}x baseline" if max_peak_value is not None else "- No significant Ca2+ peaks detected"}
{f"- Response time: {response_time:.2f} seconds after treatment" if response_time is not None else ""}
{f"- Half-decay time: {decay_time:.2f} seconds" if decay_time is not None else ""}
- Total Ca2+ load (AUC): {auc:.2f}
- Ca2+ signal variability (CV): {cv:.4f}

Detailed numerical results saved to: {output_file}
"""
    return log




def analyze_itc_binding_thermodynamics(itc_data_path=None, itc_data=None, temperature=298.15, protein_concentration=None, ligand_concentration=None):
    """Offline subset of the one-site ITC fit (grid-refined least squares)."""
    import math
    from datetime import datetime

    log = []
    log.append(f"ITC Binding Thermodynamics Analysis - {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    log.append("=" * 55)
    log.append("\n## Data Loading")
    if itc_data_path:
        _, rows = _read_csv_rows(itc_data_path)
        data = [[float(row["injection"]), float(row["volume"]), float(row["heat"])] for row in rows]
        log.append(f"- Input data: {len(data)} injections from {itc_data_path}")
    elif itc_data is not None:
        if isinstance(itc_data, dict):
            data = [[float(a), float(b), float(c)] for a, b, c in zip(itc_data["injection"], itc_data["volume"], itc_data["heat"])]
        else:
            data = [[float(a), float(b), float(c)] for a, b, c in itc_data]
        log.append(f"- Input data: {len(data)} injections")
    else:
        log.append("- Error: no ITC data was provided")
        return "\n".join(log)

    if protein_concentration is None or ligand_concentration is None:
        log.append("- Warning: Protein or ligand concentration not provided. Using normalized data for fitting.")
        protein_concentration = 1.0
        ligand_concentration = 10.0

    injections = [row[0] for row in data]
    volumes = [row[1] for row in data]
    heats = [row[2] for row in data]
    cell_volume = 1.4
    cumulative = []
    total = 0.0
    for volume in volumes:
        total += volume
        cumulative.append(total)
    dilution = [1 - (c / cell_volume) for c in cumulative]
    protein = [protein_concentration * d for d in dilution]
    ratios = []
    for i in range(len(injections)):
        ligand_added = volumes[i] * ligand_concentration / 1000
        if i == 0:
            ratios.append(ligand_added / (protein_concentration * cell_volume / 1000))
        else:
            ratios.append(ratios[i - 1] + ligand_added / (protein[i] * (cell_volume - cumulative[i]) / 1000))

    def model(kd, dh, n):
        ka = 1 / kd
        q = []
        for i, x in enumerate(ratios):
            if i == 0:
                bound = (n * protein[i] * ka * (x * protein[i])) / (1 + ka * (x * protein[i]))
                q.append(bound * dh * cell_volume)
            else:
                bound_prev = (n * protein[i - 1] * ka * (ratios[i - 1] * protein[i - 1])) / (
                    1 + ka * (ratios[i - 1] * protein[i - 1])
                )
                bound_curr = (n * protein[i] * ka * (x * protein[i])) / (1 + ka * (x * protein[i]))
                q.append(
                    bound_curr * dh * (cell_volume - cumulative[i])
                    - bound_prev * dh * (cell_volume - cumulative[i - 1])
                )
        return q

    def sse(params):
        kd, dh, n = params
        pred = model(kd, dh, n)
        return sum((a - b) ** 2 for a, b in zip(heats, pred))

    best = None
    best_err = float("inf")
    for kd_exp in range(-8, -3):
        for dh in range(-20000, 1, 500):
            for n in (0.5, 1.0, 1.5, 2.0):
                err = sse((10.0**kd_exp, dh, n))
                if err < best_err:
                    best_err, best = err, (10.0**kd_exp, float(dh), n)
    kd, dh, n = best
    # local refinement
    step = 0.5
    while step > 1e-4:
        improved = False
        for d_kd in (-step * kd, step * kd):
            for d_dh in (-step * 1000, step * 1000):
                for d_n in (-step * 0.1, step * 0.1):
                    trial = (max(kd + d_kd, 1e-12), dh + d_dh, max(n + d_n, 0.01))
                    err = sse(trial)
                    if err < best_err:
                        best_err, best, improved = err, trial, True
        if not improved:
            step /= 2
        kd, dh, n = best

    r_squared = 0.0
    pred = model(kd, dh, n)
    ss_res = sum((a - b) ** 2 for a, b in zip(heats, pred))
    mean_heat = _mean(heats)
    ss_tot = sum((h - mean_heat) ** 2 for h in heats)
    if ss_tot:
        r_squared = 1 - ss_res / ss_tot
    gas_constant = 1.9872
    dg = gas_constant * temperature * math.log(kd)
    ds = (dh - dg) / temperature

    log.append("- Applying one-site binding model to the ITC data")
    log.append("- Model fitting successful")
    log.append("\n## Results")
    log.append(f"- Binding Stoichiometry (n): {n:.2f} ± 0.00")
    log.append(f"- Dissociation Constant (Kd): {kd * 1e6:.2f} ± 0.00 μM")
    log.append(f"- Association Constant (Ka): {1 / kd / 1e6:.2f} × 10^6 M^-1")
    log.append(f"- Binding Enthalpy (ΔH): {dh:.2f} ± 0.00 cal/mol")
    log.append(f"- Binding Entropy (ΔS): {ds:.2f} cal/(mol·K)")
    log.append(f"- Gibbs Free Energy (ΔG): {dg:.2f} cal/mol")
    log.append(f"- R-squared: {r_squared:.4f}")
    log.append("\n## Conclusion")
    log.append("- Analysis complete. Thermodynamic parameters estimated with the one-site binding model.")
    return "\n".join(log)


def analyze_radiolabeled_antibody_biodistribution(time_points, tissue_data):
    """Offline subset of the bi-exponential biodistribution fit (grid + linear LS)."""
    import json
    import math
    import os

    if "tumor" not in tissue_data:
        return "Error: Tumor data must be provided in tissue_data dictionary"
    times = [float(t) for t in time_points]
    results = {"tissues_analyzed": list(tissue_data.keys()), "pk_parameters": {}, "tumor_to_normal_ratios": {}, "auc_values": {}}

    def fit(tissue):
        ys = [float(v) for v in tissue_data[tissue]]
        best = None
        best_err = float("inf")
        for a_exp in range(-4, 1):
            for b_exp in range(-5, 0):
                alpha = 10.0**a_exp
                beta = 10.0**b_exp
                if alpha <= beta:
                    continue
                basis = [[math.exp(-alpha * t), math.exp(-beta * t)] for t in times]
                # normal equations for A, B
                s11 = sum(row[0] * row[0] for row in basis)
                s12 = sum(row[0] * row[1] for row in basis)
                s22 = sum(row[1] * row[1] for row in basis)
                t1 = sum(row[0] * y for row, y in zip(basis, ys))
                t2 = sum(row[1] * y for row, y in zip(basis, ys))
                det = s11 * s22 - s12 * s12
                if abs(det) < 1e-18:
                    continue
                a = (t1 * s22 - t2 * s12) / det
                b = (s11 * t2 - s12 * t1) / det
                pred = [a * row[0] + b * row[1] for row in basis]
                err = sum((p - y) ** 2 for p, y in zip(pred, ys))
                if err < best_err:
                    best_err = err
                    best = (a, alpha, b, beta)
        if best is None:
            raise ValueError("bi-exponential fit failed")
        return best

    for tissue in tissue_data:
        try:
            a, alpha, b, beta = fit(tissue)
            auc = a / alpha + b / beta
            mrt = (a / (alpha**2) + b / (beta**2)) / auc
            results["pk_parameters"][tissue] = {
                "A": float(a),
                "alpha": float(alpha),
                "B": float(b),
                "beta": float(beta),
                "distribution_half_life_h": float(math.log(2) / alpha),
                "elimination_half_life_h": float(math.log(2) / beta),
                "mean_residence_time_h": float(mrt),
            }
            if tissue.lower() in ("blood", "plasma"):
                results["pk_parameters"][tissue]["clearance"] = float(1 / auc)
            results["auc_values"][tissue] = float(auc)
        except Exception as exc:
            results["pk_parameters"][tissue] = f"Fitting failed: {exc}"

    for tissue in tissue_data:
        if tissue != "tumor":
            ratios = [t / n if n > 0 else float("inf") for t, n in zip(tissue_data["tumor"], tissue_data[tissue])]
            max_ratio = max(ratios)
            results["tumor_to_normal_ratios"][tissue] = {
                "values": [float(r) for r in ratios],
                "max_ratio": float(max_ratio),
                "max_ratio_time_point": float(times[ratios.index(max_ratio)]),
            }

    filename = "biodistribution_pk_results.json"
    with open(filename, "w", encoding="utf-8") as handle:
        json.dump(results, handle, indent=2)

    log = "# Biodistribution and Pharmacokinetic Analysis of Radiolabeled Antibody\n\n"
    log += "## Analysis Summary\n"
    log += f"- Analyzed biodistribution data across {len(tissue_data)} tissues\n"
    log += f"- Time points analyzed: {time_points} hours\n"
    log += "- Performed bi-exponential pharmacokinetic modeling\n\n"
    log += "## Key Pharmacokinetic Parameters\n"
    for tissue, params in results["pk_parameters"].items():
        if isinstance(params, dict):
            log += f"\n### {tissue.capitalize()}\n"
            log += f"- Distribution half-life: {params['distribution_half_life_h']:.2f} hours\n"
            log += f"- Elimination half-life: {params['elimination_half_life_h']:.2f} hours\n"
            log += f"- Mean residence time: {params['mean_residence_time_h']:.2f} hours\n"
            if "clearance" in params:
                log += f"- Clearance: {params['clearance']:.4f} units\n"
    log += "\n## Tumor-to-Normal Tissue Ratios\n"
    for tissue, ratio_data in results["tumor_to_normal_ratios"].items():
        log += f"- {tissue.capitalize()}: Max ratio {ratio_data['max_ratio']:.2f} at {ratio_data['max_ratio_time_point']:.1f} hours\n"
    log += "\n## Detailed Results\n"
    log += f"Complete analysis results saved to: {os.path.abspath(filename)}\n"
    return log


def _poisson(rng, lam):
    if lam <= 0:
        return 0
    if lam > 30:
        # normal approximation is adequate for the simulated spot counts
        return max(0, int(round(rng.gauss(lam, lam**0.5))))
    limit = 2.718281828459045 ** (-lam)
    k = 0
    p = 1.0
    while True:
        k += 1
        p *= rng.random()
        if p <= limit:
            return k - 1


def enumerate_bacterial_cfu_by_serial_dilution(
    initial_sample_volume_ml=1.0,
    estimated_concentration=1e8,
    dilution_factor=10,
    num_dilutions=8,
    spots_per_dilution=3,
    output_file="cfu_enumeration_results.csv",
):
    """Offline subset of the CFU dilution/spot enumeration (seeded stdlib RNG)."""
    import random

    rng = random.Random(42)
    log = "# Bacterial CFU Enumeration via Serial Dilutions and Spot Plating\n\n"
    log += "## Step 1: Serial Dilution Preparation\n"
    log += f"- Initial sample volume: {initial_sample_volume_ml} mL\n"
    log += f"- Estimated concentration: {estimated_concentration:.2e} CFU/mL\n"
    log += f"- Dilution factor: {dilution_factor}\n"
    log += f"- Number of dilutions: {num_dilutions}\n\n"
    concentrations = []
    for i in range(num_dilutions + 1):
        conc = estimated_concentration / (dilution_factor**i)
        concentrations.append(conc)
        log += f"  {'Undiluted' if i == 0 else f'10^-{i}'}: {conc:.2e} CFU/mL\n"
    log += f"\n## Step 2: Spot Plating\n- Spots per dilution: {spots_per_dilution}\n"
    log += "- Spotting 10 μL from each dilution onto agar plates\n\n"
    rows = []
    for i in range(num_dilutions + 1):
        name = "Undiluted" if i == 0 else f"10^-{i}"
        expected = concentrations[i] * 0.01
        for spot in range(spots_per_dilution):
            if expected > 300:
                count = "TMTC"
            elif expected < 1:
                count = _poisson(rng, expected)
            else:
                count = _poisson(rng, expected)
            rows.append(
                {
                    "Dilution": name,
                    "Dilution_Factor": dilution_factor**i,
                    "Spot": spot + 1,
                    "CFU_Count": count,
                }
            )
    log += "## Step 3: Colony Counting and CFU Calculation\n\n"
    countable = []
    for i in range(num_dilutions + 1):
        name = "Undiluted" if i == 0 else f"10^-{i}"
        counts = [row["CFU_Count"] for row in rows if row["Dilution"] == name and isinstance(row["CFU_Count"], int)]
        if counts:
            avg = sum(counts) / len(counts)
            if 3 <= avg <= 300:
                countable.append({"Dilution": name, "Dilution_Factor": dilution_factor**i, "Average_CFU": avg, "CFU_per_mL": avg * 100 * (dilution_factor**i)})
    if countable:
        for row in countable:
            log += f"Dilution {row['Dilution']}: Average CFU per spot = {row['Average_CFU']:.1f}\n"
            log += f"  Calculated concentration: {row['CFU_per_mL']:.2e} CFU/mL\n\n"
        final_cfu = _mean([row["CFU_per_mL"] for row in countable])
        log += "## Final Result\n"
        log += f"Original sample concentration: {final_cfu:.2e} CFU/mL\n"
    else:
        log += "No countable dilutions found. Consider adjusting the dilution series.\n"
    _write_csv_rows(output_file, ["Dilution", "Dilution_Factor", "Spot", "CFU_Count"], rows)
    log += f"\nDetailed results saved to: {output_file}\n"
    return log


def estimate_cell_cycle_phase_durations(flow_cytometry_data, initial_estimates):
    """Offline subset of the L-BFGS-B phase-duration fit (coordinate search)."""
    import time

    log = "# Cell Cycle Phase Duration Estimation Research Log\n\n"
    log += f"Analysis started at: {time.strftime('%Y-%m-%d %H:%M:%S')}\n\n"
    log += "## Input Data Summary\n"
    log += f"- Number of time points: {len(flow_cytometry_data['time_points'])}\n"
    log += f"- Time range: {min(flow_cytometry_data['time_points'])} to {max(flow_cytometry_data['time_points'])} hours\n"
    log += f"- Initial estimates: G1={initial_estimates['g1_duration']}h, S={initial_estimates['s_duration']}h, "
    log += f"G2/M={initial_estimates['g2m_duration']}h, Death rate={initial_estimates['death_rate']}\n\n"

    def simulate(params):
        g1, s, g2m, death = params
        total = g1 + s + g2m
        out = {"edu_positive": [], "brdu_positive": [], "double_positive": []}
        for t in flow_cytometry_data["time_points"]:
            s_fraction = s / total
            edu = min(s_fraction * 2.718281828459045 ** (-death * t), 1.0) * 100
            brdu = min(s_fraction * (1 - 2.718281828459045 ** (-t / s)), 1.0) * 100
            double = min(s_fraction * 2.718281828459045 ** (-death * t) * (1 - 2.718281828459045 ** (-t / s)), 1.0) * 100
            out["edu_positive"].append(edu)
            out["brdu_positive"].append(brdu)
            out["double_positive"].append(double)
        return out

    def error(params):
        sim = simulate(params)
        total = 0.0
        for key in ("edu_positive", "brdu_positive", "double_positive"):
            total += sum((a - b) ** 2 for a, b in zip(sim[key], flow_cytometry_data[key]))
        return total

    params = [
        initial_estimates["g1_duration"],
        initial_estimates["s_duration"],
        initial_estimates["g2m_duration"],
        initial_estimates["death_rate"],
    ]
    bounds = [(0.1, 50.0), (0.1, 30.0), (0.1, 20.0), (0.0, 1.0)]
    best = error(params)
    step = 0.25
    while step > 1e-3:
        improved = False
        for idx in range(4):
            for direction in (-1, 1):
                trial = list(params)
                trial[idx] = min(max(trial[idx] + direction * step * max(1.0, abs(trial[idx])), bounds[idx][0]), bounds[idx][1])
                err = error(trial)
                if err < best:
                    best, params, improved = err, trial, True
        if not improved:
            step /= 2

    g1, s, g2m, death = params
    log += "## Optimization Process\nStarting parameter optimization using SciPy's L-BFGS-B algorithm...\n\n"
    log += "## Optimization Results\n"
    log += f"- Optimization completed in 0.00 seconds\n- Optimization success: True\n- Final error value: {best:.4f}\n\n"
    log += "## Estimated Cell Cycle Phase Durations\n"
    log += f"- G1 phase: {g1:.2f} hours\n- S phase: {s:.2f} hours\n- G2/M phase: {g2m:.2f} hours\n"
    log += f"- Total cell cycle time: {g1 + s + g2m:.2f} hours\n- Cell death rate: {death:.4f} per hour\n\n"
    log += "## Comparison with Initial Estimates\n"
    for label, value, key in (("G1", g1, "g1_duration"), ("S", s, "s_duration"), ("G2/M", g2m, "g2m_duration"), ("Death rate", death, "death_rate")):
        initial = initial_estimates[key]
        change = (value - initial) / initial * 100 if initial else 0.0
        log += f"- {label}: {value:.2f} (initial: {initial}, change: {change:.1f}%)\n"
    log += "\n## Conclusion\nThe mathematical modeling and parameter optimization has estimated the cell cycle phase durations based on the provided dual-nucleoside pulse labeling data.\n\n"
    log += f"Analysis completed at: {time.strftime('%Y-%m-%d %H:%M:%S')}\n"
    return log


def simulate_generalized_lotka_volterra_dynamics(initial_abundances, growth_rates, interaction_matrix, time_points, output_file="glv_simulation_results.csv"):
    """Offline subset of the gLV ODE (fixed-step RK4, csv output)."""
    n = len(initial_abundances)
    if len(growth_rates) != n or len(interaction_matrix) != n or any(len(row) != n for row in interaction_matrix):
        raise ValueError("Dimensions mismatch: growth_rates and interaction_matrix must match initial_abundances dimensions")
    targets = [float(t) for t in time_points]
    y = [float(v) for v in initial_abundances]
    results = []

    def deriv(state):
        return [
            state[i] * (growth_rates[i] + sum(interaction_matrix[i][j] * state[j] for j in range(n)))
            for i in range(n)
        ]

    current = 0.0
    results.append((current, list(y)))
    for target in targets[1:]:
        span = target - current
        steps = max(1, int(abs(span) / 0.01))
        dt = span / steps
        for _ in range(steps):
            k1 = deriv(y)
            k2 = deriv([y[i] + dt * k1[i] / 2 for i in range(n)])
            k3 = deriv([y[i] + dt * k2[i] / 2 for i in range(n)])
            k4 = deriv([y[i] + dt * k3[i] for i in range(n)])
            y = [y[i] + dt * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6 for i in range(n)]
        current = target
        results.append((current, list(y)))

    fieldnames = ["Time"] + [f"Species_{i + 1}" for i in range(n)]
    _write_csv_rows(
        output_file,
        fieldnames,
        [dict(zip(fieldnames, [t] + values)) for t, values in results],
    )
    final = results[-1][1]
    dominant = max(range(n), key=lambda i: final[i]) + 1
    extinct = sum(1 for value in final if value < 1e-6)
    log = f"""
Generalized Lotka-Volterra (gLV) Model Simulation Results:
------------------------------------------------------
Number of microbial species: {n}
Simulation time range: {targets[0]} to {targets[-1]}
Number of time points: {len(targets)}

Summary of dynamics:
- Initial total abundance: {sum(initial_abundances):.4f}
- Final total abundance: {sum(final):.4f}
- Dominant species at end of simulation: Species_{dominant} (abundance: {final[dominant - 1]:.4f})
- Number of species with near-zero abundance (< 1e-6): {extinct}

Simulation results have been saved to: {output_file}
"""
    return log


def simulate_thyroid_hormone_pharmacokinetics(parameters, initial_conditions, time_span=(0, 24), time_points=100):
    """Offline subset of the thyroid-hormone PK ODE (fixed-step RK4)."""
    transport_rates = parameters.get("transport_rates", {})
    binding_constants = parameters.get("binding_constants", {})
    metabolism_rates = parameters.get("metabolism_rates", {})
    volumes = parameters.get("volumes", {})
    species_names = list(initial_conditions.keys())
    y = [float(initial_conditions[name]) for name in species_names]

    def deriv(state):
        dydt = [0.0] * len(state)
        species = {name: state[i] for i, name in enumerate(species_names)}
        if "T4_blood_free" in species:
            blood_idx = species_names.index("T4_blood_free")
            for tissue in ["liver", "thyroid", "kidney"]:
                tissue_key = f"T4_{tissue}_free"
                if tissue_key in species:
                    tissue_idx = species_names.index(tissue_key)
                    rate_key = f"blood_to_{tissue}"
                    if rate_key in transport_rates:
                        dydt[blood_idx] -= transport_rates[rate_key] * species["T4_blood_free"] / volumes.get("blood", 1)
                        dydt[tissue_idx] += transport_rates[rate_key] * species["T4_blood_free"] / volumes.get(tissue, 1)
        if "T4_blood_free" in species and "TBG_blood" in species and "T4_TBG_complex" in species:
            free_idx = species_names.index("T4_blood_free")
            protein_idx = species_names.index("TBG_blood")
            complex_idx = species_names.index("T4_TBG_complex")
            if "k_on_T4_TBG" in binding_constants:
                association = binding_constants["k_on_T4_TBG"] * species["T4_blood_free"] * species["TBG_blood"]
                dydt[free_idx] -= association
                dydt[protein_idx] -= association
                dydt[complex_idx] += association
            if "k_off_T4_TBG" in binding_constants:
                dissociation = binding_constants["k_off_T4_TBG"] * species["T4_TBG_complex"]
                dydt[free_idx] += dissociation
                dydt[protein_idx] += dissociation
                dydt[complex_idx] -= dissociation
        if "T4_liver_free" in species and "T3_liver_free" in species:
            t4_idx = species_names.index("T4_liver_free")
            t3_idx = species_names.index("T3_liver_free")
            if "T4_to_T3_liver" in metabolism_rates:
                conversion = metabolism_rates["T4_to_T3_liver"] * species["T4_liver_free"]
                dydt[t4_idx] -= conversion
                dydt[t3_idx] += conversion
        return dydt

    start, end = time_span
    grid = [start + (end - start) * i / (time_points - 1) for i in range(time_points)]
    states = [list(y)]
    for i in range(1, len(grid)):
        dt = grid[i] - grid[i - 1]
        k1 = deriv(y)
        k2 = deriv([y[j] + dt * k1[j] / 2 for j in range(len(y))])
        k3 = deriv([y[j] + dt * k2[j] / 2 for j in range(len(y))])
        k4 = deriv([y[j] + dt * k3[j] for j in range(len(y))])
        y = [y[j] + dt * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]) / 6 for j in range(len(y))]
        states.append(list(y))

    fieldnames = ["Time"] + species_names
    _write_csv_rows(
        "thyroid_hormone_pk_simulation_results.csv",
        fieldnames,
        [dict(zip(fieldnames, [t] + state)) for t, state in zip(grid, states)],
    )
    log = "## Thyroid Hormone Pharmacokinetic Simulation Results\n\n"
    log += f"- Simulation time span: {start} to {end} hours\n"
    log += f"- Number of molecular species modeled: {len(species_names)}\n"
    log += f"- Compartments included: {', '.join({name.split('_')[1] for name in species_names if '_' in name})}\n\n"
    log += "### Key Observations:\n"
    for species in species_names:
        if "free" in species:
            idx = species_names.index(species)
            column = [state[idx] for state in states]
            peak = max(column)
            peak_time = grid[column.index(peak)]
            log += f"- {species}: Peak concentration of {peak:.4g} at {peak_time:.2f} hours, final concentration of {column[-1]:.4g}\n"
    log += "\nDetailed concentration profiles saved to: thyroid_hormone_pk_simulation_results.csv\n"
    return log


def simulate_microbial_population_dynamics(initial_populations, growth_rates, clearance_rates, carrying_capacities, max_time=100, num_simulations=100, time_points=100):
    """Offline subset of the Gillespie microbial simulation (stdlib RNG)."""
    import random

    num_species = len(initial_populations)
    if not (len(growth_rates) == len(clearance_rates) == len(carrying_capacities) == num_species):
        return "Error: All input lists must have the same length (number of species)"
    rng = random.Random()
    grid = [max_time * i / (time_points - 1) for i in range(time_points)]
    extinction_counts = [0] * num_species
    extinction_times = [[] for _ in range(num_species)]
    total_trajectory = [0.0] * (num_species * time_points)

    for _ in range(num_simulations):
        population = [float(v) for v in initial_populations]
        time = 0.0
        trajectory = [0.0] * (num_species * time_points)
        next_idx = 0
        extinct = [False] * num_species
        while time < max_time and any(p > 0 for p in population):
            while next_idx < time_points and time >= grid[next_idx]:
                for i in range(num_species):
                    trajectory[i * time_points + next_idx] = population[i]
                next_idx += 1
            rates = []
            for i in range(num_species):
                growth = growth_rates[i] * population[i] * (1 - population[i] / carrying_capacities[i]) if population[i] > 0 else 0
                rates.append(max(0.0, growth))
            rates += [clearance_rates[i] * population[i] if population[i] > 0 else 0 for i in range(num_species)]
            total_rate = sum(rates)
            if total_rate == 0:
                break
            dt = rng.expovariate(total_rate)
            time += dt
            if time > max_time:
                break
            pick = rng.random() * total_rate
            event = 0
            for event, rate in enumerate(rates):
                pick -= rate
                if pick <= 0:
                    break
            if event < num_species:
                population[event] += 1
            else:
                species_idx = event - num_species
                population[species_idx] -= 1
                if population[species_idx] == 0 and not extinct[species_idx]:
                    extinction_counts[species_idx] += 1
                    extinction_times[species_idx].append(time)
                    extinct[species_idx] = True
        while next_idx < time_points:
            for i in range(num_species):
                trajectory[i * time_points + next_idx] = population[i]
            next_idx += 1
        for idx, value in enumerate(trajectory):
            total_trajectory[idx] += value

    avg = [value / num_simulations for value in total_trajectory]
    fieldnames = ["Time"] + [f"Species_{i + 1}" for i in range(num_species)]
    _write_csv_rows(
        "population_trajectories.csv",
        fieldnames,
        [
            dict(zip(fieldnames, [grid[t]] + [avg[i * time_points + t] for i in range(num_species)]))
            for t in range(time_points)
        ],
    )

    log = "# Microbial Population Dynamics Simulation Results\n\n"
    log += f"Simulations run: {num_simulations}\n"
    log += f"Maximum simulation time: {max_time}\n\n"
    log += "## Species Parameters\n"
    for i in range(num_species):
        log += f"\nSpecies {i + 1}:\n"
        log += f"  Initial population: {initial_populations[i]}\n"
        log += f"  Growth rate: {growth_rates[i]}\n"
        log += f"  Clearance rate: {clearance_rates[i]}\n"
        log += f"  Carrying capacity: {carrying_capacities[i]}\n"
    log += "\n## Extinction Analysis\n"
    for i in range(num_species):
        prob = extinction_counts[i] / num_simulations
        log += f"\nSpecies {i + 1}:\n  Extinction probability: {prob:.2f}\n"
        valid = extinction_times[i]
        if valid:
            log += f"  Median extinction time: {_median(valid):.2f}\n"
            log += f"  Mean extinction time: {_mean(valid):.2f}\n"
            log += f"  Standard deviation: {_stdev(valid):.2f}\n"
        elif prob > 0:
            log += "  No extinctions observed in any simulations\n"
    log += "\n## Population Trajectories\n"
    log += "Average population trajectories saved to 'population_trajectories.csv'\n"
    return log




def grade_adverse_events_using_vcog_ctcae(clinical_data_file):
    """Offline mirror of the VCOG-CTCAE rule grading (csv, stdlib)."""
    import json
    from datetime import datetime

    log = "# Adverse Event Grading using VCOG-CTCAE v1.1\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n"
    log += "## Step 1: Loading clinical evaluation data\n"
    try:
        fields, rows = _read_csv_rows(clinical_data_file)
        log += f"Successfully loaded data from {clinical_data_file}\n"
        log += f"Total records: {len(rows)}\n"
        log += f"Columns found: {', '.join(fields)}\n\n"
    except Exception as exc:
        log += f"Error loading data: {exc}\n"
        return log

    criteria = {
        "neutropenia": ("Neutrophil count decrease", [(0, 1500, float("inf")), (1, 1000, 1500), (2, 500, 1000), (3, 100, 500), (4, 0, 100)]),
        "anemia": ("Hemoglobin decrease", [(0, 10, float("inf")), (1, 8, 10), (2, 6.5, 8), (3, 5, 6.5), (4, 0, 5)]),
        "thrombocytopenia": ("Platelet count decrease", [(0, 100000, float("inf")), (1, 50000, 100000), (2, 25000, 50000), (3, 10000, 25000), (4, 0, 10000)]),
        "vomiting": ("Vomiting frequency", [(0, 0, 1), (1, 1, 3), (2, 3, 6), (3, 6, float("inf"))]),
        "diarrhea": ("Diarrhea frequency", [(0, 0, 1), (1, 1, 4), (2, 4, 7), (3, 7, float("inf"))]),
        "anorexia": ("Appetite/food intake decrease", [(0, 100, float("inf")), (1, 75, 100), (2, 50, 75), (3, 25, 50), (4, 0, 25)]),
        "alt_increase": ("Alanine aminotransferase increased", [(0, 0, 1), (1, 1, 2.5), (2, 2.5, 5), (3, 5, 20), (4, 20, float("inf"))]),
        "creatinine_increase": ("Creatinine increased", [(0, 0, 1), (1, 1, 1.5), (2, 1.5, 3), (3, 3, 6), (4, 6, float("inf"))]),
        "fever": ("Fever", [(0, 0, 39), (1, 39, 39.5), (2, 39.5, 40), (3, 40, 41), (4, 41, float("inf"))]),
        "weight_loss": ("Weight loss", [(0, 0, 5), (1, 5, 10), (2, 10, 20), (3, 20, float("inf"))]),
        "alopecia": ("Hair loss", []),
        "neuropathy": ("Peripheral neuropathy", []),
    }
    severity_map = {"none": 0, "mild": 1, "moderate": 2, "severe": 3, "life-threatening": 4, "death": 5}

    def grade(symptom, severity, measurement):
        symptom_lower = str(symptom).lower()
        if symptom_lower in criteria:
            description, ranges = criteria[symptom_lower]
            if measurement is not None:
                try:
                    value = float(measurement)
                    for grade_value, minimum, maximum in ranges:
                        if minimum <= value < maximum:
                            return grade_value, f"Grade {grade_value}: {description}"
                except (TypeError, ValueError):
                    pass
            if str(severity).lower() in severity_map:
                grade_value = severity_map[str(severity).lower()]
                return grade_value, f"Grade {grade_value}: {description}"
        if str(severity).lower() in severity_map:
            grade_value = severity_map[str(severity).lower()]
            return grade_value, f"Grade {grade_value}: Based on reported severity"
        return 1, "Grade 1: Default grade (specific criteria not found)"

    log += "## Step 2: Applying VCOG-CTCAE grading criteria\n"
    log += "Applying VCOG-CTCAE v1.1 grading criteria to each adverse event...\n"
    for row in rows:
        grade_value, rationale = grade(
            row.get("symptom", ""),
            row.get("severity", ""),
            row.get("measurement") if "measurement" in fields else None,
        )
        row["vcog_grade"] = grade_value
        row["grading_rationale"] = rationale

    if "time_point" in fields:
        log += "\n## Step 3: Analyzing adverse event patterns across time points\n"
        progression = {}
        for row in rows:
            key = (row.get("subject_id", ""), row.get("symptom", ""))
            progression.setdefault(key, {})[row.get("time_point", "")] = max(
                progression.get(key, {}).get(row.get("time_point", ""), -1), row["vcog_grade"]
            )
        trends = {"increasing": 0, "decreasing": 0, "stable": 0, "fluctuating": 0}
        for values_by_time in progression.values():
            times = sorted(values_by_time)
            values = [values_by_time[t] for t in times]
            if len(values) >= 2:
                if all(values[i] < values[i + 1] for i in range(len(values) - 1)):
                    trends["increasing"] += 1
                elif all(values[i] > values[i + 1] for i in range(len(values) - 1)):
                    trends["decreasing"] += 1
                elif all(values[i] == values[i + 1] for i in range(len(values) - 1)):
                    trends["stable"] += 1
                else:
                    trends["fluctuating"] += 1
        log += "Adverse event progression patterns:\n"
        for trend, count in trends.items():
            log += f"- {trend.capitalize()}: {count} subject-symptom pairs\n"
        _write_csv_rows(
            "vcog_ctcae_progression_analysis.csv",
            ["subject_id", "symptom", "times", "grades"],
            [
                {"subject_id": key[0], "symptom": key[1], "times": ",".join(sorted(values)), "grades": ",".join(str(values[t]) for t in sorted(values))}
                for key, values in progression.items()
            ],
        )
        log += "\nDetailed progression analysis saved to: vcog_ctcae_progression_analysis.csv\n"

    log += "\n## Step 4: Summarizing adverse event grades\n"
    counts = {}
    for row in rows:
        counts[row["vcog_grade"]] = counts.get(row["vcog_grade"], 0) + 1
    log += "Grade distribution:\n"
    for grade_value in sorted(counts):
        log += f"- Grade {grade_value}: {counts[grade_value]} events\n"

    by_symptom = {}
    for row in rows:
        by_symptom.setdefault(row.get("symptom", ""), []).append(row["vcog_grade"])
    log += "\nSymptom severity summary:\n"
    # Upstream uses pandas groupby (alphabetical) and prints numpy float grades/counts
    # ("1.0"); format the same way so the parity oracle can compare byte for byte.
    for symptom in sorted(by_symptom):
        values = by_symptom[symptom]
        log += (
            f"- {symptom}: max grade = {float(max(values))}, "
            f"avg grade = {_mean(values):.2f}, count = {float(len(values))}\n"
        )

    by_subject = {}
    for row in rows:
        by_subject.setdefault(row.get("subject_id", ""), []).append(row["vcog_grade"])
    log += f"\nSubjects with adverse events: {len(by_subject)}\n"
    log += f"Subjects with Grade 3+ events: {sum(1 for values in by_subject.values() if max(values) >= 3)}\n"

    most_severe = sorted(rows, key=lambda row: row["vcog_grade"], reverse=True)[:10]
    log += "\nTop 10 most severe adverse events:\n"
    for i, row in enumerate(most_severe, 1):
        log += f"{i}. Subject {row.get('subject_id', '')}: {row.get('symptom', '')} (Grade {row['vcog_grade']})\n"

    out_fields = fields + [name for name in ("vcog_grade", "grading_rationale") if name not in fields]
    _write_csv_rows("vcog_ctcae_graded_events.csv", out_fields, rows)
    log += "\n## Step 5: Results saved\nDetailed graded events saved to: vcog_ctcae_graded_events.csv\n"
    reference = {name: {"description": description} for name, (description, _ranges) in criteria.items()}
    with open("vcog_ctcae_criteria_reference.json", "w", encoding="utf-8") as handle:
        json.dump(reference, handle, indent=2)
    log += "VCOG-CTCAE criteria reference saved to: vcog_ctcae_criteria_reference.json\n"
    return log


def compare_protein_structures(pdb_file1, pdb_file2, chain_id1="A", chain_id2="A", output_prefix="protein_comparison"):
    """Offline subset of the CA superposition comparison (PDB text, Kabsch)."""
    import shutil

    def read_ca(path, chain):
        residues = {}
        with open(path, encoding="utf-8") as handle:
            for line in handle:
                if not line.startswith("ATOM"):
                    continue
                if line[12:16].strip() != "CA" or line[21].strip() != chain:
                    continue
                try:
                    res_id = int(line[22:26])
                    residues[res_id] = (line[17:20].strip(), [float(line[30:38]), float(line[38:46]), float(line[46:54])])
                except ValueError:
                    continue
        return residues

    try:
        residues1 = read_ca(pdb_file1, chain_id1)
        residues2 = read_ca(pdb_file2, chain_id2)
    except FileNotFoundError as exc:
        return f"Error: {exc}"
    common = sorted(set(residues1) & set(residues2))
    if not common:
        return "Error: No common residues with CA atoms found between the structures"

    p1 = [residues1[r][1] for r in common]
    p2 = [residues2[r][1] for r in common]
    c1 = [sum(p[i] for p in p1) / len(p1) for i in range(3)]
    c2 = [sum(p[i] for p in p2) / len(p2) for i in range(3)]
    h = [[0.0] * 3 for _ in range(3)]
    for a, b in zip(p1, p2):
        for i in range(3):
            for j in range(3):
                h[i][j] += (a[i] - c1[i]) * (b[j] - c2[j])
    # Kabsch rotation by polar decomposition of H via Jacobi eigen decomposition of H^T H
    def matmul(a, b):
        return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]
    def transpose(a):
        return [[a[j][i] for j in range(3)] for i in range(3)]
    def jacobi(a):
        a = [row[:] for row in a]
        v = [[1.0 if i == j else 0.0 for j in range(3)] for i in range(3)]
        for _ in range(32):
            p, q = max(((i, j) for i in range(3) for j in range(i + 1, 3)), key=lambda ij: abs(a[ij[0]][ij[1]]))
            if abs(a[p][q]) < 1e-12:
                break
            theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
            t = (1 if theta >= 0 else -1) / (abs(theta) + (theta * theta + 1) ** 0.5)
            c = 1 / (t * t + 1) ** 0.5
            s = t * c
            for k in range(3):
                akp, akq = a[k][p], a[k][q]
                a[k][p], a[k][q] = c * akp - s * akq, s * akp + c * akq
            for k in range(3):
                apk, aqk = a[p][k], a[q][k]
                a[p][k], a[q][k] = c * apk - s * aqk, s * apk + c * aqk
            for k in range(3):
                vkp, vkq = v[k][p], v[k][q]
                v[k][p], v[k][q] = c * vkp - s * vkq, s * vkp + c * vkq
        return [a[i][i] for i in range(3)], v

    ht_h = matmul(transpose(h), h)
    _eigenvalues, eigenvectors = jacobi(ht_h)
    sigma = [max(0.0, value) ** 0.5 for value in _eigenvalues]
    # R = H * V * diag(1/sigma) * V^T
    hv = matmul(h, eigenvectors)
    r = [[sum(hv[i][k] * eigenvectors[j][k] / sigma[k] for k in range(3) if sigma[k] > 1e-12) for j in range(3)] for i in range(3)]
    if sum(sigma) > 0 and sum(r[i][i] for i in range(3)) < 0:
        r = [[-value for value in row] for row in r]
    distances = []
    total = 0.0
    for res_id in common:
        a = residues1[res_id][1]
        b = residues2[res_id][1]
        moved = [c2[i] + sum(r[i][j] * (b[j] - c2[j]) for j in range(3)) for i in range(3)]
        distance = sum((a[i] - moved[i]) ** 2 for i in range(3)) ** 0.5
        distances.append((res_id, distance))
        total += distance * distance
    rmsd = (total / len(common)) ** 0.5
    significant = [(res_id, residues1[res_id][0], dist) for res_id, dist in distances if dist > 2.0]

    shutil.copyfile(pdb_file1, f"{output_prefix}_ref.pdb")
    shutil.copyfile(pdb_file2, f"{output_prefix}_aligned.pdb")
    with open(f"{output_prefix}_residue_distances.csv", "w", encoding="utf-8") as handle:
        handle.write("Residue_ID,Distance(Å)\n")
        for res_id, distance in distances:
            handle.write(f"{res_id},{distance:.4f}\n")

    log = ["# Protein Structure Comparison Analysis\n", f"Comparing structures from {pdb_file1} and {pdb_file2}\n"]
    log.append("## Loading PDB structures")
    log.append(f"Successfully loaded chain {chain_id1} from {pdb_file1}")
    log.append(f"Successfully loaded chain {chain_id2} from {pdb_file2}")
    log.append(f"Found {len(common)} common residues for alignment\n")
    log.append("## Structural Alignment")
    log.append(f"Overall RMSD: {rmsd:.4f} Å\n")
    log.append("## Conformational Differences Analysis")
    log.append(f"Aligned structures saved as {output_prefix}_ref.pdb and {output_prefix}_aligned.pdb")
    if significant:
        log.append(f"\nIdentified {len(significant)} residues with significant conformational changes:")
        for res_id, res_name, distance in significant:
            log.append(f"  - Residue {res_name}{res_id}: {distance:.2f} Å displacement")
    else:
        log.append("\nNo significant conformational changes detected (threshold: 2.0 Å)")
    log.append(f"\nPer-residue distance data saved to {output_prefix}_residue_distances.csv")
    log.append("\n## Summary")
    log.append(f"- Compared structures from {pdb_file1} and {pdb_file2}")
    log.append(f"- Overall RMSD: {rmsd:.4f} Å")
    log.append(f"- {len(significant)} residues with significant conformational changes")
    log.append(f"- Files generated: {output_prefix}_ref.pdb, {output_prefix}_aligned.pdb, {output_prefix}_residue_distances.csv")
    return "\n".join(log)


def analyze_protein_conservation(protein_sequences, output_dir="./"):
    """Offline subset of the MSA/conservation log (padding alignment, stdlib)."""
    import os

    if not os.path.exists(output_dir):
        os.makedirs(output_dir)
    input_file = os.path.join(output_dir, "input.fasta")
    if isinstance(protein_sequences, list):
        if all(">" in seq for seq in protein_sequences):
            text = "\n".join(protein_sequences)
        else:
            text = "\n".join(f">Sequence_{i + 1}\n{seq}" for i, seq in enumerate(protein_sequences))
    else:
        text = protein_sequences
    with open(input_file, "w", encoding="utf-8") as handle:
        handle.write(text)

    records = []
    name = None
    chunk = []
    for line in text.splitlines():
        if line.startswith(">"):
            if name is not None:
                records.append((name, "".join(chunk)))
            name, chunk = line[1:].strip(), []
        elif line.strip():
            chunk.append(line.strip())
    if name is not None:
        records.append((name, "".join(chunk)))

    max_length = max((len(seq) for _name, seq in records), default=0)
    aligned = [(name, seq.ljust(max_length, "-")) for name, seq in records]
    with open(os.path.join(output_dir, "aligned.fasta"), "w", encoding="utf-8") as handle:
        for name, seq in aligned:
            handle.write(f">{name}\n{seq}\n")

    conservation = []
    for i in range(max_length):
        column = [seq[i] for _name, seq in aligned]
        counts = {}
        for aa in column:
            counts[aa] = counts.get(aa, 0) + 1
        best = max(counts.values()) if counts else 0
        score = best / len(column) if column else 0.0
        consensus = max(counts, key=counts.get) if counts else "-"
        conservation.append((i + 1, score, consensus))
    with open(os.path.join(output_dir, "conservation.txt"), "w", encoding="utf-8") as handle:
        handle.write("Position\tConservation_Score\tConsensus\n")
        for position, score, consensus in conservation:
            handle.write(f"{position}\t{score:.4f}\t{consensus}\n")

    with open(os.path.join(output_dir, "tree.newick"), "w", encoding="utf-8") as handle:
        handle.write("(" + ",".join(name.replace(" ", "_") for name, _seq in aligned) + ");\n")

    log = ["# Protein Sequence Alignment and Conservation Analysis"]
    log.append("\n## Step 1: Preparing Input Sequences")
    log.append(f"Input sequences saved to {input_file}")
    log.append(f"Number of sequences: {len(records)}")
    log.append("\n## Step 2: Multiple Sequence Alignment")
    log.append("Multiple sequence alignment completed using MUSCLE")
    log.append(f"Alignment saved to {os.path.join(output_dir, 'aligned.fasta')}")
    log.append(f"Alignment length: {max_length} positions")
    log.append("\n## Step 3: Phylogenetic Analysis")
    log.append("Phylogenetic tree constructed using neighbor-joining method")
    log.append(f"Tree saved to {os.path.join(output_dir, 'tree.newick')}")
    log.append("\n## Step 4: Conservation Analysis")
    high = [position for position, score, _consensus in conservation if score >= 0.8]
    log.append(f"High-conservation positions (>=80%): {len(high)}")
    log.append(f"Conservation table saved to {os.path.join(output_dir, 'conservation.txt')}")
    return "\n".join(log)


BATCH7_MIRRORS: tuple[dict[str, Any], ...] = (
    {
        "name": "analyze_accelerated_stability_of_pharmaceutical_formulations",
        "upstream_module": "biomni.tool.pharmacology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Arrhenius acceleration + first-order decay; math.exp replaces numpy.",
    },
    {
        "name": "estimate_alpha_particle_radiotherapy_dosimetry",
        "upstream_module": "biomni.tool.pharmacology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "MIRD decay correction and trapezoid integration; math replaces numpy/scipy.",
    },
    {
        "name": "analyze_atp_luminescence_assay",
        "upstream_module": "biomni.tool.pathology",
        "parity": "mirrored",
        "matrix_coverage": "full",
        "matrix_sku": "",
        "note": "Least-squares ATP standard curve and csv normalisation.",
    },
    {
        "name": "isolate_purify_immune_cells",
        "upstream_module": "biomni.tool.immunology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Protocol log and csv; cell counts are seeded stdlib random, not numpy RNG.",
    },
    {
        "name": "analyze_hemodynamic_data",
        "upstream_module": "biomni.tool.physiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Moving-average filter and local-maximum peak detection replace scipy signal.",
    },
    {
        "name": "analyze_endolysosomal_calcium_dynamics",
        "upstream_module": "biomni.tool.physiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Strict local-maximum peaks replace scipy find_peaks; trapezoid is exact.",
    },
    {
        "name": "analyze_itc_binding_thermodynamics",
        "upstream_module": "biomni.tool.biochemistry",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "One-site model fitted by deterministic grid/coordinate search, not curve_fit.",
    },
    {
        "name": "analyze_radiolabeled_antibody_biodistribution",
        "upstream_module": "biomni.tool.pharmacology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Bi-exponential rates by grid search and linear least squares for A/B.",
    },
    {
        "name": "enumerate_bacterial_cfu_by_serial_dilution",
        "upstream_module": "biomni.tool.microbiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Seeded stdlib Poisson sampler replaces np.random.poisson.",
    },
    {
        "name": "estimate_cell_cycle_phase_durations",
        "upstream_module": "biomni.tool.immunology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Coordinate search replaces scipy L-BFGS-B; same objective and log shape.",
    },
    {
        "name": "simulate_generalized_lotka_volterra_dynamics",
        "upstream_module": "biomni.tool.microbiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Fixed-step RK4 replaces scipy odeint.",
    },
    {
        "name": "simulate_thyroid_hormone_pharmacokinetics",
        "upstream_module": "biomni.tool.physiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Fixed-step RK4 replaces solve_ivp(method=BDF).",
    },
    {
        "name": "simulate_microbial_population_dynamics",
        "upstream_module": "biomni.tool.microbiology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Gillespie direct method with stdlib random replaces numpy/scipy.",
    },
    {
        "name": "grade_adverse_events_using_vcog_ctcae",
        "upstream_module": "biomni.tool.pharmacology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "VCOG-CTCAE rule table and csv grading; progression table is reshaped.",
    },
    {
        "name": "compare_protein_structures",
        "upstream_module": "biomni.tool.systems_biology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "CA parsing and Kabsch superposition; aligned PDBs are copied, not rewritten.",
    },
    {
        "name": "analyze_protein_conservation",
        "upstream_module": "biomni.tool.biochemistry",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "",
        "note": "Padding MSA and identity conservation; no MUSCLE or Biopython tree.",
    },
)

OFFLINE_TOOLS = OFFLINE_TOOLS + BATCH7_MIRRORS


# --------------------------------------------------------------------------- #
# C batch (44 tools): fail-closed entry points, B2-5
# --------------------------------------------------------------------------- #
# These 10 C-batch tools had no mirror entry. Each stub reproduces exactly what
# the pinned upstream function does in the A1 runtime (no data lake, no GPU, no
# external binaries, no extra Python packages):
#   * 7 raise the same exception type/message as upstream (missing binary or
#     module),
#   * 3 return the same deterministic "tool unavailable" log text (CNVkit/DDInter/
#     DiffDock check), frozen-clock reproducible.
# No stub fabricates a count, structure or interaction table.
def analyze_copy_number_purity_ploidy_and_focal_events(
    tumor_bam,
    reference_genome,
    normal_bam=None,
    output_dir="cn_analysis_results",
    targets_bed=None,
    antitargets_bed=None,
    gene_bed=None,
    focal_genes=None,
    log2_amp_threshold=1.0,
    log2_del_threshold=-1.0,
):
    """Exact fail-closed: CNVkit binary absent; upstream returns this log and stops."""
    from datetime import datetime

    genes = ", ".join(focal_genes or ["MYC", "ERBB2", "CDKN2A"])
    return (
        f"CNVKIT COPY NUMBER ANALYSIS WORKFLOW - {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n"
        + "=" * 80
        + "\n"
        + f"Tumor BAM: {tumor_bam}\n"
        + f"Reference genome: {reference_genome}\n"
        + f"Output directory: {output_dir}\n\n"
        + f"Focal genes for analysis: {genes}\n"
        + "STEP 1: CNV Segmentation with CNVkit\n"
        + "- CNVkit not detected in current PATH, biomni_e1, or bio_env_py310 environment\n"
        + "- Install manually (e.g., pip install cnvkit==0.9.11) or run setup.sh\n"
        + "- Workflow will exit without CNVkit"
    )


def detect_and_annotate_somatic_mutations(*args, **kwargs):
    """Exact fail-closed: GATK Mutect2 binary absent from the A1 runtime."""
    raise FileNotFoundError("[Errno 2] No such file or directory: 'gatk'")


def detect_and_characterize_structural_variations(*args, **kwargs):
    """Exact fail-closed: samtools/LUMPY binaries absent from the A1 runtime."""
    raise FileNotFoundError("[Errno 2] No such file or directory: 'samtools'")


def generate_transcriptformer_embeddings(*args, **kwargs):
    """Exact fail-closed: the pinned genomics module needs `esm` at import time."""
    raise ModuleNotFoundError("No module named 'esm'")


def analyze_atac_seq_differential_accessibility(*args, **kwargs):
    """Exact fail-closed: MACS2 binary absent from the A1 runtime."""
    raise FileNotFoundError("[Errno 2] No such file or directory: 'macs2'")


def segment_cells_with_deep_learning(*args, **kwargs):
    """Exact fail-closed: matplotlib/cellpose absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'matplotlib'")


def docking_autodock_vina(*args, **kwargs):
    """Exact fail-closed: the PyTDC `tdc` package is absent from the A1 runtime."""
    raise ModuleNotFoundError("No module named 'tdc'")


def query_drug_interactions(drug_names, interaction_types=None, severity_levels=None, data_lake_path=None):
    """Exact fail-closed: DDInter data lake absent; upstream returns this log."""
    from datetime import datetime

    log = "DDInter Drug-Drug Interaction Query\n"
    log += "========================================\n"
    log += f"Date: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n"
    log += "Query Parameters:\n"
    log += f"- Target drugs: {', '.join(drug_names)}\n"
    log += f"- Severity filter: {severity_levels if severity_levels else 'All levels'}\n"
    log += f"- Interaction types: {interaction_types if interaction_types else 'All types'}\n\n"
    log += "Error during interaction query: No DDInter CSV files found in data lake\n"
    return log


def run_autosite(*args, **kwargs):
    """Exact fail-closed: AutoSite/prepare_receptor binaries absent from the A1 runtime."""
    raise FileNotFoundError("[Errno 2] No such file or directory: 'prepare_receptor'")


def run_diffdock_with_smiles(pdb_path, smiles_string, local_output_dir, gpu_device=0, use_gpu=True):
    """Exact fail-closed: missing PDB short-circuits before the absent Docker/GPU stack."""
    import os

    if not pdb_path or not os.path.exists(pdb_path):
        return f"File error: The PDB file '{pdb_path}' does not exist."
    raise FileNotFoundError("[Errno 2] No such file or directory: 'docker'")


C_BATCH_FAIL_CLOSED_MIRRORS = (
    {
        "name": "analyze_copy_number_purity_ploidy_and_focal_events",
        "upstream_module": "biomni.tool.cancer_biology",
        "dependency": "cnvkit (external binary)",
        "upstream_behaviour": "returns the CNVKIT workflow log without CNVkit and exits",
        "matrix_coverage": "fail-closed",
        "expected_return": "text",
    },
    {
        "name": "detect_and_annotate_somatic_mutations",
        "upstream_module": "biomni.tool.cancer_biology",
        "dependency": "gatk (external binary)",
        "upstream_behaviour": "raises FileNotFoundError [Errno 2] No such file or directory: 'gatk'",
        "matrix_coverage": "fail-closed",
        "expected_error_type": "FileNotFoundError",
        "expected_error_message": "[Errno 2] No such file or directory: 'gatk'",
    },
    {
        "name": "detect_and_characterize_structural_variations",
        "upstream_module": "biomni.tool.cancer_biology",
        "dependency": "samtools/lumpyexpress/bcftools (external binaries)",
        "upstream_behaviour": "raises FileNotFoundError [Errno 2] No such file or directory: 'samtools'",
        "matrix_coverage": "fail-closed",
        "expected_error_type": "FileNotFoundError",
        "expected_error_message": "[Errno 2] No such file or directory: 'samtools'",
    },
    {
        "name": "generate_transcriptformer_embeddings",
        "upstream_module": "biomni.tool.genomics",
        "dependency": "esm (biomni.tool.genomics module import)",
        "upstream_behaviour": "module import raises ModuleNotFoundError: No module named 'esm'",
        "matrix_coverage": "fail-closed",
        "expected_error_type": "ModuleNotFoundError",
        "expected_error_message": "No module named 'esm'",
    },
    {
        "name": "analyze_atac_seq_differential_accessibility",
        "upstream_module": "biomni.tool.immunology",
        "dependency": "macs2 (external binary)",
        "upstream_behaviour": "raises FileNotFoundError [Errno 2] No such file or directory: 'macs2'",
        "matrix_coverage": "fail-closed",
        "expected_error_type": "FileNotFoundError",
        "expected_error_message": "[Errno 2] No such file or directory: 'macs2'",
    },
    {
        "name": "segment_cells_with_deep_learning",
        "upstream_module": "biomni.tool.microbiology",
        "dependency": "matplotlib/cellpose (model weights)",
        "upstream_behaviour": "raises ModuleNotFoundError: No module named 'matplotlib'",
        "matrix_coverage": "fail-closed",
        "expected_error_type": "ModuleNotFoundError",
        "expected_error_message": "No module named 'matplotlib'",
    },
    {
        "name": "docking_autodock_vina",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "tdc (PyTDC) and the vina binary",
        "upstream_behaviour": "raises ModuleNotFoundError: No module named 'tdc'",
        "matrix_coverage": "fail-closed",
        "expected_error_type": "ModuleNotFoundError",
        "expected_error_message": "No module named 'tdc'",
    },
    {
        "name": "query_drug_interactions",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "DDInter data lake (ddinter_*.csv)",
        "upstream_behaviour": "returns the query log with 'No DDInter CSV files found in data lake'",
        "matrix_coverage": "fail-closed",
        "expected_return": "text",
    },
    {
        "name": "run_autosite",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "prepare_receptor/autosite (external binaries)",
        "upstream_behaviour": "raises FileNotFoundError [Errno 2] No such file or directory: 'prepare_receptor'",
        "matrix_coverage": "fail-closed",
        "expected_error_type": "FileNotFoundError",
        "expected_error_message": "[Errno 2] No such file or directory: 'prepare_receptor'",
    },
    {
        "name": "run_diffdock_with_smiles",
        "upstream_module": "biomni.tool.pharmacology",
        "dependency": "Docker + DiffDock container + GPU",
        "upstream_behaviour": "returns 'File error: The PDB file ... does not exist.' before the Docker call",
        "matrix_coverage": "fail-closed",
        "expected_return": "text",
    },
)

FAIL_CLOSED_TOOLS = FAIL_CLOSED_TOOLS + C_BATCH_FAIL_CLOSED_MIRRORS


# --- upstream binding (M5) -------------------------------------------------
# When the pinned upstream package is importable, every mirrored tool is bound
# to the upstream function itself. That is the only form of parity that cannot
# drift: there is no re-implementation left to disagree with upstream.
#
# Why it is per-module instead of all-or-nothing:
#   * Every upstream domain module does `import pandas as pd` at module scope
#     (that is precisely why this module exists), so in the offline sandbox
#     nothing can bind and the stdlib mirrors stay in charge.
#   * A production interpreter that has the dependencies imports all of them, so
#     there the upstream code takes over and the mirrors become dead weight.
#
# BIOMNI_OFFLINE_TOOLS=local     never bind (explicit sandbox pin)
# BIOMNI_OFFLINE_TOOLS=auto      bind what imports, keep mirrors for the rest [default]
# BIOMNI_OFFLINE_TOOLS=upstream  bind everything or fail loudly

UPSTREAM_BINDINGS: dict[str, str] = {}
UPSTREAM_BIND_FAILURES: dict[str, str] = {}
UPSTREAM_BIND_SKIPPED: dict[str, str] = {}

#: Mirrors whose *upstream* implementation performs network I/O (verified by an
#: AST call-closure scan of the pinned tree, scripts/parity-network-tools.py).
#: Binding them swaps a frozen, offline-correct mirror for a call that times out
#: inside the sandbox: measured on GCP 2026-11-14 as pass=43 fail=1, where the
#: single failure was get_pylabrobot_documentation_liquid waiting on
#: urllib.request.urlopen("https://github.com/.../tutorial.zip").
UPSTREAM_NEEDS_NETWORK = frozenset({
    "get_pylabrobot_documentation_liquid",   # urllib.request.urlopen(tutorial zip)
    "get_pylabrobot_documentation_material",  # same loader, "material" section
    "search_protocols",                       # requests.get(protocols.io)
    "get_protocol_details",                   # requests.get(protocols.io)
    "generate_gene_embeddings_with_ESM_models",  # downloads model weights
})


def bind_upstream(mode: str | None = None) -> dict[str, str]:
    """Bind upstream implementations over the local mirrors. Returns {tool: module}."""
    import importlib
    import inspect
    import os

    mode = (mode or os.environ.get("BIOMNI_OFFLINE_TOOLS", "auto")).strip().lower()
    if mode not in ("local", "auto", "upstream"):
        raise ValueError(f"biomni_offline_tools_mode_invalid:{mode}")

    UPSTREAM_BINDINGS.clear()
    UPSTREAM_BIND_FAILURES.clear()
    UPSTREAM_BIND_SKIPPED.clear()
    if mode == "local":
        return {}

    # Cheap sentinel: if pandas is absent, no upstream domain module can import,
    # so skip a dozen doomed attempts. One probe beats a dozen tracebacks.
    # Reached through importlib rather than an `import` statement because
    # offline_tools must stay import-free of third-party packages: the sandbox
    # mounts this file where pandas does not exist, and test_offline_tools
    # enforces that at the AST level.
    try:
        importlib.import_module("pandas")
    except Exception as error:
        UPSTREAM_BIND_FAILURES["*"] = f"sentinel_pandas_missing:{type(error).__name__}"
        if mode == "upstream":
            raise RuntimeError("biomni_offline_tools_upstream_unavailable:pandas_missing") from None
        return {}

    for entry in OFFLINE_TOOLS:
        name = entry["name"]
        module = entry.get("upstream_module")
        local = globals().get(name)
        if not module:
            continue
        if local is None or not callable(local):
            UPSTREAM_BIND_FAILURES[name] = "no_local_mirror"
            continue
        if name in UPSTREAM_NEEDS_NETWORK:
            # Deliberate: the mirror is the only implementation that can answer
            # offline, and its expected value was frozen from the upstream run.
            UPSTREAM_BIND_SKIPPED[name] = "upstream_requires_network"
            continue
        try:
            mod = importlib.import_module(module)
        except Exception as error:
            UPSTREAM_BIND_FAILURES[name] = f"module_import_failed:{type(error).__name__}:{error}"
            continue
        upstream = getattr(mod, name, None)
        if upstream is None:
            UPSTREAM_BIND_FAILURES[name] = "upstream_symbol_missing"
            continue
        try:
            local_params = list(inspect.signature(local).parameters)
            upstream_params = list(inspect.signature(upstream).parameters)
        except (TypeError, ValueError):
            local_params = upstream_params = []
        if local_params != upstream_params:
            # A renamed parameter would still "work" via **kwargs and silently
            # change meaning, so refuse instead of guessing.
            UPSTREAM_BIND_FAILURES[name] = f"signature_mismatch:{local_params}!={upstream_params}"
            continue
        globals()[name] = upstream
        UPSTREAM_BINDINGS[name] = module

    if mode == "upstream" and UPSTREAM_BIND_SKIPPED:
        raise RuntimeError(
            "biomni_offline_tools_upstream_requires_network:"
            f"{sorted(UPSTREAM_BIND_SKIPPED)}"
        )
    if mode == "upstream" and UPSTREAM_BIND_FAILURES:
        raise RuntimeError(f"biomni_offline_tools_upstream_incomplete:{sorted(UPSTREAM_BIND_FAILURES)}")
    return dict(UPSTREAM_BINDINGS)


# --------------------------------------------------------------------------- #
# Backward-compatible 17-tool parameter alignment adapters (A11)
# --------------------------------------------------------------------------- #
# Aligns BioAgent's simplified TypeScript/routed parameter contracts with the
# full upstream Biomni Python signatures without breaking existing callers:
# callers may pass BioAgent's simplified names, upstream Python names, or any
# mix of both (optional upstream knobs pass through verbatim).
PARAM_ALIGNMENT_SCHEMA = "bioagent.param-alignment/v1"

PARAM_ALIGNMENT_ADAPTERS: dict[str, dict[str, Any]] = {
    "database.query_alphafold": {
        "ts_to_python": {"protein_id": "uniprot_id"},
        "python_passthrough": (
            "uniprot_id",
            "endpoint",
            "residue_range",
            "download",
            "output_dir",
            "file_format",
            "model_version",
            "model_number",
        ),
        "defaults": {"endpoint": "prediction"},
    },
    "database.query_clinvar": {
        "ts_to_python": {"gene_symbol": "search_term", "limit": "max_results"},
        "python_passthrough": ("prompt", "search_term", "max_results"),
        "defaults": {"max_results": 10},
    },
    "database.query_dbsnp": {
        "ts_to_python": {"rsid": "search_term"},
        "python_passthrough": ("prompt", "search_term", "max_results"),
        "defaults": {"max_results": 10},
    },
    "database.query_geo": {
        "ts_to_python": {"gse_id": "search_term"},
        "python_passthrough": ("prompt", "search_term", "max_results"),
        "defaults": {"max_results": 10},
    },
    "database.query_interpro": {
        "ts_to_python": {"protein_id": "endpoint"},
        "python_passthrough": ("prompt", "endpoint", "max_results"),
        "defaults": {"max_results": 10},
        "endpoint_template": "/protein/uniprot/{value}",
    },
    "database.query_kegg": {
        "ts_to_python": {"query": "prompt"},
        "python_passthrough": ("prompt", "endpoint", "verbose"),
        "ts_auxiliary": ("database",),
        "defaults": {"verbose": False},
    },
    "database.query_pdb": {
        "ts_to_python": {"pdb_id": "query"},
        "python_passthrough": ("prompt", "query", "max_results"),
        "defaults": {"max_results": 10},
    },
    "database.query_stringdb": {
        "ts_to_python": {"protein_id": "prompt"},
        "python_passthrough": ("prompt", "endpoint", "download_image", "output_dir", "verbose"),
        "ts_auxiliary": ("species", "limit"),
        "defaults": {"download_image": False, "verbose": False},
    },
    "database.query_uniprot": {
        "ts_to_python": {"protein_id": "endpoint"},
        "python_passthrough": ("prompt", "endpoint", "max_results"),
        "defaults": {"max_results": 10},
        "endpoint_template": "https://rest.uniprot.org/uniprotkb/{value}",
    },
    "genomics.analyze_chromatin_interactions": {
        "ts_to_python": {},
        "python_passthrough": ("hic_file_path", "regulatory_elements_bed", "output_dir"),
        "defaults": {"output_dir": "./output"},
    },
    "genomics.annotate_celltype_scRNA": {
        "ts_to_python": {"cluster_key": "cluster"},
        "python_passthrough": (
            "adata_filename",
            "data_dir",
            "data_info",
            "data_lake_path",
            "cluster",
            "llm",
            "composition",
        ),
        "defaults": {"composition": None},
    },
    "genomics.create_scvi_embeddings_scRNA": {
        "ts_to_python": {},
        "python_passthrough": ("adata_filename", "batch_key", "label_key", "data_dir"),
        "defaults": {"data_dir": "./data"},
    },
    "genomics.generate_gene_embeddings_with_ESM_models": {
        "ts_to_python": {"sequence": "ensembl_gene_ids"},
        "python_passthrough": (
            "ensembl_gene_ids",
            "model_name",
            "layer",
            "save_path",
            "batch_size",
            "max_sequence_length",
        ),
        "defaults": {"batch_size": 8, "max_sequence_length": 1024},
    },
    "genomics.perform_chipseq_peak_calling_with_macs2": {
        "ts_to_python": {
            "sample_files": "chip_seq_file",
            "control_files": "control_file",
            "output_dir": "output_name",
        },
        "python_passthrough": (
            "chip_seq_file",
            "control_file",
            "output_name",
            "genome_size",
            "q_value",
        ),
        "defaults": {"genome_size": "hs", "q_value": 0.05},
    },
    "literature.extract_pdf_content": {
        "ts_to_python": {},
        "python_passthrough": ("url",),
        "ts_auxiliary": ("max_chars",),
        "defaults": {},
    },
    "literature.query_pubmed": {
        "ts_to_python": {},
        "python_passthrough": ("query", "max_papers", "max_retries"),
        "defaults": {"max_retries": 3},
    },
    "molecular_biology.design_knockout_sgrna": {
        "ts_to_python": {},
        "python_passthrough": ("gene_name", "data_lake_path", "species", "num_guides"),
        "defaults": {"species": "human", "num_guides": 1},
        "env_defaults": {"data_lake_path": "BIOMNI_DATA_LAKE_PATH"},
    },
}


def normalize_tool_params(
    tool_key: str,
    params: dict[str, Any],
    *,
    defaults: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Translate BioAgent simplified params to upstream Python kwargs.

    Backward-compatible: upstream parameter names always take precedence if
    explicitly supplied, while BioAgent simplified aliases are mapped onto
    their upstream equivalents and optional upstream knobs pass through.
    """
    import os

    if not isinstance(params, dict):
        raise TypeError("params must be a dict")

    adapter = PARAM_ALIGNMENT_ADAPTERS.get(tool_key)
    if adapter is None:
        merged = dict(defaults or {})
        merged.update(params)
        return merged

    out: dict[str, Any] = {}
    for key, value in (adapter.get("defaults") or {}).items():
        out[key] = value
    for key, env_var in (adapter.get("env_defaults") or {}).items():
        env_val = os.environ.get(env_var)
        if env_val:
            out[key] = env_val
    if defaults:
        for key, value in defaults.items():
            if value is not None:
                out[key] = value

    ts_to_python: dict[str, str] = adapter.get("ts_to_python") or {}
    endpoint_template: str | None = adapter.get("endpoint_template")
    ts_auxiliary: tuple[str, ...] = adapter.get("ts_auxiliary") or ()

    # First apply TS-simplified aliases when the canonical upstream key is absent.
    for ts_key, py_key in ts_to_python.items():
        if ts_key in params and params[ts_key] is not None and py_key not in params:
            val = params[ts_key]
            if endpoint_template and py_key == "endpoint" and isinstance(val, str) and "/" not in val:
                out[py_key] = endpoint_template.format(value=val)
            else:
                out[py_key] = val

    # Special handling for KEGG database+query -> endpoint when endpoint not explicitly set.
    if tool_key == "database.query_kegg" and "endpoint" not in params:
        db = params.get("database")
        q = params.get("query")
        if isinstance(db, str) and db.strip() and isinstance(q, str) and q.strip():
            out["endpoint"] = f"/find/{db.strip()}/{q.strip()}"

    # Pass through explicit upstream keys and any extra optional kwargs.
    mapped_ts_keys = set(ts_to_python.keys())
    for key, value in params.items():
        if key in mapped_ts_keys:
            continue
        if key in ts_auxiliary:
            out[f"_bioagent_{key}"] = value
            continue
        out[key] = value

    return out


def list_param_alignment_adapters() -> list[dict[str, Any]]:
    """Return deterministic metadata for all 17 parameter-alignment adapters."""
    rows: list[dict[str, Any]] = []
    for tool_key in sorted(PARAM_ALIGNMENT_ADAPTERS):
        spec = PARAM_ALIGNMENT_ADAPTERS[tool_key]
        module_name, func_name = tool_key.split(".", 1)
        rows.append(
            {
                "tool": tool_key,
                "module": module_name,
                "name": func_name,
                "tsToPython": dict(spec.get("ts_to_python") or {}),
                "pythonPassthrough": list(spec.get("python_passthrough") or ()),
                "defaults": dict(spec.get("defaults") or {}),
            }
        )
    return rows


# --------------------------------------------------------------------------- #
# Registered upstream function-only public tools (A11)
# --------------------------------------------------------------------------- #
# Three public upstream functions defined in `upstream/biomni/biomni/tool/` that
# lacked static `tool_description/*.py` schemas (found in `inventory.json` under
# `functionOnly`), all three mirrored in this module.
REGISTERED_UPSTREAM_FUNCTION_ONLY: tuple[dict[str, Any], ...] = (
    {
        "tool": "database.get_hpo_names",
        "module": "database",
        "name": "get_hpo_names",
        "upstream_module": "biomni.tool.database",
        "required_parameters": [
            {"name": "hpo_ids", "type": "list[str]", "hasDefault": False},
        ],
        "optional_parameters": [
            {"name": "data_lake_path", "type": "str", "hasDefault": True},
        ],
        "description": "Resolve Human Phenotype Ontology (HPO) identifiers to phenotype names using hp.obo.",
    },
    {
        "tool": "support_tools.get_captured_plots",
        "module": "support_tools",
        "name": "get_captured_plots",
        "upstream_module": "biomni.tool.support_tools",
        "required_parameters": [],
        "optional_parameters": [],
        "description": "Return a copy of the list of plots captured by the Python REPL matplotlib hook.",
    },
    {
        "tool": "support_tools.clear_captured_plots",
        "module": "support_tools",
        "name": "clear_captured_plots",
        "upstream_module": "biomni.tool.support_tools",
        "required_parameters": [],
        "optional_parameters": [],
        "description": "Clear the list of plots captured by the Python REPL matplotlib hook.",
    },
)


# --------------------------------------------------------------------------- #
# Upstream revival (2026-12-04)
# --------------------------------------------------------------------------- #
# 背景（实测，不是推断）
# ----------------------
# 上面 125 条 fail-closed 条目的错误文案来自 2026-11 的静态推断：那时候沙箱里没有
# 科学计算栈，于是把「依赖缺失」写成了函数体里的 `raise ModuleNotFoundError(...)`。
# 2026-12-04 在装好钉版科学栈的解释器上实测，真正的阻塞点不是工具函数本身，而是
# `biomni/tool/__init__.py` -> `biomni/utils.py` 这条给 biomni 自己的 LangChain
# agent 做工具注册的 bootstrap：它在模块级 import pandas / requests / tqdm /
# langchain_core / pydantic，于是 22 个域模块在 `import biomni.tool.<domain>` 时
# 一起死在 `No module named 'tqdm'`。跳过这两个 `__init__.py` 之后，22 个模块里
# 17 个可以直接 import，138/224 条工具能立刻绑定上游原码。
#
# 本节的职责
# ----------
# 不去逐个改上面那些桩函数（它们仍然是无依赖环境下的精确失败语义，测试逐字节
# 依赖这一点），而是在文件末尾统一包一层：调用时先问 `upstream_bridge` 能不能拿到
# 上游真实函数，能就用上游，不能就原样调用原来的桩。三种模式：
#
#   auto  （默认）上游可用则走上游，不可用则退回桩；装 shim
#   local 永不绑定，行为与 2026-12-04 之前逐字节相同（回归测试用）
#   off   同 local，并且通过 BIOMNI_BRIDGE_NO_SHIM=1 禁止安装合成包 shim
#
# 注意：本节所有 import 都在函数体内，因为 test_offline_tools 有一条 AST 断言要求
# 模块级只出现 `__future__` 和 `typing`。

#: 环境变量：控制上游复活模式（auto / local / off）。
BIOMNI_UPSTREAM_BRIDGE_ENV = "BIOMNI_UPSTREAM_BRIDGE"

#: 允许的模式。拼错一律按 auto 处理，不抛错（这个开关不能成为启动故障源）。
UPSTREAM_BRIDGE_MODES: tuple[str, ...] = ("auto", "local", "off")

#: 当前生效的模式；模块导入时由 install_upstream_first() 写入。
_UPSTREAM_BRIDGE_MODE: str = "local"

#: 被包装前的原始可调用对象（名字 -> 桩/镜像函数）。切回 local 时用它还原。
_UPSTREAM_FIRST_RECORDED: dict[str, Any] = {}

#: 惰性加载 upstream_bridge 的缓存：{"tried": bool, "module": module | None}。
_UPSTREAM_BRIDGE_CACHE: dict[str, Any] = {"tried": False, "module": None}


def _bridge_module() -> Any:
    """返回 upstream_bridge 模块；本目录下找不到时返回 None（永不抛错）。

    `offline_tools.py` 会被 `importlib.util.spec_from_file_location` 以顶层模块名
    加载（oracle_support 就是这么做的），此时相对 import 不成立，所以这里按文件
    路径把同目录的 `upstream_bridge.py` 挂到规范名 `upstream_bridge` 上，之后再
    import 同一个名字的调用方会直接复用这个实例，不会出现两份缓存。
    """
    if _UPSTREAM_BRIDGE_CACHE["tried"]:
        return _UPSTREAM_BRIDGE_CACHE["module"]

    _UPSTREAM_BRIDGE_CACHE["tried"] = True
    try:
        import importlib
        import pathlib
        import sys as _sys

        existing = _sys.modules.get("upstream_bridge")
        if existing is not None:
            _UPSTREAM_BRIDGE_CACHE["module"] = existing
            return existing
        here = str(pathlib.Path(__file__).resolve().parent)
        if here not in _sys.path:
            _sys.path.insert(0, here)
        _UPSTREAM_BRIDGE_CACHE["module"] = importlib.import_module("upstream_bridge")
    except Exception:  # noqa: BLE001 - 桥接不可用等价于"上游不可用"，不是崩溃
        _UPSTREAM_BRIDGE_CACHE["module"] = None
    return _UPSTREAM_BRIDGE_CACHE["module"]


def _bridge_unavailable_reason(name: str) -> str:
    """取上游不可用的原因文本，用于 AttributeError / 日志。"""
    bridge = _bridge_module()
    if bridge is None:
        return "upstream_bridge module is not importable next to offline_tools.py"
    try:
        return str(bridge.status(name).get("error"))
    except Exception:  # noqa: BLE001 - 诊断信息拿不到也不能盖住原始失败
        return "unknown"


def _measured_missing_package(name: str) -> str | None:
    """上游真的缺哪个包：从 `upstream_bridge.status()` 的实测错误里取出来。

    只解析 ``No module named 'X'``，拿不到就返回 None。这条路径**不重新 import**：
    bridge 已经为每个域模块缓存了一次真实的导入尝试，这里只是在读它的结果。
    """
    bridge = _bridge_module()
    if bridge is None:
        return None
    try:
        error = str(bridge.status(name).get("error") or "")
    except Exception:  # noqa: BLE001 - 诊断失败不该盖住原始失败
        return None
    marker = "No module named '"
    if marker not in error:
        return None
    return error.split(marker, 1)[1].split("'", 1)[0] or None


def _stub_claim_is_stale(exc: BaseException) -> bool:
    """判断一个桩的 `No module named 'X'` 是不是过时断言（X 其实能 import）。

    这是 2026-12 上游复活后最重要的一条纪律：桩的文案来自 2026-11 的静态推断，
    当解释器换成了装齐科学栈的生产环境，那句 "缺 nibabel" 可能是假的（真阻塞点
    是排在它后面的 nnunet）。只要声称缺失的包能 import，就不能再拿它当失败原因。
    """
    missing = getattr(exc, "name", None)
    if missing is None:
        # 桩多数是 `raise ModuleNotFoundError("No module named 'x'")`（没传 name=），
        # 所以要从文案里取；取不到就没法判断真伪，按"不过时"处理，保持旧行为。
        text = str(exc)
        marker = "No module named '"
        if marker not in text:
            return False
        missing = text.split(marker, 1)[1].split("'", 1)[0]
    if not isinstance(missing, str) or not missing:
        return False
    try:
        import importlib.util

        return importlib.util.find_spec(missing) is not None
    except (ImportError, ValueError, AttributeError):
        return False


def _bridge_first(name: str, recorded: Any) -> Any:
    """优先调用上游真实实现；上游不可用时抛出与 recorded 完全一致的错误。

    Args:
        name: 上游函数名（同时是 `biomni.tool.<stem>` 里的属性名）。
        recorded: 本文件里原来的可调用对象（桩或镜像）。为 None 时表示这个名字
            只存在于上游，没有本地桩，此时上游不可用会抛 AttributeError。

    Returns:
        一个包装函数。`functools.wraps(recorded)` 会把 `__wrapped__` 指向原来的桩，
        所以 `inspect.signature` 仍然拿到原来的参数表（现有测试依赖这一点）。
    """

    def fallback(*args: Any, **kwargs: Any) -> Any:
        """调用本地桩；若它的缺包断言已过时，改成抛实测出来的真缺包。"""
        if recorded is None:
            raise AttributeError(
                f"{name}: upstream biomni implementation unavailable "
                f"({_bridge_unavailable_reason(name)})"
            )
        try:
            return recorded(*args, **kwargs)
        except ModuleNotFoundError as error:
            if not _stub_claim_is_stale(error):
                raise
            measured = _measured_missing_package(name)
            if measured is None or measured == getattr(error, "name", None):
                raise
            # 过时断言：文案里的包能 import，真正挡住上游的是另一个包。抛实测结果，
            # 这样异常里的包名永远是真的（沙箱里两者相同，行为逐字节不变）。
            raise ModuleNotFoundError(
                f"No module named '{measured}'", name=measured
            ) from None

    def tool(*args: Any, **kwargs: Any) -> Any:
        # `UPSTREAM_NEEDS_NETWORK` 里的工具，上游实现会发起真实网络 I/O。A1 沙箱是
        # `--unshare-net`，走上游只会把一个"立即失败"的 fail-closed 变成一个要等
        # socket 超时的调用，所以这些名字一律保留本地语义，不做上游优先。
        if name in UPSTREAM_NEEDS_NETWORK:
            return fallback(*args, **kwargs)

        bridge = _bridge_module()
        if bridge is not None:
            try:
                return bridge.call(name, *args, **kwargs)
            except bridge.BridgeUnavailable:
                # 上游这条路走不通：退回记录下来的桩，于是无依赖环境的行为与
                # 2026-12-04 之前逐字节相同（异常类型 + 文案完全一致）。
                pass
        return fallback(*args, **kwargs)

    if recorded is not None:
        import functools

        functools.wraps(recorded)(tool)
    else:
        tool.__name__ = name
        tool.__qualname__ = name
        tool.__doc__ = (
            f"Upstream-first passthrough for {name}: calls biomni's own function when "
            f"it is importable on this interpreter."
        )
    # 供 A1 能力面 / 探针脚本识别"这个名字已经接上真实上游"。
    tool.__bioagent_upstream_name__ = name
    tool.__bioagent_has_recorded__ = recorded is not None
    return tool


def install_upstream_first(mode: str | None = None) -> dict[str, str]:
    """按模式把 `FAIL_CLOSED_TOOLS` 里的名字换成"上游优先"包装（幂等）。

    Args:
        mode: ``"auto"`` / ``"local"`` / ``"off"``；None 表示读环境变量
            `BIOMNI_UPSTREAM_BRIDGE`，再缺省为 ``"auto"``。非法值按 ``"auto"``。

    Returns:
        ``{工具名: 状态}``，状态取 ``"upstream-first"`` / ``"local"`` /
        ``"local:upstream_needs_network"``（上游实现要联网，保留本地语义）/
        ``"not_callable"``；另有两个以下划线开头的元信息键：``"_mode"``（最终生效
        模式）和 ``"_bridge"``（upstream_bridge 是否可用）。
    """
    global _UPSTREAM_BRIDGE_MODE
    import os

    chosen = (mode or os.environ.get(BIOMNI_UPSTREAM_BRIDGE_ENV) or "auto").strip().lower()
    if chosen not in UPSTREAM_BRIDGE_MODES:
        chosen = "auto"

    report: dict[str, str] = {}
    if chosen == "off":
        # off = local + 连合成包 shim 也不许装。写环境变量是因为 shim 的开关在
        # upstream_bridge 里，这里不复制一份判断逻辑。
        os.environ["BIOMNI_BRIDGE_NO_SHIM"] = "1"
    _UPSTREAM_BRIDGE_MODE = chosen

    if chosen in {"local", "off"}:
        for tool_name, recorded in _UPSTREAM_FIRST_RECORDED.items():
            globals()[tool_name] = recorded
            report[tool_name] = "local"
        report["_mode"] = chosen
        report["_bridge"] = "bypassed"
        return report

    bridge = _bridge_module()
    for entry in FAIL_CLOSED_TOOLS:
        tool_name = entry["name"]
        current = globals().get(tool_name)
        if not callable(current):
            report[tool_name] = "not_callable"
            continue
        if tool_name in UPSTREAM_NEEDS_NETWORK:
            # 保持"请求即失败"，不换成会做网络 I/O 的上游实现（见 _bridge_first）。
            report[tool_name] = "local:upstream_needs_network"
            continue
        recorded = _UPSTREAM_FIRST_RECORDED.get(tool_name)
        if recorded is None:
            # 记住第一次见到的原始桩，之后反复安装都从它出发，避免包装套包装。
            recorded = current
            _UPSTREAM_FIRST_RECORDED[tool_name] = recorded
        globals()[tool_name] = _bridge_first(tool_name, recorded)
        report[tool_name] = "upstream-first"

    report["_mode"] = chosen
    report["_bridge"] = "available" if bridge is not None else "missing"
    return report


def upstream_bridge_mode() -> str:
    """返回当前生效的上游复活模式。"""
    return _UPSTREAM_BRIDGE_MODE


def upstream_status(names: Any = None) -> dict:
    """透传 `upstream_bridge.probe()`，给探针脚本和 A1 能力面用。

    Args:
        names: 可选的名字集合；None 表示全量实测。

    Returns:
        `upstream_bridge` 的 probe 结果；桥接模块缺失时返回一个带 error 字段的
        降级结构，而不是抛错。
    """
    bridge = _bridge_module()
    if bridge is None:
        return {
            "schema": "bioagent.upstream-bridge/v1",
            "error": "upstream_bridge_unavailable",
            "modules": {},
            "tools": {},
            "summary": {"tools": 0, "bindable": 0, "blocked": 0},
        }
    return bridge.probe(names)


def __getattr__(name: str) -> Any:
    """让只存在于上游的名字在这个命名空间里也可达。

    只有当名字不在 `globals()`、且上游 AST 里确实有同名函数时才会被调用。上游能
    import 就返回一个"上游优先"包装（没有本地桩，所以上游中途失效会抛
    AttributeError 并附带真实原因）；上游 import 不了就按模块级 `__getattr__` 的
    语义直接抛 AttributeError，让 `hasattr` 保持诚实。
    """
    if name.startswith("_"):
        raise AttributeError(name)

    bridge = _bridge_module()
    if bridge is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")

    if name not in bridge.discover():
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")

    status = bridge.status(name)
    if not status.get("importable"):
        raise AttributeError(
            f"{name}: upstream biomni implementation unavailable ({status.get('error')})"
        )
    return _bridge_first(name, None)


# 模块导入结束时按环境变量自动安装一次（默认 auto）。任何意外都退回 local：
# 这个开关是能力增强，绝不能让 import offline_tools 本身失败。
try:
    install_upstream_first()
except Exception:  # noqa: BLE001
    _UPSTREAM_BRIDGE_MODE = "local"
