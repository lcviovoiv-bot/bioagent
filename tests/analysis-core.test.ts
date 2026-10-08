import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { overRepresentation, prerankedGsea } from "../src/lib/analysis/enrichment";
import { CURATED_GENE_SETS } from "../src/lib/analysis/gene-sets";
import { fitMichaelisMenten, logRank } from "../src/lib/analysis/assays";
import { hypergeometricSf, regularizedBeta, spearman } from "../src/lib/analysis/stats";
import { kmeans, wgcnaLite } from "../src/lib/analysis/multivariate";
import { dependencyNotes } from "../src/lib/pipelines/real-runner";

describe("analysis numerics", () => {
  it("matches a known hypergeometric tail and a beta median", () => {
    const p = hypergeometricSf(3, 20, 5, 5);
    assert.ok(p > 0.01 && p < 0.2, `unexpected hypergeometric tail ${p}`);
    const median = regularizedBeta(0.5, 2, 2);
    assert.ok(Math.abs(median - 0.5) < 1e-6);
  });

  it("recovers Michaelis-Menten parameters and a survival difference", () => {
    const substrate = [1, 2, 4, 8, 16, 32, 64, 128];
    const velocity = substrate.map((s) => (80 * s) / (25 + s));
    const fit = fitMichaelisMenten(substrate, velocity);
    assert.ok(Math.abs(fit.km - 25) / 25 < 0.15, `Km ${fit.km}`);
    assert.ok(Math.abs(fit.vmax - 80) / 80 < 0.15, `Vmax ${fit.vmax}`);
    assert.ok(fit.r2 > 0.98);

    const time = [...Array.from({ length: 30 }, (_, i) => 40 + i), ...Array.from({ length: 30 }, (_, i) => 8 + (i % 6))];
    const event = Array(60).fill(1);
    const group = [...Array(30).fill("long"), ...Array(30).fill("short")];
    const test = logRank(time, event, group);
    assert.ok(test.p < 0.01, `log-rank p ${test.p}`);
  });

  it("enriches a planted apoptosis list and separates correlation modules", () => {
    const apoptosis = CURATED_GENE_SETS.find((set) => set.id === "GOBP_APOPTOTIC_PROCESS")!;
    const universe = [...new Set(CURATED_GENE_SETS.flatMap((set) => set.genes))].slice(0, 180);
    const query = apoptosis.genes.filter((gene) => universe.includes(gene));
    const ora = overRepresentation(query, universe, CURATED_GENE_SETS);
    assert.equal(ora[0].id, "GOBP_APOPTOTIC_PROCESS");
    assert.ok(ora[0].padj < 0.05);
    const ranked = universe.map((gene) => ({ gene, score: apoptosis.genes.includes(gene) ? 5 : -0.2 }));
    const gsea = prerankedGsea(ranked, CURATED_GENE_SETS, { permutations: 30, seed: 3 });
    const hit = gsea.find((row) => row.id === "GOBP_APOPTOTIC_PROCESS");
    assert.ok(hit && hit.nes > 0 && hit.pvalue < 0.2);

    const genes = [...Array.from({ length: 8 }, (_, i) => `A${i}`), ...Array.from({ length: 8 }, (_, i) => `B${i}`)];
    const samples = Array.from({ length: 10 }, (_, i) => `s${i}`);
    const latentA = [1, -1, 0.5, -0.4, 1.2, -1.1, 0.2, -0.8, 0.9, -0.3];
    const latentB = [-1, 1, -0.2, 0.8, -1.2, 0.4, -0.7, 1.1, -0.5, 0.6];
    const values = genes.map((_, i) => samples.map((_, s) => 5 + (i < 8 ? latentA[s] : latentB[s]) * 3));
    const modules = wgcnaLite(genes, samples, values);
    const aMods = new Set(modules.kme.filter((row) => row.gene.startsWith("A") && row.module !== "grey").map((row) => row.module));
    const bMods = new Set(modules.kme.filter((row) => row.gene.startsWith("B") && row.module !== "grey").map((row) => row.module));
    assert.equal(aMods.size, 1);
    assert.equal(bMods.size, 1);
    assert.notEqual([...aMods][0], [...bMods][0]);
  });

  it("clusters two blobs and rejects a missing binary", () => {
    const points = [
      ...Array.from({ length: 12 }, (_, i) => [i * 0.01, 0]),
      ...Array.from({ length: 12 }, (_, i) => [5 + i * 0.01, 0]),
    ];
    const fit = kmeans(points, 2, 1);
    const left = fit.labels.slice(0, 12);
    const right = fit.labels.slice(12);
    assert.equal(new Set(left).size, 1);
    assert.equal(new Set(right).size, 1);
    assert.notEqual(left[0], right[0]);
    assert.throws(
      () => dependencyNotes([{ kind: "binary", command: "biogenius-missing-tool-xyz", hint: "install it" }]),
      /biogenius-missing-tool-xyz/,
    );
    assert.deepEqual(dependencyNotes([{ kind: "node", note: "builtin" }]), ["node: builtin"]);
  });

  it("ranks monotonic series", () => {
    assert.ok(spearman([1, 2, 3, 4, 5], [2, 3, 4, 5, 9]) > 0.9);
  });
});
