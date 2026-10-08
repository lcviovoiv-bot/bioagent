import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, cp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { spearman } from "../src/lib/analysis/stats";
import { parseTable } from "../src/lib/analysis/table";
import { executeRealRunner } from "../src/lib/pipelines/real-runner";
import { SERVER_REAL_PIPELINE_IDS } from "../src/lib/pipelines/real-ids";
import "../src/lib/pipelines/runners/phase1";

async function runDemo(id: string) {
  const workDir = await mkdtemp(join(tmpdir(), `bg-${id}-`));
  await cp(join(process.cwd(), "data/demo/skus", id), join(workDir, "in"), { recursive: true });
  await executeRealRunner({ pipelineId: id, workDir });
  const out = async (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("phase 1 real runners", () => {
  it("runs every registered server SKU on its bundled demo", async () => {
    for (const id of SERVER_REAL_PIPELINE_IDS) {
      const { workDir, out } = await runDemo(id);
      const report = await out("REPORT.md");
      const result = await out("result.tsv");
      const index = JSON.parse(await out("outputs.json")) as { artifacts: { id: string; path: string }[] };
      const log = await out("task.log");
      assert.ok(report.length > 40, id);
      assert.ok(result.split("\n").length > 3, id);
      assert.ok(index.artifacts.some((artifact) => artifact.id === "result" || artifact.path === "result.tsv"), id);
      assert.match(log, /\[runner\]/);
      assert.equal(report.includes("占位"), false, id);
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("finds apoptosis in the enrichment demo and clusters the scrna demo", async () => {
    const enrichment = await runDemo("enrichment-v1");
    const terms = parseTable(await enrichment.out("enrichment.tsv"));
    const top = terms.rows[0][0];
    assert.match(top, /APOPTOTIC|INTERFERON/);
    assert.ok(Number(terms.rows[0][terms.header.indexOf("padj")]) < 0.05);
    await rm(enrichment.workDir, { recursive: true, force: true });

    const scrna = await runDemo("scrna-seq-v1");
    const clusters = parseTable(await scrna.out("clusters.tsv"));
    const byType = new Map<string, Map<string, number>>();
    for (const row of clusters.rows) {
      const type = row[0][0];
      const cluster = row[1];
      const bag = byType.get(type) ?? new Map<string, number>();
      bag.set(cluster, (bag.get(cluster) ?? 0) + 1);
      byType.set(type, bag);
    }
    for (const bag of byType.values()) {
      const counts = [...bag.values()];
      const purity = Math.max(...counts) / counts.reduce((a, b) => a + b, 0);
      assert.ok(purity > 0.85, `purity ${purity}`);
    }
    await rm(scrna.workDir, { recursive: true, force: true });
  });

  it("recovers kinetics, survival, trajectory order, and deconvolution", async () => {
    const kinetics = await runDemo("enzyme-kinetics-v1");
    const table = parseTable(await kinetics.out("result.tsv"));
    const km = Number(table.rows.find((row) => row[0] === "Km")?.[1]);
    assert.ok(Math.abs(km - 25) / 25 < 0.2, `Km ${km}`);
    await rm(kinetics.workDir, { recursive: true, force: true });

    const plot = await runDemo("plot-pro-v1");
    const summary = parseTable(await plot.out("result.tsv"));
    const p = Number(summary.rows.find((row) => row[0] === "logrank_p")?.[1]);
    assert.ok(p < 0.05, `log-rank ${p}`);
    assert.match(await plot.out("heatmap.svg"), /<svg/);
    assert.match(await plot.out("survival.svg"), /<svg/);
    await rm(plot.workDir, { recursive: true, force: true });

    const traj = await runDemo("trajectory-v1");
    const pseudo = parseTable(await traj.out("result.tsv"));
    const order = pseudo.rows.map((row) => Number(row[0].replace("cell", "")));
    const time = pseudo.rows.map((row) => Number(row[1]));
    assert.ok(Math.abs(spearman(order, time)) > 0.6, `spearman ${spearman(order, time)}`);
    await rm(traj.workDir, { recursive: true, force: true });

    const deconv = await runDemo("bulk-bridge-v1");
    const fractions = parseTable(await deconv.out("result.tsv"));
    const first = fractions.rows[0].slice(1, 5).map(Number);
    assert.ok(Math.abs(first[0] - 0.5) < 0.12, first.join(","));
    await rm(deconv.workDir, { recursive: true, force: true });
  });

  it("refuses a stub SKU in production and explains a missing input", async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
    try {
      const { runPipelineStub } = await import("../src/lib/pipelines/stub");
      const workDir = await mkdtemp(join(tmpdir(), "bg-stub-"));
      await assert.rejects(runPipelineStub({ pipelineId: "chipseq-v1", workDir }), /coming soon/);
      await rm(workDir, { recursive: true, force: true });
      const empty = await mkdtemp(join(tmpdir(), "bg-empty-"));
      await assert.rejects(executeRealRunner({ pipelineId: "enrichment-v1", workDir: empty }), /缺少/);
      await rm(empty, { recursive: true, force: true });
    } finally {
      if (prev === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prev;
    }
  });
});
