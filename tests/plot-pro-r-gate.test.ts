/**
 * plot-pro R kinds fail closed unless Rscript reports ZS_R_STATUS ok and the
 * template writes real files. These cases call the production render.py.
 * They do not invent SVG output for a stub Rscript.
 *
 * A prefix that really has the packages is exercised through run_task.sh.
 * CI does not have that prefix; the test is skipped there. The skip is the
 * documented gate, and it is not a claim that Tianhe has the packages.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";

const RENDER = join(process.cwd(), "pipelines/tianhe/plots/render.py");
const PACKAGES = join(process.cwd(), "deploy/tianhe/plot-pro-r-packages.txt");
const INSTALL = join(process.cwd(), "deploy/tianhe/install-plot-pro-r.sh");
const DEMO = join(process.cwd(), "data/demo/skus/plot-pro-v1");

// The gate probes a fake prefix whose `bin/Rscript` and `bin/python` are POSIX
// shell shims. Windows CreateProcess cannot start those (WinError 193), so the
// probe cases only run where the prefix shape is real — Linux CI covers them.
const PROBE_SKIP = process.platform === "win32" ? "R/python probe shims are POSIX-only; covered by Linux CI" : false;

type Manifest = {
  kinds: Record<string, string[]>;
  voomExtra: string[];
  notRequiredByTemplates: string[];
  note: string;
};

function manifest(): Manifest {
  const ran = spawnSync("python3", [RENDER, "--list-r-packages"], { encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(ran.stdout) as Manifest;
}

const LIST = manifest();
const CORE = [...new Set(["volcano", "heatmap", "box", "survival", "bar"].flatMap((kind) => LIST.kinds[kind]))];

function prefixReady(prefix: string): boolean {
  if (!existsSync(join(prefix, "bin/Rscript")) || !existsSync(join(prefix, "bin/python"))) return false;
  const py = spawnSync(join(prefix, "bin/python"), ["-c", "import numpy, matplotlib, pypdf"], { encoding: "utf8" });
  if (py.status !== 0) return false;
  const ran = spawnSync("python3", [RENDER, "--require-r-packages", CORE.join(",")], {
    encoding: "utf8",
    env: { ...process.env, ZS_VIZ_PREFIX: prefix },
  });
  return ran.status === 0 && (ran.stdout || "").includes("ZS_R_STATUS ok");
}

const REAL_CANDIDATES = [process.env.ZS_VIZ_PREFIX_REAL, process.env.ZS_VIZ_PREFIX, join(process.env.HOME || "", "biomni-e1/mamba-root/envs/zs_viz")].filter(
  (value): value is string => Boolean(value),
);
const REAL_PREFIX = REAL_CANDIDATES.find((prefix) => prefixReady(prefix)) || "";
const REAL_SKIP = REAL_PREFIX
  ? false
  : "no prefix reports ZS_R_STATUS ok for the plot-pro R packages (and numpy/matplotlib/pypdf). Fail-closed tests cover CI. This skip does not mean Tianhe has the packages.";

async function writeBin(dir: string, name: string, body: string) {
  const path = join(dir, "bin", name);
  await mkdir(join(dir, "bin"), { recursive: true });
  await writeFile(path, body);
  await chmod(path, 0o755);
}

async function renderKind(prefix: string, kind: string, extra: string[] = []) {
  const work = await mkdtemp(join(tmpdir(), `plot-gate-${kind}-`));
  const data = join(work, "data");
  const out = join(work, "out");
  await mkdir(data, { recursive: true });
  await mkdir(out, { recursive: true });
  await writeFile(join(data, "deg.tsv"), "gene\tlog2FC\tpadj\nA\t1.2\t0.01\nB\t-1.4\t0.02\n");
  await writeFile(join(data, "counts.tsv"), "gene\tC1\tC2\tT1\tT2\nA\t1\t2\t8\t9\nB\t2\t1\t7\t8\nC\t1\t1\t3\t4\n");
  await writeFile(join(data, "metadata.tsv"), "sample\tgroup\nC1\tctrl\nC2\tctrl\nT1\ttreat\nT2\ttreat\n");
  await writeFile(join(data, "survival.tsv"), "sample\ttime\tstatus\tgroup\nA\t10\t1\tctrl\nB\t12\t0\ttreat\nC\t4\t1\tctrl\nD\t9\t1\ttreat\n");
  await writeFile(join(data, "table.tsv"), "label\tvalue\nalpha\t3\nbeta\t1\n");
  const ran = spawnSync("python3", [RENDER, "--data", data, "--out", out, "--kind", kind, ...extra], {
    encoding: "utf8",
    env: { ...process.env, ZS_VIZ_PREFIX: prefix },
  });
  return { ran, out, work };
}

describe("plot-pro R package gate", () => {
  it("publishes the template package list and the operator file matches it", async () => {
    assert.match(LIST.note, /not a statement that Tianhe has them installed/);
    for (const name of [...CORE, ...LIST.voomExtra, ...LIST.notRequiredByTemplates]) {
      const text = await readFile(PACKAGES, "utf8");
      assert.match(text, new RegExp(`^${name}$`, "m"), name);
    }
    assert.match(await readFile(PACKAGES, "utf8"), /does not mean the packages are installed on Tianhe|Nothing in this file means the packages are installed/);
    assert.deepEqual(LIST.notRequiredByTemplates, ["DESeq2", "clusterProfiler", "Seurat", "EnhancedVolcano"]);
    assert.deepEqual(LIST.voomExtra, ["edgeR", "limma"]);
    assert.ok(LIST.kinds.volcano.includes("ggplot2"));
    assert.ok(LIST.kinds.heatmap.includes("ComplexHeatmap"));
    assert.ok(LIST.kinds.box.includes("ggbeeswarm"));
    assert.ok(LIST.kinds.survival.includes("survminer"));
  });

  it("refuses a stub that claims ZS_R_STATUS ok and writes no files", { skip: PROBE_SKIP }, async () => {
    const prefix = await mkdtemp(join(tmpdir(), "plot-lie-"));
    try {
      await writeBin(
        prefix,
        "Rscript",
        "#!/bin/sh\nif [ -n \"$ZS_R_PROBE_PKGS\" ]; then printf '%s\\n' 'ZS_R_STATUS ok'; exit 0; fi\nexit 0\n",
      );
      await writeBin(prefix, "python", "#!/bin/sh\nexit 0\n");
      const { ran, out, work } = await renderKind(prefix, "volcano");
      try {
        assert.notEqual(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
        assert.match(ran.stderr, /拒绝执行/);
        assert.match(ran.stderr, /没有写出非空文件/);
        assert.match(ran.stderr, /volcano\.svg/);
        assert.equal(existsSync(join(out, "volcano.svg")), false);
        assert.equal(existsSync(join(out, "render.json")), false);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    } finally {
      await rm(prefix, { recursive: true, force: true });
    }
  });

  it("names the missing packages when Rscript reports them", { skip: PROBE_SKIP }, async () => {
    const prefix = await mkdtemp(join(tmpdir(), "plot-miss-"));
    try {
      await writeBin(prefix, "Rscript", "#!/bin/sh\nprintf '%s\\n' 'ZS_R_STATUS missing ggplot2 ggrepel'\nexit 3\n");
      await writeBin(prefix, "python", "#!/bin/sh\nexit 0\n");
      const { ran, out, work } = await renderKind(prefix, "volcano");
      try {
        assert.equal(ran.status, 3, `${ran.stdout}\n${ran.stderr}`);
        assert.match(ran.stderr, /拒绝执行：kind=volcano 缺少 R 包或 cairo 设备：ggplot2、ggrepel/);
        assert.equal(existsSync(join(out, "volcano.svg")), false);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    } finally {
      await rm(prefix, { recursive: true, force: true });
    }
  });

  it("refuses heatmap --norm voom when edgeR and limma are absent", { skip: PROBE_SKIP }, async () => {
    const prefix = await mkdtemp(join(tmpdir(), "plot-voom-"));
    try {
      await writeBin(
        prefix,
        "Rscript",
        "#!/bin/sh\ncase \"$ZS_R_PROBE_PKGS\" in\n  *edgeR*) printf '%s\\n' 'ZS_R_STATUS missing edgeR limma'; exit 3 ;;\n  *) printf '%s\\n' 'ZS_R_STATUS ok'; exit 0 ;;\nesac\n",
      );
      await writeBin(prefix, "python", "#!/bin/sh\nexit 0\n");
      const { ran, out, work } = await renderKind(prefix, "heatmap", ["--norm", "voom"]);
      try {
        assert.equal(ran.status, 3, `${ran.stdout}\n${ran.stderr}`);
        assert.match(ran.stderr, /拒绝执行：kind=heatmap 缺少 R 包或 cairo 设备：edgeR、limma/);
        assert.equal(ran.stdout.includes("[render]"), false, "voom must fail before the template runs");
        assert.equal(existsSync(join(out, "heatmap.svg")), false);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    } finally {
      await rm(prefix, { recursive: true, force: true });
    }
  });

  it("the installer probes and does not install, and does not treat a stub as success", { skip: PROBE_SKIP }, async () => {
    const prefix = await mkdtemp(join(tmpdir(), "plot-inst-"));
    try {
      await writeBin(prefix, "Rscript", "#!/bin/sh\nprintf '%s\\n' 'R version 4.2.2 -- module probe'\nexit 0\n");
      await writeBin(prefix, "python", "#!/bin/sh\nexit 0\n");
      const probed = spawnSync("bash", [INSTALL], {
        encoding: "utf8",
        env: { ...process.env, ZS_VIZ_PREFIX: prefix },
      });
      const blob = `${probed.stdout}\n${probed.stderr}`;
      assert.equal(probed.status, 3, blob);
      assert.match(blob, /does not mean the packages are installed on Tianhe/);
      assert.match(blob, /拒绝执行/);
      assert.match(blob, /ggplot2/);
      assert.match(blob, /edgeR/);
      const denied = spawnSync("bash", [INSTALL, "--install"], {
        encoding: "utf8",
        env: { ...process.env, ZS_VIZ_PREFIX: prefix },
      });
      assert.equal(denied.status, 2, `${denied.stdout}\n${denied.stderr}`);
      assert.match(`${denied.stdout}\n${denied.stderr}`, /ZS_PLOT_R_INSTALL=1/);
      assert.equal(existsSync(join(prefix, "conda-meta")), false);
    } finally {
      await rm(prefix, { recursive: true, force: true });
    }
  });

  it("run_task.sh draws each R kind when the prefix really has the packages", { skip: REAL_SKIP, timeout: 300_000 }, async () => {
    const meta = "sample\tgroup\nC1\tctrl\nC2\tctrl\nC3\tctrl\nC4\tctrl\nT1\ttreat\nT2\ttreat\nT3\ttreat\nT4\ttreat\n";
    const cases = [
      { kind: "volcano", stem: "volcano", needle: /^gene\tlog2FC\tpadj/m, deg: true },
      { kind: "heatmap", stem: "heatmap", needle: /^gene\t/m, counts: true },
      { kind: "box", stem: "box", needle: /group\tvalue/m, counts: true, meta: true },
      { kind: "survival", stem: "km", needle: /pvalue/, survival: true },
      { kind: "panel", stem: "volcano", needle: /^gene\tlog2FC\tpadj/m, deg: true, counts: true, meta: true, survival: true },
    ] as const;
    for (const item of cases) {
      const workDir = await mkdtemp(join(tmpdir(), `plot-real-${item.kind}-`));
      try {
        await mkdir(join(workDir, "in"), { recursive: true });
        if ("deg" in item && item.deg) await copyFile(join(DEMO, "deg.tsv"), join(workDir, "in", "deg.tsv"));
        if ("counts" in item && item.counts) await copyFile(join(DEMO, "expression.tsv"), join(workDir, "in", "counts.tsv"));
        if ("meta" in item && item.meta) await writeFile(join(workDir, "in", "metadata.tsv"), meta);
        if ("survival" in item && item.survival) await copyFile(join(DEMO, "survival.tsv"), join(workDir, "in", "survival.tsv"));
        await writeGenomeBundle(
          workDir,
          { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" },
          "plot-pro-v1",
          { figure: { kind: item.kind } },
        );
        const env = { ...process.env, ZS_VIZ_PREFIX: REAL_PREFIX };
        for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT", "ZS_PLOT_KIND"]) {
          delete env[key];
        }
        const ran = spawnSync(
          "bash",
          [
            join(process.cwd(), "pipelines/tianhe/run_task.sh"),
            `job_real_${item.kind}`,
            "user_e2e",
            "1",
            "2048",
            "00:10:00",
            "ft_test",
            workDir,
            "ignored",
            "/tmp/unused-ref",
            "human",
            "GRCh38",
          ],
          { encoding: "utf8", env },
        );
        assert.equal(ran.status, 0, `${item.kind}\n${ran.stdout}\n${ran.stderr}`);
        const svg = await readFile(join(workDir, "out", "figures", `${item.stem}.svg`), "utf8");
        assert.match(svg, /<svg/, item.kind);
        const table = await readFile(join(workDir, "out", "figures", `${item.stem}.result.tsv`), "utf8");
        assert.match(table, item.needle, item.kind);
        const prov = JSON.parse(await readFile(join(workDir, "out", "figures", `${item.stem}.provenance.json`), "utf8")) as { engine: string };
        assert.equal(prov.engine, "r", item.kind);
        const qa = JSON.parse(await readFile(join(workDir, "out", "figures", "qa.json"), "utf8")) as { pass: boolean };
        assert.equal(qa.pass, true, item.kind);
        const rendered = JSON.parse(await readFile(join(workDir, "out", "figures", "render.json"), "utf8")) as { drawn: string[] };
        assert.ok(rendered.drawn.includes(item.kind === "panel" ? "volcano" : item.kind), rendered.drawn.join(","));
        if (item.kind === "panel") {
          assert.deepEqual(rendered.drawn, ["volcano", "heatmap", "pca", "box", "survival"]);
        }
        const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
        assert.match(report, new RegExp(`图种 ${item.kind}`));
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }
  });
});
