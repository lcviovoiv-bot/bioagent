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

const LOCAL = ["fba-metabolic-v1", "synbio-circuit-v1", "bioengineering-v1", "lab-liquid-handler-v1", "pathology-image-v1"] as const;
const SKIP = ["protein-design-v1", "sc-foundation-v1"] as const;

/**
 * Interpreter for the Tianhe scratch probe. CI installs one via setup-python;
 * a bare Windows box may only have the Microsoft Store redirector named
 * `python`, which fails immediately, so probe before trusting a candidate.
 */
function resolvePython(): string | null {
  const explicit = process.env.BIOGENIUS_TEST_PYTHON?.trim();
  const candidates = explicit
    ? [explicit]
    : process.platform === "win32"
      ? ["python", "python3"]
      : ["python3", "python"];
  for (const candidate of candidates) {
    if (hasCommand(candidate)) return candidate;
  }
  return null;
}

function hasCommand(command: string): boolean {
  const probe = spawnSync(command, ["-c", "pass"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
}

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
  it("keeps the bounded checks local and leaves GPU SKUs on needs_env", () => {
    for (const id of LOCAL) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(hasRealRunner(id), true, id);
      assert.equal(formalUseOfSku(id), "ready", id);
    }
    for (const id of SKIP) {
      assert.equal(isServerRealRunner(id), false, id);
      assert.equal(hasRealRunner(id), true, id);
      assert.equal(formalUseOfSku(id), "needs_env", id);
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

  it("validates liquid-handler syntax and never treats hardware as executed", async (t) => {
    // The runner declares python3 as a required dependency and fails closed
    // without it, so on a box that only has `python` this asserts the refusal
    // rather than the SKU's behaviour.
    if (!hasCommand("python3")) {
      t.skip("python3 not on PATH; the liquid-handler runner requires it");
      return;
    }
    const ok = await runDemo("lab-liquid-handler-v1");
    const syntax = await ok.out("syntax.tsv");
    assert.match(syntax, /syntax\tok/);
    assert.match(syntax, /executed\tno/);
    assert.match(syntax, /hardware\tnone/);
    await rm(ok.workDir, { recursive: true, force: true });

    const hardware = await runFiles("lab-liquid-handler-v1", {
      "protocol.py": "def go():\n    lh.aspirate(10)\n",
    });
    assert.match(await hardware.out("syntax.tsv"), /executed\tno/);
    assert.match(await hardware.out("syntax.tsv"), /aspirate/);
    await rm(hardware.workDir, { recursive: true, force: true });

    const nested = await runFiles("lab-liquid-handler-v1", {
      "protocol.py": "def go(lh):\n    lh.deck.arm.pick_up_tip()\n    lh.get_pipette().dispense(5)\n    robot_home()\n",
    });
    const nestedSyntax = await nested.out("syntax.tsv");
    assert.match(nestedSyntax, /lh\.deck\.arm\.pick_up_tip/);
    assert.match(nestedSyntax, /dispense/);
    assert.match(nestedSyntax, /robot_home/);
    await rm(nested.workDir, { recursive: true, force: true });

    await assert.rejects(() => runFiles("lab-liquid-handler-v1", { "protocol.py": "def go(\n" }), /语法无效/);
    await assert.rejects(() => runFiles("lab-liquid-handler-v1", { "protocol.py": "def go():\n    return 1\n" }, { execute: "true" }), /不会执行/);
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

  it("refuses these SKUs on an empty Tianhe scratch instead of a placeholder", async (t) => {
    // The scratch dir and cleanup used to shell out to `mktemp -d` / `rm -rf`,
    // which do not exist on Windows: spawnSync returned stdout=null and the
    // test died on `.trim()` before checking a single SKU. Use the same fs API
    // the rest of this file already uses.
    const python = resolvePython();
    if (!python) {
      t.skip("no python interpreter on PATH; the Tianhe scratch check needs one");
      return;
    }
    for (const id of LOCAL) {
      const workDir = await mkdtemp(join(tmpdir(), "batchj-scratch-"));
      const ran = spawnSync(python, [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", workDir, "--pipeline", id], {
        encoding: "utf8",
      });
      await rm(workDir, { recursive: true, force: true });
      assert.notEqual(ran.status, 0, id);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /需要|model\.sbml|sequences|reference|protocol|mask/, id);
      assert.doesNotMatch(`${ran.stdout}\n${ran.stderr}`, /没有天河分析脚本|即将上线|占位结果/, id);
    }
  });

  it("surfaces user errors as RunnerUserError", async () => {
    await assert.rejects(() => runFiles("fba-metabolic-v1", { "notes.txt": "hello" }), (error: unknown) => {
      assert.ok(error instanceof RunnerUserError);
      return true;
    });
  });
});
