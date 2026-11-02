import test from "node:test";
import assert from "node:assert/strict";
import {
  NFCORE_WORKFLOWS,
  matchStandardWorkflow,
  nextflowRunCommand,
  renderGeneratedWorkflow,
  renderNextflowConfig,
  renderSamplesheet,
  selectWorkflowEngine,
} from "../src/lib/pipelines/nextflow";

test("standard workflows are pinned to a revision", () => {
  assert.ok(NFCORE_WORKFLOWS.length >= 8);
  for (const spec of NFCORE_WORKFLOWS) {
    assert.match(spec.revision, /^\d+\.\d+\.\d+$/, `${spec.name} must carry a pinned revision`);
    assert.ok(spec.matches.length > 0);
  }
});

test("matchStandardWorkflow maps pipeline ids onto nf-core workflows", () => {
  assert.equal(matchStandardWorkflow("bulk-rnaseq-v1")?.name, "rnaseq");
  assert.equal(matchStandardWorkflow("scrna-clustering-v1")?.name, "scrnaseq");
  assert.equal(matchStandardWorkflow("chip-atac-v1")?.name, "atacseq");
  assert.equal(matchStandardWorkflow("wgs-germline-v1")?.name, "sarek");
  assert.equal(matchStandardWorkflow("plot-agent-v1"), null);
});

test("default path uses the standard workflow when nothing is customised", () => {
  const decision = selectWorkflowEngine({ pipelineId: "bulk-rnaseq-v1" });
  assert.equal(decision.engine, "standard-nfcore");
  assert.equal(decision.workflow?.name, "rnaseq");
  assert.match(decision.reason, /默认|nf-core/);
});

test("a user customisation wins over the standard workflow", () => {
  const byFlag = selectWorkflowEngine({ pipelineId: "bulk-rnaseq-v1", wantsCustomWorkflow: true });
  assert.equal(byFlag.engine, "generated");
  assert.equal(byFlag.workflow, null);

  const bySteps = selectWorkflowEngine({ pipelineId: "bulk-rnaseq-v1", customSteps: 3 });
  assert.equal(bySteps.engine, "generated");
});

test("unknown pipelines fall back to the existing shell adapter", () => {
  const decision = selectWorkflowEngine({ pipelineId: "plot-agent-v1" });
  assert.equal(decision.engine, "shell");
  assert.equal(decision.workflow, null);
});

test("samplesheet is CSV-escaped", () => {
  const csv = renderSamplesheet([
    { sample: "SRR1", fastq_1: "/data/a.fastq.gz", strandedness: "auto" },
    { sample: "sample,with,commas", fastq_1: '/data/"quoted".fastq.gz' },
  ]);
  const [header, ...rows] = csv.trim().split("\n");
  assert.equal(header, "sample,fastq_1,strandedness");
  assert.equal(rows.length, 2);
  assert.equal(rows[1].startsWith('"sample,with,commas"'), true);
  assert.match(rows[1], /""quoted""/);
});

test("cluster config targets Tianhe without nesting a second scheduler", () => {
  const config = renderNextflowConfig({ workDir: "/scratch/work", cpus: 8, memMb: 32768 });
  assert.match(config, /executor = 'local'/);
  assert.match(config, /singularity \{/);
  assert.match(config, /cpus\s+= 8/);
  assert.match(config, /memory\s+= 32768\.MB/);
  assert.match(config, /scratch\/work/);
});

test("generated DSL2 keeps every custom step as its own process", () => {
  const script = renderGeneratedWorkflow([
    { name: "qc", command: "fastqc in/*.fastq.gz", cpus: 2, memMb: 4096 },
    { name: "align", command: "star --runThreadN 8", cpus: 8, memMb: 32768 },
  ]);
  assert.match(script, /nextflow\.enable\.dsl = 2/);
  assert.match(script, /process STEP_1_QC \{/);
  assert.match(script, /process STEP_2_ALIGN \{/);
  assert.match(script, /cpus   = 8/);
  assert.match(script, /star --runThreadN 8/);
  // Steps must be chained: step 2 consumes step 1's output channel.
  assert.match(script, /STEP_1_QC_out = STEP_1_QC\(Channel\.fromPath\(params\.input\)\)/);
  assert.match(script, /STEP_2_ALIGN\(STEP_1_QC_out\)/);
});

test("run command is built as argv, never as a shell string", () => {
  const argv = nextflowRunCommand({
    pipeline: "rnaseq",
    revision: "3.14.0",
    paramsFile: "params.yaml",
    workDir: "/scratch/work",
    resume: true,
  });
  assert.deepEqual(argv.slice(0, 4), ["run", "nf-core/rnaseq", "-r", "3.14.0"]);
  assert.equal(argv.includes("-resume"), true);
  assert.equal(argv.includes("params.yaml"), true);
  assert.equal(argv.includes("/scratch/work"), true);
  // A single joined string would allow shell injection; argv must stay separate.
  assert.equal(typeof argv, "object");
});

test("Nextflow resume is opt-in and is not implied by a retained work directory", () => {
  const input = { pipeline: "rnaseq", workDir: "/scratch/previous-work" };
  assert.equal(nextflowRunCommand(input).includes("-resume"), false);
  assert.equal(nextflowRunCommand({ ...input, resume: false }).includes("-resume"), false);
  assert.equal(nextflowRunCommand({ ...input, resume: true }).filter((arg) => arg === "-resume").length, 1);
});
