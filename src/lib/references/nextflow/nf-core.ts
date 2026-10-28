/**
 * nf-core compose adapter and component index (T20).
 *
 * Composing a Nextflow pipeline from nf-core components has three concerns that
 * must stay separate:
 *
 *   1. *Keyword retrieval* (deterministic, here) — a lexical index over a
 *      curated nf-core component set. It returns *candidate* components with
 *      matched tokens and an explicit "suggestion, not a mandate" signal.
 *   2. *LLM selection* (deferred to T07/T12) — which candidate to actually use
 *      is a model decision layered on top of this index, never inside it.
 *   3. *Pinning* — caller-supplied full commit metadata is frozen into the
 *      compose result. This offline adapter cannot verify the commit exists or
 *      proves the component's source provenance.
 *
 * Honesty constraint (see HANDOFF §6.1): this host is offline and has no nf-core
 * checkout, so we do **not** fabricate commit SHAs. Every component ships with
 * `commit: null` (unpinned) and its nf-core/biocontainers image path; a commit
 * is only ever carried through when the caller supplies a real one. The
 * "八类检查" of preflight.ts are *preserved*: compose produces a bundle that is
 * still validated by `preflightNextflowBundle`, so no compose path can bypass
 * compatibility / security / container checks.
 */

import { preflightNextflowBundle, type NextflowBundleFile } from "./preflight";

/** An nf-core component is a module, a subworkflow, or a pipeline. */
export type NfCoreComponentKind = "module" | "subworkflow" | "pipeline";

/** Pin state. `unpinned` = no commit recorded; `pinned` = the caller supplied
 * a syntactically complete commit SHA, whose existence remains unverified. */
export type NfCorePinState = "unpinned" | "pinned";

export interface NfCoreComponent {
  /** nf-core component path, e.g. `modules/nf-core/fastqc` or `subworkflows/nf-core/align_bowtie2`. */
  id: string;
  kind: NfCoreComponentKind;
  /** Deterministic keywords this component matches on (no stemming, plain lexemes). */
  keywords: readonly string[];
  /** nf-core organisation + repository, e.g. `nf-core/modules`. */
  repo: string;
  /** The default biocontainers image path (e.g. `quay.io/biocontainers/fastqc:0.12.1--hdfd78af_11`). */
  container: string;
  /** Source commit SHA. `null` when unpinned (this host is offline and must not invent one). */
  commit: string | null;
  pinState: NfCorePinState;
}

export interface NfCoreMatch {
  component: NfCoreComponent;
  /** Keywords from the query that actually hit this component. */
  matchedTokens: string[];
  /** Number of matched tokens; ties broken by shorter id (stable, deterministic). */
  score: number;
}

export interface NfCoreComposeResult {
  /** Chosen components, in the order the caller selected them. */
  components: NfCoreComponent[];
  /** A compose always refuses to proceed unless every selected component is pinned. */
  ok: boolean;
  /** Unpinned components that block reproducibility. */
  unpinned: string[];
  /** The synthesized `modules.json`-style manifest (see below), or null when blocked. */
  modulesJson: Record<string, unknown> | null;
  /** When a bundle is composed, its preflight result is preserved (八类检查). */
  preflight: ReturnType<typeof preflightNextflowBundle> | null;
  /** Audited snapshot, including the generated modules.json. Null for manifest-only
   * composition or failed gates. Pass these exact files to freeze/submit. */
  bundleFiles: NextflowBundleFile[] | null;
  /** Offline operation never verifies source existence or provenance. */
  sourceVerification: "unverified";
}

const IDENTIFIER = /\b[A-Za-z_][A-Za-z0-9_.-]*\b/g;

function tokenize(query: string): string[] {
  return [...new Set((query.toLowerCase().match(IDENTIFIER) ?? []))].sort();
}

function tokenizeKey(keyword: string): string {
  return keyword.toLowerCase();
}

/** Match a query against one component, returning matched tokens + score. */
function matchComponent(query: string, component: NfCoreComponent): NfCoreMatch | null {
  const tokens = tokenize(query);
  const matched = component.keywords.filter((keyword) => tokens.includes(tokenizeKey(keyword)));
  if (matched.length === 0) return null;
  return { component, matchedTokens: matched, score: matched.length };
}

/**
 * Curated nf-core component index. These are real, long-stable nf-core
 * component paths and their published biocontainers images. Commits are
 * intentionally `null` — offline, we refuse to fabricate SHAs.
 */
export const NF_CORE_COMPONENTS: readonly NfCoreComponent[] = [
  { id: "modules/nf-core/fastqc", kind: "module", keywords: ["fastqc", "quality", "qc", "read"], repo: "nf-core/modules", container: "quay.io/biocontainers/fastqc:0.12.1--hdfd78af_11", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/multiqc", kind: "module", keywords: ["multiqc", "report", "summary", "qc"], repo: "nf-core/modules", container: "quay.io/biocontainers/multiqc:1.25.1--pyhdfd78af_0", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/salmon/quant", kind: "module", keywords: ["salmon", "quant", "rna", "expression", "transcript"], repo: "nf-core/modules", container: "quay.io/biocontainers/salmon:1.10.3--h7c5c1dc_0", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/star/align", kind: "module", keywords: ["star", "align", "rna", "genome", "splice"], repo: "nf-core/modules", container: "quay.io/biocontainers/star:2.7.11b--h5ca1c30_4", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/bowtie2/align", kind: "module", keywords: ["bowtie2", "align", "dna", "genome"], repo: "nf-core/modules", container: "quay.io/biocontainers/bowtie2:2.5.4--h031d066_3", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/bwa/mem", kind: "module", keywords: ["bwa", "mem", "align", "dna", "genome", "read"], repo: "nf-core/modules", container: "quay.io/biocontainers/bwa:0.7.18--he4a0461_1", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/gatk4/haplotypecaller", kind: "module", keywords: ["gatk", "haplotypecaller", "variant", "germline", "vcf"], repo: "nf-core/modules", container: "quay.io/biocontainers/gatk4:4.6.1.0--hdfd78af_0", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/samtools/sort", kind: "module", keywords: ["samtools", "sort", "bam", "sam"], repo: "nf-core/modules", container: "quay.io/biocontainers/samtools:1.21--h50ea8bc_0", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/samtools/index", kind: "module", keywords: ["samtools", "index", "bam", "bai"], repo: "nf-core/modules", container: "quay.io/biocontainers/samtools:1.21--h50ea8bc_0", commit: null, pinState: "unpinned" },
  { id: "modules/nf-core/cutadapt", kind: "module", keywords: ["cutadapt", "trim", "adapter", "read"], repo: "nf-core/modules", container: "quay.io/biocontainers/cutadapt:4.9--py311h3b9e34b_0", commit: null, pinState: "unpinned" },
  { id: "subworkflows/nf-core/align_bowtie2", kind: "subworkflow", keywords: ["bowtie2", "align", "dna", "genome", "subworkflow"], repo: "nf-core/subworkflows", container: "quay.io/biocontainers/bowtie2:2.5.4--h031d066_3", commit: null, pinState: "unpinned" },
  { id: "subworkflows/nf-core/bam_sort_stats_samtools", kind: "subworkflow", keywords: ["samtools", "sort", "stats", "bam", "subworkflow"], repo: "nf-core/subworkflows", container: "quay.io/biocontainers/samtools:1.21--h50ea8bc_0", commit: null, pinState: "unpinned" },
  { id: "pipelines/nf-core/rnaseq", kind: "pipeline", keywords: ["rnaseq", "rna", "pipeline", "quant", "star", "salmon"], repo: "nf-core/rnaseq", container: "quay.io/biocontainers/nf-core-rnaseq:3.18.0--pl5321hdfd78af_0", commit: null, pinState: "unpinned" },
  { id: "pipelines/nf-core/sarek", kind: "pipeline", keywords: ["sarek", "variant", "germline", "somatic", "pipeline"], repo: "nf-core/sarek", container: "quay.io/biocontainers/nf-core-sarek:3.5.4--hdfd78af_0", commit: null, pinState: "unpinned" },
];

/** Deterministic keyword retrieval over the component index. Returns candidates
 * sorted by score desc, then id asc (stable). Empty result = honest "no match". */
export function retrieveNfCoreComponents(query: string): NfCoreMatch[] {
  const hits: NfCoreMatch[] = [];
  for (const component of NF_CORE_COMPONENTS) {
    const match = matchComponent(query, component);
    if (match) hits.push(match);
  }
  return hits.sort((a, b) => (b.score - a.score) || (a.component.id < b.component.id ? -1 : a.component.id > b.component.id ? 1 : 0));
}

/** Look up a component by its exact nf-core id. */
export function getNfCoreComponent(id: string): NfCoreComponent | null {
  return NF_CORE_COMPONENTS.find((component) => component.id === id) ?? null;
}

/** Record caller-supplied full-length commit metadata. This checks SHA syntax,
 * not source existence; missing or malformed values stay unpinned. */
export function pinNfCoreComponent(id: string, commit: string | null | undefined): NfCoreComponent | null {
  const component = getNfCoreComponent(id);
  if (!component) return null;
  const sha = commit?.trim();
  const isSha = !!sha && /^[0-9a-f]{40}$/i.test(sha);
  return isSha ? { ...component, commit: sha.toLowerCase(), pinState: "pinned" } : component;
}

/** Build an nf-core `modules.json`-style manifest from chosen components. */
function buildModulesJson(components: NfCoreComponent[]): Record<string, unknown> {
  const modules: Record<string, unknown> = {};
  for (const component of components) {
    modules[component.id] = {
      repo: component.repo,
      container: component.container,
      ...(component.commit ? { commit: component.commit } : {}),
      pinState: component.pinState,
      sourceVerification: "caller-supplied-unverified",
    };
  }
  return {
    name: "nf-core compose",
    schemaVersion: 1,
    sourceVerification: "caller-supplied-unverified",
    components: modules,
  };
}

/** Compose a reproducible pipeline fragment from chosen components. Refuses
 * (ok=false) unless every component is pinned; preserves preflight checks. */
export function composeNfCore(input: {
  /** Component ids (optionally pre-pinned via `pinNfCoreComponent`). */
  components: readonly NfCoreComponent[];
  /** Optional raw files to validate against the eight preflight checks. */
  files?: readonly NextflowBundleFile[];
}): NfCoreComposeResult {
  const seen = new Set<string>();
  const components: NfCoreComponent[] = [];
  const unpinned: string[] = [];
  for (const raw of input.components) {
    const safeRaw = raw && typeof raw === "object" ? raw : null;
    const rawId = safeRaw && typeof safeRaw.id === "string" ? safeRaw.id : "(invalid component)";
    if (seen.has(rawId)) continue;
    seen.add(rawId);
    // Treat the index as the only authority for component identity and repo.
    // Caller-controlled pinState alone is never evidence of a pin.
    const registered = typeof rawId === "string" ? getNfCoreComponent(rawId) : null;
    const registryMatches = !!registered && !!safeRaw &&
      safeRaw.repo === registered.repo &&
      safeRaw.kind === registered.kind &&
      safeRaw.container === registered.container;
    const sha = typeof safeRaw?.commit === "string" ? safeRaw.commit.trim() : "";
    const pinned = registryMatches && safeRaw?.pinState === "pinned" && /^[0-9a-f]{40}$/i.test(sha);
    const component: NfCoreComponent = registered
      ? { ...registered, keywords: [...registered.keywords], commit: pinned ? sha.toLowerCase() : null, pinState: pinned ? "pinned" : "unpinned" }
      : {
          id: rawId,
          kind: "module",
          keywords: [],
          repo: "",
          container: "",
          commit: null,
          pinState: "unpinned",
        };
    components.push(component);
    if (!pinned) unpinned.push(rawId);
  }
  if (components.length === 0) unpinned.push("(no components selected)");
  const ok = components.length > 0 && unpinned.length === 0;
  const modulesJson = ok ? buildModulesJson(components) : null;
  // Own the snapshot so later changes to caller-owned byte buffers cannot alter
  // the files whose hash we report. Never silently replace an existing manifest:
  // preflight's duplicate-alias gate rejects the conflict.
  const snapshot = input.files === undefined ? null : input.files.map((file) => {
    // Runtime callers may supply malformed entries despite the static type.
    // Preserve them for preflight's structured rejection instead of throwing
    // here or silently filtering them out of the audited snapshot.
    if (!file || typeof file !== "object") return file;
    return {
      ...file,
      content: file.content instanceof Uint8Array ? new Uint8Array(file.content) : file.content,
    };
  });
  if (snapshot && modulesJson) snapshot.push({ path: "modules.json", content: `${JSON.stringify(modulesJson, null, 2)}\n` });
  const preflight = snapshot ? preflightNextflowBundle({ files: snapshot }) : null;
  // When a bundle is supplied, its own errors also gate the compose result.
  const bundleOk = preflight ? preflight.ok : true;
  return { components, ok: ok && bundleOk, unpinned, modulesJson: ok && bundleOk ? modulesJson : null, preflight, bundleFiles: ok && bundleOk ? snapshot : null, sourceVerification: "unverified" };
}
