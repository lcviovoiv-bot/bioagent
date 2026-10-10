import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { solveBoundedSteadyState } from "../src/lib/analysis/tiny-fba";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { hasRealRunner } from "../src/lib/pipelines/real/registry";
import { isHeavyTianheRunner, isLightInProcessRunner, isServerRealRunner } from "../src/lib/pipelines/real/ids";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

const LOCAL = ["fba-metabolic-v1", "synbio-circuit-v1", "bioengineering-v1", "pathology-image-v1"] as const;
const SKIP = ["protein-design-v1", "sc-foundation-v1"] as const;

async function runDemo(id: string) {
  const workDir = await mkdtemp(join(tmpdir(), `batchj-${id}-`));
  assert.equal(await stageServerRunnerDemo(id, join(workDir, "in")), true, id);
  await executeRealRunner({ pipelineId: id, workDir });
  const out = (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

async function runFiles(id: string, files: Record<string, string>, params?: Record<string, unknown>) {
  const workDir = await mkdtemp(join(tmpdir(), `batchj-${id}-`));
  await mkdir(join(workDir, "in"), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(workDir, "in", name), text);
  }
  await executeRealRunner({ pipelineId: id, workDir, params });
  const out = (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("batch J fail-closed runners", () => {
  it("keeps the bounded checks local and leaves GPU SKUs unwired", () => {
    for (const id of LOCAL) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(hasRealRunner(id), true, id);
      assert.equal(formalUseOfSku(id), "ready", id);
    }
    for (const id of SKIP) {
      assert.equal(isServerRealRunner(id), false, id);
      assert.equal(hasRealRunner(id), false, id);
    }
    assert.equal(formalUseOfSku("sc-foundation-v1"), "needs_env");
    assert.equal(hasRealRunner("crispr-edit-v1"), true);
  });

  it("solves the tiny SBML and refuses when the LP cannot run", async () => {
    const toy = solveBoundedSteadyState([[1, -1, -1]], [0, 1, 0], [0, 0, 0], [10, 1000, 1000]);
    assert.equal(toy.status, "optimal");
    assert.equal(toy.objective, 10);
    const fba = await runDemo("fba-metabolic-v1");
    const objective = await fba.out("objective.tsv");
    assert.match(objective, /10\.000000/);
    assert.match(await fba.out("fluxes.tsv"), /R_bio\t10\.000000/);
    assert.match(await fba.out("fluxes.tsv"), /R_waste\t0\.000000/);
    assert.match(await fba.out("REPORT.md"), /不会返回占位通量|单纯形/);
    await rm(fba.workDir, { recursive: true, force: true });

    const previous = process.env.BIOGENIUS_FBA_LP;
    process.env.BIOGENIUS_FBA_LP = "0";
    try {
      await assert.rejects(() => runDemo("fba-metabolic-v1"), /BIOGENIUS_FBA_LP/);
    } finally {
      if (previous === undefined) delete process.env.BIOGENIUS_FBA_LP;
      else process.env.BIOGENIUS_FBA_LP = previous;
    }

    const model = await readFile(join(process.cwd(), "data/demo/skus/fba-metabolic-v1/model.sbml"), "utf8");
    await assert.rejects(
      () => runFiles("fba-metabolic-v1", { "model.sbml": model.replace("</model>", "<listOfRules><rateRule variable=\"A\"/></listOfRules></model>") }),
      /速率规则/,
    );
    await assert.rejects(() => runFiles("fba-metabolic-v1", { "model.sbml": model }, { mode: "perturbation" }), /扰动/);
  });

  it("counts short-sequence codons and refuses circuit simulation", async () => {
    const syn = await runDemo("synbio-circuit-v1");
    assert.match(await syn.out("sequence_stats.tsv"), /frag\t15\t0\.4667/);
    const codons = await syn.out("codons.tsv");
    assert.match(codons, /ATG\tM\t1/);
    assert.match(codons, /CCC\tP\t1/);
    assert.doesNotMatch(await syn.out("REPORT.md"), /优化后的序列|optimized sequence/);
    await rm(syn.workDir, { recursive: true, force: true });

    await assert.rejects(
      () => runFiles("synbio-circuit-v1", { "model.sbml": "<sbml></sbml>" }),
      /SBML/,
    );
    await assert.rejects(
      () => runFiles("synbio-circuit-v1", { "sequences.fasta": ">a\nATGAAATTTGGGCCC\n" }, { mode: "optimize" }),
      /密码子优化/,
    );
  });

  it("reuses crispr outcomes and refuses other bioengineering modes", async () => {
    const bio = await runDemo("bioengineering-v1");
    const crispr = await runDemo("crispr-edit-v1");
    assert.equal(await bio.out("edits.tsv"), await crispr.out("edits.tsv"));
    assert.match(await bio.out("REPORT.md"), /其他生物工程模式|拒绝/);
    await rm(bio.workDir, { recursive: true, force: true });
    await rm(crispr.workDir, { recursive: true, force: true });

    await assert.rejects(
      () =>
        runFiles("bioengineering-v1", {
          "reference.fasta": ">ref\nATGGCTAGCTAGCTAGCTAGCTAGCGAATTCGGCTAGCTAGCTAGCTAGCTAGCTAA\n",
          "clones.tsv": "id\tsequence\nc1\tATGGCTAGCTAGCTAGCTAGCTAGCGAATTCGGCTAGCTAGCTAGCTAGCTAGCTAA\n",
          "ode.tsv": "t\tv\n0\t1\n",
        }),
      /不接受 ode\.tsv/,
    );
    await assert.rejects(
      () =>
        runFiles(
          "bioengineering-v1",
          {
            "reference.fasta": ">ref\nATGGCTAGCTAGCTAGCTAGCTAGCGAATTCGGCTAGCTAGCTAGCTAGCTAGCTAA\n",
            "clones.tsv": "id\tsequence\nc1\tATGGCTAGCTAGCTAGCTAGCTAGCGAATTCGGCTAGCTAGCTAGCTAGCTAGCTAA\n",
          },
          { mode: "ode" },
        ),
      /ODE/,
    );
  });

  it("summarizes a small mask and refuses slides or weights", async () => {
    const mask = await runDemo("pathology-image-v1");
    assert.match(await mask.out("mask_stats.tsv"), /4\t4\t4\t0\.250000/);
    await rm(mask.workDir, { recursive: true, force: true });

    const regions = await runFiles("pathology-image-v1", {
      "regions.tsv": "id\tvalue\na\t1\nb\t3\n",
    });
    assert.match(await regions.out("region_stats.tsv"), /^2\t/m);
    await rm(regions.workDir, { recursive: true, force: true });

    await assert.rejects(() => runFiles("pathology-image-v1", { "slide.svs": "not-an-image" }), /SVS|不接受/);
    const wide = ["0 1 ".repeat(257).trim()];
    await assert.rejects(() => runFiles("pathology-image-v1", { "mask.tsv": wide.join("\n") + "\n" }), /256/);
  });

  it("does not add these SKUs to analysis.py", async (t) => {
    // Windows has no mktemp, and "python3" may be a Store stub; probe a real interpreter.
    let bin: string | null = null;
    for (const candidate of ["python3", "python"]) {
      const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" });
      if (!probe.error && probe.status === 0) bin = candidate;
      if (bin) break;
    }
    if (!bin) {
      t.skip("no working python3/python on this machine; the analysis.py refusal is exercised where an interpreter exists");
      return;
    }
    for (const id of LOCAL) {
      const workDir = await mkdtemp(join(tmpdir(), "batchj-analysis-"));
      const ran = spawnSync(bin, [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", workDir, "--pipeline", id], {
        encoding: "utf8",
      });
      assert.notEqual(ran.status, 0, id);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /没有天河分析脚本/, id);
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("surfaces user errors as RunnerUserError", async () => {
    await assert.rejects(() => runFiles("fba-metabolic-v1", { "notes.txt": "hello" }), (error: unknown) => {
      assert.ok(error instanceof RunnerUserError);
      return true;
    });
  });
});
