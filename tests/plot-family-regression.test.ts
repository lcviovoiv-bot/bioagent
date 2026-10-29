import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runPlot } from "@/lib/plot/run";
import type { PlotKind } from "@/lib/plot/captions";

type FamilyCase = {
  kind: PlotKind;
  sourceText: string;
  result: string;
  summary: string;
  fileName?: string;
  indexNote?: string;
};

// Captured from the pre-dispatch implementation: each case locks the delivered
// tabular outputs for one family and the requested survival figure name.
const FAMILY_CASES: FamilyCase[] = [
  { kind: "waterfall", sourceText: "label\tvalue\na\t1\nb\t2\n", result: "label\tvalue\na\t1\nb\t2\n", summary: "metric\tvalue\nn_rows\t2\nkind\twaterfall\ninput\tfixture.tsv\n" },
  { kind: "slope", sourceText: "series\tx1\tx2\na\t1\t2\n", result: "series\tx1\tx2\na\t1\t2\n", summary: "metric\tvalue\nn_series\t1\nn_points\t2\nkind\tslope\ninput\tfixture.tsv\n" },
  { kind: "umap", sourceText: "id\tx\ty\tgroup\na\t0\t1\tg\n", result: "id\tx\ty\tgroup\na\t0\t1\tg\n", summary: "metric\tvalue\nn_points\t1\nn_groups\t1\nkind\tumap\ninput\tfixture.tsv\n" },
  { kind: "density", sourceText: "x,value\na,1\n", result: "x,value\na,1\n", summary: "metric\tvalue\nn\t1\nkind\tdensity\ninput\tfixture.tsv\n" },
  { kind: "ridge_enrichment", sourceText: "row\tvalue\na\t1\n", result: "row\tvalue\na\t1.0000\n", summary: "metric\tvalue\nn_rows\t1\nn_samples\t1\nkind\tridge_enrichment\ninput\tfixture.tsv\n" },
  { kind: "maf_summary", sourceText: "row\ts1\ts2\na\t1\t2\n", result: "row\ts1\ts2\na\t1.0000\t2.0000\n", summary: "metric\tvalue\nn_rows\t1\nn_samples\t2\nkind\tmaf_summary\ninput\tfixture.tsv\n" },
  { kind: "bar_enrichment", sourceText: "label\tvalue\na\t1\n", result: "label\tvalue\na\t1\n", summary: "metric\tvalue\nn\t1\ntopN\t1\nkind\tbar_enrichment\ninput\tfixture.tsv\n" },
  { kind: "tree", sourceText: "id\tparent\na\t\n", result: "id\tparent\na\t\n", summary: "metric\tvalue\nn_nodes\t1\nkind\ttree\ninput\tfixture.tsv\n" },
  { kind: "region_track", sourceText: "chrom\tstart\tend\tscore\nchr1\t1\t3\t2\n", result: "start\tend\tscore\n1\t3\t2\n", summary: "metric\tvalue\nn\t1\nkind\tregion_track\ninput\tfixture.tsv\n" },
  { kind: "network", sourceText: "from\tto\tweight\na\tb\t1\n", result: "from\tto\tweight\na\tb\t1\n", summary: "metric\tvalue\nn_nodes\t2\nn_edges\t1\nkind\tnetwork\ninput\tfixture.tsv\n" },
  { kind: "euler", sourceText: "id\tset1\tset2\na\t1\t1\n", result: "id\tset1\tset2\na\t1\t1\n", summary: "metric\tvalue\nn_items\t1\nn_sets\t2\nkind\teuler\ninput\tfixture.tsv\n" },
  { kind: "stream", sourceText: "from\tto\tweight\na\tb\t1\n", result: "from\tto\tweight\tfromLayer\ttoLayer\na\tb\t1\t0\t1\n", summary: "metric\tvalue\nn_nodes\t2\nn_links\t1\nkind\tstream\ninput\tfixture.tsv\n" },
  { kind: "mosaic", sourceText: "sample\tvalue\na\t1\n", result: "sample\tvalue\na\t1\n", summary: "metric\tvalue\nn_samples\t1\nn_groups\t1\nkind\tmosaic\ninput\tfixture.tsv\n" },
  { kind: "icicle_chart", sourceText: "label\tvalue\na\t1\n", result: "label\tvalue\na\t1\n", summary: "metric\tvalue\nn\t1\nkind\ticicle_chart\ninput\tfixture.tsv\n" },
  { kind: "km_pooled", sourceText: "time\tevent\tgroup\n1\t1\ta\n2\t0\tb\n", result: "time\tevent\tgroup\n1\t1\ta\n2\t0\tb\n", summary: "metric\tvalue\nn_subjects\t2\nn_groups\t2\ngroups\ta|b\nkind\tkm\ninput\tfixture.tsv\n" },
  { kind: "bland_altman", sourceText: "mean\tdiff\n0\t1\n", result: "mean\tdiff\n0\t1\n", summary: "metric\tvalue\nn\t1\nmean\t1.000\nsd\t0.000\nkind\tbland_altman\ninput\tfixture.tsv\n" },
  { kind: "tmb_plot", sourceText: "label\tvalue\na\t1\n", result: "label\tvalue\na\t1\n", summary: "metric\tvalue\nn\t1\nkind\ttmb_plot\ninput\tfixture.tsv\n" },
  { kind: "ewma", sourceText: "i\tvalue\n1\t1\n", result: "i\tvalue\n1\t1\n", summary: "metric\tvalue\nn\t1\nkind\tewma\ninput\tfixture.tsv\n" },
  { kind: "manhattan", sourceText: "chrom\tpos\tneglog\n1\t1\t2\n", result: "chrom\tpos\tneglog\n1\t1\t2.000\n", summary: "metric\tvalue\nn_snps\t1\nmax_neglog\t2.00\nkind\tmanhattan\ninput\tfixture.tsv\n" },
  { kind: "wordcloud", sourceText: "word\tweight\nalpha\t3\nbeta\t2\ngamma\t1\n", result: "word\tweight\nalpha\t3\nbeta\t2\ngamma\t1\n", summary: "metric\tvalue\nrenderer\tword-cloud\nn_tokens\t3\nkind\twordcloud\ninput\tfixture.tsv\n", indexNote: "Spiral word cloud sized by weight" },
  { kind: "tagcloud", sourceText: "word\tweight\nalpha\t3\nbeta\t2\ngamma\t1\n", result: "word\tweight\nalpha\t3\nbeta\t2\ngamma\t1\n", summary: "metric\tvalue\nrenderer\ttag-cloud\nn_tokens\t3\nkind\ttagcloud\ninput\tfixture.tsv\n", indexNote: "Tag layout sized by weight" },
  { kind: "mol3d", sourceText: "C 0 0 0\nO 1.2 0 0\nN 0 1.1 0\n", result: "element\tname\tresname\tchain\tresi\tx\ty\tz\tss\nC\tC\tUNK\tA\t1\t0.000\t0.000\t0.000\tC\nO\tO\tUNK\tA\t2\t1.200\t0.000\t0.000\tC\nN\tN\tUNK\tA\t3\t0.000\t1.100\t0.000\tC\n", summary: "metric\tvalue\nrenderer\tcpk-spheres\nn_atoms\t3\nn_atoms_drawn\t3\nkind\tmol3d\ninput\tfixture.tsv\n", indexNote: "CPK space-filling orthographic render of atomic coordinates" },
];

describe("plot family renderer regression", () => {
  it("keeps the heatmap input guard when matrix rendering is shared", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "plot-family-heatmap-error-"));
    try {
      await assert.rejects(
        runPlot({ kind: "maf_summary", sourceText: "not a matrix\n", outDir }),
        /render maf_summary \(heatmap\) failed: heatmap needs wide matrix/,
      );
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it("preserves representative family tables, summaries, and delivery files", async () => {
    for (const fixture of FAMILY_CASES) {
      const outDir = await mkdtemp(join(tmpdir(), `plot-family-${fixture.kind}-`));
      try {
        const delivered = await runPlot({
          kind: fixture.kind,
          sourceText: fixture.sourceText,
          outDir,
          sourceName: "fixture.tsv",
          title: "Fixture title",
        });
        const fileName = fixture.fileName || `${fixture.kind}.svg`;
        const expectedFile = join(outDir, fileName);
        assert.equal(delivered.file, expectedFile, `${fixture.kind} result path`);
        if (fixture.kind === "km_pooled") assert.match(delivered.log, /^\[plot\] kind=km_pooled ms=/);
        else assert.match(delivered.log, new RegExp(`^\\[plot\\] kind=${fixture.kind} family=`));
        assert.ok((await stat(expectedFile)).size > 0, `${fixture.kind} SVG is delivered`);
        assert.equal(await readFile(join(outDir, "results", "result.tsv"), "utf8"), fixture.result, `${fixture.kind} result table`);
        assert.equal(await readFile(join(outDir, "results", "summary.tsv"), "utf8"), fixture.summary, `${fixture.kind} summary`);
        const provenanceName = fileName.replace(/\.svg$/, ".provenance.json");
        assert.ok((await stat(join(outDir, provenanceName))).size > 0, `${fixture.kind} provenance is delivered`);
        assert.ok((await stat(join(outDir, "figures", provenanceName))).size > 0, `${fixture.kind} figure provenance is delivered`);
        if (fixture.indexNote) {
          const index = await readFile(join(outDir, "figures", "FIGURE_INDEX.md"), "utf8");
          assert.ok(index.includes(fixture.indexNote), `${fixture.kind} specialized index note`);
        }
        assert.deepEqual(
          (await readdir(join(outDir, "figures"))).sort(),
          ["FIGURE_INDEX.md", fileName, provenanceName].sort(),
          `${fixture.kind} figure delivery`,
        );
        assert.ok((await stat(join(outDir, "figures", fileName))).size > 0);
      } finally {
        await rm(outDir, { recursive: true, force: true });
      }
    }
  });

  it("keeps the family-specific error wrapper for invalid survival input", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "plot-family-survival-error-"));
    try {
      await assert.rejects(
        runPlot({ kind: "km_pooled", sourceText: "not a survival table\\n", outDir }),
        /render km_pooled \(survival\) failed: km input needs time, event, group columns/,
      );
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it("keeps the family-specific error wrapper for invalid GWAS input", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "plot-family-error-"));
    try {
      await assert.rejects(
        runPlot({ kind: "manhattan", sourceText: "not a gwas table\n", outDir }),
        /render manhattan \(gwas\) failed: gwas family needs chrom\/pos\/neglog \(or p\) columns for manhattan/,
      );
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });
});
