import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runPlot } from "@/lib/plot/run";

const MATRIX =
  [
    "gene\ts1\ts2\ts3\ts4",
    "g1\t100\t110\t10\t12",
    "g2\t5\t6\t80\t90",
    "g3\t40\t42\t41\t39",
    "g4\t3\t4\t60\t70",
  ].join("\n") + "\n";

describe("pca plot", () => {
  it("draws a real PCA, not per-sample means", async () => {
    const dir = await mkdtemp(join(tmpdir(), "plot-pca-real-"));
    await runPlot({ kind: "pca", sourceText: MATRIX, outDir: dir, sourceName: "m.tsv" });
    const table = await readFile(join(dir, "results", "result.tsv"), "utf8");
    assert.match(table, /^sample\tPC1\tPC2/);
    assert.equal(table.includes("sample\tmean"), false);
    const rows = table.trim().split("\n").slice(1).map((r) => r.split("\t"));
    assert.equal(rows.length, 4);
    const pc1 = Object.fromEntries(rows.map((r) => [r[0], Number(r[1])]));
    // Two clean clusters: PC1 must put s1/s2 on one side and s3/s4 on the other.
    assert.equal(Math.sign(pc1.s1), Math.sign(pc1.s2));
    assert.equal(Math.sign(pc1.s3), Math.sign(pc1.s4));
    assert.notEqual(Math.sign(pc1.s1), Math.sign(pc1.s3));
    const summary = await readFile(join(dir, "results", "summary.tsv"), "utf8");
    const v1 = Number(summary.match(/variance_pc1\t([0-9.eE+-]+)/)?.[1]);
    assert.ok(v1 > 0.8 && v1 <= 1, `PC1 should explain most variance, got ${v1}`);
    const svg = await readFile(join(dir, "pca.svg"), "utf8");
    assert.match(svg, /PC1 \(\d+\.\d% variance\)/);
    assert.match(svg, /PC2 \(\d+\.\d% variance\)/);
  });

  it("refuses a matrix too small to decompose", async () => {
    const dir = await mkdtemp(join(tmpdir(), "plot-pca-small-"));
    await assert.rejects(
      runPlot({ kind: "pca", sourceText: "gene\ts1\ts2\ng1\t1\t4\ng2\t3\t2\n", outDir: dir }),
      /至少 3 个样本/,
    );
  });

  it("is deterministic across runs", async () => {
    const a = await mkdtemp(join(tmpdir(), "plot-pca-a-"));
    const b = await mkdtemp(join(tmpdir(), "plot-pca-b-"));
    await runPlot({ kind: "pca", sourceText: MATRIX, outDir: a });
    await runPlot({ kind: "pca", sourceText: MATRIX, outDir: b });
    assert.equal(
      await readFile(join(a, "results", "result.tsv"), "utf8"),
      await readFile(join(b, "results", "result.tsv"), "utf8"),
    );
  });
});
