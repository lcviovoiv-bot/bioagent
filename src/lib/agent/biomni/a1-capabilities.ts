/**
 * A1 capability boundary: the small, machine-readable truth the strict A1
 * system prompt carries about its own runtime.
 *
 * Evidence used to write this file (do not widen it from guesswork):
 *   - docs/biomni-parity/README.md      (fail-closed product contract)
 *   - docs/biomni-parity/matrix.csv     (264 rows; tools 0 full / 210 partial /
 *                                       14 fail-closed / 0 missing, audit 13 / 11 /
 *                                       6 / 10 — 2026-12-05 recount, see
 *                                       docs/biomni-parity/UPSTREAM-REVIVAL-20261205.md §3)
 *   - docs/biomni-parity/UPSTREAM-REVIVAL-20261205.md (measured upstream revival:
 *                                       21 of 22 domain modules import on the reference
 *                                       runtime, 14 of 22 on a stdlib-only interpreter)
 *   - data/biomni-tools/upstream-coverage-20261205.json (per-tool measurement)
 *   - data/biomni-tools/tool-matrix.json (224 inventoried upstream functions)
 *   - services/biomni-worker/a1_sandbox_session.py
 *       * mount command uses `--unshare-net` (no external network)
 *       * mounts `upstream/biomni` read-only at /upstream/biomni
 *       * PYTHONPATH=/upstream, so `import biomni` / `import biomni.tool`
 *         resolve to the pinned 0.0.8 source tree
 *   - services/biomni-worker/UPSTREAM.lock.json (runtimeVersion 0.0.8)
 *   - services/biomni-worker/requirements-reviewed.txt (numpy / Biopython)
 *   - services/biomni-worker/offline_tools.py (52 standard-library mirrors of
 *     pure upstream functions, each mapped to its upstream module/function)
 *       * mounted read-only at /upstream/offline_tools.py inside the sandbox
 *   - services/biomni-worker/test_offline_tools.py (72 tests: known values,
 *     upstream oracle vectors, and the sandbox mount/import contract)
 *   - docs/biomni-parity/OFFLINE-TOOLS-20261105.md (source mapping / gaps)
 *   - tests/fixtures/a1-sandbox-probe-20261105.json (live import probe of the
 *     GCP sandbox: four domain modules fail to import there)
 *   - docs/biomni-parity/README.md "明确不复刻" GPU / data-lake / external lists
 *
 * This is deliberately a boundary, not a parity claim. A tool being listed as
 * importable is not evidence that a particular function ran successfully.
 */

export const A1_CAPABILITY_SCHEMA = "biomni.a1-capability-boundary/v1" as const;

export type A1CapabilityVerdict = "usable" | "fail_closed";

export type A1CapabilityCategory =
  | "offline_python"
  | "offline_biomni"
  | "gpu"
  | "data_lake"
  | "external_network"
  | "external_binary"
  | "missing_dependency"
  | "unknown";

export type A1OfflineTool = {
  module: string;
  tool: string;
};

export type A1FailClosedCategory = {
  id: Exclude<A1CapabilityCategory, "offline_python" | "offline_biomni">;
  reason: string;
  examples: readonly string[];
};

/**
 * One pure upstream function mirrored by the standard-library offline toolkit.
 * `upstream` is the dotted import path in the pinned 0.0.8 tree, so a reader can
 * diff the two implementations instead of trusting a label.
 */
export type A1OfflineToolkitTool = {
  name: string;
  upstream: string;
  parity: "mirrored" | "subset";
};

/**
 * A biomni.tool module that is infrastructure rather than a tool domain.
 * The sandbox ships it, but it exposes no functions to call, so it stays out of
 * biomniModules and out of the tool catalog.
 */
export type A1AuxiliaryModule = {
  module: string;
  kind: "registry";
  note: string;
};

/**
 * The offline parity module that ships with the worker service.
 *
 * It is deliberately *not* a parity claim: 52 pure functions are mirrored and
 * unit-tested with known values, while GPU, data-lake, network, external-binary
 * and heavy-dependency tools stay fail-closed. The sandbox binds this single
 * stdlib file read-only under the existing /upstream import root, so
 * `import offline_tools` works inside <execute> without exposing the service tree.
 */
export type A1OfflineToolkit = {
  schema: string;
  module: string;
  path: string;
  runtime: "python-stdlib";
  availability: {
    hostWorkerImportable: boolean;
    a1SandboxImportable: boolean;
  };
  /** Exact target of the sandbox --ro-bind, verified by test_offline_tools.py. */
  sandboxMountPath: string;
  parityClaim: "none";
  tools: readonly A1OfflineToolkitTool[];
  helpers: readonly string[];
  note: string;
};

export type A1CapabilityBoundary = {
  schema: typeof A1_CAPABILITY_SCHEMA;
  /** This file never asserts upstream parity; it only records reachable surface. */
  parityClaim: "none";
  environment: {
    python: "3.11+";
    biomniVersion: "0.0.8";
    biomniImportable: true;
    biomniSourceRoot: "/upstream/biomni";
    network: "none";
    gpu: "absent";
    dataLake: "absent";
  };
  usable: {
    python: readonly string[];
    biomniModules: readonly string[];
    /** Importing a domain module is not proof that every function can run. */
    biomniModulePolicy: string;
    /** Present in the sandbox but not a callable tool domain (e.g. the registry). */
    auxiliaryModules: readonly A1AuxiliaryModule[];
    /** Functions inspected as local-only examples, not a complete allowlist. */
    verifiedOfflineTools: readonly A1OfflineTool[];
    /** Pure functions mirrored natively; see services/biomni-worker/offline_tools.py. */
    offlineToolkit: A1OfflineToolkit;
    inventory: {
      toolFunctions: 224;
      note: string;
    };
    limits: readonly string[];
  };
  failClosed: readonly A1FailClosedCategory[];
  unknownPolicy: "fail_closed";
};

const BIOMNI_TOOL_MODULES = [
  "biochemistry",
  "bioengineering",
  "bioimaging",
  "biophysics",
  "cancer_biology",
  "cell_biology",
  "database",
  "genetics",
  "genomics",
  "glycoengineering",
  "immunology",
  "lab_automation",
  "literature",
  "microbiology",
  "molecular_biology",
  "pathology",
  "pharmacology",
  "physiology",
  "protocols",
  "support_tools",
  "synthetic_biology",
  "systems_biology",
] as const;

const VERIFIED_OFFLINE_TOOLS: readonly A1OfflineTool[] = [
  { module: "molecular_biology", tool: "find_restriction_sites" },
];

/**
 * 52 pure upstream functions mirrored with the Python standard library.
 *
 * Per-tool matrix coverage and SKU mapping live in
 * docs/biomni-parity/OFFLINE-TOOLS-20261105.md; they are deliberately not
 * duplicated here, because this object is serialized into the system prompt.
 * Nothing here upgrades a matrix row to `full`; digest/site scanning is a
 * curated enzyme subset, and the remaining matrix rows stay fail-closed.
 */
const OFFLINE_TOOLKIT: A1OfflineToolkit = {
  schema: "biomni.offline-tools/v1",
  module: "offline_tools",
  path: "services/biomni-worker/offline_tools.py",
  runtime: "python-stdlib",
  availability: { hostWorkerImportable: true, a1SandboxImportable: true },
  sandboxMountPath: "/upstream/offline_tools.py",
  parityClaim: "none",
  tools: [
    {
      name: "annotate_open_reading_frames",
      upstream: "biomni.tool.molecular_biology.annotate_open_reading_frames",
      parity: "mirrored",
    },
    {
      name: "align_sequences",
      upstream: "biomni.tool.molecular_biology.align_sequences",
      parity: "mirrored",
    },
    {
      name: "pcr_simple",
      upstream: "biomni.tool.molecular_biology.pcr_simple",
      parity: "mirrored",
    },
    {
      name: "digest_sequence",
      upstream: "biomni.tool.molecular_biology.digest_sequence",
      parity: "subset",
    },
    {
      name: "find_restriction_sites",
      upstream: "biomni.tool.molecular_biology.find_restriction_sites",
      parity: "subset",
    },
    {
      name: "find_restriction_enzymes",
      upstream: "biomni.tool.molecular_biology.find_restriction_enzymes",
      parity: "subset",
    },
    {
      name: "find_sequence_mutations",
      upstream: "biomni.tool.molecular_biology.find_sequence_mutations",
      parity: "mirrored",
    },
    {
      name: "design_primer",
      upstream: "biomni.tool.molecular_biology.design_primer",
      parity: "mirrored",
    },
    {
      name: "find_n_glycosylation_motifs",
      upstream: "biomni.tool.glycoengineering.find_n_glycosylation_motifs",
      parity: "mirrored",
    },
    {
      name: "predict_o_glycosylation_hotspots",
      upstream: "biomni.tool.glycoengineering.predict_o_glycosylation_hotspots",
      parity: "mirrored",
    },
    {
      name: "get_oligo_annealing_protocol",
      upstream: "biomni.tool.molecular_biology.get_oligo_annealing_protocol",
      parity: "mirrored",
    },
    {
      name: "get_golden_gate_assembly_protocol",
      upstream: "biomni.tool.molecular_biology.get_golden_gate_assembly_protocol",
      parity: "mirrored",
    },
    {
      name: "get_bacterial_transformation_protocol",
      upstream: "biomni.tool.molecular_biology.get_bacterial_transformation_protocol",
      parity: "mirrored",
    },
    {
      name: "design_verification_primers",
      upstream: "biomni.tool.molecular_biology.design_verification_primers",
      parity: "mirrored",
    },
    {
      name: "design_golden_gate_oligos",
      upstream: "biomni.tool.molecular_biology.design_golden_gate_oligos",
      parity: "mirrored",
    },
    {
      name: "golden_gate_assembly",
      upstream: "biomni.tool.molecular_biology.golden_gate_assembly",
      parity: "mirrored",
    },
    {
      name: "analyze_rna_secondary_structure_features",
      upstream: "biomni.tool.biochemistry.analyze_rna_secondary_structure_features",
      parity: "mirrored",
    },
    {
      name: "optimize_codons_for_heterologous_expression",
      upstream: "biomni.tool.synthetic_biology.optimize_codons_for_heterologous_expression",
      parity: "mirrored",
    },
    {
      name: "list_glycoengineering_resources",
      upstream: "biomni.tool.glycoengineering.list_glycoengineering_resources",
      parity: "mirrored",
    },
    {
      name: "perform_crispr_cas9_genome_editing",
      upstream: "biomni.tool.bioengineering.perform_crispr_cas9_genome_editing",
      parity: "mirrored",
    },
    {
      name: "run_3d_chondrogenic_aggregate_assay",
      upstream: "biomni.tool.pharmacology.run_3d_chondrogenic_aggregate_assay",
      parity: "mirrored",
    },
    {
      name: "read_function_source_code",
      upstream: "biomni.tool.support_tools.read_function_source_code",
      parity: "mirrored",
    },
    {
      name: "get_captured_plots",
      upstream: "biomni.tool.support_tools.get_captured_plots",
      parity: "mirrored",
    },
    {
      name: "clear_captured_plots",
      upstream: "biomni.tool.support_tools.clear_captured_plots",
      parity: "mirrored",
    },
    {
      name: "_format_query_results",
      upstream: "biomni.tool.database._format_query_results",
      parity: "mirrored",
    },
    {
      name: "get_hpo_names",
      upstream: "biomni.tool.database.get_hpo_names",
      parity: "mirrored",
    },
    {
      name: "get_pylabrobot_documentation_liquid",
      upstream: "biomni.tool.lab_automation.get_pylabrobot_documentation_liquid",
      parity: "subset",
    },
    {
      name: "analyze_circular_dichroism_spectra",
      upstream: "biomni.tool.biochemistry.analyze_circular_dichroism_spectra",
      parity: "mirrored",
    },
    {
      name: "analyze_abr_waveform_p1_metrics",
      upstream: "biomni.tool.physiology.analyze_abr_waveform_p1_metrics",
      parity: "mirrored",
    },
    {
      name: "perform_cosinor_analysis",
      upstream: "biomni.tool.physiology.perform_cosinor_analysis",
      parity: "subset",
    },
    {
      name: "quantify_biofilm_biomass_crystal_violet",
      upstream: "biomni.tool.microbiology.quantify_biofilm_biomass_crystal_violet",
      parity: "mirrored",
    },
    {
      name: "analyze_fatty_acid_composition_by_gc",
      upstream: "biomni.tool.physiology.analyze_fatty_acid_composition_by_gc",
      parity: "mirrored",
    },
    {
      name: "analyze_arsenic_speciation_hplc_icpms",
      upstream: "biomni.tool.microbiology.analyze_arsenic_speciation_hplc_icpms",
      parity: "subset",
    },
    {
      name: "run_python_repl",
      upstream: "biomni.tool.support_tools.run_python_repl",
      parity: "mirrored",
    },
    {
      name: "list_local_protocols",
      upstream: "biomni.tool.protocols.list_local_protocols",
      parity: "mirrored",
    },
    {
      name: "read_local_protocol",
      upstream: "biomni.tool.protocols.read_local_protocol",
      parity: "mirrored",
    },
    {
      name: "analyze_accelerated_stability_of_pharmaceutical_formulations",
      upstream: "biomni.tool.pharmacology.analyze_accelerated_stability_of_pharmaceutical_formulations",
      parity: "mirrored",
    },
    {
      name: "estimate_alpha_particle_radiotherapy_dosimetry",
      upstream: "biomni.tool.pharmacology.estimate_alpha_particle_radiotherapy_dosimetry",
      parity: "mirrored",
    },
    {
      name: "analyze_atp_luminescence_assay",
      upstream: "biomni.tool.pathology.analyze_atp_luminescence_assay",
      parity: "mirrored",
    },
    {
      name: "isolate_purify_immune_cells",
      upstream: "biomni.tool.immunology.isolate_purify_immune_cells",
      parity: "subset",
    },
    {
      name: "analyze_hemodynamic_data",
      upstream: "biomni.tool.physiology.analyze_hemodynamic_data",
      parity: "subset",
    },
    {
      name: "analyze_endolysosomal_calcium_dynamics",
      upstream: "biomni.tool.physiology.analyze_endolysosomal_calcium_dynamics",
      parity: "subset",
    },
    {
      name: "analyze_itc_binding_thermodynamics",
      upstream: "biomni.tool.biochemistry.analyze_itc_binding_thermodynamics",
      parity: "subset",
    },
    {
      name: "analyze_radiolabeled_antibody_biodistribution",
      upstream: "biomni.tool.pharmacology.analyze_radiolabeled_antibody_biodistribution",
      parity: "subset",
    },
    {
      name: "enumerate_bacterial_cfu_by_serial_dilution",
      upstream: "biomni.tool.microbiology.enumerate_bacterial_cfu_by_serial_dilution",
      parity: "subset",
    },
    {
      name: "estimate_cell_cycle_phase_durations",
      upstream: "biomni.tool.immunology.estimate_cell_cycle_phase_durations",
      parity: "subset",
    },
    {
      name: "simulate_generalized_lotka_volterra_dynamics",
      upstream: "biomni.tool.microbiology.simulate_generalized_lotka_volterra_dynamics",
      parity: "subset",
    },
    {
      name: "simulate_thyroid_hormone_pharmacokinetics",
      upstream: "biomni.tool.physiology.simulate_thyroid_hormone_pharmacokinetics",
      parity: "subset",
    },
    {
      name: "simulate_microbial_population_dynamics",
      upstream: "biomni.tool.microbiology.simulate_microbial_population_dynamics",
      parity: "subset",
    },
    {
      name: "grade_adverse_events_using_vcog_ctcae",
      upstream: "biomni.tool.pharmacology.grade_adverse_events_using_vcog_ctcae",
      parity: "subset",
    },
    {
      name: "compare_protein_structures",
      upstream: "biomni.tool.systems_biology.compare_protein_structures",
      parity: "subset",
    },
    {
      name: "analyze_protein_conservation",
      upstream: "biomni.tool.biochemistry.analyze_protein_conservation",
      parity: "subset",
    },
  ],
  helpers: [
    "reverse_complement",
    "parse_hpo_obo",
    "gc_content",
    "melting_temperature",
    "translate_dna_to_stop",
    "list_offline_tools",
  ],
  note:
    "52 standard-library mirrors verified against the pinned upstream code path with known-value tests + " +
    "oracle vectors; importable as offline_tools. Restriction scanning is a 34-enzyme subset. 2026-12-05 " +
    "measured: 48 rows point at stdlib mirrors, 81 run biomni's own code through the upstream-first " +
    "wrapper, 91 are routed runners (UPSTREAM-REVIVAL-20261205 §4).",
};

const AUXILIARY_MODULES: readonly A1AuxiliaryModule[] = [
  {
    module: "tool_registry",
    kind: "registry",
    note: "Class-only ToolRegistry helper, present in the sandbox but exposes no tool functions.",
  },
];

export const A1_CAPABILITY_BOUNDARY: A1CapabilityBoundary = {
  schema: A1_CAPABILITY_SCHEMA,
  parityClaim: "none",
  environment: {
    python: "3.11+",
    biomniVersion: "0.0.8",
    biomniImportable: true,
    biomniSourceRoot: "/upstream/biomni",
    network: "none",
    gpu: "absent",
    dataLake: "absent",
  },
  usable: {
    python: [
      "Python 3 REPL; the namespace persists across <execute> blocks in one session.",
      "Standard library (json, csv, re, math, statistics, pathlib, hashlib, sqlite3, ...).",
      "numpy and pandas when importable in the pinned runtime; Biopython 1.88 is reviewed.",
      "Local files: /work and /tmp are writable; approved inputs are read-only under /inputs/<alias>.",
    ],
    biomniModules: [...BIOMNI_TOOL_MODULES],
    auxiliaryModules: AUXILIARY_MODULES,
    biomniModulePolicy:
      "biomni.tool is importable in the pinned tree. Measured 2026-12-05: 21 of 22 domain modules " +
      "import on the full stack (only bioimaging fails, on nnunet); 8 of 22 fail on a stdlib-only " +
      "runtime. Probe the import first; a failed import is fail-closed and no function in that module " +
      "is reachable.",
    verifiedOfflineTools: VERIFIED_OFFLINE_TOOLS,
    offlineToolkit: OFFLINE_TOOLKIT,
    inventory: {
      toolFunctions: 224,
      note:
        "224 upstream functions were inventoried. A 2026-12-05 import probe binds 217 of them on the " +
        "reference runtime (UPSTREAM-REVIVAL-20261205 §3.2); being listed is still not evidence that a " +
        "call succeeded.",
    },
    limits: [
      "No package installation (pip/conda) and no downloads.",
      "No GPU, CUDA, model weights, or model inference.",
      "No mounted BioAgent data lake (BIOMNI_DATA_LAKE_PATH is unset).",
      "No external network or external services; the sandbox runs with --unshare-net.",
      "offline_tools (52 stdlib-only mirrors; 48 matrix rows real, 81 upstream-first wrappers) is " +
        "mounted read-only at /upstream/offline_tools.py; inside <execute> it is importable. Other " +
        "modules are usable only when their import probe succeeds.",
      "optimize_codons_for_heterologous_expression writes two sequence files into the working directory, as upstream does.",
      "Restriction digest/site tools cover a curated 34-enzyme subset of Biopython's catalogue, not all ~600 enzymes.",
    ],
  },
  /**
   * Examples mirror the routed toolchain assets in toolchain-integrations.ts
   * (chain_*), grouped by what the asset actually needs at runtime rather than
   * by which pipeline it belongs to. One deliberate divergence: AutoDock Vina is
   * listed under external_binary, because its requirement is the `vina`
   * executable plus PDBQT inputs — no GPU or weights.
   */
  failClosed: [
    {
      id: "gpu",
      reason:
        "No GPU or pretrained weights: CUDA/torch inference and model download are unavailable and refused, never replaced with placeholder results.",
      examples: [
        "UCE（缺权重+torch）",
        "State（缺权重+torch）",
        "Transcriptformer（缺权重+torch）",
        "ESM（缺 esm2 权重+esm/torch）",
        "scGPT（缺权重+torch）",
        "ChatNT（缺权重+torch）",
        "TxGNN（缺检查点+PrimeKG）",
        "nnU-Net（缺任务检查点+torch）",
        "DiffDock（缺权重+torch）",
        "Cellpose / scVI（缺权重+torch）",
      ],
    },
    {
      id: "data_lake",
      reason:
        "The ~15 GB data lake is not mounted (BIOMNI_DATA_LAKE_PATH unset); named datasets cannot be read offline.",
      examples: [
        "IMA 图谱（缺图谱数据/端点）",
        "ARCHS4（缺 ~30GB .h5 矩阵）",
        "CellTypist 权重（缺模型缓存）",
        "DDInter（缺 2.0 相互作用表）",
      ],
    },
    {
      id: "external_network",
      reason:
        "No network namespace (--unshare-net): HTTP(S), installs and remote APIs fail; no credentials leave the process.",
      examples: [
        "Synapse（缺 token+外网）",
        "Addgene（缺外网）",
        "Ensembl BioMart（缺外网）",
        "UniProt / NCBI / PubMed / protocols.io（缺外网）",
      ],
    },
    {
      id: "external_binary",
      reason:
        "Named external programs are not installed and cannot be downloaded or built offline.",
      examples: [
        "MACS2（缺 macs2）",
        "HOMER（缺 findMotifsGenome.pl）",
        "Cell Ranger（缺 cellranger）",
        "Bismark（缺 bismark+bowtie2）",
        "Juicer（缺 juicer_tools.jar+Java）",
        "CNVkit（缺 cnvkit.py）",
        "ASCAT（缺 R 包 ASCAT）",
        "LUMPY（缺 lumpy/lumpyexpress）",
        "SnpEff（缺 snpEff.jar+注释库）",
        "Vina（缺 vina 可执行文件，非 GPU）",
        "Prokka / MUSCLE / IQTree / Nextflow / pLannotate",
      ],
    },
    {
      id: "missing_dependency",
      reason:
        "A domain module cannot be imported here, so none of its functions is reachable. Measured " +
        "2026-12-05 (UPSTREAM-REVIVAL-20261205 §3.2): the full stack blocks only bioimaging (nnunet); a " +
        "stdlib-only runtime needs requests (database, protocols), pandas (molecular_biology), numpy " +
        "(genetics, pharmacology), matplotlib (bioimaging), gget (genomics) and PyPDF2 then bs4 then " +
        "googlesearch (literature). Probe the import, then refuse and name the measured package.",
      examples: ["bioimaging: nnunet", "genomics: gget", "genetics / pharmacology: numpy", "literature: PyPDF2 → bs4 → googlesearch"],
    },
    {
      id: "unknown",
      reason:
        "Fail-closed by default: unlisted tools, libraries, datasets and services do not work; say what is missing.",
      examples: [
        "an unlisted tool or package",
        "a request the boundary does not classify",
        "a dependency whose import probe failed",
      ],
    },
  ],
  unknownPolicy: "fail_closed",
};

/** Stable delimiters make the JSON extractable from a system prompt. */
export const A1_CAPABILITY_BOUNDARY_OPEN = "[A1_CAPABILITY_BOUNDARY]";
export const A1_CAPABILITY_BOUNDARY_CLOSE = "[/A1_CAPABILITY_BOUNDARY]";

/** Render the boundary as a compact, machine-readable prompt block. */
export function formatA1CapabilityBoundary(
  boundary: A1CapabilityBoundary = A1_CAPABILITY_BOUNDARY,
): string {
  return [
    A1_CAPABILITY_BOUNDARY_OPEN,
    JSON.stringify(boundary),
    A1_CAPABILITY_BOUNDARY_CLOSE,
  ].join("\n");
}

type ClassifierRule = {
  category: Exclude<A1CapabilityCategory, "offline_python" | "offline_biomni" | "unknown">;
  pattern: RegExp;
  reason: string;
};

/**
 * Fail-closed rules run before usable rules so "run Cellpose with biomni" is
 * refused rather than accepted because it also names an offline package.
 */
const FAIL_CLOSED_RULES: readonly ClassifierRule[] = [
  {
    category: "gpu",
    pattern:
      /\b(gpu|cuda|nvidia|torch|pytorch|tensorflow|cellpose|omnipose|nn[-_ ]?unet|stardist|diffdock|scvi|scanvi|scgpt|transcriptformer|chatnt|txgnn|deeppurpose|proteinmpnn|ligandmpnn|bindcraft|esm(?:-?2)?|uce|state[-_ ]?se[-_ ]?600m)\b/i,
    reason: "GPU or pretrained weights are absent; the request cannot run in this sandbox.",
  },
  {
    category: "data_lake",
    pattern:
      /(data[-_ ]?lake|datalake|biomni_data|\u6570\u636e\u6e56|archs4|\bima\b|ddinter|celltypist|azimuth|singler|depmap|gtex|sgRNA_KO|txgnn_prediction|reference atlas)/i,
    reason: "The data lake is not mounted; named datasets are unavailable offline.",
  },
  {
    category: "external_network",
    pattern:
      /(https?:\/\/|\bwww\.|\brequests\b|\burllib\b|\bhttpx\b|\bcurl\b|\bwget\b|\bpip\s+install\b|\bgit\s+clone\b|\buniprot\b|\bncbi\b|\bpubmed\b|\bentrez\b|\bensembl\b|\bbiomart\b|\baddgene\b|\bsynapse\b|protocols\.io|google scholar|\barxiv\b|\bkegg\b|\bstringdb\b|\bchembl\b|\bpubchem\b|\bclinicaltrials\b|\bopenfda\b|\bexternal network\b|\bnetwork access\b|\bnetwork (?:call|request|download|egress)\b|\bno network\b|\u8054\u7f51|\u5916\u7f51)/i,
    reason: "The sandbox has no external network; remote APIs and downloads are unavailable.",
  },
  {
    category: "external_binary",
    pattern:
      /\b(macs2|homer|cellranger|cell ranger|bismark|juicer|cnvkit|ascat|lumpy|snpeff|vina|autosite|prokka|prodigal|clustalw?|iqtree|nextflow|plannotate|bedtools|samtools|blastn|blastp|bowtie2?|hisat2|salmon|kallisto|featurecounts|gatk|mutect2|bwa|minimap2|fastqc|multiqc|trimmomatic|cutadapt|picard|vep|diamond|hmmer)\b/i,
    reason: "The named external program is not installed and cannot be installed offline.",
  },
  {
    category: "missing_dependency",
    pattern: /\b(nibabel|pypdf2|msprime|simpleitk)\b/i,
    reason: "The pinned runtime is missing a package this module imports at load time; the function is unreachable.",
  },
];

const USABLE_RULES: readonly { pattern: RegExp; category: "offline_python" | "offline_biomni"; reason: string }[] = [
  {
    category: "offline_biomni",
    pattern:
      /\b(biomni(?:\.[a-z_]+)*|offline_tools|find_restriction_sites|find_restriction_enzymes|digest_sequence|align_sequences|annotate_open_reading_frames|pcr_simple|find_sequence_mutations|design_primer|find_n_glycosylation_motifs|predict_o_glycosylation_hotspots|get_oligo_annealing_protocol|get_golden_gate_assembly_protocol|get_bacterial_transformation_protocol|design_verification_primers|design_golden_gate_oligos|golden_gate_assembly|analyze_rna_secondary_structure_features|optimize_codons_for_heterologous_expression|quantify_biofilm_biomass_crystal_violet|analyze_arsenic_speciation_hplc_icpms|enumerate_bacterial_cfu_by_serial_dilution)\b/i,
    reason: "This is an importable, local-only BioAgent surface in the pinned 0.0.8 tree.",
  },
  {
    category: "offline_python",
    pattern:
      /\b(python|python3|numpy|pandas|biopython|standard library|local (?:file|csv|data)|stdout|stderr)\b/i,
    reason: "This is an offline Python capability; verify any third-party import with find_spec first.",
  },
];

export type A1CapabilityDecision = {
  verdict: A1CapabilityVerdict;
  category: A1CapabilityCategory;
  reason: string;
  /** The boundary text that decided the verdict, when one matched. */
  matched?: string;
};

/**
 * Conservative, deterministic classification of a tool/data request.
 *
 * Unknown input is never treated as usable. This is a prompt-facing contract,
 * not an authorization gate; execution still passes the worker's own policy.
 */
export function classifyA1Capability(request: string): A1CapabilityDecision {
  const text = String(request ?? "").trim();
  if (!text) {
    return {
      verdict: "fail_closed",
      category: "unknown",
      reason: "Empty request: the boundary does not infer capability.",
    };
  }

  for (const rule of FAIL_CLOSED_RULES) {
    const match = text.match(rule.pattern);
    if (match) {
      return { verdict: "fail_closed", category: rule.category, reason: rule.reason, matched: match[0] };
    }
  }

  for (const rule of USABLE_RULES) {
    const match = text.match(rule.pattern);
    if (match) {
      return { verdict: "usable", category: rule.category, reason: rule.reason, matched: match[0] };
    }
  }

  return {
    verdict: "fail_closed",
    category: "unknown",
    reason:
      "Not in the offline allowlist. Treat as fail-closed and state what is missing; do not invent tool support.",
  };
}

/** Convenience predicate for prompt/UI code. */
export function isA1RequestFailClosed(request: string): boolean {
  return classifyA1Capability(request).verdict === "fail_closed";
}
