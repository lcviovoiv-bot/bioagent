import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { tianheRunTaskScript } from "../src/lib/genomes/reference";
import { buildYhbatchSpec } from "../src/lib/hpc/tianhe";
import { getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";
import { formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { heavyInProcessRefusal } from "../src/lib/pipelines/real/budget";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import {
  HEAVY_TIANHE_IDS,
  LIGHT_INPROCESS_IDS,
  isHeavyTianheRunner,
  isLightInProcessRunner,
} from "../src/lib/pipelines/real/ids";

const HEAVY_ARTIFACTS: { id: string; file: string; needle: RegExp }[] = [
  { id: "scrna-seq-v1", file: "markers.tsv", needle: /CD3D|MS4A1|LYZ/ },
  { id: "proteomics-v1", file: "protein_deg.tsv", needle: /TP53/ },
  { id: "trajectory-v1", file: "pseudotime.tsv", needle: /T_cell_01/ },
  { id: "cell-comm-v1", file: "lr_scores.tsv", needle: /IFNG/ },
  { id: "flow-cyto-v1", file: "clusters.tsv", needle: /CD3/ },
  { id: "multiomics-grn-v1", file: "modules.tsv", needle: /CDK1/ },
  { id: "bulk-bridge-v1", file: "fractions.tsv", needle: /T_cell/ },
  { id: "sc-annotation-v1", file: "labels.tsv", needle: /T_cell/ },
  { id: "sc-batch-v1", file: "batch_effect.tsv", needle: /G1/ },
  { id: "spatial-tx-v1", file: "spatial_genes.tsv", needle: /GRADIENT/ },
  { id: "spatial-neighbors-v1", file: "edges.tsv", needle: /knn|s00/ },
  { id: "spatial-stats-v1", file: "spatial_autocorr.tsv", needle: /GRADIENT/ },
  { id: "spatial-domains-v1", file: "domains.tsv", needle: /domain/ },
  { id: "spatial-comm-v1", file: "spatial_lr.tsv", needle: /IFNG/ },
  { id: "perturb-seq-v1", file: "perturb_deg.tsv", needle: /MYC/ },
  { id: "spatial-deconv-v1", file: "fractions.tsv", needle: /spot_T/ },
  { id: "cancer-cnv-v1", file: "focal.tsv", needle: /chr17/ },
  { id: "enhancer-gene-v1", file: "links.tsv", needle: /TP53_enh/ },
  { id: "chromatin-state-v1", file: "states.tsv", needle: /chr17\t7660000\t7662000\tPromoter/ },
  { id: "longread-v1", file: "alignment_summary.tsv", needle: /readA/ },
  { id: "gwas-v1", file: "hits.tsv", needle: /rs1/ },
  { id: "wgs-v1", file: "variant_qc.tsv", needle: /wgs\t5\t4\t1\t0\t4\t2\t2\t1\.0000\tNA\tNA/ },
  { id: "wes-v1", file: "variant_qc.tsv", needle: /wes\t5\t4\t1\t0\t4\t2\t2\t1\.0000\t2\t0\.4000/ },
];

function scriptArgs(argv: string[], script: string): string[] {
  const at = argv.indexOf(script);
  assert.ok(at > 0, script);
  return argv.slice(at + 1);
}

describe("stage1 confirm → yhbatch → retrieve", () => {
  it("pins every heavy SKU to ft_test and run_task.sh, and keeps light SKUs off the cluster", () => {
    for (const id of HEAVY_TIANHE_IDS) {
      const pin = pipelineRuntimePin(getPipeline(id));
      assert.equal(pin.queue, "ft_test", id);
      assert.equal(pin.script, tianheRunTaskScript(), id);
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(getPipeline(id).requiresTianhe, "tianhe", id);
      const spec = buildYhbatchSpec({
        jobId: "job_stage1",
        pipelineId: id,
        cpus: 4,
        memMb: 8192,
        timeSec: 600,
        workDir: "/tmp/x",
        params: {},
        userId: "user-demo",
      });
      const args = scriptArgs(spec.argv, spec.script);
      assert.equal(args[0], "job_stage1", id);
      assert.equal(args[1], "user-demo", id);
      assert.equal(args[6], spec.scratch, id);
      assert.equal(spec.queue, "ft_test", id);
      assert.match(heavyInProcessRefusal(id, { NODE_ENV: "production" }) || "", /1\.9 GB/, id);
    }
    for (const id of LIGHT_INPROCESS_IDS) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(getPipeline(id).requiresTianhe, "local", id);
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(heavyInProcessRefusal(id, { NODE_ENV: "production" }), null, id);
    }
  });

  it("run_task.sh on the staged demo writes non-empty artifacts for every heavy SKU", async () => {
    const script = join(process.cwd(), "pipelines/tianhe/run_task.sh");
    const body = await readFile(script, "utf8");
    assert.match(body, /ZS_SCRATCH_ROOT:-\/scratch\/zhisheng/);
    for (const item of HEAVY_ARTIFACTS) {
      const workDir = await mkdtemp(join(tmpdir(), `stage1-${item.id}-`));
      try {
        const staged = await stageServerRunnerDemo(item.id, join(workDir, "in"));
        assert.equal(staged, true, item.id);
        await writeGenomeBundle(
          workDir,
          { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" },
          item.id,
        );
        const env = { ...process.env };
        for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) {
          delete env[key];
        }
        const ran = spawnSync(
          "bash",
          [script, "job_e2e", "user_e2e", "1", "512", "00:05:00", "ft_test", workDir, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
          { encoding: "utf8", env },
        );
        assert.equal(ran.status, 0, `${item.id}\n${ran.stdout}\n${ran.stderr}`);
        const artifact = await readFile(join(workDir, "out", item.file), "utf8");
        assert.match(artifact, item.needle, item.id);
        assert.ok(artifact.trim().length > 20, item.id);
        const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
        assert.equal(/即将上线|占位结果/.test(report), false, item.id);
        const index = JSON.parse(await readFile(join(workDir, "out", "outputs.json"), "utf8")) as {
          pipelineId: string;
          outputs: { path: string }[];
        };
        assert.equal(index.pipelineId, item.id);
        assert.ok(index.outputs.some((row) => row.path === item.file), item.id);
        for (const name of ["REPORT.md", "task.log", "outputs.json", "MANIFEST.tsv"]) {
          const info = await stat(join(workDir, "out", name));
          assert.ok(info.size > 0, `${item.id} ${name}`);
        }
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }
  });
});
