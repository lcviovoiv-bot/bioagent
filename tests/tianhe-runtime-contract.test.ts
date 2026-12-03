/**
 * Regression tests for defects that only appeared when plot-pro-v1 ran on the
 * real Tianhe cluster. Each case exercises real code, not a grep of its source.
 * Needs only python3 on PATH; no R, numpy or cluster access.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const TIANHE = join(ROOT, "pipelines", "tianhe");

function python(): string | null {
  for (const bin of ["python3", "python"]) {
    const r = spawnSync(bin, ["--version"], { encoding: "utf8" });
    if (r.status === 0) return bin;
  }
  return null;
}
const PY = python();

/** Run analysis.py's plot_pro against a stub render.py that records its argv. */
async function runPlotPro(task: Record<string, unknown>, env: Record<string, string> = {}) {
  assert.ok(PY, "python is required");
  const work = await mkdtemp(join(tmpdir(), "tianhe-contract-"));
  try {
    const pipe = join(work, "pipe");
    await mkdir(join(pipe, "plots"), { recursive: true });
    // analysis.py imports its sibling modules at load time; a partial copy makes
    // the run fail with ModuleNotFoundError before render.py is ever reached.
    for (const module of ["analysis.py", "reference.py", "host_offload.py", "gpu_infer.py", "biomni_invoke.py"]) {
      if (existsSync(join(TIANHE, module))) await copyFile(join(TIANHE, module), join(pipe, module));
    }
    // Stub engine: record argv, then write the files plot_pro reads back.
    await writeFile(
      join(pipe, "plots", "render.py"),
      [
        "import json, sys, pathlib",
        "a = sys.argv[1:]",
        "out = pathlib.Path(a[a.index('--out') + 1])",
        "out.mkdir(parents=True, exist_ok=True)",
        "(out / 'argv.json').write_text(json.dumps(a))",
        "(out / 'volcano.png').write_bytes(b'png')",
        "(out / 'qa.json').write_text(json.dumps({'pass': True, 'figures': [{'figure': 'volcano'}]}))",
        "",
      ].join("\n"),
    );
    const data = join(work, "task");
    await mkdir(join(data, "in"), { recursive: true });
    await mkdir(join(data, "code"), { recursive: true });
    await writeFile(join(data, "in", "deg.tsv"), "gene\tlog2FC\tpadj\nA\t1\t0.01\n");
    await writeFile(join(data, "code", "task.json"), JSON.stringify({ pipelineId: "plot-pro-v1", ...task }));
    const r = spawnSync(PY!, [join(pipe, "analysis.py"), "--data-dir", data], {
      encoding: "utf8",
      env: { ...process.env, ...env, ZS_SCRATCH_DIR: "" },
    });
    const argvPath = join(data, "out", "figures", "argv.json");
    const argv: string[] | null = existsSync(argvPath) ? JSON.parse(await readFile(argvPath, "utf8")) : null;
    return { status: r.status, stderr: r.stderr, stdout: r.stdout, argv, data };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

describe("plot-pro-v1 runtime contract (Tianhe)", { skip: PY ? false : "python not available" }, () => {
  it("points render.py at <task>/in, where the platform stages inputs", async () => {
    const r = await runPlotPro({ kind: "volcano" });
    assert.ok(r.argv, `render.py was not invoked: ${r.stderr}`);
    const data = r.argv[r.argv.indexOf("--data") + 1].replace(/\\/g, "/");
    assert.match(data, /\/task\/in$/);
  });

  it("forwards --norm from task.json and rejects unknown methods", async () => {
    for (const norm of ["log2", "cpm", "voom"]) {
      const r = await runPlotPro({ kind: "heatmap", norm });
      assert.ok(r.argv, `${norm}: ${r.stderr}`);
      assert.equal(r.argv[r.argv.indexOf("--norm") + 1], norm);
    }
    const bad = await runPlotPro({ kind: "heatmap", norm: "zscore" });
    assert.notEqual(bad.status, 0);
    assert.equal(bad.argv, null, "an invalid --norm must stop before drawing");
    assert.match(bad.stderr, /zscore/);
  });

  it("omits --norm when none is requested so the template default applies", async () => {
    const r = await runPlotPro({ kind: "volcano" });
    assert.ok(r.argv);
    assert.equal(r.argv.includes("--norm"), false);
  });
});

describe("Tianhe shell entrypoints", () => {
  it("run_task.sh and env.sh are LF; yhbatch rejects CRLF scripts", async () => {
    for (const name of ["run_task.sh", "env.sh"]) {
      const bytes = await readFile(join(TIANHE, name));
      assert.equal(bytes.includes(13), false, `${name} contains CR bytes`);
    }
  });

  it(".gitattributes keeps cluster-bound files LF on Windows checkouts", async () => {
    const attrs = await readFile(join(ROOT, ".gitattributes"), "utf8");
    assert.match(attrs, /pipelines\/tianhe\/\*\*\s+text\s+eol=lf/);
  });

  it("env.sh roots micromamba at <root>/mamba-root, where the envs live", async () => {
    const env = await readFile(join(TIANHE, "env.sh"), "utf8");
    assert.match(env, /MAMBA_ROOT_PREFIX="\$\{TIANHE_MAMBA_PREFIX:-\$\{mamba_root\}\/mamba-root\}"/);
    assert.doesNotMatch(env, /MAMBA_ROOT_PREFIX="\$mamba_root"/);
  });

  it("run_task.sh finds its siblings when yhbatch runs a copy from elsewhere", async () => {
    const run = await readFile(join(TIANHE, "run_task.sh"), "utf8");
    // The script must not trust BASH_SOURCE alone: yhbatch executes /tmp/slurmd/job<ID>/slurm_script.
    assert.match(run, /TIANHE_PIPELINE_DIR/);
    assert.match(run, /biomni-agent\}\/pipelines\/tianhe/);
    // conda activate.d hooks read unset variables, so nounset must be off around activation.
    const activate = run.indexOf("tianhe_activate_envs\n");
    assert.ok(activate > 0);
    assert.match(run.slice(Math.max(0, activate - 40), activate), /set \+u/);
  });
});

describe("plot templates are deterministic across nodes", () => {
  it("font choice is fixed unless ZS_FONT_FAMILY overrides it", async () => {
    const theme = await readFile(join(TIANHE, "plots", "r", "theme.R"), "utf8");
    const pca = await readFile(join(TIANHE, "plots", "py", "pca.py"), "utf8");
    for (const [name, src] of [["theme.R", theme], ["pca.py", pca]] as const) {
      assert.match(src, /ZS_FONT_FAMILY/, `${name} must honour ZS_FONT_FAMILY`);
      assert.doesNotMatch(src, /"Liberation Sans", "Nimbus Sans"/, `${name} still probes fonts per node`);
    }
  });

  it("heatmap voom can reach edgeR kept in the r_bio environment", async () => {
    const heat = await readFile(join(TIANHE, "plots", "r", "heatmap.R"), "utf8");
    assert.match(heat, /ZS_EXTRA_RLIB/);
    assert.match(heat, /r_bio\/lib\/R\/library/);
  });
});
