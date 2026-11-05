/**
 * A1 capability boundary: the small, machine-readable truth the strict A1
 * system prompt carries about its own runtime.
 *
 * Evidence used to write this file (do not widen it from guesswork):
 *   - docs/biomni-parity/README.md      (fail-closed product contract)
 *   - docs/biomni-parity/matrix.csv     (264 tool rows; 16 full / 72 partial /
 *                                       50 fail-closed / 126 missing)
 *   - data/biomni-tools/tool-matrix.json (224 inventoried upstream functions)
 *   - services/biomni-worker/a1_sandbox_session.py
 *       * mount command uses `--unshare-net` (no external network)
 *       * mounts `upstream/biomni` read-only at /upstream/biomni
 *       * PYTHONPATH=/upstream, so `import biomni` / `import biomni.tool`
 *         resolve to the pinned 0.0.8 source tree
 *   - services/biomni-worker/UPSTREAM.lock.json (runtimeVersion 0.0.8)
 *   - services/biomni-worker/requirements-reviewed.txt (numpy / Biopython)
 *   - docs/biomni-parity/README.md "明确不复刻" GPU / data-lake / external lists
 *
 * This is deliberately a boundary, not a parity claim. A tool being listed as
 * importable is not evidence that a particular function ran successfully.
 */

export const A1_CAPABILITY_SCHEMA = "bioagent.a1-capability-boundary/v1" as const;

export type A1CapabilityVerdict = "usable" | "fail_closed";

export type A1CapabilityCategory =
  | "offline_python"
  | "offline_biomni"
  | "gpu"
  | "data_lake"
  | "external_network"
  | "external_binary"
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
    /** Functions inspected as local-only examples, not a complete allowlist. */
    verifiedOfflineTools: readonly A1OfflineTool[];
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
  { module: "molecular_biology", tool: "annotate_open_reading_frames" },
  { module: "molecular_biology", tool: "align_sequences" },
  { module: "molecular_biology", tool: "pcr_simple" },
  { module: "molecular_biology", tool: "digest_sequence" },
  { module: "molecular_biology", tool: "find_restriction_sites" },
  { module: "microbiology", tool: "analyze_arsenic_speciation_hplc_icpms" },
  { module: "microbiology", tool: "enumerate_bacterial_cfu_by_serial_dilution" },
  { module: "microbiology", tool: "quantify_biofilm_biomass_crystal_violet" },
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
    biomniModulePolicy:
      "The package root and biomni.tool are importable in the pinned tree, but a domain module can fail " +
      "on optional heavy dependencies (bioimaging needs torch/nnunet; genomics needs esm/scanpy). " +
      "Probe the import first; a failed import or unavailable dependency is fail-closed.",
    verifiedOfflineTools: VERIFIED_OFFLINE_TOOLS,
    inventory: {
      toolFunctions: 224,
      note:
        "224 upstream functions were statically inventoried; that is not execution evidence. " +
        "Only functions whose code path is local and whose imports probe successfully are usable.",
    },
    limits: [
      "No package installation (pip/conda) and no downloads.",
      "No GPU, CUDA, model weights, or model inference.",
      "No mounted Biomni data lake (BIOMNI_DATA_LAKE_PATH is unset).",
      "No external network or external services; the sandbox runs with --unshare-net.",
      "Additional third-party libraries are usable only if importlib.util.find_spec finds them.",
    ],
  },
  failClosed: [
    {
      id: "gpu",
      reason:
        "No GPU device and no pretrained weights. CUDA/torch inference and model download are unavailable; requests are refused, never replaced with placeholder results.",
      examples: [
        "Cellpose / nnU-Net / StarDist segmentation",
        "scVI / scGPT / STATE / UCE / ESM / Transcriptformer embeddings",
        "ChatNT, TxGNN, DeepPurpose ADMET, DiffDock",
      ],
    },
    {
      id: "data_lake",
      reason:
        "The ~11 GB Biomni data lake is not mounted (BIOMNI_DATA_LAKE_PATH unset). Named datasets cannot be read or fetched offline.",
      examples: [
        "DDInter, Synapse, ARCHS4, IMA atlas",
        "CellTypist / Azimuth reference models",
        "sgRNA knockout libraries (sgRNA_KO_SP_*.txt) and TxGNN pickles",
      ],
    },
    {
      id: "external_network",
      reason:
        "The sandbox has no network namespace (--unshare-net). HTTP(S), package installs, and remote APIs fail; no credentials leave the process.",
      examples: [
        "UniProt / NCBI / PubMed / Ensembl BioMart / Addgene",
        "protocols.io, Google Scholar, arXiv, openFDA",
        "requests / urllib / httpx / curl / wget / pip install / git clone",
      ],
    },
    {
      id: "external_binary",
      reason:
        "Named external programs are not installed in the sandbox and cannot be downloaded or built offline.",
      examples: [
        "MACS2, HOMER, Cell Ranger, Bismark, Juicer",
        "CNVkit, ASCAT, LUMPY, SnpEff, Vina, AutoSite",
        "Prokka, MUSCLE / ClustalW / IQTree, Nextflow, pLannotate",
      ],
    },
    {
      id: "unknown",
      reason:
        "The default is fail-closed: an unlisted tool, library, dataset, or service is not assumed to work. The agent must say what is missing instead of fabricating an execution.",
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
      /(data[-_ ]?lake|datalake|biomni_data|\u6570\u636e\u6e56|synapse|archs4|\bima\b|ddinter|celltypist|azimuth|singler|depmap|gtex|sgRNA_KO|txgnn_prediction|reference atlas)/i,
    reason: "The data lake is not mounted; named datasets are unavailable offline.",
  },
  {
    category: "external_network",
    pattern:
      /(https?:\/\/|\bwww\.|\brequests\b|\burllib\b|\bhttpx\b|\bcurl\b|\bwget\b|\bpip\s+install\b|\bgit\s+clone\b|\buniprot\b|\bncbi\b|\bpubmed\b|\bentrez\b|\bensembl\b|\bbiomart\b|\baddgene\b|protocols\.io|google scholar|\barxiv\b|\bkegg\b|\bstringdb\b|\bchembl\b|\bpubchem\b|\bclinicaltrials\b|\bopenfda\b|\bexternal network\b|\bnetwork access\b|\bnetwork (?:call|request|download|egress)\b|\bno network\b|\u8054\u7f51|\u5916\u7f51)/i,
    reason: "The sandbox has no external network; remote APIs and downloads are unavailable.",
  },
  {
    category: "external_binary",
    pattern:
      /\b(macs2|homer|cellranger|cell ranger|bismark|juicer|cnvkit|ascat|lumpy|snpeff|vina|autosite|prokka|prodigal|clustalw?|iqtree|nextflow|plannotate|bedtools|samtools|blastn|blastp|bowtie2?|hisat2|salmon|kallisto|featurecounts|gatk|mutect2|bwa|minimap2|fastqc|multiqc|trimmomatic|cutadapt|picard|vep|diamond|hmmer)\b/i,
    reason: "The named external program is not installed and cannot be installed offline.",
  },
];

const USABLE_RULES: readonly { pattern: RegExp; category: "offline_python" | "offline_biomni"; reason: string }[] = [
  {
    category: "offline_biomni",
    pattern:
      /\b(biomni(?:\.[a-z_]+)*|find_restriction_sites|digest_sequence|align_sequences|annotate_open_reading_frames|pcr_simple|quantify_biofilm_biomass_crystal_violet|analyze_arsenic_speciation_hplc_icpms|enumerate_bacterial_cfu_by_serial_dilution)\b/i,
    reason: "This is an importable, local-only Biomni surface in the pinned 0.0.8 tree.",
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
