/**
 * A1 Biomni tool catalog: the compact, static index of upstream Biomni
 * functions that exist in the pinned 0.0.8 tree the sandbox mounts.
 *
 * Evidence used to write this file (do not widen it from guesswork):
 *   - data/biomni-tools/inventory.json  (224 statically inventoried functions,
 *     module + name + parameters; upstream commit 400c1f36, no execution)
 *   - docs/biomni-parity/matrix.csv     (264 product rows joined by tool name)
 *   - upstream/biomni/biomni/tool/*.py  (the gated entries below were tagged
 *     after reading the function bodies: requests/gget -> external_network,
 *     scvi/torch/ESM/ChatNT/nnU-Net/Cellpose -> gpu, data_lake_path -> data_lake,
 *     subprocess/Docker/CLI -> external_binary, module import failure in the
 *     sandbox (nibabel/torch/esm/PyPDF2) -> missing_dependency)
 *
 * This catalog is an index, not a passage. Every function named here is
 * importable in principle from `biomni.tool.<module>`, but importability is
 * not execution evidence: the capability boundary in a1-capabilities.ts still
 * decides what may run, and gate tags below stay fail-closed.
 */

export const A1_TOOL_CATALOG_SCHEMA = "bioagent.a1-tool-catalog/v1" as const;

export const A1_TOOL_CATALOG_OPEN = "[A1_TOOL_CATALOG]";
export const A1_TOOL_CATALOG_CLOSE = "[/A1_TOOL_CATALOG]";

/** Gate ids mirror the capability boundary's fail-closed categories. */
export type A1ToolGate =
  | "gpu"
  | "data_lake"
  | "external_network"
  | "external_binary"
  | "missing_dependency";

export type A1ToolCatalogEntry = {
  /** Function name as defined in biomni/tool/<module>.py. */
  name: string;
  /** Present when the upstream function needs a resource the sandbox lacks. */
  gate?: A1ToolGate;
};

export type A1ToolCatalogDomain = {
  /** Upstream tool module, i.e. the import path suffix. */
  module: string;
  /** Set when every function in the module is gated (e.g. all remote queries). */
  moduleGate?: A1ToolGate;
  tools: readonly A1ToolCatalogEntry[];
};

/**
 * Two to six high-value functions per domain, chosen because their code path is
 * local: sequence and primer arithmetic, assay curve fits, growth models,
 * structure/signal simulation. Remote queries, model inference, data-lake
 * readers and external binaries stay tagged so the model never promotes them.
 */
export const A1_TOOL_CATALOG: readonly A1ToolCatalogDomain[] = [
  {
    module: "biochemistry",
    tools: [
      { name: "analyze_enzyme_kinetics_assay" },
      { name: "analyze_itc_binding_thermodynamics" },
      { name: "analyze_protease_kinetics" },
    ],
  },
  {
    module: "bioengineering",
    tools: [
      { name: "analyze_cell_migration_metrics" },
      { name: "analyze_in_vitro_drug_release_kinetics" },
      { name: "simulate_whole_cell_ode_model" },
    ],
  },
  {
    module: "bioimaging",
    tools: [
      { name: "quick_affine_registration", gate: "missing_dependency" },
      { name: "quick_rigid_registration", gate: "missing_dependency" },
      { name: "calculate_similarity_metrics", gate: "missing_dependency" },
      { name: "segment_with_nn_unet", gate: "gpu" },
      { name: "prepare_input_for_nnunet", gate: "gpu" },
    ],
  },
  {
    module: "biophysics",
    tools: [
      { name: "analyze_tissue_deformation_flow" },
      { name: "analyze_cell_morphology_and_cytoskeleton" },
    ],
  },
  {
    module: "cancer_biology",
    tools: [
      { name: "perform_gene_expression_nmf_analysis" },
      { name: "analyze_ddr_network_in_cancer" },
      { name: "detect_and_annotate_somatic_mutations", gate: "external_binary" },
    ],
  },
  {
    module: "cell_biology",
    tools: [
      { name: "quantify_cell_cycle_phases_from_microscopy" },
      { name: "quantify_and_cluster_cell_motility" },
    ],
  },
  {
    module: "database",
    moduleGate: "external_network",
    tools: [
      { name: "query_uniprot" },
      { name: "query_pdb" },
      { name: "query_ensembl" },
    ],
  },
  {
    module: "genetics",
    tools: [
      { name: "analyze_crispr_genome_editing", gate: "missing_dependency" },
      { name: "analyze_cas9_mutation_outcomes", gate: "missing_dependency" },
      { name: "fit_genomic_prediction_model", gate: "missing_dependency" },
      { name: "analyze_protein_phylogeny", gate: "external_binary" },
      { name: "bayesian_finemapping_with_deep_vi", gate: "gpu" },
      { name: "identify_transcription_factor_binding_sites", gate: "external_network" },
    ],
  },
  {
    module: "genomics",
    tools: [
      { name: "analyze_genomic_region_overlap", gate: "missing_dependency" },
      { name: "interspecies_gene_conversion", gate: "missing_dependency" },
      { name: "gene_set_enrichment_analysis", gate: "missing_dependency" },
      { name: "create_scvi_embeddings_scRNA", gate: "gpu" },
      { name: "generate_gene_embeddings_with_ESM_models", gate: "gpu" },
      { name: "get_rna_seq_archs4", gate: "external_network" },
      { name: "find_enriched_motifs_with_homer", gate: "external_binary" },
    ],
  },
  {
    module: "glycoengineering",
    tools: [
      { name: "find_n_glycosylation_motifs" },
      { name: "predict_o_glycosylation_hotspots" },
      { name: "list_glycoengineering_resources" },
    ],
  },
  {
    module: "immunology",
    tools: [
      { name: "analyze_bacterial_growth_curve" },
      { name: "isolate_purify_immune_cells" },
      { name: "estimate_cell_cycle_phase_durations" },
    ],
  },
  {
    module: "lab_automation",
    tools: [
      { name: "test_pylabrobot_script" },
      { name: "get_pylabrobot_documentation_liquid" },
    ],
  },
  {
    module: "literature",
    moduleGate: "external_network",
    tools: [
      { name: "query_pubmed" },
      { name: "query_arxiv" },
      { name: "extract_pdf_content" },
    ],
  },
  {
    module: "microbiology",
    tools: [
      { name: "model_bacterial_growth_dynamics" },
      { name: "simulate_generalized_lotka_volterra_dynamics" },
      { name: "predict_rna_secondary_structure" },
      { name: "quantify_biofilm_biomass_crystal_violet" },
      { name: "segment_cells_with_deep_learning", gate: "gpu" },
    ],
  },
  {
    module: "molecular_biology",
    tools: [
      { name: "align_sequences" },
      { name: "find_restriction_sites" },
      { name: "design_primer" },
      { name: "pcr_simple" },
      { name: "design_knockout_sgrna", gate: "data_lake" },
      { name: "get_plasmid_sequence", gate: "external_network" },
    ],
  },
  {
    module: "pathology",
    tools: [
      { name: "analyze_atp_luminescence_assay" },
      { name: "analyze_bone_microct_morphometry" },
      { name: "quantify_corneal_nerve_fibers" },
    ],
  },
  {
    module: "pharmacology",
    tools: [
      { name: "grade_adverse_events_using_vcog_ctcae" },
      { name: "analyze_accelerated_stability_of_pharmaceutical_formulations" },
      { name: "analyze_xenograft_tumor_growth_inhibition" },
      { name: "docking_autodock_vina", gate: "external_binary" },
      { name: "run_diffdock_with_smiles", gate: "gpu" },
      { name: "find_alternative_drugs_ddinter", gate: "data_lake" },
    ],
  },
  {
    module: "physiology",
    tools: [
      { name: "analyze_hemodynamic_data" },
      { name: "perform_cosinor_analysis" },
      { name: "simulate_thyroid_hormone_pharmacokinetics" },
    ],
  },
  {
    module: "protocols",
    tools: [
      { name: "list_local_protocols" },
      { name: "read_local_protocol" },
      { name: "search_protocols", gate: "external_network" },
      { name: "get_protocol_details", gate: "external_network" },
    ],
  },
  {
    module: "support_tools",
    tools: [
      { name: "run_python_repl" },
      { name: "read_function_source_code" },
      { name: "download_synapse_data", gate: "data_lake" },
    ],
  },
  {
    module: "synthetic_biology",
    tools: [
      { name: "optimize_codons_for_heterologous_expression" },
      { name: "simulate_gene_circuit_with_growth_feedback" },
      { name: "analyze_bacterial_growth_rate" },
    ],
  },
  {
    module: "systems_biology",
    tools: [
      { name: "perform_flux_balance_analysis" },
      { name: "simulate_protein_signaling_network" },
      { name: "model_protein_dimerization_network" },
      { name: "query_chatnt", gate: "gpu" },
    ],
  },
];

/** `from biomni.tool.<module> import <function>` */
export function catalogImportPath(module: string): string {
  return `biomni.tool.${module}`;
}

/** The module-wide gate, else the entry gate. */
export function catalogGateOf(
  domain: A1ToolCatalogDomain,
  entry: A1ToolCatalogEntry,
): A1ToolGate | undefined {
  return entry.gate ?? domain.moduleGate;
}

/** Whether every function in the module is gated. */
export function isModuleGated(domain: A1ToolCatalogDomain): boolean {
  return Boolean(domain.moduleGate);
}

export type A1ToolCatalogStats = {
  modules: number;
  entries: number;
  offline: number;
  gated: Record<A1ToolGate, number>;
};

export function catalogStats(catalog: readonly A1ToolCatalogDomain[] = A1_TOOL_CATALOG): A1ToolCatalogStats {
  const gated: Record<A1ToolGate, number> = {
    gpu: 0,
    data_lake: 0,
    external_network: 0,
    external_binary: 0,
    missing_dependency: 0,
  };
  let entries = 0;
  let offline = 0;
  for (const domain of catalog) {
    for (const entry of domain.tools) {
      entries += 1;
      const gate = catalogGateOf(domain, entry);
      if (gate) gated[gate] += 1;
      else offline += 1;
    }
  }
  return { modules: catalog.length, entries, offline, gated };
}

/**
 * Render the catalog as a compact prompt block: one line per domain, functions
 * grouped so the import path appears once in the header rather than per line.
 */
export function formatA1ToolCatalog(
  catalog: readonly A1ToolCatalogDomain[] = A1_TOOL_CATALOG,
): string {
  const stats = catalogStats(catalog);
  const lines: string[] = [
    A1_TOOL_CATALOG_OPEN,
    `schema=${A1_TOOL_CATALOG_SCHEMA} source=biomni/0.0.8 pinned tree modules=${stats.modules} functions=${stats.entries} (${stats.offline} offline, ${stats.entries - stats.offline} gated)`,
    "import: from biomni.tool.<module> import <function>. Untagged names are offline-only candidates - probe the import before use.",
    "gates: gpu, data_lake, external_network, external_binary, missing_dependency mean the function exists upstream but is fail-closed by the boundary above; name the missing resource, never simulate a result.",
  ];
  const gateOrder: A1ToolGate[] = [
    "gpu",
    "data_lake",
    "external_network",
    "external_binary",
    "missing_dependency",
  ];
  for (const domain of catalog) {
    if (domain.moduleGate) {
      const names = domain.tools.map((entry) => entry.name).join(", ");
      lines.push(`${domain.module} [${domain.moduleGate}]: ${names}`);
      continue;
    }
    const offline = domain.tools
      .filter((entry) => !entry.gate)
      .map((entry) => entry.name);
    const gated = gateOrder
      .map((gate) => {
        const names = domain.tools.filter((entry) => entry.gate === gate).map((entry) => entry.name);
        return names.length ? `${gate}: ${names.join(", ")}` : "";
      })
      .filter(Boolean);
    const head = offline.length ? `${domain.module}: ${offline.join(", ")}` : domain.module;
    lines.push(gated.length ? `${head} | ${gated.join(" | ")}` : head);
  }
  lines.push(A1_TOOL_CATALOG_CLOSE);
  return lines.join("\n");
}
