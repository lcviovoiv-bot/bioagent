import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveApproveAdapter } from "../src/lib/hpc/approve-adapter";
import { productionInProcessRefusal } from "../src/lib/hpc/prod-offhost";
import {
  ANALYSIS_PY_RUNNER_IDS,
  HOST_OFFLOAD_RUNNER_IDS,
  IN_PROCESS_PUBLIC_API_IDS,
  SIDECAR_PIPELINE_ID,
  TIANHE_FASTQ_SCRIPT_ID,
  hasTianheRunTask,
  isInProcessPublicApi,
  productionClusterBlocker,
} from "../src/lib/hpc/prod-offhost";
import { PIPELINES, getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";
import { GPU_WEIGHT_SKU_IDS } from "../src/lib/pipelines/real/gpu-weight-ids";
import { tianheRunTaskScript } from "../src/lib/genomes/reference";

const GPU = new Set<string>(GPU_WEIGHT_SKU_IDS);
const HOST = new Set<string>(HOST_OFFLOAD_RUNNER_IDS);
const ANALYSIS = new Set<string>(ANALYSIS_PY_RUNNER_IDS);

const DEMO: Record<string, [string, string][]> = {
  "physiology-v1": [
    ["data/demo/skus/physiology-v1/rhythm.tsv", "rhythm.tsv"],
    ["data/demo/skus/physiology-v1/groups.tsv", "groups.tsv"],
  ],
  "tf-motif-v1": [
    ["data/demo/skus/tf-motif-v1/sequences.fasta", "sequences.fasta"],
    ["data/demo/skus/tf-motif-v1/motifs.tsv", "motifs.tsv"],
  ],
  "crispr-edit-v1": [
    ["data/demo/skus/crispr-edit-v1/reference.fasta", "reference.fasta"],
    ["data/demo/skus/crispr-edit-v1/clones.tsv", "clones.tsv"],
  ],
  "bioengineering-v1": [
    ["data/demo/skus/crispr-edit-v1/reference.fasta", "reference.fasta"],
    ["data/demo/skus/crispr-edit-v1/clones.tsv", "clones.tsv"],
  ],
  "tcr-bcr-v1": [["data/demo/skus/tcr-bcr-v1/clones.tsv", "clones.tsv"]],
  "metagenome-v1": [["data/demo/skus/metagenome-v1/abundance.tsv", "abundance.tsv"]],
  "tumor-mut-pack-v1": [["data/demo/skus/tumor-mut-pack-v1/mutations.tsv", "mutations.tsv"]],
  "bacterial-genome-v1": [["data/demo/skus/bacterial-genome-v1/growth.tsv", "growth.tsv"]],
  "cell-free-tx-v1": [["data/demo/skus/cell-free-tx-v1/yields.tsv", "yields.tsv"]],
  "heritability-v1": [
    ["data/demo/skus/heritability-v1/sumstats.tsv", "sumstats.tsv"],
    ["data/demo/skus/heritability-v1/ldscores.tsv", "ldscores.tsv"],
  ],
  "protocols-lookup-v1": [["data/demo/skus/protocols-lookup-v1/query.txt", "query.txt"]],
  "tme-immune-v1": [["data/demo/skus/tme-immune-v1/counts.tsv", "counts.tsv"]],
  "synbio-circuit-v1": [["data/demo/skus/synbio-circuit-v1/sequences.fasta", "sequences.fasta"]],
  "lab-liquid-handler-v1": [["data/demo/skus/lab-liquid-handler-v1/protocol.py", "protocol.py"]],
  "pathology-image-v1": [["data/demo/skus/pathology-image-v1/mask.tsv", "mask.tsv"]],
  "bioimaging-seg-v1": [["data/demo/skus/bioimaging-seg-v1/image.tsv", "image.tsv"]],
  "plot-agent-v1": [["data/demo/deg.tsv", "table.tsv"]],
  "bulk-rnaseq-v1": [
    ["data/demo/counts.tsv", "counts.tsv"],
    ["data/demo/metadata.tsv", "metadata.tsv"],
  ],
  "ngs-analysis-v1": [
    ["data/demo/skus/chipseq-v1/peaks.narrowPeak", "peaks.narrowPeak"],
    ["data/demo/skus/chipseq-v1/control.narrowPeak", "control.narrowPeak"],
  ],
  "st-agent-v1": [
    ["data/demo/skus/spatial-grid/counts.tsv", "counts.tsv"],
    ["data/demo/skus/spatial-grid/coords.tsv", "coords.tsv"],
    ["data/demo/skus/spatial-grid/metadata.tsv", "metadata.tsv"],
  ],
  "spatial-agent-v1": [
    ["data/demo/skus/spatial-grid/counts.tsv", "counts.tsv"],
    ["data/demo/skus/spatial-grid/coords.tsv", "coords.tsv"],
    ["data/demo/skus/spatial-grid/metadata.tsv", "metadata.tsv"],
  ],
  "sc-cellagent-v1": [["data/demo/phase1/scrna_counts.tsv", "counts.tsv"]],
  "tooluniverse-bus-v1": [
    ["data/demo/skus/tooluniverse-bus-v1/routes.tsv", "routes.tsv"],
    ["data/demo/phase1/scrna_counts.tsv", "counts.tsv"],
  ],
  "fba-metabolic-v1": [["data/demo/skus/fba-metabolic-v1/model.sbml", "model.sbml"]],
};

function analysisRunners(): Set<string> {
  const ran = spawnSync(
    "python3",
    [
      "-c",
      "import sys; sys.path.insert(0, 'pipelines/tianhe'); import analysis; print('\\n'.join(sorted(analysis.RUNNERS)))",
    ],
    { encoding: "utf8", cwd: process.cwd() },
  );
  assert.equal(ran.status, 0, ran.stderr);
  // Python on Windows writes CRLF; a bare "\n" split would leave a "\r" on every
  // id and every membership check would miss.
  return new Set(ran.stdout.trim().split(/\r?\n/).filter(Boolean));
}

describe("Tianhe SKU matrix", () => {
  it("classifies every catalog SKU exactly once", () => {
    const seen = new Set<string>();
    for (const pipeline of PIPELINES) {
      const id = pipeline.id;
      assert.equal(seen.has(id), false, id);
      seen.add(id);
      const inProcess = isInProcessPublicApi(id);
      const gpu = GPU.has(id);
      const sidecar = id === SIDECAR_PIPELINE_ID;
      const fastq = id === TIANHE_FASTQ_SCRIPT_ID;
      const runTask = hasTianheRunTask(id);
      const flags = [inProcess, gpu, sidecar, fastq, runTask].filter(Boolean);
      assert.equal(flags.length, 1, `${id} flags=${flags.length}`);
      if (runTask) assert.ok(HOST.has(id) || ANALYSIS.has(id), id);
    }
    assert.equal(seen.size, PIPELINES.length);
    assert.equal(PIPELINES.length, 68);
  });

  it("matches analysis.py runners, including the host offload module", () => {
    const runners = analysisRunners();
    for (const id of [...ANALYSIS_PY_RUNNER_IDS, ...HOST_OFFLOAD_RUNNER_IDS, ...GPU_WEIGHT_SKU_IDS]) {
      assert.equal(runners.has(id), true, id);
    }
    assert.equal(IN_PROCESS_PUBLIC_API_IDS.length, 4);
    for (const id of IN_PROCESS_PUBLIC_API_IDS) {
      assert.equal(runners.has(id), false, id);
      assert.equal(isInProcessPublicApi(id), true, id);
    }
    assert.equal(runners.has(TIANHE_FASTQ_SCRIPT_ID), false);
    assert.equal(runners.has(SIDECAR_PIPELINE_ID), false);
    assert.equal(runners.size, ANALYSIS_PY_RUNNER_IDS.length + HOST_OFFLOAD_RUNNER_IDS.length + GPU_WEIGHT_SKU_IDS.length);
  });

  it("pins former in-process SKUs at run_task.sh on ft_test", () => {
    for (const id of ["plot-agent-v1", "bulk-rnaseq-v1", "enrichment-v1", "fba-metabolic-v1", "spatial-agent-v1"]) {
      const pin = pipelineRuntimePin(getPipeline(id));
      assert.equal(pin.script, tianheRunTaskScript(), id);
      assert.equal(pin.queue, "ft_test", id);
      assert.doesNotMatch(pin.script, /submit_rna_seq/);
    }
    const fastq = pipelineRuntimePin(getPipeline(TIANHE_FASTQ_SCRIPT_ID));
    assert.match(fastq.script, /submit_rna_seq\.yhbatch\.sh/);
    const gpu = pipelineRuntimePin(getPipeline("protein-design-v1"));
    assert.equal(gpu.queue, "local");
    assert.match(gpu.script, /run_task\.sh/);
  });

  it("sends runnable SKUs to Tianhe when the off-host policy is on", () => {
    const prevAdapter = process.env.HPC_ADAPTER;
    const prevAgent = process.env.BIOMNI_AGENT_PIPELINES;
    const prevForce = process.env.BIOMNI_FORCE_TIANHE;
    const prevNode = process.env.NODE_ENV;
    try {
      process.env.BIOMNI_FORCE_TIANHE = "1";
      process.env.HPC_ADAPTER = "tianhe-yh";
      process.env.BIOMNI_AGENT_PIPELINES = "";
      for (const id of ["enrichment-v1", "plot-agent-v1", "bulk-rnaseq-v1", "physiology-v1", "fba-metabolic-v1", "tme-immune-v1", "ngs-analysis-v1"]) {
        assert.equal(resolveApproveAdapter({ pipelineId: id, chainOrchestration: false }), "tianhe-yh", id);
      }
      assert.equal(resolveApproveAdapter({ pipelineId: TIANHE_FASTQ_SCRIPT_ID, chainOrchestration: false }), "tianhe-yh");
      assert.equal(resolveApproveAdapter({ pipelineId: SIDECAR_PIPELINE_ID, chainOrchestration: false }), "biomni");
      assert.equal(resolveApproveAdapter({ pipelineId: "bulk-rnaseq-v1", chainOrchestration: true }), "biomni");
      for (const id of IN_PROCESS_PUBLIC_API_IDS) {
        assert.equal(productionClusterBlocker(id), null, id);
        assert.equal(productionInProcessRefusal(id), null, id);
        assert.equal(resolveApproveAdapter({ pipelineId: id, chainOrchestration: false }), "local", id);
        const pin = pipelineRuntimePin(getPipeline(id));
        assert.equal(pin.queue, "local", id);
        assert.doesNotMatch(pin.script, /run_task\.sh/, id);
      }
      process.env.BIOMNI_AGENT_PIPELINES = IN_PROCESS_PUBLIC_API_IDS.join(",");
      for (const id of IN_PROCESS_PUBLIC_API_IDS) {
        assert.equal(resolveApproveAdapter({ pipelineId: id, chainOrchestration: false }), "local", id);
      }
      process.env.BIOMNI_AGENT_PIPELINES = "";
      process.env.HPC_ADAPTER = "mock";
      assert.equal(resolveApproveAdapter({ pipelineId: "literature-search-v1", chainOrchestration: false }), "mock");
      process.env.HPC_ADAPTER = "tianhe-stub";
      assert.equal(resolveApproveAdapter({ pipelineId: "literature-search-v1", chainOrchestration: false }), "tianhe-stub");
      process.env.HPC_ADAPTER = "mock";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "mock");
      process.env.HPC_ADAPTER = "hpc-agent";
      process.env.BIOMNI_AGENT_PIPELINES = "";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "hpc-agent");
      process.env.BIOMNI_AGENT_PIPELINES = "bulk-rnaseq-fastq-v1";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "tianhe-yh");
      delete process.env.BIOMNI_FORCE_TIANHE;
      process.env.NODE_ENV = "test";
      process.env.HPC_ADAPTER = "tianhe-yh";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "local");
    } finally {
      if (prevAdapter === undefined) delete process.env.HPC_ADAPTER;
      else process.env.HPC_ADAPTER = prevAdapter;
      if (prevAgent === undefined) delete process.env.BIOMNI_AGENT_PIPELINES;
      else process.env.BIOMNI_AGENT_PIPELINES = prevAgent;
      if (prevForce === undefined) delete process.env.BIOMNI_FORCE_TIANHE;
      else process.env.BIOMNI_FORCE_TIANHE = prevForce;
      if (prevNode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNode;
    }
  });

  it("refuses in-process compute for a Tianhe SKU when the policy is on", () => {
    const prev = process.env.BIOMNI_FORCE_TIANHE;
    const prevNode = process.env.NODE_ENV;
    try {
      process.env.BIOMNI_FORCE_TIANHE = "1";
      assert.match(productionInProcessRefusal("plot-agent-v1") || "", /天河/);
      for (const id of IN_PROCESS_PUBLIC_API_IDS) {
        assert.equal(productionInProcessRefusal(id), null, id);
      }
      assert.match(productionInProcessRefusal("protein-design-v1") || "", /ft_test|NVIDIA|GPU/);
      process.env.NODE_ENV = "production";
      process.env.BIOMNI_FORCE_TIANHE = "0";
      assert.match(productionInProcessRefusal("bulk-rnaseq-v1") || "", /天河/);
      assert.equal(productionInProcessRefusal("literature-search-v1"), null);
      process.env.NODE_ENV = "test";
      delete process.env.BIOMNI_FORCE_TIANHE;
      assert.equal(productionInProcessRefusal("plot-agent-v1"), null);
    } finally {
      if (prev === undefined) delete process.env.BIOMNI_FORCE_TIANHE;
      else process.env.BIOMNI_FORCE_TIANHE = prev;
      if (prevNode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNode;
    }
  });

  it("completes every added runner on its demo input", async () => {
    const script = join(process.cwd(), "pipelines/tianhe/analysis.py");
    for (const id of HOST_OFFLOAD_RUNNER_IDS) {
      const files = DEMO[id];
      assert.ok(files?.length, id);
      const workDir = await mkdtemp(join(tmpdir(), `matrix-${id}-`));
      await mkdir(join(workDir, "in"), { recursive: true });
      for (const [src, dest] of files) {
        await cp(join(process.cwd(), src), join(workDir, "in", dest));
      }
      const env = { ...process.env };
      for (const key of Object.keys(env)) {
        if (key.startsWith("ZS_")) delete env[key];
      }
      const ran = spawnSync("python3", [script, "--data-dir", workDir, "--pipeline", id], { encoding: "utf8", env });
      assert.equal(ran.status, 0, `${id}\n${ran.stdout}\n${ran.stderr}`);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.ok(report.trim().length > 0, id);
      assert.equal(/即将上线|占位结果/.test(report), false, report);
      const manifest = JSON.parse(await readFile(join(workDir, "out", "outputs.json"), "utf8")) as { outputs: unknown[] };
      assert.ok(manifest.outputs.length > 0, id);
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("records the matrix and the agent script map", async () => {
    const doc = await readFile(join(process.cwd(), "docs/tianhe-sku-matrix.md"), "utf8");
    assert.match(doc, /protein-design-v1/);
    assert.match(doc, /ft_test/);
    assert.match(doc, /PubMed/);
    assert.match(doc, /ln3/);
    assert.match(doc, /in-process exception/);
    assert.doesNotMatch(doc, /生产机也不再代为|生产环境不代为/);
    for (const id of IN_PROCESS_PUBLIC_API_IDS) {
      assert.match(doc, new RegExp(id));
    }
    const agent = await readFile(join(process.cwd(), "deploy/hpc-agent/biomni_hpc_agent.py"), "utf8");
    for (const id of ["plot-agent-v1", "fba-metabolic-v1", "bulk-rnaseq-v1", "spatial-agent-v1"]) {
      assert.match(agent, new RegExp(`"${id}"`));
    }
    for (const id of IN_PROCESS_PUBLIC_API_IDS) {
      assert.doesNotMatch(agent, new RegExp(`"${id}"`));
    }
    const sync = await readFile(join(process.cwd(), "scripts/sync-tianhe-pipelines.sh"), "utf8");
    assert.match(sync, /host_offload\.py/);
    assert.match(sync, /protocols\/index\.tsv/);
  });
});
