/**
 * Canonical HPC tool catalog — the 68 `hpcToolId` values supported by the
 * BioAgent HPC control plane (updated with the 2026-12-01 daily patrol delta).
 *
 * Evidence (do not edit without re-running the capture):
 *   E:/bioagent-gap-20261130/investigations/INV-05.md §1.1
 *     - `chunks__7100` holds the catalog as a *compiled constant*:
 *       `{name, description, category, url, isHpcAccelerated, toolType, hpcToolId, availability}`
 *     - Baseline 2026-11-30 had 66 `hpcToolId` entries (`ga=59, dev=2, dev_and_prod=5`).
 *   2026-12-01 frozen snapshot (`tests/hpc/fixtures/ui-hpc-tools-20261201.json`):
 *     - 2026-12-01 patrol delta: +2 dev tools (`gnina`, `opengerminal`), GROMACS
 *       (`gromacs-gpu`, `gromacs-cpu`) promoted `dev` → `ga` (total 68: `ga=61,
 *       dev=2, dev_and_prod=5`).
 *
 * Symmetric difference between this table and the snapshot must be 0
 * (`tests/hpc/hpc-tool-catalog.test.ts`). The tests read a frozen copy of the
 * snapshot from `tests/hpc/fixtures/ui-hpc-tools-20261201.json`.
 *
 * Two ids in the task brief differ from the evidence — the evidence wins:
 *   brief `openfold-3`  → canonical `openfold3`
 *   brief `reinvent-4`  → canonical `reinvent4`
 * (`foldseek`/`opendde` and the rest already match.) Both are accepted as input
 * aliases by `canonicalHpcToolId()` so callers that copied the brief still work,
 * but only the evidence spelling is ever stored or compared.
 *
 * `description` and `url` are intentionally NOT reproduced per tool: the chunk
 * carries marketing copy that we have no license to copy, and INV-05 records the
 * exact field list so a caller can tell which keys are ours. A tool that has a
 * repository we control keeps it in `docsUrl`.
 */

/** Category strings are the upstream `category` values, in upstream order. */
export const HPC_TOOL_CATEGORIES = [
  "Image Analysis",
  "Structure Prediction",
  "Drug Discovery",
  "Assembly",
  "Alignment",
  "Variant Calling",
  "Transcriptomics",
  "Annotation",
  "Search",
  "Single Cell",
] as const;

export type HpcToolCategory = (typeof HPC_TOOL_CATEGORIES)[number];

/**
 * `availability` is the only non-canonical field upstream marks explicitly.
 * INV-05 §1.1 + 2026-12-01 patrol: the key is omitted for GA tools, so "ga" is
 * the default; 5 tools are `dev_and_prod` and 2 are `dev` (`gnina` /
 * `opengerminal`, after `gromacs-gpu` & `gromacs-cpu` graduated to `ga`).
 * ui.json states `"ga"` for the 61 omitted ones, which is the cross-check for
 * that default.
 */
export type HpcToolAvailability = "ga" | "dev" | "dev_and_prod";

export type HpcTool = {
  /** The canonical identifier. Never a display name — INV-05 §4.1. */
  id: string;
  /** Display name only. Never a key, never compared. */
  displayName: string;
  category: HpcToolCategory;
  availability: HpcToolAvailability;
  /** Always true in this table: every row came from `toolType:"hpc"`. */
  isHpcAccelerated: true;
  toolType: "hpc";
  /** Non-upstream documentation we maintain, when we have one. */
  docsUrl?: string;
  /** Rough accelerator need, used by the scheduler for admission and placement. */
  accelerator: HpcAccelerator;
};

/**
 * Scheduler-facing accelerator class. This is *our* annotation, not an upstream
 * field (`gpu_type` is a proven negative: 0 hits across 56 chunks, INV-05 §1.8).
 * It exists so placement/admission can be decided without a display name.
 */
export type HpcAccelerator = "gpu" | "cpu" | "either";

const T = (
  id: string,
  displayName: string,
  category: HpcToolCategory,
  availability: HpcToolAvailability,
  accelerator: HpcAccelerator,
): HpcTool => ({ id, displayName, category, availability, isHpcAccelerated: true, toolType: "hpc", accelerator });

/**
 * The 68 rows, grouped in upstream category order. Order inside a category is
 * the upstream order so a diff against a future capture is readable.
 */
export const HPC_TOOL_CATALOG: readonly HpcTool[] = Object.freeze([
  // Image Analysis [3]
  T("virtues-sp31", "VirTues sp31", "Image Analysis", "dev_and_prod", "gpu"),
  T("gigapath-flash", "GigaPath-Flash", "Image Analysis", "dev_and_prod", "gpu"),
  T("gigatime-flash", "GigaTIME-Flash", "Image Analysis", "dev_and_prod", "gpu"),

  // Structure Prediction [19]
  T("bioemu2", "BioEmu2", "Structure Prediction", "dev_and_prod", "gpu"),
  T("alphafold-v2", "AlphaFold", "Structure Prediction", "ga", "gpu"),
  T("boltz-2", "Boltz-2", "Structure Prediction", "ga", "gpu"),
  T("boltzgen", "BoltzGen", "Structure Prediction", "ga", "gpu"),
  T("chai-1", "Chai-1", "Structure Prediction", "ga", "gpu"),
  T("immunebuilder", "ImmuneBuilder", "Structure Prediction", "ga", "gpu"),
  T("rfantibody", "RFAntibody", "Structure Prediction", "ga", "gpu"),
  T("rfdiffusion", "RFDiffusion", "Structure Prediction", "ga", "gpu"),
  T("proteinmpnn", "ProteinMPNN", "Structure Prediction", "ga", "gpu"),
  T("thermompnn", "ThermoMPNN", "Structure Prediction", "ga", "gpu"),
  T("foldseek", "Foldseek", "Structure Prediction", "ga", "cpu"),
  T("openfold3", "OpenFold3", "Structure Prediction", "ga", "gpu"),
  T("opendde", "OpenDDE", "Structure Prediction", "ga", "gpu"),
  T("rfd4-proteina", "RFD4-Proteina", "Structure Prediction", "ga", "gpu"),
  T("freebindcraft", "FreeBindCraft", "Structure Prediction", "ga", "gpu"),
  T("opengerminal", "OpenGerminal", "Structure Prediction", "dev", "gpu"),
  T("esmc", "ESMC", "Structure Prediction", "ga", "gpu"),
  T("esmcfold2", "ESMCFold2", "Structure Prediction", "ga", "gpu"),
  T("esmcfold2-fast", "ESMCFold2-Fast", "Structure Prediction", "ga", "gpu"),

  // Drug Discovery [11]
  T("psi4", "Psi4", "Drug Discovery", "ga", "cpu"),
  T("gnina", "GNINA", "Drug Discovery", "dev", "gpu"),
  T("openfe-plan", "OpenFE Plan", "Drug Discovery", "ga", "cpu"),
  T("openfe-run", "OpenFE Run", "Drug Discovery", "ga", "gpu"),
  T("gromacs-gpu", "GROMACS (GPU)", "Drug Discovery", "ga", "gpu"),
  T("gromacs-cpu", "GROMACS (CPU)", "Drug Discovery", "ga", "cpu"),
  T("openmm-gpu", "OpenMM (GPU)", "Drug Discovery", "ga", "gpu"),
  T("openmm-cpu", "OpenMM (CPU)", "Drug Discovery", "ga", "cpu"),
  T("reinvent4", "REINVENT4", "Drug Discovery", "ga", "gpu"),
  T("retrochimera", "Syntheseus + RetroChimera", "Drug Discovery", "dev_and_prod", "gpu"),
  T("chemprop", "Chemprop", "Drug Discovery", "ga", "gpu"),

  // Assembly [11]
  T("canu", "Canu", "Assembly", "ga", "cpu"),
  T("flye", "Flye", "Assembly", "ga", "cpu"),
  T("hifiasm", "hifiasm", "Assembly", "ga", "cpu"),
  T("megahit", "MEGAHIT", "Assembly", "ga", "cpu"),
  T("nextdenovo", "NextDenovo", "Assembly", "ga", "cpu"),
  T("raven", "Raven", "Assembly", "ga", "cpu"),
  T("spades", "SPAdes", "Assembly", "ga", "cpu"),
  T("trinity", "Trinity", "Assembly", "ga", "cpu"),
  T("unicycler", "Unicycler", "Assembly", "ga", "cpu"),
  T("verkko", "Verkko", "Assembly", "ga", "cpu"),
  T("wtdbg2", "wtdbg2", "Assembly", "ga", "either"),

  // Alignment [4]
  T("minimap2", "minimap2", "Alignment", "ga", "either"),
  T("hisat2", "HISAT2", "Alignment", "ga", "cpu"),
  T("star", "STAR", "Alignment", "ga", "cpu"),
  T("bowtie2", "bowtie2", "Alignment", "ga", "cpu"),

  // Variant Calling [7]
  T("bcftools", "BCFtools", "Variant Calling", "ga", "cpu"),
  T("freebayes", "FreeBayes", "Variant Calling", "ga", "cpu"),
  T("longshot", "Longshot", "Variant Calling", "ga", "cpu"),
  T("nanocaller", "NanoCaller", "Variant Calling", "ga", "gpu"),
  T("pepper-deepvariant", "PEPPER-DeepVariant", "Variant Calling", "ga", "gpu"),
  T("sniffles", "Sniffles", "Variant Calling", "ga", "cpu"),
  T("strelka2", "Strelka2", "Variant Calling", "ga", "cpu"),

  // Transcriptomics [3]
  T("kallisto", "Kallisto", "Transcriptomics", "ga", "cpu"),
  T("salmon", "Salmon", "Transcriptomics", "ga", "cpu"),
  T("stringtie", "StringTie", "Transcriptomics", "ga", "cpu"),

  // Annotation [5]
  T("bakta", "Bakta", "Annotation", "ga", "cpu"),
  T("checkm2", "CheckM2", "Annotation", "ga", "cpu"),
  T("prokka", "Prokka", "Annotation", "ga", "cpu"),
  T("quast", "QUAST", "Annotation", "ga", "cpu"),
  T("multiqc", "MultiQC", "Annotation", "ga", "cpu"),

  // Search [2]
  T("diamond", "DIAMOND", "Search", "ga", "cpu"),
  T("mmseqs2", "MMseqs2", "Search", "ga", "cpu"),

  // Single Cell [3]
  T("cellbender", "CellBender", "Single Cell", "ga", "gpu"),
  T("cellpose", "Cellpose", "Single Cell", "ga", "gpu"),
  T("regvelo", "RegVelo", "Single Cell", "ga", "gpu"),
]);

/** ASCII-only id rule: upstream ids are `[a-z0-9-]`. Used by the invariants test. */
export const HPC_TOOL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const BY_ID = new Map(HPC_TOOL_CATALOG.map((tool) => [tool.id, tool]));

/**
 * Spelling variants seen in task briefs and old notes. These are *input* aliases
 * only: `HPC_TOOL_CATALOG` never contains them, so a caller that stores the
 * alias is caught by the symmetric-difference test instead of drifting silently.
 */
const ID_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "openfold-3": "openfold3",
  "openfold-2": "openfold3",
  "reinvent-4": "reinvent4",
  "esmfold2": "esmcfold2",
  "esmfold2-fast": "esmcfold2-fast",
  "gigapath": "gigapath-flash",
  "gigatime": "gigatime-flash",
  "virtues": "virtues-sp31",
  "syntheseus": "retrochimera",
  "retro-chimera": "retrochimera",
  "pepper": "pepper-deepvariant",
  "pepperdv": "pepper-deepvariant",
  "openfeplan": "openfe-plan",
  "openferun": "openfe-run",
  "open-germinal": "opengerminal",
});

/**
 * Resolve user/system input to a canonical id, or null.
 *
 * Display names are deliberately NOT accepted: returning a canonical id for
 * "AlphaFold" would let two different tools collapse onto one key the day
 * upstream renames a label. Callers that only have a label must go through
 * `findHpcToolByDisplayName()` and treat ambiguity as an error.
 */
export function canonicalHpcToolId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  if (BY_ID.has(key)) return key;
  const alias = ID_ALIASES[key];
  return alias && BY_ID.has(alias) ? alias : null;
}

export function getHpcTool(raw: unknown): HpcTool | undefined {
  const id = canonicalHpcToolId(raw);
  return id ? BY_ID.get(id) : undefined;
}

export function isCanonicalHpcToolId(raw: unknown): boolean {
  return typeof raw === "string" && BY_ID.has(raw);
}

/**
 * Label lookup for imports of user-facing text. Returns every canonical id that
 * carries the label so a caller can refuse an ambiguous match instead of picking
 * one (e.g. "GROMACS" once matched both `gromacs-gpu` and `gromacs-cpu`).
 */
export function findHpcToolsByDisplayName(label: string): HpcTool[] {
  const needle = label.trim().toLowerCase();
  if (!needle) return [];
  return HPC_TOOL_CATALOG.filter((tool) => tool.displayName.toLowerCase() === needle);
}

/** `{ [category]: HpcTool[] }`, upstream category order preserved. */
export function hpcToolsByCategory(): Record<HpcToolCategory, HpcTool[]> {
  const out = Object.fromEntries(HPC_TOOL_CATEGORIES.map((c) => [c, [] as HpcTool[]])) as Record<
    HpcToolCategory,
    HpcTool[]
  >;
  for (const tool of HPC_TOOL_CATALOG) out[tool.category].push(tool);
  return out;
}

export function hpcCatalogCounts(): {
  total: number;
  byAvailability: Record<HpcToolAvailability, number>;
  byCategory: Record<HpcToolCategory, number>;
} {
  const byAvailability: Record<HpcToolAvailability, number> = { ga: 0, dev: 0, dev_and_prod: 0 };
  const byCategory = Object.fromEntries(HPC_TOOL_CATEGORIES.map((c) => [c, 0])) as Record<
    HpcToolCategory,
    number
  >;
  for (const tool of HPC_TOOL_CATALOG) {
    byAvailability[tool.availability] += 1;
    byCategory[tool.category] += 1;
  }
  return { total: HPC_TOOL_CATALOG.length, byAvailability, byCategory };
}

/**
 * Which availability tiers a caller may see.
 *
 * `dev` tools are dev-only: INV-05 §3.4 leaves open whether they are actually
 * submittable in a production tenant, so we keep the upstream gate (they are
 * `availability:"dev"`) instead of inventing reachability.
 */
export type HpcToolReachability = {
  /** `production` hides `dev`; anything else shows everything. */
  environment: "production" | "development";
  /** Account-level `gpu_access`. GPU-only tools are hidden without it. */
  gpuAccess: boolean;
};

export function resolveHpcEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): HpcToolReachability["environment"] {
  return (env.NODE_ENV || "").trim() === "production" ? "production" : "development";
}

export function isHpcToolReachable(tool: HpcTool, reach: HpcToolReachability): boolean {
  if (tool.availability === "dev" && reach.environment === "production") return false;
  if (tool.accelerator === "gpu" && !reach.gpuAccess) return false;
  return true;
}

export function reachableHpcTools(reach: HpcToolReachability): HpcTool[] {
  return HPC_TOOL_CATALOG.filter((tool) => isHpcToolReachable(tool, reach));
}

export type HpcToolAccessDenialCode =
  | "unknown_hpc_tool_id"
  | "hpc_tool_dev_only"
  | "gpu_access_denied";

export type HpcToolAccessResult =
  | { ok: true; tool: HpcTool }
  | {
      ok: false;
      code: HpcToolAccessDenialCode;
      httpStatus: 400 | 403;
      message: string;
      hint: string;
      tool?: HpcTool;
    };

/**
 * Authoritative access check for a requested `hpcToolId` (resolving input aliases
 * such as `open-germinal` -> `opengerminal`). Enforces:
 *   1. Canonical catalog membership (400 on unknown tool)
 *   2. `dev` availability gate in production (403 `hpc_tool_dev_only`)
 *   3. `gpu` accelerator gate when `gpuAccess` is false (403 `gpu_access_denied`)
 *
 * GA tools (`gromacs-gpu`, `gromacs-cpu`, etc.) pass the availability gate in
 * production without any dev flag; `gromacs-cpu` also requires no GPU entitlement.
 */
export function checkHpcToolAccess(
  rawToolId: unknown,
  reach: HpcToolReachability,
): HpcToolAccessResult {
  const tool = getHpcTool(rawToolId);
  if (!tool) {
    return {
      ok: false,
      code: "unknown_hpc_tool_id",
      httpStatus: 400,
      message: `未知的 HPC 工具 ID：${String(rawToolId ?? "")}`,
      hint: "请使用规范的 hpcToolId（如 gromacs-gpu、gromacs-cpu、gnina、opengerminal）。",
    };
  }
  if (tool.availability === "dev" && reach.environment === "production") {
    return {
      ok: false,
      code: "hpc_tool_dev_only",
      httpStatus: 403,
      message: `工具 ${tool.displayName}（${tool.id}）仅在开发环境（dev）开放，生产环境不可提交`,
      hint: "该工具处于 dev 阶段；生产环境请使用 GA 工具（例如 gromacs-gpu、gromacs-cpu）。",
      tool,
    };
  }
  if (tool.accelerator === "gpu" && !reach.gpuAccess) {
    return {
      ok: false,
      code: "gpu_access_denied",
      httpStatus: 403,
      message: `工具 ${tool.displayName}（${tool.id}）需要 GPU 权限，当前账号未开通 gpu_access`,
      hint: "hpc-limits 的 gpu_access 为 false；开通后即可提交，或改用 CPU 版本工具（如 gromacs-cpu）。",
      tool,
    };
  }
  return { ok: true, tool };
}

/**
 * Filter reachable HPC tools by optional `category` and search query `q`.
 * Resolves input aliases (e.g. `open-germinal` -> `opengerminal`) while strictly
 * respecting the caller's reachability envelope (dev + gpu_access).
 */
export function searchReachableHpcTools(
  reach: HpcToolReachability,
  filter: { category?: string | null; q?: string | null } = {},
): HpcTool[] {
  let tools = reachableHpcTools(reach);
  const category = (filter.category ?? "").trim().toLowerCase();
  const q = (filter.q ?? "").trim().toLowerCase();
  if (category) {
    tools = tools.filter((tool) => tool.category.toLowerCase() === category);
  }
  if (q) {
    const canonical = canonicalHpcToolId(q);
    tools = tools.filter(
      (tool) =>
        (canonical !== null && tool.id === canonical) ||
        tool.id.toLowerCase().includes(q) ||
        tool.displayName.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q),
    );
  }
  return tools;
}

/**
 * Seed prompt for the "pick a tool → generate a seed prompt → enter the
 * conversation" flow. INV-05 §4.2: upstream has **no** job-submission form and no
 * `tool_id`/`input_files`/`params` request body anywhere in the 56 chunks, and
 * §1.8 shows JSON-Schema form rendering is a proven negative (`rjsf`/`Ajv`/
 * `ui:widget` = 0). Parameters are collected by the model in conversation, so the
 * only thing we generate is the opening message.
 */
export function hpcToolSeedPrompt(
  rawToolId: unknown,
  options: { subject?: string; goal?: string; inputs?: string[] } = {},
): string {
  const tool = getHpcTool(rawToolId);
  if (!tool) throw new Error(`unknown_hpc_tool_id:${String(rawToolId)}`);
  const lines = [
    `请用 ${tool.displayName}（tool id: ${tool.id}，类别 ${tool.category}）完成下面这项计算。`,
  ];
  if (options.subject) lines.push(`研究对象：${options.subject}`);
  if (options.goal) lines.push(`目标：${options.goal}`);
  if (options.inputs?.length) {
    lines.push(`已有输入文件：${options.inputs.join("、")}`);
  } else {
    lines.push("输入文件我先不指定，请你先列出这项计算需要哪些输入，再告诉我每一项的格式要求。");
  }
  lines.push(
    "参数请按该工具的默认推荐值先给一版，并把关键参数与理由一并说明；若某项取值会影响结论，先问我再提交。",
    "提交后请把作业 id、排队/运行状态、以及 /mnt/results/ 下的产物路径一起回报。",
  );
  return lines.join("\n");
}
