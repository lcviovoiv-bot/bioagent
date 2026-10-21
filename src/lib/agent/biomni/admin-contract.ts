/**
 * Round-51 admin API evidence contract (T30).
 *
 * Freezes the *verified* facts from the round-51 reverse-engineering snapshot
 * (`05_源码与平台内容/第51轮_端点计费与平台管理面/`) into a testable contract,
 * so the admin surface is built against a source of truth instead of a report's
 * rounded numbers.
 *
 * Three verified facts this contract pins (re-checked against the raw JSON):
 *   - 28 admin entries across six groups (legacy/signal entries stay "defined
 *     later", never fabricated).
 *   - 84 capabilities (15 fields, 11 disciplines) — the report said 16 fields;
 *     the raw snapshot has 15 distinct keys, and we pin the raw count.
 *   - 27 feature flags (the report said 29; the raw `flags` dict has 27, and we
 *     pin 27, treating user-level feature_flags as a separate concern).
 *
 * The probe semantics are the crux of "区分 GET 405 / POST 未验证": a `GET`
 * returning `405` proves only that GET is not accepted — it says *nothing*
 * about whether a `POST` (or any mutation) works. This contract refuses to
 * upgrade a `get_rejected` observation into an "endpoint verified" claim.
 */

/** The six admin entry groups from the round-51 report. */
export const ADMIN_ENTRY_GROUPS = [
  { group: "run-analysis", label: "运行与分析" },
  { group: "users-orgs", label: "用户与组织" },
  { group: "content-product", label: "内容与产品" },
  { group: "finance-quota", label: "财务与额度" },
  { group: "model-quality", label: "模型与质量" },
  { group: "enterprise-signal", label: "企业信号" },
] as const;

export type AdminEntryGroup = (typeof ADMIN_ENTRY_GROUPS)[number]["group"];

/** One of the 28 admin entries. `definable` is false for legacy/signal pages
 * whose business semantics were not observed — they stay "defined later". */
export interface AdminEntry {
  id: string;
  group: AdminEntryGroup;
  /** False when the entry's semantics were not observed in round-51. */
  definable: boolean;
}

/** The 28 entries, exactly as listed in the round-51 report. */
export const ADMIN_ENTRIES: readonly AdminEntry[] = [
  { id: "dashboard", group: "run-analysis", definable: true },
  { id: "dashboard/legacy", group: "run-analysis", definable: false },
  { id: "insights", group: "run-analysis", definable: true },
  { id: "llm-metrics", group: "run-analysis", definable: true },
  { id: "query-analytics", group: "run-analysis", definable: true },
  { id: "tool-calls", group: "run-analysis", definable: true },
  { id: "compactions", group: "run-analysis", definable: true },
  { id: "queue", group: "run-analysis", definable: true },
  { id: "reports", group: "run-analysis", definable: true },
  { id: "users", group: "users-orgs", definable: true },
  { id: "invitations", group: "users-orgs", definable: true },
  { id: "enterprise-orgs", group: "users-orgs", definable: true },
  { id: "organization-plans", group: "users-orgs", definable: true },
  { id: "shared-drives", group: "users-orgs", definable: true },
  { id: "skills", group: "content-product", definable: true },
  { id: "capabilities", group: "content-product", definable: true },
  { id: "changelogs", group: "content-product", definable: true },
  { id: "notifications", group: "content-product", definable: true },
  { id: "apps", group: "content-product", definable: true },
  { id: "integrations", group: "content-product", definable: true },
  { id: "credits", group: "finance-quota", definable: true },
  { id: "coupons", group: "finance-quota", definable: true },
  { id: "billing-usage", group: "finance-quota", definable: true },
  { id: "prompt-debug", group: "model-quality", definable: true },
  { id: "model-routing", group: "model-quality", definable: true },
  { id: "evaluations", group: "model-quality", definable: true },
  { id: "enterprise-signal", group: "enterprise-signal", definable: false },
  { id: "bms-signal", group: "enterprise-signal", definable: false },
];

/** Frozen capability id list (84), extracted verbatim from the raw snapshot. */
export const CAPABILITY_IDS: readonly string[] = [
  "preclinical-literature-review", "clinical-trial-landscape", "omics-dataset-retrieval", "target-disease-evidence",
  "target-prioritization", "gwas-to-function-twas", "fine-mapping", "mendelian-randomization",
  "polygenic-risk-scores", "variant-annotation", "rna-seq-differential-expression", "gene-co-expression-networks",
  "functional-enrichment", "scrna-seq-core-analysis", "trajectory-and-pseudotime", "cell-cell-communication",
  "gene-regulatory-networks", "pooled-crispr-screens", "spatial-transcriptomics", "chip-atlas-peak-enrichment",
  "chip-atlas-differential-analysis", "chip-atlas-target-genes", "upstream-regulator-analysis", "proteomics-differential-expression",
  "multi-omics-integration", "bulk-multi-omics-clustering", "microbiome-analysis", "disease-progression-longitudinal",
  "experimental-design-and-statistics", "sgrna-crispr-design", "primer-pcr-design", "protein-structure-prediction",
  "binder-and-antibody-design", "binding-affinity-ml-model", "admet-and-docking", "biomarker-panel-design",
  "survival-and-clinical-outcomes", "create-your-own-skill", "direction-of-effect-concordance", "genetic-constraint-gating",
  "clinical-variant-and-allelic-series", "cancer-cohort-genomics", "cell-surface-antigen-discovery", "virtual-cell-perturbation-prediction",
  "consensus-disease-signature", "signature-reversal-connectivity-map", "single-cell-census-query", "drug-bioactivity-and-potency-profile",
  "ligand-binding-mode-analysis", "cell-therapy-product-qc-scorecard", "literature-review", "target-anchored-trial-pull",
  "methods-landscape-review", "branded-deliverables-and-figures", "citation-hard-gate-anti-hallucination", "wet-lab-characterization-adaptyv",
  "tissue-expression-specificity-safety", "target-tractability-druggability", "knowledge-graph-target-reasoning", "drug-repurposing-indication-expansion",
  "pharmacovigilance-ae-signal-detection", "variant-calling-from-sequencing", "immune-repertoire-tcr-bcr", "rna-seq-from-raw-fastq",
  "scatac-seq-multiome-cite-seq", "large-scale-virtual-screening", "generative-molecule-design-retrosynthesis", "antibody-developability-humanization",
  "cell-therapy-car-design", "pk-pd-pharmacometrics", "digital-pathology-imaging", "flow-cytometry-analysis",
  "off-target-safety-pharmacology", "real-world-evidence-rwe", "clinical-trial-design-simulation", "evidence-synthesis-meta-analysis",
  "targeted-protein-degradation-design", "immune-cell-deconvolution", "microplate-layout-design", "target-essentiality-dependency",
  "synthetic-lethal-paralogs", "bulk-rnaseq-nextflow-pipeline", "single-cell-rnaseq-nextflow-pipeline", "sarek-variant-calling-nextflow-pipeline",
];

/** The 15 field keys present across the raw capability snapshot. */
export const CAPABILITY_FIELDS: readonly string[] = [
  "id", "name", "description", "discipline", "stages", "stageLabels", "facets",
  "status", "isEnterprise", "isNew", "skillBeta", "skillId", "skillName", "skillPreview", "prompt",
];

/** The 11 discipline values present across the raw capability snapshot. */
export const CAPABILITY_DISCIPLINES: readonly string[] = [
  "Drug Discovery", "Epigenomics", "Experimental Design", "Functional enrichment", "General",
  "Genomics & Genetics", "Literature", "Molecular Design", "Multi-omics", "Proteomics & Metabolomics", "Transcriptomics",
];

/** Frozen global feature-flag keys (27), extracted verbatim from the raw
 * `flags` dict. User-level feature_flags are a separate, non-global concern. */
export const FLAG_KEYS: readonly string[] = [
  "composer-suggestion", "compute-utilization-billing", "compute-utilization-collection", "credit-queue-removal",
  "enable-ach-checkout", "enable-general-subagents", "enable-gpt-apply-patch", "enable-html-decks",
  "enable-review-cache-fork", "enable-safeguard-review", "example-experiment", "example-feature",
  "literature-title-matching-v2", "max-profile-model", "model_region_enforcement", "nextflow-pipelines",
  "prepaid-credits", "product-nps", "show_glm", "show_glm_flash", "standard-profile-model", "unified-share",
  "is_file_upload_ui_disabled", "is_public_api_org_enabled", "is_internal_org", "is_molecular_code_screen_enabled", "session-search",
];

/** The frozen counts — the numbers the contract asserts and tests lock in. */
export const ROUND51_CONTRACT = {
  adminEntries: 28,
  capabilities: 84,
  capabilityFields: 15,
  capabilityDisciplines: 11,
  flags: 27,
} as const;

/** Probe outcome of a single HTTP method against an admin endpoint. */
export type ProbeOutcome = "ok" | "forbidden" | "not_found" | "method_not_allowed" | "unprocessable" | "network_error" | "unverified";

/** A single method-probe observation. `get` returning `405` only ever yields
 * `method_not_allowed` — it must never be read as evidence that a mutation
 * (POST/PATCH/DELETE) succeeds. */
export interface EndpointProbe {
  endpoint: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  outcome: ProbeOutcome;
}

/** The round-51 probe tally is itself a frozen fact (80 endpoint probes). */
export const PROBE_TALLY = {
  total: 80,
  ok: 1,
  forbidden: 9,
  notFound: 55,
  methodNotAllowed: 10,
  unprocessable: 1,
  networkError: 4,
} as const;

/** Map an HTTP status (or network error) to a probe outcome, applying the
 * round-51 rule: a 405 is method_not_allowed, never "verified". */
export function probeOutcomeFromStatus(status: number | null): ProbeOutcome {
  if (status === null) return "network_error";
  if (status === 200) return "ok";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 405) return "method_not_allowed";
  if (status === 422) return "unprocessable";
  return "unverified";
}

/** Whether a probe observation is strong enough to claim an endpoint "works".
 * A GET 405 is NOT sufficient; only an explicit `ok` (200) counts as verified. */
export function isEndpointVerified(probe: EndpointProbe): boolean {
  return probe.outcome === "ok";
}

/** Build a "GET rejected" observation that explicitly refuses to imply a
 * working mutation. This is the T30 crux: GET 405 must be recorded as
 * `get_rejected` + `mutation: unverified`, never `post_verified`. */
export interface GetRejectedObservation {
  endpoint: string;
  getOutcome: ProbeOutcome;
  mutationVerification: "unverified";
}

export function observeGetRejected(endpoint: string, getStatus: number | null): GetRejectedObservation {
  return { endpoint, getOutcome: probeOutcomeFromStatus(getStatus), mutationVerification: "unverified" };
}

/** Validate a candidate admin entry list against the frozen 28-entry contract. */
export function validateAdminEntries(entries: readonly AdminEntry[]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (entries.length !== ROUND51_CONTRACT.adminEntries) {
    errors.push(`expected ${ROUND51_CONTRACT.adminEntries} admin entries, got ${entries.length}`);
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) errors.push(`duplicate admin entry: ${entry.id}`);
    seen.add(entry.id);
    if (!ADMIN_ENTRY_GROUPS.some((g) => g.group === entry.group)) errors.push(`unknown group for ${entry.id}: ${entry.group}`);
  }
  return { ok: errors.length === 0, errors };
}

/** Cross-check a capability snapshot against the frozen 84-id / 15-field /
 * 11-discipline contract, without re-deriving upstream (the ids are pinned). */
export function checkCapabilitySnapshot(input: {
  ids: readonly string[];
  fields?: readonly string[];
  disciplines?: readonly string[];
}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (input.ids.length !== ROUND51_CONTRACT.capabilities) errors.push(`expected ${ROUND51_CONTRACT.capabilities} capabilities, got ${input.ids.length}`);
  const missing = CAPABILITY_IDS.filter((id) => !input.ids.includes(id));
  const extra = input.ids.filter((id) => !CAPABILITY_IDS.includes(id));
  if (missing.length) errors.push(`missing capabilities: ${missing.join(", ")}`);
  if (extra.length) errors.push(`unexpected capabilities: ${extra.join(", ")}`);
  if (input.fields && input.fields.length !== ROUND51_CONTRACT.capabilityFields) errors.push(`expected ${ROUND51_CONTRACT.capabilityFields} capability fields, got ${input.fields.length}`);
  if (input.disciplines && input.disciplines.length !== ROUND51_CONTRACT.capabilityDisciplines) errors.push(`expected ${ROUND51_CONTRACT.capabilityDisciplines} disciplines, got ${input.disciplines.length}`);
  return { ok: errors.length === 0, errors };
}

/** Cross-check a flag snapshot against the frozen 27-key contract. */
export function checkFlagSnapshot(keys: readonly string[]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (keys.length !== ROUND51_CONTRACT.flags) errors.push(`expected ${ROUND51_CONTRACT.flags} flags, got ${keys.length}`);
  const missing = FLAG_KEYS.filter((key) => !keys.includes(key));
  const extra = keys.filter((key) => !FLAG_KEYS.includes(key));
  if (missing.length) errors.push(`missing flags: ${missing.join(", ")}`);
  if (extra.length) errors.push(`unexpected flags: ${extra.join(", ")}`);
  return { ok: errors.length === 0, errors };
}
