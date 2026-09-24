/**
 * Nextflow execution engine — standard nf-core workflows plus generated DSL2.
 *
 * Why this module exists
 * ──────────────────────
 * BioGenius historically emitted its own shell scripts and drove them with a
 * self-built plan→confirm→execute→debug→check state machine. That works, but it
 * is not reproducible outside our runner and it cannot reuse the nf-core
 * ecosystem. This module adds a standard engine underneath the existing flow:
 *
 *   • A **standard workflow** (nf-core) is used whenever the user did not ask
 *     to customise the analysis — this is the default path, and it is what makes
 *     results comparable to the published community pipelines.
 *   • A **generated DSL2 workflow** is emitted when the user *does* supply
 *     custom steps, so their edits stay first-class and are still executed by a
 *     real workflow engine (checkpoints, resume, per-process resources).
 *   • Anything that matches neither falls back to the existing shell adapter,
 *     so no pipeline loses functionality.
 *
 * The cluster target is **Tianhe (yhbatch) only** — see `renderNextflowConfig`.
 * Nextflow runs inside the allocated job and therefore uses the `local`
 * executor: each Nextflow process becomes a task inside our allocation rather
 * than a second, nested scheduler submission (which would deadlock against
 * queue policy).
 */

export type WorkflowEngine = "standard-nfcore" | "generated" | "shell";

export type NfCoreWorkflow = {
  /** nf-core pipeline name, without the org prefix. */
  name: string;
  /** Community pipelines move fast — pin the revision for reproducibility. */
  revision: string;
  title: string;
  /** Keywords used to match a BioGenius pipelineId to this workflow. */
  matches: string[];
  /** nf-core expects a samplesheet CSV for most sequencing pipelines. */
  input: "samplesheet" | "matrix" | "none";
  /** Param names surfaced to users; everything else stays at nf-core defaults. */
  commonParams: string[];
};

/**
 * Registry of community workflows we default to. Pinned revisions keep a plan
 * submitted today reproducible next year; bumping them is a deliberate act.
 */
export const NFCORE_WORKFLOWS: NfCoreWorkflow[] = [
  {
    name: "rnaseq",
    revision: "3.14.0",
    title: "Bulk RNA-Seq (STAR/RSEM or Salmon)",
    matches: ["rnaseq", "rna-seq", "bulk_rna", "bulkrna", "bulk-rnaseq"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "genome", "aligner", "pseudo_aligner", "skip_trimming"],
  },
  {
    name: "scrnaseq",
    revision: "2.7.1",
    title: "Single-cell RNA-Seq (Cell Ranger / STARsolo / Kallisto)",
    matches: ["scrna", "sc-rna", "singlecell", "single_cell", "10x"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "aligner", "skip_emptydrops"],
  },
  {
    // Listed before chipseq: a pipeline id such as "chip-atac-v1" contains both
    // keywords, and the more specific assay must win.
    name: "atacseq",
    revision: "2.1.0",
    title: "ATAC-Seq",
    matches: ["atac", "atacseq"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "genome"],
  },
  {
    name: "chipseq",
    revision: "2.0.0",
    title: "ChIP-Seq peak calling",
    matches: ["chip", "chipseq", "chip-seq"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "genome", "peakcaller"],
  },
  {
    name: "methylseq",
    revision: "2.6.0",
    title: "Bisulfite / methylation sequencing",
    matches: ["methyl", "bisulfite", "wgbs", "rrbs"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "genome", "aligner"],
  },
  {
    name: "sarek",
    revision: "3.4.0",
    title: "Germline / somatic variant calling (WGS / WES)",
    matches: ["sarek", "wgs", "wes", "variant", "germline", "somatic"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "genome", "tools"],
  },
  {
    name: "rnavar",
    revision: "1.1.0",
    title: "RNA variant calling",
    matches: ["rnavar", "rna-variant"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "genome"],
  },
  {
    name: "ampliseq",
    revision: "2.9.0",
    title: "16S / ITS amplicon sequencing",
    matches: ["ampliseq", "16s", "its", "amplicon"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "FW_primer", "RV_primer"],
  },
  {
    name: "mag",
    revision: "3.3.0",
    title: "Metagenome assembly and binning",
    matches: ["mag", "metagenome", "binning"],
    input: "samplesheet",
    commonParams: ["input", "outdir", "binner"],
  },
  {
    name: "fetchngs",
    revision: "1.12.0",
    title: "Fetch public sequencing data from SRA/ENA",
    matches: ["fetchngs", "sra", "ena", "geo-download"],
    input: "none",
    commonParams: ["input", "outdir"],
  },
];

/** Loose keyword match — pipeline ids vary in style, so match on substrings. */
export function matchStandardWorkflow(pipelineId: string): NfCoreWorkflow | null {
  const needle = pipelineId.toLowerCase();
  for (const workflow of NFCORE_WORKFLOWS) {
    if (workflow.matches.some((token) => needle.includes(token))) return workflow;
  }
  return null;
}

export type EngineDecision = {
  engine: WorkflowEngine;
  /** Populated only for the standard-nfcore engine. */
  workflow: NfCoreWorkflow | null;
  reason: string;
};

/**
 * Decide how a given submission should be executed.
 *
 * Default rule: if the user did not ask for a customised workflow and a
 * community standard exists, prefer the standard. A user customisation always
 * wins — silently "helpfully" swapping their edits for nf-core defaults would
 * be a surprising change of semantics.
 */
export function selectWorkflowEngine(input: {
  pipelineId: string;
  wantsCustomWorkflow?: boolean;
  customSteps?: number;
}): EngineDecision {
  const wantsCustom = input.wantsCustomWorkflow === true || (input.customSteps ?? 0) > 0;
  const workflow = matchStandardWorkflow(input.pipelineId);

  if (wantsCustom) {
    return {
      engine: "generated",
      workflow: null,
      reason: "用户自定义了分析步骤，生成 Nextflow DSL2 工作流以保留其改动",
    };
  }
  if (workflow) {
    return {
      engine: "standard-nfcore",
      workflow,
      reason: `未指定自定义流程，默认采用 nf-core/${workflow.name} 标准工作流（r${workflow.revision}）`,
    };
  }
  return {
    engine: "shell",
    workflow: null,
    reason: "无匹配的标准工作流，沿用原有 shell 适配器",
  };
}

/** Render the nf-core samplesheet required by most sequencing pipelines. */
export function renderSamplesheet(rows: Record<string, string | number>[]): string {
  if (!rows.length) return "";
  const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const escape = (value: string | number | undefined) => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => escape(row[header])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Cluster config for Tianhe. `scratch` keeps Nextflow's intermediate work
 * directory off the shared home quota, and `-resume` becomes meaningful because
 * the work directories persist between submissions.
 */
export function renderNextflowConfig(opts: { workDir: string; cpus?: number; memMb?: number }): string {
  const cpus = Math.max(1, opts.cpus ?? 1);
  const memMb = Math.max(512, opts.memMb ?? 4096);
  return [
    "// Generated by BioGenius — Tianhe (yhbatch) target.",
    "singularity {",
    "    enabled    = true",
    "    autoMounts = true",
    "}",
    "process {",
    `    executor = 'local'`,
    `    cpus     = ${cpus}`,
    `    memory   = ${Math.round(memMb)}.MB`,
    "}",
    "workflow.onComplete {",
    "    println \"Workflow finished: $workflow.success\"",
    "}",
    "params {",
    "    // populated by the generated params.yaml",
    "}",
    "// Uncomment to route diagnostics to Seqera Platform:",
    "//NXF_VER=23.10.1",
    `// work directory: ${opts.workDir}`,
    "",
  ].join("\n");
}

/** Emit a DSL2 workflow from user-authored steps (the custom-workflow path). */
export function renderGeneratedWorkflow(
  steps: { name: string; command: string; cpus?: number; memMb?: number; container?: string }[],
): string {
  const processes = steps.map((step, index) => {
    const processName = `STEP_${index + 1}_${step.name.replace(/[^a-zA-Z0-9_]/g, "_").toUpperCase()}`;
    const resources = [
      `    cpus   = ${Math.max(1, step.cpus ?? 1)}`,
      `    memory = ${Math.max(512, step.memMb ?? 2048)}.MB`,
    ];
    if (step.container) resources.push(`    container = '${step.container.replace(/'/g, "\\'")}'`);
    return [
      `process ${processName} {`,
      ...resources,
      `    publishDir "\${params.outdir}/${step.name}", mode: 'copy'`,
      "",
      "    input:",
      "    path prev",
      "",
      "    output:",
      "    path '.'",
      "",
      "    script:",
      '    """',
      step.command.trim(),
      '    """',
      "}",
    ].join("\n");
  });

  const processNames = steps.map(
    (step, index) => `STEP_${index + 1}_${step.name.replace(/[^a-zA-Z0-9_]/g, "_").toUpperCase()}`,
  );

  // Each step consumes the previous step's output channel.
  const call = processNames
    .map((name, index) => {
      const upstream = index === 0 ? "Channel.fromPath(params.input)" : `${processNames[index - 1]}_out`;
      return index === processNames.length - 1
        ? `${name}(${upstream})`
        : `${name}_out = ${name}(${upstream})`;
    })
    .join("\n");

  return [
    "#!/usr/bin/env nextflow",
    "nextflow.enable.dsl = 2",
    "",
    "// Generated by BioGenius — preserves the user's customised steps.",
    "params.outdir = './results'",
    "params.input  = './in'",
    "",
    processes.join("\n\n"),
    "",
    "workflow {",
    call,
    "}",
    "",
  ].join("\n");
}

/** Build the `nextflow run ...` invocation. Returned as argv pieces (no shell). */
export function nextflowRunCommand(input: {
  pipeline: string;
  revision?: string;
  paramsFile?: string;
  configFile?: string;
  workDir?: string;
  profile?: string;
  resume?: boolean;
}): string[] {
  const argv = ["run", `nf-core/${input.pipeline}`];
  if (input.revision) argv.push("-r", input.revision);
  argv.push("-profile", input.profile || "singularity");
  if (input.paramsFile) argv.push("-params-file", input.paramsFile);
  if (input.configFile) argv.push("-c", input.configFile);
  if (input.workDir) argv.push("-work-dir", input.workDir);
  if (input.resume) argv.push("-resume");
  argv.push("-ansi-log", "false");
  return argv;
}

/** True when the standard engine should be preferred by default for this plan. */
export function defaultEngineFor(pipelineId: string): EngineDecision {
  return selectWorkflowEngine({ pipelineId });
}
